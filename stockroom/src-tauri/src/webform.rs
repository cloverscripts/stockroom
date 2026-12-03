//! Web-Formular auf der eigenen Website (z. B. IONOS-Webspace mit PHP).
//! Die App erzeugt den Upload-Ordner, holt Anforderungen per HTTPS ab (nur ausgehend,
//! kein offener Port nötig) und löscht sie danach auf dem Webspace.

use std::time::Duration;

use argon2::password_hash::rand_core::{OsRng, RngCore};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

use crate::anforderung::{insert_request, ReqItem};
use crate::auth::need_admin;
use crate::commands::lock;
use crate::error::{invalid, AppError, Result};
use crate::AppState;

const FILES: [(&str, &str); 8] = [
    ("index.php", include_str!("../../web/index.php")),
    ("api.php", include_str!("../../web/api.php")),
    ("lib.php", include_str!("../../web/lib.php")),
    ("form.js", include_str!("../../web/form.js")),
    ("signatur.js", include_str!("../../ui/signatur.js")),
    ("form.css", include_str!("../../web/form.css")),
    (".htaccess", include_str!("../../web/.htaccess")),
    ("daten/.htaccess", include_str!("../../web/daten/.htaccess")),
];
const CONFIG: &str = include_str!("../../web/config.sample.php");

