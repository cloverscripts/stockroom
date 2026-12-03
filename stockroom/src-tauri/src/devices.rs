//! Einzelgeräte (Arbeitsmittel) mit Geräte-ID = QR-Inhalt, TÜV-Termin und Status.
//! Ein Material mit Geräten ist „geräteverwaltet“: sein Bestand = Anzahl verfügbarer Geräte.
//! Ausgabe/Rücknahme läuft über `assignments` (je Gerät eine Ausgabe mit Menge 1).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::auth::{need_write, need_ws};
use crate::commands::{check_workspace, lock, log, Log};
use crate::error::{invalid, AppError, Result};
use crate::AppState;

pub const STATUSES: [&str; 5] = ["available", "out", "repair", "tuev", "retired"];

pub fn status_label(s: &str) -> &'static str {
    match s {
        "available" => "Verfügbar",
        "out" => "Ausgegeben",
        "repair" => "In Reparatur",
        "tuev" => "Beim TÜV",
        "retired" => "Ausgesondert",
        _ => "Unbekannt",
    }
}

/// Vergleichsschlüssel einer Geräte-ID: nur Buchstaben/Ziffern, groß.
/// „zir-1“, „ZIR 1“ und „ZIR1“ sind dasselbe Gerät.
pub fn code_key(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric() && *c != 'ß').flat_map(char::to_uppercase).collect()
}

/// Scanner mit US-Tastatur an deutschem Windows vertauscht Y und Z.
fn swap_yz(k: &str) -> String {
    k.chars().map(|c| match c { 'Y' => 'Z', 'Z' => 'Y', o => o }).collect()
}

/// Natürliche Sortierung: „ZIR 2“ vor „ZIR 10“.
fn natural_key(s: &str) -> (String, u64) {
    let t = s.trim();
    let digits: String = t.chars().rev().take_while(|c| c.is_ascii_digit()).collect::<Vec<_>>().into_iter().rev().collect();
    let head = t[..t.len() - digits.len()].to_lowercase();
    (head, digits.parse().unwrap_or(0))
}

/// Heute (lokal) als „JJJJ-MM-TT“.
pub fn today(conn: &Connection) -> Result<String> {
    Ok(conn.query_row("SELECT date('now','localtime')", [], |r| r.get(0))?)
}

/// Bestand eines geräteverwalteten Materials = verfügbare Geräte.
pub fn sync_qty(conn: &Connection, material_id: i64) -> Result<()> {
    conn.execute(
        "UPDATE materials SET quantity = (SELECT COUNT(*) FROM devices WHERE material_id = ?1 AND status = 'available')
          WHERE id = ?1 AND EXISTS (SELECT 1 FROM devices WHERE material_id = ?1)",
        [material_id],
    )?;
    Ok(())
}

pub fn is_tracked(conn: &Connection, material_id: i64) -> Result<bool> {
    Ok(conn.query_row("SELECT EXISTS (SELECT 1 FROM devices WHERE material_id = ?1)", [material_id], |r| r.get(0))?)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: i64,
    pub workspace_id: i64,
    pub material_id: i64,
    pub material_name: String,
    pub code: String,
    pub serial: String,
    pub model: String,
    pub maker: String,
    pub location: String,
    pub condition: String,
    pub status: String,
    /// Nächste TÜV-Prüfung „JJJJ-MM-TT“; None = keine Prüfung nötig
    pub tuev_due: Option<String>,
    pub notes: String,
    pub holder_id: Option<i64>,
    pub holder_name: Option<String>,
    pub out_since: Option<String>,
    pub assignment_id: Option<i64>,
}

const DEVICE_SELECT: &str = "
    SELECT d.id, d.workspace_id, d.material_id, m.name, d.code, d.serial, d.model, d.maker, d.location,
           d.condition, d.status, d.tuev_due, d.notes, a.worker_id, w.name, a.assigned_at, a.id
      FROM devices d
      JOIN materials m ON m.id = d.material_id
      LEFT JOIN assignments a ON a.device_id = d.id AND a.closed_at IS NULL
      LEFT JOIN workers w ON w.id = a.worker_id";

