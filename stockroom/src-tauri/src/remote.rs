//! Lokales Netzwerk: Der Admin-PC stellt die Daten bereit (kleiner HTTP-Server),
//! Mitarbeiter-PCs verbinden sich per Einladungscode. Mitarbeiter ändern nichts direkt,
//! sondern senden Änderungsanfragen, die ein Administrator annimmt oder ablehnt.

use std::{io::Read, path::PathBuf, sync::Arc, time::Duration};

use argon2::password_hash::rand_core::{OsRng, RngCore};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

use crate::auth::{self, need_admin, session, Session};
use crate::commands;
use crate::error::{invalid, AppError, Result};
use crate::AppState;

pub const PORT: u16 = 47800;
/// UDP-Port, auf dem der Admin-PC „Wer hat Code X?“ beantwortet.
pub const DISCOVERY_PORT: u16 = 47801;

/// Feste Kennung dieses Admin-PCs (damit Mitarbeiter-PCs ihn nach IP-Wechsel wiederfinden).
fn server_id(conn: &Connection) -> rusqlite::Result<String> {
    let v: Option<String> = conn.query_row("SELECT value FROM settings WHERE key = 'network.id'", [], |r| r.get(0)).optional()?;
    if let Some(v) = v {
        return Ok(v);
    }
    let id = new_token()[..16].to_string();
    conn.execute("INSERT INTO settings (key, value) VALUES ('network.id', ?1)", [&id])?;
    Ok(id)
}

/// Code normalisieren: „k7q2 m9xp“, „K7Q2M9XP“ → „K7Q2-M9XP“.
fn norm_code(s: &str) -> Option<String> {
    let c: String = s.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_uppercase();
    (c.len() == 8).then(|| format!("{}-{}", &c[..4], &c[4..]))
}

/// Admin-PC: beantwortet Suchanfragen im lokalen Netz („SR1?CODE“ → „SR1!port\tid\tfirma“).
fn start_discovery(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut sock = None;
        for _ in 0..10 {
            match std::net::UdpSocket::bind(("0.0.0.0", DISCOVERY_PORT)) {
                Ok(s) => { sock = Some(s); break; }
                Err(_) => std::thread::sleep(Duration::from_millis(300)),
            }
        }
        let Some(sock) = sock else { return };
        let _ = sock.set_read_timeout(Some(Duration::from_secs(1)));
        let mut buf = [0u8; 256];
        loop {
            let st = app.state::<AppState>();
            if st.server.lock().map(|s| s.is_none()).unwrap_or(true) {
                return;
            }
            let Ok((n, from)) = sock.recv_from(&mut buf) else { continue };
            let msg = String::from_utf8_lossy(&buf[..n]).to_string();
            let Some(token) = msg.strip_prefix("SR1?").map(|t| t.trim().to_string()) else { continue };
            let reply = {
                let Ok(conn) = st.conn.lock() else { continue };
                let id = server_id(&conn).unwrap_or_default();
                let company: Option<String> = if !id.is_empty() && token.eq_ignore_ascii_case(&id) {
                    Some(String::new())
                } else {
                    norm_code(&token).and_then(|code| {
                        conn.query_row(
                            "SELECT w.name FROM invites i JOIN workspaces w ON w.id = i.workspace_id WHERE i.code = ?1 AND i.revoked = 0",
                            [code],
                            |r| r.get(0),
                        )
                        .optional()
                        .ok()
                        .flatten()
                    })
                };
                company.map(|c| format!("SR1!{PORT}\t{id}\t{c}"))
            };
            if let Some(r) = reply {
                let _ = sock.send_to(r.as_bytes(), from);
            }
        }
    });
}

/// Mitarbeiter-PC: Admin-PC per Code oder Server-ID im lokalen Netz finden → („ip:port“, Server-ID).
fn discover(token: &str) -> Option<(String, String)> {
    let sock = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.set_broadcast(true).ok()?;
    sock.set_read_timeout(Some(Duration::from_millis(400))).ok()?;
    let msg = format!("SR1?{token}");
    let mut targets = vec!["255.255.255.255".to_string(), "127.0.0.1".to_string()];
    if let Some((net, _)) = local_ip().rsplit_once('.') {
        targets.push(format!("{net}.255"));
    }
    let mut buf = [0u8; 512];
    for _ in 0..4 {
        for t in &targets {
            let _ = sock.send_to(msg.as_bytes(), (t.as_str(), DISCOVERY_PORT));
        }
        let until = std::time::Instant::now() + Duration::from_millis(800);
        while std::time::Instant::now() < until {
            let Ok((n, from)) = sock.recv_from(&mut buf) else { continue };
            let r = String::from_utf8_lossy(&buf[..n]).to_string();
            let Some(rest) = r.strip_prefix("SR1!") else { continue };
            let mut p = rest.splitn(3, '\t');
            let Some(port) = p.next().and_then(|x| x.parse::<u16>().ok()) else { continue };
            return Some((format!("{}:{port}", from.ip()), p.next().unwrap_or("").to_string()));
        }
    }
    None
}

/// Änderungen, die Mitarbeiter nur per Anfrage auslösen dürfen.
pub const WRITE_CMDS: [&str; 16] = [
    "assign_material", "return_assignment", "consume_assignment", "confirm_received", "restock_material",
    "correct_stock", "save_material", "delete_material", "save_worker", "delete_worker", "set_worker_status",
    "save_catalog_item", "delete_catalog_item", "dismiss_worker", "rehire_worker", "import_materials",
];

fn db<'a>(state: &'a State<'_, AppState>) -> Result<std::sync::MutexGuard<'a, Connection>> {
    state.conn.lock().map_err(|_| AppError::Invalid("Datenbank beschäftigt.".into()))
}

fn rand_code(n: usize) -> String {
    const A: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut b = vec![0u8; n];
    OsRng.fill_bytes(&mut b);
    b.iter().map(|x| A[(*x as usize) % A.len()] as char).collect()
}

