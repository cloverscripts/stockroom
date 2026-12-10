//! Ablauf Anfrage → Ausgabe → Rückgabe (wie Excel-Vorlage: „Personen & Firmen“, „Buchungen“, „Buchungspositionen“).
//! Partnerfirmen sind Einträge in `workers` mit kind = 'firm' und einem eigenen Link-Code.
//! Eine Anfrage (Vorgang) kann mehrere Übergabebelege haben; jeder Beleg trägt seine eigene Unterschrift.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::anforderung::{insert_request, request_from_row, MaterialRequest, NewRequest, ReqItem, MAX_SIGNATURE, REQUEST_SELECT};
use crate::auth::{need_write, need_ws, session};
use crate::commands::{check_workspace, lock, log, Log};
use crate::error::{invalid, AppError, Result};
use crate::AppState;

const NOT_FOUND: &str = "Kein Vorgang mit dieser Nummer gefunden.";

// ───────────── Partnerfirmen ─────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Firm {
    id: i64,
    name: String,
    card_id: String,
    portal_code: String,
    open_requests: i64,
    devices_out: i64,
}

fn new_portal_code() -> String {
    format!("P-{}", crate::webform::random(10, crate::anforderung::PICKUP_ALPHABET))
}

#[tauri::command(async)]
pub fn list_firms(state: State<'_, AppState>, workspace_id: i64) -> Result<Vec<Firm>> {
    let s = need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    let mut stmt = conn.prepare(
        "SELECT w.id, w.name, w.card_id, w.portal_code,
                (SELECT COUNT(*) FROM material_requests r WHERE r.firm_id = w.id AND r.status = 'open'),
                (SELECT COUNT(*) FROM assignments a WHERE a.worker_id = w.id AND a.device_id IS NOT NULL AND a.closed_at IS NULL)
           FROM workers w WHERE w.workspace_id = ?1 AND w.kind = 'firm' AND w.left_at IS NULL ORDER BY w.name COLLATE NOCASE",
    )?;
    let write = s.can_write();
    let rows = stmt.query_map([workspace_id], |r| {
        Ok(Firm {
            id: r.get(0)?, name: r.get(1)?, card_id: r.get(2)?,
            portal_code: if write { r.get(3)? } else { String::new() },
            open_requests: r.get(4)?, devices_out: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Partnerfirma anlegen/umbenennen. Neue Firmen bekommen sofort einen Link-Code.
#[tauri::command(async)]
pub fn save_firm(state: State<'_, AppState>, workspace_id: i64, id: Option<i64>, name: String, card_id: Option<String>) -> Result<i64> {
    need_write(&state, workspace_id)?;
    let name = name.trim().to_string();
    if name.is_empty() || name.chars().count() > 120 {
        return invalid("Bitte den Namen der Firma eingeben (höchstens 120 Zeichen).");
    }
    let card = card_id.unwrap_or_default().trim().to_string();
    let conn = lock(&state)?;
    check_workspace(&conn, workspace_id)?;
    let clash: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM workers WHERE workspace_id = ?1 AND kind = 'firm' AND lower(name) = lower(?2) AND id IS NOT ?3)",
        params![workspace_id, name, id],
        |r| r.get(0),
    )?;
    if clash {
        return invalid(format!("Die Partnerfirma „{name}“ gibt es schon."));
    }
    match id {
        Some(id) => {
            let n = conn.execute(
                "UPDATE workers SET name = ?1, company = ?1, card_id = ?2 WHERE id = ?3 AND workspace_id = ?4 AND kind = 'firm'",
                params![name, card, id, workspace_id],
            )?;
            if n == 0 {
                return invalid("Diese Partnerfirma gibt es nicht mehr.");
            }
            Ok(id)
        }
        None => {
            conn.execute(
                "INSERT INTO workers (workspace_id, name, role, kind, company, card_id, portal_code) VALUES (?1, ?2, 'Partnerfirma', 'firm', ?2, ?3, ?4)",
                params![workspace_id, name, card, new_portal_code()],
            )?;
            Ok(conn.last_insert_rowid())
        }
    }
}

/// Neuen Link-Code erzeugen (alter Link wird ungültig).
#[tauri::command(async)]
pub fn firm_new_code(state: State<'_, AppState>, id: i64) -> Result<String> {
    let conn = lock(&state)?;
    let ws: i64 = conn
        .query_row("SELECT workspace_id FROM workers WHERE id = ?1 AND kind = 'firm'", [id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| AppError::Invalid("Diese Partnerfirma gibt es nicht mehr.".into()))?;
    need_write(&state, ws)?;
    let code = new_portal_code();
    conn.execute("UPDATE workers SET portal_code = ?1 WHERE id = ?2", params![code, id])?;
    Ok(code)
}

/// Firma zum Link-Code: (id, Firma/Arbeitsbereich, Name).
fn firm_by_code(conn: &Connection, code: &str) -> Result<(i64, i64, String)> {
    let code = code.trim().to_uppercase();
    conn.query_row(
        "SELECT id, workspace_id, name FROM workers WHERE kind = 'firm' AND left_at IS NULL AND portal_code <> '' AND upper(portal_code) = ?1",
        [code],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .optional()?
    .ok_or_else(|| AppError::Invalid("Unbekannter Firmen-Link. Bitte den Link Ihrer Firma verwenden.".into()))
}

// ───────────── Belege („Buchungen“ + „Buchungspositionen“) ─────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BelegLine {
    material_id: Option<i64>,
    device_id: Option<i64>,
    device_code: Option<String>,
    label: String,
    quantity: f64,
    condition: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Beleg {
    id: i64,
    number: String,
    kind: String,
    request_id: Option<i64>,
    recipient: Option<String>,
    receiver_name: String,
    site: String,
    clerk: String,
    note: String,
    created_at: String,
    has_signature: bool,
    lines: Vec<BelegLine>,
}

fn beleg_where(conn: &Connection, filter: &str, arg: i64) -> Result<Vec<Beleg>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT h.id, h.number, h.kind, h.request_id, w.name, h.receiver_name, h.site, h.clerk, h.note, h.created_at, h.signature <> ''
           FROM handovers h LEFT JOIN workers w ON w.id = h.worker_id WHERE {filter} ORDER BY h.id"
    ))?;
    let mut out: Vec<Beleg> = stmt
        .query_map([arg], |r| {
            Ok(Beleg {
                id: r.get(0)?, number: r.get(1)?, kind: r.get(2)?, request_id: r.get(3)?, recipient: r.get(4)?,
                receiver_name: r.get(5)?, site: r.get(6)?, clerk: r.get(7)?, note: r.get(8)?, created_at: r.get(9)?, has_signature: r.get(10)?,
                lines: Vec::new(),
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut li = conn.prepare_cached(
        "SELECT i.material_id, i.device_id, d.code, i.label, i.quantity, i.condition
           FROM handover_items i LEFT JOIN devices d ON d.id = i.device_id WHERE i.handover_id = ?1 ORDER BY i.id",
    )?;
    for b in &mut out {
        b.lines = li
            .query_map([b.id], |r| {
                Ok(BelegLine { material_id: r.get(0)?, device_id: r.get(1)?, device_code: r.get(2)?, label: r.get(3)?, quantity: r.get(4)?, condition: r.get(5)? })
            })?
            .collect::<rusqlite::Result<_>>()?;
    }
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Vorgang {
    request: MaterialRequest,
    belege: Vec<Beleg>,
}

/// Vorgang per Vorgangsnummer oder Abholcode; `firm` begrenzt auf eine Partnerfirma.
/// Fremde und unbekannte Nummern liefern dieselbe Meldung.
fn find_vorgang(conn: &Connection, ws: i64, reference: &str, firm: Option<i64>) -> Result<Vorgang> {
    let r = reference.trim().to_uppercase();
    if r.is_empty() {
        return invalid(NOT_FOUND);
    }
    let sql = format!(
        "{REQUEST_SELECT} WHERE r.workspace_id = ?1 AND (upper(r.number) = ?2 OR upper(r.pickup_code) = ?2) AND (?3 IS NULL OR r.firm_id = ?3)"
    );
    let found = conn.query_row(&sql, params![ws, r, firm], |row| request_from_row(conn, row)).optional()?;
    let Some((request, _)) = found else { return invalid(NOT_FOUND) };
    let belege = beleg_where(conn, "h.request_id = ?1", request.id)?;
    Ok(Vorgang { request, belege })
}

// ───────────── Verbindlich buchen ─────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    device_id: Option<i64>,
    material_id: Option<i64>,
    quantity: Option<f64>,
}

fn check_signature(sig: &str) -> Result<()> {
    if !sig.starts_with("data:image/png;base64,") || sig.len() < 200 {
        return invalid("Bitte die Übergabe unterschreiben lassen.");
    }
    if sig.len() > MAX_SIGNATURE {
        return invalid("Die Unterschrift ist zu groß. Bitte neu unterschreiben.");
    }
    Ok(())
}

fn clerk_name(conn: &Connection, user_id: i64) -> String {
    conn.query_row("SELECT display_name FROM users WHERE id = ?1", [user_id], |r| r.get(0)).unwrap_or_default()
}

/// Nächste Belegnummer: „<Vorgang>-1“, „-2“ … oder „B-JJJJ-NNNN“ ohne Vorgang.
fn beleg_number(conn: &Connection, request: Option<(i64, &str)>, prefix: &str) -> Result<String> {
    match request {
        Some((rid, num)) => {
            let n: i64 = conn.query_row("SELECT COUNT(*) FROM handovers WHERE request_id = ?1 AND kind = 'out'", [rid], |r| r.get(0))?;
            Ok(format!("{num}-{}", n + 1))
        }
        None => crate::anforderung::next_number(conn, prefix, "handovers"),
    }
}

/// Eine Position buchen: (material_id, device_id, Text, Menge, Zustand, assignment_id).
type Booked = (i64, Option<i64>, String, f64, String, i64);

#[allow(clippy::too_many_arguments)]
fn book_device(tx: &Connection, ws: i64, wid: i64, who: &str, rid: Option<i64>, did: i64, today: &str, note: &str) -> Result<Booked> {
    let d = crate::devices::device_by_id(tx, did)?;
    if d.workspace_id != ws {
        return invalid(format!("„{}“ gehört zu einer anderen Firma.", d.code));
    }
    if d.status != "available" {
        let h = d.holder_name.map(|h| format!(" ({h})")).unwrap_or_default();
        return invalid(format!("„{}“ ist nicht verfügbar: {}{h}.", d.code, crate::devices::status_label(&d.status)));
    }
    if let Some(due) = d.tuev_due.as_deref().filter(|due| *due < today) {
        return invalid(format!("„{}“ darf nicht raus: TÜV abgelaufen seit {}.", d.code, crate::devices::de_date(due)));
    }
    tx.execute(
        "INSERT INTO assignments (material_id, worker_id, quantity, note, device_id, request_id) VALUES (?1, ?2, 1, ?3, ?4, ?5)",
        params![d.material_id, wid, note, d.id, rid],
    )?;
    let aid = tx.last_insert_rowid();
    tx.execute("UPDATE devices SET status = 'out' WHERE id = ?1", [d.id])?;
    let text = format!("Gerät {}", d.code);
    log(tx, Log { workspace_id: ws, material_id: Some(d.material_id), material_name: &d.material_name, unit: "Stk", worker_name: Some(who), kind: "assign", quantity: 1.0, note: &text })?;
    Ok((d.material_id, Some(d.id), format!("{} {}", d.material_name, d.code), 1.0, d.condition, aid))
}

#[allow(clippy::too_many_arguments)]
fn book_material(tx: &Connection, ws: i64, wid: i64, who: &str, rid: Option<i64>, mid: i64, q: f64, note: &str) -> Result<Booked> {
    crate::commands::check_amount(q, "Die Menge")?;
    let (mws, name, unit, stock) = crate::commands::material_basics(tx, mid).map_err(|_| AppError::Invalid("Dieses Material gibt es nicht mehr.".into()))?;
    if mws != ws {
        return invalid(format!("„{name}“ gehört zu einer anderen Firma."));
    }
    if crate::devices::is_tracked(tx, mid)? {
        return invalid(format!("„{name}“ wird über Einzelgeräte geführt. Bitte jedes Gerät einzeln scannen."));
    }
    if q > stock + crate::commands::EPS {
        return invalid(format!("Nur noch {} {unit} „{name}“ auf Lager.", crate::commands::fmt_qty(stock)));
    }
    tx.execute("UPDATE materials SET quantity = MAX(0, quantity - ?1) WHERE id = ?2", params![q, mid])?;
    tx.execute(
        "INSERT INTO assignments (material_id, worker_id, quantity, note, request_id) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![mid, wid, q, note, rid],
    )?;
    let aid = tx.last_insert_rowid();
    log(tx, Log { workspace_id: ws, material_id: Some(mid), material_name: &name, unit: &unit, worker_name: Some(who), kind: "assign", quantity: q, note })?;
    Ok((mid, None, format!("{} {unit} {name}", crate::commands::fmt_qty(q)), q, String::new(), aid))
}

/// Ausgabe verbindlich buchen: Beleg, Positionen, Empfänger, Unterschrift und Bestand in EINER Transaktion.
/// Derselbe `idem_key` (doppeltes Tippen, Wiederholung nach Abbruch) liefert den vorhandenen Beleg statt einer zweiten Ausgabe.
/// `close_rest`: nicht ausgegebene Wunschmengen entfallen; sonst bleibt der Vorgang offen.
#[allow(clippy::too_many_arguments)]
#[tauri::command(async)]
pub fn commit_handover(
    state: State<'_, AppState>,
    workspace_id: i64,
    request_id: Option<i64>,
    recipient_id: i64,
    receiver_name: Option<String>,
    lines: Vec<Line>,
    signature: String,
    idem_key: String,
    close_rest: Option<bool>,
    note: Option<String>,
    site: Option<String>,
) -> Result<Beleg> {
    let key = idem_key.trim().to_string();
    if key.len() < 8 || key.len() > 100 {
        return invalid("Interner Fehler: Buchungsschlüssel fehlt.");
    }
    let s = need_write(&state, workspace_id)?;
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let done: Option<(i64, i64)> = tx.query_row("SELECT id, workspace_id FROM handovers WHERE idem_key = ?1", [&key], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    if let Some((id, ws)) = done {
        if ws != workspace_id {
            return invalid("Interner Fehler: Buchungsschlüssel doppelt.");
        }
        return beleg_where(&tx, "h.id = ?1", id)?.pop().ok_or_else(|| AppError::Invalid("Beleg fehlt.".into()));
    }
    check_signature(&signature)?;
    let receiver = receiver_name.unwrap_or_default().trim().chars().take(120).collect::<String>();
    let note = note.unwrap_or_default().trim().chars().take(300).collect::<String>();
    let site = site.unwrap_or_default().trim().chars().take(160).collect::<String>();
    let (who, wws, left): (String, i64, Option<String>) = tx
        .query_row("SELECT name, workspace_id, left_at FROM workers WHERE id = ?1", [recipient_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?
        .ok_or_else(|| AppError::Invalid("Bitte den Empfänger (Firma oder Person) wählen.".into()))?;
    if wws != workspace_id {
        return invalid("Dieser Empfänger gehört zu einer anderen Firma.");
    }
    if left.is_some() {
        return invalid(format!("{who} ist ausgeschieden und kann kein Material mehr bekommen."));
    }
    let req: Option<(i64, String)> = match request_id {
        Some(rid) => {
            let (rws, st, num): (i64, String, String) = tx
                .query_row("SELECT workspace_id, status, number FROM material_requests WHERE id = ?1", [rid], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .optional()?
                .ok_or_else(|| AppError::Invalid("Diesen Vorgang gibt es nicht mehr.".into()))?;
            if rws != workspace_id {
                return invalid(NOT_FOUND);
            }
            if st != "open" {
                return invalid(format!("Vorgang {num} ist bereits abgeschlossen."));
            }
            Some((rid, num))
        }
        None => None,
    };
    let mut seen = std::collections::HashSet::new();
    let lines: Vec<Line> = lines.into_iter().filter(|l| l.device_id.map_or(true, |d| seen.insert(d))).collect();
    if lines.is_empty() {
        return invalid("Bitte zuerst Material scannen.");
    }
    let today = crate::devices::today(&tx)?;
    let mut parts: Vec<String> = Vec::new();
    if !receiver.is_empty() { parts.push(format!("abgeholt von {receiver}")); }
    if !site.is_empty() { parts.push(format!("Baustelle: {site}")); }
    if !note.is_empty() { parts.push(note.clone()); }
    let text = parts.join(" · ");
    let mut booked: Vec<Booked> = Vec::new();
    for l in &lines {
        booked.push(match (l.device_id, l.material_id) {
            (Some(d), _) => book_device(&tx, workspace_id, recipient_id, &who, request_id, d, &today, &text)?,
            (None, Some(m)) => book_material(&tx, workspace_id, recipient_id, &who, request_id, m, l.quantity.unwrap_or(0.0), &text)?,
            _ => return invalid("Ungültige Position."),
        });
    }
    let hash: String = booked.iter().map(|b| match b.1 { Some(d) => format!("D{d}"), None => format!("M{}x{}", b.0, b.3) }).collect::<Vec<_>>().join(",");
    let number = beleg_number(&tx, req.as_ref().map(|(i, n)| (*i, n.as_str())), "B")?;
    tx.execute(
        "INSERT INTO handovers (workspace_id, request_id, kind, number, worker_id, receiver_name, site, signature, lines_hash, idem_key, clerk, note)
         VALUES (?1, ?2, 'out', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![workspace_id, request_id, number, recipient_id, receiver, site, signature, hash, key, clerk_name(&tx, s.user_id), note],
    )?;
    let hid = tx.last_insert_rowid();
    let mut mats = Vec::new();
    for (mid, did, label, q, cond, aid) in &booked {
        tx.execute(
            "INSERT INTO handover_items (handover_id, material_id, device_id, label, quantity, condition, assignment_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![hid, mid, did, label, q, cond, aid],
        )?;
        if did.is_some() { mats.push(*mid) }
    }
    mats.sort_unstable();
    mats.dedup();
    for m in mats {
        crate::devices::sync_qty(&tx, m)?;
    }
    if let Some((rid, _)) = &req {
        let full = {
            let (r, _) = tx.query_row(&format!("{REQUEST_SELECT} WHERE r.id = ?1"), [rid], |row| request_from_row(&tx, row))?;
            r.items.iter().all(|i| i.material_id.is_some() && i.issued + 1e-9 >= i.count as f64)
        };
        if full || close_rest.unwrap_or(false) {
            tx.execute("UPDATE material_requests SET status = 'done', done_at = datetime('now','localtime') WHERE id = ?1", [rid])?;
        }
    }
    let b = beleg_where(&tx, "h.id = ?1", hid)?.pop().ok_or_else(|| AppError::Invalid("Beleg fehlt.".into()))?;
    tx.commit()?;
    Ok(b)
}


#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortalInfo {
    firm: String,
    materials: Vec<(i64, String, String)>,
}

#[tauri::command(async)]
pub fn portal_info(state: State<'_, AppState>, code: String) -> Result<PortalInfo> {
    session(&state)?;
    let conn = lock(&state)?;
    let (_, ws, firm) = firm_by_code(&conn, &code)?;
    let mut stmt = conn.prepare("SELECT id, name, unit FROM materials WHERE workspace_id = ?1 ORDER BY name COLLATE NOCASE")?;
    let materials = stmt.query_map([ws], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
    Ok(PortalInfo { firm, materials })
}

/// Anfrage einer Partnerfirma: Name und Unterschrift freiwillig, Bestand bleibt unverändert.
#[tauri::command(async)]
pub fn portal_submit(
    state: State<'_, AppState>,
    code: String,
    items: Vec<ReqItem>,
    person_name: Option<String>,
    note: Option<String>,
    signature: Option<String>,
) -> Result<NewRequest> {
    session(&state)?;
    let conn = lock(&state)?;
    let (fid, ws, _) = firm_by_code(&conn, &code)?;
    let mut clean = Vec::new();
    for i in items {
        let Some(mid) = i.material_id else { return invalid("Bitte das Material aus der Liste wählen.") };
        let name: String = conn
            .query_row("SELECT name FROM materials WHERE id = ?1 AND workspace_id = ?2", params![mid, ws], |r| r.get(0))
            .optional()?
            .ok_or_else(|| AppError::Invalid("Dieses Material gibt es nicht mehr.".into()))?;
        clean.push(ReqItem { material_id: Some(mid), name, count: i.count });
    }
    insert_request(
        &conn, ws, None, Some(fid), person_name.as_deref().unwrap_or(""), "", &clean,
        note.as_deref().unwrap_or(""), signature.as_deref().unwrap_or(""), "portal", None, None,
    )
}

/// Stand eines eigenen Vorgangs (nur mit dem Link der eigenen Firma).
#[tauri::command(async)]
pub fn portal_status(state: State<'_, AppState>, code: String, reference: String) -> Result<Vorgang> {
    session(&state)?;
    let conn = lock(&state)?;
    let (fid, ws, _) = firm_by_code(&conn, &code)?;
    find_vorgang(&conn, ws, &reference, Some(fid))
}

/// Lager: Vorgang per Abholcode (QR) oder Vorgangsnummer öffnen.
#[tauri::command(async)]
pub fn open_vorgang(state: State<'_, AppState>, workspace_id: i64, reference: String) -> Result<Vorgang> {
    need_write(&state, workspace_id)?;
    let conn = lock(&state)?;
    find_vorgang(&conn, workspace_id, &reference, None)
}

/// Offenen Vorgang abschließen: noch nicht ausgegebene Wunschmengen entfallen.
#[tauri::command(async)]
pub fn close_vorgang(state: State<'_, AppState>, id: i64, reason: Option<String>) -> Result<()> {
    let conn = lock(&state)?;
    let (ws, st): (i64, String) = conn
        .query_row("SELECT workspace_id, status FROM material_requests WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| AppError::Invalid(NOT_FOUND.into()))?;
    need_write(&state, ws)?;
    if st != "open" {
        return invalid("Dieser Vorgang ist bereits abgeschlossen.");
    }
    let given: i64 = conn.query_row("SELECT COUNT(*) FROM handovers WHERE request_id = ?1 AND kind = 'out'", [id], |r| r.get(0))?;
    let status = if given > 0 { "done" } else { "rejected" };
    conn.execute(
        "UPDATE material_requests SET status = ?1, reason = ?2, done_at = datetime('now','localtime') WHERE id = ?3",
        params![status, reason.unwrap_or_else(|| "Rest entfällt".into()).trim(), id],
    )?;
    Ok(())
}

/// Unterschrift eines Belegs ansehen (Schreibrecht).
#[tauri::command(async)]
pub fn beleg_signature(state: State<'_, AppState>, id: i64) -> Result<String> {
    let conn = lock(&state)?;
    let (ws, sig): (i64, String) = conn
        .query_row("SELECT workspace_id, signature FROM handovers WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| AppError::Invalid("Diesen Beleg gibt es nicht.".into()))?;
    need_write(&state, ws)?;
    Ok(sig)
}

/// Belege eines Geräts (Ausgabe/Rücknahme), neueste zuerst.
#[tauri::command(async)]
pub fn device_belege(state: State<'_, AppState>, workspace_id: i64, device_id: i64) -> Result<Vec<Beleg>> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    if crate::devices::device_by_id(&conn, device_id)?.workspace_id != workspace_id {
        return invalid("Dieses Gerät gehört zu einer anderen Firma.");
    }
    let mut v = beleg_where(&conn, "h.id IN (SELECT handover_id FROM handover_items WHERE device_id = ?1)", device_id)?;
    v.retain(|b| b.lines.iter().any(|l| l.device_id == Some(device_id)));
    v.reverse();
    Ok(v)
}