fn device_from_row(r: &rusqlite::Row) -> rusqlite::Result<Device> {
    Ok(Device {
        id: r.get(0)?, workspace_id: r.get(1)?, material_id: r.get(2)?, material_name: r.get(3)?,
        code: r.get(4)?, serial: r.get(5)?, model: r.get(6)?, maker: r.get(7)?, location: r.get(8)?,
        condition: r.get(9)?, status: r.get(10)?, tuev_due: r.get(11)?, notes: r.get(12)?,
        holder_id: r.get(13)?, holder_name: r.get(14)?, out_since: r.get(15)?, assignment_id: r.get(16)?,
    })
}

pub fn device_by_id(conn: &Connection, id: i64) -> Result<Device> {
    conn.query_row(&format!("{DEVICE_SELECT} WHERE d.id = ?1"), [id], device_from_row)
        .optional()?
        .ok_or_else(|| AppError::Invalid("Dieses Gerät gibt es nicht mehr.".into()))
}

pub fn device_by_key(conn: &Connection, ws: i64, key: &str) -> Result<Option<Device>> {
    Ok(conn
        .query_row(&format!("{DEVICE_SELECT} WHERE d.workspace_id = ?1 AND d.code_key = ?2"), params![ws, key], device_from_row)
        .optional()?)
}

#[tauri::command(async)]
pub fn list_devices(state: State<'_, AppState>, workspace_id: i64) -> Result<Vec<Device>> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    let mut stmt = conn.prepare(&format!("{DEVICE_SELECT} WHERE d.workspace_id = ?1"))?;
    let mut v = stmt.query_map([workspace_id], device_from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    v.sort_by(|a, b| a.material_name.to_lowercase().cmp(&b.material_name.to_lowercase()).then(natural_key(&a.code).cmp(&natural_key(&b.code))));
    Ok(v)
}

/// Gescannte Geräte-ID nachschlagen (tolerant: Leerzeichen, Bindestrich, Groß/klein, Y/Z-Dreher).
#[tauri::command(async)]
pub fn scan_device(state: State<'_, AppState>, workspace_id: i64, code: String) -> Result<Device> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    let key = code_key(&code);
    if key.is_empty() {
        return invalid("Leerer Scan.");
    }
    if let Some(d) = device_by_key(&conn, workspace_id, &key)? {
        return Ok(d);
    }
    if let Some(d) = device_by_key(&conn, workspace_id, &swap_yz(&key))? {
        return Ok(d);
    }
    invalid(format!("Kein Gerät mit der ID „{}“ in dieser Firma.", code.trim()))
}

fn valid_ymd(y: i64, m: i64, d: i64) -> bool {
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let dim = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    (1900..=2200).contains(&y) && (1..=12).contains(&m) && d >= 1 && d <= dim[(m - 1) as usize]
}

/// TÜV-Angabe lesen: Datum (ISO, TT.MM.JJJJ, MM/JJJJ, Excel-Zahl) → Some, „Keine … nötig“/leer → None.
pub fn parse_tuev(raw: &str) -> std::result::Result<Option<String>, String> {
    let s = raw.trim();
    let low = s.to_lowercase();
    if s.is_empty() || s == "-" || low.contains("kein") || low.contains("nicht") || low == "nein" {
        return Ok(None);
    }
    let nums: Vec<i64> = s.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).filter_map(|p| p.parse().ok()).collect();
    let date = if let Ok(v) = s.replace(',', ".").parse::<f64>() {
        crate::import::serial_to_iso(v)
    } else if nums.len() >= 3 && s.as_bytes().get(4) == Some(&b'-') {
        Some((nums[0], nums[1], nums[2])).filter(|&(y, m, d)| valid_ymd(y, m, d)).map(|(y, m, d)| format!("{y:04}-{m:02}-{d:02}"))
    } else if nums.len() == 3 {
        let (d, m, y) = (nums[0], nums[1], if nums[2] < 100 { nums[2] + 2000 } else { nums[2] });
        Some((y, m, d)).filter(|&(y, m, d)| valid_ymd(y, m, d)).map(|(y, m, d)| format!("{y:04}-{m:02}-{d:02}"))
    } else if nums.len() == 2 {
        let (m, y) = (nums[0], if nums[1] < 100 { nums[1] + 2000 } else { nums[1] });
        Some((y, m)).filter(|&(y, m)| valid_ymd(y, m, 1)).map(|(y, m)| format!("{y:04}-{m:02}-01"))
    } else {
        None
    };
    date.map(Some).ok_or_else(|| format!("TÜV-Angabe „{s}“ ist kein Datum."))
}