fn get(conn: &Connection, k: &str) -> Option<String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [k], |r| r.get(0)).optional().ok().flatten()
}
fn set(conn: &Connection, k: &str, v: &str) -> Result<()> {
    conn.execute("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![k, v])?;
    Ok(())
}
pub(crate) fn random(n: usize, alphabet: &[u8]) -> String {
    let mut b = vec![0u8; n];
    OsRng.fill_bytes(&mut b);
    b.iter().map(|x| alphabet[(*x as usize) % alphabet.len()] as char).collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebConfig {
    url: String,
    workspace_id: Option<i64>,
    access_code: String,
    has_key: bool,
    last_sync: String,
}

#[tauri::command(async)]
pub fn web_config(state: State<'_, AppState>) -> Result<WebConfig> {
    need_admin(&state)?;
    let conn = lock(&state)?;
    Ok(WebConfig {
        url: get(&conn, "web.url").unwrap_or_default(),
        workspace_id: get(&conn, "web.ws").and_then(|v| v.parse().ok()),
        access_code: get(&conn, "web.code").unwrap_or_default(),
        has_key: get(&conn, "web.key").is_some(),
        last_sync: get(&conn, "web.last").unwrap_or_default(),
    })
}

/// Adresse des Formulars (Ordner auf der Website) und Ziel-Firma speichern.
#[tauri::command(async)]
pub fn web_set(state: State<'_, AppState>, url: String, workspace_id: i64) -> Result<()> {
    need_admin(&state)?;
    let mut url = url.trim().trim_end_matches('/').trim_end_matches("/index.php").to_string();
    if !url.is_empty() && !url.contains("://") {
        url = format!("https://{url}");
    }
    let local = url.starts_with("http://127.0.0.1") || url.starts_with("http://localhost");
    if !url.is_empty() && !url.starts_with("https://") && !local {
        return invalid("Bitte eine https-Adresse angeben (Namen und Unterschriften dürfen nicht unverschlüsselt übertragen werden).");
    }
    let conn = lock(&state)?;
    crate::commands::check_workspace(&conn, workspace_id)?;
    set(&conn, "web.url", &url)?;
    set(&conn, "web.ws", &workspace_id.to_string())
}

/// Upload-Ordner erzeugen (Dokumente\Stockroom Web-Formular). Schlüssel und Zugangscode
/// werden einmal erzeugt und beim erneuten Export beibehalten.
#[tauri::command(async)]
pub fn web_export(app: AppHandle, state: State<'_, AppState>, title: Option<String>) -> Result<String> {
    need_admin(&state)?;
    let conn = lock(&state)?;
    let key = match get(&conn, "web.key") {
        Some(k) => k,
        None => { let k = random(48, b"abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"); set(&conn, "web.key", &k)?; k }
    };
    let code = match get(&conn, "web.code") {
        Some(c) => c,
        None => { let c = random(6, b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789"); set(&conn, "web.code", &c)?; c }
    };
    let title = title.unwrap_or_default().trim().replace(['\'', '\\'], "");
    let title = if title.is_empty() { "Materialanforderung".to_string() } else { title.chars().take(80).collect() };
    let portable = app.config().app.app_directories_override.is_some() || std::env::var_os("STOCKROOM_DATA_DIR").is_some();
    let dir = if portable { state.data_dir.join("Webformular") } else { app.path().document_dir()?.join("Stockroom Web-Formular") };
    let io = |e: std::io::Error| AppError::Invalid(format!("Ordner konnte nicht geschrieben werden: {e}"));
    std::fs::create_dir_all(dir.join("daten")).map_err(io)?;
    for (name, body) in FILES {
        std::fs::write(dir.join(name), body).map_err(io)?;
    }
    let cfg = CONFIG.replace("__SCHLUESSEL__", &key).replace("__ZUGANGSCODE__", &code).replace("__TITEL__", &title);
    std::fs::write(dir.join("config.php"), cfg).map_err(io)?;
    Ok(dir.to_string_lossy().to_string())
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    fetched: usize,
    failed: Vec<String>,
    kinds: usize,
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(5)).timeout(Duration::from_secs(30)).build()
}

fn web_err(e: ureq::Error) -> AppError {
    match e {
        ureq::Error::Status(403, _) => AppError::Invalid("Die Website lehnt den Schlüssel ab. Bitte den Ordner neu exportieren und hochladen.".into()),
        ureq::Error::Status(404, _) => AppError::Invalid("Formular nicht gefunden – stimmt die Adresse (Ordner mit api.php)?".into()),
        ureq::Error::Status(c, _) => AppError::Invalid(format!("Die Website antwortet mit Fehler {c}.")),
        ureq::Error::Transport(t) => AppError::Invalid(format!("Website nicht erreichbar: {t}")),
    }
}

/// Neue Anforderungen von der Website holen, speichern, dort löschen; danach die
/// Auswahl im Formular (Geräte-Arten, Firmen) aktualisieren.
#[tauri::command(async)]
pub fn web_sync(state: State<'_, AppState>) -> Result<SyncResult> {
    let (url, key, ws) = {
        let conn = lock(&state)?;
        let url = get(&conn, "web.url").filter(|u| !u.is_empty());
        let ws: Option<i64> = get(&conn, "web.ws").and_then(|v| v.parse().ok());
        match (url, get(&conn, "web.key"), ws) {
            (Some(u), Some(k), Some(w)) => (u, k, w),
            _ => return invalid("Das Web-Formular ist noch nicht eingerichtet."),
        }
    };
    crate::auth::need_write(&state, ws)?;
    let api = format!("{url}/api.php");
    let resp: Value = agent().get(&format!("{api}?a=abholen")).set("X-Stockroom-Key", &key).call().map_err(web_err)?
        .into_json().map_err(|_| AppError::Invalid("Die Website liefert keine gültige Antwort (PHP aktiv?).".into()))?;
    let list = resp.get("anforderungen").and_then(|v| v.as_array()).cloned().unwrap_or_default();

    let mut res = SyncResult::default();
    let mut done: Vec<String> = Vec::new();
    {
        let conn = lock(&state)?;
        let mats: Vec<(i64, String)> = conn
            .prepare("SELECT id, name FROM materials WHERE workspace_id = ?1")?
            .query_map([ws], |r| Ok((r.get(0)?, r.get::<_, String>(1)?)))?
            .filter_map(|r| r.ok())
            .collect();
        for a in &list {
            let s = |k: &str| a.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let id = s("id");
            if id.is_empty() {
                continue;
            }
            let known: bool = conn.query_row("SELECT EXISTS (SELECT 1 FROM material_requests WHERE web_id = ?1)", [&id], |r| r.get(0))?;
            if known {
                done.push(id);
                continue;
            }
            let items: Vec<ReqItem> = a.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default().iter().map(|i| {
                let name = i.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                let mid = mats.iter().find(|(_, n)| n.to_lowercase() == name.to_lowercase()).map(|(m, _)| *m);
                ReqItem { material_id: mid, name, count: i.get("count").and_then(|v| v.as_i64()).unwrap_or(0) }
            }).collect();
            match insert_request(&conn, ws, None, None, &s("personName"), &s("company"), &items, &s("note"), &s("signature"), "web", Some(&id), None) {
                Ok(_) => { res.fetched += 1; done.push(id); }
                Err(e) => res.failed.push(format!("{}: {e}", s("personName"))),
            }
        }
    }
    if !done.is_empty() {
        agent().post(&format!("{api}?a=erledigt")).set("X-Stockroom-Key", &key).send_json(json!({ "ids": done })).map_err(web_err)?;
    }
    let (kinds, firms) = {
        let conn = lock(&state)?;
        let kinds: Vec<String> = conn.prepare("SELECT name FROM materials WHERE workspace_id = ?1 ORDER BY name COLLATE NOCASE")?
            .query_map([ws], |r| r.get(0))?.filter_map(|r| r.ok()).collect();
        let firms: Vec<String> = conn.prepare("SELECT DISTINCT company FROM workers WHERE workspace_id = ?1 AND company <> '' AND left_at IS NULL ORDER BY company")?
            .query_map([ws], |r| r.get(0))?.filter_map(|r| r.ok()).collect();
        (kinds, firms)
    };
    res.kinds = kinds.len();
    agent().post(&format!("{api}?a=katalog")).set("X-Stockroom-Key", &key).send_json(json!({ "arten": kinds, "firmen": firms })).map_err(web_err)?;
    let conn = lock(&state)?;
    let now: String = conn.query_row("SELECT datetime('now','localtime')", [], |r| r.get(0))?;
    set(&conn, "web.last", &now)?;
    Ok(res)
}
