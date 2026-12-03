use std::sync::MutexGuard;

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::error::{invalid, AppError, Result};
use crate::auth::{need_admin, need_write, need_ws, session};
use crate::AppState;

/// Angemeldet mit Schreibrecht (für firmenübergreifende Dinge wie Katalog-Vorlagen).
fn need_writer(state: &State<'_, AppState>) -> Result<()> {
    if !session(state)?.can_write() {
        return invalid("Ihr Konto hat nur Lesezugriff.");
    }
    Ok(())
}

pub(crate) fn worker_ws(conn: &Connection, id: i64) -> Result<i64> {
    conn.query_row("SELECT workspace_id FROM workers WHERE id = ?1", [id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| AppError::Invalid("Diesen Mitarbeiter gibt es nicht mehr.".into()))
}

/// Tolerance for floating-point quantity comparisons.
pub(crate) const EPS: f64 = 1e-9;

// ───────────────────────── helpers ─────────────────────────

pub(crate) fn lock<'a>(state: &'a State<'_, AppState>) -> Result<MutexGuard<'a, Connection>> {
    state
        .conn
        .lock()
        .map_err(|_| AppError::Invalid("Die Datenbank ist gerade beschäftigt. Bitte erneut versuchen.".into()))
}

/// German number formatting: 1234.5 -> "1234,5"
pub(crate) fn fmt_qty(v: f64) -> String {
    let s = format!("{:.3}", v);
    s.trim_end_matches('0').trim_end_matches('.').replace('.', ",")
}

pub(crate) fn check_amount(v: f64, what: &str) -> Result<()> {
    if !v.is_finite() || v <= 0.0 {
        return invalid(format!("{what} muss größer als null sein."));
    }
    Ok(())
}

pub(crate) fn check_workspace(conn: &Connection, id: i64) -> Result<()> {
    let exists: Option<i64> =
        conn.query_row("SELECT id FROM workspaces WHERE id = ?1", [id], |r| r.get(0)).optional()?;
    if exists.is_none() {
        return invalid("Diese Firma gibt es nicht mehr.");
    }
    Ok(())
}

/// One entry in the activity log.
pub(crate) struct Log<'a> {
    pub(crate) workspace_id: i64,
    pub(crate) material_id: Option<i64>,
    pub(crate) material_name: &'a str,
    pub(crate) unit: &'a str,
    pub(crate) worker_name: Option<&'a str>,
    pub(crate) kind: &'a str,
    pub(crate) quantity: f64,
    pub(crate) note: &'a str,
}

pub(crate) fn log(conn: &Connection, e: Log) -> Result<()> {
    conn.execute(
        "INSERT INTO movements (workspace_id, material_id, material_name, worker_name, kind, quantity, unit, note)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![e.workspace_id, e.material_id, e.material_name, e.worker_name, e.kind, e.quantity, e.unit, e.note.trim()],
    )?;
    Ok(())
}

fn gone_material() -> AppError {
    AppError::Invalid("Dieses Material gibt es nicht mehr.".into())
}

