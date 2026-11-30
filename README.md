# Stockroom

Material- und Mitarbeiterverwaltung für Windows (Rust + Tauri 2, SQLite).

- Material, Bestand, Mindestbestand, Reichweite
- Mitarbeiter, Status, Worktree, Kündigung
- Ausgaben mit Rückgabe / Verbrauch / Empfangsbestätigung
- Statistik, Verlauf, Branchenkatalog (30 Branchen + eigene Vorlagen)
- Firmen, Konten mit Rollen, „Angemeldet bleiben“
- Lokales Netzwerk: Admin-PC + Mitarbeiter-PCs, Änderungen per Anfrage

## Aufbau

```
stockroom/
  src-tauri/   Rust-Backend (Datenbank, Konten, Netzwerk)
    src/main.rs      Start, Befehlsliste
    src/db.rs        Datenbank + Migrationen
    src/commands.rs  Material, Mitarbeiter, Ausgaben, Statistik
    src/auth.rs      Konten, Rollen, Anmeldung
    src/remote.rs    Netzwerk-Freigabe, Beitritt, Anfragen
  ui/          Oberfläche (HTML/CSS/JS ohne Framework)
  tools/       serve-ui.ps1: Oberfläche im Browser ansehen (Demodaten)
```

## Bauen

Voraussetzungen: Rust (rustup) und Visual Studio Build Tools (C++).

```powershell
cd stockroom/src-tauri
cargo build --release --features tauri/custom-protocol
```

Die fertige EXE liegt danach in `target/release/stockroom.exe`.
Tipp: Liegt der Ordner sehr tief, kann der Windows-Pfad zu lang werden. Dann vorher
`$env:CARGO_TARGET_DIR = "$env:LOCALAPPDATA\sr-build"` setzen.

## Oberfläche ohne Rust ansehen

```powershell
powershell -ExecutionPolicy Bypass -File stockroom/tools/serve-ui.ps1
```

Dann `http://localhost:5173` öffnen (Vorschau mit Demodaten, nichts wird gespeichert).

## Daten

Die Datenbank liegt unter `%APPDATA%\com.stockroom.app\stockroom.db`
(Sicherung über „Daten sichern“ in der App).
