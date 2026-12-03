# Stockroom

Material- und Mitarbeiterverwaltung für Windows (Rust + Tauri 2, SQLite).

- Material, Bestand, Mindestbestand, Reichweite, Seriennummer
- Import aus Excel (.xlsx/.xls/.ods) und CSV mit Spaltenzuordnung und Vorschau
- Mitarbeiter, Status, Worktree, Kündigung
- Ausgaben mit Rückgabe / Verbrauch / Empfangsbestätigung
- Statistik, Verlauf, Branchenkatalog (30 Branchen + eigene Vorlagen)
- Firmen, Konten mit Rollen, „Angemeldet bleiben“
- Lokales Netzwerk: Admin-PC + Mitarbeiter-PCs, Änderungen per Anfrage.
  Beitritt nur mit 8-stelligem Code: Der Admin-PC wird per UDP-Broadcast (Port 47801) gefunden,
  Daten laufen über TCP 47800. Ändert sich die IP des Admin-PCs, findet der Mitarbeiter-PC ihn von selbst wieder.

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

## Testen

`STOCKROOM_DATA_DIR=<Ordner>` startet die App mit eigenem Datenordner (echte Daten bleiben unberührt).
Der Prüfbericht steht in `AUDIT.md`.
