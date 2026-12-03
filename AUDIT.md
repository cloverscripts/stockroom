# Stockroom – Prüfbericht v2.2 (03.12.2026)

## So wurde geprüft

- Die echte `stockroom.exe` wurde über die WebView2-Entwicklerschnittstelle ferngesteuert.
  Jeder Testlauf hatte einen eigenen, leeren Datenordner (`STOCKROOM_DATA_DIR`).
- Die echten Daten unter `%APPDATA%\com.stockroom.app` wurden nicht angefasst.
  Die Zeitstempel wurden vor und nach den Läufen verglichen.
- Netzwerktests liefen mit zwei Instanzen gleichzeitig (Admin-PC und Mitarbeiter-PC).
- Die Migration wurde an einer **Kopie** der letzten Sicherung (30.11.2026) getestet:
  Datenbank-Version 10 → 11, keine Datensätze verloren.
- Insgesamt 6 Testteile mit **226 Prüfungen, alle bestanden**. Dazu kommen Rust-Unit-Tests für den CSV-Leser (Semikolon, Anführungszeichen, Windows-1252).
- Die Netzwerktests liefen mit zwei Instanzen auf **einem** PC. Zwischen zwei echten PCs ist es noch nicht getestet,
  weil dabei die Firewall des Admin-PCs mitspielt (siehe Hinweise unten).

| Teil | Inhalt |
|---|---|
| 1 | Einrichtung, Anmeldung, „Angemeldet bleiben“, Firmen, Material (anlegen, ändern, Zugang, Korrektur, löschen) |
| 2 | Mitarbeiter, Worktree (Kreise, fremde Firma), Ausgaben, Rückgabe, Verbrauch, Empfang, Status, Kündigung, Wiedereinstellung, Übersicht, Statistik, Verlauf |
| 3 | Konten und Rollen (Admin/Dispo/Mitarbeiter), Anfragen, Sicherung, Netzwerk-Freigabe, Beitritt, Remote-Anmeldung |
| 4 | Migration, Seriennummer, Excel-/CSV-Import (Backend und echte Oberfläche mit Datei-Upload) |
| 5 | Beitritt nur mit Code, Wiederfinden nach IP-Wechsel, Oberfläche am Mitarbeiter-PC, Excel-Import am Mitarbeiter-PC als Anfrage (auch 8000 Zeilen / 1,8 MB) |
| 6 | Jede Seite und jeder Dialog geöffnet, JavaScript-Fehler mitgeschnitten (keine), Tastenkürzel, Einführung |

## Gefundene und behobene Fehler

| # | Fehler | Folge | Behoben |
|---|---|---|---|
| 1 | Doppelte Namen mit Umlauten wurden nicht erkannt. SQLite `NOCASE` faltet nur ASCII. | „Funkgerät“ und „FUNKGERÄT“ entstanden als zwei Materialien bzw. zwei Katalog-Vorlagen. | Der Vergleich läuft jetzt Unicode-sicher in Rust. |
| 2 | Zahleneingabe „2.5“ wurde als 25 gelesen. | Falsche Bestände bei Punkt als Dezimalzeichen. | „2.5“, „1,5“, „1.234,5“, „1.000“ und „12 Stk“ werden jetzt richtig gelesen. |
| 3 | Mitarbeiter-Konto: „Kündigen“ und „Wieder einstellen“ wurden direkt ausgeführt. | Fehlermeldung „nur Lesezugriff“ statt einer Anfrage. | Beides wird jetzt als Anfrage geschickt. |
| 4 | Am Mitarbeiter-PC zeigte die Oberfläche „Speichern“, der Admin-PC lehnte aber ab. | Jede Änderung scheiterte mit „nicht verfügbar“. | Am Mitarbeiter-PC wird jede Änderung als Anfrage gesendet; der Knopf heißt „Anfrage senden“. |
| 5 | Am Mitarbeiter-PC waren die Knöpfe „Firma anlegen“ und „Firma umbenennen“ sichtbar. | Klick → Fehler. | Die Knöpfe werden dort ausgeblendet. |
| 6 | Beim Austrittsdatum wurde nur das Format geprüft. | Ein Datum wie „2026-13-45“ wurde gespeichert. | Das Datum wird jetzt echt geprüft. |
| 7 | Der Netzwerk-Server bearbeitete alle Anfragen nacheinander. | Eine falsche Anmeldung (600 ms Bremse) hielt alle anderen PCs auf. | Jede Anfrage läuft in einem eigenen Thread. |
| 8 | Keine Verbindungs-Zeitgrenze. | War die Admin-IP tot, hing der Mitarbeiter-PC rund 21 s. | Zeitgrenze 3 s für den Verbindungsaufbau, 10 s gesamt. Danach wird der Admin-PC automatisch neu gesucht. |
| 9 | Der Admin-PC hat Anfragen über 1 MB still abgeschnitten. | Größere Excel-Listen vom Mitarbeiter-PC scheiterten mit „Angabe ‚cmd‘ fehlt“. | Die Grenze liegt jetzt bei 32 MB, mit klarer Meldung. Gegenprobe: Die alte Version scheitert, die neue importiert 8000 Zeilen. |