/// (workspace_id, name, unit, quantity) of a material.
pub(crate) fn material_basics(conn: &Connection, id: i64) -> Result<(i64, String, String, f64)> {
    conn.query_row(
        "SELECT workspace_id, name, unit, quantity FROM materials WHERE id = ?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )
    .optional()?
    .ok_or_else(gone_material)
}

/// Gleicher Wert (Name oder Seriennummer) schon in der Firma? Vergleich ohne Groß/klein,
/// auch bei Umlauten (SQLite-NOCASE kennt nur A–Z).
pub(crate) fn material_clash(conn: &Connection, ws: i64, col: &str, value: &str, except: Option<i64>) -> Result<bool> {
    let col = if col == "serial" { "serial" } else { "name" };
    let want = value.to_lowercase();
    let mut stmt = conn.prepare(&format!("SELECT {col} FROM materials WHERE workspace_id = ?1 AND id IS NOT ?2"))?;
    let rows = stmt.query_map(params![ws, except], |r| r.get::<_, String>(0))?;
    for v in rows {
        if v?.to_lowercase() == want {
            return Ok(true);
        }
    }
    Ok(false)
}

// ───────────────────────── models ─────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    id: i64,
    name: String,
    material_count: i64,
    worker_count: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Material {
    id: i64,
    qr_code: String,
    name: String,
    unit: String,
    quantity: f64,
    min_stock: f64,
    notes: String,
    category: String,
    /// Seriennummer (leer = keine)
    serial: String,
    /// Amount currently handed out to workers.
    out: f64,
    /// Average net outflow per day over the last 30 days (given out minus returned).
    daily_use: f64,
    created_at: String,
    /// Anzahl Einzelgeräte (> 0 = Bestand wird über Geräte geführt)
    devices: i64,
    /// Geräte mit TÜV abgelaufen oder in den nächsten 30 Tagen fällig
    tuev_soon: i64,
}

const MATERIAL_SELECT: &str = "
    SELECT m.id, m.name, m.unit, m.quantity, m.min_stock, m.notes, m.created_at,
           COALESCE((SELECT SUM(a.quantity - a.returned - a.consumed)
                       FROM assignments a WHERE a.material_id = m.id), 0),
           m.category,
           COALESCE((SELECT SUM(CASE mv.kind WHEN 'assign' THEN mv.quantity
                                             WHEN 'return' THEN -mv.quantity ELSE 0 END)
                       FROM movements mv
                      WHERE mv.material_id = m.id
                        AND mv.at >= datetime('now','localtime','-30 days')), 0) / 30.0,
           m.serial,
           (SELECT COUNT(*) FROM devices d WHERE d.material_id = m.id),
           (SELECT COUNT(*) FROM devices d WHERE d.material_id = m.id AND d.status <> 'retired'
               AND d.tuev_due IS NOT NULL AND d.tuev_due <= date('now','localtime','+30 days')),
           m.qr_code
      FROM materials m";

fn material_from_row(r: &Row) -> rusqlite::Result<Material> {
    Ok(Material {
        id: r.get(0)?,
        name: r.get(1)?,
        unit: r.get(2)?,
        quantity: r.get(3)?,
        min_stock: r.get(4)?,
        notes: r.get(5)?,
        created_at: r.get(6)?,
        out: r.get::<_, f64>(7)?.max(0.0),
        category: r.get(8)?,
        daily_use: r.get::<_, f64>(9)?.max(0.0),
        serial: r.get(10)?,
        devices: r.get(11)?,
        tuev_soon: r.get(12)?,
        qr_code: r.get(13)?,
    })
}

/// Geräteverwaltete Materialien ändern ihren Bestand nur über Geräte.
fn no_manual_stock(conn: &Connection, id: i64, name: &str) -> Result<()> {
    if crate::devices::is_tracked(conn, id)? {
        return invalid(format!("„{name}“ wird über Einzelgeräte geführt. Bitte unter „Geräte“ anlegen bzw. per Scan ausgeben."));
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialInput {
    id: Option<i64>,
    workspace_id: i64,
    name: String,
    unit: String,
    /// Only used when creating: the starting stock.
    quantity: Option<f64>,
    min_stock: Option<f64>,
    notes: Option<String>,
    category: Option<String>,
    serial: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Holding {
    material_id: i64,
    material_name: String,
    unit: String,
    outstanding: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worker {
    id: i64,
    name: String,
    role: String,
    phone: String,
    email: String,
    supervisor_id: Option<i64>,
    notes: String,
    created_at: String,
    /// 'available' | 'working' | 'absent'
    status: String,
    status_note: String,
    status_since: Option<String>,
    /// Austrittsdatum (gekündigt / ausgeschieden), sonst None
    left_at: Option<String>,
    leave_reason: String,
    /// Arbeitgeber (z. B. Subunternehmen), frei eingetragen
    company: String,
    /// Personenkarte (z. B. KA-0001), QR-Inhalt der Karte
    card_id: String,
    holdings: Vec<Holding>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerInput {
    id: Option<i64>,
    workspace_id: i64,
    name: String,
    role: Option<String>,
    phone: Option<String>,
    email: Option<String>,
    supervisor_id: Option<i64>,
    notes: Option<String>,
    company: Option<String>,
    card_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assignment {
    id: i64,
    material_id: i64,
    material_name: String,
    unit: String,
    worker_id: i64,
    worker_name: String,
    quantity: f64,
    returned: f64,
    consumed: f64,
    outstanding: f64,
    note: String,
    assigned_at: String,
    closed_at: Option<String>,
    /// Wann der Mitarbeiter den Empfang bestätigt hat ("angekommen").
    received_at: Option<String>,
    #[serde(skip)]
    workspace_id: i64,
    /// Einzelgerät dieser Ausgabe (Menge 1)
    device_id: Option<i64>,
    device_code: Option<String>,
}

/// Gerät einer abgeschlossenen Ausgabe zurück auf „verfügbar“ bzw. „ausgesondert“ setzen.
fn release_device(conn: &Connection, a: &Assignment, status: &str) -> Result<()> {
    if let Some(d) = a.device_id {
        conn.execute("UPDATE devices SET status = ?1 WHERE id = ?2 AND status = 'out'", params![status, d])?;
        crate::devices::sync_qty(conn, a.material_id)?;
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Movement {
    id: i64,
    kind: String,
    material_name: String,
    worker_name: Option<String>,
    quantity: f64,
    unit: String,
    note: String,
    at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TopHolder {
    worker_id: i64,
    name: String,
    role: String,
    open_count: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayPoint {
    day: String,
    assign: i64,
    returned: i64,
    used: i64,
    restock: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dashboard {
    material_count: i64,
    worker_count: i64,
    working_count: i64,
    open_assignments: i64,
    low_stock_count: i64,
    low_stock: Vec<Material>,
    top_holders: Vec<TopHolder>,
    recent: Vec<Movement>,
    days: Vec<DayPoint>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedCount {
    name: String,
    unit: String,
    count: i64,
    quantity: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerLoad {
    name: String,
    open: i64,
    total: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryCount {
    name: String,
    count: i64,
    low: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeatCell {
    weekday: i64,
    hour: i64,
    count: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    days: Vec<DayPoint>,
    top_materials: Vec<NamedCount>,
    workers: Vec<WorkerLoad>,
    categories: Vec<CategoryCount>,
    heat: Vec<HeatCell>,
    health_ok: i64,
    health_low: i64,
    health_out: i64,
    materials: Vec<Material>,
}

fn movements(conn: &Connection, workspace_id: i64, limit: i64) -> Result<Vec<Movement>> {
    let mut stmt = conn.prepare(
        "SELECT id, kind, material_name, worker_name, quantity, unit, note, at
           FROM movements WHERE workspace_id = ?1 ORDER BY id DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![workspace_id, limit], |r| {
        Ok(Movement {
            id: r.get(0)?,
            kind: r.get(1)?,
            material_name: r.get(2)?,
            worker_name: r.get(3)?,
            quantity: r.get(4)?,
            unit: r.get(5)?,
            note: r.get(6)?,
            at: r.get(7)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Number of movements per day and kind for the last `days` days (including today, zero-filled).
fn day_series(conn: &Connection, workspace_id: i64, days: i64) -> Result<Vec<DayPoint>> {
    let mut stmt = conn.prepare(
        "WITH RECURSIVE d(day) AS (
             SELECT date('now','localtime', ?2)
             UNION ALL SELECT date(day, '+1 day') FROM d WHERE day < date('now','localtime'))
         SELECT d.day,
                COALESCE(SUM(mv.kind = 'assign'), 0),
                COALESCE(SUM(mv.kind = 'return'), 0),
                COALESCE(SUM(mv.kind = 'used'), 0),
                COALESCE(SUM(mv.kind = 'restock' OR (mv.kind = 'create' AND mv.quantity > 0)), 0)
           FROM d LEFT JOIN movements mv ON date(mv.at) = d.day AND mv.workspace_id = ?1
          GROUP BY d.day ORDER BY d.day",
    )?;
    let offset = format!("-{} days", days - 1);
    let rows = stmt.query_map(params![workspace_id, offset], |r| {
        Ok(DayPoint { day: r.get(0)?, assign: r.get(1)?, returned: r.get(2)?, used: r.get(3)?, restock: r.get(4)? })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn materials_of(conn: &Connection, workspace_id: i64) -> Result<Vec<Material>> {
    let sql = format!("{MATERIAL_SELECT} WHERE m.workspace_id = ?1 ORDER BY m.name COLLATE NOCASE");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([workspace_id], material_from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

// ───────────────────────── workspaces ─────────────────────────

#[tauri::command(async)]
pub fn list_workspaces(state: State<'_, AppState>) -> Result<Vec<Workspace>> {
    let me = session(&state)?;
    let conn = lock(&state)?;
    let mut stmt = conn.prepare(
        "SELECT s.id, s.name,
                (SELECT COUNT(*) FROM materials m WHERE m.workspace_id = s.id),
                (SELECT COUNT(*) FROM workers w WHERE w.workspace_id = s.id)
           FROM workspaces s ORDER BY s.id",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Workspace { id: r.get(0)?, name: r.get(1)?, material_count: r.get(2)?, worker_count: r.get(3)? })
    })?;
    let all = rows.collect::<rusqlite::Result<Vec<Workspace>>>()?;
    Ok(all.into_iter().filter(|w| me.sees(w.id)).collect())
}

fn clean_workspace_name(conn: &Connection, name: &str, except: Option<i64>) -> Result<String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return invalid("Bitte einen Firmennamen eingeben.");
    }
    let clash: Option<i64> = conn
        .query_row(
            "SELECT id FROM workspaces WHERE name = ?1 COLLATE NOCASE AND id IS NOT ?2",
            params![name, except],
            |r| r.get(0),
        )
        .optional()?;
    if clash.is_some() {
        return invalid(format!("Eine Firma „{name}“ existiert bereits."));
    }
    Ok(name)
}

#[tauri::command(async)]
pub fn create_workspace(state: State<'_, AppState>, name: String) -> Result<i64> {
    need_admin(&state)?;
    let conn = lock(&state)?;
    let name = clean_workspace_name(&conn, &name, None)?;
    conn.execute("INSERT INTO workspaces (name) VALUES (?1)", [name])?;
    Ok(conn.last_insert_rowid())
}

#[tauri::command(async)]
pub fn rename_workspace(state: State<'_, AppState>, id: i64, name: String) -> Result<()> {
    need_admin(&state)?;
    let conn = lock(&state)?;
    check_workspace(&conn, id)?;
    let name = clean_workspace_name(&conn, &name, Some(id))?;
    conn.execute("UPDATE workspaces SET name = ?1 WHERE id = ?2", params![name, id])?;
    Ok(())
}

#[tauri::command(async)]
pub fn delete_workspace(state: State<'_, AppState>, id: i64) -> Result<()> {
    need_admin(&state)?;
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let total: i64 = tx.query_row("SELECT COUNT(*) FROM workspaces", [], |r| r.get(0))?;
    if total <= 1 {
        return invalid("Mindestens eine Firma muss bestehen bleiben.");
    }
    let used: i64 = tx.query_row(
        "SELECT (SELECT COUNT(*) FROM materials WHERE workspace_id = ?1) + (SELECT COUNT(*) FROM workers WHERE workspace_id = ?1)",
        [id],
        |r| r.get(0),
    )?;
    if used > 0 {
        return invalid("Nur leere Firmen können gelöscht werden. Bitte zuerst Material und Mitarbeiter entfernen.");
    }
    tx.execute("DELETE FROM movements WHERE workspace_id = ?1", [id])?;
    tx.execute("DELETE FROM workspaces WHERE id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}

// ───────────────────────── dashboard & stats ─────────────────────────

#[tauri::command(async)]
pub fn get_dashboard(state: State<'_, AppState>, workspace_id: i64) -> Result<Dashboard> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    let count = |sql: &str| -> rusqlite::Result<i64> { conn.query_row(sql, [workspace_id], |r| r.get(0)) };

    let low_stock = {
        let sql = format!(
            "{MATERIAL_SELECT} WHERE m.workspace_id = ?1 AND m.min_stock > 0 AND m.quantity <= m.min_stock
             ORDER BY (m.quantity / m.min_stock), m.name LIMIT 8"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([workspace_id], material_from_row)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let top_holders = {
        let mut stmt = conn.prepare(
            "SELECT w.id, w.name, w.role, COUNT(a.id)
               FROM workers w JOIN assignments a ON a.worker_id = w.id
              WHERE a.closed_at IS NULL AND w.workspace_id = ?1
              GROUP BY w.id ORDER BY COUNT(a.id) DESC, w.name LIMIT 6",
        )?;
        let rows = stmt.query_map([workspace_id], |r| {
            Ok(TopHolder { worker_id: r.get(0)?, name: r.get(1)?, role: r.get(2)?, open_count: r.get(3)? })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    Ok(Dashboard {
        material_count: count("SELECT COUNT(*) FROM materials WHERE workspace_id = ?1")?,
        worker_count: count("SELECT COUNT(*) FROM workers WHERE workspace_id = ?1 AND left_at IS NULL AND kind = 'person'")?,
        working_count: count("SELECT COUNT(*) FROM workers WHERE workspace_id = ?1 AND status = 'working' AND left_at IS NULL")?,
        open_assignments: count(
            "SELECT COUNT(*) FROM assignments a JOIN workers w ON w.id = a.worker_id
              WHERE a.closed_at IS NULL AND w.workspace_id = ?1",
        )?,
        low_stock_count: count(
            "SELECT COUNT(*) FROM materials WHERE workspace_id = ?1 AND min_stock > 0 AND quantity <= min_stock",
        )?,
        low_stock,
        top_holders,
        recent: movements(&conn, workspace_id, 12)?,
        days: day_series(&conn, workspace_id, 30)?,
    })
}

#[tauri::command(async)]
pub fn get_stats(state: State<'_, AppState>, workspace_id: i64) -> Result<Stats> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;

    let top_materials = {
        let mut stmt = conn.prepare(
            "SELECT material_name, unit, COUNT(*), SUM(quantity) FROM movements
              WHERE workspace_id = ?1 AND kind = 'assign' AND at >= datetime('now','localtime','-30 days')
              GROUP BY material_name, unit ORDER BY COUNT(*) DESC, SUM(quantity) DESC LIMIT 8",
        )?;
        let rows = stmt.query_map([workspace_id], |r| {
            Ok(NamedCount { name: r.get(0)?, unit: r.get(1)?, count: r.get(2)?, quantity: r.get(3)? })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let workers = {
        let mut stmt = conn.prepare(
            "SELECT w.name, COALESCE(SUM(a.closed_at IS NULL AND a.id IS NOT NULL), 0), COUNT(a.id)
               FROM workers w LEFT JOIN assignments a ON a.worker_id = w.id
              WHERE w.workspace_id = ?1
              GROUP BY w.id ORDER BY 2 DESC, 3 DESC, w.name LIMIT 8",
        )?;
        let rows = stmt.query_map([workspace_id], |r| Ok(WorkerLoad { name: r.get(0)?, open: r.get(1)?, total: r.get(2)? }))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let categories = {
        let mut stmt = conn.prepare(
            "SELECT CASE WHEN category = '' THEN 'Ohne Kategorie' ELSE category END,
                    COUNT(*), COALESCE(SUM(min_stock > 0 AND quantity <= min_stock), 0)
               FROM materials WHERE workspace_id = ?1
              GROUP BY 1 ORDER BY 2 DESC, 1",
        )?;
        let rows = stmt.query_map([workspace_id], |r| Ok(CategoryCount { name: r.get(0)?, count: r.get(1)?, low: r.get(2)? }))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let heat = {
        let mut stmt = conn.prepare(
            "SELECT CAST(strftime('%w', at) AS INTEGER), CAST(strftime('%H', at) AS INTEGER), COUNT(*)
               FROM movements WHERE workspace_id = ?1 AND at >= datetime('now','localtime','-90 days')
              GROUP BY 1, 2",
        )?;
        let rows = stmt.query_map([workspace_id], |r| Ok(HeatCell { weekday: r.get(0)?, hour: r.get(1)?, count: r.get(2)? }))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let (health_ok, health_low, health_out): (i64, i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(quantity > 0 AND NOT (min_stock > 0 AND quantity <= min_stock)), 0),
                COALESCE(SUM(quantity > 0 AND min_stock > 0 AND quantity <= min_stock), 0),
                COALESCE(SUM(quantity <= 0), 0)
           FROM materials WHERE workspace_id = ?1",
        [workspace_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;

    Ok(Stats {
        days: day_series(&conn, workspace_id, 30)?,
        top_materials,
        workers,
        categories,
        heat,
        health_ok,
        health_low,
        health_out,
        materials: materials_of(&conn, workspace_id)?,
    })
}

// ───────────────────────── materials ─────────────────────────

#[tauri::command(async)]
pub fn list_materials(state: State<'_, AppState>, workspace_id: i64) -> Result<Vec<Material>> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    materials_of(&conn, workspace_id)
}

#[tauri::command(async)]
pub fn save_material(state: State<'_, AppState>, input: MaterialInput) -> Result<i64> {
    let name = input.name.trim().to_string();
    let unit = input.unit.trim().to_string();
    let notes = input.notes.unwrap_or_default().trim().to_string();
    let category = input.category.unwrap_or_default().trim().to_string();
    let serial = input.serial.unwrap_or_default().trim().to_string();
    let min_stock = input.min_stock.unwrap_or(0.0);
    let ws = input.workspace_id;

    if name.is_empty() {
        return invalid("Bitte einen Materialnamen eingeben.");
    }
    if unit.is_empty() {
        return invalid("Bitte eine Einheit eingeben (z. B. Stk, kg, m).");
    }
    if !min_stock.is_finite() || min_stock < 0.0 {
        return invalid("Der Mindestbestand darf nicht negativ sein.");
    }

    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    check_workspace(&tx, ws)?;
    need_write(&state, ws)?;

    if material_clash(&tx, ws, "name", &name, input.id)? {
        return invalid(format!("„{name}“ gibt es in dieser Firma bereits."));
    }
    if !serial.is_empty() && material_clash(&tx, ws, "serial", &serial, input.id)? {
        return invalid(format!("Die Seriennummer „{serial}“ ist in dieser Firma schon vergeben."));
    }

    let id = match input.id {
        Some(id) => {
            let n = tx.execute(
                "UPDATE materials SET name = ?1, unit = ?2, min_stock = ?3, notes = ?4, category = ?5, serial = ?8
                  WHERE id = ?6 AND workspace_id = ?7",
                params![name, unit, min_stock, notes, category, id, ws, serial],
            )?;
            if n == 0 {
                return Err(gone_material());
            }
            id
        }
        None => {
            let qty = input.quantity.unwrap_or(0.0);
            if !qty.is_finite() || qty < 0.0 {
                return invalid("Der Anfangsbestand darf nicht negativ sein.");
            }
            tx.execute(
                "INSERT INTO materials (workspace_id, name, unit, quantity, min_stock, notes, category, serial)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![ws, name, unit, qty, min_stock, notes, category, serial],
            )?;
            let id = tx.last_insert_rowid();
            log(&tx, Log {
                workspace_id: ws, material_id: Some(id), material_name: &name, unit: &unit,
                worker_name: None, kind: "create", quantity: qty, note: "",
            })?;
            id
        }
    };

    tx.commit()?;
    Ok(id)
}

#[tauri::command(async)]
pub fn delete_material(state: State<'_, AppState>, id: i64) -> Result<()> {
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let (ws, name, unit, _) = material_basics(&tx, id)?;
    need_write(&state, ws)?;
    let out: f64 = tx.query_row(
        "SELECT COALESCE(SUM(quantity - returned - consumed), 0) FROM assignments WHERE material_id = ?1",
        [id],
        |r| r.get(0),
    )?;
    if out > EPS {
        return invalid(format!(
            "{} {unit} „{name}“ sind noch bei Mitarbeitern. Bitte zuerst zurücknehmen oder als verbraucht markieren.",
            fmt_qty(out)
        ));
    }
    log(&tx, Log {
        workspace_id: ws, material_id: None, material_name: &name, unit: &unit,
        worker_name: None, kind: "delete", quantity: 0.0, note: "",
    })?;
    tx.execute("DELETE FROM materials WHERE id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}

#[tauri::command(async)]
pub fn restock_material(state: State<'_, AppState>, id: i64, amount: f64, note: Option<String>) -> Result<()> {
    check_amount(amount, "Die Menge")?;
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let (ws, name, unit, _) = material_basics(&tx, id)?;
    need_write(&state, ws)?;
    no_manual_stock(&tx, id, &name)?;
    tx.execute("UPDATE materials SET quantity = quantity + ?1 WHERE id = ?2", params![amount, id])?;
    log(&tx, Log {
        workspace_id: ws, material_id: Some(id), material_name: &name, unit: &unit,
        worker_name: None, kind: "restock", quantity: amount, note: note.as_deref().unwrap_or(""),
    })?;
    tx.commit()?;
    Ok(())
}

/// Set the stock to an exact counted value (e.g. after a stock-take).
#[tauri::command(async)]
pub fn correct_stock(state: State<'_, AppState>, id: i64, quantity: f64, note: Option<String>) -> Result<()> {
    if !quantity.is_finite() || quantity < 0.0 {
        return invalid("Der Bestand darf nicht negativ sein.");
    }
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let (ws, name, unit, old) = material_basics(&tx, id)?;
    need_write(&state, ws)?;
    no_manual_stock(&tx, id, &name)?;
    let delta = quantity - old;
    if delta.abs() < EPS {
        return Ok(());
    }
    tx.execute("UPDATE materials SET quantity = ?1 WHERE id = ?2", params![quantity, id])?;
    log(&tx, Log {
        workspace_id: ws, material_id: Some(id), material_name: &name, unit: &unit,
        worker_name: None, kind: "adjust", quantity: delta, note: note.as_deref().unwrap_or(""),
    })?;
    tx.commit()?;
    Ok(())
}

// ───────────────────────── workers ─────────────────────────

#[tauri::command(async)]
pub fn list_workers(state: State<'_, AppState>, workspace_id: i64) -> Result<Vec<Worker>> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    let mut stmt = conn.prepare(
        "SELECT id, name, role, phone, notes, created_at, email, supervisor_id, status, status_note, status_since, left_at, leave_reason, company, card_id FROM workers
          WHERE workspace_id = ?1 AND kind = 'person' ORDER BY name COLLATE NOCASE",
    )?;
    let mut workers = stmt
        .query_map([workspace_id], |r| {
            Ok(Worker {
                id: r.get(0)?,
                name: r.get(1)?,
                role: r.get(2)?,
                phone: r.get(3)?,
                notes: r.get(4)?,
                created_at: r.get(5)?,
                email: r.get(6)?,
                supervisor_id: r.get(7)?,
                status: r.get(8)?,
                status_note: r.get(9)?,
                status_since: r.get(10)?,
                left_at: r.get(11)?,
                leave_reason: r.get(12)?,
                company: r.get(13)?,
                card_id: r.get(14)?,
                holdings: Vec::new(),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut stmt = conn.prepare(
        "SELECT a.worker_id, m.id, m.name, m.unit, SUM(a.quantity - a.returned - a.consumed)
           FROM assignments a JOIN materials m ON m.id = a.material_id
          WHERE a.closed_at IS NULL AND m.workspace_id = ?1
          GROUP BY a.worker_id, m.id ORDER BY m.name COLLATE NOCASE",
    )?;
    let holdings = stmt.query_map([workspace_id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            Holding { material_id: r.get(1)?, material_name: r.get(2)?, unit: r.get(3)?, outstanding: r.get(4)? },
        ))
    })?;
    for h in holdings {
        let (worker_id, holding) = h?;
        if let Some(w) = workers.iter_mut().find(|w| w.id == worker_id) {
            w.holdings.push(holding);
        }
    }
    Ok(workers)
}

#[tauri::command(async)]
pub fn save_worker(state: State<'_, AppState>, input: WorkerInput) -> Result<i64> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return invalid("Bitte den Namen des Mitarbeiters eingeben.");
    }
    let role = input.role.unwrap_or_default().trim().to_string();
    let phone = input.phone.unwrap_or_default().trim().to_string();
    let notes = input.notes.unwrap_or_default().trim().to_string();
    let email = input.email.unwrap_or_default().trim().to_string();
    if !email.is_empty() && (!email.contains('@') || email.contains(' ') || email.starts_with('@') || email.ends_with('@')) {
        return invalid("Bitte eine gültige E-Mail-Adresse eingeben (z. B. name@firma.de).");
    }
    let supervisor = input.supervisor_id;
    let company = input.company.unwrap_or_default().trim().to_string();
    let card = input.card_id.unwrap_or_default().trim().to_string();

    let conn = lock(&state)?;
    check_workspace(&conn, input.workspace_id)?;
    need_write(&state, input.workspace_id)?;
    if !card.is_empty() {
        let key = crate::devices::code_key(&card);
        let mut stmt = conn.prepare("SELECT name, card_id FROM workers WHERE workspace_id = ?1 AND id IS NOT ?2 AND card_id <> ''")?;
        let taken = stmt
            .query_map(params![input.workspace_id, input.id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
            .filter_map(|r| r.ok())
            .find(|(_, c)| crate::devices::code_key(c) == key);
        if let Some((who, _)) = taken {
            return invalid(format!("Die Karten-ID „{card}“ hat schon {who}."));
        }
    }

    if let Some(sup) = supervisor {
        let sup_ws: Option<i64> =
            conn.query_row("SELECT workspace_id FROM workers WHERE id = ?1", [sup], |r| r.get(0)).optional()?;
        if sup_ws != Some(input.workspace_id) {
            return invalid("Die gewählte Führungskraft gibt es in dieser Firma nicht.");
        }
        // Keine Kreise im Worktree: die Kette nach oben darf nicht beim Mitarbeiter selbst landen.
        if let Some(id) = input.id {
            let mut cur = Some(sup);
            for _ in 0..1000 {
                match cur {
                    Some(c) if c == id => return invalid("Ein Mitarbeiter kann nicht sich selbst oder seinem eigenen Team unterstellt werden."),
                    Some(c) => cur = conn.query_row("SELECT supervisor_id FROM workers WHERE id = ?1", [c], |r| r.get(0)).optional()?.flatten(),
                    None => break,
                }
            }
        }
    }

    match input.id {
        Some(id) => {
            let n = conn.execute(
                "UPDATE workers SET name = ?1, role = ?2, phone = ?3, notes = ?4, email = ?5, supervisor_id = ?6, company = ?9, card_id = ?10
                  WHERE id = ?7 AND workspace_id = ?8",
                params![name, role, phone, notes, email, supervisor, id, input.workspace_id, company, card],
            )?;
            if n == 0 {
                return invalid("Diesen Mitarbeiter gibt es nicht mehr.");
            }
            Ok(id)
        }
        None => {
            conn.execute(
                "INSERT INTO workers (workspace_id, name, role, phone, notes, email, supervisor_id, company, card_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![input.workspace_id, name, role, phone, notes, email, supervisor, company, card],
            )?;
            Ok(conn.last_insert_rowid())
        }
    }
}

#[tauri::command(async)]
pub fn delete_worker(state: State<'_, AppState>, id: i64) -> Result<()> {
    let conn = lock(&state)?;
    need_write(&state, worker_ws(&conn, id)?)?;
    let open: i64 = conn.query_row(
        "SELECT COUNT(*) FROM assignments WHERE worker_id = ?1 AND closed_at IS NULL",
        [id],
        |r| r.get(0),
    )?;
    if open > 0 {
        return invalid("Dieser Mitarbeiter hat noch Material. Bitte zuerst zurücknehmen oder als verbraucht markieren.");
    }
    conn.execute("DELETE FROM workers WHERE id = ?1", [id])?;
    Ok(())
}

// ───────────────────────── assignments ─────────────────────────

const ASSIGNMENT_SELECT: &str = "
    SELECT a.id, a.material_id, m.name, m.unit, a.worker_id, w.name,
           a.quantity, a.returned, a.consumed, a.note, a.assigned_at, a.closed_at, m.workspace_id, a.received_at,
           a.device_id, (SELECT d.code FROM devices d WHERE d.id = a.device_id)
      FROM assignments a
      JOIN materials m ON m.id = a.material_id
      JOIN workers   w ON w.id = a.worker_id";

fn assignment_from_row(r: &Row) -> rusqlite::Result<Assignment> {
    let quantity: f64 = r.get(6)?;
    let returned: f64 = r.get(7)?;
    let consumed: f64 = r.get(8)?;
    Ok(Assignment {
        id: r.get(0)?,
        material_id: r.get(1)?,
        material_name: r.get(2)?,
        unit: r.get(3)?,
        worker_id: r.get(4)?,
        worker_name: r.get(5)?,
        quantity,
        returned,
        consumed,
        outstanding: (quantity - returned - consumed).max(0.0),
        note: r.get(9)?,
        assigned_at: r.get(10)?,
        closed_at: r.get(11)?,
        workspace_id: r.get(12)?,
        received_at: r.get(13)?,
        device_id: r.get(14)?,
        device_code: r.get(15)?,
    })
}

#[tauri::command(async)]
pub fn list_assignments(
    state: State<'_, AppState>,
    workspace_id: i64,
    worker_id: Option<i64>,
    open_only: Option<bool>,
) -> Result<Vec<Assignment>> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    let sql = format!(
        "{ASSIGNMENT_SELECT}
          WHERE m.workspace_id = ?1
            AND (?2 IS NULL OR a.worker_id = ?2)
            AND (?3 = 0 OR a.closed_at IS NULL)
          ORDER BY (a.closed_at IS NOT NULL), a.id DESC
          LIMIT 1000"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(
        params![workspace_id, worker_id, open_only.unwrap_or(false)],
        assignment_from_row,
    )?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[tauri::command(async)]
pub fn assign_material(
    state: State<'_, AppState>,
    material_id: i64,
    worker_id: i64,
    quantity: f64,
    note: Option<String>,
) -> Result<i64> {
    check_amount(quantity, "Die Menge")?;
    let note = note.unwrap_or_default().trim().to_string();

    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;

    let (ws, name, unit, stock) = material_basics(&tx, material_id)
        .map_err(|_| AppError::Invalid("Bitte ein Material auswählen.".into()))?;
    let (worker, worker_ws, left): (String, i64, Option<String>) = tx
        .query_row("SELECT name, workspace_id, left_at FROM workers WHERE id = ?1", [worker_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?
        .ok_or_else(|| AppError::Invalid("Bitte einen Mitarbeiter auswählen.".into()))?;
    need_write(&state, ws)?;
    if left.is_some() {
        return invalid(format!("{worker} ist ausgeschieden und kann kein Material mehr bekommen."));
    }
    if ws != worker_ws {
        return invalid("Dieser Mitarbeiter gehört zu einer anderen Firma.");
    }
    no_manual_stock(&tx, material_id, &name)?;
    if quantity > stock + EPS {
        return invalid(format!("Nur noch {} {unit} „{name}“ auf Lager.", fmt_qty(stock)));
    }

    tx.execute(
        "UPDATE materials SET quantity = MAX(0, quantity - ?1) WHERE id = ?2",
        params![quantity, material_id],
    )?;
    tx.execute(
        "INSERT INTO assignments (material_id, worker_id, quantity, note) VALUES (?1, ?2, ?3, ?4)",
        params![material_id, worker_id, quantity, note],
    )?;
    let id = tx.last_insert_rowid();
    log(&tx, Log {
        workspace_id: ws, material_id: Some(material_id), material_name: &name, unit: &unit,
        worker_name: Some(&worker), kind: "assign", quantity, note: &note,
    })?;
    tx.commit()?;
    Ok(id)
}

fn load_open(conn: &Connection, id: i64) -> Result<Assignment> {
    let a = conn
        .query_row(&format!("{ASSIGNMENT_SELECT} WHERE a.id = ?1"), [id], assignment_from_row)
        .optional()?
        .ok_or_else(|| AppError::Invalid("Diese Ausgabe gibt es nicht mehr.".into()))?;
    if a.closed_at.is_some() || a.outstanding <= EPS {
        return invalid("Diese Ausgabe ist bereits abgeschlossen.");
    }
    Ok(a)
}

/// Worker brings (some of) the material back; it goes back into stock.
#[tauri::command(async)]
pub fn return_assignment(state: State<'_, AppState>, id: i64, amount: f64, note: Option<String>) -> Result<()> {
    check_amount(amount, "Die Menge")?;
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let a = load_open(&tx, id)?;
    need_write(&state, a.workspace_id)?;
    if amount > a.outstanding + EPS {
        return invalid(format!(
            "{} hat von dieser Ausgabe nur noch {} {}.",
            a.worker_name,
            fmt_qty(a.outstanding),
            a.unit
        ));
    }
    let amount = amount.min(a.outstanding);
    let closes = a.outstanding - amount <= EPS;

    tx.execute(
        "UPDATE assignments
            SET returned = returned + ?1,
                closed_at = CASE WHEN ?2 THEN datetime('now','localtime') ELSE NULL END
          WHERE id = ?3",
        params![amount, closes, id],
    )?;
    tx.execute("UPDATE materials SET quantity = quantity + ?1 WHERE id = ?2", params![amount, a.material_id])?;
    if closes {
        release_device(&tx, &a, "available")?;
    }
    log(&tx, Log {
        workspace_id: a.workspace_id, material_id: Some(a.material_id), material_name: &a.material_name,
        unit: &a.unit, worker_name: Some(&a.worker_name), kind: "return", quantity: amount,
        note: note.as_deref().unwrap_or(""),
    })?;
    tx.commit()?;
    Ok(())
}

/// Worker used up whatever is left of the assignment; nothing goes back to stock.
#[tauri::command(async)]
pub fn consume_assignment(state: State<'_, AppState>, id: i64, note: Option<String>) -> Result<()> {
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let a = load_open(&tx, id)?;
    need_write(&state, a.workspace_id)?;
    tx.execute(
        "UPDATE assignments SET consumed = consumed + ?1, closed_at = datetime('now','localtime') WHERE id = ?2",
        params![a.outstanding, id],
    )?;
    // Ein „verbrauchtes“ Einzelgerät ist weg (verloren/kaputt) → ausgesondert.
    release_device(&tx, &a, "retired")?;
    log(&tx, Log {
        workspace_id: a.workspace_id, material_id: Some(a.material_id), material_name: &a.material_name,
        unit: &a.unit, worker_name: Some(&a.worker_name), kind: "used", quantity: a.outstanding,
        note: note.as_deref().unwrap_or(""),
    })?;
    tx.commit()?;
    Ok(())
}

// ───────────────────────── Empfang & Status ─────────────────────────

/// Mitarbeiter hat das ausgegebene Material erhalten ("angekommen").
#[tauri::command(async)]
pub fn confirm_received(state: State<'_, AppState>, id: i64) -> Result<()> {
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    let a = load_open(&tx, id)?;
    need_write(&state, a.workspace_id)?;
    if a.received_at.is_some() {
        return Ok(());
    }
    tx.execute("UPDATE assignments SET received_at = datetime('now','localtime') WHERE id = ?1", [id])?;
    log(&tx, Log {
        workspace_id: a.workspace_id, material_id: Some(a.material_id), material_name: &a.material_name,
        unit: &a.unit, worker_name: Some(&a.worker_name), kind: "received", quantity: a.outstanding, note: "",
    })?;
    tx.commit()?;
    Ok(())
}

/// Status setzen: 'available' (verfügbar), 'working' (im Einsatz), 'absent' (abwesend).
#[tauri::command(async)]
pub fn set_worker_status(state: State<'_, AppState>, id: i64, status: String, note: Option<String>) -> Result<()> {
    if !matches!(status.as_str(), "available" | "working" | "absent") {
        return invalid("Unbekannter Status.");
    }
    let note = note.unwrap_or_default().trim().to_string();
    let conn = lock(&state)?;
    need_write(&state, worker_ws(&conn, id)?)?;
    let n = conn.execute(
        "UPDATE workers SET status = ?1, status_note = ?2, status_since = datetime('now','localtime') WHERE id = ?3",
        params![status, note, id],
    )?;
    if n == 0 {
        return invalid("Diesen Mitarbeiter gibt es nicht mehr.");
    }
    Ok(())
}

// ───────────────────────── Kündigung ─────────────────────────

/// Mitarbeiter kündigen / ausscheiden lassen. Verlauf bleibt erhalten.
#[tauri::command(async)]
pub fn dismiss_worker(state: State<'_, AppState>, id: i64, date: Option<String>, reason: Option<String>) -> Result<()> {
    let conn = lock(&state)?;
    need_write(&state, worker_ws(&conn, id)?)?;
    let open: i64 = conn.query_row(
        "SELECT COUNT(*) FROM assignments WHERE worker_id = ?1 AND closed_at IS NULL",
        [id],
        |r| r.get(0),
    )?;
    if open > 0 {
        return invalid(format!(
            "Noch {open} offene {} bei diesem Mitarbeiter. Bitte zuerst zurücknehmen oder als verbraucht markieren.",
            if open == 1 { "Ausgabe" } else { "Ausgaben" }
        ));
    }
    let date = date.map(|d| d.trim().to_string()).filter(|d| !d.is_empty());
    if let Some(d) = &date {
        let ok = d.len() == 10
            && d.chars().enumerate().all(|(i, c)| if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() })
            && conn.query_row("SELECT date(?1) IS ?1", [d], |r| r.get::<_, bool>(0))?;
        if !ok {
            return invalid("Bitte ein gültiges Austrittsdatum wählen.");
        }
    }
    let reason = reason.unwrap_or_default().trim().to_string();
    conn.execute(
        "UPDATE workers SET left_at = COALESCE(?1, date('now','localtime')), leave_reason = ?2, status = 'available', status_note = '', status_since = NULL WHERE id = ?3",
        params![date, reason, id],
    )?;
    // Unterstellte rücken eine Ebene nach oben
    conn.execute("UPDATE workers SET supervisor_id = (SELECT supervisor_id FROM workers WHERE id = ?1) WHERE supervisor_id = ?1", [id])?;
    Ok(())
}

/// Ausgeschiedenen Mitarbeiter wieder einstellen.
#[tauri::command(async)]
pub fn rehire_worker(state: State<'_, AppState>, id: i64) -> Result<()> {
    let conn = lock(&state)?;
    need_write(&state, worker_ws(&conn, id)?)?;
    conn.execute("UPDATE workers SET left_at = NULL, leave_reason = '' WHERE id = ?1", [id])?;
    Ok(())
}

// ───────────────────────── Einstellungen ─────────────────────────

#[tauri::command(async)]
pub fn get_setting(state: State<'_, AppState>, key: String) -> Result<Option<String>> {
    session(&state)?;
    let conn = lock(&state)?;
    Ok(conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional()?)
}

#[tauri::command(async)]
pub fn set_setting(state: State<'_, AppState>, key: String, value: String) -> Result<()> {
    session(&state)?;
    let conn = lock(&state)?;
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

// ───────────────────────── eigene Katalog-Vorlagen ─────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogItem {
    id: i64,
    name: String,
    unit: String,
    category: String,
    min_stock: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogInput {
    name: String,
    unit: String,
    category: Option<String>,
    min_stock: Option<f64>,
}

#[tauri::command(async)]
pub fn list_catalog(state: State<'_, AppState>) -> Result<Vec<CatalogItem>> {
    session(&state)?;
    let conn = lock(&state)?;
    let mut stmt = conn.prepare(
        "SELECT id, name, unit, category, min_stock FROM catalog_items ORDER BY category COLLATE NOCASE, name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(CatalogItem { id: r.get(0)?, name: r.get(1)?, unit: r.get(2)?, category: r.get(3)?, min_stock: r.get(4)? })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Legt eine Vorlage an oder aktualisiert sie (gleicher Name).
#[tauri::command(async)]
pub fn save_catalog_item(state: State<'_, AppState>, input: CatalogInput) -> Result<i64> {
    need_writer(&state)?;
    let name = input.name.trim().to_string();
    let unit = input.unit.trim().to_string();
    let category = input.category.unwrap_or_default().trim().to_string();
    let min_stock = input.min_stock.unwrap_or(0.0);
    if name.is_empty() {
        return invalid("Bitte einen Namen für die Vorlage eingeben.");
    }
    if unit.is_empty() {
        return invalid("Bitte eine Einheit eingeben (z. B. Stk).");
    }
    if !min_stock.is_finite() || min_stock < 0.0 {
        return invalid("Der Mindestbestand darf nicht negativ sein.");
    }
    let conn = lock(&state)?;
    // Gleicher Name (ohne Groß/klein, auch Umlaute) → bestehende Vorlage aktualisieren
    let want = name.to_lowercase();
    let existing: Option<i64> = {
        let mut stmt = conn.prepare("SELECT id, name FROM catalog_items")?;
        let found = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .filter_map(|x| x.ok())
            .find(|(_, n)| n.to_lowercase() == want)
            .map(|(id, _)| id);
        found
    };
    if let Some(id) = existing {
        conn.execute(
            "UPDATE catalog_items SET unit = ?1, category = ?2, min_stock = ?3 WHERE id = ?4",
            params![unit, category, min_stock, id],
        )?;
        return Ok(id);
    }
    conn.execute(
        "INSERT INTO catalog_items (name, unit, category, min_stock) VALUES (?1, ?2, ?3, ?4)",
        params![name, unit, category, min_stock],
    )?;
    Ok(conn.last_insert_rowid())
}

#[tauri::command(async)]
pub fn delete_catalog_item(state: State<'_, AppState>, id: i64) -> Result<()> {
    need_writer(&state)?;
    let conn = lock(&state)?;
    conn.execute("DELETE FROM catalog_items WHERE id = ?1", [id])?;
    Ok(())
}

// ───────────────────────── activity & backup ─────────────────────────

#[tauri::command(async)]
pub fn list_movements(state: State<'_, AppState>, workspace_id: i64, limit: Option<i64>) -> Result<Vec<Movement>> {
    need_ws(&state, workspace_id)?;
    let conn = lock(&state)?;
    movements(&conn, workspace_id, limit.unwrap_or(300).clamp(1, 5000))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    path: String,
    bytes: u64,
}

/// Writes a full copy of the database (all workspaces) to Documents.
#[tauri::command(async)]
pub fn backup_database(app: AppHandle, state: State<'_, AppState>) -> Result<Backup> {
    session(&state)?;
    let dir = app.path().document_dir()?.join("Stockroom Sicherungen");
    std::fs::create_dir_all(&dir)
        .map_err(|e| AppError::Invalid(format!("Sicherungsordner konnte nicht erstellt werden: {e}")))?;

    let conn = lock(&state)?;
    let stamp: String =
        conn.query_row("SELECT strftime('%Y-%m-%d_%H-%M-%S','now','localtime')", [], |r| r.get(0))?;
    let file = dir.join(format!("stockroom-{stamp}.db"));
    let path = file.to_string_lossy().to_string();
    conn.execute("VACUUM INTO ?1", [&path])?;
    let bytes = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
    Ok(Backup { path, bytes })
}

// ───────────────────────── Import (Excel / CSV) ─────────────────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRow {
    name: String,
    unit: Option<String>,
    quantity: Option<f64>,
    min_stock: Option<f64>,
    category: Option<String>,
    notes: Option<String>,
    serial: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    material_ids: Vec<i64>,
    created: i64,
    updated: i64,
    skipped: i64,
    /// (Zeile in der Liste, beginnend bei 1, Grund)
    errors: Vec<(usize, String)>,
}

/// Viele Materialien auf einmal anlegen. mode: "skip" (vorhandene Namen überspringen)
/// oder "add" (Bestand vorhandener Materialien erhöhen, leere Felder ergänzen).
#[tauri::command(async)]
pub fn import_materials(state: State<'_, AppState>, workspace_id: i64, rows: Vec<ImportRow>, mode: Option<String>) -> Result<ImportResult> {
    let add = mode.as_deref() == Some("add");
    if rows.is_empty() {
        return invalid("Keine Zeilen zum Importieren.");
    }
    if rows.len() > 20_000 {
        return invalid("Höchstens 20.000 Zeilen pro Import.");
    }
    let mut conn = lock(&state)?;
    let tx = conn.transaction()?;
    check_workspace(&tx, workspace_id)?;
    need_write(&state, workspace_id)?;
    let mut res = ImportResult { material_ids: Vec::new(), created: 0, updated: 0, skipped: 0, errors: Vec::new() };
    let t = |s: &Option<String>| s.as_deref().unwrap_or("").trim().to_string();

    for (i, r) in rows.iter().enumerate() {
        let line = i + 1;
        let name = r.name.trim().to_string();
        let unit = Some(t(&r.unit)).filter(|u| !u.is_empty()).unwrap_or_else(|| "Stk".into());
        let (cat, notes, serial) = (t(&r.category), t(&r.notes), t(&r.serial));
        let qty = r.quantity.unwrap_or(0.0);
        let min = r.min_stock.unwrap_or(0.0);
        if name.is_empty() {
            res.errors.push((line, "Name fehlt".into()));
            continue;
        }
        if !qty.is_finite() || qty < 0.0 || !min.is_finite() || min < 0.0 {
            res.errors.push((line, "Menge oder Mindestbestand ungültig".into()));
            continue;
        }
        let existing: Option<(i64, String)> = {
            let want = name.to_lowercase();
            let mut stmt = tx.prepare("SELECT id, name FROM materials WHERE workspace_id = ?1")?;
            let found = stmt
                .query_map([workspace_id], |q| Ok((q.get::<_, i64>(0)?, q.get::<_, String>(1)?)))?
                .filter_map(|x| x.ok())
                .find(|(_, n)| n.to_lowercase() == want);
            found
        };
        if !serial.is_empty() && material_clash(&tx, workspace_id, "serial", &serial, existing.as_ref().map(|e| e.0))? {
            res.errors.push((line, format!("Seriennummer „{serial}“ schon vergeben")));
            continue;
        }
        match existing {
            Some((id, _)) if !add => {
                res.skipped += 1;
                res.material_ids.push(id);
            }
            Some((id, _)) if qty > 0.0 && crate::devices::is_tracked(&tx, id)? => {
                res.errors.push((line, "wird über Einzelgeräte geführt – Bestand nicht addierbar".into()));
            }
            Some((id, old_name)) => {
                tx.execute(
                    "UPDATE materials SET quantity = quantity + ?1,
                            min_stock = CASE WHEN ?2 > 0 THEN ?2 ELSE min_stock END,
                            category = CASE WHEN ?3 <> '' THEN ?3 ELSE category END,
                            notes = CASE WHEN ?4 <> '' THEN ?4 ELSE notes END,
                            serial = CASE WHEN ?5 <> '' THEN ?5 ELSE serial END
                      WHERE id = ?6",
                    params![qty, min, cat, notes, serial, id],
                )?;
                if qty > EPS {
                    let u: String = tx.query_row("SELECT unit FROM materials WHERE id = ?1", [id], |q| q.get(0))?;
                    log(&tx, Log {
                        workspace_id, material_id: Some(id), material_name: &old_name, unit: &u,
                        worker_name: None, kind: "restock", quantity: qty, note: "Import",
                    })?;
                }
                res.updated += 1;
                res.material_ids.push(id);
            }
            None => {
                tx.execute(
                    "INSERT INTO materials (workspace_id, name, unit, quantity, min_stock, notes, category, serial)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![workspace_id, name, unit, qty, min, notes, cat, serial],
                )?;
                let id = tx.last_insert_rowid();
                log(&tx, Log {
                    workspace_id, material_id: Some(id), material_name: &name, unit: &unit,
                    worker_name: None, kind: "create", quantity: qty, note: "Import",
                })?;
                res.created += 1;
                res.material_ids.push(id);
            }
        }
    }
    tx.commit()?;
    Ok(res)
}
