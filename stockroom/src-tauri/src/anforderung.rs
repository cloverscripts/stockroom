//! Materialanforderungen: Ein Arbeiter trägt Namen, Firma und gewünschte Geräte-Arten ein
//! und unterschreibt. Das Lager gibt danach per Scan aus (`devices::issue_devices`).
//! Selbst eingetragene Namen werden erst bei der Ausgabe zu Mitarbeitern.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::auth::{need_write, need_ws};
use crate::commands::{check_workspace, lock};
use crate::error::{invalid, AppError, Result};
use crate::AppState;

/// Höchstgröße einer Unterschrift (PNG als data-URL).
pub const MAX_SIGNATURE: usize = 400_000;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ReqItem {
    pub material_id: Option<i64>,
    pub name: String,
    pub count: i64,
}

/// Position einer Anfrage mit Fortschritt („2 von 4“).
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ReqLine {
    pub material_id: Option<i64>,
    pub name: String,
    pub count: i64,
    pub issued: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialRequest {
    pub id: i64,
    pub number: String,
    pub pickup_code: String,
    pub worker_id: Option<i64>,
    pub worker_name: Option<String>,
    pub firm_id: Option<i64>,
    pub person_name: String,
    pub company: String,
    pub items: Vec<ReqLine>,
    pub note: String,
    pub source: String,
    pub status: String,
    pub reason: String,
    pub created_at: String,
    pub done_at: Option<String>,
    pub has_signature: bool,
    /// Anzahl Übergabebelege zu diesem Vorgang
    pub handovers: i64,
}

pub const REQUEST_SELECT: &str = "SELECT r.id, r.number, r.pickup_code, r.worker_id, w.name, r.firm_id, r.person_name, r.company, r.items, r.note,
        r.source, r.status, r.reason, r.created_at, r.done_at, r.signature <> '', (SELECT COUNT(*) FROM handovers h WHERE h.request_id = r.id AND h.kind = 'out'), r.workspace_id
   FROM material_requests r LEFT JOIN workers w ON w.id = r.worker_id";

/// Zeile → Anfrage (+ Firma); Fortschritt je Position aus den Übergabebelegen.
pub fn request_from_row(conn: &Connection, r: &rusqlite::Row) -> rusqlite::Result<(MaterialRequest, i64)> {
    let id: i64 = r.get(0)?;
    let raw: Vec<ReqItem> = serde_json::from_str(&r.get::<_, String>(8)?).unwrap_or_default();
    let mut stmt = conn.prepare_cached(
        "SELECT i.material_id, SUM(i.quantity) FROM handover_items i JOIN handovers h ON h.id = i.handover_id
          WHERE h.request_id = ?1 AND h.kind = 'out' GROUP BY i.material_id",
    )?;
    let done: Vec<(Option<i64>, f64)> = stmt.query_map([id], |q| Ok((q.get(0)?, q.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    let items = raw.into_iter().map(|i| {
        let issued = done.iter().find(|(m, _)| m.is_some() && *m == i.material_id).map(|(_, q)| *q).unwrap_or(0.0);
        ReqLine { material_id: i.material_id, name: i.name, count: i.count, issued }
    }).collect();
    Ok((MaterialRequest {
        id, number: r.get(1)?, pickup_code: r.get(2)?, worker_id: r.get(3)?, worker_name: r.get(4)?, firm_id: r.get(5)?,
        person_name: r.get(6)?, company: r.get(7)?, items, note: r.get(9)?, source: r.get(10)?, status: r.get(11)?,
        reason: r.get(12)?, created_at: r.get(13)?, done_at: r.get(14)?, has_signature: r.get(15)?, handovers: r.get(16)?,
    }, r.get(17)?))
}

/// Ergebnis einer neuen Anfrage: Vorgangsnummer + Abholcode (QR-Inhalt).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRequest {
    pub id: i64,
    pub number: String,
    pub pickup_code: String,
}

pub const PICKUP_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// Nächste Vorgangsnummer „V-JJJJ-NNNN“.
pub fn next_number(conn: &Connection, prefix: &str, table: &str) -> Result<String> {
    let year: String = conn.query_row("SELECT strftime('%Y','now','localtime')", [], |r| r.get(0))?;
    let head = format!("{prefix}-{year}-");
    let n: i64 = conn.query_row(
        &format!("SELECT COALESCE(MAX(CAST(substr(number, ?2) AS INTEGER)), 0) + 1 FROM {table} WHERE number LIKE ?1 || '%'"),
        params![head, head.chars().count() as i64 + 1],
        |r| r.get(0),
    )?;
    Ok(format!("{head}{n:04}"))
}

/// Eingaben prüfen und speichern (gemeinsam für App, Partner-Link und Web-Formular).
/// Name und Unterschrift sind freiwillig; die Anfrage ändert keinen Bestand.
#[allow(clippy::too_many_arguments)]
pub fn insert_request(
    conn: &Connection,
    ws: i64,
    worker_id: Option<i64>,
    firm_id: Option<i64>,
    person_name: &str,
    company: &str,
    items: &[ReqItem],
    note: &str,
    signature: &str,
    source: &str,
    web_id: Option<&str>,
    codes: Option<(&str, &str)>,
) -> Result<NewRequest> {
    let person = person_name.trim();
    if person.chars().count() > 120 || company.trim().chars().count() > 120 || note.trim().chars().count() > 1000 {
        return invalid("Eine Angabe ist zu lang.");
    }
    let items: Vec<ReqItem> = items
        .iter()
        .filter(|i| !i.name.trim().is_empty() && i.count > 0)
        .map(|i| ReqItem { material_id: i.material_id, name: i.name.trim().chars().take(120).collect(), count: i.count.min(999) })
        .collect();
    if items.is_empty() {
        return invalid("Bitte mindestens ein Material mit Anzahl auswählen.");
    }
    if items.len() > 100 {
        return invalid("Zu viele Positionen (höchstens 100).");
    }
    if !signature.is_empty() && (!signature.starts_with("data:image/png;base64,") || signature.len() < 200) {
        return invalid("Die Unterschrift ist ungültig. Bitte neu unterschreiben oder leer lassen.");
    }
    if signature.len() > MAX_SIGNATURE {
        return invalid("Die Unterschrift ist zu groß. Bitte neu unterschreiben.");
    }
    let check = |id: i64| -> Result<String> {
        let (n, wws): (String, i64) = conn
            .query_row("SELECT name, workspace_id FROM workers WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?
            .ok_or_else(|| AppError::Invalid("Diesen Empfänger gibt es nicht mehr.".into()))?;
        if wws != ws {
            return invalid("Dieser Empfänger gehört zu einer anderen Firma.");
        }
        Ok(n)
    };
    let name = match worker_id {
        Some(w) if person.is_empty() => check(w)?,
        Some(w) => { check(w)?; person.to_string() }
        None => person.to_string(),
    };
    let company = match firm_id { Some(f) => check(f)?, None => company.trim().to_string() };
    let (number, pickup) = match codes {
        Some((n, p)) => (n.to_string(), p.to_string()),
        None => (next_number(conn, "V", "material_requests")?, format!("AB-{}", crate::webform::random(8, PICKUP_ALPHABET))),
    };
    let items_json = serde_json::to_string(&items).map_err(|e| AppError::Invalid(e.to_string()))?;
    conn.execute(
        "INSERT INTO material_requests (workspace_id, worker_id, firm_id, person_name, company, items, note, signature, source, web_id, number, pickup_code)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![ws, worker_id, firm_id, name, company, items_json, note.trim(), signature, source, web_id, number, pickup],
    )?;
    Ok(NewRequest { id: conn.last_insert_rowid(), number, pickup_code: pickup })
}

/// Anforderung am Lager-PC/Tablet abgeben (jedes Konto mit Zugriff auf die Firma).
#[tauri::command(async)]
pub fn submit_material_request(
    state: State<'_, AppState>,
    workspace_id: i64,
    worker_id: Option<i64>,
    firm_id: Option<i64>,
    person_name: Option<String>,
    company: Option<String>,
    items: Vec<ReqItem>,
    note: Option<String>,
    signature: Option<String>,
) -> Result<NewRequest> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    check_workspace(&conn, workspace_id)?;
    insert_request(
        &conn, workspace_id, worker_id, firm_id, person_name.as_deref().unwrap_or(""), company.as_deref().unwrap_or(""),
        &items, note.as_deref().unwrap_or(""), signature.as_deref().unwrap_or(""), "app", None, None,
    )
}

#[tauri::command(async)]
pub fn list_material_requests(state: State<'_, AppState>, workspace_id: i64, open_only: Option<bool>) -> Result<Vec<MaterialRequest>> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    let mut stmt = conn.prepare(&format!(
        "{REQUEST_SELECT} WHERE r.workspace_id = ?1 AND (?2 = 0 OR r.status = 'open') ORDER BY (r.status <> 'open'), r.id DESC LIMIT 500"
    ))?;
    let rows = stmt.query_map(params![workspace_id, open_only.unwrap_or(false)], |r| request_from_row(&conn, r).map(|x| x.0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Unterschrift ansehen: nur Konten mit Schreibrecht (Admin/Dispo).
#[tauri::command(async)]
pub fn request_signature(state: State<'_, AppState>, id: i64) -> Result<String> {
    let conn = lock(&state)?;
    let (ws, sig): (i64, String) = conn
        .query_row("SELECT workspace_id, signature FROM material_requests WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| AppError::Invalid("Diese Anforderung gibt es nicht mehr.".into()))?;
    need_write(&state, ws)?;
    Ok(sig)
}

#[tauri::command(async)]
pub fn reject_material_request(state: State<'_, AppState>, id: i64, reason: Option<String>) -> Result<()> {
    let conn = lock(&state)?;
    let (ws, status): (i64, String) = conn
        .query_row("SELECT workspace_id, status FROM material_requests WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| AppError::Invalid("Diese Anforderung gibt es nicht mehr.".into()))?;
    need_write(&state, ws)?;
    if status != "open" {
        return invalid("Diese Anforderung ist bereits erledigt.");
    }
    conn.execute(
        "UPDATE material_requests SET status = 'rejected', reason = ?1, done_at = datetime('now','localtime') WHERE id = ?2",
        params![reason.unwrap_or_default().trim(), id],
    )?;
    Ok(())
}
