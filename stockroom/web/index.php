<?php
// Materialanforderung für Arbeiter: Name, Firma, Geräte-Arten + Anzahl, Unterschrift.
// Die Stockroom-App holt die Anforderungen ab und löscht sie danach hier.
declare(strict_types=1);
require __DIR__ . '/lib.php';

header("Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; form-action 'self'; frame-ancestors 'none'");
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

$k = katalog();
$fehler = '';
$fertig = false;
$v = ['name' => '', 'firma' => '', 'notiz' => ''];

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    $v = ['name' => text($_POST['name'] ?? '', 120), 'firma' => text($_POST['firma'] ?? '', 120), 'notiz' => text($_POST['notiz'] ?? '', 1000)];
    $sig = is_string($_POST['unterschrift'] ?? null) ? $_POST['unterschrift'] : '';
    $png = str_starts_with($sig, 'data:image/png;base64,') ? base64_decode(substr($sig, 22), true) : false;
    $pos = [];
    foreach ((array) ($_POST['art'] ?? []) as $i => $art) {
        $art = text($art, 120);
        $n = (int) (($_POST['anzahl'] ?? [])[$i] ?? 0);
        if ($art !== '' && $n > 0) {
            $pos[] = ['name' => $art, 'count' => min($n, 999)];
        }
    }
    if (($_POST['website'] ?? '') !== '') {
        $fertig = true; // Spam-Falle: still „ok“ sagen, nichts speichern
    } elseif (ZUGANGSCODE !== '' && !hash_equals(strtoupper(ZUGANGSCODE), strtoupper(text($_POST['code'] ?? '', 40)))) {
        $fehler = 'Der Zugangscode stimmt nicht. Er hängt im Lager aus.';
    } elseif (mb_strlen($v['name']) < 2) {
        $fehler = 'Bitte deinen Namen eintragen.';
    } elseif (!$pos) {
        $fehler = 'Bitte mindestens ein Material mit Anzahl auswählen.';
    } elseif ($png === false || strlen($sig) > MAX_UNTERSCHRIFT || substr($png, 0, 8) !== "\x89PNG\r\n\x1a\n" || strlen($sig) < 200) {
        $fehler = 'Bitte unterschreiben.';
    } elseif (count(glob(DATEN . '/a-*.json') ?: []) >= MAX_OFFEN) {
        $fehler = 'Gerade sind zu viele Anforderungen offen. Bitte später erneut versuchen oder im Lager melden.';
    } elseif (gebremst()) {
        $fehler = 'Zu viele Anforderungen in kurzer Zeit. Bitte später erneut versuchen.';
    } else {
        $id = bin2hex(random_bytes(12));
        $data = [
            'id' => $id, 'createdAt' => date('Y-m-d H:i:s'), 'personName' => $v['name'], 'company' => $v['firma'],
            'items' => $pos, 'note' => $v['notiz'], 'signature' => $sig,
        ];
        $ok = file_put_contents(DATEN . '/a-' . date('YmdHis') . '-' . $id . '.json', json_encode($data, JSON_UNESCAPED_UNICODE), LOCK_EX);
        if ($ok === false) {
            $fehler = 'Speichern hat nicht geklappt. Bitte im Lager melden.';
        } else {
            $fertig = true;
        }
    }
}
?><!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title><?= h(TITEL) ?></title>
<link rel="stylesheet" href="form.css">
</head>
<body>
<main>
<h1><?= h(TITEL) ?></h1>
<?php if ($fertig): ?>
  <p class="ok">Danke! Deine Anforderung ist angekommen. Im Lager werden die Geräte für dich bereitgelegt.</p>
  <p><a href="index.php">Neue Anforderung</a></p>
<?php else: ?>
  <?php if ($fehler): ?><p class="err"><?= h($fehler) ?></p><?php endif ?>
  <form method="post" id="f" autocomplete="on">
    <?php if (ZUGANGSCODE !== ''): ?>
    <label>Zugangscode (hängt im Lager aus)<input name="code" required autocomplete="off"></label>
    <?php endif ?>
    <label>Dein Name<input name="name" required maxlength="120" value="<?= h($v['name']) ?>" autocomplete="name"></label>
    <label>Deine Firma<input name="firma" maxlength="120" list="firmen" value="<?= h($v['firma']) ?>" autocomplete="organization"></label>
    <datalist id="firmen"><?php foreach ($k['firmen'] as $f): ?><option value="<?= h($f) ?>"><?php endforeach ?></datalist>
    <fieldset>
      <legend>Was brauchst du?</legend>
      <div id="pos" data-prev="<?= h(json_encode($pos ?? [], JSON_UNESCAPED_UNICODE)) ?>"></div>
      <button type="button" id="mehr">+ Weiteres Material</button>
    </fieldset>
    <datalist id="arten"><?php foreach ($k['arten'] as $a): ?><option value="<?= h($a) ?>"><?php endforeach ?></datalist>
    <label>Hinweis (optional)<textarea name="notiz" maxlength="1000" rows="2"><?= h($v['notiz']) ?></textarea></label>
    <div class="sig">
      <span>Unterschrift</span>
      <canvas id="pad" width="600" height="200"></canvas>
      <button type="button" id="leeren">Unterschrift löschen</button>
    </div>
    <input type="hidden" name="unterschrift" id="unterschrift">
    <input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <button type="submit" class="go">Anforderung abschicken</button>
    <p class="hint">Mit dem Absenden bestätigst du die Anforderung. Name und Unterschrift werden nur für die Ausgabe im Lager verwendet.</p>
  </form>
  <script src="<?= is_file(__DIR__ . '/signatur.js') ? 'signatur.js' : '../ui/signatur.js' ?>"></script>
  <script src="form.js"></script>
<?php endif ?>
</main>
</body>
</html>
