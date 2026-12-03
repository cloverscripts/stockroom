<?php
// Schnittstelle für die Stockroom-App (nicht für Menschen).
//   GET  api.php?a=abholen    → offene Anforderungen
//   POST api.php?a=erledigt   {"ids": [...]} → abgeholte löschen
//   POST api.php?a=katalog    {"arten": [...], "firmen": [...]} → Auswahl im Formular
// Zugriff nur mit Kopfzeile „X-Stockroom-Key: <SCHLUESSEL>“.
declare(strict_types=1);
require __DIR__ . '/lib.php';

$key = $_SERVER['HTTP_X_STOCKROOM_KEY'] ?? '';
if (strlen(SCHLUESSEL) < 32 || !is_string($key) || !hash_equals(SCHLUESSEL, $key)) {
    usleep(500000);
    json_antwort(['ok' => false, 'fehler' => 'Kein Zugriff.'], 403);
}

$a = $_GET['a'] ?? '';
$body = json_decode((string) file_get_contents('php://input', false, null, 0, 2000000), true);
$body = is_array($body) ? $body : [];

switch ($a) {
    case 'abholen':
        json_antwort(['ok' => true, 'anforderungen' => offene()]);

    case 'erledigt':
        $n = 0;
        foreach ((array) ($body['ids'] ?? []) as $id) {
            if (is_string($id) && preg_match('/^[0-9a-f]{24}$/', $id)) {
                foreach (glob(DATEN . '/a-*-' . $id . '.json') ?: [] as $f) {
                    $n += unlink($f) ? 1 : 0;
                }
            }
        }
        json_antwort(['ok' => true, 'geloescht' => $n]);

    case 'katalog':
        $clean = fn($list) => array_values(array_slice(array_unique(array_filter(array_map(fn($v) => text($v, 120), (array) $list))), 0, 500));
        $k = ['arten' => $clean($body['arten'] ?? []), 'firmen' => $clean($body['firmen'] ?? [])];
        file_put_contents(DATEN . '/katalog.json', json_encode($k, JSON_UNESCAPED_UNICODE), LOCK_EX);
        json_antwort(['ok' => true, 'arten' => count($k['arten'])]);

    case 'test':
        json_antwort(['ok' => true, 'app' => 'stockroom-web', 'offen' => count(glob(DATEN . '/a-*.json') ?: []), 'php' => PHP_VERSION]);

    default:
        json_antwort(['ok' => false, 'fehler' => 'Unbekannte Aktion.'], 400);
}
