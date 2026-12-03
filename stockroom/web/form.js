// Positionen (Material + Anzahl) und Unterschriftenfeld. Ohne Bibliotheken.
(() => {
  const pos = document.getElementById('pos');
  const row = (name = '', count = 1) => {
    const d = document.createElement('div');
    d.className = 'row';
    d.innerHTML = '<input name="art[]" list="arten" placeholder="Material, z. B. ZIR-Receiver" maxlength="120">' +
      '<input name="anzahl[]" type="number" min="1" max="999" inputmode="numeric">' +
      '<button type="button" class="x" aria-label="Entfernen">×</button>';
    d.children[0].value = name;
    d.children[1].value = count;
    d.children[2].onclick = () => { d.remove(); if (!pos.children.length) row(); };
    pos.appendChild(d);
  };
  let prev = [];
  try { prev = JSON.parse(pos.dataset.prev || '[]'); } catch (e) { prev = []; }
  prev.length ? prev.forEach((p) => row(p.name, p.count)) : row();
  document.getElementById('mehr').onclick = () => row();

  // Unterschrift mit Finger, Stift oder Maus
  const c = document.getElementById('pad');
  const g = c.getContext('2d');
  let drawing = false, used = false, last = null;
  const clear = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); used = false; };
  clear();
  g.lineWidth = 3; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#111';
  const at = (e) => {
    const r = c.getBoundingClientRect();
    return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)];
  };
  c.addEventListener('pointerdown', (e) => { drawing = true; last = at(e); c.setPointerCapture(e.pointerId); e.preventDefault(); });
  c.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const p = at(e);
    g.beginPath(); g.moveTo(last[0], last[1]); g.lineTo(p[0], p[1]); g.stroke();
    last = p; used = true;
  });
  const stop = () => { drawing = false; };
  c.addEventListener('pointerup', stop);
  c.addEventListener('pointercancel', stop);
  document.getElementById('leeren').onclick = clear;

  document.getElementById('f').addEventListener('submit', (e) => {
    if (!used) { e.preventDefault(); alert('Bitte unterschreiben.'); return; }
    document.getElementById('unterschrift').value = c.toDataURL('image/png');
  });
})();
