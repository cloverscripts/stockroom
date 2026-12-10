//! Lokale Benutzerkonten: Ersteinrichtung (Firma + Admin), Anmeldung, Rollen.
//! Passwörter werden mit Argon2id gehasht und nie im Klartext gespeichert.

use argon2::password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::error::{invalid, AppError, Result};
use crate::AppState;

pub const ROLES: [&str; 3] = ["admin", "dispo", "viewer"];

#[derive(Clone)]
pub struct Session {
    pub user_id: i64,
    pub role: String,
    /// Freigegebene Firmen; None = alle (Admin).
    pub workspaces: Option<Vec<i64>>,
}

impl Session {
    pub fn is_admin(&self) -> bool {
        self.role == "admin"
    }
    pub fn can_write(&self) -> bool {
        self.role != "viewer"
    }
    pub fn sees(&self, ws: i64) -> bool {
        self.workspaces.as_ref().map_or(true, |v| v.contains(&ws))
    }
}

// ───────────── Guards (von allen Daten-Befehlen genutzt) ─────────────

thread_local! {
    /// Bei Anfragen aus dem Netzwerk: die Sitzung des entfernten Benutzers (nur für diesen Thread).
    pub static REMOTE: std::cell::RefCell<Option<Session>> = const { std::cell::RefCell::new(None) };
}

pub fn session(state: &State<'_, AppState>) -> Result<Session> {
    if let Some(s) = REMOTE.with(|r| r.borrow().clone()) {
        return Ok(s);
    }
    state
        .session
        .lock()
        .map_err(|_| AppError::Invalid("Sitzung nicht verfügbar.".into()))?
        .clone()
        .ok_or_else(|| AppError::Invalid("Bitte zuerst anmelden.".into()))
}

/// Angemeldet und Zugriff auf diese Firma.
pub fn need_ws(state: &State<'_, AppState>, ws: i64) -> Result<Session> {
    let s = session(state)?;
    if !s.sees(ws) {
        return invalid("Ihr Konto hat keinen Zugriff auf diese Firma.");
    }
    Ok(s)
}

/// Wie need_ws, zusätzlich Schreibrecht.
pub fn need_write(state: &State<'_, AppState>, ws: i64) -> Result<Session> {
    let s = need_ws(state, ws)?;
    if !s.can_write() {
        return invalid("Ihr Konto hat nur Lesezugriff.");
    }
    Ok(s)
}

pub fn need_admin(state: &State<'_, AppState>) -> Result<Session> {
    let s = session(state)?;
    if !s.is_admin() {
        return invalid("Nur Administratoren dürfen das.");
    }
    Ok(s)
}

// ───────────── Passwörter ─────────────

pub fn hash(pw: &str) -> Result<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(pw.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|_| AppError::Invalid("Passwort konnte nicht gespeichert werden.".into()))
}

fn verify(pw: &str, stored: &str) -> bool {
    PasswordHash::new(stored).map_or(false, |h| Argon2::default().verify_password(pw.as_bytes(), &h).is_ok())
}

pub fn check_password(pw: &str) -> Result<()> {
    if pw.chars().count() < 8 {
        return invalid("Das Passwort muss mindestens 8 Zeichen lang sein.");
    }
    Ok(())
}

pub fn clean_username(u: &str) -> Result<String> {
    let u = u.trim().to_lowercase();
    let ok = (3..=32).contains(&u.chars().count())
        && u.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if !ok {
        return invalid("Benutzername: 3–32 Zeichen, nur Buchstaben, Zahlen, Punkt, Unter- oder Bindestrich.");
    }
    Ok(u)
}

// ───────────── Modelle ─────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserInfo {
    id: i64,
    username: String,
    display_name: String,
    role: String,
    active: bool,
    workspace_ids: Vec<i64>,
    last_login: Option<String>,
    created_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    needs_setup: bool,
    has_companies: bool,
    company_names: Vec<String>,
    user: Option<UserInfo>,
}

fn user_workspaces(conn: &Connection, id: i64) -> rusqlite::Result<Vec<i64>> {
    let mut stmt = conn.prepare("SELECT workspace_id FROM user_workspaces WHERE user_id = ?1 ORDER BY workspace_id")?;
    let rows = stmt.query_map([id], |r| r.get(0))?;
    rows.collect()
}

