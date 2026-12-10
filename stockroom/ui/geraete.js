// Zusatz-Seiten: Geräte (Einzelgeräte mit TÜV), Lager-Scan (Ausgabe/Rücknahme), Anforderungen.
// app.js ruft window.SR_EXT(SR) mit seinen Hilfsfunktionen auf.
window.SR_EXT = (SR) => {
  const { $, $$, esc, icon, call, toast, state } = SR;
  const view = () => $('#view');
  ['list_devices', 'list_material_requests', 'scan_device'].forEach((c) => SR.WS_CMDS.add(c));
  const G = (SR.G = {});

  G.DST = {
    available: { label: 'Verfügbar', cls: '' },
    out: { label: 'Ausgegeben', cls: 'fill' },
    repair: { label: 'In Reparatur', cls: 'line' },
    tuev: { label: 'Beim TÜV', cls: 'line' },
    retired: { label: 'Ausgesondert', cls: 'line' },
  };
  G.todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  G.de = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('.') : '');
  // TÜV-Lage: none | ok | soon (≤ 30 Tage) | over (abgelaufen)
  G.tuev = (d) => {
    if (!d.tuevDue) return { k: 'none', text: 'keine Prüfung' };
    const t = G.todayIso();
    const in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    if (d.tuevDue < t) return { k: 'over', text: `abgelaufen ${G.de(d.tuevDue)}` };
    if (d.tuevDue <= in30) return { k: 'soon', text: `fällig ${G.de(d.tuevDue)}` };
    return { k: 'ok', text: G.de(d.tuevDue) };
  };
  G.tuevCell = (d) => { const t = G.tuev(d); return `<span class="tuev tuev-${t.k}">${esc(t.text)}</span>`; };
  G.badge = (d) => { const s = G.DST[d.status] || G.DST.available; return `<span class="badge ${s.cls}">${s.label}</span>`; };

  // ───────────── Seite „Geräte“ ─────────────
  const vs = (state.dev = state.dev || { q: '', f: 'all', type: '' });
  async function renderDevices(gate) {
    const list = await call('list_devices');
    if (!(await gate())) return false;
    const selected = new Set();
    let shown = list;
    const over = list.filter((d) => d.status !== 'retired' && G.tuev(d).k === 'over');
    const soon = list.filter((d) => d.status !== 'retired' && G.tuev(d).k === 'soon');
    const types = [...new Set(list.map((d) => d.materialName))].sort((a, b) => a.localeCompare(b, 'de'));
    const write = SR.canWrite() && !SR.asRequest();
    SR.setHeader(`${list.length} Geräte · ${types.length} Arten · ${list.filter((d) => d.status === 'out').length} ausgegeben`,
      `${write ? `<button class="btn" id="devImport"><i data-icon="upload"></i>Geräteliste importieren</button>` : ''}
       <button class="btn" id="devLabels" ${list.length ? '' : 'disabled'}><i data-icon="printer"></i>Barcodes auswählen</button>
       ${write ? `<button class="btn primary" id="devNew"><i data-icon="plus"></i>Gerät anlegen</button>` : ''}`);
    if (!list.length) {
      view().innerHTML = `<div class="panel empty" data-reveal><div class="big">00</div><h3>Noch keine Einzelgeräte</h3>
        <p>Importieren Sie Ihre Geräteliste aus Excel (eine Zeile = ein Gerät, mit Geräte-ID, Seriennummer und TÜV-Termin) oder legen Sie Geräte einzeln an.</p></div>`;
      wireDeviceHeader(list, selected);
      return;
    }
    if (vs.type && !types.includes(vs.type)) vs.type = '';
    const count = (f) => list.filter(filterFn(f)).length;
    view().innerHTML = `
      ${over.length || soon.length ? `<div class="banner" data-reveal role="status"><div class="grow">
        <b>${over.length ? `${over.length} Geräte mit abgelaufenem TÜV` : ''}${over.length && soon.length ? ' · ' : ''}${soon.length ? `${soon.length} in den nächsten 30 Tagen fällig` : ''}</b>
        <span>Abgelaufene Geräte lassen sich nicht ausgeben.</span></div><button class="btn sm" id="devShowTuev">Anzeigen</button></div>` : ''}
      <div class="toolbar" data-reveal>
        <div class="search">${icon('search')}<input id="devSearch" type="search" aria-label="Geräte suchen" placeholder="Geräte-ID, Seriennummer, Person …" value="${esc(vs.q)}" /></div>
        <div class="seg" id="devSeg" role="group" aria-label="Nach Status filtern">
          ${[['all', 'Alle'], ['available', 'Verfügbar'], ['out', 'Ausgegeben'], ['tuevdue', 'TÜV fällig'], ['away', 'Reparatur/TÜV']]
            .map(([k, l]) => `<button data-f="${k}">${l}<span class="count">${count(k)}</span></button>`).join('')}
        </div>
        <select id="devType" class="select-sm" aria-label="Nach Geräte-Art filtern"><option value="">Alle Arten</option>
          ${types.map((t) => `<option ${t === vs.type ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
      </div>
      <div class="panel table-wrap" data-reveal><table>
        <thead><tr><th><input type="checkbox" id="devAll" aria-label="Alle auswählen"></th><th>Geräte-ID</th><th>Art</th><th>Seriennummer</th><th>TÜV</th><th>Status</th><th>Bei</th><th><span class="sr-only">Aktionen</span></th></tr></thead>
        <tbody id="devBody"></tbody></table></div>`;
    const paint = () => {
      $$('#devSeg button').forEach((b) => { const on = b.dataset.f === vs.f; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      const q = vs.q.toLowerCase();
      const rows = list.filter(filterFn(vs.f)).filter((d) => !vs.type || d.materialName === vs.type)
        .filter((d) => !q || `${d.code} ${d.serial} ${d.materialName} ${d.model} ${d.holderName || ''} ${d.notes}`.toLowerCase().includes(q));
      shown = rows;
      syncAll();
      $('#devBody').innerHTML = rows.length ? rows.slice(0, 1500).map((d) => `<tr>
          <td><input type="checkbox" class="devSel" value="${d.id}" ${selected.has(d.id) ? 'checked' : ''} aria-label="${esc(d.code)} auswählen"></td>
          <td><b class="mono">${esc(d.code)}</b></td>
          <td><div class="cell-t">${esc(d.materialName)}</div><div class="cell-s">${esc([d.model, d.notes].filter(Boolean).join(' · '))}</div></td>
          <td class="mono">${esc(d.serial)}</td>
          <td class="nw">${G.tuevCell(d)}</td>
          <td>${G.badge(d)}</td>
          <td>${d.holderName ? `${esc(d.holderName)}<div class="cell-s">seit ${G.de(d.outSince)}</div>` : '<span class="faint">—</span>'}</td>
          <td class="actions">${write ? `<button class="icon-btn" data-dev="status" data-id="${d.id}" title="Status / TÜV">${icon('sliders')}</button>
            <button class="icon-btn" data-dev="edit" data-id="${d.id}" title="Bearbeiten">${icon('edit')}</button>
            <button class="icon-btn" data-dev="delete" data-id="${d.id}" title="Löschen">${icon('trash')}</button>` : ''}</td></tr>`).join('')
        : '<tr><td colspan="8"><div class="empty-sm">Kein Gerät gefunden.</div></td></tr>';
    };
    paint();
    $('#devSearch').addEventListener('input', (e) => { vs.q = e.target.value; paint(); });
    $('#devSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { vs.f = b.dataset.f; paint(); } });
    $('#devType').addEventListener('change', (e) => { vs.type = e.target.value; paint(); });
    function syncAll() {
      const count = shown.filter((d) => selected.has(d.id)).length;
      const all = $('#devAll');
      all.disabled = !shown.length;
      all.checked = !!count && count === shown.length;
      all.indeterminate = count > 0 && count < shown.length;
    }
    $('#devAll').onchange = (e) => {
      for (const d of shown) {
        if (e.target.checked) selected.add(d.id); else selected.delete(d.id);
      }
      paint();
    };
    $('#devBody').onchange = (e) => {
      if (!e.target.matches('.devSel')) return;
      const id = Number(e.target.value);
      if (e.target.checked) selected.add(id); else selected.delete(id);
      syncAll();
    };
    const st = $('#devShowTuev'); if (st) st.onclick = () => { vs.f = 'tuevdue'; paint(); };
    $('#devBody').addEventListener('click', (e) => {
      const b = e.target.closest('[data-dev]'); if (!b) return;
      const d = list.find((x) => x.id === Number(b.dataset.id));
      if (b.dataset.dev === 'edit') G.deviceForm(d);
      if (b.dataset.dev === 'status') G.statusForm(d);
      if (b.dataset.dev === 'delete') G.deleteDevice(d);
    });
    wireDeviceHeader(list, selected);
  }
  function filterFn(f) {
    if (f === 'available' || f === 'out') return (d) => d.status === f;
    if (f === 'tuevdue') return (d) => d.status !== 'retired' && ['over', 'soon'].includes(G.tuev(d).k);
    if (f === 'away') return (d) => d.status === 'repair' || d.status === 'tuev';
    return () => true;
  }
  function wireDeviceHeader(list, selected) {
    const n = $('#devNew'); if (n) n.onclick = () => G.deviceForm(null);
    const i = $('#devImport'); if (i) i.onclick = () => G.importDevices();
    $('#devLabels').onclick = () => chooseLabels(list.map(deviceLabel), selected);
  }
  SR.VIEWS.devices = { title: 'Geräte', render: renderDevices };

  // ───────────── Gerät anlegen/bearbeiten, Status, Löschen ─────────────
  const fld = (id, name, label, val = '', extra = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${name}" value="${esc(val)}" ${extra}></div>`;
  G.deviceForm = async (d) => {
    const mats = await call('list_materials');
    SR.modal({
      title: d ? `Gerät ${d.code}` : 'Gerät anlegen', direct: true,
      body: `<div class="grid2">${fld('dv-code', 'code', 'Geräte-ID (= Barcode-Inhalt)', d && d.code, 'required placeholder="z. B. ZIR 29"')}
        ${fld('dv-type', 'materialName', 'Art / Bezeichnung', d && d.materialName, 'required list="dv-types" placeholder="z. B. ZIR-Receiver"')}</div>
        <datalist id="dv-types">${mats.map((m) => `<option value="${esc(m.name)}">`).join('')}</datalist>
        <div class="grid2">${fld('dv-sn', 'serial', 'Seriennummer', d && d.serial)}${fld('dv-model', 'model', 'Modell', d && d.model)}</div>
        <div class="grid2">${fld('dv-maker', 'maker', 'Hersteller', d && d.maker)}${fld('dv-loc', 'location', 'Standort', d && d.location)}</div>
        <div class="grid2">${fld('dv-tuev', 'tuevDue', 'Nächster TÜV (leer = keine Prüfung nötig)', d && d.tuevDue, 'type="date"')}
        ${fld('dv-cond', 'condition', 'Zustand', d ? d.condition : 'Gut', 'list="dv-conds"')}</div>
        <datalist id="dv-conds"><option value="Neu"><option value="Gut"><option value="Gebraucht"><option value="Defekt"></datalist>
        ${fld('dv-notes', 'notes', 'Bemerkung', d && d.notes)}`,
      onSubmit: async (v) => {
        await call('save_device', { input: { id: d ? d.id : null, workspaceId: state.workspaceId, ...v, status: d && d.status !== 'out' ? d.status : 'available' } });
        toast(d ? 'Gerät gespeichert' : 'Gerät angelegt');
        SR.refresh();
      },
    });
  };
  G.statusForm = (d) => {
    const opts = Object.entries(G.DST).filter(([k]) => k !== 'out');
    SR.modal({
      title: `Status: ${d.code}`, subtitle: esc(d.materialName), direct: true,
      body: d.status === 'out' ? `<p class="muted">Dieses Gerät ist bei <b>${esc(d.holderName || '')}</b>. Bitte zuerst im Lager-Scan zurücknehmen.</p>` : `
        <div class="field"><label for="ds-st">Status</label><select id="ds-st" name="status">${opts.map(([k, s]) => `<option value="${k}" ${k === d.status ? 'selected' : ''}>${s.label}</option>`).join('')}</select></div>
        ${fld('ds-tuev', 'tuevDue', 'Nächster TÜV-Termin (nach bestandener Prüfung neu eintragen)', d.tuevDue || '', 'type="date"')}
        ${fld('ds-note', 'note', 'Notiz (z. B. Versandnummer)', '')}`,
      hideFooter: d.status === 'out',
      onSubmit: async (v) => {
        await call('set_device_status', { id: d.id, status: v.status, note: v.note, tuevDue: v.tuevDue || '' });
        toast(`${d.code}: ${G.DST[v.status].label}`);
        SR.refresh();
      },
    });
  };
  G.deleteDevice = async (d) => {
    if (!(await SR.confirmDialog(`Gerät ${d.code} löschen?`, 'Das Gerät verschwindet aus der Liste. Der Verlauf bleibt erhalten.'))) return;
    try { await call('delete_device', { id: d.id }); toast('Gerät gelöscht'); SR.refresh(); } catch (e) { SR.fail(e); }
  };

  // ───────────── QR-Etiketten drucken ─────────────
  function deviceLabel(d) {
    return { deviceId: d.id, code: d.code, title: d.code, detail: d.materialName, serial: d.serial };
  }

  G.materialLabels = async (ids) => {
    const ws = state.workspaceId;
    const mats = (await call('list_materials', { workspaceId: ws })).filter((m) => !ids || ids.has(m.id));
    const devices = mats.some((m) => m.devices) ? await call('list_devices', { workspaceId: ws }) : [];
    if (state.workspaceId !== ws) return;
    const byMaterial = new Map();
    for (const d of devices) {
      if (!byMaterial.has(d.materialId)) byMaterial.set(d.materialId, []);
      byMaterial.get(d.materialId).push(deviceLabel(d));
    }
    const labels = mats.flatMap((m) => m.devices ? byMaterial.get(m.id) || [] :
      [{ code: m.qrCode, title: m.name, detail: m.category, serial: m.serial }]);
    if (!labels.length) return toast('Keine Etiketten vorhanden.');
    if (labels.some((l) => !l.code)) throw 'Bitte Stockroom auf dem Lager-PC aktualisieren, um Materialetiketten zu drucken.';
    chooseLabels(labels);
  };

  function chooseLabels(labels, deviceIds = new Set()) {
    const selected = new Set();
    labels.forEach((l, i) => { if (deviceIds.has(l.deviceId)) selected.add(i); });
    const pageSize = 100;
    let hits = labels.map((_, i) => i), page = 0, busy = false;
    const dialog = SR.modal({
      title: 'Barcodes auswählen', subtitle: 'Etikettengröße 62 × 25 mm · 3 pro Reihe auf A4 (Code 128)', direct: true, submit: 'Auswahl drucken',
      body: `<fieldset class="label-picker">
        <div class="search">${icon('search')}<input type="search" id="labelSearch" aria-label="Etiketten suchen" placeholder="Material, Geräte-ID oder Seriennummer suchen"></div>
        <div class="label-tools"><button type="button" class="btn sm" id="labelsAll">Alle auswählen</button>
          <button type="button" class="btn sm" id="labelsNone">Auswahl aufheben</button><span class="muted" id="labelCount" aria-live="polite"></span></div>
        <div class="label-list" id="labelList"></div>
        <div class="label-tools" id="labelPages"><button type="button" class="btn sm" id="labelPrev">Zurück</button>
          <span id="labelPage"></span><button type="button" class="btn sm" id="labelNext">Weiter</button></div></fieldset>`,
      onOpen(form) {
        const list = $('#labelList', form);
        function updateCount() {
          $('#labelCount', form).textContent = `${selected.size} von ${labels.length} ausgewählt`;
          $('button[type=submit]', form).disabled = !selected.size;
          $('#labelsNone', form).disabled = !selected.size;
          $('#labelsAll', form).disabled = selected.size === labels.length;
        }
        function paint() {
          const start = page * pageSize;
          list.innerHTML = hits.slice(start, start + pageSize).map((i) => {
            const l = labels[i], sub = [l.detail, l.serial && `SN ${l.serial}`].filter(Boolean).join(' · ');
            return `<label class="label-option"><input type="checkbox" value="${i}" ${selected.has(i) ? 'checked' : ''}>
              <span><b>${esc(l.title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span></label>`;
          }).join('') || '<p class="empty-sm">Keine passenden Etiketten.</p>';
          list.scrollTop = 0;
          $('#labelPages', form).hidden = hits.length <= pageSize;
          $('#labelPage', form).textContent = `Seite ${page + 1} von ${Math.ceil(hits.length / pageSize)}`;
          $('#labelPrev', form).disabled = page === 0;
          $('#labelNext', form).disabled = start + pageSize >= hits.length;
          updateCount();
        }
        list.onchange = (e) => {
          const i = Number(e.target.value);
          if (e.target.checked) selected.add(i); else selected.delete(i);
          updateCount();
        };
        $('#labelSearch', form).oninput = (e) => {
          const q = e.target.value.trim().toLowerCase();
          hits = labels.map((_, i) => i).filter((i) => {
            const l = labels[i];
            return `${l.title} ${l.detail || ''} ${l.serial || ''}`.toLowerCase().includes(q);
          });
          page = 0;
          paint();
        };
        $('#labelsAll', form).onclick = () => { labels.forEach((_, i) => selected.add(i)); paint(); };
        $('#labelsNone', form).onclick = () => { selected.clear(); paint(); };
        $('#labelPrev', form).onclick = () => { page--; paint(); };
        $('#labelNext', form).onclick = () => { page++; paint(); };
        paint();
      },
      async onSubmit(_, form) {
        if (busy || !selected.size) return true;
        const fieldset = $('.label-picker', form);
        busy = fieldset.disabled = true;
        try {
          await printLabels(labels.filter((_, i) => selected.has(i)), dialog.isOpen, (n, total) => {
            $('#labelCount', form).textContent = `${n} von ${total} Etiketten vorbereitet`;
          });
        } finally {
          busy = fieldset.disabled = false;
        }
      },
    });
  }

  const imgDataCache = {};
  async function loadAssetDataUrl(path) {
    if (imgDataCache[path]) return imgDataCache[path];
    try {
      const res = await fetch(path);
      if (!res.ok) return path;
      const blob = await res.blob();
      const url = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || path));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });
      imgDataCache[path] = url;
      return url;
    } catch (_) {
      return path;
    }
  }
  async function waitPrintImages(root) {
    const imgs = [...root.querySelectorAll('img')];
    await Promise.all(imgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) return img.decode ? img.decode().catch(() => {}) : Promise.resolve();
      return new Promise((res) => {
        const fin = () => { if (img.decode) img.decode().catch(() => {}).finally(res); else res(); };
        img.addEventListener('load', fin, { once: true });
        img.addEventListener('error', res, { once: true });
      });
    }));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }

  async function printLabels(labels, isOpen, progress) {
    const logoSrc = await loadAssetDataUrl('assets/logo-icon.png');
    const box = document.createElement('div');
    box.id = 'printLabels';
    for (let i = 0; i < labels.length; i += 100) {
      const batch = labels.slice(i, i + 100);
      const svgs = await call('qr_svgs', { texts: batch.map((l) => l.code) });
      if (!isOpen()) return;
      box.insertAdjacentHTML('beforeend', batch.map((l, j) => {
        const sub = [l.detail, l.serial && `SN ${l.serial}`].filter(Boolean).join(' · ');
        return `<div class="label"><div class="lt-head"><img class="label-logo" src="${logoSrc}" alt=""><div class="lt"><b>${esc(l.title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div></div><div class="label-bc">${svgs[j]}</div><div class="label-code mono">${esc(l.code)}</div></div>`;
      }).join(''));
      progress(i + batch.length, labels.length);
    }
    document.getElementById('printLabels')?.remove();
    document.body.appendChild(box);
    document.body.classList.add('printing-labels');
    await waitPrintImages(box);
    const done = () => {
      box.remove();
      if (!document.getElementById('printLabels')) document.body.classList.remove('printing-labels');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    try { window.print(); } catch (e) { done(); throw e; }
  }

  // ───────────── Geräteliste importieren (eine Zeile = ein Gerät) ─────────────
  const FIELDS = [
    ['code', 'Geräte-ID', [/ger(ä|ae)te.?id/i, /inventar.?n/i, /^id$/i, /barcode/i, /qr/i]],
    ['materialName', 'Art / Bezeichnung', [/bezeichnung/i, /^art$/i, /typ/i, /material/i]],
    ['serial', 'Seriennummer', [/serien/i, /^sn$/i]],
    ['model', 'Modell', [/modell/i]],
    ['maker', 'Hersteller', [/hersteller/i]],
    ['location', 'Standort', [/standort/i, /lagerort/i]],
    ['condition', 'Zustand', [/zustand/i]],
    ['status', 'Status', [/^status/i]],
    ['tuevDue', 'TÜV-Termin', [/t(ü|ue)v/i, /pr(ü|ue)fung/i]],
    ['notes', 'Bemerkung', [/bemerk/i, /notiz/i, /hinweis/i]],
  ];
  const cellStr = (v) => (v == null ? '' : String(v).trim());
  // Anleitungsblätter erwähnen die Geräte-ID ebenfalls. Nur Spaltenüberschriften zählen.
  const deviceHeader = (rows) => rows.slice(0, 15).findIndex((r) =>
    r.some((v) => /^ger(?:ä|ae)te[ _-]?id$/i.test(cellStr(v))) &&
    r.some((v) => /^(bezeichnung|art|typ|material)$/i.test(cellStr(v))));
  G.findDeviceSheet = (sheets) => sheets.find((s) => deviceHeader(s.rows) >= 0);
  const findHeader = (rows) => {
    const header = deviceHeader(rows);
    if (header >= 0) return header;
    return Math.max(0, rows.slice(0, 15).findIndex((r) => r.some((c) => /ger(ä|ae)te.?id|bezeichnung/i.test(cellStr(c)))));
  };
  const autoMap = (head) => {
    const used = new Set(), map = {};
    for (const [key, , res] of FIELDS) {
      for (const re of res) {
        const i = head.findIndex((h, j) => !used.has(j) && re.test(cellStr(h)));
        if (i >= 0) { map[key] = i; used.add(i); break; }
      }
    }
    return map;
  };
  G.importDevices = (sheets = [], sheet = null, printAfter = false) => {
    const st = { sheets, sheet, hdr: 0, map: {} };
    let loadId = 0;
    const dataRows = () => {
      const out = [];
      st.sheet.rows.slice(st.hdr + 1).forEach((r, i) => {
        const row = {};
        for (const [k] of FIELDS) if (st.map[k] != null) row[k] = cellStr(r[st.map[k]]) || null;
        if (row.code || row.materialName) out.push({ line: st.hdr + 2 + i, row });
      });
      return out;
    };
    const paintStage = (form) => {
      st.hdr = findHeader(st.sheet.rows);
      const head = st.sheet.rows[st.hdr] || [];
      st.map = autoMap(head);
      const rows = dataRows();
      const types = new Set(rows.map((x) => x.row.materialName).filter(Boolean));
      const withTuev = rows.filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.row.tuevDue || '')).length;
      const missing = rows.filter((x) => !x.row.code).length;
      const opt = (k) => '<select data-dmap="' + k + '"><option value="">— nicht übernehmen —</option>' +
        head.map((h, i) => '<option value="' + i + '"' + (st.map[k] === i ? ' selected' : '') + '>' + esc(cellStr(h) || 'Spalte ' + (i + 1)) + '</option>').join('') + '</select>';
      const sheetSel = st.sheets.length > 1
        ? '<div class="field"><label for="dImpSheet">Tabellenblatt</label><select id="dImpSheet">' +
          st.sheets.map((s, i) => '<option value="' + i + '"' + (s === st.sheet ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select></div>' : '';
      const preview = rows.slice(0, 8).map((x) => '<tr><td class="mono">' + esc(x.row.code || '') + '</td><td>' + esc(x.row.materialName || '') +
        '</td><td class="mono">' + esc(x.row.serial || '') + '</td><td>' + esc(x.row.tuevDue || '') + '</td><td>' + esc(x.row.status || '') + '</td></tr>').join('');
      $('#dImpStage', form).innerHTML = sheetSel +
        '<p id="dImpSum"><b>' + rows.length + ' Geräte</b> in ' + types.size + ' Arten · ' + withTuev + ' mit TÜV-Termin' +
        (missing ? ' · <span class="tuev tuev-over">' + missing + ' ohne Geräte-ID</span>' : '') + '</p>' +
        '<div class="map-grid">' + FIELDS.map(([k, label]) => '<label>' + label + opt(k) + '</label>').join('') + '</div>' +
        '<div class="radio-row"><label><input type="radio" name="mode" value="skip" checked> vorhandene Geräte-IDs überspringen</label>' +
        '<label><input type="radio" name="mode" value="update"> vorhandene aktualisieren</label></div>' +
        '<div class="table-wrap imp-prev"><table><thead><tr><th>Geräte-ID</th><th>Art</th><th>Seriennr.</th><th>TÜV</th><th>Status</th></tr></thead><tbody>' + preview + '</tbody></table></div>';
      const ss = $('#dImpSheet', form);
      if (ss) ss.onchange = () => { st.sheet = st.sheets[Number(ss.value)]; paintStage(form); };
      $$('[data-dmap]', form).forEach((s) => (s.onchange = () => { st.map[s.dataset.dmap] = s.value === '' ? null : Number(s.value); }));
    };
    return SR.modal({
      title: 'Geräteliste importieren', wide: true, direct: true, submit: 'Importieren',
      subtitle: 'Excel (.xlsx, .xls, .ods) oder CSV · eine Zeile = ein Gerät',
      body: '<div class="field"><label for="dImpFile">Datei</label><input id="dImpFile" type="file" accept=".xlsx,.xlsm,.xls,.ods,.csv,.txt"></div><div id="dImpStage" class="muted">Bitte eine Datei wählen.</div>',
      onOpen: (form) => {
        if (st.sheet) paintStage(form);
        $('#dImpFile', form).addEventListener('change', async (e) => {
          const f = e.target.files[0];
          if (!f) return;
          const id = ++loadId;
          st.sheet = null;
          const stage = $('#dImpStage', form);
          stage.textContent = 'Lese Datei …';
          try {
            const data = Array.from(new Uint8Array(await f.arrayBuffer()));
            const parsed = await call('parse_import', { name: f.name, data });
            if (id !== loadId || !form.isConnected) return;
            st.sheets = parsed;
            st.sheet = G.findDeviceSheet(st.sheets) || st.sheets[0];
            paintStage(form);
          } catch (err) { if (id === loadId) stage.textContent = String(err); }
        });
      },
      onSubmit: async (v) => {
        if (!st.sheet) throw ('Bitte zuerst eine Datei wählen.');
        const rows = dataRows();
        if (!rows.length) throw ('Keine Geräte in der Tabelle gefunden.');
        const r = await call('import_devices', { workspaceId: state.workspaceId, rows: rows.map((x) => x.row), mode: v.mode, firstLine: st.hdr + 2 });
        const errs = r.errors.length ? ` · ${r.errors.length} fehlerhaft (z. B. Zeile ${r.errors[0][0]}: ${r.errors[0][1]})` : '';
        toast(`${r.created} Geräte neu, ${r.updated} aktualisiert, ${r.skipped} übersprungen, ${r.types} neue Arten${errs}`, { err: r.errors.length > 0 });
        SR.go('devices');
        if (printAfter) {
          const codes = new Set(rows.map(({ row }) => key(row.code)));
          call('list_devices', { workspaceId: state.workspaceId }).then((devices) => {
            const labels = devices.filter((d) => codes.has(key(d.code))).map(deviceLabel);
            if (labels.length) chooseLabels(labels);
          }).catch(SR.fail);
        }
      },
    });
  };

  // ───────────── Lager-Scan: Ausgabe / Rücknahme ─────────────
  const key = (s) => String(s || '').toUpperCase().replace(/[^0-9A-ZÄÖÜ]/g, '');
  const swapYZ = (k) => k.replace(/[YZ]/g, (c) => (c === 'Y' ? 'Z' : 'Y'));
  let audio = null;
  G.beep = (ok) => {
    try {
      audio = audio || new AudioContext();
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = ok ? 1320 : 220; o.type = ok ? 'sine' : 'square';
      g.gain.value = 0.06; o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + (ok ? 0.08 : 0.3));
    } catch (_) { /* ohne Ton */ }
  };
  // Zustand: vorgang = offener Vorgang (Anfrage) oder null; lines = gescannte Geräte + Verbrauchsmaterial
  const ls = (state.lager = state.lager || { mode: 'out', vorgang: null, recipientId: null, lines: [], defect: {} });
  const resetLager = () => Object.assign(ls, { vorgang: null, recipientId: null, lines: [], defect: {} });
  G.startIssue = async (req) => {
    resetLager(); ls.mode = 'out';
    try { if (req) ls.vorgang = await call('open_vorgang', { workspaceId: state.workspaceId, reference: req.number }); } catch (e) { SR.fail(e); }
    if (ls.vorgang) ls.recipientId = ls.vorgang.request.firmId || ls.vorgang.request.workerId || null;
    SR.go('lager');
  };
  // gescannt je Material in dieser Übergabe
  const scannedQty = (mid) => ls.lines.filter((l) => l.materialId === mid).reduce((s, l) => s + (l.quantity || 1), 0);
  const wantHtml = (r) => r.items.map((i) => {
    const now = i.materialId ? scannedQty(i.materialId) : 0, got = i.issued + now;
    return `<span class="want ${got >= i.count ? 'done' : ''}" title="bisher ${i.issued}, jetzt ${now}">${got} von ${i.count} ${esc(i.name)}</span>`;
  }).join('');
  const vorgangBox = (v) => {
    const r = v.request;
    return `<div class="req-box"><div class="req-head"><div><b class="mono">${esc(r.number)}</b> · ${esc(r.company || 'ohne Firma')}
        <div class="cell-s">${r.personName ? `angefragt von ${esc(r.personName)}` : 'ohne Namen angefragt'} · ${esc(r.createdAt.slice(0, 16))}${v.belege.length ? ` · ${v.belege.filter((b) => b.kind === 'out').length} Beleg(e) bisher` : ''}</div></div>
        <button class="btn sm ghost" id="lsClose" title="Vorgang schließen">${icon('x', 'sm')}</button></div>
      <div class="req-want" id="lsWant">${wantHtml(r)}</div>${r.note ? `<div class="cell-s">„${esc(r.note)}“</div>` : ''}</div>`;
  };
  async function renderLager(gate) {
    if (!SR.canWrite()) {
      SR.setHeader('Ausgabe und Rücknahme per Barcode', '');
      if (!(await gate())) return false;
      view().innerHTML = `<div class="panel empty" data-reveal><div class="big">|||</div><h3>Nur mit Schreibrecht</h3>
        <p>Ausgabe und Rücknahme per Scan gehen nur mit Schreibrecht. Anfragen können unter „Anforderungen“ erfasst werden.</p></div>`;
      return;
    }
    const [workers, firms, mats] = await Promise.all([SR.loadWorkers(), call('list_firms', { workspaceId: state.workspaceId }), call('list_materials')]);
    if (!(await gate())) return false;
    G.recipients = [...firms.map((f) => ({ id: f.id, name: f.name, firm: true, cardId: f.cardId, portalCode: f.portalCode, devicesOut: f.devicesOut })), ...workers.filter((w) => !w.leftAt).map((w) => ({ id: w.id, name: w.name, cardId: w.cardId, company: w.company }))];
    G.mats = mats;
    const out = ls.mode === 'out', v = ls.vorgang;
    SR.setHeader(out ? 'Abholcode scannen, Material scannen, unterschreiben lassen' : 'Zurückgebrachte Geräte scannen',
      `<button class="btn primary" id="lsKiosk">${icon('qr', 'sm')}Karten-Kiosk</button><div class="seg" id="lsMode" role="group" aria-label="Modus"><button data-m="out">Ausgabe</button><button data-m="in">Rücknahme</button></div>`);
    const opt = (r) => `<option value="${r.id}" ${r.id === ls.recipientId ? 'selected' : ''}>${esc(r.name)}${r.company ? ` (${esc(r.company)})` : ''}</option>`;
    view().innerHTML = `<div class="scan-workspace">
      <div class="scan-controls" data-reveal>
        <section class="scan-entry">
          <label class="scan-label" for="scanIn">${out ? 'Code scannen' : 'Gerät zurücknehmen'}</label>
          <label class="scan-field" for="scanIn">${icon('qr')}<input id="scanIn" autocomplete="off" spellcheck="false" placeholder="${out ? 'Code eingeben' : 'Geräte-ID eingeben'}" aria-label="Scan-Feld" aria-describedby="scanHint"><kbd aria-hidden="true">Enter ↵</kbd></label>
          <p class="scan-hint" id="scanHint">${out ? 'Abholcode, Vorgangsnummer, Geräte-ID oder Artikel scannen und mit Enter bestätigen.' : 'Geräte-ID scannen und mit Enter bestätigen.'}</p>
        </section>
        ${out ? `<section class="panel scan-recipient">
          <label class="scan-label" for="lsWho">Empfänger</label>
          <select id="lsWho" aria-describedby="whoHint"><option value="">Empfänger wählen</option>
          <optgroup label="Partnerfirmen">${G.recipients.filter((r) => r.firm).map(opt).join('')}</optgroup>
          <optgroup label="Mitarbeiter">${G.recipients.filter((r) => !r.firm).map(opt).join('')}</optgroup></select>
          <p class="scan-hint" id="whoHint">Firma oder Person auswählen oder die Empfängerkarte scannen.</p>
        </section>` : ''}
      </div>
      ${out && v ? vorgangBox(v) : ''}
      <div id="scanMsg" class="scan-msg" role="status" aria-live="polite"></div>
      <section class="panel scan-list" data-reveal aria-labelledby="scanListTitle">
        <div class="scan-list-head"><h2 id="scanListTitle">${out ? 'Ausgabeliste' : 'Rücknahmeliste'}</h2><span id="scanCount" class="scan-count"></span></div>
        <div class="scan-empty" id="scanEmpty">${icon('box')}<span>Noch keine Positionen erfasst.</span></div>
        <div class="table-wrap scan-table" id="scanTable" hidden><table><thead><tr><th>Geräte-ID / Artikel</th><th>Art</th><th>TÜV</th><th>${out ? 'Menge' : 'War bei'}</th>${out ? '' : '<th>Defekt?</th>'}<th><span class="sr-only">Entfernen</span></th></tr></thead>
          <tbody id="scanBody"></tbody></table></div>
        <div class="scan-foot">${out ? '' : '<input id="lsNote" maxlength="200" placeholder="Notiz zur Rücknahme (optional)" aria-label="Notiz zur Rücknahme (optional)">'}<button class="btn primary" id="lsBook" disabled>${out ? 'Zur Unterschrift' : 'Rücknahme buchen'}</button></div>
      </section></div>`;
    wireLager();
  }
  function wireLager() {
    const out = ls.mode === 'out';
    $$('#lsMode button').forEach((b) => { const on = b.dataset.m === ls.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('#lsMode').onclick = (e) => { const b = e.target.closest('button'); if (b && b.dataset.m !== ls.mode) { resetLager(); ls.mode = b.dataset.m; SR.refresh(); } };
    const msg = (text, good) => { const m = $('#scanMsg'); m.textContent = text; m.className = `scan-msg ${good ? 'ok' : 'bad'}`; G.beep(good); };
    const paint = () => {
      $('#scanBody').innerHTML = ls.lines.map((l, i) => l.device ? `<tr>
          <td><b class="mono">${esc(l.device.code)}</b>${l.device.serial ? `<div class="cell-s mono">SN ${esc(l.device.serial)}</div>` : ''}</td><td>${esc(l.device.materialName)}</td>
          <td class="nw">${G.tuevCell(l.device)}</td><td>${out ? '1' : esc(l.device.holderName || '')}</td>
          ${out ? '' : `<td><input type="checkbox" data-defect="${l.device.id}" ${ls.defect[l.device.id] ? 'checked' : ''} aria-label="${esc(l.device.code)} defekt"></td>`}
          <td class="scan-drop"><button class="icon-btn" data-drop="${i}" title="Aus der Liste nehmen">${icon('x')}</button></td></tr>`
        : `<tr><td><b>${esc(l.name)}</b><div class="cell-s">Verbrauchsmaterial</div></td><td></td><td></td><td class="nw">${SR.num(l.quantity)} ${esc(l.unit)}</td>
          <td class="scan-drop"><button class="icon-btn" data-drop="${i}" title="Aus der Liste nehmen">${icon('x')}</button></td></tr>`).join('');
      const n = ls.lines.length, b = $('#lsBook');
      b.disabled = !n || (out && !ls.recipientId);
      $('#scanCount').textContent = n === 1 ? '1 Position' : `${n} Positionen`;
      $('#scanEmpty').hidden = n > 0;
      $('#scanTable').hidden = n === 0;
      const want = $('#lsWant');
      if (want && ls.vorgang) want.innerHTML = wantHtml(ls.vorgang.request);
    };
    paint();
    const who = $('#lsWho');
    if (who) who.onchange = () => { ls.recipientId = who.value ? Number(who.value) : null; paint(); $('#scanIn').focus(); };
    const cl = $('#lsClose'); if (cl) cl.onclick = () => { resetLager(); SR.refresh(); };
    $('#scanBody').onclick = (e) => { const r = e.target.closest('[data-drop]'); if (r) { ls.lines.splice(Number(r.dataset.drop), 1); paint(); $('#scanIn').focus(); } };
    $('#scanBody').onchange = (e) => { const c = e.target.closest('[data-defect]'); if (c) ls.defect[c.dataset.defect] = c.checked; };
    const inp = $('#scanIn');
    inp.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const raw = inp.value.trim(); inp.value = '';
      if (raw) await handleScan(raw, { msg, paint, out });
    });
    $('#lsBook').onclick = () => (out ? G.signHandover() : bookReturn()).catch(SR.fail);
    const kb = $('#lsKiosk'); if (kb) kb.onclick = () => G.openKiosk().catch(SR.fail);
    inp.focus();
  }
  // Scan-Weiche: Abholcode/Vorgangsnummer → Vorgang · Karte → Empfänger · Geräte-ID → Gerät · Artikel → Menge bestätigen
  async function handleScan(raw, { msg, paint, out }) {
    const k = key(raw);
    if (/^SRM[0-9A-F]{16}$/.test(k)) {
      const m = (G.mats || []).find((x) => x.qrCode === k);
      if (m) {
        if (m.devices) return msg('Bitte das Etikett des Einzelgeräts scannen.', false);
        if (!out) return msg('Mengenmaterial kann im Lager-Scan nur ausgegeben werden.', false);
        if (!ls.recipientId) return msg('Erst Abholcode scannen oder Empfänger wählen.', false);
        return addConsumable(m, { msg, paint });
      }
    }
    if (out && (/^AB/.test(k) || /^V\d{8}$/.test(k))) {
      if (ls.lines.length) return msg('Bitte erst die laufende Ausgabe abschließen oder leeren.', false);
      try {
        ls.vorgang = await call('open_vorgang', { workspaceId: state.workspaceId, reference: raw });
        if (ls.vorgang.request.status !== 'open') { const n = ls.vorgang.request.number; ls.vorgang = null; return msg(`Vorgang ${n} ist bereits abgeschlossen.`, false); }
        ls.recipientId = ls.vorgang.request.firmId || ls.vorgang.request.workerId || null;
        G.beep(true); return SR.refresh();
      } catch (e) { return msg(String(e), false); }
    }
    const matchCode = (val, k) => val && (key(val) === k || key(val) === swapYZ(k));
    const person = (G.recipients || []).find((r) => matchCode(r.cardId, k) || matchCode(r.portalCode, k));
    if (person) {
      if (!out) return msg(`Karte ${person.name} – bei der Rücknahme nicht nötig.`, false);
      ls.recipientId = person.id; const s = $('#lsWho'); if (s) s.value = person.id; paint();
      return msg(`Empfänger: ${person.name}`, true);
    }
    let d = null;
    try { d = await call('scan_device', { code: raw }); } catch (e) {
      const m = out && (G.mats || []).find((x) => key(x.name) === k && !x.devices);
      if (!m) return msg(String(e), false);
      if (!ls.recipientId) return msg('Erst Abholcode scannen oder Empfänger wählen.', false);
      return addConsumable(m, { msg, paint });
    }
    if (out && !ls.recipientId) return msg('Erst Abholcode scannen oder Empfänger wählen – dann die Geräte.', false);
    if (ls.lines.some((l) => l.device && l.device.id === d.id)) return msg(`${d.code} ist schon erfasst – zählt nur einmal.`, false);
    const st = (G.DST[d.status] || {}).label || d.status;
    if (out) {
      if (d.status !== 'available') return msg(`${d.code} gesperrt: ${st}${d.holderName ? ` (${d.holderName})` : ''}.`, false);
      const t = G.tuev(d);
      if (t.k === 'over') return msg(`${d.code} gesperrt: TÜV ${t.text}.`, false);
      ls.lines.push({ device: d, materialId: d.materialId }); paint();
      return msg(`${d.code} · ${d.materialName}${t.k === 'soon' ? ` – TÜV ${t.text}` : ''}`, true);
    }
    if (d.status !== 'out') return msg(`${d.code} ist gar nicht ausgegeben (${st}).`, false);
    ls.lines.push({ device: d, materialId: d.materialId }); paint();
    return msg(`${d.code} · zurück von ${d.holderName || '?'}`, true);
  }
  function addConsumable(m, { msg, paint }) {
    const it = ls.vorgang && ls.vorgang.request.items.find((i) => i.materialId === m.id);
    const rest = it ? Math.max(0, it.count - it.issued - scannedQty(m.id)) : 1;
    SR.modal({
      title: m.name, subtitle: `Auf Lager: ${SR.num(m.quantity)} ${esc(m.unit)}${it ? ` · gewünscht ${it.count}, bisher ${it.issued}` : ''}`, direct: true, submit: 'Menge übernehmen',
      body: fld('cq', 'q', `Tatsächliche Menge (${esc(m.unit)})`, String(rest || 1), 'type="number" min="0.001" step="any" required'),
      onSubmit: async (v) => {
        const q = Number(String(v.q).replace(',', '.'));
        if (!(q > 0)) throw 'Bitte eine Menge größer 0 eingeben.';
        if (q > m.quantity + 1e-9) throw `Nur noch ${SR.num(m.quantity)} ${m.unit} auf Lager.`;
        const old = ls.lines.find((l) => !l.device && l.materialId === m.id);
        if (old) old.quantity = q; else ls.lines.push({ materialId: m.id, name: m.name, unit: m.unit, quantity: q });
        paint(); msg(`${SR.num(q)} ${m.unit} ${m.name}`, true);
        setTimeout(() => { const i = $('#scanIn'); if (i) i.focus(); }, 300);
      },
    });
  }
  // Übergabe: Abholer sieht genau die Positionen, trägt optional seinen Namen ein und unterschreibt.
  // Der Buchungsschlüssel gilt für genau diese Positionen; doppeltes Tippen/Wiederholen bucht nicht doppelt.
  G.signHandover = async () => {
    const v = ls.vorgang, who = (G.recipients || []).find((r) => r.id === ls.recipientId);
    if (!who || !ls.lines.length) return;
    const lines = ls.lines.map((l) => (l.device ? { deviceId: l.device.id } : { materialId: l.materialId, quantity: l.quantity }));
    const idemKey = (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const rest = v ? v.request.items.filter((i) => i.issued + (i.materialId ? scannedQty(i.materialId) : 0) < i.count) : [];
    let pad, busy = false;
    SR.modal({
      title: 'Übergabe bestätigen', wide: true, direct: true, submit: 'Ausgabe bestätigen',
      subtitle: `${esc(who.name)}${v ? ` · Vorgang ${esc(v.request.number)}` : ''}`,
      body: `<div class="table-wrap"><table class="hand-list"><thead><tr><th>Geräte-ID / Artikel</th><th>Bezeichnung</th><th>Seriennr.</th><th>Menge</th></tr></thead><tbody>
          ${ls.lines.map((l) => (l.device ? `<tr><td><b class="mono">${esc(l.device.code)}</b></td><td>${esc(l.device.materialName)}</td><td class="mono">${esc(l.device.serial || '')}</td><td>1</td></tr>`
            : `<tr><td><b>${esc(l.name)}</b></td><td>Verbrauchsmaterial</td><td></td><td>${SR.num(l.quantity)} ${esc(l.unit)}</td></tr>`)).join('')}</tbody></table></div>
        <p class="cell-s">${ls.lines.length} Position(en). Ändert sich etwas, muss neu unterschrieben werden.</p>
        <div class="grid2">${fld('hv-name', 'receiver', 'Name des Abholers (freiwillig)', '', 'maxlength="120" autocomplete="off"')}
        ${fld('hv-site', 'site', 'Baustellenort (optional)', '', 'maxlength="160" autocomplete="off" placeholder="z. B. Köln Hbf / Gleis 4"')}</div>
        <div class="field"><label>Unterschrift des Abholers</label><canvas id="hvSig" class="sig-pad" width="900" height="260" aria-label="Unterschriftsfeld"></canvas>
          <button type="button" class="btn sm ghost" id="hvClear">Unterschrift löschen</button></div>
        ${rest.length ? `<div class="radio-row"><b>Nicht ausgegeben: ${rest.map((i) => `${i.count - i.issued - (i.materialId ? scannedQty(i.materialId) : 0)}× ${esc(i.name)}`).join(', ')}</b>
          <label><input type="radio" name="rest" value="open" checked> Rest bleibt offen (spätere Abholung)</label>
          <label><input type="radio" name="rest" value="close"> Rest entfällt</label></div>` : ''}`,
      onOpen: (form) => { pad = window.StockroomSignature($('#hvSig', form), $('#hvClear', form)); },
      onSubmit: async (f) => {
        if (busy) return true;
        if (pad.isEmpty()) throw 'Bitte unterschreiben lassen.';
        busy = true;
        try {
          const b = await call('commit_handover', { workspaceId: state.workspaceId, requestId: v ? v.request.id : null, recipientId: who.id,
            receiverName: f.receiver, site: f.site || '', lines, signature: pad.png(), idemKey, closeRest: f.rest === 'close' });
          toast(`Beleg ${b.number}: ${b.lines.length} Position(en) an ${who.name}`);
          resetLager(); G.beep(true); SR.refresh(); G.updateBadges(true);
        } finally { busy = false; }
      },
    });
  };
  async function bookReturn() {
    const ids = ls.lines.filter((l) => l.device).map((l) => l.device.id), note = ($('#lsNote') || {}).value || '';
    const bad = ids.filter((id) => ls.defect[id]), good = ids.filter((id) => !ls.defect[id]);
    let n = 0;
    if (good.length) n += await call('return_devices', { workspaceId: state.workspaceId, deviceIds: good, defect: false, note });
    if (bad.length) n += await call('return_devices', { workspaceId: state.workspaceId, deviceIds: bad, defect: true, note });
    toast(`${n} Gerät${n === 1 ? '' : 'e'} zurückgenommen${bad.length ? `, davon ${bad.length} in Reparatur` : ''}`);
    resetLager(); G.beep(true); SR.refresh();
  }
  // Handscanner tippt wie eine Tastatur: Zeichen landen im Scan-Feld, auch wenn es gerade
  // keinen Fokus hat, und lösen keine Tastenkürzel (z. B. „N“) aus.
  document.addEventListener('keydown', (e) => {
    const kk = $('#kioskOverlay');
    const inp = kk ? ($('#kkCardIn', kk) || $('#kkMatIn', kk)) : (state.view === 'lager' && $('#scanIn'));
    if (!inp || $('#modal-root').children.length) return;
    const t = document.activeElement;
    if (t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    inp.focus();
    e.stopPropagation();
  }, true);

  // ───────────── Karten-Kiosk: Karte scannen → Name & Baustelle → Material scannen → E-Unterschrift ─────────────
  G.openKiosk = async () => {
    const loadData = async () => {
      const [workers, firms, mats] = await Promise.all([SR.loadWorkers(), call('list_firms', { workspaceId: state.workspaceId }), call('list_materials')]);
      G.recipients = [...firms.map((f) => ({ id: f.id, name: f.name, firm: true, cardId: f.cardId, portalCode: f.portalCode, devicesOut: f.devicesOut })), ...workers.filter((w) => !w.leftAt).map((w) => ({ id: w.id, name: w.name, cardId: w.cardId, company: w.company }))];
      G.mats = mats;
    };
    await loadData();
    const ks = { step: 'card', recipient: null, receiverName: '', site: '', lines: [], done: null, timer: null };
    const reset = () => {
      if (ks.timer) { clearTimeout(ks.timer); ks.timer = null; }
      Object.assign(ks, { step: 'card', recipient: null, receiverName: '', site: '', lines: [], done: null });
    };
    document.getElementById('kioskOverlay')?.remove();
    const el = document.createElement('div');
    el.id = 'kioskOverlay';
    el.className = 'kiosk';
    document.body.appendChild(el);
    const close = () => {
      if (ks.timer) clearTimeout(ks.timer);
      el.remove();
      SR.refresh();
    };
    const matchCode = (val, k) => val && (key(val) === k || key(val) === swapYZ(k));
    const STEPS = [['card', '1. Karte'], ['details', '2. Name & Baustelle'], ['scan', '3. Material'], ['sign', '4. Unterschrift']];
    const render = () => {
      const idx = STEPS.findIndex(([k]) => k === ks.step);
      el.innerHTML = `<header class="kiosk-top">
        <div class="kiosk-brand"><img class="brand-logo" src="assets/logo-icon.png" alt="" /><div><span class="wordmark">STOCKROOM</span><div class="cell-s">Selbstbedienungs-Ausgabe</div></div></div>
        <ol class="kiosk-steps">${STEPS.map(([k, lbl], i) => `<li class="${k === ks.step ? 'on' : (idx > i || ks.step === 'done') ? 'done' : ''}">${lbl}</li>`).join('')}</ol>
        <button type="button" class="btn sm ghost" id="kkExit">Kiosk beenden</button>
      </header>
      <main class="kiosk-main" id="kkBody"></main>`;
      $('#kkExit', el).onclick = close;
      const body = $('#kkBody', el);
      if (ks.step === 'card') {
        body.innerHTML = `<section class="panel kiosk-card-box">
          <img class="kiosk-hero-logo" src="assets/logo-card.png" alt="Stockroom" />
          <h1>Firmenkarte scannen</h1>
          <p class="muted">Halten Sie Ihre personalisierte Karte vor den Scanner. Es ist kein Login nötig.</p>
          <label class="scan-field kiosk-scan-field" for="kkCardIn">${icon('qr')}<input id="kkCardIn" autocomplete="off" spellcheck="false" placeholder="Karte scannen oder Karten-ID eingeben …" /><kbd>Enter ↵</kbd></label>
          <div id="kkMsg" class="scan-msg" role="status" aria-live="polite"></div>
        </section>`;
        const inp = $('#kkCardIn', body);
        inp.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const raw = inp.value.trim(); inp.value = '';
          if (!raw) return;
          const k = key(raw);
          const rec = (G.recipients || []).find((r) => matchCode(r.cardId, k) || matchCode(r.portalCode, k));
          if (!rec) {
            const m = $('#kkMsg', body);
            m.textContent = `Karte „${raw}“ wurde nicht gefunden. Bitte eine gültige Firmen- oder Mitarbeiterkarte scannen.`;
            m.className = 'scan-msg bad';
            G.beep(false);
            return;
          }
          ks.recipient = rec;
          ks.step = 'details';
          G.beep(true);
          render();
        });
        inp.focus();
      } else if (ks.step === 'details') {
        const r = ks.recipient;
        body.innerHTML = `<section class="panel kiosk-panel">
          <div class="kiosk-firm-banner">
            <div><span class="kicker">${r.firm ? 'Partnerfirma erkannt' : 'Mitarbeiter erkannt'}</span><h2>${esc(r.name)}</h2>
              <div class="cell-s">${r.cardId ? `Karte <b class="mono">${esc(r.cardId)}</b>` : ''}${r.firm && typeof r.devicesOut === 'number' ? ` · ${r.devicesOut} Gerät${r.devicesOut === 1 ? '' : 'e'} aktuell ausgeliehen` : ''}</div></div>
            <button type="button" class="btn sm ghost" id="kkBackCard">Andere Karte</button>
          </div>
          <form id="kkDetForm" novalidate>
            <div class="form-error" id="kkDetErr" role="alert"></div>
            ${fld('kkName', 'receiverName', 'Ihr Name', ks.receiverName, 'required maxlength="120" autocomplete="off" placeholder="Vor- und Nachname"')}
            ${fld('kkSite', 'site', 'Baustellenort', ks.site, 'required maxlength="160" autocomplete="off" placeholder="z. B. Köln Hbf / Gleis 4"')}
            <div class="kiosk-actions">
              <button type="button" class="btn" id="kkCancelDet">Abbrechen</button>
              <button type="submit" class="btn primary">Weiter → Materialien scannen</button>
            </div>
          </form>
        </section>`;
        $('#kkBackCard', body).onclick = $('#kkCancelDet', body).onclick = () => { reset(); render(); };
        $('#kkDetForm', body).onsubmit = (e) => {
          e.preventDefault();
          const name = $('#kkName', body).value.trim(), site = $('#kkSite', body).value.trim();
          const err = $('#kkDetErr', body);
          if (!name) { err.textContent = 'Bitte geben Sie Ihren Namen ein.'; err.classList.add('show'); $('#kkName', body).focus(); return; }
          if (!site) { err.textContent = 'Bitte geben Sie den Baustellenort ein.'; err.classList.add('show'); $('#kkSite', body).focus(); return; }
          ks.receiverName = name;
          ks.site = site;
          ks.step = 'scan';
          render();
        };
        $('#kkName', body).focus();
      } else if (ks.step === 'scan') {
        const r = ks.recipient;
        body.innerHTML = `<div class="kiosk-scan-wrap">
          <div class="panel kiosk-summary-bar">
            <div><b>${esc(r.name)}</b> · ${esc(ks.receiverName)} · <span class="muted">Baustelle:</span> <b>${esc(ks.site)}</b></div>
            <button type="button" class="btn sm ghost" id="kkEditDet">Daten ändern</button>
          </div>
          <section class="scan-entry">
            <label class="scan-label" for="kkMatIn">Materialien & Geräte scannen</label>
            <label class="scan-field" for="kkMatIn">${icon('qr')}<input id="kkMatIn" autocomplete="off" spellcheck="false" placeholder="Material- oder Geräte-Barcode scannen …" /><kbd>Enter ↵</kbd></label>
            <p class="scan-hint">Scannen Sie nacheinander alle Geräte oder Materialien, die Sie mitnehmen möchten.</p>
          </section>
          <div id="kkScanMsg" class="scan-msg" role="status" aria-live="polite"></div>
          <section class="panel scan-list">
            <div class="scan-list-head"><h2>Gescannte Materialien</h2><span id="kkCount" class="scan-count"></span></div>
            <div class="scan-empty" id="kkEmpty">${icon('box')}<span>Noch keine Materialien gescannt.</span></div>
            <div class="table-wrap scan-table" id="kkTable" hidden><table><thead><tr><th>Geräte-ID / Artikel</th><th>Art</th><th>TÜV</th><th>Menge</th><th></th></tr></thead><tbody id="kkTbody"></tbody></table></div>
            <div class="scan-foot">
              <button type="button" class="btn" id="kkAbort">Abbrechen</button>
              <button type="button" class="btn primary" id="kkToSign" disabled>Weiter zur E-Unterschrift</button>
            </div>
          </section>
        </div>`;
        const msg = (text, good) => { const m = $('#kkScanMsg', body); m.textContent = text; m.className = `scan-msg ${good ? 'ok' : 'bad'}`; G.beep(good); };
        const paint = () => {
          $('#kkTbody', body).innerHTML = ks.lines.map((l, i) => l.device
            ? `<tr><td><b class="mono">${esc(l.device.code)}</b>${l.device.serial ? `<div class="cell-s mono">SN ${esc(l.device.serial)}</div>` : ''}</td><td>${esc(l.device.materialName)}</td><td class="nw">${G.tuevCell(l.device)}</td><td>1</td><td class="scan-drop"><button type="button" class="icon-btn" data-kdrop="${i}" title="Entfernen">${icon('x')}</button></td></tr>`
            : `<tr><td><b>${esc(l.name)}</b><div class="cell-s">Verbrauchsmaterial</div></td><td></td><td></td><td class="nw">${SR.num(l.quantity)} ${esc(l.unit)}</td><td class="scan-drop"><button type="button" class="icon-btn" data-kdrop="${i}" title="Entfernen">${icon('x')}</button></td></tr>`).join('');
          const n = ks.lines.length;
          $('#kkToSign', body).disabled = !n;
          $('#kkCount', body).textContent = n === 1 ? '1 Position' : `${n} Positionen`;
          $('#kkEmpty', body).hidden = n > 0;
          $('#kkTable', body).hidden = n === 0;
        };
        const askQty = (m) => SR.modal({
          title: m.name, subtitle: `Auf Lager: ${SR.num(m.quantity)} ${esc(m.unit)}`, direct: true, submit: 'Menge übernehmen',
          body: fld('kcq', 'q', `Menge (${esc(m.unit)})`, '1', 'type="number" min="0.001" step="any" required'),
          onSubmit: async (v) => {
            const q = Number(String(v.q).replace(',', '.'));
            if (!(q > 0)) throw 'Bitte eine Menge größer 0 eingeben.';
            if (q > m.quantity + 1e-9) throw `Nur noch ${SR.num(m.quantity)} ${m.unit} auf Lager.`;
            const old = ks.lines.find((l) => !l.device && l.materialId === m.id);
            if (old) old.quantity = q; else ks.lines.push({ materialId: m.id, name: m.name, unit: m.unit, quantity: q });
            paint(); msg(`${SR.num(q)} ${m.unit} ${m.name}`, true);
            setTimeout(() => { const i = $('#kkMatIn', body); if (i) i.focus(); }, 250);
          },
        });
        $('#kkTbody', body).onclick = (e) => { const b = e.target.closest('[data-kdrop]'); if (b) { ks.lines.splice(Number(b.dataset.kdrop), 1); paint(); $('#kkMatIn', body).focus(); } };
        $('#kkEditDet', body).onclick = () => { ks.step = 'details'; render(); };
        $('#kkAbort', body).onclick = () => { reset(); render(); };
        $('#kkToSign', body).onclick = () => { if (ks.lines.length) { ks.step = 'sign'; render(); } };
        const inp = $('#kkMatIn', body);
        inp.addEventListener('keydown', async (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const raw = inp.value.trim(); inp.value = '';
          if (!raw) return;
          const k = key(raw);
          if (/^SRM[0-9A-F]{16}$/.test(k)) {
            const m = (G.mats || []).find((x) => x.qrCode === k);
            if (m) {
              if (m.devices) return msg('Bitte das Etikett des Einzelgeräts scannen.', false);
              return askQty(m);
            }
          }
          let d = null;
          try { d = await call('scan_device', { code: raw }); } catch (err) {
            const m = (G.mats || []).find((x) => key(x.name) === k && !x.devices);
            if (m) return askQty(m);
            return msg(String(err), false);
          }
          if (ks.lines.some((l) => l.device && l.device.id === d.id)) return msg(`${d.code} wurde bereits gescannt.`, false);
          const st = (G.DST[d.status] || {}).label || d.status;
          if (d.status !== 'available') return msg(`${d.code} nicht verfügbar: ${st}${d.holderName ? ` (${d.holderName})` : ''}.`, false);
          const t = G.tuev(d);
          if (t.k === 'over') return msg(`${d.code} gesperrt: TÜV ${t.text}.`, false);
          ks.lines.push({ device: d, materialId: d.materialId });
          paint();
          msg(`${d.code} · ${d.materialName}${t.k === 'soon' ? ` – TÜV ${t.text}` : ''}`, true);
        });
        paint();
        inp.focus();
      } else if (ks.step === 'sign') {
        const r = ks.recipient;
        const idemKey = (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        body.innerHTML = `<section class="panel kiosk-panel kiosk-sign-panel">
          <div class="kiosk-firm-banner">
            <div><span class="kicker">Übergabe bestätigen</span><h2>${esc(r.name)}</h2>
              <div class="cell-s">Abholer: <b>${esc(ks.receiverName)}</b> · Baustellenort: <b>${esc(ks.site)}</b></div></div>
          </div>
          <div class="table-wrap"><table class="hand-list"><thead><tr><th>Geräte-ID / Artikel</th><th>Bezeichnung</th><th>Menge</th></tr></thead><tbody>
            ${ks.lines.map((l) => l.device ? `<tr><td><b class="mono">${esc(l.device.code)}</b></td><td>${esc(l.device.materialName)}</td><td>1</td></tr>`
              : `<tr><td><b>${esc(l.name)}</b></td><td>Verbrauchsmaterial</td><td>${SR.num(l.quantity)} ${esc(l.unit)}</td></tr>`).join('')}</tbody></table></div>
          <div class="form-error" id="kkSignErr" role="alert"></div>
          <div class="field"><label>E-Unterschrift (${esc(ks.receiverName)})</label>
            <canvas id="kkSig" class="sig-pad" width="900" height="260" aria-label="Unterschriftsfeld"></canvas>
            <button type="button" class="btn sm ghost" id="kkClear">Unterschrift löschen</button></div>
          <div class="kiosk-actions">
            <button type="button" class="btn" id="kkBackScan">← Zurück zum Scannen</button>
            <button type="button" class="btn primary" id="kkFinish">Unterschrift bestätigen & abschließen</button>
          </div>
        </section>`;
        const pad = window.StockroomSignature($('#kkSig', body), $('#kkClear', body));
        let busy = false;
        $('#kkBackScan', body).onclick = () => { if (!busy) { ks.step = 'scan'; render(); } };
        $('#kkFinish', body).onclick = async () => {
          if (busy) return;
          const err = $('#kkSignErr', body);
          err.classList.remove('show');
          if (pad.isEmpty()) { err.textContent = 'Bitte zuerst unterschreiben.'; err.classList.add('show'); return; }
          busy = true;
          $('#kkFinish', body).disabled = true;
          try {
            const lines = ks.lines.map((l) => (l.device ? { deviceId: l.device.id } : { materialId: l.materialId, quantity: l.quantity }));
            const b = await call('commit_handover', {
              workspaceId: state.workspaceId, requestId: null, recipientId: r.id,
              receiverName: ks.receiverName, site: ks.site, lines, signature: pad.png(), idemKey, closeRest: false,
            });
            ks.done = { number: b.number, count: b.lines.length, firm: r.name, receiverName: ks.receiverName, site: ks.site };
            ks.step = 'done';
            G.beep(true);
            await loadData();
            G.updateBadges(true);
            render();
            ks.timer = setTimeout(() => { reset(); render(); }, 4500);
          } catch (e) {
            busy = false;
            $('#kkFinish', body).disabled = false;
            err.textContent = String(e);
            err.classList.add('show');
            G.beep(false);
          }
        };
      } else if (ks.step === 'done') {
        const d = ks.done;
        body.innerHTML = `<section class="panel kiosk-card-box kiosk-done">
          <div class="kiosk-check">✓</div>
          <h1>Abholung abgeschlossen</h1>
          <p>Beleg <b class="mono">${esc(d.number)}</b> · ${d.count} Position${d.count === 1 ? '' : 'en'} gebucht für <b>${esc(d.firm)}</b></p>
          <p class="cell-s">Abholer: ${esc(d.receiverName)} · Baustelle: ${esc(d.site)}</p>
          <button type="button" class="btn primary" id="kkNext">Nächste Karte scannen</button>
        </section>`;
        $('#kkNext', body).onclick = () => { reset(); render(); };
      }
    };
    render();
  };
  SR.VIEWS.lager = { title: 'Lager-Scan', render: renderLager };

  // ───────────── Anforderungen (Vorgänge) ─────────────
  const as = (state.anf = state.anf || { f: 'open' });
  const RST = { open: ['Offen', 'fill'], done: ['Abgeschlossen', ''], rejected: ['Abgelehnt', 'line'] };
  async function renderAnf(gate) {
    const list = await call('list_material_requests');
    if (!(await gate())) return false;
    const write = SR.canWrite() && !SR.asRequest();
    const open = list.filter((r) => r.status === 'open');
    SR.setHeader(`${open.length} offen · ${list.length - open.length} abgeschlossen`,
      `${write ? `<button class="btn" id="anfFirms"><i data-icon="grid"></i>Partnerfirmen</button>` : ''}
       ${SR.isAdmin() && !SR.asRequest() ? `<button class="btn" id="anfWeb"><i data-icon="send"></i>Web-Formular</button>` : ''}
       <button class="btn primary" id="anfNew"><i data-icon="plus"></i>Anfrage erfassen</button>`);
    const rows = list.filter((r) => as.f === 'all' || (as.f === 'open' ? r.status === 'open' : r.status !== 'open'));
    view().innerHTML = `<div class="toolbar" data-reveal><div class="seg" id="anfSeg" role="group" aria-label="Filtern">
        ${[['open', 'Offen', open.length], ['closed', 'Abgeschlossen', list.length - open.length], ['all', 'Alle', list.length]]
          .map(([k, l, n]) => `<button data-f="${k}" class="${k === as.f ? 'on' : ''}" aria-pressed="${k === as.f}">${l}<span class="count">${n}</span></button>`).join('')}</div></div>
      ${rows.length ? `<div class="req-list" data-reveal>${rows.map((r) => `<article class="panel req-card">
        <div class="req-head"><div><b class="mono">${esc(r.number)}</b> · <b>${esc(r.company || 'ohne Firma')}</b>
          <div class="cell-s">${r.personName ? esc(r.personName) : 'ohne Namen'} · ${esc(r.createdAt.slice(0, 16))} · ${{ web: 'Web-Formular', portal: 'Firmen-Link', app: 'Lager-PC' }[r.source] || esc(r.source)}</div></div>
          <span class="badge ${RST[r.status][1]}">${RST[r.status][0]}</span></div>
        <div class="req-items">${r.items.map((i) => `<span class="want ${i.issued >= i.count ? 'done' : ''}">${SR.num(i.issued)} von ${i.count} ${esc(i.name)}</span>`).join('')}</div>
        ${r.note ? `<p class="cell-s">„${esc(r.note)}“</p>` : ''}
        ${r.status !== 'open' ? `<p class="cell-s">${r.status === 'done' ? 'Abgeschlossen' : 'Abgelehnt'} am ${G.de(r.doneAt)}${r.reason ? ` – ${esc(r.reason)}` : ''}</p>` : ''}
        ${write ? `<div class="req-foot">
          ${r.handovers ? `<button class="btn sm ghost" data-anf="belege" data-id="${r.id}">${r.handovers} Beleg${r.handovers === 1 ? '' : 'e'}</button>` : ''}
          ${r.hasSignature ? `<button class="btn sm ghost" data-anf="sig" data-id="${r.id}">Unterschrift (Anfrage)</button>` : ''}
          ${r.status === 'open' ? `<button class="btn sm" data-anf="close" data-id="${r.id}">${r.handovers ? 'Rest entfällt' : 'Ablehnen'}</button>
          <button class="btn sm primary" data-anf="issue" data-id="${r.id}">${icon('qr', 'sm')}Ausgeben</button>` : ''}</div>` : ''}
      </article>`).join('')}</div>`
      : `<div class="panel empty" data-reveal><div class="big">00</div><h3>${as.f === 'open' ? 'Keine offenen Vorgänge' : 'Nichts gefunden'}</h3>
          <p>Partnerfirmen fragen über ihren Link an und bekommen eine Vorgangsnummer mit Abhol-Barcode. Das Lager scannt den Code, dann die Geräte, und lässt die Übergabe unterschreiben.</p></div>`}`;
    $('#anfSeg').onclick = (e) => { const b = e.target.closest('button'); if (b) { as.f = b.dataset.f; SR.refresh(); } };
    $('#anfNew').onclick = () => G.requestForm().catch(SR.fail);
    const fb = $('#anfFirms'); if (fb) fb.onclick = () => G.firmsPanel().catch(SR.fail);
    const wb = $('#anfWeb'); if (wb) wb.onclick = () => G.webPanel().catch(SR.fail);
    const rl = $('.req-list');
    if (rl) rl.onclick = async (e) => {
      const b = e.target.closest('[data-anf]'); if (!b) return;
      const r = list.find((x) => x.id === Number(b.dataset.id));
      try {
        if (b.dataset.anf === 'issue') await G.startIssue(r);
        if (b.dataset.anf === 'belege') await G.belegePanel(r);
        if (b.dataset.anf === 'close') G.closeForm(r);
        if (b.dataset.anf === 'sig') {
          const src = await call('request_signature', { id: r.id });
          SR.modal({ title: `Unterschrift zur Anfrage ${r.number}`, direct: true, hideFooter: true, body: `<img class="sig-big" src="${esc(src)}" alt="Unterschrift">` });
        }
      } catch (err) { SR.fail(err); }
    };
  }
  G.closeForm = (r) => SR.modal({
    title: r.handovers ? 'Rest entfällt' : 'Anfrage ablehnen', subtitle: esc(`${r.number} · ${r.company}`), direct: true, submit: r.handovers ? 'Vorgang abschließen' : 'Ablehnen', danger: true,
    body: fld('rj-r', 'reason', 'Grund (optional)', '', 'maxlength="200" placeholder="z. B. nicht mehr benötigt"'),
    onSubmit: async (v) => { await call('close_vorgang', { id: r.id, reason: v.reason || null }); toast(`Vorgang ${r.number} abgeschlossen`); SR.refresh(); G.updateBadges(true); },
  });
  SR.VIEWS.anforderungen = { title: 'Anforderungen', render: renderAnf };

  // Belege eines Vorgangs (Ausgaben und Rücknahmen) mit Unterschrift
  G.belegePanel = async (r) => {
    const v = await call('open_vorgang', { workspaceId: state.workspaceId, reference: r.number });
    SR.modal({
      title: `Belege zu ${r.number}`, subtitle: esc(r.company), wide: true, direct: true, hideFooter: true,
      body: v.belege.map((b) => `<div class="beleg"><div class="req-head"><div><b class="mono">${esc(b.number)}</b> · ${b.kind === 'out' ? 'Ausgabe' : 'Rücknahme'}
          <div class="cell-s">${esc(b.createdAt.slice(0, 16))} · ${esc(b.recipient || '')}${b.receiverName ? ` · abgeholt von ${esc(b.receiverName)}` : ''}${b.site ? ` · Baustelle: ${esc(b.site)}` : ''}${b.clerk ? ` · Lager: ${esc(b.clerk)}` : ''}</div></div>
          ${b.hasSignature ? `<button type="button" class="btn sm ghost" data-bsig="${b.id}">Unterschrift</button>` : ''}</div>
        <ul class="beleg-lines">${b.lines.map((l) => `<li>${l.deviceCode ? `<b class="mono">${esc(l.deviceCode)}</b> ` : ''}${esc(l.label)}${l.condition ? ` · ${esc(l.condition)}` : ''}</li>`).join('')}</ul>
        <div data-bsigbox="${b.id}"></div></div>`).join('') || '<p class="muted">Noch keine Belege.</p>',
      onOpen: (form) => form.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-bsig]'); if (!btn) return;
        try { const src = await call('beleg_signature', { id: Number(btn.dataset.bsig) }); $(`[data-bsigbox="${btn.dataset.bsig}"]`, form).innerHTML = `<img class="sig-big" src="${esc(src)}" alt="Unterschrift">`; btn.remove(); }
        catch (err) { SR.fail(err); }
      }),
    });
  };

  // Firmen-Ausweiskarten drucken (Scheckkartenformat 85,6 × 54 mm)
  // Layout: oben links Firma/Name + darunter groß Name · oben rechts Stockroom-Logo · darunter QR-Code · unten links Name + Partner-Code
  async function printFirmCards(firms) {
    const valid = firms.filter((f) => (f.cardId || f.portalCode || '').trim());
    if (!valid.length) return toast('Keine Karten-ID zum Drucken vorhanden.', { err: true });
    const codes = valid.map((f) => (f.cardId || f.portalCode).trim());
    const [svgs, logoSrc] = await Promise.all([
      call('qr_svgs', { texts: codes }),
      loadAssetDataUrl('assets/logo-icon.png'),
    ]);
    const wsName = ((state.workspaces || []).find((w) => w.id === state.workspaceId) || {}).name || 'LAGER-AUSWEISKARTE';
    const box = document.createElement('div');
    box.id = 'printCards';
    box.innerHTML = valid.map((f, i) => {
      const partnerCode = (f.portalCode || '').trim();
      const cardId = (f.cardId || '').trim();
      return `<article class="firm-card">
        <div class="fc-left">
          <div class="fc-top-left">
            <span class="fc-ws">${esc(wsName)}</span>
            <b class="fc-name">${esc(f.name)}</b>
          </div>
          <div class="fc-bottom-left">
            <span class="fc-sub-name">${esc(f.name)}</span>
            ${partnerCode ? `<span class="fc-code mono">Partner-Code: <b>${esc(partnerCode)}</b></span>` : ''}
            ${cardId && cardId !== partnerCode ? `<span class="fc-code mono">Karten-ID: <b>${esc(cardId)}</b></span>` : ''}
          </div>
        </div>
        <div class="fc-right">
          <div class="fc-brand">
            <img class="fc-logo-icon" src="${logoSrc}" alt="Stockroom" />
            <span class="fc-wordmark">STOCKROOM</span>
          </div>
          <div class="fc-barcode">${svgs[i]}<span class="fc-barcode-txt mono">${esc(codes[i])}</span></div>
        </div>
      </article>`;
    }).join('');
    document.getElementById('printCards')?.remove();
    document.body.appendChild(box);
    document.body.classList.add('printing-cards');
    await waitPrintImages(box);
    const done = () => {
      box.remove();
      if (!document.getElementById('printCards')) document.body.classList.remove('printing-cards');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    try { window.print(); } catch (e) { done(); throw e; }
  }

  // Partnerfirmen: Name, Karten-ID, eigener Link-Code (jede Firma sieht nur ihre Vorgänge)
  G.firmsPanel = async () => {
    const firms = await call('list_firms', { workspaceId: state.workspaceId });
    SR.modal({
      title: 'Partnerfirmen', wide: true, direct: true, submit: 'Firma hinzufügen',
      subtitle: 'Jede Firma fragt mit ihrem eigenen Code an und sieht nur ihre eigenen Vorgänge.',
      body: `<div class="table-wrap"><table><thead><tr><th>Firma</th><th>Link-Code</th><th>Offen</th><th>Geräte draußen</th><th></th></tr></thead><tbody>
        ${firms.map((f) => `<tr><td><b>${esc(f.name)}</b>${f.cardId ? `<div class="cell-s mono">${esc(f.cardId)}</div>` : ''}</td><td class="mono">${esc(f.portalCode)}</td>
          <td>${f.openRequests}</td><td>${f.devicesOut}</td><td class="actions"><button type="button" class="btn sm" data-fcard="${f.id}">Karte drucken</button><button type="button" class="btn sm ghost" data-fcode="${f.id}">Neuer Code</button></td></tr>`).join('')
          || '<tr><td colspan="5"><div class="empty-sm">Noch keine Partnerfirma.</div></td></tr>'}</tbody></table></div>
        ${firms.length > 1 ? '<div class="label-tools"><button type="button" class="btn sm" id="firmsPrintAll">Alle Firmenkarten drucken</button></div>' : ''}
        <div class="grid2">${fld('fm-n', 'name', 'Neue Partnerfirma', '', 'maxlength="120" placeholder="z. B. Firma A GmbH"')}${fld('fm-c', 'cardId', 'Karten-ID (optional)', '', 'maxlength="40" placeholder="z. B. FA-0001"')}</div>`,
      onOpen: (form) => {
        const allBtn = $('#firmsPrintAll', form);
        if (allBtn) allBtn.onclick = () => printFirmCards(firms).catch(SR.fail);
        form.addEventListener('click', async (e) => {
          const pc = e.target.closest('[data-fcard]');
          if (pc) {
            const f = firms.find((x) => x.id === Number(pc.dataset.fcard));
            if (f) printFirmCards([f]).catch(SR.fail);
            return;
          }
          const b = e.target.closest('[data-fcode]'); if (!b) return;
          if (!(await SR.confirmDialog('Neuen Code erzeugen?', 'Der bisherige Code dieser Firma wird sofort ungültig.', 'Neuer Code'))) return;
          try { const c = await call('firm_new_code', { id: Number(b.dataset.fcode) }); b.closest('tr').children[1].textContent = c; } catch (err) { SR.fail(err); }
        });
      },
      onSubmit: async (v) => {
        if (!v.name.trim()) throw 'Bitte den Namen der Firma eingeben.';
        await call('save_firm', { workspaceId: state.workspaceId, id: null, name: v.name, cardId: v.cardId });
        toast(`Partnerfirma ${v.name.trim()} angelegt`);
        setTimeout(() => G.firmsPanel().catch(SR.fail), 350);
      },
    });
  };

  // Anfrage über den Code einer Partnerfirma (Lager-Tablet/Kiosk). Name + Unterschrift freiwillig.
  G.requestForm = async () => {
    const firms = SR.canWrite() ? await call('list_firms', { workspaceId: state.workspaceId }) : [];
    let info = null, pad;
    const row = () => `<div class="rq-row"><select aria-label="Material"><option value="">— Material wählen —</option>
      ${info.materials.map(([id, name, unit]) => `<option value="${id}">${esc(name)} (${esc(unit)})</option>`).join('')}</select>
      <input type="number" min="1" max="999" value="1" aria-label="Wunschmenge"><button type="button" class="icon-btn" data-rqdel title="Entfernen">${icon('x')}</button></div>`;
    SR.modal({
      title: 'Material anfragen', subtitle: 'Die Anfrage reserviert nichts – das Lager gibt danach per Scan aus.', direct: true, wide: true, submit: 'Anfrage absenden',
      body: `${firms.length ? `<div class="field"><label for="rq-f">Firma</label><select id="rq-f"><option value="">— Firma wählen —</option>
          ${firms.map((f) => `<option value="${esc(f.portalCode)}">${esc(f.name)}</option>`).join('')}</select></div>`
        : fld('rq-code', 'code', 'Code Ihrer Firma (vom Aushang)', '', 'autocomplete="off" placeholder="P-…"')}
        <div id="rqBody" class="muted">Bitte zuerst die Firma wählen.</div>`,
      onOpen: (form) => {
        const load = async (code) => {
          const body = $('#rqBody', form);
          if (!code) { info = null; body.innerHTML = 'Bitte zuerst die Firma wählen.'; return; }
          try { info = await call('portal_info', { code }); } catch (e) { info = null; body.textContent = String(e); return; }
          info.code = code;
          body.classList.remove('muted');
          body.innerHTML = `<p>Anfrage für <b>${esc(info.firm)}</b></p>
            <div class="field"><label>Was wird gebraucht? (Wunschmenge)</label><div id="rqRows">${row()}</div>
              <button type="button" class="btn sm ghost" id="rqAdd">${icon('plus', 'sm')}Weitere Position</button></div>
            ${fld('rq-name', 'personName', 'Name (freiwillig)', '', 'maxlength="120" autocomplete="off"')}
            ${fld('rq-note', 'note', 'Bemerkung (freiwillig)', '', 'maxlength="300" placeholder="z. B. Baustelle, ab wann"')}
            <div class="field"><label>Unterschrift zur Anfrage (freiwillig)</label><canvas id="rqSig" class="sig-pad" width="900" height="260" aria-label="Unterschriftsfeld"></canvas>
              <button type="button" class="btn sm ghost" id="rqClear">Unterschrift löschen</button></div>`;
          pad = window.StockroomSignature($('#rqSig', form), $('#rqClear', form));
          $('#rqAdd', form).onclick = () => $('#rqRows', form).insertAdjacentHTML('beforeend', row());
          $('#rqRows', form).onclick = (e) => { const d = e.target.closest('[data-rqdel]'); if (d && $$('.rq-row', form).length > 1) d.parentElement.remove(); };
        };
        const sel = $('#rq-f', form); if (sel) sel.onchange = () => load(sel.value);
        const inp = $('#rq-code', form); if (inp) inp.onchange = () => load(inp.value.trim());
      },
      onSubmit: async (v, form) => {
        if (!info) throw 'Bitte zuerst die Firma wählen.';
        const items = $$('.rq-row', form).map((r) => ({ materialId: Number($('select', r).value), name: '', count: Math.max(1, Math.floor(Number($('input', r).value) || 0)) })).filter((i) => i.materialId);
        if (!items.length) throw 'Bitte mindestens ein Material auswählen.';
        const res = await call('portal_submit', { code: info.code, items, personName: v.personName, note: v.note, signature: pad.isEmpty() ? null : pad.png() });
        if (state.view === 'anforderungen') SR.refresh();
        G.updateBadges(true);
        setTimeout(() => G.pickupCard(info.firm, res), 300);
      },
    });
  };
  // Vorgangsnummer + Abhol-QR-Code anzeigen (zum Abfotografieren oder Drucken)
  G.pickupCard = async (firm, res) => {
    const [svg] = await call('qr_svgs', { texts: [res.pickupCode] });
    SR.modal({
      title: 'Anfrage angekommen', direct: true, submit: 'Fertig',
      body: `<div class="pickup"><div class="pickup-barcode">${svg}<span class="mono">${esc(res.pickupCode)}</span></div><div class="pickup-info"><img class="pickup-logo" src="assets/logo-card.png" alt="Stockroom"><p>Firma <b>${esc(firm)}</b></p>
        <p>Vorgangsnummer<br><b class="mono big-num">${esc(res.number)}</b></p><p>Abholcode<br><b class="mono">${esc(res.pickupCode)}</b></p>
        <p class="cell-s">Diesen Barcode bei der Abholung im Lager zeigen (Foto genügt).</p></div></div>`,
    });
  };

  // ───────────── Web-Formular (eigene Website, z. B. IONOS) ─────────────
  G.webPanel = async () => {
    const cfg = await call('web_config');
    const wsOpts = state.workspaces.map((w) => `<option value="${w.id}" ${w.id === (cfg.workspaceId || state.workspaceId) ? 'selected' : ''}>${esc(w.name)}</option>`).join('');
    SR.modal({
      title: 'Web-Formular', direct: true, wide: true, submit: 'Speichern',
      subtitle: 'Arbeiter fordern Material am Handy an – über Ihre eigene Website (Webspace mit PHP 8.1+).',
      body: `<ol class="steps">
          <li><b>Ordner erzeugen.</b> Die App zeigt den Speicherort nach dem Export an.
            <div class="inline">${fld('wb-title', 'title', 'Überschrift im Formular', 'Materialanforderung', 'maxlength="80"')}
            <button type="button" class="btn sm" id="webExport">Ordner erzeugen</button></div><div id="webOut" class="cell-s"></div></li>
          <li><b>Hochladen.</b> Den ganzen Ordner per FTP/SFTP auf den Webspace laden, z. B. nach <span class="mono">/anforderung/</span>.</li>
          <li><b>Adresse eintragen und speichern.</b> Danach holt die App neue Anforderungen alle 3 Minuten ab, solange sie läuft.</li></ol>
        <div class="grid2">${fld('wb-url', 'url', 'Adresse des Formulars', cfg.url, 'placeholder="https://ihre-firma.de/anforderung"')}
          <div class="field"><label for="wb-ws">Anforderungen landen in</label><select id="wb-ws" name="ws">${wsOpts}</select></div></div>
        <p id="webCode">${cfg.accessCode ? `Zugangscode für das Formular: <b class="mono">${esc(cfg.accessCode)}</b> – im Lager aushängen, nicht öffentlich posten.` : 'Der Zugangscode entsteht beim ersten „Ordner erzeugen“.'}</p>
        <p class="cell-s">Zuletzt abgerufen: <span id="webLast">${esc(cfg.lastSync || 'noch nie')}</span>
          <button type="button" class="btn sm" id="webSync">Jetzt abrufen</button></p>
        <p class="cell-s">Namen und Unterschriften liegen nur bis zum Abruf auf dem Webspace und werden danach dort gelöscht.</p>`,
      onOpen: (form) => {
        $('#webExport', form).onclick = async () => {
          try {
            const dir = await call('web_export', { title: $('#wb-title', form).value });
            const c = await call('web_config');
            $('#webOut', form).innerHTML = `Erzeugt in <span class="mono">${esc(dir)}</span>. Nach jedem neuen Erzeugen bitte erneut hochladen.`;
            $('#webCode', form).innerHTML = `Zugangscode für das Formular: <b class="mono">${esc(c.accessCode)}</b> – im Lager aushängen, nicht öffentlich posten.`;
          } catch (e) { SR.fail(e); }
        };
        $('#webSync', form).onclick = async () => {
          try {
            if ($('#wb-url', form).value.trim()) await call('web_set', { url: $('#wb-url', form).value, workspaceId: Number($('#wb-ws', form).value) });
            const r = await call('web_sync');
            const c = await call('web_config');
            $('#webLast', form).textContent = c.lastSync;
            toast(r.fetched ? `${r.fetched} neue Anforderung${r.fetched === 1 ? '' : 'en'} abgeholt` : 'Verbunden – keine neuen Anforderungen');
            if (r.failed.length) toast(`Nicht übernommen: ${r.failed.join('; ')}`, { err: true });
            G.autoSync(); G.updateBadges(true);
          } catch (e) { SR.fail(e); }
        };
      },
      onSubmit: async (v) => {
        await call('web_set', { url: v.url, workspaceId: Number(v.ws) });
        toast('Web-Formular gespeichert');
        G.autoSync();
      },
    });
  };
  let syncTimer = null;
  G.autoSync = () => {
    if (syncTimer) return;
    syncTimer = setInterval(async () => {
      if (!state.user || window.api.isRemote() || !SR.canWrite()) return;
      try {
        const r = await window.api.call('web_sync');
        if (r.fetched) {
          toast(`${r.fetched} neue Anforderung${r.fetched === 1 ? '' : 'en'} aus dem Web-Formular`);
          G.updateBadges(true);
          if (state.view === 'anforderungen') SR.refresh();
        }
      } catch (e) {
        if (/nicht eingerichtet/.test(String(e))) { clearInterval(syncTimer); syncTimer = null; }
      }
    }, 180000);
  };

  // ───────────── Zähler in der Navigation ─────────────
  let badgeAt = 0;
  G.updateBadges = async (force) => {
    if (!state.user || !state.workspaceId || (!force && Date.now() - badgeAt < 4000)) return;
    badgeAt = Date.now();
    try {
      const ws = state.workspaceId;
      const [reqs, devs] = await Promise.all([window.api.call('list_material_requests', { workspaceId: ws, openOnly: true }), window.api.call('list_devices', { workspaceId: ws })]);
      const set = (id, n, title) => { const b = $(id); if (b) { b.hidden = !n; b.textContent = n; b.title = title; } };
      set('#anfBadge', reqs.length, `${reqs.length} offene Anforderungen`);
      const over = devs.filter((d) => d.status !== 'retired' && G.tuev(d).k === 'over').length;
      set('#tuevBadge', over, `${over} Geräte mit abgelaufenem TÜV`);
    } catch (_) { /* nicht kritisch */ }
  };
  Object.values(SR.VIEWS).forEach((v) => {
    const r = v.render;
    v.render = async (gate) => { const out = await r(gate); G.updateBadges(); return out; };
  });
  G.autoSync();
};
