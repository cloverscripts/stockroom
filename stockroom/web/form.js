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

  const pad = window.StockroomSignature(document.getElementById('pad'), document.getElementById('leeren'));
  document.getElementById('f').addEventListener('submit', e => {
    try {
      if (pad.isEmpty()) throw Error('Bitte unterschreiben oder ein Bild wählen.');
      document.getElementById('unterschrift').value = pad.png();
    } catch (error) {
      e.preventDefault();
      document.querySelector('.sig-status').textContent = error.message;
    }
  });
})();