fn load_user(conn: &Connection, id: i64) -> Result<UserInfo> {
    let mut u = conn
        .query_row(
            "SELECT id, username, display_name, role, active, last_login, created_at FROM users WHERE id = ?1",
            [id],
            |r| {
                Ok(UserInfo {
                    id: r.get(0)?,
                    username: r.get(1)?,
                    display_name: r.get(2)?,
                    role: r.get(3)?,
                    active: r.get(4)?,
                    last_login: r.get(5)?,
                    created_at: r.get(6)?,
                    workspace_ids: Vec::new(),
                })
            },
        )
        .optional()?
        .ok_or_else(|| AppError::Invalid("Dieses Konto gibt es nicht mehr.".into()))?;
    u.workspace_ids = user_workspaces(conn, id)?;
    Ok(u)
}

fn start_session(state: &AppState, conn: &Connection, id: i64) -> Result<UserInfo> {
    let u = load_user(conn, id)?;
    let ws = if u.role == "admin" { None } else { Some(u.workspace_ids.clone()) };
    *state.session.lock().map_err(|_| AppError::Invalid("Sitzung nicht verfügbar.".into()))? =
        Some(Session { user_id: u.id, role: u.role.clone(), workspaces: ws });
    Ok(u)
}

fn active_admins(conn: &Connection, except: Option<i64>) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM users WHERE role = 'admin' AND active = 1 AND id IS NOT ?1",
        params![except],
        |r| r.get(0),
    )
}

// ───────────── Befehle ─────────────

fn auth_status_inner(state: &AppState) -> Result<AuthStatus> {
    let conn = state.conn.lock().map_err(|_| AppError::Invalid("Datenbank beschäftigt.".into()))?;
    let users: i64 = conn.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
    let mut stmt = conn.prepare("SELECT name FROM workspaces ORDER BY id")?;
    let company_names = stmt.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
    let current = state.session.lock().map_err(|_| AppError::Invalid("Sitzung nicht verfügbar.".into()))?.clone();
    let user = match current {
        Some(s) => load_user(&conn, s.user_id).ok(),
        // „Angemeldet bleiben“: gespeichertes Token dieses PCs prüfen
        None => match std::fs::read_to_string(remember_path(state)).ok().and_then(|t| check_remember(&conn, t.trim())) {
            Some(uid) => start_session(state, &conn, uid).ok(),
            None => {
                let _ = std::fs::remove_file(remember_path(state));
                None
            }
        },
    };
    Ok(AuthStatus { needs_setup: users == 0, has_companies: !company_names.is_empty(), company_names, user })
}

#[tauri::command(async)]
pub fn auth_status(state: State<'_, AppState>) -> Result<AuthStatus> {
    auth_status_inner(&state)
}

// ───────────── „Angemeldet bleiben“ ─────────────

