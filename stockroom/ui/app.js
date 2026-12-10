(function () {
  'use strict';
  const M = window.Motion, C = window.Charts;

  // ───────────── Hilfsfunktionen ─────────────
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const EPS = 1e-9;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NF = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });
  const num = (v) => NF.format(Math.round(v * 1000) / 1000);
  const qty = (v, u) => `<span class="num">${num(v)}</span> ${esc(u)}`;
  const parseDate = (s) => new Date(String(s).replace(' ', 'T'));
  const initials = (n) => n.trim().split(/\s+/).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';
  const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
  const secs = (ms) => `${(ms / 1000).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} s`;
  const dmy = (d) => d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  function ago(s) {
    const d = parseDate(s), sec = (Date.now() - d) / 1000;
    if (sec < 60) return 'gerade eben';
    if (sec < 3600) return `vor ${Math.floor(sec / 60)} Min.`;
    if (sec < 86400) return `vor ${Math.floor(sec / 3600)} Std.`;
    if (sec < 7 * 86400) { const n = Math.floor(sec / 86400); return `vor ${n} ${n === 1 ? 'Tag' : 'Tagen'}`; }
    return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function since(s) {
    const ms = Date.now() - parseDate(s), h = ms / 3.6e6;
    if (h < 1) return `seit ${Math.max(1, Math.round(ms / 60000))} Min.`;
    if (h < 24) return `seit ${Math.round(h)} Std.`;
    const d = Math.round(h / 24); return `seit ${d} ${d === 1 ? 'Tag' : 'Tagen'}`;
  }
  const fullDate = (s) => parseDate(s).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  const clock = (s) => parseDate(s).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  // Deutsche und englische Schreibweise: „1,5“ „1.234,5“ „1.000“ „2.5“ „12 Stk“ → Zahl
  function toNum(v) {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    let s = String(v == null ? '' : v).trim().replace(/[\s ']/g, '');
    const m = s.match(/^-?[\d.,]+/); if (!m) return NaN;
    s = m[0];
    if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (s.includes(',')) s = /^-?\d{1,3}(,\d{3}){2,}$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    return s === '' || s === '-' ? NaN : Number(s);
  }

  // ───────────── Icons ─────────────
  const ICONS = {
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    play: '<circle cx="12" cy="12" r="10"/><path d="m10 8 6 4-6 4Z"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    send: '<path d="M5 12h14"/><path d="m13 5 7 7-7 7"/>',
    plusCircle: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/><path d="M12 8v8"/>',
    sliders: '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/>',
    flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14 0-5.5 3-7 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    chevrons: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>',
    minus: '<path d="M5 12h14"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    userx: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m17 8 5 5"/><path d="m22 8-5 5"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
    printer: '<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v7H6z"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/><path d="M21 14v.01"/><path d="M17 21h4v-4"/>',
  };
  const icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
  const hydrateIcons = (root = document) => $$('i[data-icon]', root).forEach((el) => (el.outerHTML = icon(el.dataset.icon)));
  const labelIconButtons = (root = document) => $$('button[title]:not([aria-label])', root).forEach((b) => b.setAttribute('aria-label', b.title));

  // ───────────── Tooltip ─────────────
  const tip = $('#tip');
  let tipEl = null;
  function placeTip(x, y) {
    const r = tip.getBoundingClientRect();
    let left = x + 14, top = y - r.height - 12;
    if (left + r.width > innerWidth - 8) left = x - r.width - 14;
    if (top < 8) top = y + 18;
    tip.style.left = `${left}px`; tip.style.top = `${top}px`;
  }
  document.addEventListener('pointermove', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (!t || !t.dataset.tip) { if (tipEl) { tip.classList.remove('on'); tipEl = null; } return; }
    if (t !== tipEl) { tipEl = t; tip.textContent = t.dataset.tip; tip.classList.add('on'); }
    placeTip(e.clientX, e.clientY);
  });
  document.addEventListener('focusin', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (!t || !t.dataset.tip) return;
    const r = t.getBoundingClientRect();
    tipEl = t; tip.textContent = t.dataset.tip; tip.classList.add('on'); placeTip(r.left + r.width / 2, r.top);
  });
  document.addEventListener('focusout', () => { tip.classList.remove('on'); tipEl = null; });

  // ───────────── Ladebalken mit Zeit für jeden Backend-Aufruf ─────────────
  let inflight = 0, loadStart = 0, loadTimer = 0, loadTween = null, showTimer = 0;
  function loaderStart() {
    if (inflight++ > 0) return;
    loadStart = performance.now();
    showTimer = setTimeout(() => {
      $('#loader').classList.add('on'); $('#loaderTime').classList.add('on');
      if (loadTween) loadTween();
      loadTween = M.tween({ from: 0, to: 0.9, duration: 4000, easing: M.ease.outCubic, update: (v) => ($('#loaderBar').style.transform = `scaleX(${v})`) });
      loadTimer = setInterval(() => ($('#loaderTime').textContent = secs(performance.now() - loadStart)), 50);
    }, 140);
  }
  function loaderEnd() {
    if (--inflight > 0) return;
    clearTimeout(showTimer); clearInterval(loadTimer);
    if (!$('#loader').classList.contains('on')) return;
    if (loadTween) loadTween();
    $('#loaderTime').textContent = secs(performance.now() - loadStart);
    $('#loaderBar').style.transform = 'scaleX(1)';
    setTimeout(() => { $('#loader').classList.remove('on'); $('#loaderTime').classList.remove('on'); $('#loaderBar').style.transform = 'scaleX(0)'; }, 400);
  }

  // ───────────── Toasts ─────────────
  function toast(msg, { err = false, ms = null } = {}) {
    const el = document.createElement('div');
    el.className = 'toast' + (err ? ' err' : '');
    el.innerHTML = `${icon(err ? 'x' : 'check', 'sm')}<span>${esc(msg)}</span>${ms != null ? `<span class="t-time">${secs(ms)}</span>` : ''}`;
    $('#toasts').appendChild(el);
    M.animate(el, [{ opacity: 0, transform: 'translateY(16px) scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 500 });
    setTimeout(async () => {
      await M.animate(el, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(8px)' }], { duration: 220, easing: M.IN });
      el.remove();
    }, err ? 5000 : 3000);
  }
  // Markiert „als Anfrage gesendet“ (kein Fehler, nur Abbruch des normalen Ablaufs)
  const REQUEST_SENT = { requestSent: true, toString: () => 'Anfrage gesendet' };
  const fail = (e) => { if (e !== REQUEST_SENT) toast(String(e), { err: true }); };

  // ───────────── Modal ─────────────
  function modal({ title, subtitle = '', body, submit = 'Speichern', danger = false, wide = false, hideFooter = false, onSubmit, onOpen, direct = false }) {
    // Mitarbeiter-Konten: Formulare erzeugen eine Anfrage an die Administratoren
    if (!direct && asRequest()) { submit = 'Anfrage senden'; danger = false; }
    const root = $('#modal-root');
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <form class="modal ${wide ? 'wide' : ''}" novalidate autocomplete="off">
        <div class="modal-head">
          <div><h2>${esc(title)}</h2>${subtitle ? `<p>${subtitle}</p>` : ''}</div>
          <button type="button" class="icon-btn" data-close aria-label="Schließen">${icon('x')}</button>
        </div>
        <div class="modal-body"><div class="form-error" role="alert"></div>${body}</div>
        ${hideFooter ? '' : `<div class="modal-foot">
          <button type="button" class="btn ghost" data-close>Abbrechen</button>
          <button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(submit)}</button>
        </div>`}
      </form>`;
    root.appendChild(overlay);
    const form = $('form', overlay), errBox = $('.form-error', overlay);
    M.animate(overlay, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
    M.animate(form, [{ opacity: 0, transform: 'translateY(24px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 560 });

    let closed = false;
    const close = async () => {
      if (closed) return; closed = true;
      document.removeEventListener('keydown', onKey);
      M.animate(form, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(10px) scale(.98)' }], { duration: 170, easing: M.IN });
      await M.animate(overlay, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: M.IN });
      overlay.remove();
    };
    const onKey = (e) => { if (e.key === 'Escape' && root.lastElementChild === overlay) close(); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    $$('[data-close]', overlay).forEach((b) => b.addEventListener('click', close));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!onSubmit) return close();
      const btn = $('button[type=submit]', form);
      const data = Object.fromEntries(new FormData(form).entries());
      errBox.classList.remove('show');
      if (btn) btn.disabled = true;
      try {
        const keep = await onSubmit(data, form);
        if (!keep) close();
      } catch (err) {
        if (err === REQUEST_SENT) { close(); return; }
        errBox.textContent = String(err);
        errBox.classList.add('show');
        M.animate(errBox, [{ transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 360 });
      } finally { if (btn) btn.disabled = false; }
    });
    if (onOpen) onOpen(form, close);
    labelIconButtons(form);
    const first = $('input:not([type=hidden]):not([readonly]):not([type=checkbox]), select, textarea', form);
    if (first) setTimeout(() => first.focus(), 60);
    return { close, form, isOpen: () => !closed };
  }
  const confirmDialog = (title, message, submit = 'Löschen') => new Promise((resolve) => {
    let ok = false;
    const m = modal({ title, body: `<p class="muted" style="margin-bottom:10px">${message}</p>`, submit, danger: true, onSubmit: () => { ok = true; } });
    const iv = setInterval(() => { if (!m.form.isConnected) { clearInterval(iv); resolve(ok); } }, 80);
  });

  // ───────────── Status, Reichweite, Fortschritt ─────────────
  function stockStatus(m) {
    if (m.quantity <= EPS) return { cls: 'fill', label: 'Leer' };
    if (m.minStock > 0 && m.quantity <= m.minStock) return { cls: 'line', label: 'Niedrig' };
    return { cls: '', label: 'OK' };
  }
  function stockMeter(m) {
    const target = m.minStock > 0 ? m.minStock * 2.5 : Math.max(m.quantity, 1);
    const pct = Math.min(100, (m.quantity / target) * 100);
    const low = m.minStock > 0 && m.quantity <= m.minStock;
    return `<div class="meter"><i class="grow-x ${low ? 'hatch' : ''}" style="width:${pct}%"></i></div>`;
  }
  function reach(m) {
    if (m.quantity <= EPS) return { label: 'leer', sub: 'nachbestellen', pct: 0, days: 0 };
    if (!(m.dailyUse > EPS)) return { label: '—', sub: 'keine Entnahmen', pct: 100, days: null };
    const d = m.quantity / m.dailyUse;
    const label = d < 1 ? '< 1 Tag' : d > 365 ? '> 1 Jahr' : `≈ ${Math.round(d)} ${Math.round(d) === 1 ? 'Tag' : 'Tage'}`;
    const sub = d > 365 ? `Ø ${num(m.dailyUse)} ${m.unit}/Tag` : `leer ca. ${dmy(new Date(Date.now() + d * 864e5))}`;
    return { label, sub, pct: Math.min(100, (d / 60) * 100), days: d };
  }
  const metric = (big, small, pct, hatch = false) => `<div class="metric"><div class="metric-top"><b>${big}</b><span>${small}</span></div>
    <div class="meter"><i class="grow-x ${hatch ? 'hatch' : ''}" style="width:${Math.max(0, Math.min(100, pct))}%"></i></div></div>`;

  // ───────────── Zustand & Routing ─────────────
  const state = { view: 'dashboard', workspaceId: null, workspaces: [], materials: [], workers: [], series: 'assign',
    matFilter: 'all', matQuery: '', matCategory: '', workerQuery: '', asgFilter: 'open', asgQuery: '' };
  const view = $('#view');
  const WS_CMDS = new Set(['get_dashboard', 'get_stats', 'list_materials', 'list_workers', 'list_assignments', 'list_movements']);
  async function call(cmd, args = {}) {
    if (WS_CMDS.has(cmd)) args = { workspaceId: state.workspaceId, ...args };
    if ((cmd === 'save_material' || cmd === 'save_worker') && args.input) args.input.workspaceId = state.workspaceId;
    loaderStart();
    try {
      // Mitarbeiter-Konten ändern nichts direkt: daraus wird eine Anfrage an die Administratoren.
      // Am Mitarbeiter-PC (Netzwerk) gilt das für jede Rolle: der Admin-PC nimmt dort nur Anfragen an.
      if (WRITE_CMDS.has(cmd) && asRequest()) {
        const summary = await api.call('submit_request', { command: cmd, payload: args });
        toast(`Anfrage gesendet: ${summary}`);
        updateReqBadge();
        throw REQUEST_SENT;
      }
      return await api.call(cmd, args);
    } finally { loaderEnd(); }
  }
  const WRITE_CMDS = new Set(['assign_material', 'return_assignment', 'consume_assignment', 'confirm_received', 'restock_material', 'correct_stock',
    'save_material', 'delete_material', 'save_worker', 'delete_worker', 'set_worker_status', 'save_catalog_item', 'delete_catalog_item',
    'dismiss_worker', 'rehire_worker', 'import_materials']);
  const asRequest = () => !!state.user && (state.user.role === 'viewer' || api.isRemote());
  const currentWs = () => state.workspaces.find((w) => w.id === state.workspaceId);

  const VIEWS = {
    dashboard: { title: 'Übersicht', render: renderDashboard },
    materials: { title: 'Material', render: renderMaterials },
    workers: { title: 'Mitarbeiter', render: renderWorkers },
    worktree: { title: 'Worktree', render: renderWorktree },
    assignments: { title: 'Ausgaben', render: renderAssignments },
    stats: { title: 'Statistik', render: renderStats },
    activity: { title: 'Verlauf', render: renderActivity },
    users: { title: 'Benutzer', render: renderUsers },
    requests: { title: 'Anfragen', render: renderRequests },
  };

  function moveNavIndicator() {
    const a = $('.nav-item.active'), ind = $('#navInd');
    if (!a) return;
    ind.style.height = `${a.offsetHeight - 16}px`;
    ind.style.transform = `translateY(${a.offsetTop + 8}px)`;
  }

  function go(name) {
    const changed = state.view !== name;
    state.view = name;
    $$('.nav-item[data-view]').forEach((b) => {
      const on = b.dataset.view === name;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    moveNavIndicator();
    const t = $('#title');
    if (changed || t.textContent !== VIEWS[name].title) {
      t.textContent = VIEWS[name].title;
      M.animate(t, [{ opacity: 0, transform: 'translateY(12px)', filter: 'blur(4px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 700 });
    }
    return refresh({ soft: false });
  }

  let renderSeq = 0;
  async function refresh({ soft = true } = {}) {
    const seq = ++renderSeq;
    const leaving = soft ? Promise.resolve() : M.leave(view);
    const gate = async () => { await leaving; return seq === renderSeq; };
    try {
      const painted = await VIEWS[state.view].render(gate);
      if (painted === false || seq !== renderSeq) return;
      hydrateIcons(view); labelIconButtons(view);
      if (!soft) { view.scrollTop = 0; M.animate(view, [{ opacity: 0 }, { opacity: 1 }], { duration: 250 }); }
      else view.style.opacity = '';
      M.reveal(view, { soft });
      updateBadge();
    } catch (err) {
      if (seq !== renderSeq) return;
      view.style.opacity = '';
      view.innerHTML = `<div class="panel empty"><div class="big">!</div><h3>Etwas ist schiefgelaufen</h3><p>${esc(err)}</p></div>`;
    }
  }

  async function updateBadge() {
    try {
      const d = await api.call('get_dashboard', { workspaceId: state.workspaceId });
      const b = $('#lowBadge');
      b.hidden = d.lowStockCount === 0;
      b.textContent = d.lowStockCount;
      b.title = `${plural(d.lowStockCount, 'Material', 'Materialien')} mit niedrigem Bestand`;
    } catch (_) { /* nicht kritisch */ }
  }

  function setHeader(kicker, actions) {
    $('#kicker').textContent = kicker;
    $('#actions').innerHTML = actions || '';
    hydrateIcons($('#actions'));
  }
  const today = () => new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const loadMaterials = async () => (state.materials = await call('list_materials'));
  const loadWorkers = async () => (state.workers = await call('list_workers'));

  // ───────────── Verlauf-Texte ─────────────
  const KIND_ICON = { assign: 'send', received: 'check', restock: 'plusCircle', create: 'box', return: 'undo', used: 'flame', adjust: 'sliders', delete: 'trash' };
  // Mitarbeiter-Status
  const WSTATUS = { available: { label: 'Verfügbar', cls: '' }, working: { label: 'Im Einsatz', cls: 'fill' }, absent: { label: 'Abwesend', cls: 'line' } };
  const wStatus = (w) => WSTATUS[w.status] || WSTATUS.available;
  const statusBadge = (w) => `<span class="badge ${wStatus(w).cls}">${wStatus(w).label}</span>`;
  const statusSwitch = (w) => `<div class="seg seg-sm" role="group" aria-label="Status von ${esc(w.name)}">${Object.entries(WSTATUS).map(([k, s]) =>
    `<button type="button" class="${(w.status || 'available') === k ? 'on' : ''}" data-action="status" data-id="${w.id}" data-s="${k}" aria-pressed="${(w.status || 'available') === k}">${s.label}</button>`).join('')}</div>`;
  const statusLine = (w) => `${statusBadge(w)}${w.statusNote ? ` <span class="cat">${esc(w.statusNote)}</span>` : ''}${w.statusSince && w.status !== 'available' ? ` <span class="cat">· ${since(w.statusSince)}</span>` : ''}`;
  function describe(m) {
    const q = `<b>${qty(Math.abs(m.quantity), m.unit)}</b>`, mat = `<b>${esc(m.materialName)}</b>`, w = `<b>${esc(m.workerName || '')}</b>`;
    switch (m.kind) {
      case 'assign': return `${q} ${mat} an ${w} ausgegeben`;
      case 'return': return `${w} hat ${q} ${mat} zurückgegeben`;
      case 'used': return `${w} hat ${q} ${mat} verbraucht`;
      case 'received': return `${w} hat ${q} ${mat} erhalten`;
      case 'restock': return `${q} ${mat} eingelagert`;
      case 'create': return m.quantity > 0 ? `${mat} angelegt mit ${q}` : `${mat} angelegt`;
      case 'adjust': return `Bestand ${mat} korrigiert: <b>${m.quantity > 0 ? '+' : '−'}${qty(Math.abs(m.quantity), m.unit)}</b>`;
      case 'delete': return `${mat} entfernt`;
      default: return mat;
    }
  }
  const actItem = (m, showClock) => `<li>
    <div class="act-k k-${esc(m.kind)}">${icon(KIND_ICON[m.kind] || 'box')}</div>
    <div class="grow"><div class="t">${describe(m)}</div>${m.note ? `<div class="s">${esc(m.note)}</div>` : ''}</div>
    <div class="m" title="${esc(fullDate(m.at))}">${showClock ? clock(m.at) : ago(m.at)}</div></li>`;

  // ───────────── Bewegungs-Diagramm (Übersicht & Statistik) ─────────────
  const SERIES = { assign: ['Ausgaben', 'Ausgabe', 'Ausgaben'], returned: ['Rückgaben', 'Rückgabe', 'Rückgaben'], restock: ['Zugänge', 'Zugang', 'Zugänge'], used: ['Verbraucht', 'Verbrauchsmeldung', 'Verbrauchsmeldungen'] };
  function movementPanel(days) {
    const key = state.series, [, one, many] = SERIES[key];
    const total = days.reduce((s, d) => s + d[key], 0);
    const pts = days.map((d, i) => {
      const date = new Date(d.day + 'T12:00:00');
      return { value: d[key], short: i % 5 === 0 || i === days.length - 1 ? dmy(date) : '', tip: `${date.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })}: ${plural(d[key], one, many)}` };
    });
    return `<div class="chart-total"><b data-count="${total}" data-key="tot-${key}-${state.workspaceId}">0</b><span class="muted">${many} in 30 Tagen</span></div>
      <div class="panel-body">${C.columns(pts)}
      ${C.tableView(['Tag', many], days.map((d) => [new Date(d.day + 'T12:00:00').toLocaleDateString('de-DE'), d[key]]))}</div>`;
  }
  function movementTabs() {
    return `<div class="chart-tabs" role="tablist" id="seriesTabs">${Object.entries(SERIES).map(([k, [label]]) =>
      `<button type="button" role="tab" data-series="${k}" class="${k === state.series ? 'on' : ''}" aria-selected="${k === state.series}">${label}</button>`).join('')}</div>`;
  }
  function wireSeries(days) {
    const tabs = $('#seriesTabs');
    if (!tabs) return;
    tabs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-series]');
      if (!b || b.dataset.series === state.series) return;
      state.series = b.dataset.series;
      $$('button', tabs).forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', on); });
      const box = $('#moveBox');
      M.animate(box, [{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: M.IN }).then(() => {
        box.innerHTML = movementPanel(days);
        M.animate(box, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
        M.reveal(box);
      });
    });
  }

  // ───────────── Übersicht ─────────────
  async function renderDashboard(gate) {
    const d = await call('get_dashboard');
    if (d.lowStock.length) await loadMaterials();
    if (!(await gate())) return false;
    const ws = currentWs();
    setHeader(`${ws ? ws.name : ''} · ${today()}`,
      `<button class="btn" data-global="catalog"><i data-icon="book"></i>Katalog</button>
       <button class="btn" data-global="newMaterial"><i data-icon="plus"></i>Material</button>
       <button class="btn primary" data-global="assign"><i data-icon="send"></i>Ausgeben</button>`);

    if (d.materialCount === 0 && d.workerCount === 0) {
      view.innerHTML = `<div class="panel empty" data-reveal>
        <div class="big">00</div><h3>${esc(ws ? ws.name : 'Firma')} ist noch leer</h3>
        <p>Übernehmen Sie Ausrüstung aus dem Katalog (PSA, GSM-R, Signalhörner, Warnsysteme, Signale, Bahnerdung) oder eigene Vorlagen, legen Sie Ihr Sicherungspersonal an und geben Sie Ausrüstung aus.</p>
        <div class="row"><button class="btn primary" data-global="catalog">${icon('book')}Aus Katalog hinzufügen</button>
        <button class="btn" data-global="importFile">${icon('upload')}Aus Excel importieren</button>
        <button class="btn" data-global="newWorker">${icon('plus')}Mitarbeiter anlegen</button>
        <button class="btn ghost" data-global="intro">${icon('play')}Einführung ansehen</button></div></div>`;
      return;
    }
    const k = (label, value, key, sub, go) => `<div class="kpi" data-go="${go}"><div class="kicker">${label}</div>
      <div class="kpi-val" data-count="${value}" data-key="${key}-${state.workspaceId}">0</div><div class="kpi-sub">${sub}</div></div>`;
    const assigned30 = d.days.reduce((s, x) => s + x.assign, 0);
    view.innerHTML = `
      <div class="kpis" data-reveal>
        ${k('Material', d.materialCount, 'k-mat', 'Positionen im Lager', 'materials')}
        ${k('Mitarbeiter', d.workerCount, 'k-wrk', `${d.workingCount || 0} im Einsatz`, 'workers')}
        <div class="kpi" data-go="assignments"><div class="kicker">Offene Ausgaben</div>
          <div class="kpi-val" data-count="${d.openAssignments}" data-key="k-open-${state.workspaceId}">0</div>
          <div class="kpi-sub">${plural(assigned30, 'Ausgabe', 'Ausgaben')} in 30 Tagen</div>${C.sparkline(d.days.map((x) => x.assign))}</div>
        ${k('Niedriger Bestand', d.lowStockCount, 'k-low', d.lowStockCount ? 'bitte nachbestellen' : 'alles ausreichend', 'materials')}
      </div>
      <div class="panel mb" data-reveal>
        <div class="panel-head"><h3>Bewegungen</h3>${movementTabs()}</div>
        <div id="moveBox">${movementPanel(d.days)}</div>
      </div>
      <div class="grid-2">
        <div class="panel" data-reveal>
          <div class="panel-head"><h3>Letzte Aktivität</h3><button class="btn ghost sm" data-go="activity">Alles anzeigen</button></div>
          <div class="panel-body">${d.recent.length ? `<ul class="list">${d.recent.map((m) => actItem(m)).join('')}</ul>` : '<div class="empty-sm">Noch keine Aktivität.</div>'}</div>
        </div>
        <div class="stack">
          <div class="panel" data-reveal>
            <div class="panel-head"><h3>Nachbestellen</h3>${d.lowStockCount ? `<span class="badge fill">${d.lowStockCount}</span>` : ''}</div>
            <div class="panel-body">${d.lowStock.length ? `<ul class="list">${d.lowStock.map((m) => {
              const r = reach(m);
              return `<li><div class="grow">
                  <div class="t" style="font-weight:600">${esc(m.name)}</div>
                  <div class="s">${qty(m.quantity, m.unit)} / min. ${num(m.minStock)}</div>
                  <div style="margin-top:8px">${stockMeter(m)}</div></div>
                <button class="btn sm" data-action="restock" data-id="${m.id}">${icon('plus', 'sm')}Einlagern</button></li>`;
            }).join('')}</ul>` : `<div class="empty-sm">Alles ausreichend auf Lager.</div>`}</div>
          </div>
          <div class="panel" data-reveal>
            <div class="panel-head"><h3>Wer hat Material</h3></div>
            <div class="panel-body">${d.topHolders.length ? `<ul class="list">${d.topHolders.map((h) => `<li>
                <div class="av">${esc(initials(h.name))}</div>
                <div class="grow"><div class="t" style="font-weight:600">${esc(h.name)}</div><div class="s">${esc(h.role || 'Mitarbeiter')}</div></div>
                <button class="btn ghost sm" data-action="workerDetail" data-id="${h.workerId}">${plural(h.openCount, 'Position', 'Positionen')}</button></li>`).join('')}</ul>`
              : '<div class="empty-sm">Gerade ist kein Material ausgegeben.</div>'}</div>
          </div>
        </div>
      </div>`;
    wireSeries(d.days);
  }

  // ───────────── Material ─────────────
  async function renderMaterials(gate) {
    await loadMaterials();
    if (!(await gate())) return false;
    const all = state.materials;
    const low = all.filter((m) => stockStatus(m).cls);
    const out = all.filter((m) => m.out > EPS);
    setHeader(`${plural(all.length, 'Position', 'Positionen')} · ${low.length} brauchen Aufmerksamkeit`,
      `<button class="btn" data-global="importFile"><i data-icon="upload"></i>Excel-Import</button>
       ${all.length && !api.isPreview ? '<button class="btn" id="matLabels"><i data-icon="printer"></i>QR-Codes auswählen</button>' : ''}
       <button class="btn" data-global="catalog"><i data-icon="book"></i>Katalog</button>
       <button class="btn primary" data-global="newMaterial"><i data-icon="plus"></i>Material anlegen</button>`);
    if (!all.length) {
      view.innerHTML = `<div class="panel empty" data-reveal><div class="big">00</div><h3>Noch kein Material</h3>
        <p>Übernehmen Sie Ausrüstung aus dem Katalog, zum Beispiel Warnwesten, GSM-R-Funkgeräte, Signalhörner, Lf-Signale oder Bahnerdungsgarnituren, oder legen Sie eigenes Material an.</p>
        <div class="row"><button class="btn primary" data-global="catalog">${icon('book')}Aus Katalog hinzufügen</button><button class="btn" data-global="importFile">${icon('upload')}Aus Excel importieren</button><button class="btn" data-global="newMaterial">${icon('plus')}Eigenes Material</button></div></div>`;
      return;
    }
    const labels = $('#matLabels');
    if (labels) labels.onclick = () => window.SR.G.materialLabels().catch(fail);
    const cats = [...new Set(all.map((m) => m.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
    if (state.matCategory && !cats.includes(state.matCategory)) state.matCategory = '';
    const empty = all.filter((m) => m.quantity <= EPS).length;
    view.innerHTML = `
      ${low.length ? `<div class="banner" data-reveal role="status">
        <div class="grow"><b>${plural(low.length, 'Material muss', 'Materialien müssen')} nachbestellt werden</b>
        <span>${empty ? `${empty} leer, ` : ''}${low.length - empty} unter dem Mindestbestand</span></div>
        <button class="btn sm" id="showLow">Anzeigen</button></div>` : ''}
      <div class="toolbar" data-reveal>
        <div class="search">${icon('search')}<input id="matSearch" type="search" aria-label="Material suchen" placeholder="Material oder Seriennummer …" value="${esc(state.matQuery)}" /></div>
        <div class="seg" id="matSeg" role="group" aria-label="Nach Status filtern">
          <button data-f="all">Alle<span class="count">${all.length}</span></button>
          <button data-f="low">Niedrig/Leer<span class="count">${low.length}</span></button>
          <button data-f="out">Ausgegeben<span class="count">${out.length}</span></button>
        </div>
        ${cats.length ? `<select id="matCat" class="select-sm" aria-label="Nach Kategorie filtern"><option value="">Alle Kategorien</option>
          ${cats.map((c) => `<option ${c === state.matCategory ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>` : ''}
      </div>
      <div class="panel table-wrap" data-reveal><table>
        <thead><tr><th>Material</th><th>Bestand</th><th>Reichweite</th><th>Bei Mitarbeitern</th><th>Status</th><th><span class="sr-only">Aktionen</span></th></tr></thead>
        <tbody id="matBody"></tbody></table></div>`;
    const paint = (animate) => {
      const q = state.matQuery.toLowerCase();
      $$('#matSeg button').forEach((b) => { const on = b.dataset.f === state.matFilter; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      const rows = (state.matFilter === 'low' ? low : state.matFilter === 'out' ? out : all)
        .filter((m) => !state.matCategory || m.category === state.matCategory)
        .filter((m) => !q || `${m.name} ${m.notes} ${m.category} ${m.serial || ''}`.toLowerCase().includes(q));
      const body = $('#matBody');
      body.innerHTML = rows.length ? rows.map((m) => {
        const s = stockStatus(m), r = reach(m);
        return `<tr>
          <td><div class="cell-t">${esc(m.name)}</div><div class="cell-s">${[m.category ? `<span class="cat">${esc(m.category)}</span>` : '', m.serial ? `<span class="mono" title="Seriennummer">SN ${esc(m.serial)}</span>` : '', m.devices > 0 ? `${m.devices} Geräte${m.tuevSoon ? ` · <span class="tuev tuev-soon">${m.tuevSoon}× TÜV fällig</span>` : ''}` : '', esc(m.notes)].filter(Boolean).join(' · ')}</div></td>
          <td><div class="metric"><div class="metric-top"><b>${num(m.quantity)} <span class="muted" style="font-weight:400">${esc(m.unit)}</span></b><span>${m.minStock > 0 ? `min ${num(m.minStock)}` : ''}</span></div>${stockMeter(m)}</div></td>
          <td>${metric(r.label, r.sub, r.pct, r.days != null && r.days <= 14)}</td>
          <td class="nw">${m.out > EPS ? qty(m.out, m.unit) : '<span class="faint">—</span>'}</td>
          <td><span class="badge ${s.cls}">${s.label}</span></td>
          <td class="actions">
            ${m.devices > 0 ? `<button class="icon-btn" data-go="devices" title="${m.devices} Einzelgeräte – Ausgabe per Lager-Scan">${icon('qr')}</button>` : `<button class="icon-btn" data-action="assign" data-id="${m.id}" title="An Mitarbeiter ausgeben">${icon('send')}</button>
            <button class="icon-btn" data-action="restock" data-id="${m.id}" title="Einlagern">${icon('plusCircle')}</button>
            <button class="icon-btn" data-action="correct" data-id="${m.id}" title="Bestand korrigieren">${icon('sliders')}</button>`}
            <button class="icon-btn" data-action="editMaterial" data-id="${m.id}" title="Bearbeiten">${icon('edit')}</button>
            <button class="icon-btn" data-action="deleteMaterial" data-id="${m.id}" title="Löschen">${icon('trash')}</button>
          </td></tr>`;
      }).join('') : `<tr><td colspan="6"><div class="empty-sm">Kein Material gefunden.</div></td></tr>`;
      labelIconButtons(body);
      if (animate) {
        $$('tr', body).forEach((tr, i) => M.animate(tr, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: i * 22 }));
        M.reveal(body, { soft: true });
      }
    };
    paint(false);
    $('#matSearch').addEventListener('input', (e) => { state.matQuery = e.target.value; paint(false); });
    $('#matSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { state.matFilter = b.dataset.f; paint(true); } });
    const cs = $('#matCat'); if (cs) cs.addEventListener('change', (e) => { state.matCategory = e.target.value; paint(true); });
    const sl = $('#showLow'); if (sl) sl.addEventListener('click', () => { state.matFilter = 'low'; paint(true); });
  }

  // ───────────── Mitarbeiter ─────────────
  async function renderWorkers(gate) {
    await loadWorkers();
    if (!(await gate())) return false;
    const everyone = state.workers;
    const all = everyone.filter((w) => !w.leftAt);
    const former = everyone.filter((w) => w.leftAt);
    if (state.workerStatus === 'left' && !former.length) state.workerStatus = '';
    setHeader('', `<button class="btn primary" data-global="newWorker"><i data-icon="plus"></i>Mitarbeiter anlegen</button>`);
    if (!everyone.length) {
      view.innerHTML = `<div class="panel empty" data-reveal><div class="big">00</div><h3>Noch keine Mitarbeiter</h3>
        <p>Legen Sie Ihr Team an, um Material auszugeben und jederzeit zu sehen, wer was hat.</p>
        <div class="row"><button class="btn primary" data-global="newWorker">${icon('plus')}Mitarbeiter anlegen</button></div></div>`;
      return;
    }
    view.innerHTML = `<div class="toolbar" data-reveal><div class="search">${icon('search')}<input id="wSearch" type="search" aria-label="Mitarbeiter suchen" placeholder="Mitarbeiter suchen …" value="${esc(state.workerQuery)}" /></div>
      <div class="seg" id="wSeg" role="group" aria-label="Nach Status filtern"><button data-f="">Alle<span class="count">${all.length}</span></button>${Object.entries(WSTATUS).map(([k, s]) => `<button data-f="${k}">${s.label}<span class="count">${all.filter((w) => (w.status || 'available') === k).length}</span></button>`).join('')}${former.length ? `<button data-f="left">Ehemalige<span class="count">${former.length}</span></button>` : ''}</div></div>
      <div class="cards" id="wGrid"></div>`;
    const card = (w) => `
        <div class="panel wcard" data-reveal>
          <div class="wcard-head"><div class="av lg">${esc(initials(w.name))}</div>
            <div class="grow"><h3>${esc(w.name)}</h3><p>${esc(w.role || 'Mitarbeiter')}${w.phone ? ` · ${esc(w.phone)}` : ''}</p>${w.email ? `<p class="mono" style="font-size:12px">${esc(w.email)}</p>` : ''}</div>
            <button class="icon-btn" data-action="editWorker" data-id="${w.id}" title="Bearbeiten">${icon('edit')}</button></div>
          <div class="wstat"><div class="wstat-line">${statusLine(w)}</div>${statusSwitch(w)}</div>
          ${w.holdings.length ? `<div class="chips">${w.holdings.map((h) => `<span class="chip"><b class="num">${num(h.outstanding)}</b>${esc(h.unit)} ${esc(h.materialName)}</span>`).join('')}</div>`
            : '<div class="faint" style="font-size:13px">Kein Material</div>'}
          <div class="wcard-foot">
            <button class="btn sm" data-action="workerDetail" data-id="${w.id}">${icon('eye', 'sm')}Verlauf</button>
            <button class="btn sm" data-action="dismissWorker" data-id="${w.id}">${icon('userx', 'sm')}Kündigen</button>
            <button class="btn sm primary" data-action="assignTo" data-id="${w.id}">${icon('send', 'sm')}Ausgeben</button></div>
        </div>`;
    const formerCard = (w) => `
        <div class="panel wcard former" data-reveal>
          <div class="wcard-head"><div class="av lg">${esc(initials(w.name))}</div>
            <div class="grow"><h3>${esc(w.name)}</h3><p>${esc(w.role || 'Mitarbeiter')}</p></div></div>
          <div class="wstat-line"><span class="badge line">Ausgeschieden ${esc(new Date(w.leftAt + 'T12:00:00').toLocaleDateString('de-DE'))}</span>${w.leaveReason ? ` <span class="cat">${esc(w.leaveReason)}</span>` : ''}</div>
          <div class="wcard-foot">
            <button class="btn sm" data-action="workerDetail" data-id="${w.id}">${icon('eye', 'sm')}Verlauf</button>
            <button class="btn sm" data-action="rehireWorker" data-id="${w.id}">${icon('undo', 'sm')}Wieder einstellen</button>
            <button class="icon-btn bordered" data-action="deleteWorker" data-id="${w.id}" title="Endgültig löschen">${icon('trash')}</button></div>
        </div>`;
    const paint = () => {
      const q = state.workerQuery.toLowerCase();
      $$('#wSeg button').forEach((b) => b.classList.toggle('on', b.dataset.f === (state.workerStatus || '')));
      const showFormer = state.workerStatus === 'left';
      const pool = showFormer ? former : all.filter((w) => !state.workerStatus || (w.status || 'available') === state.workerStatus);
      const rows = pool.filter((w) => !q || `${w.name} ${w.role} ${w.statusNote || ''}`.toLowerCase().includes(q));
      $('#wGrid').innerHTML = rows.length ? rows.map(showFormer ? formerCard : card).join('') : '<div class="empty-sm">Kein Mitarbeiter gefunden.</div>';
      labelIconButtons($('#wGrid'));
    };
    paint();
    $('#wSearch').addEventListener('input', (e) => { state.workerQuery = e.target.value; paint(); M.reveal($('#wGrid')); });
    $('#wSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { state.workerStatus = b.dataset.f; paint(); M.reveal($('#wGrid')); } });
  }

  // ───────────── Ausgaben ─────────────
  function assignmentRows(list, { showWorker = true, compact = false } = {}) {
    return list.map((a) => {
      const open = !a.closedAt;
      const done = a.quantity > 0 ? ((a.returned + a.consumed) / a.quantity) * 100 : 0;
      const status = open ? (done > 0 ? '<span class="badge line">Teilweise</span>'
          : a.receivedAt ? `<span class="badge line" title="Angekommen ${esc(fullDate(a.receivedAt))}">Beim Mitarbeiter</span>` : '<span class="badge fill">Unterwegs</span>')
        : (a.consumed > EPS && a.returned <= EPS ? '<span class="badge">Verbraucht</span>' : '<span class="badge">Zurück</span>');
      return `<tr class="${open ? '' : 'closed'}">
        ${showWorker ? `<td><div class="who"><div class="av">${esc(initials(a.workerName))}</div><span class="cell-t">${esc(a.workerName)}</span></div></td>` : ''}
        <td><div class="cell-t">${esc(a.materialName)}</div>${a.note ? `<div class="cell-s">${esc(a.note)}</div>` : ''}</td>
        <td class="r">${qty(a.quantity, a.unit)}</td>
        <td class="r num">${open ? `<b>${num(a.outstanding)}</b>` : '0'}</td>
        <td>${metric(`${Math.round(done)} %`, [a.returned > EPS ? `${num(a.returned)} zurück` : '', a.consumed > EPS ? `${num(a.consumed)} verbr.` : ''].filter(Boolean).join(' · '), done)}</td>
        <td class="nw"><div title="${esc(fullDate(a.assignedAt))}">${open ? since(a.assignedAt) : ago(a.closedAt || a.assignedAt)}</div>
          <div class="cat" ${a.receivedAt ? `title="Angekommen ${esc(fullDate(a.receivedAt))}"` : ''}>${a.receivedAt ? `✓ ${dmy(parseDate(a.receivedAt))}` : dmy(parseDate(a.assignedAt))}</div></td>
        <td class="nw">${status}</td>
        <td class="actions">${open ? `<div class="act-row">
          ${a.receivedAt ? '' : `<button type="button" class="icon-btn bordered solid" data-action="received" data-id="${a.id}" title="Angekommen: Mitarbeiter hat das Material erhalten">${icon('check')}</button>`}
          <button type="button" class="icon-btn bordered" data-action="return" data-id="${a.id}" title="Zurück ins Lager">${icon('undo')}</button>
          <button type="button" class="icon-btn bordered" data-action="consume" data-id="${a.id}" title="Verbraucht, defekt oder verloren">${icon('flame')}</button></div>` : ''}</td></tr>`;
    }).join('');
  }
  const assignmentHead = (w = true) => `<thead><tr>${w ? '<th>Mitarbeiter</th>' : ''}<th>Material</th><th class="r">Ausgegeben</th><th class="r">Offen</th><th>Fortschritt</th><th>Zeit</th><th>Status</th><th></th></tr></thead>`;

  let assignmentCache = [];
  async function renderAssignments(gate) {
    const list = await call('list_assignments', { workerId: null, openOnly: false });
    if (!(await gate())) return false;
    assignmentCache = list;
    const open = list.filter((a) => !a.closedAt);
    setHeader(`${plural(open.length, 'offene Ausgabe', 'offene Ausgaben')}`, `<button class="btn primary" data-global="assign"><i data-icon="send"></i>Material ausgeben</button>`);
    if (!list.length) {
      view.innerHTML = `<div class="panel empty" data-reveal><div class="big">00</div><h3>Noch nichts ausgegeben</h3>
        <p>Wenn Sie Material an einen Mitarbeiter ausgeben, erscheint es hier. Der Bestand sinkt und steigt wieder bei Rückgabe.</p>
        <div class="row"><button class="btn primary" data-global="assign">${icon('send')}Material ausgeben</button></div></div>`;
      return;
    }
    view.innerHTML = `<div class="toolbar" data-reveal>
        <div class="search">${icon('search')}<input id="aSearch" type="search" aria-label="Ausgaben durchsuchen" placeholder="Mitarbeiter oder Material …" value="${esc(state.asgQuery)}" /></div>
        <div class="seg" id="aSeg"><button data-f="open">Offen<span class="count">${open.length}</span></button><button data-f="all">Alle<span class="count">${list.length}</span></button></div></div>
      <div class="panel table-wrap" data-reveal><table>${assignmentHead()}<tbody id="aBody"></tbody></table></div>`;
    const paint = (animate) => {
      $$('#aSeg button').forEach((b) => b.classList.toggle('on', b.dataset.f === state.asgFilter));
      const q = state.asgQuery.toLowerCase();
      const rows = (state.asgFilter === 'open' ? open : list).filter((a) => !q || `${a.workerName} ${a.materialName}`.toLowerCase().includes(q));
      const body = $('#aBody');
      body.innerHTML = rows.length ? assignmentRows(rows) : `<tr><td colspan="8"><div class="empty-sm">${state.asgFilter === 'open' && !q ? 'Alles ist zurück. Gerade ist nichts unterwegs.' : 'Keine Ausgaben gefunden.'}</div></td></tr>`;
      if (animate) { $$('tr', body).forEach((tr, i) => M.animate(tr, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: i * 22 })); M.reveal(body, { soft: true }); }
    };
    paint(false);
    $('#aSearch').addEventListener('input', (e) => { state.asgQuery = e.target.value; paint(false); });
    $('#aSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { state.asgFilter = b.dataset.f; paint(true); } });
  }

  // ───────────── Statistik ─────────────
  async function renderStats(gate) {
    const s = await call('get_stats');
    if (!(await gate())) return false;
    setHeader(`Letzte 30 Tage · ${currentWs() ? currentWs().name : ''}`, '');
    const sum = (k) => s.days.reduce((a, d) => a + d[k], 0);
    const kpi = (label, k) => `<div class="kpi" style="cursor:default"><div class="kicker">${label}</div>
      <div class="kpi-val" data-count="${sum(k)}" data-key="s-${k}-${state.workspaceId}">0</div><div class="kpi-sub">Vorgänge in 30 Tagen</div>${C.sparkline(s.days.map((d) => d[k]))}</div>`;
    const reachList = s.materials.map((m) => ({ m, r: reach(m) })).filter((x) => x.r.days != null).sort((a, b) => a.r.days - b.r.days).slice(0, 10);
    const totalMat = s.healthOk + s.healthLow + s.healthOut;
    view.innerHTML = `
      <div class="kpis" data-reveal>${kpi('Ausgaben', 'assign')}${kpi('Rückgaben', 'returned')}${kpi('Zugänge', 'restock')}${kpi('Verbraucht', 'used')}</div>
      <div class="panel mb" data-reveal><div class="panel-head"><h3>Bewegungen pro Tag</h3>${movementTabs()}</div><div id="moveBox">${movementPanel(s.days)}</div></div>
      <div class="grid-2e mb">
        <div class="panel" data-reveal><div class="panel-head"><h3>Lagerzustand</h3><span class="kicker">${plural(totalMat, 'Position', 'Positionen')}</span></div>
          <div class="panel-body">${C.segmented([{ label: 'Ausreichend', value: s.healthOk, cls: 'solid' }, { label: 'Niedrig', value: s.healthLow, cls: 'hatch' }, { label: 'Leer', value: s.healthOut, cls: 'outline' }])}
          ${C.tableView(['Zustand', 'Positionen'], [['Ausreichend', s.healthOk], ['Niedrig', s.healthLow], ['Leer', s.healthOut]])}</div></div>
        <div class="panel" data-reveal><div class="panel-head"><h3>Kategorien</h3><span class="kicker">Positionen</span></div>
          <div class="panel-body">${C.hbars(s.categories.map((c) => ({ label: c.name, value: c.count, sub: c.low ? `${c.low} niedrig` : '', tip: `${c.name}: ${c.count} Positionen, ${c.low} mit niedrigem Bestand` })))}
          ${C.tableView(['Kategorie', 'Positionen', 'Niedrig'], s.categories.map((c) => [c.name, c.count, c.low]))}</div></div>
      </div>
      <div class="grid-2e mb">
        <div class="panel" data-reveal><div class="panel-head"><h3>Meistausgegebenes Material</h3><span class="kicker">Ausgaben · 30 T.</span></div>
          <div class="panel-body">${C.hbars(s.topMaterials.map((t) => ({ label: t.name, value: t.count, sub: `${num(t.quantity)} ${t.unit} gesamt`, tip: `${t.name}: ${t.count}× ausgegeben, zusammen ${num(t.quantity)} ${t.unit}` })), { empty: 'Noch keine Ausgaben in 30 Tagen' })}
          ${C.tableView(['Material', 'Ausgaben', 'Menge'], s.topMaterials.map((t) => [t.name, t.count, `${num(t.quantity)} ${t.unit}`]))}</div></div>
        <div class="panel" data-reveal><div class="panel-head"><h3>Mitarbeiter</h3><span class="kicker">offene Positionen</span></div>
          <div class="panel-body">${C.hbars(s.workers.map((w) => ({ label: w.name, value: w.open, sub: `${w.total} Ausgaben insgesamt`, tip: `${w.name}: ${w.open} offen, ${w.total} insgesamt` })), { empty: 'Noch keine Mitarbeiter' })}
          ${C.tableView(['Mitarbeiter', 'Offen', 'Insgesamt'], s.workers.map((w) => [w.name, w.open, w.total]))}</div></div>
      </div>
      <div class="grid-2e">
        <div class="panel" data-reveal><div class="panel-head"><h3>Reichweite</h3><span class="kicker">Tage bis leer · Ø 30 T.</span></div>
          <div class="panel-body">${C.hbars(reachList.map(({ m, r }) => ({ label: m.name, value: Math.min(r.days, 60), valueLabel: r.label.replace('≈ ', ''), cls: r.days <= 14 ? 'hatch' : '', sub: r.sub, tip: `${m.name}: ${num(m.quantity)} ${m.unit} da, Verbrauch Ø ${num(m.dailyUse)} ${m.unit}/Tag, ${r.label}` })), { empty: 'Sobald Material ausgegeben wird, berechnet Stockroom hier, wie lange der Bestand reicht.' })}
          ${C.tableView(['Material', 'Bestand', 'Ø pro Tag', 'Reichweite'], reachList.map(({ m, r }) => [m.name, `${num(m.quantity)} ${m.unit}`, num(m.dailyUse), r.label]))}</div></div>
        <div class="panel" data-reveal><div class="panel-head"><h3>Wann wird gearbeitet</h3><span class="kicker">Vorgänge · 90 T.</span></div>
          <div class="panel-body">${C.heatmap(s.heat)}</div></div>
      </div>`;
    wireSeries(s.days);
  }

  // ───────────── Worktree (Organigramm) ─────────────
  const WT = { NW: 248, NH: 84, HG: 26, VG: 74, scale: 1, x: 0, y: 0, selected: 'root' };
  function buildTree(workers, wsName) {
    const byId = new Map(workers.map((w) => [w.id, { ...w, kids: [] }]));
    const root = { id: 'root', name: wsName, kids: [], root: true };
    for (const n of byId.values()) {
      const p = n.supervisorId != null && byId.get(n.supervisorId);
      (p || root).kids.push(n);
    }
    const sort = (n) => { n.kids.sort((a, b) => a.name.localeCompare(b.name, 'de')); n.kids.forEach(sort); };
    sort(root);
    // Layout: Breite je Teilbaum, Eltern mittig über den Kindern.
    const width = (n) => (n.w = n.kids.length ? Math.max(WT.NW, n.kids.reduce((s, k) => s + width(k), 0) + WT.HG * (n.kids.length - 1)) : WT.NW);
    width(root);
    const place = (n, left, depth) => {
      n.depth = depth; n.y = depth * (WT.NH + WT.VG); n.x = left + n.w / 2 - WT.NW / 2;
      let cur = left + (n.w - (n.kids.reduce((s, k) => s + k.w, 0) + WT.HG * Math.max(0, n.kids.length - 1))) / 2;
      n.kids.forEach((k) => { place(k, cur, depth + 1); cur += k.w + WT.HG; });
    };
    place(root, 0, 0);
    const all = []; const walk = (n, parent) => { n.parent = parent; all.push(n); n.kids.forEach((k) => walk(k, n)); }; walk(root, null);
    const depth = Math.max(...all.map((n) => n.depth));
    return { root, all, W: root.w, H: (depth + 1) * WT.NH + depth * WT.VG };
  }
  const countTeam = (n) => n.kids.reduce((s, k) => s + 1 + countTeam(k), 0);

  async function renderWorktree(gate) {
    await loadWorkers();
    if (!(await gate())) return false;
    const ws = currentWs(), workers = state.workers.filter((w) => !w.leftAt);
    const t = buildTree(workers, ws ? ws.name : 'Firma');
    if (WT.selected !== 'root' && !workers.some((w) => w.id === WT.selected)) WT.selected = 'root';
    setHeader(`${ws ? ws.name : ''} · ${plural(workers.length, 'Mitarbeiter', 'Mitarbeiter')} · Klick auf eine Person für Details`,
      `<button class="btn primary" data-global="newWorker"><i data-icon="plus"></i>Mitarbeiter anlegen</button>`);
    const edges = t.all.filter((n) => n.parent).map((n) => {
      const p = n.parent, px = p.x + WT.NW / 2, py = p.y + WT.NH, cx = n.x + WT.NW / 2, cy = n.y, my = py + WT.VG / 2;
      return `<path class="wt-edge draw" pathLength="1" data-to="${n.id}" d="M${px},${py} C${px},${my} ${cx},${my} ${cx},${cy}"/>`;
    }).join('');
    const nodes = t.all.map((n) => n.root
      ? `<button type="button" class="wt-node wt-root" data-node="root" style="left:${n.x}px;top:${n.y}px;width:${WT.NW}px;height:${WT.NH}px" data-depth="0">
          <span class="ws-badge">${esc((n.name.trim()[0] || '?').toUpperCase())}</span>
          <span class="wt-txt"><b>${esc(n.name)}</b><small>${plural(workers.length, 'Mitarbeiter', 'Mitarbeiter')}</small></span></button>`
      : `<button type="button" class="wt-node" data-node="${n.id}" data-depth="${n.depth}" style="left:${n.x}px;top:${n.y}px;width:${WT.NW}px;height:${WT.NH}px">
          <span class="av">${esc(initials(n.name))}</span>
          <span class="wt-txt"><b>${esc(n.name)}</b><small>${esc(n.role || 'Mitarbeiter')}</small>
            <span class="wt-meta">${n.status === 'working' ? '<i class="on" title="Im Einsatz">EINSATZ</i>' : n.status === 'absent' ? '<i title="Abwesend">ABWESEND</i>' : ''}${n.phone ? '<i title="Telefon eingetragen">TEL</i>' : ''}${n.email ? '<i title="E-Mail eingetragen">MAIL</i>' : ''}${n.holdings.length ? `<i title="Hat Ausrüstung">${n.holdings.length} AUSR.</i>` : ''}${n.kids.length ? `<i title="Direkte Mitarbeiter">${n.kids.length} TEAM</i>` : ''}</span></span></button>`).join('');
    view.innerHTML = `<div class="panel wt" data-reveal>
        <div class="wt-viewport" id="wtView" tabindex="0" aria-label="Worktree. Ziehen zum Verschieben, Mausrad zum Zoomen.">
          <div class="wt-canvas" id="wtCanvas" style="width:${t.W}px;height:${t.H}px">
            <svg class="wt-svg" width="${t.W}" height="${t.H}" aria-hidden="true">${edges}</svg>${nodes}
          </div>
          <div class="wt-tools"><button type="button" class="icon-btn" id="wtOut" title="Verkleinern">${icon('minus')}</button>
            <span class="mono" id="wtZoom">100 %</span>
            <button type="button" class="icon-btn" id="wtIn" title="Vergrößern">${icon('plus')}</button>
            <button type="button" class="btn sm ghost" id="wtFit">Einpassen</button></div>
          ${workers.length ? '' : '<div class="wt-hint">Noch keine Mitarbeiter. Legen Sie Ihr Team an, dann wächst hier der Worktree.</div>'}
        </div>
        <aside class="wt-detail" id="wtDetail"></aside>
      </div>`;

    const vp = $('#wtView'), cv = $('#wtCanvas');
    const apply = (animate) => {
      cv.style.transition = animate ? 'transform .6s var(--expo)' : 'none';
      cv.style.transform = `translate(${WT.x}px, ${WT.y}px) scale(${WT.scale})`;
      $('#wtZoom').textContent = `${Math.round(WT.scale * 100)} %`;
    };
    const fit = (animate) => {
      const r = vp.getBoundingClientRect(), pad = 48;
      WT.scale = Math.max(0.3, Math.min(1.1, (r.width - pad * 2) / t.W, (r.height - pad * 2) / t.H));
      WT.x = (r.width - t.W * WT.scale) / 2; WT.y = Math.max(pad, (r.height - t.H * WT.scale) / 2);
      apply(animate);
    };
    const zoomAt = (f, cx, cy) => {
      const s = Math.max(0.3, Math.min(2, WT.scale * f)), k = s / WT.scale;
      WT.x = cx - (cx - WT.x) * k; WT.y = cy - (cy - WT.y) * k; WT.scale = s; apply(true);
    };
    fit(false);
    // Knoten nach Ebene einblenden, Linien zeichnen sich.
    $$('.wt-node', cv).forEach((el) => M.animate(el, [{ opacity: 0, transform: 'translateY(14px) scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 700, delay: 120 + Number(el.dataset.depth) * 140 + Math.random() * 60 }));
    $$('.wt-edge', cv).forEach((el, i) => M.animate(el, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 900, delay: 220 + i * 30, easing: 'cubic-bezier(.65,0,.35,1)' }));

    // Ziehen zum Verschieben, Mausrad zum Zoomen
    let drag = null;
    vp.addEventListener('pointerdown', (e) => { if (e.target.closest('.wt-node, .wt-tools')) return; drag = { x: e.clientX - WT.x, y: e.clientY - WT.y }; vp.setPointerCapture(e.pointerId); vp.classList.add('grabbing'); });
    vp.addEventListener('pointermove', (e) => { if (!drag) return; WT.x = e.clientX - drag.x; WT.y = e.clientY - drag.y; apply(false); });
    const end = () => { drag = null; vp.classList.remove('grabbing'); };
    vp.addEventListener('pointerup', end); vp.addEventListener('pointercancel', end);
    vp.addEventListener('wheel', (e) => { e.preventDefault(); const r = vp.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    const centre = () => { const r = vp.getBoundingClientRect(); return [r.width / 2, r.height / 2]; };
    $('#wtIn').onclick = () => zoomAt(1.2, ...centre());
    $('#wtOut').onclick = () => zoomAt(1 / 1.2, ...centre());
    $('#wtFit').onclick = () => fit(true);
    labelIconButtons(view);

    const select = (id, animate = true) => {
      WT.selected = id;
      const n = t.all.find((x) => String(x.id) === String(id)) || t.root;
      $$('.wt-node', cv).forEach((el) => el.classList.toggle('sel', el.dataset.node === String(n.id)));
      const path = new Set(); for (let c = n; c && c.parent; c = c.parent) path.add(String(c.id));
      $$('.wt-edge', cv).forEach((el) => el.classList.toggle('on', path.has(el.dataset.to)));
      paintDetail(n, animate);
    };
    const field = (label, value, copy) => `<div class="wt-field"><div class="kicker">${label}</div>
      ${value ? `<div class="wt-val"><span>${esc(value)}</span>${copy ? `<button type="button" class="icon-btn" data-copy="${esc(value)}" title="${label} kopieren" aria-label="${label} kopieren">${icon('copy')}</button>` : ''}</div>`
        : '<div class="wt-val faint">nicht eingetragen</div>'}</div>`;
    function paintDetail(n, animate) {
      const box = $('#wtDetail');
      if (n.root) {
        const roles = new Map(); workers.forEach((w) => roles.set(w.role || 'Ohne Angabe', (roles.get(w.role || 'Ohne Angabe') || 0) + 1));
        box.innerHTML = `<div class="kicker">Firma</div><h2>${esc(n.name)}</h2>
          <div class="wt-stats"><div><b data-count="${workers.length}">0</b><span>Mitarbeiter</span></div><div><b data-count="${n.kids.length}">0</b><span>direkt unter der Firma</span></div>
          <div><b data-count="${workers.filter((w) => w.holdings.length).length}">0</b><span>mit Ausrüstung</span></div></div>
          <div class="kicker" style="margin:18px 0 8px">Qualifikationen</div>
          ${roles.size ? C.hbars([...roles.entries()].sort((a, b) => b[1] - a[1]).map(([r, c]) => ({ label: r, value: c, tip: `${r}: ${c}` }))) : '<div class="faint">Noch keine Mitarbeiter</div>'}
          <p class="muted" style="font-size:12.5px;margin-top:16px">Tipp: Beim Bearbeiten einer Person „Führungskraft“ wählen, dann wird sie im Worktree darunter einsortiert.</p>`;
      } else {
        const sup = n.parent && !n.parent.root ? n.parent.name : (ws ? ws.name : 'Firma');
        box.innerHTML = `<div class="wt-person"><div class="av lg">${esc(initials(n.name))}</div><div><div class="kicker">${esc(n.role || 'Mitarbeiter')}</div><h2>${esc(n.name)}</h2></div></div>
          <div class="wt-field"><div class="kicker">Status</div><div class="wt-val" style="justify-content:flex-start;gap:8px;flex-wrap:wrap">${statusLine(n)}</div><div style="margin-top:8px">${statusSwitch(n)}</div></div>
          ${field('Telefon', n.phone, true)}${field('E-Mail', n.email, true)}
          <div class="wt-field"><div class="kicker">Führungskraft</div><div class="wt-val"><button type="button" class="link" data-node-jump="${n.parent ? n.parent.id : 'root'}">${esc(sup)}</button></div></div>
          <div class="wt-field"><div class="kicker">Team</div><div class="wt-val">${n.kids.length ? n.kids.map((k) => `<button type="button" class="link" data-node-jump="${k.id}">${esc(k.name)}</button>`).join(', ') + ` <span class="faint">(${countTeam(n)} insgesamt)</span>` : '<span class="faint">keine direkten Mitarbeiter</span>'}</div></div>
          <div class="wt-field"><div class="kicker">Hat gerade</div>${n.holdings.length ? `<div class="chips">${n.holdings.map((h) => `<span class="chip"><b class="num">${num(h.outstanding)}</b>${esc(h.unit)} ${esc(h.materialName)}</span>`).join('')}</div>` : '<div class="wt-val faint">keine Ausrüstung</div>'}</div>
          ${n.notes ? `<div class="wt-field"><div class="kicker">Notizen</div><div class="wt-val" style="white-space:pre-wrap">${esc(n.notes)}</div></div>` : ''}
          <div class="wt-actions"><button type="button" class="btn sm" data-action="editWorker" data-id="${n.id}">${icon('edit', 'sm')}Bearbeiten</button>
            <button type="button" class="btn sm" data-action="workerDetail" data-id="${n.id}">${icon('eye', 'sm')}Verlauf</button>
            <button type="button" class="btn sm primary" data-action="assignTo" data-id="${n.id}">${icon('send', 'sm')}Ausgeben</button></div>`;
      }
      if (animate) {
        M.animate(box, [{ opacity: 0, transform: 'translateX(16px)' }, { opacity: 1, transform: 'none' }], { duration: 480 });
        [...box.children].forEach((c, i) => M.animate(c, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 500, delay: 40 + i * 40 }));
      }
      M.reveal(box, { soft: true });
      labelIconButtons(box);
    }
    cv.addEventListener('click', (e) => { const b = e.target.closest('[data-node]'); if (b) select(b.dataset.node); });
    $('#wtDetail').addEventListener('click', async (e) => {
      const j = e.target.closest('[data-node-jump]'); if (j) return select(j.dataset.nodeJump);
      const c = e.target.closest('[data-copy]');
      if (c) { try { await navigator.clipboard.writeText(c.dataset.copy); toast('In die Zwischenablage kopiert'); } catch (_) { fail('Kopieren nicht möglich'); } }
    });
    select(WT.selected, false);
  }

  // ───────────── Verlauf ─────────────
  async function renderActivity(gate) {
    const list = await call('list_movements', { limit: 500 });
    if (!(await gate())) return false;
    setHeader('Jede Bestandsänderung, neueste zuerst', '');
    if (!list.length) { view.innerHTML = `<div class="panel empty" data-reveal><div class="big">00</div><h3>Noch kein Verlauf</h3><p>Einlagerungen, Ausgaben und Rückgaben werden hier automatisch festgehalten.</p></div>`; return; }
    const groups = new Map();
    for (const m of list) { const k = parseDate(m.at).toDateString(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
    const td = new Date().toDateString(), yd = new Date(Date.now() - 864e5).toDateString();
    view.innerHTML = [...groups.entries()].map(([day, items]) => `<div data-reveal style="margin-bottom:22px">
      <div class="kicker" style="margin:0 2px 10px">${day === td ? 'Heute' : day === yd ? 'Gestern' : parseDate(items[0].at).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · ${items.length}</div>
      <div class="panel" style="padding:2px 22px"><ul class="list">${items.map((m) => actItem(m, true)).join('')}</ul></div></div>`).join('');
  }

  // ───────────── Formulare ─────────────
  const UNITS = ['Stk', 'kg', 't', 'm', 'm²', 'm³', 'l', 'Sack', 'Karton', 'Rolle', 'Platte', 'Eimer', 'Palette', 'Paar', 'Dose', 'Kartusche'];
  function materialForm(m) {
    const editing = !!m;
    const cats = [...new Set([...state.materials.map((x) => x.category), ...window.CATALOG.map((c) => c.category)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
    modal({
      title: editing ? 'Material bearbeiten' : 'Material anlegen',
      subtitle: editing ? 'Menge ändern Sie über „Einlagern“ oder „Bestand korrigieren“.' : `Neues Material für ${esc(currentWs() ? currentWs().name : '')}.`,
      submit: editing ? 'Speichern' : 'Anlegen',
      body: `
        <div class="field"><label for="f-name">Name</label><input id="f-name" name="name" required maxlength="120" placeholder="z. B. Warnweste orange, EN ISO 20471 Kl. 2" value="${esc(m ? m.name : '')}" /></div>
        <div class="row2">
          <div class="field"><label for="f-cat">Kategorie</label><input id="f-cat" name="category" list="cats" maxlength="60" placeholder="z. B. Schutzausrüstung (PSA)" value="${esc(m ? m.category : '')}" />
            <datalist id="cats">${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</datalist></div>
          <div class="field"><label for="f-unit">Einheit</label><input id="f-unit" name="unit" list="units" maxlength="20" value="${esc(m ? m.unit : 'Stk')}" />
            <datalist id="units">${UNITS.map((u) => `<option>${u}</option>`).join('')}</datalist></div>
        </div>
        <div class="row2">
          ${editing ? `<div class="field"><label>Aktueller Bestand</label><input readonly value="${num(m.quantity)} ${esc(m.unit)}" /></div>`
                    : `<div class="field"><label for="f-q">Anfangsbestand</label><input id="f-q" name="quantity" inputmode="decimal" placeholder="0" /></div>`}
          <div class="field"><label for="f-min">Mindestbestand</label><input id="f-min" name="minStock" inputmode="decimal" placeholder="keine Warnung" value="${m && m.minStock > 0 ? num(m.minStock) : ''}" /></div>
        </div>
        <div class="field"><label for="f-sn">Seriennummer <span class="faint">(optional)</span></label><input id="f-sn" name="serial" maxlength="80" class="mono" placeholder="z. B. SN-2026-00417" value="${esc(m ? m.serial || '' : '')}" /></div>
        <div class="field"><label for="f-notes">Notizen</label><textarea id="f-notes" name="notes" maxlength="500" placeholder="Lieferant, Lagerort, Prüftermin …">${esc(m ? m.notes : '')}</textarea></div>
        ${editing ? '' : '<label class="check"><input type="checkbox" name="asTemplate" value="1" /> Zusätzlich als eigene Vorlage im Katalog speichern</label>'}`,
      async onSubmit(d) {
        const quantity = d.quantity === undefined || d.quantity.trim() === '' ? 0 : toNum(d.quantity);
        const minStock = d.minStock.trim() === '' ? 0 : toNum(d.minStock);
        if (isNaN(quantity) || isNaN(minStock)) throw 'Bitte bei Mengen nur Zahlen eingeben.';
        await call('save_material', { input: { id: m ? m.id : null, name: d.name, unit: d.unit, quantity, minStock, notes: d.notes, category: d.category, serial: d.serial } });
        if (!editing && d.asTemplate) await call('save_catalog_item', { input: { name: d.name, unit: d.unit, category: d.category, minStock } });
        toast(editing ? 'Material gespeichert' : `${d.name.trim()} angelegt${d.asTemplate ? ' und als Vorlage gespeichert' : ''}`);
        refresh();
      },
    });
  }

  async function workerForm(w) {
    const editing = !!w;
    await loadWorkers();
    // Führungskraft: niemand aus dem eigenen Team (sonst entstünde ein Kreis)
    const below = new Set();
    if (w) { const add = (id) => state.workers.filter((x) => x.supervisorId === id).forEach((x) => { below.add(x.id); add(x.id); }); add(w.id); }
    const sups = state.workers.filter((x) => !x.leftAt && (!w || (x.id !== w.id && !below.has(x.id))));
    modal({
      title: editing ? 'Mitarbeiter bearbeiten' : 'Mitarbeiter anlegen', submit: editing ? 'Speichern' : 'Anlegen',
      body: `
        <div class="field"><label for="w-name">Vollständiger Name</label><input id="w-name" name="name" required maxlength="120" placeholder="Vor- und Nachname" value="${esc(w ? w.name : '')}" /></div>
        <div class="row2">
          <div class="field"><label for="w-role">Qualifikation / Tätigkeit</label><input id="w-role" name="role" list="roles" maxlength="60" placeholder="z. B. Sicherungsposten (SIPO)" value="${esc(w ? w.role : '')}" /></div>
          <div class="field"><label for="w-phone">Telefon</label><input id="w-phone" name="phone" type="tel" maxlength="40" placeholder="+49 …" value="${esc(w ? w.phone : '')}" /></div>
        </div>
        <div class="row2">
          <div class="field"><label for="w-mail">E-Mail</label><input id="w-mail" name="email" type="email" maxlength="120" placeholder="name@firma.de" value="${esc(w ? w.email || '' : '')}" /></div>
          <div class="field"><label for="w-sup">Führungskraft</label><select id="w-sup" name="supervisorId"><option value="">Direkt unter der Firma</option>
            ${sups.map((s) => `<option value="${s.id}" ${w && w.supervisorId === s.id ? 'selected' : ''}>${esc(s.name)}${s.role ? ` (${esc(s.role)})` : ''}</option>`).join('')}</select></div>
        </div>
        <datalist id="roles">${(window.ROLES || []).map((r) => `<option>${esc(r)}</option>`).join('')}</datalist>
        <div class="field"><label for="w-notes">Notizen</label><textarea id="w-notes" name="notes" maxlength="500">${esc(w ? w.notes : '')}</textarea></div>`,
      async onSubmit(d) {
        await call('save_worker', { input: { id: w ? w.id : null, ...d, supervisorId: d.supervisorId ? Number(d.supervisorId) : null } });
        toast(editing ? 'Mitarbeiter gespeichert' : `${d.name.trim()} angelegt`);
        refresh();
      },
    });
  }

  async function assignForm({ materialId = null, workerId = null } = {}) {
    await Promise.all([loadMaterials(), loadWorkers()]);
    const mats = state.materials, workers = state.workers.filter((w) => !w.leftAt);
    if (!mats.length || !workers.length) {
      modal({ title: 'Material ausgeben', hideFooter: true,
        body: `<div class="empty" style="padding:10px 0 26px"><h3>${!mats.length ? 'Zuerst Material anlegen' : 'Zuerst Mitarbeiter anlegen'}</h3>
          <p>Für eine Ausgabe brauchen Sie mindestens ein Material und einen Mitarbeiter.</p>
          <div class="row"><button type="button" class="btn primary" id="goAdd">${icon('plus')}${!mats.length ? 'Material anlegen' : 'Mitarbeiter anlegen'}</button></div></div>`,
        onOpen(form, close) { $('#goAdd', form).onclick = () => { close(); (!mats.length ? catalogForm : workerForm)(); }; } });
      return;
    }
    modal({
      title: 'Material ausgeben', subtitle: 'Das Material wird vom Bestand abgezogen.', submit: 'Ausgeben',
      body: `
        <div class="field"><label for="a-mat">Material</label><select id="a-mat" name="materialId" required><option value="">Material wählen …</option>
          ${mats.map((m) => `<option value="${m.id}" ${m.id === materialId ? 'selected' : ''} ${m.quantity <= EPS ? 'disabled' : ''}>${esc(m.name)}${m.serial ? ` · SN ${esc(m.serial)}` : ''} (${num(m.quantity)} ${esc(m.unit)} da)</option>`).join('')}</select></div>
        <div class="field"><label for="a-wrk">Mitarbeiter</label><select id="a-wrk" name="workerId" required><option value="">Mitarbeiter wählen …</option>
          ${workers.map((w) => `<option value="${w.id}" ${w.id === workerId ? 'selected' : ''}>${esc(w.name)}${w.role ? ` (${esc(w.role)})` : ''}</option>`).join('')}</select></div>
        <div class="field"><label for="a-q">Menge</label><div class="suffix"><input id="a-q" name="quantity" inputmode="decimal" required placeholder="0" /><span id="unitSuffix"></span></div>
          <div class="meter" style="margin-top:6px"><i id="takeBar" style="width:0%;transition:width .5s var(--expo)"></i></div>
          <span class="hint" id="availHint">&nbsp;</span></div>
        <div class="field"><label for="a-note">Notiz</label><input id="a-note" name="note" maxlength="200" placeholder="z. B. Gleisbaustelle Dortmund Hbf, Gleis 7" /></div>`,
      onOpen(form) {
        const sel = $('select[name=materialId]', form), q = $('input[name=quantity]', form);
        const upd = () => {
          const m = mats.find((x) => x.id === Number(sel.value)), v = toNum(q.value);
          $('#unitSuffix', form).textContent = m ? m.unit : '';
          if (!m) { $('#availHint', form).innerHTML = '&nbsp;'; $('#takeBar', form).style.width = '0%'; return; }
          const share = isNaN(v) ? 0 : Math.min(100, (v / Math.max(m.quantity, EPS)) * 100);
          $('#takeBar', form).style.width = `${share}%`;
          const rest = isNaN(v) ? m.quantity : m.quantity - v;
          $('#availHint', form).innerHTML = isNaN(v) ? `${qty(m.quantity, m.unit)} verfügbar` : rest < -EPS ? `Nur ${qty(m.quantity, m.unit)} verfügbar` : `Danach noch ${qty(rest, m.unit)} auf Lager (${Math.round(share)} % entnommen)`;
        };
        sel.addEventListener('change', upd); q.addEventListener('input', upd); upd();
        if (materialId && !workerId) setTimeout(() => $('select[name=workerId]', form).focus(), 80);
        if (materialId && workerId) setTimeout(() => q.focus(), 80);
      },
      async onSubmit(d) {
        const quantity = toNum(d.quantity);
        if (!d.materialId) throw 'Bitte ein Material auswählen.';
        if (!d.workerId) throw 'Bitte einen Mitarbeiter auswählen.';
        if (isNaN(quantity) || quantity <= 0) throw 'Bitte eine Menge größer als null eingeben.';
        await call('assign_material', { materialId: Number(d.materialId), workerId: Number(d.workerId), quantity, note: d.note });
        const m = mats.find((x) => x.id === Number(d.materialId)), w = workers.find((x) => x.id === Number(d.workerId));
        toast(`${num(quantity)} ${m.unit} ${m.name} an ${w.name} ausgegeben`);
        refresh();
      },
    });
  }

  function restockForm(m) {
    modal({ title: 'Einlagern', subtitle: esc(m.name), submit: 'Zum Bestand hinzufügen',
      body: `<div class="summary"><div class="grow kicker">Aktueller Bestand</div><b class="num">${num(m.quantity)}</b><span class="muted">${esc(m.unit)}</span></div>
        <div class="field"><label for="r-a">Gelieferte Menge</label><div class="suffix"><input id="r-a" name="amount" inputmode="decimal" required placeholder="0" /><span>${esc(m.unit)}</span></div></div>
        <div class="field"><label for="r-n">Notiz</label><input id="r-n" name="note" maxlength="200" placeholder="z. B. Lieferung Hersteller" /></div>`,
      async onSubmit(d) {
        const amount = toNum(d.amount);
        if (isNaN(amount) || amount <= 0) throw 'Bitte eine Menge größer als null eingeben.';
        await call('restock_material', { id: m.id, amount, note: d.note });
        toast(`${num(amount)} ${m.unit} ${m.name} eingelagert`); refresh();
      } });
  }

  function correctForm(m) {
    modal({ title: 'Bestand korrigieren', subtitle: `${esc(m.name)}: genaue Menge nach dem Zählen eintragen.`, submit: 'Bestand setzen',
      body: `<div class="summary"><div class="grow kicker">Laut System</div><b class="num">${num(m.quantity)}</b><span class="muted">${esc(m.unit)}</span></div>
        <div class="field"><label for="c-q">Tatsächlich gezählt</label><div class="suffix"><input id="c-q" name="quantity" inputmode="decimal" required /><span>${esc(m.unit)}</span></div></div>
        <div class="field"><label for="c-n">Grund</label><input id="c-n" name="note" maxlength="200" placeholder="z. B. Inventur, defekt, verloren" /></div>`,
      onOpen(form) { const i = $('input[name=quantity]', form); i.value = num(m.quantity); setTimeout(() => i.select(), 80); },
      async onSubmit(d) {
        const quantity = toNum(d.quantity);
        if (isNaN(quantity) || quantity < 0) throw 'Bitte eine gültige Menge eingeben (0 oder mehr).';
        await call('correct_stock', { id: m.id, quantity, note: d.note });
        toast(`${m.name}: Bestand auf ${num(quantity)} ${m.unit} gesetzt`); refresh();
      } });
  }

  function returnForm(a, after) {
    modal({ title: 'Rückgabe', subtitle: `${esc(a.workerName)} bringt ${esc(a.materialName)} zurück ins Lager.`, submit: 'Zurück ins Lager',
      body: `<div class="summary"><div class="av">${esc(initials(a.workerName))}</div><div class="grow"><div style="font-weight:600">${esc(a.workerName)}</div><div class="muted" style="font-size:13px">hat noch</div></div><b class="num">${num(a.outstanding)}</b><span class="muted">${esc(a.unit)}</span></div>
        <div class="field"><label for="rt-a">Zurückgegebene Menge</label><div class="suffix"><input id="rt-a" name="amount" inputmode="decimal" required /><span>${esc(a.unit)}</span></div>
          <span class="hint">Der Rest bleibt beim Mitarbeiter. „Verbraucht“ wählen, wenn der Rest aufgebraucht wurde.</span></div>
        <div class="field"><label for="rt-n">Notiz</label><input id="rt-n" name="note" maxlength="200" /></div>`,
      onOpen(form) { const i = $('input[name=amount]', form); i.value = num(a.outstanding); setTimeout(() => i.select(), 80); },
      async onSubmit(d) {
        const amount = toNum(d.amount);
        if (isNaN(amount) || amount <= 0) throw 'Bitte eine Menge größer als null eingeben.';
        await call('return_assignment', { id: a.id, amount, note: d.note });
        toast(`${num(amount)} ${a.unit} ${a.materialName} wieder auf Lager`);
        after ? after() : refresh();
      } });
  }

  function consumeForm(a, after) {
    modal({ title: 'Als verbraucht markieren', subtitle: 'Das Material wurde im Einsatz verbraucht, beschädigt oder ist verloren und kommt nicht zurück.', submit: 'Verbraucht',
      body: `<div class="summary"><div class="av">${esc(initials(a.workerName))}</div><div class="grow"><div style="font-weight:600">${esc(a.materialName)}</div><div class="muted" style="font-size:13px">verbraucht von ${esc(a.workerName)}</div></div><b class="num">${num(a.outstanding)}</b><span class="muted">${esc(a.unit)}</span></div>
        <div class="field"><label for="cs-n">Notiz</label><input id="cs-n" name="note" maxlength="200" placeholder="z. B. defekt, verloren, verbraucht im Einsatz" /></div>`,
      async onSubmit(d) {
        await call('consume_assignment', { id: a.id, note: d.note });
        toast(`${num(a.outstanding)} ${a.unit} ${a.materialName} als verbraucht markiert`);
        after ? after() : refresh();
      } });
  }

  async function workerDetail(id) {
    if (!state.workers.find((w) => w.id === id)) await loadWorkers();
    const w = state.workers.find((x) => x.id === id);
    if (!w) return;
    const m = modal({ title: w.name, subtitle: esc(w.role || 'Mitarbeiter') + (w.phone ? ` · ${esc(w.phone)}` : ''), wide: true, hideFooter: true, body: '<div id="wdBody" class="empty-sm">Wird geladen …</div>' });
    const paint = async () => {
      const list = await call('list_assignments', { workerId: id, openOnly: false });
      const box = $('#wdBody', m.form);
      if (!box) return;
      box.className = '';
      box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
          <span class="kicker">${plural(list.filter((a) => !a.closedAt).length, 'offene Position', 'offene Positionen')} · ${list.length} insgesamt</span>
          <button type="button" class="btn sm primary" id="wdAssign">${icon('send', 'sm')}Material ausgeben</button></div>
        ${list.length ? `<div class="panel table-wrap" style="margin-bottom:22px"><table>${assignmentHead(false)}<tbody>${assignmentRows(list, { showWorker: false, compact: true })}</tbody></table></div>`
          : `<div class="empty-sm" style="padding-bottom:30px">${esc(w.name)} hat noch kein Material bekommen.</div>`}`;
      M.reveal(box, { soft: true });
      $('#wdAssign', box).onclick = () => { m.close(); assignForm({ workerId: id }); };
      box.onclick = (e) => {
        const b = e.target.closest('[data-action]'); if (!b) return;
        const a = list.find((x) => x.id === Number(b.dataset.id));
        const after = () => { paint(); refresh(); };
        if (b.dataset.action === 'return') returnForm(a, after);
        if (b.dataset.action === 'consume') consumeForm(a, after);
        if (b.dataset.action === 'received') call('confirm_received', { id: a.id }).then(() => { toast(`${a.materialName} bei ${a.workerName} angekommen`); after(); }).catch(fail);
      };
    };
    paint().catch(fail);
  }

  // Branchenkatalog: 30 fertige Auswahlen + eigene Vorlagen; Anlegen mit echtem Fortschritt + Restzeit
  async function catalogForm() {
    await loadMaterials();
    let custom = await call('list_catalog');
    const THEMES = window.CATALOG_THEMES;
    const key = `catalogTheme:${state.workspaceId}`;
    let theme = null;
    try { theme = await api.call('get_setting', { key }); } catch (_) { /* egal */ }
    if (!THEMES.some((t) => t.id === theme)) theme = null;
    let items = [];
    const have = () => new Set(state.materials.map((m) => m.name.toLowerCase()));
    const cur = () => THEMES.find((t) => t.id === theme);

    const pickerHtml = () => `<div class="th-grid" id="thGrid">${THEMES.map((t, i) => `
      <button type="button" class="th-card ${t.id === theme ? 'on' : ''}" data-catalog-theme="${t.id}" data-q="${esc((t.name + ' ' + t.desc + ' ' + t.items.map((x) => x.name).join(' ')).toLowerCase())}">
        <span class="th-n mono">${String(i + 1).padStart(2, '0')}</span>
        <b>${esc(t.name)}</b><small>${esc(t.desc)}</small><span class="th-count mono">${t.items.length} Teile</span></button>`).join('')}</div>`;
    const listHtml = () => {
      const h = have(), t = cur();
      items = [...custom.map((c) => ({ name: c.name, unit: c.unit, category: c.category || 'Ohne Kategorie', min: c.minStock, customId: c.id, group: 'Eigene Vorlagen' })),
        ...(t ? t.items.map((c) => ({ ...c, group: c.category })) : [])];
      const groups = new Map();
      items.forEach((c, i) => { if (!groups.has(c.group)) groups.set(c.group, []); groups.get(c.group).push({ ...c, i }); });
      return [...groups.entries()].map(([g, list]) => `<div class="cat-sec"><div class="cat-group">${esc(g)} · ${list.length}</div>
        ${list.map((c) => { const ex = h.has(c.name.toLowerCase()); return `<label class="cat-item ${ex ? 'exists' : ''}" data-name="${esc(c.name.toLowerCase())}">
          <input type="checkbox" name="pick" value="${c.i}" ${ex ? 'disabled' : ''} />
          <span><span style="font-weight:650">${esc(c.name)}</span><span class="cat"> · ${esc(c.unit)}${c.customId ? ` · ${esc(c.category)}` : ''} · min ${num(c.min)}${ex ? ' · bereits angelegt' : ''}</span></span>
          <span style="display:flex;gap:4px;align-items:center"><input class="qty" name="q${c.i}" inputmode="decimal" placeholder="Bestand" aria-label="Anfangsbestand ${esc(c.name)}" ${ex ? 'disabled' : ''} />
          ${c.customId ? `<button type="button" class="icon-btn" data-del-tpl="${c.customId}" title="Vorlage löschen" aria-label="Vorlage ${esc(c.name)} löschen" style="pointer-events:auto;opacity:1">${icon('trash')}</button>` : ''}</span></label>`; }).join('')}</div>`).join('')
        || '<div class="empty-sm">Noch keine Einträge.</div>';
    };

    modal({
      title: 'Katalog', wide: true, submit: 'Ausgewählte anlegen',
      subtitle: `${THEMES.length} fertige Branchen-Auswahlen mit typischem Material, plus Ihre eigenen Vorlagen.`,
      body: `
        <div class="cat-top">
          <button type="button" class="btn sm" id="thBack">${icon('grid', 'sm')}Branche wechseln</button>
          <div class="cat-theme" id="thName"></div>
          <span class="kicker" id="catCount">0 ausgewählt</span>
        </div>
        <div class="toolbar" style="margin-top:12px">
          <div class="search">${icon('search')}<input id="catQ" type="search" placeholder="Suchen …" aria-label="Katalog durchsuchen" /></div>
          <details class="tpl-new" id="tplBox"><summary class="btn sm" style="list-style:none;width:max-content">${icon('plus', 'sm')}Eigene Vorlage</summary>
            <div class="tpl-form">
              <div class="field"><label for="t-name">Name</label><input id="t-name" maxlength="120" placeholder="z. B. Funkgerät Typ XY" /></div>
              <div class="row2">
                <div class="field"><label for="t-cat">Kategorie</label><input id="t-cat" maxlength="60" placeholder="z. B. Funk & Kommunikation" /></div>
                <div class="row2"><div class="field"><label for="t-unit">Einheit</label><input id="t-unit" list="units" maxlength="20" value="Stk" /></div>
                  <div class="field"><label for="t-min">Mindest&shy;bestand</label><input id="t-min" inputmode="decimal" placeholder="0" /></div></div>
              </div>
              <button type="button" class="btn sm primary" id="tplSave">${icon('check', 'sm')}Vorlage speichern</button>
            </div></details>
        </div>
        <datalist id="units">${UNITS.map((u) => `<option>${u}</option>`).join('')}</datalist>
        <div id="catStage"></div>
        <div class="progress-box" id="catProg"><div class="meter thick"><i id="catBar" style="transform:scaleX(0)"></i></div>
          <div class="progress-meta"><span id="catStep">0 / 0</span><span id="catEta"></span></div></div>`,
      onOpen(form) {
        const stage = $('#catStage', form);
        const upd = () => { $('#catCount', form).textContent = `${$$('input[name=pick]:checked', form).length} ausgewählt`; };
        const filter = () => {
          const q = $('#catQ', form).value.toLowerCase().trim();
          if (!cur()) { $$('.th-card', stage).forEach((c) => (c.style.display = !q || c.dataset.q.includes(q) ? '' : 'none')); return; }
          $$('.cat-item', stage).forEach((it) => (it.style.display = !q || it.dataset.name.includes(q) ? '' : 'none'));
          $$('.cat-sec', stage).forEach((s) => (s.style.display = $$('.cat-item', s).some((it) => it.style.display !== 'none') ? '' : 'none'));
        };
        const paint = () => {
          const t = cur();
          $('#thName', form).innerHTML = t ? `<span class="kicker">Branche</span><b>${esc(t.name)}</b>` : '<span class="kicker">Schritt 1</span><b>Branche wählen</b>';
          $('#thBack', form).style.display = t ? '' : 'none';
          $('#catQ', form).placeholder = t ? `In „${t.name}“ suchen …` : 'Branche oder Material suchen …';
          $('#catCount', form).style.visibility = t ? '' : 'hidden';
          stage.innerHTML = t ? `<div class="cat-list" id="catList">${listHtml()}</div>` : pickerHtml();
          filter(); upd();
          const kids = t ? $$('.cat-sec', stage) : $$('.th-card', stage);
          kids.forEach((k, i) => M.animate(k, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: Math.min(i, 30) * 18 }));
        };
        stage.addEventListener('click', async (e) => {
          const card = e.target.closest('button[data-catalog-theme]');
          if (card) {
            theme = card.dataset.catalogTheme; $('#catQ', form).value = '';
            api.call('set_setting', { key, value: theme }).catch(() => {});
            return paint();
          }
          const del = e.target.closest('[data-del-tpl]');
          if (del) {
            e.preventDefault();
            try { await call('delete_catalog_item', { id: Number(del.dataset.delTpl) }); custom = await call('list_catalog'); paint(); toast('Vorlage gelöscht'); } catch (err) { fail(err); }
          }
        });
        stage.addEventListener('input', (e) => {
          if (!e.target.classList.contains('qty')) return;
          const cb = e.target.closest('.cat-item').querySelector('input[type=checkbox]');
          if (e.target.value.trim() && !cb.checked) { cb.checked = true; upd(); }
        });
        form.addEventListener('change', upd);
        $('#thBack', form).onclick = () => { theme = null; $('#catQ', form).value = ''; paint(); };
        $('#catQ', form).addEventListener('input', filter);
        $('#tplSave', form).addEventListener('click', async () => {
          const minRaw = $('#t-min', form).value.trim(), min = minRaw === '' ? 0 : toNum(minRaw);
          try {
            if (isNaN(min)) throw 'Mindestbestand bitte als Zahl eingeben.';
            const name = $('#t-name', form).value;
            await call('save_catalog_item', { input: { name, unit: $('#t-unit', form).value, category: $('#t-cat', form).value, minStock: min } });
            custom = await call('list_catalog');
            if (!cur()) theme = THEMES[0].id;
            paint();
            const row = $$('.cat-item', stage).find((it) => it.dataset.name === name.trim().toLowerCase());
            if (row) { const box = row.querySelector('input[type=checkbox]'); if (!box.disabled) box.checked = true; upd(); }
            ['#t-name', '#t-cat', '#t-min'].forEach((s) => ($(s, form).value = ''));
            $('#tplBox', form).open = false;
            toast(`Vorlage „${name.trim()}“ gespeichert`);
          } catch (err) { fail(err); }
        });
        paint();
      },
      async onSubmit(_, form) {
        if (!cur()) throw 'Bitte zuerst eine Branche wählen.';
        const picks = $$('input[name=pick]:checked', form).map((cb) => ({ c: items[Number(cb.value)], q: $(`input[name=q${cb.value}]`, form).value }));
        if (!picks.length) throw 'Bitte mindestens einen Eintrag auswählen.';
        for (const p of picks) { const v = p.q.trim() === '' ? 0 : toNum(p.q); if (isNaN(v) || v < 0) throw `Ungültiger Bestand bei ${p.c.name}.`; p.v = v; }
        $('#catProg', form).classList.add('on');
        const t0 = performance.now();
        let done = 0;
        for (const p of picks) {
          $('#catStep', form).textContent = `${done + 1} / ${picks.length} · ${p.c.name}`;
          try { await call('save_material', { input: { id: null, name: p.c.name, unit: p.c.unit, quantity: p.v, minStock: p.c.min, notes: '', category: p.c.customId && p.c.category === 'Ohne Kategorie' ? '' : p.c.category } }); }
          catch (e) { if (e !== REQUEST_SENT) throw e; }
          done++;
          const el = performance.now() - t0, eta = (el / done) * (picks.length - done);
          $('#catBar', form).style.transition = 'transform .35s var(--expo)';
          $('#catBar', form).style.transform = `scaleX(${done / picks.length})`;
          $('#catEta', form).textContent = done < picks.length ? `${secs(el)} · noch ca. ${secs(eta)}` : `fertig in ${secs(el)}`;
        }
        await new Promise((r) => setTimeout(r, 450));
        toast(asRequest() ? `${plural(done, 'Anfrage', 'Anfragen')} an die Administratoren gesendet` : `${plural(done, 'Eintrag', 'Einträge')} angelegt`, { ms: performance.now() - t0 });
        refresh();
      },
    });
  }

  // ───────────── Excel-/CSV-Import ─────────────
  const IMP_FIELDS = [
    ['name', 'Bezeichnung *', ['bezeichnung', 'material', 'artikel', 'name', 'beschreibung', 'produkt', 'gegenstand', 'teil', 'gerät']],
    ['quantity', 'Bestand', ['menge', 'bestand', 'anzahl', 'stück', 'stk', 'qty', 'quantity', 'vorrat', 'lager']],
    ['unit', 'Einheit', ['einheit', '=me', 'unit', 'maßeinheit', 'mengeneinheit']],
    ['minStock', 'Mindestbestand', ['mindest', 'min.', 'minimum', 'meldebestand', '=min']],
    ['category', 'Kategorie', ['kategorie', 'gruppe', 'warengruppe', '=typ', '=art', 'category']],
    ['serial', 'Seriennummer', ['serien', 's/n', '=sn', 'serial', 'inventar']],
    ['notes', 'Notizen', ['notiz', 'bemerkung', 'hinweis', 'kommentar', 'lagerort', 'info', 'notes']],
  ];
  const colName = (i) => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
  const cellText = (v) => (v == null ? '' : String(v).trim());
  // Kopfzeile: erste der ersten 15 Zeilen mit einem bekannten Spaltennamen, sonst erste gefüllte Zeile
  function impHeaderRow(rows) {
    const known = IMP_FIELDS.flatMap((f) => f[2]).map((k) => k.replace('=', ''));
    for (let r = 0; r < Math.min(15, rows.length); r++) {
      const txt = (rows[r] || []).map((c) => cellText(c).toLowerCase()).filter(Boolean);
      if (txt.length >= 2 && txt.some((t) => typeof t === 'string' && known.some((k) => t.includes(k)))) return r;
    }
    return Math.max(0, rows.findIndex((r) => r && r.some((c) => c != null)));
  }
  // Spalten automatisch zuordnen (Reihenfolge wichtig: „Mindestbestand“ vor „Bestand“)
  function impAutoMap(head) {
    const used = new Set(), map = {};
    const h = head.map((c) => cellText(c).toLowerCase());
    for (const key of ['serial', 'minStock', 'unit', 'quantity', 'category', 'notes', 'name']) {
      const words = IMP_FIELDS.find((f) => f[0] === key)[2];
      const i = h.findIndex((t, idx) => t && !used.has(idx) && words.some((w) => (w[0] === '=' ? t.replace(/[.:]/g, '') === w.slice(1) : t.includes(w))));
      if (i >= 0) { map[key] = i; used.add(i); }
    }
    if (map.name == null) { const i = h.findIndex((t, idx) => !used.has(idx)); if (i >= 0) map.name = i; }
    return map;
  }
  // Datenzeilen → Import-Zeilen mit Prüfung
  function impRows(rows, headerRow, map, existing) {
    const seen = new Set(), out = [];
    rows.slice(headerRow + 1).forEach((r, k) => {
      const get = (key) => (map[key] == null ? null : (r || [])[map[key]]);
      if (!IMP_FIELDS.some(([key]) => cellText(get(key)) !== '')) return;
      const qRaw = get('quantity'), mRaw = get('minStock');
      const quantity = cellText(qRaw) === '' ? 0 : toNum(qRaw), minStock = cellText(mRaw) === '' ? 0 : toNum(mRaw);
      let unit = cellText(get('unit'));
      if (!unit && typeof qRaw === 'string') unit = qRaw.replace(/^[\s\d.,'-]+/, '').trim().slice(0, 20);
      const row = { name: cellText(get('name')).slice(0, 120), unit: unit || 'Stk', quantity, minStock, category: cellText(get('category')).slice(0, 60), serial: cellText(get('serial')).slice(0, 80), notes: cellText(get('notes')).slice(0, 500) };
      let problem = '';
      if (!row.name) problem = 'Name fehlt';
      else if (isNaN(quantity) || quantity < 0) problem = `Bestand „${cellText(qRaw)}“ ist keine Zahl`;
      else if (isNaN(minStock) || minStock < 0) problem = `Mindestbestand „${cellText(mRaw)}“ ist keine Zahl`;
      const key = row.name.toLowerCase();
      out.push({ row, line: headerRow + k + 2, problem, dup: !problem && (existing.has(key) || seen.has(key)) });
      if (!problem) seen.add(key);
    });
    return out;
  }

  async function importForm() {
    await loadMaterials();
    const existing = new Set(state.materials.map((m) => m.name.toLowerCase()));
    let sheets = null, sheetIdx = 0, headerRow = 0, map = {}, items = [];
    modal({
      title: 'Material aus Excel importieren', wide: true, submit: 'Importieren',
      subtitle: `Excel (.xlsx, .xls), OpenDocument (.ods) oder CSV. Ziel: ${esc(currentWs() ? currentWs().name : '')}.`,
      body: `<label class="imp-drop" id="impDrop"><input type="file" id="impFile" accept=".xlsx,.xlsm,.xls,.xlsb,.ods,.csv,.txt" />
          <b>Datei wählen oder hierher ziehen</b><div class="muted" style="font-size:13px;margin-top:4px" id="impName">Eine Zeile pro Material, Spaltennamen in der ersten Zeile (z. B. Bezeichnung, Menge, Einheit, Seriennummer).</div></label>
        <div id="impStage"></div>
        ${!api.isPreview && !asRequest() ? '<label class="check import-labels"><input type="checkbox" name="labels">Nach dem Import QR-Codes für diese Datei auswählen</label>' : ''}`,
      onOpen(form, close) {
        let loadId = 0;
        const stage = $('#impStage', form), drop = $('#impDrop', form);
        const paint = () => {
          const rows = sheets[sheetIdx].rows, head = rows[headerRow] || [];
          const width = Math.max(0, ...rows.slice(0, 200).map((r) => (r || []).length));
          const opts = (sel) => `<option value="">— nicht importieren —</option>${Array.from({ length: width }, (_, i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${esc(cellText(head[i]) || `Spalte ${colName(i)}`)}</option>`).join('')}`;
          items = impRows(rows, headerRow, map, existing);
          const bad = items.filter((x) => x.problem).length, dup = items.filter((x) => x.dup).length;
          stage.innerHTML = `
            <div class="row2" style="margin-top:14px">
              ${sheets.length > 1 ? `<div class="field"><label for="impSheet">Tabellenblatt</label><select id="impSheet">${sheets.map((s, i) => `<option value="${i}" ${i === sheetIdx ? 'selected' : ''}>${esc(s.name)} (${s.rows.length} Zeilen)</option>`).join('')}</select></div>` : '<div></div>'}
              <div class="field"><label for="impHead">Spaltennamen stehen in Zeile</label><input id="impHead" type="number" min="1" max="${rows.length}" value="${headerRow + 1}" /></div></div>
            <div class="kicker" style="margin-bottom:6px">Spalten zuordnen</div>
            <div class="imp-map">${IMP_FIELDS.map(([k, label]) => `<div class="field"><label>${label}</label><select data-map="${k}" class="select-sm">${opts(map[k])}</select></div>`).join('')}</div>
            <div class="field"><label>Material, das es schon gibt (gleicher Name)</label>
              <div class="seg seg-sm" id="impMode"><button type="button" data-m="skip" class="on">Überspringen</button><button type="button" data-m="add">Bestand addieren</button></div></div>
            <div class="kicker" style="margin:10px 0 6px">${plural(items.length - bad, 'Zeile', 'Zeilen')} bereit${dup ? ` · ${dup} schon vorhanden` : ''}${bad ? ` · ${bad} fehlerhaft (werden ausgelassen)` : ''}</div>
            <div class="imp-prev"><table><thead><tr><th>Zeile</th><th>Bezeichnung</th><th class="r">Bestand</th><th>Einheit</th><th class="r">Min.</th><th>Kategorie</th><th>Seriennr.</th><th>Hinweis</th></tr></thead><tbody>
              ${items.slice(0, 200).map((x) => `<tr class="${x.problem ? 'bad' : x.dup ? 'dup' : ''}"><td class="num">${x.line}</td><td>${esc(x.row.name)}</td><td class="r num">${x.problem ? '' : num(x.row.quantity)}</td><td>${esc(x.row.unit)}</td><td class="r num">${x.problem ? '' : num(x.row.minStock)}</td><td>${esc(x.row.category)}</td><td class="mono">${esc(x.row.serial)}</td><td>${esc(x.problem)}</td></tr>`).join('')}
              ${items.length > 200 ? `<tr><td colspan="8" class="faint">… und ${items.length - 200} weitere</td></tr>` : ''}</tbody></table></div>`;
          $('#impMode', stage).dataset.mode = 'skip';
        };
        const load = async (file) => {
          if (!file) return;
          const id = ++loadId;
          sheets = null;
          stage.replaceChildren();
          if (file.size > 15 * 1024 * 1024) return fail('Die Datei ist zu groß (höchstens 15 MB).');
          $('#impName', form).textContent = `${file.name} wird gelesen …`;
          try {
            const data = Array.from(new Uint8Array(await file.arrayBuffer()));
            const parsed = await api.call('parse_import', { name: file.name, data });
            if (id !== loadId || !form.isConnected) return;
            const deviceSheet = window.SR.G.findDeviceSheet(parsed);
            if (deviceSheet) {
              if (asRequest()) throw 'Einzelgeräte bitte am Lager-PC mit Schreibrechten importieren.';
              const printLabels = !!form.elements.labels?.checked;
              await close();
              window.SR.G.importDevices(parsed, deviceSheet, printLabels);
              return;
            }
            sheets = parsed;
            // bestes Tabellenblatt: meiste bekannte Spaltennamen, Anleitungs-Blätter zuletzt
            const score = (s) => { const h = impHeaderRow(s.rows); const known = Object.keys(impAutoMap(s.rows[h] || [])).length;
              return (/anleitung|hinweis|info|start|readme/i.test(s.name) ? -1e6 : 0) + known * 1e4 + Math.min(s.rows.length, 9999); };
            sheetIdx = sheets.reduce((best, s, i) => (score(s) > score(sheets[best]) ? i : best), 0);
            headerRow = impHeaderRow(sheets[sheetIdx].rows); map = impAutoMap(sheets[sheetIdx].rows[headerRow] || []);
            $('#impName', form).textContent = `${file.name} · ${plural(sheets.length, 'Tabellenblatt', 'Tabellenblätter')}`;
            paint();
          } catch (e) { if (id !== loadId || !form.isConnected) return; sheets = null; stage.innerHTML = ''; $('#impName', form).textContent = file.name; fail(e); }
        };
        $('#impFile', form).addEventListener('change', (e) => load(e.target.files[0]));
        drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('over'));
        drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); load(e.dataTransfer.files[0]); });
        stage.addEventListener('change', (e) => {
          const t = e.target;
          if (t.id === 'impSheet') { sheetIdx = Number(t.value); headerRow = impHeaderRow(sheets[sheetIdx].rows); map = impAutoMap(sheets[sheetIdx].rows[headerRow] || []); }
          else if (t.id === 'impHead') { headerRow = Math.max(0, Math.min(sheets[sheetIdx].rows.length - 1, Number(t.value) - 1 || 0)); map = impAutoMap(sheets[sheetIdx].rows[headerRow] || []); }
          else if (t.dataset.map) { if (t.value === '') delete map[t.dataset.map]; else map[t.dataset.map] = Number(t.value); }
          else return;
          const mode = $('#impMode', stage).dataset.mode; paint(); setMode(mode);
        });
        const setMode = (m) => { const seg = $('#impMode', stage); seg.dataset.mode = m; $$('button', seg).forEach((b) => b.classList.toggle('on', b.dataset.m === m)); };
        stage.addEventListener('click', (e) => { const b = e.target.closest('#impMode [data-m]'); if (b) setMode(b.dataset.m); });
      },
      async onSubmit(_, form) {
        if (!sheets) throw 'Bitte zuerst eine Datei wählen.';
        if (map.name == null) throw 'Bitte die Spalte mit der Bezeichnung zuordnen.';
        const rows = items.filter((x) => !x.problem).map((x) => x.row);
        if (!rows.length) throw 'Keine gültigen Zeilen zum Importieren.';
        const mode = $('#impMode', form).dataset.mode || 'skip';
        const t0 = performance.now();
        const r = await call('import_materials', { workspaceId: state.workspaceId, rows, mode });
        const parts = [r.created && `${r.created} angelegt`, r.updated && `${r.updated} ergänzt`, r.skipped && `${r.skipped} übersprungen`, r.errors.length && `${r.errors.length} mit Fehler`].filter(Boolean);
        toast(`Import fertig: ${parts.join(', ') || 'nichts geändert'}`, { ms: performance.now() - t0, err: r.errors.length > 0 && !r.created && !r.updated });
        refresh();
        if (form.elements.labels?.checked && r.materialIds?.length) {
          window.SR.G.materialLabels(new Set(r.materialIds)).catch(fail);
        }
      },
    });
  }

  // Sicherung mit Fortschritt + Zeit
  function backupFlow() {
    const m = modal({ title: 'Daten sichern', subtitle: 'Eine vollständige Kopie aller Firmen und Konten wird im Ordner „Dokumente / Stockroom Sicherungen“ gespeichert.', hideFooter: true,
      body: `<div class="meter thick"><i id="bkBar" style="transform:scaleX(0)"></i></div>
        <div class="progress-meta"><span id="bkStep">Datenbank wird kopiert …</span><span id="bkTime">0,00 s</span></div>
        <div id="bkDone" style="margin:18px 0 22px"></div>` });
    const t0 = performance.now(), bar = $('#bkBar', m.form);
    const stop = M.tween({ from: 0, to: 0.85, duration: 1500, easing: M.ease.outCubic, update: (v) => (bar.style.transform = `scaleX(${v})`) });
    const iv = setInterval(() => { const t = $('#bkTime', m.form); if (t) t.textContent = secs(performance.now() - t0); }, 40);
    call('backup_database').then((res) => {
      stop(); clearInterval(iv);
      const ms = performance.now() - t0;
      const p = typeof res === 'string' ? res : res.path, kb = res && res.bytes ? `${num(res.bytes / 1024)} KB` : '';
      bar.style.transition = 'transform .5s var(--expo)'; bar.style.transform = 'scaleX(1)';
      $('#bkStep', m.form).textContent = `Gesichert${kb ? ` · ${kb}` : ''}`;
      $('#bkTime', m.form).textContent = secs(ms);
      $('#bkDone', m.form).innerHTML = `<div class="kicker" style="margin-bottom:6px">Gespeichert unter</div><div class="mono" style="font-size:12.5px;word-break:break-all">${esc(p)}</div>
        <div style="margin-top:18px;text-align:right"><button type="button" class="btn primary" data-close>Fertig</button></div>`;
      $('[data-close]', $('#bkDone', m.form)).onclick = m.close;
      M.reveal($('#bkDone', m.form));
    }).catch((e) => { stop(); clearInterval(iv); $('#bkStep', m.form).textContent = 'Fehlgeschlagen'; $('#bkDone', m.form).innerHTML = `<div class="form-error show">${esc(e)}</div>`; });
  }

  // ───────────── Aktionen ─────────────
  const findMat = (id) => state.materials.find((m) => m.id === id);
  const findWorker = (id) => state.workers.find((w) => w.id === id);
  const findAsg = (id) => assignmentCache.find((a) => a.id === id);
  const ACTIONS = {
    assign: (id) => assignForm({ materialId: id }),
    assignTo: (id) => assignForm({ workerId: id }),
    restock: async (id) => { if (!findMat(id)) await loadMaterials(); restockForm(findMat(id)); },
    correct: (id) => correctForm(findMat(id)),
    editMaterial: (id) => materialForm(findMat(id)),
    async deleteMaterial(id) {
      const m = findMat(id);
      if (!(await confirmDialog('Material löschen?', `<b>${esc(m.name)}</b> und seine Ausgaben werden entfernt. Der Verlauf bleibt erhalten. Das kann nicht rückgängig gemacht werden.`))) return;
      try { await call('delete_material', { id }); toast(`${m.name} gelöscht`); refresh(); } catch (e) { fail(e); }
    },
    editWorker: (id) => workerForm(findWorker(id)),
    async deleteWorker(id) {
      const w = findWorker(id);
      if (!(await confirmDialog('Mitarbeiter löschen?', `<b>${esc(w.name)}</b> und seine Ausgaben werden entfernt. Das kann nicht rückgängig gemacht werden.`))) return;
      try { await call('delete_worker', { id }); toast(`${w.name} gelöscht`); refresh(); } catch (e) { fail(e); }
    },
    dismissWorker(id) {
      const w = findWorker(id);
      if (!w) return;
      const today = new Date(), pad = (n) => String(n).padStart(2, '0');
      const iso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
      const open = w.holdings.length;
      modal({
        title: `${w.name} kündigen`, submit: 'Kündigen', danger: true,
        body: `${open ? `<div class="form-error show" style="display:block">${esc(w.name)} hat noch Material (${w.holdings.map((h) => `${num(h.outstanding)} ${esc(h.unit)} ${esc(h.materialName)}`).join(', ')}). Bitte zuerst unter „Ausgaben“ zurücknehmen oder als verbraucht markieren.</div>` : ''}
          <div class="row2">
            <div class="field"><label for="dm-d">Austrittsdatum</label><input id="dm-d" name="date" type="date" value="${iso}" required /></div>
            <div class="field"><label for="dm-r">Grund</label><input id="dm-r" name="reason" maxlength="120" placeholder="optional" /></div>
          </div>`,
        async onSubmit(d) {
          await call('dismiss_worker', { id, date: d.date || null, reason: d.reason });
          toast(`${w.name} ist ausgeschieden`);
          refresh();
        },
      });
    },
    async rehireWorker(id) {
      const w = findWorker(id);
      await call('rehire_worker', { id });
      toast(`${w ? w.name : 'Mitarbeiter'} wieder eingestellt`);
      state.workerStatus = '';
      refresh();
    },
    workerDetail: (id) => workerDetail(id),
    return: (id) => returnForm(findAsg(id)),
    consume: (id) => consumeForm(findAsg(id)),
    async received(id) {
      const a = findAsg(id);
      await call('confirm_received', { id });
      toast(a ? `${a.materialName} bei ${a.workerName} angekommen` : 'Als angekommen markiert');
      refresh();
    },
    async status(id, el) {
      const s = el.dataset.s;
      if (!state.workers.find((w) => w.id === id)) await loadWorkers();
      const w = state.workers.find((x) => x.id === id);
      if (!w || (w.status || 'available') === s) return;
      const set = async (note) => {
        await call('set_worker_status', { id, status: s, note });
        toast(`${w.name}: ${WSTATUS[s].label}${note ? ` · ${note}` : ''}`);
        refresh();
      };
      if (s === 'available') return set('');
      modal({
        title: s === 'working' ? 'Im Einsatz' : 'Abwesend', subtitle: esc(w.name), submit: 'Status setzen',
        body: `<div class="field"><label for="st-n">${s === 'working' ? 'Einsatzort' : 'Grund'}</label>
          <input id="st-n" name="note" maxlength="120" placeholder="${s === 'working' ? 'z. B. Dortmund Hbf, Gleis 7' : 'z. B. Urlaub bis 24.11., krank'}" value="${esc(w.status === s ? w.statusNote : '')}" />
          <span class="hint">Optional.</span></div>`,
        onSubmit: (d) => set(d.note),
      });
    },
  };
  const GLOBAL = { newMaterial: () => materialForm(), newWorker: () => workerForm(), assign: () => assignForm(), catalog: () => catalogForm(), importFile: () => importForm(), intro: () => intro() };

  document.addEventListener('click', (e) => {
    if (e.target.closest('#modal-root') || e.target.closest('.intro') || e.target.closest('.auth')) return;
    // Nur-Lese-Konten: keine Änderungen (Backend prüft zusätzlich)
    const nav = e.target.closest('.nav-item[data-view]'); if (nav) return go(nav.dataset.view);
    const g = e.target.closest('[data-global]'); if (g) return Promise.resolve(GLOBAL[g.dataset.global]()).catch(fail);
    const to = e.target.closest('[data-go]'); if (to) return go(to.dataset.go);
    const a = e.target.closest('[data-action]');
    if (a && ACTIONS[a.dataset.action]) Promise.resolve(ACTIONS[a.dataset.action](Number(a.dataset.id), a)).catch(fail);
  });
  $('#backupBtn').addEventListener('click', backupFlow);
  $('#introBtn').addEventListener('click', () => intro());
  $('#themeBtn').onclick = () => window.StockroomTheme.settings(modal);
  window.addEventListener('resize', moveNavIndicator);
  document.addEventListener('keydown', (e) => {
    if ($('#modal-root').children.length || $('.intro') || $('.auth') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    if (e.key === '/') { const s = $('.view .search input'); if (s) { e.preventDefault(); s.focus(); } }
    if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); assignForm(); }
  });

  // ───────────── Arbeitsbereiche ─────────────
  const WS_KEY = 'stockroom.workspace';
  const wsBadge = (name) => `<span class="ws-badge" aria-hidden="true">${esc((name.trim()[0] || '?').toUpperCase())}</span>`;
  async function loadWorkspaces() {
    state.workspaces = await api.call('list_workspaces');
    if (!currentWs()) {
      let saved = null; try { saved = Number(localStorage.getItem(WS_KEY)); } catch (_) { /* gesperrt */ }
      const pick = state.workspaces.find((w) => w.id === saved) || state.workspaces[0];
      state.workspaceId = pick ? pick.id : null;
    }
    paintWsButton();
  }
  function paintWsButton() {
    const ws = currentWs(); if (!ws) return;
    $('#wsBtn').innerHTML = `${wsBadge(ws.name)}<span class="ws-label"><small>FIRMA</small><b>${esc(ws.name)}</b></span>${icon('chevrons', 'sm')}`;
    document.title = `Stockroom · ${ws.name}`;
  }
  function switchWorkspace(id) {
    if (id === state.workspaceId) return closeWsMenu();
    state.workspaceId = id; state.materials = []; state.workers = [];
    Object.assign(state, { matCategory: '', matQuery: '', workerQuery: '', asgQuery: '' });
    try { localStorage.setItem(WS_KEY, String(id)); } catch (_) { /* gesperrt */ }
    closeWsMenu(); paintWsButton();
    M.animate($('#wsBtn'), [{ transform: 'scale(.96)' }, { transform: 'none' }], { duration: 500 });
    toast(`Gewechselt zu ${currentWs().name}`);
    go(state.view);
  }
  function openWsMenu() {
    const menu = $('#wsMenu');
    menu.innerHTML = `<div class="kicker ws-menu-label">Firmen</div>
      ${state.workspaces.map((w) => `<div class="ws-row ${w.id === state.workspaceId ? 'on' : ''}">
        <button type="button" class="ws-pick" role="menuitemradio" aria-checked="${w.id === state.workspaceId}" data-ws="${w.id}">${wsBadge(w.name)}
          <span class="ws-label"><b>${esc(w.name)}</b><small>${w.materialCount} MATERIAL · ${w.workerCount} MA</small></span>${w.id === state.workspaceId ? icon('check', 'sm') : ''}</button>
        <button type="button" class="icon-btn" data-ws-rename="${w.id}" aria-label="${esc(w.name)} umbenennen" title="Umbenennen">${icon('edit')}</button></div>`).join('')}
      <div class="ws-sep"></div><button type="button" class="ws-new" id="wsNew">${icon('plus', 'sm')}Neue Firma</button>`;
    menu.hidden = false;
    $('#wsBtn').setAttribute('aria-expanded', 'true');
    M.animate(menu, [{ opacity: 0, transform: 'translateY(-6px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 380 });
    $$('.ws-row, .ws-new', menu).forEach((r, i) => M.animate(r, [{ opacity: 0, transform: 'translateX(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 400, delay: 40 + i * 40 }));
  }
  function closeWsMenu() {
    const menu = $('#wsMenu'); if (menu.hidden) return;
    $('#wsBtn').setAttribute('aria-expanded', 'false');
    M.animate(menu, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 140, easing: M.IN }).then(() => (menu.hidden = true));
  }
  function workspaceForm(ws) {
    const editing = !!ws;
    const canDelete = editing && state.workspaces.length > 1 && ws.materialCount === 0 && ws.workerCount === 0;
    modal({ title: editing ? 'Firma umbenennen' : 'Neue Firma',
      subtitle: editing ? '' : 'Mit eigenem Material, eigenen Mitarbeitern und eigenem Verlauf.', submit: editing ? 'Speichern' : 'Anlegen',
      body: `<div class="field"><label for="f-ws">Name</label><input id="f-ws" name="name" required maxlength="60" placeholder="z. B. Gleising GmbH" value="${esc(ws ? ws.name : '')}" /></div>
        ${canDelete ? `<button type="button" class="link" id="wsDelete">Diese leere Firma löschen</button>`
          : editing && state.workspaces.length > 1 ? '<p class="muted" style="font-size:12.5px">Zum Löschen zuerst alles Material und alle Mitarbeiter entfernen.</p>' : ''}`,
      onOpen(form, close) {
        const del = $('#wsDelete', form);
        if (del) del.onclick = async () => {
          close();
          if (!(await confirmDialog('Firma löschen?', `<b>${esc(ws.name)}</b> ist leer und wird samt Verlauf entfernt.`))) return;
          try { await api.call('delete_workspace', { id: ws.id }); toast(`${ws.name} gelöscht`); if (state.workspaceId === ws.id) state.workspaceId = null; await loadWorkspaces(); go(state.view); } catch (e) { fail(e); }
        };
      },
      async onSubmit(d) {
        if (editing) { await api.call('rename_workspace', { id: ws.id, name: d.name }); toast(`Umbenannt in ${d.name.trim()}`); await loadWorkspaces(); }
        else { const id = await api.call('create_workspace', { name: d.name }); await loadWorkspaces(); switchWorkspace(id); }
      } });
  }
  $('#wsBtn').addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!$('#wsMenu').hidden) return closeWsMenu();
    try { await loadWorkspaces(); } catch (err) { return fail(err); }
    openWsMenu();
  });
  $('#wsMenu').addEventListener('click', (e) => {
    e.stopPropagation();
    const p = e.target.closest('[data-ws]'); if (p) return switchWorkspace(Number(p.dataset.ws));
    const r = e.target.closest('[data-ws-rename]'); if (r) { closeWsMenu(); return workspaceForm(state.workspaces.find((w) => w.id === Number(r.dataset.wsRename))); }
    if (e.target.closest('#wsNew')) { closeWsMenu(); workspaceForm(); }
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#wsBox')) closeWsMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#wsMenu').hidden) { closeWsMenu(); $('#wsBtn').focus(); } });

  // ───────────── Einführung ─────────────
  const INTRO_KEY = 'stockroom.introSeen.v1';
  const SLIDES = [
    { word: 'Stockroom', p: 'Material, Mitarbeiter und Lager. Alles an einem Ort, für jede Ihrer Firmen.' },
    { n: '01', h: 'Material erfassen.', p: 'Erfassen Sie Ihre Sicherungsausrüstung: PSA, GSM-R, Signalhörner, Warnsysteme, Absperrungen, Signale. Aus dem Katalog oder als eigene Vorlage. Mit Mindestbestand warnt Stockroom rechtzeitig.' },
    { n: '02', h: 'Firmen, Team und Konten.', p: 'Jede Firma hat eigenes Material, eigene Mitarbeiter und einen eigenen Verlauf. Kollegen bekommen eigene Konten mit Rollen: Administrator, Disposition oder Nur lesen.' },
    { n: '03', h: 'Ausgeben und zurücknehmen.', p: 'Geben Sie Ausrüstung für den Einsatz an Sicherungsposten, Aufsichten oder BÜP aus. Der Bestand passt sich sofort an. Rückgaben gehen zurück ins Lager, Verlust und Verbrauch werden festgehalten.' },
    { n: '04', h: 'Alles im Blick.', p: 'Diagramme, Reichweite in Tagen, Fortschritt jeder Ausgabe und ein lückenloser Verlauf zeigen, wo Ihr Material ist und wann es knapp wird.' },
  ];
  const SLIDE_MS = 6500;
  function intro() {
    if ($('.intro')) return;
    // Sofort als gesehen speichern (Datenbank), damit das Intro nur EINMAL erscheint,
    // auch wenn das Fenster währenddessen geschlossen wird.
    api.call('set_setting', { key: 'introSeen', value: '1' }).catch(() => {});
    try { localStorage.setItem(INTRO_KEY, '1'); } catch (_) { /* gesperrt */ }
    const el = document.createElement('div');
    el.className = 'intro'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Einführung');
    el.innerHTML = `<div class="intro-top"><span class="kicker">Einführung</span><button class="intro-skip" id="inSkip">Überspringen ✕</button></div>
      <div class="intro-stage" id="inStage" aria-live="polite"></div>
      <div class="intro-bottom"><div class="intro-bars">${SLIDES.map(() => '<div class="intro-bar"><i></i></div>').join('')}</div>
        <span class="intro-time" id="inTime"></span>
        <button class="btn ghost" id="inPrev">Zurück</button><button class="btn" id="inNext">Weiter</button></div>`;
    document.body.appendChild(el);
    M.animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 500 });
    let idx = -1, t0 = 0, raf = 0, paused = false, pausedAt = 0;
    const bars = $$('.intro-bar i', el);
    const finish = async () => {
      cancelAnimationFrame(raf);
      try { localStorage.setItem(INTRO_KEY, '1'); } catch (_) { /* gesperrt */ }
      await M.animate(el, [{ opacity: 1 }, { opacity: 0, transform: 'scale(1.02)' }], { duration: 450, easing: M.IN });
      el.remove(); document.removeEventListener('keydown', onKey);
    };
    const show = async (i) => {
      if (i < 0) return;
      if (i >= SLIDES.length) return finish();
      const stage = $('#inStage', el);
      if (idx >= 0) await M.animate(stage, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-24px)' }], { duration: 260, easing: M.IN });
      idx = i; const s = SLIDES[i];
      stage.innerHTML = s.word
        ? `<div class="intro-word">${[...s.word].map((ch) => `<span>${esc(ch)}</span>`).join('')}</div><p class="intro-p">${esc(s.p)}</p>`
        : `<div class="intro-num">${s.n}</div><h2 class="intro-h">${esc(s.h)}</h2><p class="intro-p">${esc(s.p)}</p>`;
      stage.style.opacity = ''; M.animate(stage, [{ opacity: 1 }, { opacity: 1 }], { duration: 1 });
      $$('.intro-word span', stage).forEach((sp, k) => M.animate(sp, [{ transform: 'translateY(110%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 1000, delay: k * 55 }));
      [...stage.children].forEach((c, k) => { if (!c.classList.contains('intro-word')) M.animate(c, [{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'none' }], { duration: 900, delay: 120 + k * 110 }); });
      bars.forEach((b, k) => (b.style.transform = `scaleX(${k < i ? 1 : 0})`));
      $('#inNext', el).textContent = i === SLIDES.length - 1 ? 'Los geht’s' : 'Weiter';
      $('#inPrev', el).style.visibility = i === 0 ? 'hidden' : '';
      t0 = performance.now(); paused = false;
    };
    const tick = (now) => {
      if (idx >= 0 && !paused) {
        const p = Math.min(1, (now - t0) / SLIDE_MS);
        bars[idx].style.transform = `scaleX(${p})`;
        const left = Math.ceil((SLIDE_MS - (now - t0)) / 1000);
        const last = idx === SLIDES.length - 1;
        $('#inTime', el).textContent = last && p >= 1 ? `${idx + 1} / ${SLIDES.length}` : `${idx + 1} / ${SLIDES.length} · noch ${Math.max(0, left)} s`;
        // Auto-advance, but the last slide waits for "Los geht's".
        if (p >= 1 && !last) { show(idx + 1); }
      }
      raf = requestAnimationFrame(tick);
    };
    const onKey = (e) => { if (e.key === 'Escape') finish(); if (e.key === 'ArrowRight' || e.key === 'Enter') show(idx + 1); if (e.key === 'ArrowLeft') show(idx - 1); if (e.key === ' ') { e.preventDefault(); togglePause(); } };
    const togglePause = () => { if (paused) { t0 += performance.now() - pausedAt; paused = false; } else { paused = true; pausedAt = performance.now(); $('#inTime', el).textContent = 'pausiert'; } };
    document.addEventListener('keydown', onKey);
    $('#inSkip', el).onclick = finish;
    $('#inNext', el).onclick = () => show(idx + 1);
    $('#inPrev', el).onclick = () => show(idx - 1);
    $('#inStage', el).onclick = togglePause;
    show(0); raf = requestAnimationFrame(tick);
  }

  // ───────────── Konten: Einrichtung, Anmeldung, Benutzerverwaltung ─────────────
  const ROLE = {
    admin: { label: 'Administrator', desc: 'Alles, inklusive Benutzer und Firmen verwalten' },
    dispo: { label: 'Disposition', desc: 'Material, Mitarbeiter und Ausgaben bearbeiten' },
    viewer: { label: 'Mitarbeiter', desc: 'Sieht alles, Änderungen nur per Anfrage an die Administratoren' },
  };
  const isAdmin = () => !!state.user && state.user.role === 'admin';
  const canWrite = () => !!state.user && state.user.role !== 'viewer';

  function pwStrength(pw) {
    let s = 0;
    if (pw.length >= 8) s++;
    if (pw.length >= 12) s++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
    if (/\d/.test(pw)) s++;
    if (/[^A-Za-z0-9]/.test(pw)) s++;
    if (pw.length < 8) s = Math.min(s, 1);
    const i = Math.min(4, s);
    return { pct: (i / 4) * 100, label: ['zu kurz', 'schwach', 'okay', 'gut', 'stark'][i] };
  }
  function wireStrength(root, input, bar, label) {
    const upd = () => { const s = pwStrength(input.value); bar.style.width = `${input.value ? Math.max(6, s.pct) : 0}%`; label.textContent = input.value ? `Passwortstärke: ${s.label}` : 'Mindestens 8 Zeichen'; };
    input.addEventListener('input', upd); upd();
  }
  const pwField = (id, name, label, auto) => `<div class="field"><label for="${id}">${label}</label>
    <div class="pw-wrap"><input id="${id}" name="${name}" type="password" autocomplete="${auto}" required />
    <button type="button" class="icon-btn pw-eye" data-eye="${id}" title="Passwort anzeigen" aria-label="Passwort anzeigen">${icon('eye')}</button></div></div>`;
  const wireEyes = (root) => $$('[data-eye]', root).forEach((b) => (b.onclick = () => { const i = $(`#${b.dataset.eye}`, root); i.type = i.type === 'password' ? 'text' : 'password'; i.focus(); }));

  /** Vollbild-Anmeldung bzw. Ersteinrichtung. Löst mit dem angemeldeten Benutzer auf. */
  function authScreen(status, notice = '') {
    return new Promise((resolve) => {
      const setup = status.needsSetup;
      const el = document.createElement('div');
      el.className = 'auth';
      el.innerHTML = `
        <section class="auth-brand">
          <div class="brand"><img class="brand-logo" src="assets/logo-icon.png" alt="" aria-hidden="true" /><span class="wordmark">STOCKROOM</span></div>
          <div class="auth-hero"><h1 class="auth-title">${setup ? 'Willkommen.' : 'Willkommen<br>zurück.'}</h1>
            <p>${setup ? 'Richten Sie Stockroom in einer Minute ein: Firma anlegen, Administrator-Konto erstellen, loslegen.' : 'Material, Mitarbeiter und Ausgaben Ihrer Firmen. Melden Sie sich mit Ihrem Konto an.'}</p></div>
          <div class="kicker">Daten bleiben auf diesem PC · Passwörter nur als Argon2-Hash gespeichert</div>
        </section>
        <section class="auth-panel">
          <form class="auth-form" novalidate autocomplete="on">
            <div class="kicker">${setup ? 'Schritt 1 von 1 · Einrichtung' : 'Anmeldung'}</div>
            <h2>${setup ? 'Firma & Admin-Konto' : 'Anmelden'}</h2>
            ${notice ? `<div class="auth-note">${esc(notice)}</div>` : ''}
            <div class="form-error" role="alert"></div>
            ${setup ? `
              <div class="field"><label for="au-co">Firmenname${status.hasCompanies ? ' <span class="faint">(optional)</span>' : ''}</label>
                <input id="au-co" name="company" maxlength="60" placeholder="z. B. OneWay GbR" ${status.hasCompanies ? '' : 'required'} />
                ${status.hasCompanies ? `<span class="hint">Vorhanden: ${esc(status.companyNames.join(', '))}. Leer lassen oder eine weitere Firma anlegen.</span>` : ''}</div>
              <div class="field"><label for="au-dn">Ihr Name</label><input id="au-dn" name="displayName" maxlength="80" autocomplete="name" placeholder="Vor- und Nachname" required /></div>
              <div class="field"><label for="au-un">Benutzername</label><input id="au-un" name="username" maxlength="32" autocomplete="username" placeholder="z. B. y.bakan" required /></div>
              ${pwField('au-pw', 'password', 'Passwort', 'new-password')}
              <div class="meter" style="margin:-8px 0 6px"><i id="au-bar" style="width:0%;transition:width .5s var(--expo)"></i></div>
              <span class="hint" id="au-str" style="display:block;margin-bottom:14px">Mindestens 8 Zeichen</span>
              ${pwField('au-pw2', 'password2', 'Passwort wiederholen', 'new-password')}`
            : `
              <div class="field"><label for="au-un">Benutzername</label><input id="au-un" name="username" maxlength="32" autocomplete="username" required /></div>
              ${pwField('au-pw', 'password', 'Passwort', 'current-password')}`}
            <label class="check" style="margin:2px 0 12px"><input type="checkbox" name="remember" value="1" checked /> Angemeldet bleiben (beim nächsten Start ohne Passwort)</label>
            <button type="submit" class="btn primary auth-submit"><span>${setup ? 'Firma & Konto anlegen' : 'Anmelden'}</span>${icon('send', 'sm')}<i class="auth-load"></i></button>
            <div class="auth-alt">
              ${api.isRemote()
                ? `<span class="kicker">Verbunden mit ${esc(status.company || '')} · ${esc(status.host || '')}</span><button type="button" class="link" id="auAlt">Verbindung trennen</button>`
                : `<span></span><button type="button" class="link" id="auAlt">Einer Firma im Netzwerk beitreten</button>`}
            </div>
          </form>
        </section>`;
      document.body.appendChild(el);
      hydrateIcons(el); labelIconButtons(el); wireEyes(el);
      $('#auAlt', el).onclick = async () => {
        if (api.isRemote()) {
          await api.call('client_reset'); location.reload(); return;
        }
        await M.animate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 250, easing: M.IN });
        el.remove(); resolve({ action: 'join' });
      };
      M.animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 400 });
      M.animate($('.auth-title', el), [{ opacity: 0, transform: 'translateY(30px)' }, { opacity: 1, transform: 'none' }], { duration: 1000, delay: 100 });
      $$('.auth-form > *', el).forEach((c, i) => M.animate(c, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 700, delay: 150 + i * 50 }));
      if (setup) wireStrength(el, $('#au-pw', el), $('#au-bar', el), $('#au-str', el));
      const form = $('form', el), err = $('.form-error', el), btn = $('.auth-submit', el);
      setTimeout(() => { const f = $('input:not([type=hidden])', form); if (f) f.focus(); }, 300);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = Object.fromEntries(new FormData(form).entries());
        err.classList.remove('show');
        try {
          if (setup && d.password !== d.password2) throw 'Die beiden Passwörter stimmen nicht überein.';
          btn.disabled = true; btn.classList.add('loading');
          const user = setup
            ? await api.call('setup_admin', { company: d.company || null, displayName: d.displayName, username: d.username, password: d.password, remember: !!d.remember })
            : await api.call('login', { username: d.username, password: d.password, remember: !!d.remember });
          await M.animate(el, [{ opacity: 1 }, { opacity: 0, transform: 'scale(1.02)' }], { duration: 380, easing: M.IN });
          el.remove();
          resolve(user);
        } catch (e2) {
          btn.disabled = false; btn.classList.remove('loading');
          err.textContent = String(e2); err.classList.add('show');
          M.animate(form, [{ transform: 'translateX(-8px)' }, { transform: 'translateX(7px)' }, { transform: 'translateX(-4px)' }, { transform: 'none' }], { duration: 380 });
          if (!setup) { const p = $('#au-pw', el); p.value = ''; p.focus(); }
        }
      });
    });
  }

  function applyRole() {
    document.body.classList.toggle('not-admin', !isAdmin());
    document.body.classList.toggle('remote', api.isRemote());
  }

  /** Mitarbeiter-PC: mit Einladungscode einer Firma beitreten und auf Freigabe warten. */
  function joinScreen(pending = null) {
    return new Promise((resolve) => {
      const el = document.createElement('div');
      el.className = 'auth';
      el.innerHTML = `
        <section class="auth-brand">
          <div class="brand"><img class="brand-logo" src="assets/logo-icon.png" alt="" aria-hidden="true" /><span class="wordmark">STOCKROOM</span></div>
          <div class="auth-hero"><h1 class="auth-title">Beitreten.</h1>
            <p>Verbinden Sie diesen PC mit dem Admin-PC Ihrer Firma. Den Einladungscode findet ein Administrator unter „Benutzer → Netzwerk-Freigabe“.</p></div>
          <div class="kicker">Beide PCs müssen im selben Netzwerk sein</div>
        </section>
        <section class="auth-panel"><div class="auth-form" id="jnBox"></div></section>`;
      document.body.appendChild(el);
      M.animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 400 });
      const box = $('#jnBox', el);
      let poll = 0, tick = 0, creds = null;
      const stop = () => { clearInterval(poll); clearInterval(tick); };

      const showForm = () => {
        creds = null;
        box.innerHTML = `<form novalidate autocomplete="off">
          <div class="kicker">Firma beitreten</div><h2>Mit Einladungscode</h2>
          <div class="form-error" role="alert"></div>
          <div class="field"><label for="jn-code">Einladungscode</label><input id="jn-code" name="invite" required placeholder="K7Q2-M9XP" class="mono" autocapitalize="characters" spellcheck="false" />
            <span class="hint">8 Zeichen, die Ihr Administrator Ihnen gibt. Der Admin-PC wird im Netzwerk automatisch gefunden.</span></div>
          <div class="field"><label for="jn-dn">Ihr Name</label><input id="jn-dn" name="displayName" maxlength="80" required placeholder="Vor- und Nachname" /></div>
          <div class="field"><label for="jn-un">Benutzername</label><input id="jn-un" name="username" maxlength="32" required placeholder="z. B. a.kaya" /></div>
          ${pwField('jn-pw', 'password', 'Passwort', 'new-password')}
          ${pwField('jn-pw2', 'password2', 'Passwort wiederholen', 'new-password')}
          <label class="check" style="margin:2px 0 12px"><input type="checkbox" name="remember" value="1" checked /> Angemeldet bleiben (beim nächsten Start ohne Passwort)</label>
          <button type="submit" class="btn primary auth-submit"><span>Beitritt anfragen</span>${icon('send', 'sm')}<i class="auth-load"></i></button>
          <div class="auth-alt"><span></span><button type="button" class="link" id="jnBack">Zurück</button></div>
        </form>`;
        hydrateIcons(box); wireEyes(box); labelIconButtons(box);
        $$('form > *', box).forEach((c, i) => M.animate(c, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 600, delay: i * 40 }));
        $('#jnBack', box).onclick = () => location.reload();
        const form = $('form', box), err = $('.form-error', box), btn = $('.auth-submit', box);
        setTimeout(() => $('#jn-code', box).focus(), 200);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const d = Object.fromEntries(new FormData(form).entries());
          err.classList.remove('show');
          try {
            if (d.password !== d.password2) throw 'Die beiden Passwörter stimmen nicht überein.';
            btn.disabled = true; btn.classList.add('loading');
            $('span', btn).textContent = 'Admin-PC wird gesucht …';
            const cfg = await api.call('join_company', { invite: d.invite, displayName: d.displayName, username: d.username, password: d.password });
            creds = { username: cfg.username || d.username, password: d.password, remember: !!d.remember };
            showWaiting(cfg);
          } catch (e2) {
            btn.disabled = false; btn.classList.remove('loading'); $('span', btn).textContent = 'Beitritt anfragen';
            err.textContent = String(e2); err.classList.add('show');
            M.animate(form, [{ transform: 'translateX(-8px)' }, { transform: 'translateX(7px)' }, { transform: 'none' }], { duration: 320 });
          }
        });
      };

      const showWaiting = (cfg) => {
        const t0 = performance.now();
        box.innerHTML = `<div class="kicker">Anfrage gesendet</div><h2>Warten auf Freigabe</h2>
          <p class="muted" style="margin-bottom:18px">Ihre Beitrittsanfrage ist bei <b>${esc(cfg.company || 'der Firma')}</b> (${esc(cfg.host)}) angekommen. Ein Administrator muss sie unter „Anfragen“ annehmen.</p>
          <div class="meter thick wait-bar"><i></i></div>
          <div class="progress-meta"><span id="jnState">Prüfe alle 3 Sekunden …</span><span id="jnTime">0 s</span></div>
          <div class="auth-alt" style="margin-top:22px"><span class="kicker">Falsch?</span><button type="button" class="link" id="jnCancel">Anfrage zurückziehen</button></div>`;
        $('#jnCancel', box).onclick = async () => { creds = null; stop(); await api.call('client_reset'); location.reload(); };
        tick = setInterval(() => { const s = Math.floor((performance.now() - t0) / 1000); $('#jnTime', box).textContent = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; }, 500);
        let busy = false;
        const check = async () => {
          if (busy) return;
          busy = true;
          try {
            const st = await api.call('join_status');
            if (st === 'accepted' || st === 'remote') {
              stop();
              let user = null;
              if (creds) {
                $('#jnState', box).textContent = 'Freigegeben! Melde an …';
                const c = creds; creds = null;
                api.setRemote(true);
                try {
                  user = await api.call('login', { username: c.username, password: c.password, remember: c.remember });
                } catch (_) { /* Fallback auf normale Anmeldung */ }
              } else {
                $('#jnState', box).textContent = 'Freigegeben!';
                await new Promise((r) => setTimeout(r, 600));
              }
              const nextCfg = await api.call('client_config');
              await M.animate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: M.IN });
              el.remove(); resolve({ cfg: nextCfg, user });
              return;
            } else if (st === 'rejected' || st === 'unknown') {
              stop();
              creds = null;
              box.innerHTML = `<div class="kicker">Beitritt</div><h2>Abgelehnt</h2><p class="muted" style="margin-bottom:18px">Ein Administrator hat die Anfrage abgelehnt oder sie existiert nicht mehr.</p>
                <button type="button" class="btn primary auth-submit" id="jnAgain">Erneut versuchen</button>`;
              $('#jnAgain', box).onclick = async () => { await api.call('client_reset'); showForm(); };
              return;
            } else { $('#jnState', box).textContent = 'Noch nicht freigegeben · prüfe alle 3 Sekunden …'; }
          } catch (e) { $('#jnState', box).textContent = String(e).slice(0, 90); }
          busy = false;
        };
        poll = setInterval(check, 3000); check();
      };

      if (pending) showWaiting(pending); else showForm();
    });
  }

  // Anfragen-Zähler in der Seitenleiste
  let reqPoll = 0;
  async function updateReqBadge() {
    if (!state.user) return;
    try {
      const c = await api.call('request_counts');
      const n = c.changes + c.joins, b = $('#reqBadge');
      const was = b.textContent;
      b.hidden = n === 0; b.textContent = n;
      b.title = isAdmin() ? `${c.changes} Änderungs- und ${c.joins} Beitrittsanfragen offen` : `${c.changes} eigene Anfragen offen`;
      if (n && was !== String(n)) M.animate(b, [{ transform: 'scale(1.5)' }, { transform: 'none' }], { duration: 500 });
      if (state.view === 'requests' && was !== String(n) && was !== '') refresh();
    } catch (_) { /* nicht kritisch */ }
  }

  // ───────────── Anfragen-Seite ─────────────
  const REQ_STATUS = { pending: ['Offen', 'fill'], accepted: ['Angenommen', ''], rejected: ['Abgelehnt', 'line'], failed: ['Fehlgeschlagen', 'line'] };
  async function renderRequests(gate) {
    const admin = isAdmin() && !api.isRemote();
    const [reqs, joins] = await Promise.all([api.call('list_requests'), admin ? api.call('list_join_requests') : Promise.resolve([])]);
    if (!(await gate())) return false;
    const open = reqs.filter((r) => r.status === 'pending');
    const pendingJoins = joins.filter((j) => j.status === 'pending');
    setHeader(admin ? `${plural(open.length, 'offene Änderung', 'offene Änderungen')} · ${plural(pendingJoins.length, 'Beitritt', 'Beitritte')}` : `${plural(open.length, 'offene Anfrage', 'offene Anfragen')}`, '');
    const row = (r) => `<li class="req ${r.status}">
        <div class="av">${esc(initials(r.userName))}</div>
        <div class="grow"><div class="t" style="font-weight:650">${esc(r.summary)}</div>
          <div class="s">${admin ? `${esc(r.userName)} · ` : ''}${r.workspaceName ? `${esc(r.workspaceName)} · ` : ''}${ago(r.createdAt)}${r.decidedAt ? ` · entschieden ${ago(r.decidedAt)}${r.decidedBy ? ` von ${esc(r.decidedBy)}` : ''}` : ''}</div>
          ${r.reason ? `<div class="s req-reason">„${esc(r.reason)}“</div>` : ''}</div>
        <span class="badge ${REQ_STATUS[r.status] ? REQ_STATUS[r.status][1] : ''}">${REQ_STATUS[r.status] ? REQ_STATUS[r.status][0] : esc(r.status)}</span>
        ${admin && r.status === 'pending' ? `<div class="act-row">
          <button type="button" class="btn sm primary" data-req-ok="${r.id}">${icon('check', 'sm')}Annehmen</button>
          <button type="button" class="btn sm" data-req-no="${r.id}">${icon('x', 'sm')}Ablehnen</button></div>` : ''}
      </li>`;
    view.innerHTML = `
      ${admin ? `<div class="panel mb" data-reveal><div class="panel-head"><h3>Beitrittsanfragen</h3>${pendingJoins.length ? `<span class="badge fill">${pendingJoins.length}</span>` : ''}</div>
        <div class="panel-body">${pendingJoins.length ? `<ul class="list">${pendingJoins.map((j) => `<li>
          <div class="av">${esc(initials(j.displayName))}</div>
          <div class="grow"><div class="t" style="font-weight:650">${esc(j.displayName)} <span class="cat">@${esc(j.username)}</span></div><div class="s">möchte ${esc(j.workspaceName)} beitreten · ${ago(j.createdAt)}</div></div>
          <select class="select-sm" data-join-role="${j.id}" aria-label="Rolle für ${esc(j.displayName)}">${Object.entries(ROLE).map(([k, r]) => `<option value="${k}" ${k === 'viewer' ? 'selected' : ''}>${r.label}</option>`).join('')}</select>
          <div class="act-row"><button type="button" class="btn sm primary" data-join-ok="${j.id}">${icon('check', 'sm')}Annehmen</button>
          <button type="button" class="btn sm" data-join-no="${j.id}">${icon('x', 'sm')}Ablehnen</button></div></li>`).join('')}</ul>`
          : '<div class="empty-sm">Keine offenen Beitrittsanfragen. Einladungscodes finden Sie unter „Benutzer“.</div>'}</div></div>` : ''}
      <div class="panel" data-reveal><div class="panel-head"><h3>${admin ? 'Änderungsanfragen' : 'Meine Anfragen'}</h3></div>
        <div class="panel-body">${reqs.length ? `<ul class="list">${reqs.map(row).join('')}</ul>`
          : `<div class="empty-sm">${admin ? 'Noch keine Anfragen von Mitarbeitern.' : 'Noch keine Anfragen. Wenn Sie etwas ändern (z. B. Material ausgeben), wird daraus automatisch eine Anfrage an die Administratoren.'}</div>`}</div></div>`;
    view.onclick = async (e) => {
      const ok = e.target.closest('[data-req-ok]'), no = e.target.closest('[data-req-no]');
      const jok = e.target.closest('[data-join-ok]'), jno = e.target.closest('[data-join-no]');
      try {
        if (ok) { await call('decide_request', { id: Number(ok.dataset.reqOk), accept: true, reason: null }); toast('Angenommen und ausgeführt'); }
        else if (no) {
          const id = Number(no.dataset.reqNo);
          modal({ title: 'Anfrage ablehnen', direct: true, submit: 'Ablehnen', danger: true,
            body: '<div class="field"><label for="rq-r">Begründung <span class="faint">(optional)</span></label><input id="rq-r" name="reason" maxlength="200" placeholder="z. B. Material ist reserviert" /></div>',
            async onSubmit(d) { await call('decide_request', { id, accept: false, reason: d.reason }); toast('Anfrage abgelehnt'); refresh(); updateReqBadge(); } });
          return;
        }
        else if (jok) { const id = Number(jok.dataset.joinOk); await call('decide_join', { id, accept: true, role: $(`[data-join-role="${id}"]`).value }); toast('Beitritt angenommen. Die Person kann sich jetzt anmelden.'); }
        else if (jno) { await call('decide_join', { id: Number(jno.dataset.joinNo), accept: false, role: null }); toast('Beitritt abgelehnt'); }
        else return;
      } catch (err) { fail(err); }
      refresh(); updateReqBadge();
    };
  }

  // Netzwerk-Freigabe (auf der Benutzer-Seite, nur Admin-PC)
  async function networkPanel() {
    let ns; try { ns = await api.call('network_status'); } catch (_) { return ''; }
    const invites = ns.running ? await api.call('list_invites') : [];
    return `<div class="panel mb net" data-reveal>
      <div class="panel-head"><h3>Netzwerk-Freigabe</h3>
        <label class="switch"><input type="checkbox" id="netToggle" ${ns.enabled ? 'checked' : ''} /><span></span>${ns.running ? 'Aktiv' : 'Aus'}</label></div>
      <div class="panel-body">
        <p class="muted" style="margin-bottom:12px">${ns.running
          ? `Dieser PC stellt die Daten im lokalen Netzwerk bereit (<span class="mono">${esc(ns.ip)}:${ns.port}</span>). Mitarbeiter-PCs geben beim Beitreten nur den 8-stelligen Code ihrer Firma ein; jede Änderung von dort kommt als Anfrage zu Ihnen.`
          : 'Einschalten, damit andere PCs im selben Netzwerk beitreten können. Windows fragt beim ersten Mal, ob die App im Netzwerk erreichbar sein darf: „Private Netzwerke“ erlauben.'}</p>
        ${invites.length ? `<ul class="list">${invites.map((i) => `<li>
          <div class="ws-badge">${esc((i.workspaceName.trim()[0] || '?').toUpperCase())}</div>
          <div class="grow"><div class="t" style="font-weight:650">${esc(i.workspaceName)}</div><div class="code">${esc(i.code)}</div>
            <div class="mono invite faint" title="Nur nötig, wenn der Code allein nicht gefunden wird">Notfalls: ${esc(i.invite)}</div></div>
          <div class="act-row"><button type="button" class="btn sm" data-copy-inv="${esc(i.code)}">${icon('copy', 'sm')}Code kopieren</button>
          <button type="button" class="icon-btn bordered" data-new-inv="${i.workspaceId}" title="Neuen Code erzeugen (alter wird ungültig)">${icon('undo')}</button></div></li>`).join('')}</ul>` : ''}
      </div></div>`;
  }
  function wireNetworkPanel() {
    const t = $('#netToggle');
    if (!t) return;
    t.onchange = async () => {
      try { await call('network_set', { enabled: t.checked }); toast(t.checked ? 'Netzwerk-Freigabe aktiv' : 'Netzwerk-Freigabe aus'); } catch (e) { t.checked = !t.checked; fail(e); }
      refresh();
    };
    $$('[data-copy-inv]').forEach((b) => (b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copyInv); toast('Einladungscode kopiert'); } catch (_) { fail('Kopieren nicht möglich'); } }));
    $$('[data-new-inv]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog('Neuen Code erzeugen?', 'Der bisherige Code dieser Firma wird ungültig. Bereits verbundene PCs bleiben verbunden.', 'Neuer Code'))) return;
      try { await call('new_invite', { workspaceId: Number(b.dataset.newInv) }); toast('Neuer Einladungscode erzeugt'); refresh(); } catch (e) { fail(e); }
    }));
  }
  function paintMe() {
    const u = state.user; if (!u) return;
    $('#meBox').innerHTML = `<div class="av">${esc(initials(u.displayName))}</div>
      <div class="me-txt"><b>${esc(u.displayName)}</b><small>${esc(ROLE[u.role] ? ROLE[u.role].label : u.role)} · @${esc(u.username)}</small></div>
      <button type="button" class="icon-btn" id="mePw" title="Passwort ändern">${icon('key')}</button>
      <button type="button" class="icon-btn" id="meOut" title="Abmelden">${icon('logout')}</button>`;
    labelIconButtons($('#meBox'));
    $('#mePw').onclick = changePasswordForm;
    $('#meOut').onclick = logout;
  }

  async function enterApp(user) {
    state.user = user;
    applyRole(); paintMe();
    state.workspaceId = null; state.materials = []; state.workers = [];
    await loadWorkspaces();
    M.animate($('.sidebar'), [{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'none' }], { duration: 800 });
    $$('.nav-item', $('.sidebar')).forEach((n, i) => M.animate(n, [{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'none' }], { duration: 700, delay: 100 + i * 40 }));
    if (!state.workspaces.length) {
      setHeader('Kein Zugriff', '');
      $('#title').textContent = 'Keine Firma freigegeben';
      view.innerHTML = `<div class="panel empty"><div class="big">00</div><h3>Ihrem Konto ist noch keine Firma zugeordnet</h3><p>Bitten Sie einen Administrator, Ihnen unter „Benutzer“ eine Firma freizugeben.</p></div>`;
      return;
    }
    go('dashboard');
    let seen = false;
    if (api.isRemote()) { try { seen = localStorage.getItem(INTRO_KEY) === '1'; } catch (_) { seen = true; } }
    else { try { seen = (await api.call('get_setting', { key: 'introSeen' })) === '1'; } catch (_) { seen = true; } }
    if (!seen) { let old = false; try { old = localStorage.getItem(INTRO_KEY) === '1'; } catch (_) { /* gesperrt */ }
      if (old) { seen = true; api.call('set_setting', { key: 'introSeen', value: '1' }).catch(() => {}); } }
    if (!seen) setTimeout(intro, 500);
    clearInterval(reqPoll); updateReqBadge(); reqPoll = setInterval(updateReqBadge, 8000);
  }

  async function logout() {
    try { await api.call('logout'); } catch (_) { /* egal */ }
    state.user = null; state.workspaces = []; state.workspaceId = null;
    $('#modal-root').innerHTML = '';
    view.innerHTML = '';
    clearInterval(reqPoll);
    const user = await loginLoop({ needsSetup: false, company: state.remoteCfg && state.remoteCfg.company, host: state.remoteCfg && state.remoteCfg.host }, 'Sie wurden abgemeldet.');
    await enterApp(user);
  }

  function changePasswordForm() {
    modal({ title: 'Passwort ändern', direct: true, subtitle: esc(state.user.displayName), submit: 'Passwort speichern',
      body: `${pwField('cp-old', 'old', 'Aktuelles Passwort', 'current-password')}
        ${pwField('cp-new', 'nw', 'Neues Passwort', 'new-password')}
        <div class="meter" style="margin:-8px 0 6px"><i id="cp-bar" style="width:0%;transition:width .5s var(--expo)"></i></div>
        <span class="hint" id="cp-str" style="display:block;margin-bottom:14px">Mindestens 8 Zeichen</span>
        ${pwField('cp-new2', 'nw2', 'Neues Passwort wiederholen', 'new-password')}`,
      onOpen(form) { wireEyes(form); wireStrength(form, $('#cp-new', form), $('#cp-bar', form), $('#cp-str', form)); },
      async onSubmit(d) {
        if (d.nw !== d.nw2) throw 'Die neuen Passwörter stimmen nicht überein.';
        await api.call('change_password', { oldPassword: d.old, newPassword: d.nw });
        toast('Passwort geändert');
      } });
  }

  // Benutzer-Seite (nur Admin)
  let usersCache = [];
  async function renderUsers(gate) {
    if (!isAdmin()) { view.innerHTML = '<div class="panel empty"><h3>Nur für Administratoren</h3></div>'; return; }
    const [users, wss] = await Promise.all([api.call('list_users'), api.call('list_workspaces')]);
    if (!(await gate())) return false;
    usersCache = users;
    const net = api.isRemote() ? '' : await networkPanel();
    const wsName = (id) => (wss.find((w) => w.id === id) || {}).name || `#${id}`;
    setHeader(`${plural(users.length, 'Konto', 'Konten')} · ${users.filter((u) => u.active).length} aktiv`,
      `<button class="btn primary" id="newUser"><i data-icon="plus"></i>Benutzer anlegen</button>`);
    $('#newUser').onclick = () => userForm(null, wss);
    view.innerHTML = `
      ${net}
      <div class="role-cards" data-reveal>${Object.entries(ROLE).map(([k, r]) => `<div class="panel role-card"><div class="kicker">${users.filter((u) => u.role === k).length} ${users.filter((u) => u.role === k).length === 1 ? 'Konto' : 'Konten'}</div><h3>${r.label}</h3><p class="muted">${r.desc}</p></div>`).join('')}</div>
      <div class="panel table-wrap" data-reveal><table>
        <thead><tr><th>Name</th><th>Rolle</th><th>Firmen</th><th>Letzte Anmeldung</th><th>Status</th><th></th></tr></thead>
        <tbody>${users.map((u) => `<tr class="${u.active ? '' : 'closed'}">
          <td><div class="who"><div class="av">${esc(initials(u.displayName))}</div><div><div class="cell-t">${esc(u.displayName)}${u.id === state.user.id ? ' <span class="cat">(Sie)</span>' : ''}</div><div class="cat">@${esc(u.username)}</div></div></div></td>
          <td><span class="badge ${u.role === 'admin' ? 'fill' : u.role === 'dispo' ? 'line' : ''}">${ROLE[u.role] ? ROLE[u.role].label : esc(u.role)}</span></td>
          <td>${u.role === 'admin' ? '<span class="muted">Alle</span>' : u.workspaceIds.length ? esc(u.workspaceIds.map(wsName).join(', ')) : '<span class="faint">keine</span>'}</td>
          <td class="nw">${u.lastLogin ? `${ago(u.lastLogin)}<div class="cat">${dmy(parseDate(u.lastLogin))} ${clock(u.lastLogin)}</div>` : '<span class="faint">noch nie</span>'}</td>
          <td class="nw">${u.active ? '<span class="badge">Aktiv</span>' : '<span class="badge line">Deaktiviert</span>'}</td>
          <td class="actions"><div class="act-row">
            <button type="button" class="icon-btn bordered" data-user-edit="${u.id}" title="Bearbeiten">${icon('edit')}</button>
            ${u.id === state.user.id ? '' : `<button type="button" class="icon-btn bordered" data-user-del="${u.id}" title="Löschen">${icon('trash')}</button>`}</div></td></tr>`).join('')}</tbody></table></div>`;
    view.onclick = async (e) => {
      const ed = e.target.closest('[data-user-edit]'); if (ed) return userForm(usersCache.find((u) => u.id === Number(ed.dataset.userEdit)), wss);
      const del = e.target.closest('[data-user-del]');
      if (del) {
        const u = usersCache.find((x) => x.id === Number(del.dataset.userDel));
        if (!(await confirmDialog('Konto löschen?', `Das Konto <b>${esc(u.displayName)}</b> (@${esc(u.username)}) wird gelöscht. Die Person kann sich danach nicht mehr anmelden.`))) return;
        try { await api.call('delete_user', { id: u.id }); toast('Konto gelöscht'); refresh(); } catch (err) { fail(err); }
      }
    };
    wireNetworkPanel();
  }

  function userForm(u, wss) {
    const editing = !!u;
    modal({ title: editing ? 'Konto bearbeiten' : 'Benutzer anlegen', subtitle: editing ? `@${esc(u.username)}` : 'Ein eigenes Konto mit Rolle und freigegebenen Firmen.', submit: editing ? 'Speichern' : 'Konto anlegen',
      body: `
        <div class="row2">
          <div class="field"><label for="u-dn">Name</label><input id="u-dn" name="displayName" maxlength="80" required value="${esc(u ? u.displayName : '')}" /></div>
          <div class="field"><label for="u-un">Benutzername</label><input id="u-un" name="username" maxlength="32" required autocomplete="off" value="${esc(u ? u.username : '')}" placeholder="z. B. e.bakan" /></div>
        </div>
        <div class="field"><label>Rolle</label><div class="role-pick">${Object.entries(ROLE).map(([k, r]) => `<label class="role-opt"><input type="radio" name="role" value="${k}" ${(u ? u.role : 'dispo') === k ? 'checked' : ''} /><span><b>${r.label}</b><small>${r.desc}</small></span></label>`).join('')}</div></div>
        <div class="field" id="u-wsbox"><label>Freigegebene Firmen</label><div class="ws-checks">${wss.map((w) => `<label class="check"><input type="checkbox" name="ws" value="${w.id}" ${u && u.workspaceIds.includes(w.id) ? 'checked' : !u && wss.length === 1 ? 'checked' : ''} /> ${esc(w.name)}</label>`).join('')}</div></div>
        ${pwField('u-pw', 'password', editing ? 'Neues Passwort <span class="faint">(leer lassen = unverändert)</span>' : 'Passwort', 'new-password')}
        <div class="meter" style="margin:-8px 0 6px"><i id="u-bar" style="width:0%;transition:width .5s var(--expo)"></i></div>
        <span class="hint" id="u-str" style="display:block;margin-bottom:14px">Mindestens 8 Zeichen</span>
        <label class="check"><input type="checkbox" name="active" value="1" ${!u || u.active ? 'checked' : ''} /> Konto aktiv (darf sich anmelden)</label>`,
      onOpen(form) {
        wireEyes(form);
        const pw = $('#u-pw', form); if (editing) pw.removeAttribute('required');
        wireStrength(form, pw, $('#u-bar', form), $('#u-str', form));
        const box = $('#u-wsbox', form);
        const upd = () => { const admin = $('input[name=role]:checked', form).value === 'admin'; box.style.display = admin ? 'none' : ''; };
        form.addEventListener('change', upd); upd();
      },
      async onSubmit(d, form) {
        const role = d.role;
        const workspaceIds = $$('input[name=ws]:checked', form).map((c) => Number(c.value));
        await api.call('save_user', { input: { id: u ? u.id : null, displayName: d.displayName, username: d.username, role, password: d.password || null, workspaceIds, active: !!d.active } });
        toast(editing ? 'Konto gespeichert' : `Konto @${d.username.trim().toLowerCase()} angelegt`);
        if (u && u.id === state.user.id) { const st = await api.call('auth_status'); state.user = st.user; applyRole(); paintMe(); }
        refresh();
      } });
  }

  // Anmeldung; von dort kann ein Mitarbeiter-PC auch einer Firma im Netzwerk beitreten.
  async function loginLoop(status, notice = '') {
    for (;;) {
      const r = await authScreen(status, notice);
      if (r && r.action === 'join') {
        const joined = await joinScreen();
        state.remoteCfg = joined.cfg;
        api.setRemote(true);
        if (joined.user) return joined.user;
        status = { needsSetup: false, company: state.remoteCfg.company, host: state.remoteCfg.host };
        notice = 'Freigegeben! Bitte mit Ihrem neuen Konto anmelden.';
        continue;
      }
      return r;
    }
  }

  // ───────────── Start ─────────────
  async function boot() {
    hydrateIcons();
    $('#modeLabel').textContent = api.isPreview ? 'Vorschau · Demodaten' : 'v2.3.2 · Daten auf diesem PC';
    const bar = $('#splashBar'), step = $('#splashStep'), time = $('#splashTime');
    const t0 = performance.now();
    const iv = setInterval(() => (time.textContent = secs(performance.now() - t0)), 30);
    let shown = 0;
    const progress = (to, label) => { step.textContent = label; const from = shown; shown = to; M.tween({ from, to, duration: 380, update: (v) => (bar.style.transform = `scaleX(${v})`) }); };
    let status;
    try {
      progress(0.3, 'Datenbank wird geöffnet …');
      const cfg = await api.call('client_config');
      state.remoteCfg = cfg;
      if (cfg.mode === 'remote') { api.setRemote(true); progress(0.6, `Verbinde mit ${cfg.company || cfg.host} …`); status = { needsSetup: false, user: null, company: cfg.company, host: cfg.host }; }
      else if (cfg.mode === 'pending') { status = { pending: cfg }; }
      else status = await api.call('auth_status');
      progress(1, status.needsSetup ? 'Einrichtung' : 'Bereit');
      await new Promise((r) => setTimeout(r, Math.max(200, 600 - (performance.now() - t0))));
    } catch (err) { clearInterval(iv); step.textContent = `Fehler: ${err}`; return; }
    clearInterval(iv);
    const splash = $('#splash');
    await M.animate(splash, [{ opacity: 1 }, { opacity: 0 }], { duration: 400, easing: M.IN });
    splash.remove();
    let notice = '';
    if (status.pending) {
      const joined = await joinScreen(status.pending);
      state.remoteCfg = joined.cfg;
      api.setRemote(true);
      status = { needsSetup: false, user: joined.user || null, company: state.remoteCfg.company, host: state.remoteCfg.host };
      if (!status.user) notice = 'Freigegeben! Bitte einmal mit Ihrem neuen Konto anmelden.';
    }
    // Mitarbeiter-PC: gemerkte Anmeldung beim Admin-PC wiederherstellen
    if (api.isRemote() && !status.user) { try { const u = await api.call('remote_resume'); if (u) status.user = u; } catch (_) { /* dann normale Anmeldung */ } }
    const user = status.user || (await loginLoop(status, notice));
    await enterApp(user);
  }
  // Schnittstelle für Zusatz-Seiten (geraete.js: Geräte, Lager-Scan, Anforderungen)
  window.SR = { $, $$, esc, num, icon, modal, confirmDialog, call, toast, fail, state, setHeader, refresh, go, VIEWS,
    isAdmin, canWrite, asRequest, fullDate, ago, loadWorkers, loadMaterials, REQUEST_SENT, WS_CMDS, WRITE_CMDS };
  if (window.SR_EXT) window.SR_EXT(window.SR);
  boot();
})();

// F11: real fullscreen via async Rust command (see toggle_fullscreen in main.rs).
document.addEventListener('keydown', async (e) => {
  if (e.key !== 'F11') return;
  e.preventDefault();
  try {
    const core = window.__TAURI__ && window.__TAURI__.core;
    if (core) { await core.invoke('toggle_fullscreen'); return; }
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch (err) { console.warn('fullscreen failed', err); }
});
