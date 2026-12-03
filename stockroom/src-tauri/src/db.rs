use rusqlite::Connection;
use std::path::Path;

/// Open (or create) the database and bring the schema up to date.
pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;",
    )?;
    migrate(&conn)?;
    Ok(conn)
}

fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;

    if version < 1 {
        conn.execute_batch(
            "BEGIN;
             CREATE TABLE materials (
                 id          INTEGER PRIMARY KEY,
                 name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
                 unit        TEXT NOT NULL DEFAULT 'pcs',
                 quantity    REAL NOT NULL DEFAULT 0,
                 min_stock   REAL NOT NULL DEFAULT 0,
                 notes       TEXT NOT NULL DEFAULT '',
                 created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
             );
             CREATE TABLE workers (
                 id          INTEGER PRIMARY KEY,
                 name        TEXT NOT NULL,
                 role        TEXT NOT NULL DEFAULT '',
                 phone       TEXT NOT NULL DEFAULT '',
                 notes       TEXT NOT NULL DEFAULT '',
                 created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
             );
             -- Material handed to a worker. outstanding = quantity - returned - consumed
             CREATE TABLE assignments (
                 id          INTEGER PRIMARY KEY,
                 material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
                 worker_id   INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
                 quantity    REAL NOT NULL,
                 returned    REAL NOT NULL DEFAULT 0,
                 consumed    REAL NOT NULL DEFAULT 0,
                 note        TEXT NOT NULL DEFAULT '',
                 assigned_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
                 closed_at   TEXT
             );
             CREATE INDEX idx_assign_worker   ON assignments(worker_id);
             CREATE INDEX idx_assign_material ON assignments(material_id);
             -- Activity log; keeps names so history survives deletions.
             CREATE TABLE movements (
                 id            INTEGER PRIMARY KEY,
                 material_id   INTEGER REFERENCES materials(id) ON DELETE SET NULL,
                 material_name TEXT NOT NULL,
                 worker_name   TEXT,
                 kind          TEXT NOT NULL,
                 quantity      REAL NOT NULL,
                 unit          TEXT NOT NULL,
                 note          TEXT NOT NULL DEFAULT '',
                 at            TEXT NOT NULL DEFAULT (datetime('now','localtime'))
             );
             CREATE INDEX idx_movements_at ON movements(at);
             PRAGMA user_version = 1;
             COMMIT;",
        )?;
    }

    if version < 2 {
        conn.execute_batch(
            "BEGIN;
             ALTER TABLE materials ADD COLUMN category TEXT NOT NULL DEFAULT '';
             PRAGMA user_version = 2;
             COMMIT;",
        )?;
    }

    if version < 3 {
        // Workspaces: each one has its own materials, workers and history.
        // The materials table is rebuilt so names only need to be unique per
        // workspace. Foreign keys must be off while the table is swapped,
        // otherwise dropping the old table would cascade into assignments.
        conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
        let res = conn.execute_batch(
            "BEGIN;
             CREATE TABLE workspaces (
                 id         INTEGER PRIMARY KEY,
                 name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
                 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
             );
             CREATE TABLE materials_new (
                 id           INTEGER PRIMARY KEY,
                 workspace_id INTEGER NOT NULL DEFAULT 1 REFERENCES workspaces(id),
                 name         TEXT NOT NULL COLLATE NOCASE,
                 unit         TEXT NOT NULL DEFAULT 'pcs',
                 quantity     REAL NOT NULL DEFAULT 0,
                 min_stock    REAL NOT NULL DEFAULT 0,
                 notes        TEXT NOT NULL DEFAULT '',
                 category     TEXT NOT NULL DEFAULT '',
                 created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
                 UNIQUE (workspace_id, name)
             );
             INSERT INTO materials_new (id, workspace_id, name, unit, quantity, min_stock, notes, category, created_at)
                  SELECT id, 1, name, unit, quantity, min_stock, notes, category, created_at FROM materials;
             DROP TABLE materials;
             ALTER TABLE materials_new RENAME TO materials;

             ALTER TABLE workers   ADD COLUMN workspace_id INTEGER NOT NULL DEFAULT 1;
             ALTER TABLE movements ADD COLUMN workspace_id INTEGER NOT NULL DEFAULT 1;
             CREATE INDEX idx_materials_ws ON materials(workspace_id);
             CREATE INDEX idx_workers_ws   ON workers(workspace_id);
             CREATE INDEX idx_movements_ws ON movements(workspace_id, id);
             PRAGMA user_version = 3;
             COMMIT;",
        );
        if res.is_err() {
            let _ = conn.execute_batch("ROLLBACK;");
        }
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        res?;
        // Nur bei Upgrade einer alten Datenbank: vorhandene Daten gehörten zu Firma 1.
        // Neue Installationen legen ihre erste Firma bei der Einrichtung an.
        if version >= 1 {
            conn.execute_batch("INSERT OR IGNORE INTO workspaces (id, name) VALUES (1, 'OneWay'), (2, 'Gleising GmbH');")?;
        }
    }

    if version < 4 {
        // Eigene Katalog-Vorlagen (für alle Arbeitsbereiche).
        conn.execute_batch(
            "BEGIN;
             CREATE TABLE catalog_items (
                 id         INTEGER PRIMARY KEY,
                 name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
                 unit       TEXT NOT NULL DEFAULT 'Stk',
                 category   TEXT NOT NULL DEFAULT '',
                 min_stock  REAL NOT NULL DEFAULT 0,
                 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
             );
             PRAGMA user_version = 4;
             COMMIT;",
        )?;
    }

    if version < 5 {
        // Worktree: E-Mail + Vorgesetzte(r); App-Einstellungen (z. B. Intro gesehen).
        conn.execute_batch(
            "BEGIN;
             ALTER TABLE workers ADD COLUMN email TEXT NOT NULL DEFAULT '';
             ALTER TABLE workers ADD COLUMN supervisor_id INTEGER REFERENCES workers(id) ON DELETE SET NULL;
             CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             PRAGMA user_version = 5;
             COMMIT;",
        )?;
    }

    if version < 6 {
        // Empfang bestätigen ("angekommen") + Mitarbeiter-Status (verfügbar / im Einsatz / abwesend).
        conn.execute_batch(
            "BEGIN;
             ALTER TABLE assignments ADD COLUMN received_at TEXT;
             ALTER TABLE workers ADD COLUMN status TEXT NOT NULL DEFAULT 'available';
             ALTER TABLE workers ADD COLUMN status_note TEXT NOT NULL DEFAULT '';
             ALTER TABLE workers ADD COLUMN status_since TEXT;
             PRAGMA user_version = 6;
             COMMIT;",
        )?;
    }

    if version < 7 {
        // Benutzerkonten (lokal) mit Rollen + Freigabe pro Firma.
        conn.execute_batch(
            "BEGIN;
             CREATE TABLE users (
                 id            INTEGER PRIMARY KEY,
                 username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
                 display_name  TEXT NOT NULL,
                 password_hash TEXT NOT NULL,
                 role          TEXT NOT NULL DEFAULT 'dispo',
                 active        INTEGER NOT NULL DEFAULT 1,
                 created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
                 last_login    TEXT
             );
             CREATE TABLE user_workspaces (
                 user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                 workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                 PRIMARY KEY (user_id, workspace_id)
             );
             PRAGMA user_version = 7;
             COMMIT;",
        )?;
    }

    if version < 8 {
        // Netzwerk: Einladungen, Beitrittsanfragen, Änderungsanfragen.
        conn.execute_batch(
            "BEGIN;
             CREATE TABLE invites (
                 code         TEXT PRIMARY KEY,
                 workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                 revoked      INTEGER NOT NULL DEFAULT 0,
                 created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
             );
             CREATE TABLE join_requests (
                 id            INTEGER PRIMARY KEY,
                 workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                 display_name  TEXT NOT NULL,
                 username      TEXT NOT NULL COLLATE NOCASE,
                 password_hash TEXT NOT NULL,
                 status        TEXT NOT NULL DEFAULT 'pending',
                 created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
                 decided_at    TEXT
             );
             CREATE TABLE change_requests (
                 id           INTEGER PRIMARY KEY,
                 user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
                 user_name    TEXT NOT NULL,
                 workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
                 command      TEXT NOT NULL,
                 payload      TEXT NOT NULL,
                 summary      TEXT NOT NULL,
                 status       TEXT NOT NULL DEFAULT 'pending',
                 reason       TEXT NOT NULL DEFAULT '',
                 created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
                 decided_at   TEXT,
                 decided_by   TEXT
             );
             CREATE INDEX idx_cr_status ON change_requests(status, id);
             PRAGMA user_version = 8;
             COMMIT;",
        )?;
    }

    if version < 9 {
        // „Angemeldet bleiben“: Auswahl-Token (öffentlich) + gehashter Prüfteil.
        conn.execute_batch(
            "BEGIN;
             CREATE TABLE remember_tokens (
                 selector       TEXT PRIMARY KEY,
                 validator_hash TEXT NOT NULL,
                 user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                 created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
             );
             PRAGMA user_version = 9;
             COMMIT;",
        )?;
    }

    if version < 10 {
        // Kündigung / Austritt: Mitarbeiter bleiben mit Verlauf erhalten.
        conn.execute_batch(
            "BEGIN;
             ALTER TABLE workers ADD COLUMN left_at TEXT;
             ALTER TABLE workers ADD COLUMN leave_reason TEXT NOT NULL DEFAULT '';
             PRAGMA user_version = 10;
             COMMIT;",
        )?;
    }

    if version < 11 {
        // Seriennummer pro Material (z. B. Funkgerät, Messgerät).
        conn.execute_batch(
            "BEGIN;
             ALTER TABLE materials ADD COLUMN serial TEXT NOT NULL DEFAULT '';
             PRAGMA user_version = 11;
             COMMIT;",
        )?;
    }
    Ok(())
}