fn rand_hex(n: usize) -> String {
    use argon2::password_hash::rand_core::RngCore;
    let mut b = vec![0u8; n];
    OsRng.fill_bytes(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn remember_path(state: &AppState) -> std::path::PathBuf {
    state.data_dir.join("anmeldung.key")
}

/// Erzeugt ein Token „auswahl.prüfteil“; in der Datenbank liegt nur der Hash des Prüfteils.
pub fn create_remember(conn: &Connection, user_id: i64) -> Result<String> {
    let sel = rand_hex(9);
    let val = rand_hex(24);
    conn.execute(
        "INSERT INTO remember_tokens (selector, validator_hash, user_id) VALUES (?1, ?2, ?3)",
        params![sel, hash(&val)?, user_id],
    )?;
    Ok(format!("{sel}.{val}"))
}

/// Gültiges Token eines aktiven Kontos → Benutzer-ID.
pub fn check_remember(conn: &Connection, token: &str) -> Option<i64> {
    let (sel, val) = token.split_once('.')?;
    let (h, uid, active): (String, i64, bool) = conn
        .query_row(
            "SELECT t.validator_hash, t.user_id, u.active FROM remember_tokens t JOIN users u ON u.id = t.user_id WHERE t.selector = ?1",
            [sel],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok()?;
    (active && verify(val, &h)).then_some(uid)
}

pub fn forget_remember(conn: &Connection, token: &str) {
    if let Some((sel, _)) = token.split_once('.') {
        let _ = conn.execute("DELETE FROM remember_tokens WHERE selector = ?1", [sel]);
    }
}

fn clear_remember(state: &AppState, conn: &Connection) {
    let path = remember_path(state);
    if let Ok(token) = std::fs::read_to_string(&path) {
        forget_remember(conn, token.trim());
    }
    let _ = std::fs::remove_file(&path);
}

fn save_remember(state: &AppState, conn: &Connection, user_id: i64) -> Result<()> {
    clear_remember(state, conn);
    let token = create_remember(conn, user_id)?;
    if let Err(e) = std::fs::write(remember_path(state), &token) {
        forget_remember(conn, &token);
        return invalid(format!("Anmeldung konnte nicht gemerkt werden: {e}"));
    }
    Ok(())
}

fn setup_admin_inner(
    state: &AppState,
    company: Option<String>,
    display_name: String,
    username: String,
    password: String,
    remember: Option<bool>,
) -> Result<UserInfo> {
    let username = clean_username(&username)?;
    let display_name = display_name.trim().to_string();
    if display_name.is_empty() {
        return invalid("Bitte Ihren Namen eingeben.");
    }
    check_password(&password)?;
    let company = company.unwrap_or_default().trim().to_string();

    let mut conn = state.conn.lock().map_err(|_| AppError::Invalid("Datenbank beschäftigt.".into()))?;
    let tx = conn.transaction()?;
    let users: i64 = tx.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
    if users > 0 {
        return invalid("Die Einrichtung wurde bereits abgeschlossen. Bitte anmelden.");
    }
    let companies: i64 = tx.query_row("SELECT COUNT(*) FROM workspaces", [], |r| r.get(0))?;
    if !company.is_empty() {
        let exists: Option<i64> = tx
            .query_row("SELECT id FROM workspaces WHERE name = ?1 COLLATE NOCASE", [&company], |r| r.get(0))
            .optional()?;
        if exists.is_none() {
            tx.execute("INSERT INTO workspaces (name) VALUES (?1)", [&company])?;
        }
    } else if companies == 0 {
        return invalid("Bitte den Namen Ihrer Firma eingeben.");
    }
    tx.execute(
        "INSERT INTO users (username, display_name, password_hash, role, last_login) VALUES (?1, ?2, ?3, 'admin', datetime('now','localtime'))",
        params![username, display_name, hash(&password)?],
    )?;
    let id = tx.last_insert_rowid();
    tx.commit()?;
    if remember.unwrap_or(true) {
        save_remember(state, &conn, id)?;
    } else {
        clear_remember(state, &conn);
    }
    start_session(state, &conn, id)
}

/// Ersteinrichtung: legt (falls nötig) die erste Firma und das Admin-Konto an. Nur möglich, solange es noch keine Konten gibt.
#[tauri::command(async)]
pub fn setup_admin(
    state: State<'_, AppState>,
    company: Option<String>,
    display_name: String,
    username: String,
    password: String,
    remember: Option<bool>,
) -> Result<UserInfo> {
    setup_admin_inner(&state, company, display_name, username, password, remember)
}

fn login_inner(state: &AppState, username: String, password: String, remember: Option<bool>) -> Result<UserInfo> {
    let conn = state.conn.lock().map_err(|_| AppError::Invalid("Datenbank beschäftigt.".into()))?;
    let row: Option<(i64, String, bool)> = conn
        .query_row(
            "SELECT id, password_hash, active FROM users WHERE username = ?1 COLLATE NOCASE",
            [username.trim()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    match row {
        Some((id, h, active)) if verify(&password, &h) => {
            if !active {
                return invalid("Dieses Konto ist deaktiviert. Bitte an einen Administrator wenden.");
            }
            conn.execute("UPDATE users SET last_login = datetime('now','localtime') WHERE id = ?1", [id])?;
            if remember == Some(true) {
                save_remember(state, &conn, id)?;
            } else {
                clear_remember(state, &conn);
            }
            start_session(state, &conn, id)
        }
        _ => {
            // kleine Bremse gegen Durchprobieren
            std::thread::sleep(std::time::Duration::from_millis(600));
            invalid("Benutzername oder Passwort ist falsch.")
        }
    }
}

#[tauri::command(async)]
pub fn login(state: State<'_, AppState>, username: String, password: String, remember: Option<bool>) -> Result<UserInfo> {
    login_inner(&state, username, password, remember)
}

/// Anmeldung von einem anderen PC: prüft das Passwort, ändert aber NICHT die lokale Sitzung.
pub fn remote_login(conn: &Connection, username: &str, password: &str) -> Result<(UserInfo, Session)> {
    let row: Option<(i64, String, bool)> = conn
        .query_row(
            "SELECT id, password_hash, active FROM users WHERE username = ?1 COLLATE NOCASE",
            [username.trim()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    match row {
        Some((id, h, active)) if verify(password, &h) => {
            if !active {
                return invalid("Dieses Konto ist deaktiviert. Bitte an einen Administrator wenden.");
            }
            conn.execute("UPDATE users SET last_login = datetime('now','localtime') WHERE id = ?1", [id])?;
            let u = load_user(conn, id)?;
            let ws = if u.role == "admin" { None } else { Some(u.workspace_ids.clone()) };
            let s = Session { user_id: u.id, role: u.role.clone(), workspaces: ws };
            Ok((u, s))
        }
        _ => {
            std::thread::sleep(std::time::Duration::from_millis(600));
            invalid("Benutzername oder Passwort ist falsch.")
        }
    }
}

/// Sitzung für ein (über „Angemeldet bleiben“ bestätigtes) Konto.
pub fn session_for(conn: &Connection, id: i64) -> Result<(UserInfo, Session)> {
    let u = load_user(conn, id)?;
    let ws = if u.role == "admin" { None } else { Some(u.workspace_ids.clone()) };
    let s = Session { user_id: u.id, role: u.role.clone(), workspaces: ws };
    Ok((u, s))
}

pub fn user_info(conn: &Connection, id: i64) -> Result<UserInfo> {
    load_user(conn, id)
}

pub fn display_name(conn: &Connection, id: i64) -> String {
    conn.query_row("SELECT display_name FROM users WHERE id = ?1", [id], |r| r.get(0)).unwrap_or_else(|_| "Unbekannt".into())
}

fn logout_inner(state: &AppState) -> Result<()> {
    if let Ok(conn) = state.conn.lock() {
        clear_remember(state, &conn);
    } else {
        let _ = std::fs::remove_file(remember_path(state));
    }
    *state.session.lock().map_err(|_| AppError::Invalid("Sitzung nicht verfügbar.".into()))? = None;
    Ok(())
}

#[tauri::command(async)]
pub fn logout(state: State<'_, AppState>) -> Result<()> {
    logout_inner(&state)
}

#[tauri::command(async)]
pub fn list_users(state: State<'_, AppState>) -> Result<Vec<UserInfo>> {
    need_admin(&state)?;
    let conn = state.conn.lock().map_err(|_| AppError::Invalid("Datenbank beschäftigt.".into()))?;
    let mut stmt = conn.prepare("SELECT id FROM users ORDER BY active DESC, display_name COLLATE NOCASE")?;
    let ids = stmt.query_map([], |r| r.get::<_, i64>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    ids.into_iter().map(|id| load_user(&conn, id)).collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserInput {
    id: Option<i64>,
    username: String,
    display_name: String,
    role: String,
    password: Option<String>,
    workspace_ids: Vec<i64>,
    active: bool,
}

#[tauri::command(async)]
pub fn save_user(state: State<'_, AppState>, input: UserInput) -> Result<i64> {
    let me = need_admin(&state)?;
    let username = clean_username(&input.username)?;
    let display_name = input.display_name.trim().to_string();
    if display_name.is_empty() {
        return invalid("Bitte einen Namen eingeben.");
    }
    if !ROLES.contains(&input.role.as_str()) {
        return invalid("Unbekannte Rolle.");
    }
    let password = input.password.unwrap_or_default();
    if input.id.is_none() || !password.is_empty() {
        check_password(&password)?;
    }

    let mut conn = state.conn.lock().map_err(|_| AppError::Invalid("Datenbank beschäftigt.".into()))?;
    let tx = conn.transaction()?;
    let clash: Option<i64> = tx
        .query_row("SELECT id FROM users WHERE username = ?1 COLLATE NOCASE AND id IS NOT ?2", params![username, input.id], |r| r.get(0))
        .optional()?;
    if clash.is_some() {
        return invalid(format!("Der Benutzername „{username}“ ist schon vergeben."));
    }
    let id = match input.id {
        Some(id) => {
            let losing_admin = input.role != "admin" || !input.active;
            let was_admin: bool = tx
                .query_row("SELECT role = 'admin' AND active = 1 FROM users WHERE id = ?1", [id], |r| r.get(0))
                .optional()?
                .ok_or_else(|| AppError::Invalid("Dieses Konto gibt es nicht mehr.".into()))?;
            if was_admin && losing_admin && active_admins(&tx, Some(id))? == 0 {
                return invalid("Es muss mindestens ein aktiver Administrator bleiben.");
            }
            if id == me.user_id && !input.active {
                return invalid("Sie können Ihr eigenes Konto nicht deaktivieren.");
            }
            tx.execute(
                "UPDATE users SET username = ?1, display_name = ?2, role = ?3, active = ?4 WHERE id = ?5",
                params![username, display_name, input.role, input.active, id],
            )?;
            if !password.is_empty() {
                tx.execute("UPDATE users SET password_hash = ?1 WHERE id = ?2", params![hash(&password)?, id])?;
            }
            id
        }
        None => {
            tx.execute(
                "INSERT INTO users (username, display_name, password_hash, role, active) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![username, display_name, hash(&password)?, input.role, input.active],
            )?;
            tx.last_insert_rowid()
        }
    };
    tx.execute("DELETE FROM user_workspaces WHERE user_id = ?1", [id])?;
    if input.role != "admin" {
        for ws in &input.workspace_ids {
            tx.execute("INSERT OR IGNORE INTO user_workspaces (user_id, workspace_id) SELECT ?1, id FROM workspaces WHERE id = ?2", params![id, ws])?;
        }
    }
    tx.commit()?;
    // Eigene Rechte sofort aktualisieren
    if id == me.user_id {
        start_session(&state, &conn, id)?;
    }
    Ok(id)
}

#[tauri::command(async)]
pub fn delete_user(state: State<'_, AppState>, id: i64) -> Result<()> {
    let me = need_admin(&state)?;
    if id == me.user_id {
        return invalid("Sie können Ihr eigenes Konto nicht löschen.");
    }
    let conn = state.conn.lock().map_err(|_| AppError::Invalid("Datenbank beschäftigt.".into()))?;
    let is_admin: bool = conn
        .query_row("SELECT role = 'admin' AND active = 1 FROM users WHERE id = ?1", [id], |r| r.get(0))
        .optional()?
        .unwrap_or(false);
    if is_admin && active_admins(&conn, Some(id))? == 0 {
        return invalid("Es muss mindestens ein aktiver Administrator bleiben.");
    }
    conn.execute("DELETE FROM users WHERE id = ?1", [id])?;
    Ok(())
}

#[tauri::command(async)]
pub fn change_password(state: State<'_, AppState>, old_password: String, new_password: String) -> Result<()> {
    let me = session(&state)?;
    check_password(&new_password)?;
    let conn = state.conn.lock().map_err(|_| AppError::Invalid("Datenbank beschäftigt.".into()))?;
    let h: String = conn.query_row("SELECT password_hash FROM users WHERE id = ?1", [me.user_id], |r| r.get(0))?;
    if !verify(&old_password, &h) {
        std::thread::sleep(std::time::Duration::from_millis(600));
        return invalid("Das aktuelle Passwort ist falsch.");
    }
    conn.execute("UPDATE users SET password_hash = ?1 WHERE id = ?2", params![hash(&new_password)?, me.user_id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;

    struct TestEnv {
        state: AppState,
        dir: PathBuf,
    }

    impl Drop for TestEnv {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn test_env() -> TestEnv {
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("stockroom-auth-test-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let conn = crate::db::open(&dir.join("stockroom.db")).unwrap();
        let state = AppState {
            conn: Mutex::new(conn),
            session: Mutex::new(None),
            remote_tokens: Mutex::new(HashMap::new()),
            server: Mutex::new(None),
            client_token: Mutex::new(None),
            data_dir: dir.clone(),
        };
        TestEnv { state, dir }
    }

    fn token_count(state: &AppState) -> i64 {
        state
            .conn
            .lock()
            .unwrap()
            .query_row("SELECT COUNT(*) FROM remember_tokens", [], |r| r.get(0))
            .unwrap()
    }

    fn simulate_restart(state: &AppState) {
        *state.session.lock().unwrap() = None;
    }

    #[test]
    fn setup_admin_remembers_by_default_across_restart() {
        let env = test_env();
        let u = setup_admin_inner(&env.state, Some("OneWay".into()), "Admin".into(), "admin".into(), "geheim123".into(), None).unwrap();
        assert_eq!(u.username, "admin");
        assert!(remember_path(&env.state).exists());
        assert_eq!(token_count(&env.state), 1);

        simulate_restart(&env.state);
        let st = auth_status_inner(&env.state).unwrap();
        assert!(!st.needs_setup);
        assert_eq!(st.user.as_ref().map(|x| x.username.as_str()), Some("admin"));
        assert!(env.state.session.lock().unwrap().is_some());
    }

    #[test]
    fn setup_admin_with_remember_true_survives_restart() {
        let env = test_env();
        setup_admin_inner(&env.state, Some("OneWay".into()), "Admin".into(), "admin".into(), "geheim123".into(), Some(true)).unwrap();
        assert!(remember_path(&env.state).exists());
        assert_eq!(token_count(&env.state), 1);

        simulate_restart(&env.state);
        let st = auth_status_inner(&env.state).unwrap();
        assert_eq!(st.user.as_ref().map(|x| x.username.as_str()), Some("admin"));
    }

    #[test]
    fn setup_admin_with_remember_false_requires_login_after_restart() {
        let env = test_env();
        setup_admin_inner(&env.state, Some("OneWay".into()), "Admin".into(), "admin".into(), "geheim123".into(), Some(false)).unwrap();
        assert!(!remember_path(&env.state).exists());
        assert_eq!(token_count(&env.state), 0);

        simulate_restart(&env.state);
        let st = auth_status_inner(&env.state).unwrap();
        assert!(!st.needs_setup);
        assert!(st.user.is_none());
    }

    #[test]
    fn login_without_remember_clears_previous_token() {
        let env = test_env();
        setup_admin_inner(&env.state, Some("OneWay".into()), "Admin".into(), "admin".into(), "geheim123".into(), Some(true)).unwrap();
        let old_token = std::fs::read_to_string(remember_path(&env.state)).unwrap();
        assert_eq!(token_count(&env.state), 1);

        login_inner(&env.state, "admin".into(), "geheim123".into(), Some(false)).unwrap();
        assert!(!remember_path(&env.state).exists());
        assert_eq!(token_count(&env.state), 0);
        assert!(check_remember(&env.state.conn.lock().unwrap(), old_token.trim()).is_none());

        simulate_restart(&env.state);
        let st = auth_status_inner(&env.state).unwrap();
        assert!(st.user.is_none());
    }

    #[test]
    fn login_with_remember_replaces_previous_token() {
        let env = test_env();
        setup_admin_inner(&env.state, Some("OneWay".into()), "Admin".into(), "admin".into(), "geheim123".into(), Some(true)).unwrap();
        let old_token = std::fs::read_to_string(remember_path(&env.state)).unwrap();

        login_inner(&env.state, "admin".into(), "geheim123".into(), Some(true)).unwrap();
        let new_token = std::fs::read_to_string(remember_path(&env.state)).unwrap();
        assert_ne!(old_token, new_token);
        assert_eq!(token_count(&env.state), 1);
        {
            let conn = env.state.conn.lock().unwrap();
            assert!(check_remember(&conn, old_token.trim()).is_none());
            assert!(check_remember(&conn, new_token.trim()).is_some());
        }

        simulate_restart(&env.state);
        let st = auth_status_inner(&env.state).unwrap();
        assert_eq!(st.user.as_ref().map(|x| x.username.as_str()), Some("admin"));
    }

    #[test]
    fn logout_clears_remember_token_and_session() {
        let env = test_env();
        setup_admin_inner(&env.state, Some("OneWay".into()), "Admin".into(), "admin".into(), "geheim123".into(), Some(true)).unwrap();
        assert!(remember_path(&env.state).exists());
        assert_eq!(token_count(&env.state), 1);

        logout_inner(&env.state).unwrap();
        assert!(env.state.session.lock().unwrap().is_none());
        assert!(!remember_path(&env.state).exists());
        assert_eq!(token_count(&env.state), 0);

        let st = auth_status_inner(&env.state).unwrap();
        assert!(st.user.is_none());
    }
}

