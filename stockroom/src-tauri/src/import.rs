//! Excel-/CSV-Datei einlesen (nur lesen, nichts speichern). Die Zuordnung der Spalten
//! und die Vorschau macht die Oberfläche; gespeichert wird mit `import_materials`.

use std::io::Cursor;

use calamine::{open_workbook_auto_from_rs, Data, Reader};
use serde::Serialize;
use serde_json::Value;

use crate::error::{invalid, Result};

/// Höchstens so viele Zeilen je Tabellenblatt (Schutz vor riesigen Dateien).
const MAX_ROWS: usize = 20_000;

#[derive(Serialize)]
pub struct Sheet {
    name: String,
    /// Zellen: Zahl, Text oder null (leer)
    rows: Vec<Vec<Value>>,
}

fn cell(c: &Data) -> Value {
    match c {
        Data::Empty => Value::Null,
        Data::Int(i) => Value::from(*i),
        Data::Float(f) if f.is_finite() => Value::from(*f),
        Data::String(s) => {
            let s = s.trim();
            if s.is_empty() { Value::Null } else { Value::from(s) }
        }
        Data::Bool(b) => Value::from(if *b { "ja" } else { "nein" }),
        Data::Error(_) => Value::Null,
        other => Value::from(other.to_string()),
    }
}

/// Leere Zeilen am Ende und leere Spalten rechts entfernen.
fn tidy(mut rows: Vec<Vec<Value>>) -> Vec<Vec<Value>> {
    for r in rows.iter_mut() {
        while r.last().is_some_and(|v| v.is_null()) {
            r.pop();
        }
    }
    while rows.last().is_some_and(|r| r.is_empty()) {
        rows.pop();
    }
    rows.truncate(MAX_ROWS);
    rows
}

/// Windows-1252 (Excel-CSV unter deutschem Windows) bzw. UTF-8 dekodieren.
fn decode(data: &[u8]) -> String {
    let data = data.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(data);
    if let Ok(s) = std::str::from_utf8(data) {
        return s.to_string();
    }
    data.iter()
        .map(|&b| match b {
            0x80 => '€', 0x84 => '„', 0x93 => '“', 0x94 => '”', 0x96 => '–', 0x97 => '—', 0x9A => 'š', 0x9E => 'ž',
            _ => b as char,
        })
        .collect()
}

/// CSV mit ; , oder Tab, Anführungszeichen erlaubt (auch mit Zeilenumbruch darin).
fn parse_csv(text: &str) -> Vec<Vec<Value>> {
    let first = text.lines().next().unwrap_or("");
    let sep = [';', '\t', ','].into_iter().max_by_key(|c| first.matches(*c).count()).unwrap_or(';');
    let mut rows = Vec::new();
    let (mut row, mut cur, mut quoted) = (Vec::new(), String::new(), false);
    let mut chars = text.chars().peekable();
    let push = |row: &mut Vec<Value>, cur: &mut String| {
        let t = cur.trim();
        row.push(if t.is_empty() { Value::Null } else { Value::from(t) });
        cur.clear();
    };
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => { cur.push('"'); chars.next(); }
            '"' => quoted = !quoted,
            c if c == sep && !quoted => push(&mut row, &mut cur),
            '\r' if !quoted => {}
            '\n' if !quoted => { push(&mut row, &mut cur); rows.push(std::mem::take(&mut row)); }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() || !row.is_empty() {
        push(&mut row, &mut cur);
        rows.push(row);
    }
    rows
}

#[tauri::command(async)]
pub fn parse_import(name: String, data: Vec<u8>) -> Result<Vec<Sheet>> {
    if data.is_empty() {
        return invalid("Die Datei ist leer.");
    }
    let lower = name.to_lowercase();
    if lower.ends_with(".csv") || lower.ends_with(".txt") {
        let rows = tidy(parse_csv(&decode(&data)));
        return Ok(vec![Sheet { name: "CSV".into(), rows }]);
    }
    let mut wb = open_workbook_auto_from_rs(Cursor::new(data)).map_err(|_| {
        crate::error::AppError::Invalid(
            "Die Datei konnte nicht gelesen werden. Unterstützt: Excel (.xlsx, .xlsm, .xls), OpenDocument (.ods) und CSV.".into(),
        )
    })?;
    let mut out = Vec::new();
    for sheet in wb.sheet_names() {
        if let Ok(range) = wb.worksheet_range(&sheet) {
            let rows = tidy(range.rows().map(|r| r.iter().map(cell).collect()).collect());
            if !rows.is_empty() {
                out.push(Sheet { name: sheet, rows });
            }
        }
    }
    if out.is_empty() {
        return invalid("In der Datei wurden keine Daten gefunden.");
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn csv_semikolon_und_quotes() {
        let r = parse_csv("Name;Menge\n\"Weste; orange\";1,5\r\nHelm;3\n");
        assert_eq!(r.len(), 3);
        assert_eq!(r[1][0], Value::from("Weste; orange"));
        assert_eq!(r[1][1], Value::from("1,5"));
    }
    #[test]
    fn cp1252() {
        assert_eq!(decode(&[0x47, 0xFC, 0x6C, 0x74]), "Gült");
    }
}
