<?php
// Gemeinsame Hilfen für Formular (index.php) und App-Schnittstelle (api.php).
// Speichert jede Anforderung als JSON-Datei in daten/ – ohne Datenbank, läuft auf jedem PHP-Webspace.
declare(strict_types=1);

require __DIR__ . '/config.php';

const DATEN = __DIR__ . '/daten';
const MAX_OFFEN = 500;          // so viele unabgeholte Anforderungen höchstens
const MAX_UNTERSCHRIFT = 400000; // Bytes (data-URL)
const MAX_PRO_STUNDE = 20;      // Anforderungen je Gerät/IP und Stunde

function h(string $s): string {
    return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function text(mixed $v, int $max): string {
    $s = is_string($v) ? trim($v) : '';
    $s = preg_replace('/[\x00-\x1F\x7F]/u', ' ', $s) ?? '';
    return mb_substr($s, 0, $max);
}

/** Katalog (Geräte-Arten, Firmen), den die App hochlädt. */
function katalog(): array {
    $f = DATEN . '/katalog.json';
    $k = is_file($f) ? json_decode((string) file_get_contents($f), true) : null;
    return is_array($k) ? $k + ['arten' => [], 'firmen' => []] : ['arten' => [], 'firmen' => []];
}

/** Alle offenen Anforderungen (Dateien a-*.json), älteste zuerst. */
function offene(): array {
    $files = glob(DATEN . '/a-*.json') ?: [];
    sort($files);
    $out = [];
    foreach ($files as $f) {
        $d = json_decode((string) file_get_contents($f), true);
        if (is_array($d)) {
            $out[] = $d;
        }
    }
    return $out;
}

/** Einfache Bremse gegen Massen-Absenden (IP nur gehasht gespeichert). */
function gebremst(): bool {
    $ip = $_SERVER['REMOTE_ADDR'] ?? '';
    $f = DATEN . '/bremse-' . substr(hash('sha256', SCHLUESSEL . $ip), 0, 16) . '.txt';
    $now = time();
    $t = is_file($f) ? array_filter(array_map('intval', explode(',', (string) file_get_contents($f))), fn($x) => $x > $now - 3600) : [];
    if (count($t) >= MAX_PRO_STUNDE) {
        return true;
    }
    $t[] = $now;
    file_put_contents($f, implode(',', $t), LOCK_EX);
    return false;
}

function json_antwort(mixed $data, int $code = 200): never {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