## Neu in v2.2

### Seriennummer
- Neues Feld im Material-Formular. Es wird in der Tabelle als „SN …“ angezeigt und ist durchsuchbar.
- Es erscheint auch in der Auswahl bei „Ausgeben“.
- Eine Seriennummer darf pro Firma nur einmal vorkommen. Groß-/Kleinschreibung spielt dabei keine Rolle.
- Ein leeres Feld ist bei beliebig vielen Materialien erlaubt.

### Import aus Excel / CSV
- Material-Seite → **Importieren**. Unterstützt werden `.xlsx`, `.xls`, `.ods`, `.csv` und `.txt`.
- Ablauf: Datei wählen → Blatt wählen → Spalten zuordnen (wird automatisch erkannt: Name, Menge, Einheit, Mindestbestand, Kategorie, Notiz, Seriennummer) → Vorschau → importieren.
- Für vorhandene Materialien gibt es zwei Möglichkeiten: **überspringen** (Standard) oder **Bestand addieren**.
- Der Import läuft als eine Transaktion: entweder ganz oder gar nicht.
  - Im Verlauf steht „Import“.
  - Fehlerhafte Zeilen werden mit der Zeilennummer aus der Excel-Datei gemeldet.
- Titelzeilen, Leerzeilen, Umlaute und „1,5“ als Text werden richtig verarbeitet. CSV-Dateien aus dem deutschen Excel funktionieren ebenfalls (Semikolon, Windows-1252).
- Am Mitarbeiter-PC wird die Datei lokal gelesen und der Import als **eine** Anfrage an den Admin-PC geschickt.

### Beitritt nur mit Code
- Ein Mitarbeiter gibt nur noch den 8-stelligen Code ein, zum Beispiel `K7QM-4XPA`.
  - Bindestrich, Leerzeichen und Groß-/Kleinschreibung sind egal.
- Der Mitarbeiter-PC sucht den Admin-PC im lokalen Netz per UDP-Broadcast auf Port 47801. Die Daten laufen wie bisher über TCP 47800.
- Ändert sich später die IP des Admin-PCs (DHCP), findet der Mitarbeiter-PC ihn über eine gespeicherte Server-ID in etwa 3 s wieder. Es muss nichts neu eingegeben werden.
- Das alte Format `IP:47800/CODE` funktioniert weiterhin. Es ist der Ausweg, wenn der Mitarbeiter-PC in einem anderen Teilnetz bzw. VLAN steht, denn ein Broadcast überquert keinen Router.

## Hinweise

- **Update:** **Alle** PCs brauchen v2.2.
  - Ein alter Mitarbeiter-PC findet den Admin-PC nicht per Code. Er kann aber weiter mit `IP:47800/CODE` beitreten.
  - Import-Anfragen brauchen einen Admin-PC mit v2.2.
- **Erster Start:** Die Datenbank wird beim ersten Start auf Version 11 umgestellt. Dabei kommt nur die Spalte „Seriennummer“ hinzu, es wird nichts gelöscht. Vorher trotzdem einmal „Daten sichern“.
- **Firewall:** Beim ersten Einschalten der Freigabe fragt Windows auf dem Admin-PC nach. Dort „Private Netzwerke“ erlauben. Die Regel gilt für das Programm und deckt TCP und UDP ab.
- **Excel-Formeln:** Importiert wird der zuletzt in Excel berechnete Wert. Wurde die Datei von einem anderen Programm ohne Neuberechnung erzeugt, kann ein Feld leer bleiben.
- **Render / Webdienst:** Bewusst nicht umgesetzt.
  - Es bräuchte dein Render-Konto.
  - Die PCs stehen hinter NAT. Ein Webdienst müsste deshalb alle Daten weiterleiten, also ein vollständiges Relay sein.
  - Mitarbeiterdaten würden die Firma verlassen.

  Die App bleibt rein lokal.