/// Material (Geräte-Art) mit diesem Namen finden oder anlegen. Gibt die ID zurück.
pub fn material_for(conn: &Connection, ws: i64, name: &str, category: &str) -> Result<i64> {
    let want = name.trim().to_lowercase();
    let mut stmt = conn.prepare("SELECT id, name FROM materials WHERE workspace_id = ?1")?;
    let found = stmt
        .query_map([ws], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
        .filter_map(|r| r.ok())
        .find(|(_, n)| n.to_lowercase() == want);
    if let Some((id, _)) = found {
        return Ok(id);
    }
    conn.execute(
        "INSERT INTO materials (workspace_id, name, unit, quantity, category) VALUES (?1, ?2, 'Stk', 0, ?3)",
        params![ws, name.trim(), category.trim()],
    )?;
    let id = conn.last_insert_rowid();
    log(conn, Log { workspace_id: ws, material_id: Some(id), material_name: name.trim(), unit: "Stk", worker_name: None, kind: "create", quantity: 0.0, note: "Geräte-Art" })?;
    Ok(id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInput {
    pub id: Option<i64>,
    pub workspace_id: i64,
    /// Geräte-Art (Bezeichnung); wird bei Bedarf als Material angelegt
    pub material_name: String,
    pub code: String,
    pub serial: Option<String>,
    pub model: Option<String>,
    pub maker: Option<String>,
    pub location: Option<String>,
    pub condition: Option<String>,
    pub status: Option<String>,
    /// leer = keine TÜV-Prüfung nötig
    pub tuev_due: Option<String>,
    pub notes: Option<String>,
}

/// Gemeinsamer Teil von Speichern und Import (in einer offenen Transaktion).
fn upsert_device(conn: &Connection, i: &DeviceInput) -> Result<i64> {
    let ws = i.workspace_id;
    let code = i.code.trim().to_string();
    let key = code_key(&code);
    if key.is_empty() {
        return invalid("Bitte eine Geräte-ID eingeben (z. B. ZIR 1).");
    }
    if i.material_name.trim().is_empty() {
        return invalid(format!("Gerät „{code}“: Bitte eine Bezeichnung (Geräte-Art) angeben."));
    }
    let clash: Option<i64> = conn
        .query_row("SELECT id FROM devices WHERE workspace_id = ?1 AND code_key = ?2 AND id IS NOT ?3", params![ws, key, i.id], |r| r.get(0))
        .optional()?;
    if clash.is_some() {
        return invalid(format!("Die Geräte-ID „{code}“ gibt es in dieser Firma schon."));
    }
    let tuev = parse_tuev(i.tuev_due.as_deref().unwrap_or("")).map_err(AppError::Invalid)?;
    let status = i.status.clone().unwrap_or_else(|| "available".into());
    if !STATUSES.contains(&status.as_str()) || status == "out" {
        return invalid(format!("Gerät „{code}“: Status „{status}“ ist hier nicht erlaubt."));
    }
    let t = |o: &Option<String>| o.clone().unwrap_or_default().trim().to_string();
    let cond = Some(t(&i.condition)).filter(|c| !c.is_empty()).unwrap_or_else(|| "Gut".into());
    let mid = material_for(conn, ws, &i.material_name, "")?;
    if !is_tracked(conn, mid)? {
        // Ein Mengen-Material mit Bestand würde sonst stillschweigend umgestellt.
        let (q, open): (f64, i64) = conn.query_row(
            "SELECT quantity, (SELECT COUNT(*) FROM assignments WHERE material_id = ?1 AND closed_at IS NULL) FROM materials WHERE id = ?1",
            [mid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if q > 0.0 || open > 0 {
            return invalid(format!(
                "„{}“ wird schon als Mengen-Material mit Bestand geführt. Bitte für die Geräte eine andere Bezeichnung wählen.",
                i.material_name.trim()
            ));
        }
    }
    let id = match i.id {
        Some(id) => {
            let old = device_by_id(conn, id)?;
            if old.workspace_id != ws {
                return invalid("Dieses Gerät gehört zu einer anderen Firma.");
            }
            // Ausgegebene Geräte behalten ihren Status, bis sie zurückgenommen werden.
            let status = if old.status == "out" { "out".to_string() } else { status };
            conn.execute(
                "UPDATE devices SET material_id=?1, code=?2, code_key=?3, serial=?4, model=?5, maker=?6, location=?7,
                        condition=?8, status=?9, tuev_due=?10, notes=?11 WHERE id=?12",
                params![mid, code, key, t(&i.serial), t(&i.model), t(&i.maker), t(&i.location), cond, status, tuev, t(&i.notes), id],
            )?;
            if old.material_id != mid {
                sync_qty(conn, old.material_id)?;
            }
            id
        }
        None => {
            conn.execute(
                "INSERT INTO devices (workspace_id, material_id, code, code_key, serial, model, maker, location, condition, status, tuev_due, notes)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![ws, mid, code, key, t(&i.serial), t(&i.model), t(&i.maker), t(&i.location), cond, status, tuev, t(&i.notes)],
            )?;
            conn.last_insert_rowid()
        }
    };
    sync_qty(conn, mid)?;
    Ok(id)
}

#[tauri::command(async)]
pub fn save_device(state: State<'_, AppState>, input: DeviceInput) -> Result<i64> {
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    check_workspace(&tx, input.workspace_id)?;
    need_write(&state, input.workspace_id)?;
    let id = upsert_device(&tx, &input)?;
    tx.commit()?;
    Ok(id)
}

#[tauri::command(async)]
pub fn delete_device(state: State<'_, AppState>, id: i64) -> Result<()> {
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let d = device_by_id(&tx, id)?;
    need_write(&state, d.workspace_id)?;
    if d.status == "out" {
        return invalid(format!("„{}“ ist noch bei {}. Bitte zuerst zurücknehmen.", d.code, d.holder_name.unwrap_or_default()));
    }
    tx.execute("DELETE FROM devices WHERE id = ?1", [id])?;
    sync_qty(&tx, d.material_id)?;
    tx.commit()?;
    Ok(())
}

/// Status von Hand setzen: verfügbar, in Reparatur, beim TÜV, ausgesondert.
#[tauri::command(async)]
pub fn set_device_status(state: State<'_, AppState>, id: i64, status: String, note: Option<String>, tuev_due: Option<String>) -> Result<()> {
    if !STATUSES.contains(&status.as_str()) || status == "out" {
        return invalid("Ausgeben geht nur per Scan bei „Ausgabe“.");
    }
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let d = device_by_id(&tx, id)?;
    need_write(&state, d.workspace_id)?;
    if d.status == "out" {
        return invalid(format!("„{}“ ist noch bei {}. Bitte zuerst zurücknehmen.", d.code, d.holder_name.unwrap_or_default()));
    }
    // Nach bestandener Prüfung kann gleich der neue TÜV-Termin mitkommen.
    let due = match tuev_due {
        Some(t) => parse_tuev(&t).map_err(AppError::Invalid)?,
        None => d.tuev_due.clone(),
    };
    tx.execute("UPDATE devices SET status = ?1, tuev_due = ?2 WHERE id = ?3", params![status, due, id])?;
    sync_qty(&tx, d.material_id)?;
    let note = note.unwrap_or_default();
    let text = format!("{}: {}{}", d.code, status_label(&status), if note.trim().is_empty() { String::new() } else { format!(" – {}", note.trim()) });
    log(&tx, Log { workspace_id: d.workspace_id, material_id: Some(d.material_id), material_name: &d.material_name, unit: "Stk", worker_name: None, kind: "device", quantity: 0.0, note: &text })?;
    tx.commit()?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceRow {
    pub material_name: Option<String>,
    pub code: Option<String>,
    pub serial: Option<String>,
    pub model: Option<String>,
    pub maker: Option<String>,
    pub location: Option<String>,
    pub condition: Option<String>,
    /// Text wie in der Liste: „Verfuegbar“, „Beim TÜV“, „In Reparatur“ …
    pub status: Option<String>,
    pub tuev_due: Option<String>,
    pub notes: Option<String>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeviceImportResult {
    created: usize,
    updated: usize,
    skipped: usize,
    types: usize,
    /// (Zeile in der Datei, Fehler)
    errors: Vec<(usize, String)>,
}

fn status_from_text(s: &str) -> (&'static str, &'static str) {
    let l = s.to_lowercase().replace('ü', "ue");
    if l.contains("tuev") || l.contains("tüv") { ("tuev", "") }
    else if l.contains("repar") { ("repair", "") }
    else if l.contains("ausgesondert") || l.contains("verschrott") { ("retired", "") }
    else if l.contains("ausgeliehen") || l.contains("ausgegeben") { ("available", "laut Liste ausgeliehen – bitte per Scan ausgeben") }
    else { ("available", "") }
}

/// Geräteliste importieren (eine Zeile = ein Gerät). mode "skip" (Standard) oder "update".
/// `first_line` = Zeilennummer der ersten Datenzeile in der Datei (für Fehlermeldungen).
#[tauri::command(async)]
pub fn import_devices(state: State<'_, AppState>, workspace_id: i64, rows: Vec<DeviceRow>, mode: Option<String>, first_line: Option<usize>) -> Result<DeviceImportResult> {
    if rows.len() > 20_000 {
        return invalid("Zu viele Zeilen (höchstens 20 000 je Import).");
    }
    let update = mode.as_deref() == Some("update");
    let line0 = first_line.unwrap_or(2);
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    check_workspace(&tx, workspace_id)?;
    need_write(&state, workspace_id)?;
    let types_before: i64 = tx.query_row("SELECT COUNT(*) FROM materials WHERE workspace_id = ?1", [workspace_id], |r| r.get(0))?;
    let mut res = DeviceImportResult::default();
    for (n, r) in rows.iter().enumerate() {
        let line = line0 + n;
        let code = r.code.clone().unwrap_or_default();
        if code.trim().is_empty() {
            res.errors.push((line, "Geräte-ID fehlt".into()));
            continue;
        }
        let existing: Option<i64> = tx
            .query_row("SELECT id FROM devices WHERE workspace_id = ?1 AND code_key = ?2", params![workspace_id, code_key(&code)], |q| q.get(0))
            .optional()?;
        if existing.is_some() && !update {
            res.skipped += 1;
            continue;
        }
        let (status, extra) = status_from_text(r.status.as_deref().unwrap_or(""));
        let mut notes = r.notes.clone().unwrap_or_default();
        if !extra.is_empty() {
            notes = if notes.trim().is_empty() { extra.to_string() } else { format!("{notes} ({extra})") };
        }
        let input = DeviceInput {
            id: existing, workspace_id, material_name: r.material_name.clone().unwrap_or_default(), code,
            serial: r.serial.clone(), model: r.model.clone(), maker: r.maker.clone(), location: r.location.clone(),
            condition: r.condition.clone(), status: Some(status.into()), tuev_due: r.tuev_due.clone(), notes: Some(notes),
        };
        tx.execute_batch("SAVEPOINT row")?;
        match upsert_device(&tx, &input) {
            Ok(_) => {
                tx.execute_batch("RELEASE row")?;
                if existing.is_some() { res.updated += 1 } else { res.created += 1 }
            }
            Err(e) => {
                tx.execute_batch("ROLLBACK TO row; RELEASE row")?;
                res.errors.push((line, e.to_string()));
            }
        }
    }
    let types_after: i64 = tx.query_row("SELECT COUNT(*) FROM materials WHERE workspace_id = ?1", [workspace_id], |r| r.get(0))?;
    res.types = (types_after - types_before).max(0) as usize;
    if res.created + res.updated > 0 {
        let note = format!("{} Geräte importiert", res.created + res.updated);
        log(&tx, Log { workspace_id, material_id: None, material_name: "Geräteliste", unit: "Stk", worker_name: None, kind: "import", quantity: (res.created + res.updated) as f64, note: &note })?;
    }
    tx.commit()?;
    Ok(res)
}

/// „2027-12-01“ → „01.12.2027“
pub fn de_date(iso: &str) -> String {
    let p: Vec<&str> = iso.get(..10).unwrap_or(iso).split('-').collect();
    if p.len() == 3 { format!("{}.{}.{}", p[2], p[1], p[0]) } else { iso.to_string() }
}

/// Gescannte Geräte zurücknehmen. `defect` = Gerät kommt kaputt zurück → „In Reparatur“.
#[tauri::command(async)]
pub fn return_devices(state: State<'_, AppState>, workspace_id: i64, device_ids: Vec<i64>, defect: Option<bool>, note: Option<String>) -> Result<usize> {
    let mut ids = device_ids;
    ids.sort_unstable();
    ids.dedup();
    if ids.is_empty() {
        return invalid("Bitte zuerst Geräte scannen.");
    }
    let defect = defect.unwrap_or(false);
    let note = note.unwrap_or_default().trim().to_string();
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let sess = need_write(&state, workspace_id)?;
    let mut lines: Vec<(i64, i64, String, String, i64, Option<i64>, Option<i64>)> = Vec::new();
    for id in &ids {
        let d = device_by_id(&tx, *id)?;
        if d.workspace_id != workspace_id {
            return invalid(format!("„{}“ gehört zu einer anderen Firma.", d.code));
        }
        if let Some(aid) = d.assignment_id {
            let (rid, wid): (Option<i64>, Option<i64>) = tx.query_row("SELECT request_id, worker_id FROM assignments WHERE id = ?1", [aid], |r| Ok((r.get(0)?, r.get(1)?)))?;
            lines.push((d.material_id, d.id, format!("{} {}", d.material_name, d.code), if defect { "Defekt".into() } else { d.condition.clone() }, aid, rid, wid));
        }
        let (Some(aid), Some(holder)) = (d.assignment_id, d.holder_name.clone()) else {
            return invalid(format!("„{}“ ist gar nicht ausgegeben ({}).", d.code, status_label(&d.status)));
        };
        tx.execute(
            "UPDATE assignments SET returned = quantity - consumed, closed_at = datetime('now','localtime') WHERE id = ?1",
            [aid],
        )?;
        let (status, cond) = if defect { ("repair", "Defekt") } else { ("available", d.condition.as_str()) };
        tx.execute("UPDATE devices SET status = ?1, condition = ?2 WHERE id = ?3", params![status, cond, d.id])?;
        sync_qty(&tx, d.material_id)?;
        let mut text = format!("Gerät {}", d.code);
        if defect { text.push_str(" – defekt, in Reparatur") }
        if !note.is_empty() { text.push_str(&format!(" – {note}")) }
        log(&tx, Log { workspace_id, material_id: Some(d.material_id), material_name: &d.material_name, unit: "Stk", worker_name: Some(&holder), kind: "return", quantity: 1.0, note: &text })?;
    }
    // Rücknahmebeleg mit Zustand je Gerät
    let same = |f: fn(&(i64, i64, String, String, i64, Option<i64>, Option<i64>)) -> Option<i64>| {
        let first = lines.first().and_then(f);
        if lines.iter().all(|l| f(l) == first) { first } else { None }
    };
    let (rid, wid) = (same(|l| l.5), same(|l| l.6));
    let number = crate::anforderung::next_number(&tx, "R", "handovers")?;
    let clerk: String = tx.query_row("SELECT display_name FROM users WHERE id = ?1", [sess.user_id], |r| r.get(0)).unwrap_or_default();
    tx.execute(
        "INSERT INTO handovers (workspace_id, request_id, kind, number, worker_id, clerk, note) VALUES (?1, ?2, 'in', ?3, ?4, ?5, ?6)",
        params![workspace_id, rid, number, wid, clerk, note],
    )?;
    let hid = tx.last_insert_rowid();
    for (mid, did, label, cond, aid, _, _) in &lines {
        tx.execute(
            "INSERT INTO handover_items (handover_id, material_id, device_id, label, quantity, condition, assignment_id) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6)",
            params![hid, mid, did, label, cond, aid],
        )?;
    }
    tx.commit()?;
    Ok(ids.len())
}

/// QR-Codes als SVG (für Etiketten). Inhalt = Geräte-ID, keine Personendaten.
#[tauri::command(async)]
pub fn qr_svgs(state: State<'_, AppState>, texts: Vec<String>) -> Result<Vec<String>> {
    crate::auth::session(&state)?;
    if texts.len() > 5_000 {
        return invalid("Zu viele Etiketten auf einmal (höchstens 5000).");
    }
    texts
        .iter()
        .map(|t| {
            let code = qrcode::QrCode::with_error_correction_level(t.trim().as_bytes(), qrcode::EcLevel::M)
                .map_err(|_| AppError::Invalid(format!("„{t}“ ist zu lang für einen QR-Code.")))?;
            Ok(code
                .render::<qrcode::render::svg::Color>()
                .quiet_zone(true)
                .min_dimensions(120, 120)
                .build())
        })
        .collect()
}