fn new_token() -> String {
    let mut b = [0u8; 32];
    OsRng.fill_bytes(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// IP-Adresse dieses PCs im lokalen Netz (es wird nichts gesendet).
pub fn local_ip() -> String {
    std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| {
            s.connect("192.168.0.1:80")?;
            s.local_addr()
        })
        .map(|a| a.ip().to_string())
        .unwrap_or_else(|_| "127.0.0.1".into())
}

fn fmt_num(v: f64) -> String {
    let s = format!("{:.3}", v);
    s.trim_end_matches('0').trim_end_matches('.').replace('.', ",")
}

// ───────────── Argument-Helfer ─────────────
fn gi(a: &Value, k: &str) -> Result<i64> {
    a.get(k).and_then(|v| v.as_i64()).ok_or_else(|| AppError::Invalid(format!("Angabe „{k}“ fehlt.")))
}
fn gf(a: &Value, k: &str) -> Result<f64> {
    a.get(k).and_then(|v| v.as_f64()).ok_or_else(|| AppError::Invalid(format!("Angabe „{k}“ fehlt.")))
}
fn gs(a: &Value, k: &str) -> Result<String> {
    a.get(k).and_then(|v| v.as_str()).map(String::from).ok_or_else(|| AppError::Invalid(format!("Angabe „{k}“ fehlt.")))
}
fn os(a: &Value, k: &str) -> Option<String> {
    a.get(k).and_then(|v| v.as_str()).map(String::from)
}
fn oi(a: &Value, k: &str) -> Option<i64> {
    a.get(k).and_then(|v| v.as_i64())
}
fn input<T: DeserializeOwned>(a: &Value) -> Result<T> {
    serde_json::from_value(a.get("input").cloned().unwrap_or(Value::Null))
        .map_err(|e| AppError::Invalid(format!("Ungültige Eingabe: {e}")))
}
fn to<T: Serialize>(v: T) -> Result<Value> {
    serde_json::to_value(v).map_err(|e| AppError::Invalid(e.to_string()))
}

/// Befehle, die ein entfernter PC aufrufen darf (lesen + Anfragen).
fn dispatch_remote(app: &AppHandle, cmd: &str, a: &Value) -> Result<Value> {
    let st = || app.state::<AppState>();
    match cmd {
        "list_workspaces" => to(commands::list_workspaces(st())?),
        "get_dashboard" => to(commands::get_dashboard(st(), gi(a, "workspaceId")?)?),
        "get_stats" => to(commands::get_stats(st(), gi(a, "workspaceId")?)?),
        "list_materials" => to(commands::list_materials(st(), gi(a, "workspaceId")?)?),
        "list_workers" => to(commands::list_workers(st(), gi(a, "workspaceId")?)?),
        "list_movements" => to(commands::list_movements(st(), gi(a, "workspaceId")?, oi(a, "limit"))?),
        "list_assignments" => to(commands::list_assignments(
            st(),
            gi(a, "workspaceId")?,
            oi(a, "workerId"),
            a.get("openOnly").and_then(|v| v.as_bool()),
        )?),
        "list_catalog" => to(commands::list_catalog(st())?),
        "list_devices" => to(crate::devices::list_devices(st(), gi(a, "workspaceId")?)?),
        "scan_device" => to(crate::devices::scan_device(st(), gi(a, "workspaceId")?, gs(a, "code")?)?),
        "list_material_requests" => to(crate::anforderung::list_material_requests(
            st(),
            gi(a, "workspaceId")?,
            a.get("openOnly").and_then(|v| v.as_bool()),
        )?),
        "submit_material_request" => {
            let items = serde_json::from_value(a.get("items").cloned().unwrap_or(Value::Null))
                .map_err(|e| AppError::Invalid(format!("Ungültige Positionen: {e}")))?;
            to(crate::anforderung::submit_material_request(
                st(), gi(a, "workspaceId")?, oi(a, "workerId"), oi(a, "firmId"), os(a, "personName"), os(a, "company"),
                items, os(a, "note"), os(a, "signature"),
            )?)
        }
        "portal_info" => to(crate::vorgang::portal_info(st(), gs(a, "code")?)?),
        "portal_status" => to(crate::vorgang::portal_status(st(), gs(a, "code")?, gs(a, "reference")?)?),
        "portal_submit" => {
            let items = serde_json::from_value(a.get("items").cloned().unwrap_or(Value::Null))
                .map_err(|e| AppError::Invalid(format!("Ungültige Positionen: {e}")))?;
            to(crate::vorgang::portal_submit(st(), gs(a, "code")?, items, os(a, "personName"), os(a, "note"), os(a, "signature"))?)
        }
        "list_firms" => to(crate::vorgang::list_firms(st(), gi(a, "workspaceId")?)?),
        "open_vorgang" => to(crate::vorgang::open_vorgang(st(), gi(a, "workspaceId")?, gs(a, "reference")?)?),
        "commit_handover" => {
            let lines = serde_json::from_value(a.get("lines").cloned().unwrap_or(Value::Null))
                .map_err(|e| AppError::Invalid(format!("Ungültige Positionen: {e}")))?;
            to(crate::vorgang::commit_handover(
                st(), gi(a, "workspaceId")?, oi(a, "requestId"), gi(a, "recipientId")?, os(a, "receiverName"),
                lines, gs(a, "signature")?, gs(a, "idemKey")?, a.get("closeRest").and_then(|v| v.as_bool()),
                os(a, "note"), os(a, "site"),
            )?)
        }
        "return_devices" => {
            let ids = serde_json::from_value(a.get("deviceIds").cloned().unwrap_or(Value::Null))
                .map_err(|e| AppError::Invalid(format!("Ungültige Geräte: {e}")))?;
            to(crate::devices::return_devices(
                st(), gi(a, "workspaceId")?, ids, a.get("defect").and_then(|v| v.as_bool()), os(a, "note"),
            )?)
        }
        "beleg_signature" => to(crate::vorgang::beleg_signature(st(), gi(a, "id")?)?),
        "device_belege" => to(crate::vorgang::device_belege(st(), gi(a, "workspaceId")?, gi(a, "deviceId")?)?),
        "qr_svgs" => {
            let texts = serde_json::from_value(a.get("texts").cloned().unwrap_or(Value::Null)).map_err(|e| AppError::Invalid(e.to_string()))?;
            to(crate::devices::qr_svgs(st(), texts)?)
        }
        "change_password" => to(auth::change_password(st(), gs(a, "oldPassword")?, gs(a, "newPassword")?)?),
        "submit_request" => to(submit_request(st(), gs(a, "command")?, a.get("payload").cloned().unwrap_or(Value::Null))?),
        "list_requests" => to(list_requests(st())?),
        "request_counts" => to(request_counts(st())?),
        _ => invalid(format!("„{cmd}“ ist auf Mitarbeiter-PCs nicht verfügbar. Bitte am Admin-PC erledigen.")),
    }
}

/// Führt eine angenommene Änderung aus (als angemeldeter Administrator).
fn execute_write(app: &AppHandle, cmd: &str, a: &Value) -> Result<()> {
    let st = || app.state::<AppState>();
    match cmd {
        "assign_material" => { commands::assign_material(st(), gi(a, "materialId")?, gi(a, "workerId")?, gf(a, "quantity")?, os(a, "note"))?; }
        "return_assignment" => commands::return_assignment(st(), gi(a, "id")?, gf(a, "amount")?, os(a, "note"))?,
        "consume_assignment" => commands::consume_assignment(st(), gi(a, "id")?, os(a, "note"))?,
        "confirm_received" => commands::confirm_received(st(), gi(a, "id")?)?,
        "restock_material" => commands::restock_material(st(), gi(a, "id")?, gf(a, "amount")?, os(a, "note"))?,
        "correct_stock" => commands::correct_stock(st(), gi(a, "id")?, gf(a, "quantity")?, os(a, "note"))?,
        "save_material" => { commands::save_material(st(), input(a)?)?; }
        "delete_material" => commands::delete_material(st(), gi(a, "id")?)?,
        "save_worker" => { commands::save_worker(st(), input(a)?)?; }
        "delete_worker" => commands::delete_worker(st(), gi(a, "id")?)?,
        "set_worker_status" => commands::set_worker_status(st(), gi(a, "id")?, gs(a, "status")?, os(a, "note"))?,
        "save_catalog_item" => { commands::save_catalog_item(st(), input(a)?)?; }
        "delete_catalog_item" => commands::delete_catalog_item(st(), gi(a, "id")?)?,
        "dismiss_worker" => commands::dismiss_worker(st(), gi(a, "id")?, os(a, "date"), os(a, "reason"))?,
        "rehire_worker" => commands::rehire_worker(st(), gi(a, "id")?)?,
        "import_materials" => {
            let rows = serde_json::from_value(a.get("rows").cloned().unwrap_or(Value::Null))
                .map_err(|e| AppError::Invalid(format!("Ungültige Import-Daten: {e}")))?;
            commands::import_materials(st(), gi(a, "workspaceId")?, rows, os(a, "mode"))?;
        }
        _ => return invalid("Unbekannte Änderung."),
    }
    Ok(())
}

// ───────────── Änderungsanfragen ─────────────

fn q_str(conn: &Connection, sql: &str, id: i64) -> Option<String> {
    conn.query_row(sql, [id], |r| r.get(0)).optional().ok().flatten()
}
fn mat(conn: &Connection, id: i64) -> (String, String, Option<i64>) {
    conn.query_row("SELECT name, unit, workspace_id FROM materials WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap_or_else(|_| ("(gelöschtes Material)".into(), String::new(), None))
}
fn asg(conn: &Connection, id: i64) -> (String, String, String, Option<i64>) {
    conn.query_row(
        "SELECT m.name, m.unit, w.name, m.workspace_id FROM assignments a JOIN materials m ON m.id = a.material_id JOIN workers w ON w.id = a.worker_id WHERE a.id = ?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )
    .unwrap_or_else(|_| ("(unbekannt)".into(), String::new(), "(unbekannt)".into(), None))
}

/// Firma, die eine Änderung betrifft, und eine lesbare Beschreibung.
fn analyse(conn: &Connection, cmd: &str, a: &Value) -> Result<(Option<i64>, String)> {
    let note = os(a, "note").filter(|n| !n.trim().is_empty()).map(|n| format!(" ({})", n.trim())).unwrap_or_default();
    Ok(match cmd {
        "assign_material" => {
            let (m, u, ws) = mat(conn, gi(a, "materialId")?);
            let w = q_str(conn, "SELECT name FROM workers WHERE id = ?1", gi(a, "workerId")?).unwrap_or_default();
            (ws, format!("{} {u} {m} an {w} ausgeben{note}", fmt_num(gf(a, "quantity")?)))
        }
        "return_assignment" => {
            let (m, u, w, ws) = asg(conn, gi(a, "id")?);
            (ws, format!("{} {u} {m} von {w} zurück ins Lager{note}", fmt_num(gf(a, "amount")?)))
        }
        "consume_assignment" => { let (m, _, w, ws) = asg(conn, gi(a, "id")?); (ws, format!("{m} bei {w} als verbraucht markieren{note}")) }
        "confirm_received" => { let (m, _, w, ws) = asg(conn, gi(a, "id")?); (ws, format!("{m} bei {w} als angekommen bestätigen")) }
        "restock_material" => { let (m, u, ws) = mat(conn, gi(a, "id")?); (ws, format!("{} {u} {m} einlagern{note}", fmt_num(gf(a, "amount")?))) }
        "correct_stock" => { let (m, u, ws) = mat(conn, gi(a, "id")?); (ws, format!("Bestand {m} auf {} {u} korrigieren{note}", fmt_num(gf(a, "quantity")?))) }
        "save_material" => {
            let i = a.get("input").cloned().unwrap_or(Value::Null);
            let name = os(&i, "name").unwrap_or_default();
            let ws = oi(&i, "workspaceId");
            if oi(&i, "id").is_some() { (ws, format!("Material „{name}“ ändern")) }
            else { (ws, format!("Material „{name}“ anlegen ({} {})", fmt_num(i.get("quantity").and_then(|v| v.as_f64()).unwrap_or(0.0)), os(&i, "unit").unwrap_or_default())) }
        }
        "delete_material" => { let (m, _, ws) = mat(conn, gi(a, "id")?); (ws, format!("Material „{m}“ löschen")) }
        "save_worker" => {
            let i = a.get("input").cloned().unwrap_or(Value::Null);
            let name = os(&i, "name").unwrap_or_default();
            (oi(&i, "workspaceId"), if oi(&i, "id").is_some() { format!("Mitarbeiter „{name}“ ändern") } else { format!("Mitarbeiter „{name}“ anlegen") })
        }
        "delete_worker" | "set_worker_status" | "dismiss_worker" | "rehire_worker" => {
            let id = gi(a, "id")?;
            let (w, ws): (String, Option<i64>) = conn.query_row("SELECT name, workspace_id FROM workers WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap_or_else(|_| ("(unbekannt)".into(), None));
            if cmd == "delete_worker" { (ws, format!("Mitarbeiter „{w}“ löschen")) }
            else if cmd == "dismiss_worker" { (ws, format!("{w} kündigen{}", os(a, "date").map(|d| format!(" zum {d}")).unwrap_or_default())) }
            else if cmd == "rehire_worker" { (ws, format!("{w} wieder einstellen")) } else {
                let label = match gs(a, "status")?.as_str() { "working" => "Im Einsatz", "absent" => "Abwesend", _ => "Verfügbar" };
                (ws, format!("{w}: Status „{label}“{note}"))
            }
        }
        "save_catalog_item" => (None, format!("Katalog-Vorlage „{}“ speichern", os(&a.get("input").cloned().unwrap_or(Value::Null), "name").unwrap_or_default())),
        "delete_catalog_item" => (None, "Katalog-Vorlage löschen".into()),
        "import_materials" => {
            let n = a.get("rows").and_then(|r| r.as_array()).map_or(0, |r| r.len());
            let how = if os(a, "mode").as_deref() == Some("add") { "vorhandene: Bestand addieren" } else { "vorhandene überspringen" };
            (Some(gi(a, "workspaceId")?), format!("{n} Materialien aus Datei importieren ({how})"))
        }
        _ => return invalid("Diese Änderung kann nicht angefragt werden."),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeRequest {
    id: i64,
    user_id: Option<i64>,
    user_name: String,
    workspace_name: Option<String>,
    command: String,
    summary: String,
    status: String,
    reason: String,
    created_at: String,
    decided_at: Option<String>,
    decided_by: Option<String>,
}

#[tauri::command(async)]
pub fn submit_request(state: State<'_, AppState>, command: String, payload: Value) -> Result<String> {
    let s = session(&state)?;
    if !WRITE_CMDS.contains(&command.as_str()) {
        return invalid("Diese Änderung kann nicht angefragt werden.");
    }
    let conn = db(&state)?;
    let (ws, summary) = analyse(&conn, &command, &payload)?;
    if let Some(w) = ws {
        if !s.sees(w) {
            return invalid("Ihr Konto hat keinen Zugriff auf diese Firma.");
        }
    }
    let name = auth::display_name(&conn, s.user_id);
    conn.execute(
        "INSERT INTO change_requests (user_id, user_name, workspace_id, command, payload, summary) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![s.user_id, name, ws, command, payload.to_string(), summary],
    )?;
    Ok(summary)
}

#[tauri::command(async)]
pub fn list_requests(state: State<'_, AppState>) -> Result<Vec<ChangeRequest>> {
    let s = session(&state)?;
    let conn = db(&state)?;
    let mut stmt = conn.prepare(
        "SELECT c.id, c.user_id, c.user_name, w.name, c.command, c.summary, c.status, c.reason, c.created_at, c.decided_at, c.decided_by, c.workspace_id
           FROM change_requests c LEFT JOIN workspaces w ON w.id = c.workspace_id
          WHERE (?1 OR c.user_id = ?2)
          ORDER BY (c.status <> 'pending'), c.id DESC LIMIT 300",
    )?;
    let rows = stmt.query_map(params![s.is_admin(), s.user_id], |r| {
        Ok((ChangeRequest {
            id: r.get(0)?, user_id: r.get(1)?, user_name: r.get(2)?, workspace_name: r.get(3)?, command: r.get(4)?,
            summary: r.get(5)?, status: r.get(6)?, reason: r.get(7)?, created_at: r.get(8)?, decided_at: r.get(9)?, decided_by: r.get(10)?,
        }, r.get::<_, Option<i64>>(11)?))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (cr, ws) = row?;
        if ws.map_or(true, |w| s.sees(w)) {
            out.push(cr);
        }
    }
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    changes: i64,
    joins: i64,
}

#[tauri::command(async)]
pub fn request_counts(state: State<'_, AppState>) -> Result<Counts> {
    let s = session(&state)?;
    let conn = db(&state)?;
    let changes: i64 = conn.query_row(
        "SELECT COUNT(*) FROM change_requests WHERE status = 'pending' AND (?1 OR user_id = ?2)",
        params![s.is_admin(), s.user_id],
        |r| r.get(0),
    )?;
    let joins: i64 = if s.is_admin() { conn.query_row("SELECT COUNT(*) FROM join_requests WHERE status = 'pending'", [], |r| r.get(0))? } else { 0 };
    Ok(Counts { changes, joins })
}

/// Admin entscheidet über eine Änderungsanfrage. Bei „Annehmen“ wird die Änderung ausgeführt.
#[tauri::command(async)]
pub fn decide_request(app: AppHandle, state: State<'_, AppState>, id: i64, accept: bool, reason: Option<String>) -> Result<()> {
    let me = need_admin(&state)?;
    let (command, payload, admin_name) = {
        let conn = db(&state)?;
        let row: Option<(String, String, String)> = conn
            .query_row("SELECT command, payload, status FROM change_requests WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()?;
        let (c, p, status) = row.ok_or_else(|| AppError::Invalid("Diese Anfrage gibt es nicht mehr.".into()))?;
        if status != "pending" {
            return invalid("Diese Anfrage wurde bereits bearbeitet.");
        }
        (c, p, auth::display_name(&conn, me.user_id))
    };
    let reason = reason.unwrap_or_default().trim().to_string();
    if !accept {
        let conn = db(&state)?;
        conn.execute(
            "UPDATE change_requests SET status = 'rejected', reason = ?1, decided_at = datetime('now','localtime'), decided_by = ?2 WHERE id = ?3",
            params![reason, admin_name, id],
        )?;
        return Ok(());
    }
    let payload: Value = serde_json::from_str(&payload).unwrap_or(Value::Null);
    // Die Sperre ist hier frei: execute_write öffnet die Datenbank selbst.
    let res = execute_write(&app, &command, &payload);
    let conn = db(&state)?;
    match res {
        Ok(()) => {
            conn.execute(
                "UPDATE change_requests SET status = 'accepted', reason = ?1, decided_at = datetime('now','localtime'), decided_by = ?2 WHERE id = ?3",
                params![reason, admin_name, id],
            )?;
            Ok(())
        }
        Err(e) => {
            conn.execute(
                "UPDATE change_requests SET status = 'failed', reason = ?1, decided_at = datetime('now','localtime'), decided_by = ?2 WHERE id = ?3",
                params![e.to_string(), admin_name, id],
            )?;
            invalid(format!("Konnte nicht ausgeführt werden: {e}"))
        }
    }
}

// ───────────── Einladungen & Beitritt ─────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Invite {
    workspace_id: i64,
    workspace_name: String,
    code: String,
    invite: String,
}

fn invite_string(code: &str) -> String {
    format!("{}:{}/{}", local_ip(), PORT, code)
}

#[tauri::command(async)]
pub fn list_invites(state: State<'_, AppState>) -> Result<Vec<Invite>> {
    need_admin(&state)?;
    let conn = db(&state)?;
    let mut stmt = conn.prepare("SELECT id, name FROM workspaces ORDER BY id")?;
    let wss = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut out = Vec::new();
    for (id, name) in wss {
        let code: Option<String> = conn
            .query_row("SELECT code FROM invites WHERE workspace_id = ?1 AND revoked = 0 ORDER BY created_at DESC LIMIT 1", [id], |r| r.get(0))
            .optional()?;
        let code = match code {
            Some(c) => c,
            None => {
                let c = format!("{}-{}", rand_code(4), rand_code(4));
                conn.execute("INSERT INTO invites (code, workspace_id) VALUES (?1, ?2)", params![c, id])?;
                c
            }
        };
        out.push(Invite { workspace_id: id, workspace_name: name, invite: invite_string(&code), code });
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn new_invite(state: State<'_, AppState>, workspace_id: i64) -> Result<()> {
    need_admin(&state)?;
    let conn = db(&state)?;
    conn.execute("UPDATE invites SET revoked = 1 WHERE workspace_id = ?1", [workspace_id])?;
    let c = format!("{}-{}", rand_code(4), rand_code(4));
    conn.execute("INSERT INTO invites (code, workspace_id) VALUES (?1, ?2)", params![c, workspace_id])?;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinRequest {
    id: i64,
    display_name: String,
    username: String,
    workspace_name: String,
    status: String,
    created_at: String,
}

#[tauri::command(async)]
pub fn list_join_requests(state: State<'_, AppState>) -> Result<Vec<JoinRequest>> {
    need_admin(&state)?;
    let conn = db(&state)?;
    let mut stmt = conn.prepare(
        "SELECT j.id, j.display_name, j.username, w.name, j.status, j.created_at FROM join_requests j JOIN workspaces w ON w.id = j.workspace_id
          ORDER BY (j.status <> 'pending'), j.id DESC LIMIT 100",
    )?;
    let rows = stmt.query_map([], |r| Ok(JoinRequest { id: r.get(0)?, display_name: r.get(1)?, username: r.get(2)?, workspace_name: r.get(3)?, status: r.get(4)?, created_at: r.get(5)? }))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[tauri::command(async)]
pub fn decide_join(state: State<'_, AppState>, id: i64, accept: bool, role: Option<String>) -> Result<()> {
    need_admin(&state)?;
    let role = role.unwrap_or_else(|| "viewer".into());
    if !auth::ROLES.contains(&role.as_str()) {
        return invalid("Unbekannte Rolle.");
    }
    let mut conn = db(&state)?;
    let tx = conn.transaction()?;
    let row: Option<(i64, String, String, String, String)> = tx
        .query_row("SELECT workspace_id, display_name, username, password_hash, status FROM join_requests WHERE id = ?1", [id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .optional()?;
    let (ws, name, username, hash, status) = row.ok_or_else(|| AppError::Invalid("Diese Anfrage gibt es nicht mehr.".into()))?;
    if status != "pending" {
        return invalid("Diese Anfrage wurde bereits bearbeitet.");
    }
    if accept {
        let taken: Option<i64> = tx.query_row("SELECT id FROM users WHERE username = ?1 COLLATE NOCASE", [&username], |r| r.get(0)).optional()?;
        if taken.is_some() {
            return invalid(format!("Der Benutzername „{username}“ ist inzwischen vergeben. Bitte ablehnen und neu beitreten lassen."));
        }
        tx.execute(
            "INSERT INTO users (username, display_name, password_hash, role, active) VALUES (?1, ?2, ?3, ?4, 1)",
            params![username, name, hash, role],
        )?;
        let uid = tx.last_insert_rowid();
        tx.execute("INSERT INTO user_workspaces (user_id, workspace_id) VALUES (?1, ?2)", params![uid, ws])?;
    }
    tx.execute(
        "UPDATE join_requests SET status = ?1, decided_at = datetime('now','localtime') WHERE id = ?2",
        params![if accept { "accepted" } else { "rejected" }, id],
    )?;
    tx.commit()?;
    Ok(())
}

fn handle_join(app: &AppHandle, a: &Value) -> Result<Value> {
    let st = app.state::<AppState>();
    let code = gs(a, "code")?.trim().to_uppercase();
    let username = auth::clean_username(&gs(a, "username")?)?;
    let name = gs(a, "displayName")?.trim().to_string();
    if name.is_empty() {
        return invalid("Bitte Ihren Namen eingeben.");
    }
    let password = gs(a, "password")?;
    auth::check_password(&password)?;
    let conn = db(&st)?;
    let ws: Option<(i64, String)> = conn
        .query_row("SELECT i.workspace_id, w.name FROM invites i JOIN workspaces w ON w.id = i.workspace_id WHERE i.code = ?1 AND i.revoked = 0", [&code], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let (ws, company) = match ws {
        Some(x) => x,
        None => {
            std::thread::sleep(Duration::from_millis(600));
            return invalid("Der Einladungscode ist ungültig oder abgelaufen.");
        }
    };
    let taken: Option<i64> = conn.query_row("SELECT id FROM users WHERE username = ?1 COLLATE NOCASE", [&username], |r| r.get(0)).optional()?;
    let pending: Option<i64> = conn.query_row("SELECT id FROM join_requests WHERE username = ?1 COLLATE NOCASE AND status = 'pending'", [&username], |r| r.get(0)).optional()?;
    if taken.is_some() || pending.is_some() {
        return invalid(format!("Der Benutzername „{username}“ ist schon vergeben. Bitte einen anderen wählen."));
    }
    conn.execute(
        "INSERT INTO join_requests (workspace_id, display_name, username, password_hash) VALUES (?1, ?2, ?3, ?4)",
        params![ws, name, username, auth::hash(&password)?],
    )?;
    Ok(json!({ "requestId": conn.last_insert_rowid(), "company": company }))
}

fn handle_join_status(app: &AppHandle, a: &Value) -> Result<Value> {
    let st = app.state::<AppState>();
    let conn = db(&st)?;
    let status: Option<String> = conn
        .query_row("SELECT status FROM join_requests WHERE id = ?1 AND username = ?2 COLLATE NOCASE", params![gi(a, "requestId")?, gs(a, "username")?], |r| r.get(0))
        .optional()?;
    Ok(json!({ "status": status.unwrap_or_else(|| "unknown".into()) }))
}

// ───────────── HTTP-Server (Admin-PC) ─────────────

fn respond(req: tiny_http::Request, body: Value) {
    let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json; charset=utf-8"[..]).unwrap();
    let _ = req.respond(tiny_http::Response::from_string(body.to_string()).with_header(header));
}

fn handle(app: &AppHandle, mut req: tiny_http::Request) {
    if *req.method() != tiny_http::Method::Post {
        return respond(req, json!({ "ok": true, "data": { "app": "stockroom" } }));
    }
    // Großzügig, weil ein Excel-Import (bis 20 000 Zeilen) als eine Anfrage kommt.
    const MAX_BODY: u64 = 32 * 1024 * 1024;
    let mut body = String::new();
    if req.as_reader().take(MAX_BODY + 1).read_to_string(&mut body).is_err() {
        return respond(req, json!({ "ok": false, "error": "Ungültige Anfrage." }));
    }
    if body.len() as u64 > MAX_BODY {
        return respond(req, json!({ "ok": false, "error": "Anfrage zu groß (max. 32 MB). Bitte die Datei aufteilen." }));
    }
    let a: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
    let path = req.url().to_string();
    let res: Result<Value> = match path.as_str() {
        "/join" => handle_join(app, &a),
        "/join/status" => handle_join_status(app, &a),
        "/api" => handle_api(app, &a),
        _ => invalid("Unbekannter Pfad."),
    };
    match res {
        Ok(data) => respond(req, json!({ "ok": true, "data": data })),
        Err(e) => respond(req, json!({ "ok": false, "error": e.to_string() })),
    }
}

fn handle_api(app: &AppHandle, a: &Value) -> Result<Value> {
    let st = app.state::<AppState>();
    let cmd = gs(a, "cmd")?;
    let args = a.get("args").cloned().unwrap_or(json!({}));
    if cmd == "login" || cmd == "resume" {
        let (user, sess, remember) = {
            let conn = db(&st)?;
            if cmd == "login" {
                let (u, s) = auth::remote_login(&conn, &gs(&args, "username")?, &gs(&args, "password")?)?;
                let r = if args.get("remember").and_then(|v| v.as_bool()) == Some(true) { Some(auth::create_remember(&conn, s.user_id)?) } else { None };
                (u, s, r)
            } else {
                let rt = gs(&args, "rememberToken")?;
                let uid = auth::check_remember(&conn, &rt).ok_or_else(|| AppError::Invalid("Bitte erneut anmelden.".into()))?;
                let (u, s) = auth::session_for(&conn, uid)?;
                (u, s, Some(rt))
            }
        };
        let token = new_token();
        st.remote_tokens.lock().map_err(|_| AppError::Invalid("Sitzung nicht verfügbar.".into()))?.insert(token.clone(), sess);
        return Ok(json!({ "user": to(user)?, "token": token, "rememberToken": remember }));
    }
    let token = os(a, "token").unwrap_or_default();
    let sess: Session = st
        .remote_tokens
        .lock()
        .map_err(|_| AppError::Invalid("Sitzung nicht verfügbar.".into()))?
        .get(&token)
        .cloned()
        .ok_or_else(|| AppError::Invalid("Bitte erneut anmelden.".into()))?;
    if cmd == "logout" {
        st.remote_tokens.lock().map_err(|_| AppError::Invalid("Sitzung nicht verfügbar.".into()))?.remove(&token);
        if let Some(rt) = os(&args, "rememberToken") {
            let conn = db(&st)?;
            auth::forget_remember(&conn, &rt);
        }
        return Ok(Value::Null);
    }
    if cmd == "me" {
        let conn = db(&st)?;
        return to(auth::user_info(&conn, sess.user_id)?);
    }
    auth::REMOTE.with(|r| *r.borrow_mut() = Some(sess));
    let res = dispatch_remote(app, &cmd, &args);
    auth::REMOTE.with(|r| *r.borrow_mut() = None);
    res
}

pub fn start_server(app: &AppHandle) -> Result<()> {
    let st = app.state::<AppState>();
    let mut slot = st.server.lock().map_err(|_| AppError::Invalid("Server nicht verfügbar.".into()))?;
    if slot.is_some() {
        return Ok(());
    }
    let server = tiny_http::Server::http(("0.0.0.0", PORT))
        .map_err(|e| AppError::Invalid(format!("Netzwerk-Freigabe konnte nicht starten (Port {PORT}): {e}")))?;
    let server = Arc::new(server);
    *slot = Some(server.clone());
    let app2 = app.clone();
    std::thread::spawn(move || {
        // Jede Anfrage in eigenem Thread: eine langsame (z. B. falsches Passwort) blockiert die anderen PCs nicht.
        for req in server.incoming_requests() {
            let app3 = app2.clone();
            std::thread::spawn(move || handle(&app3, req));
        }
    });
    start_discovery(app);
    Ok(())
}

pub fn stop_server(app: &AppHandle) {
    let st = app.state::<AppState>();
    if let Ok(mut slot) = st.server.lock() {
        if let Some(s) = slot.take() {
            s.unblock();
        }
    }
    if let Ok(mut t) = st.remote_tokens.lock() {
        t.clear();
    };
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkStatus {
    enabled: bool,
    running: bool,
    ip: String,
    port: u16,
}

#[tauri::command(async)]
pub fn network_status(app: AppHandle, state: State<'_, AppState>) -> Result<NetworkStatus> {
    need_admin(&state)?;
    let enabled = {
        let conn = db(&state)?;
        conn.query_row("SELECT value FROM settings WHERE key = 'network.enabled'", [], |r| r.get::<_, String>(0)).optional()?.as_deref() == Some("1")
    };
    let running = app.state::<AppState>().server.lock().map(|s| s.is_some()).unwrap_or(false);
    Ok(NetworkStatus { enabled, running, ip: local_ip(), port: PORT })
}

#[tauri::command(async)]
pub fn network_set(app: AppHandle, state: State<'_, AppState>, enabled: bool) -> Result<()> {
    need_admin(&state)?;
    {
        let conn = db(&state)?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('network.enabled', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [if enabled { "1" } else { "0" }],
        )?;
    }
    if enabled { start_server(&app) } else { stop_server(&app); Ok(()) }
}

/// Beim Programmstart: Freigabe wieder einschalten, falls sie aktiv war.
pub fn autostart(app: &AppHandle) {
    let enabled = {
        let st = app.state::<AppState>();
        let conn = match st.conn.lock() { Ok(c) => c, Err(_) => return };
        conn.query_row("SELECT value FROM settings WHERE key = 'network.enabled'", [], |r| r.get::<_, String>(0)).ok().as_deref() == Some("1")
    };
    if enabled {
        let _ = start_server(app);
    }
}

// ───────────── Mitarbeiter-PC (Client) ─────────────

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ClientConfig {
    /// "local" | "pending" | "remote"
    mode: String,
    host: String,
    company: String,
    username: String,
    request_id: i64,
    /// „Angemeldet bleiben“ beim Admin-PC
    #[serde(default)]
    remember_token: String,
    /// Kennung des Admin-PCs, um ihn nach einem IP-Wechsel wiederzufinden
    #[serde(default)]
    server_id: String,
}

/// Anfrage an den Admin-PC. Ist er nicht erreichbar (z. B. neue IP-Adresse), wird er
/// einmal per Server-ID im Netz gesucht und die neue Adresse gespeichert.
fn post_cfg(state: &State<'_, AppState>, c: &mut ClientConfig, path: &str, body: Value) -> Result<Value> {
    match post(&c.host, path, body.clone()) {
        Err(e) if e.to_string().starts_with("Keine Verbindung") && !c.server_id.is_empty() => match discover(&c.server_id) {
            Some((h, _)) if h != c.host => {
                c.host = h;
                write_cfg(state, c)?;
                post(&c.host, path, body)
            }
            _ => Err(e),
        },
        r => r,
    }
}

fn cfg_path(state: &State<'_, AppState>) -> PathBuf {
    state.data_dir.join("verbindung.json")
}
fn read_cfg(state: &State<'_, AppState>) -> ClientConfig {
    std::fs::read_to_string(cfg_path(state))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(ClientConfig { mode: "local".into(), ..Default::default() })
}
fn write_cfg(state: &State<'_, AppState>, c: &ClientConfig) -> Result<()> {
    std::fs::write(cfg_path(state), serde_json::to_string_pretty(c).unwrap_or_default())
        .map_err(|e| AppError::Invalid(format!("Verbindung konnte nicht gespeichert werden: {e}")))
}

fn post(host: &str, path: &str, body: Value) -> Result<Value> {
    let url = format!("http://{host}{path}");
    // Kurzer Verbindungsaufbau (LAN), sonst wartet Windows bis zu 21 s auf einen ausgeschalteten PC.
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(3)).timeout(Duration::from_secs(10)).build();
    let resp = agent.post(&url).send_json(body);
    let v: Value = match resp {
        Ok(r) => r.into_json().map_err(|_| AppError::Invalid("Ungültige Antwort vom Admin-PC.".into()))?,
        Err(ureq::Error::Status(_, r)) => r.into_json().map_err(|_| AppError::Invalid("Ungültige Antwort vom Admin-PC.".into()))?,
        Err(_) => {
            return invalid(format!(
                "Keine Verbindung zum Admin-PC ({host}). Ist er eingeschaltet, im selben Netzwerk und die Netzwerk-Freigabe aktiv?"
            ))
        }
    };
    if v.get("ok").and_then(|x| x.as_bool()) == Some(true) {
        Ok(v.get("data").cloned().unwrap_or(Value::Null))
    } else {
        invalid(v.get("error").and_then(|x| x.as_str()).unwrap_or("Unbekannter Fehler").to_string())
    }
}

#[tauri::command(async)]
pub fn client_config(state: State<'_, AppState>) -> Result<ClientConfig> {
    Ok(read_cfg(&state))
}

/// Einladungscode „K7Q2-M9XP“ (Admin-PC wird im Netz gesucht) oder wie früher
/// mit Adresse „192.168.178.20:47800/K7Q2-M9XP“.
#[tauri::command(async)]
pub fn join_company(state: State<'_, AppState>, invite: String, display_name: String, username: String, password: String) -> Result<ClientConfig> {
    let invite = invite.trim().replace(' ', "");
    let (host, code, server_id) = match invite.rsplit_once('/') {
        Some((h, c)) if h.contains(':') && norm_code(c).is_some() => (h.to_string(), norm_code(c).unwrap_or_default(), String::new()),
        _ => {
            let code = norm_code(&invite)
                .ok_or_else(|| AppError::Invalid("Bitte den 8-stelligen Einladungscode eingeben (z. B. K7Q2-M9XP).".into()))?;
            let (h, id) = discover(&code).ok_or_else(|| {
                AppError::Invalid(
                    "Kein Admin-PC mit diesem Code gefunden. Ist die Netzwerk-Freigabe am Admin-PC aktiv und sind beide PCs im selben Netzwerk? \
                     Notfalls die vollständige Adresse eingeben, die der Admin unter „Benutzer“ sieht (z. B. 192.168.178.20:47800/K7Q2-M9XP)."
                        .into(),
                )
            })?;
            (h, code, id)
        }
    };
    let data = post(&host, "/join", json!({ "code": code, "displayName": display_name, "username": username, "password": password }))?;
    let c = ClientConfig {
        server_id,
        mode: "pending".into(),
        host: host.clone(),
        company: data.get("company").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        username: username.trim().to_lowercase(),
        request_id: data.get("requestId").and_then(|v| v.as_i64()).unwrap_or(0),
        remember_token: String::new(),
    };
    write_cfg(&state, &c)?;
    Ok(c)
}

#[tauri::command(async)]
pub fn join_status(state: State<'_, AppState>) -> Result<String> {
    let mut c = read_cfg(&state);
    if c.mode != "pending" {
        return Ok(c.mode);
    }
    let body = json!({ "requestId": c.request_id, "username": c.username });
    let data = post_cfg(&state, &mut c, "/join/status", body)?;
    let status = data.get("status").and_then(|v| v.as_str()).unwrap_or("unknown").to_string();
    if status == "accepted" {
        c.mode = "remote".into();
        write_cfg(&state, &c)?;
    }
    Ok(status)
}

#[tauri::command(async)]
pub fn client_reset(state: State<'_, AppState>) -> Result<()> {
    let _ = std::fs::remove_file(cfg_path(&state));
    if let Ok(mut t) = state.client_token.lock() {
        *t = None;
    }
    Ok(())
}

/// Leitet einen Befehl an den Admin-PC weiter (Mitarbeiter-PC im Netzwerkmodus).
#[tauri::command(async)]
pub fn remote_call(state: State<'_, AppState>, cmd: String, args: Option<Value>) -> Result<Value> {
    let mut c = read_cfg(&state);
    if c.mode != "remote" {
        return invalid("Dieser PC ist nicht mit einem Admin-PC verbunden.");
    }
    let token = state.client_token.lock().map(|t| t.clone()).unwrap_or(None).unwrap_or_default();
    let mut args = args.unwrap_or(json!({}));
    if cmd == "logout" && !c.remember_token.is_empty() {
        args["rememberToken"] = json!(c.remember_token);
    }
    let data = post_cfg(&state, &mut c, "/api", json!({ "token": token, "cmd": cmd, "args": args }))?;
    if cmd == "login" {
        let t = data.get("token").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        if let Ok(mut slot) = state.client_token.lock() {
            *slot = Some(t);
        }
        let mut c2 = c.clone();
        c2.remember_token = data.get("rememberToken").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        write_cfg(&state, &c2)?;
        return Ok(data.get("user").cloned().unwrap_or(Value::Null));
    }
    if cmd == "logout" {
        if let Ok(mut slot) = state.client_token.lock() {
            *slot = None;
        }
        let mut c2 = c.clone();
        c2.remember_token.clear();
        write_cfg(&state, &c2)?;
    }
    Ok(data)
}

/// Mitarbeiter-PC beim Start: mit gemerkter Anmeldung automatisch einloggen (sonst null).
#[tauri::command(async)]
pub fn remote_resume(state: State<'_, AppState>) -> Result<Value> {
    let mut c = read_cfg(&state);
    if c.mode != "remote" || c.remember_token.is_empty() {
        return Ok(Value::Null);
    }
    let body = json!({ "cmd": "resume", "args": { "rememberToken": c.remember_token } });
    match post_cfg(&state, &mut c, "/api", body) {
        Ok(data) => {
            let t = data.get("token").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            if let Ok(mut slot) = state.client_token.lock() {
                *slot = Some(t);
            }
            Ok(data.get("user").cloned().unwrap_or(Value::Null))
        }
        Err(e) => {
            // Token ungültig → vergessen; bei Verbindungsfehler behalten (nächster Start versucht es erneut)
            if e.to_string().contains("erneut anmelden") {
                c.remember_token.clear();
                let _ = write_cfg(&state, &c);
            }
            Ok(Value::Null)
        }
    }
}
