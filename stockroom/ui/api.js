/*
 * Bridge to the Rust backend.
 * Inside the Tauri app every call goes to the Rust commands (SQLite).
 * Opened in a normal browser, a small in-memory mock is used instead so the
 * UI can be previewed and designed without compiling the app.
 */
(function () {
  const tauri = window.__TAURI__ && window.__TAURI__.core;

  // Mitarbeiter-PC im Netzwerk: alles außer der Verbindungsverwaltung geht an den Admin-PC.
  let remote = false;
  const LOCAL_ONLY = new Set(['client_config', 'join_company', 'join_status', 'client_reset', 'remote_resume', 'parse_import']);
  function call(cmd, args) {
    if (tauri) {
      if (remote && !LOCAL_ONLY.has(cmd)) return tauri.invoke('remote_call', { cmd, args: args || {} });
      return tauri.invoke(cmd, args || {});
    }
    return Mock.call(cmd, args || {});
  }

  // ───────────── Browser preview mock (mirrors src-tauri/src/commands.rs) ─────────────
  const Mock = (() => {
    const EPS = 1e-9;
    const KEY = 'stockroom-preview-db-v8';
    const pad = (n) => String(n).padStart(2, '0');
    const now = (offsetMin = 0) => {
      const d = new Date(Date.now() - offsetMin * 60000);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    };
    const fq = (v) => String(Math.round(v * 1000) / 1000);
    const fail = (msg) => { throw msg; };

    let db = load();

    function load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (raw) return JSON.parse(raw);
      } catch (_) { /* storage unavailable */ }
      return seed();
    }
    function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (_) { /* ignore */ } }

    function seed() {
      const d = { seq: 0, catalog: [{ id: 1, name: 'Einsatzfahrzeug-Tankkarte', unit: 'Stk', category: 'Fahrzeuge', minStock: 0 }], workspaces: [{ id: 1, name: 'OneWay' }, { id: 2, name: 'Gleising GmbH' }], materials: [], workers: [], assignments: [], movements: [] };
      d.seq = 10;
      const id = () => ++d.seq;
      const mats = [
        ['Warnweste orange, EN ISO 20471 Kl. 2', 'Stk', 42, 10, 'Schutzausrüstung (PSA)'], ['Druckluftkartusche für Signalhorn', 'Stk', 180, 40, 'Warn- & Signalmittel'], ['GSM-R-Handfunkgerät', 'Stk', 6, 8, 'Funk & Kommunikation'],
        ['Signalhorn (Mehrklang)', 'Stk', 3, 4, 'Warn- & Signalmittel'], ['Feste Absperrung, Geländerelement', 'Stk', 120, 20, 'Feste Absperrungen'], ['Lf 1 Langsamfahrscheibe', 'Stk', 0, 2, 'Signale'],
        ['Batterien AA', 'Packung', 60, 10, 'Verbrauchsmaterial'], ['Bahnerdungsgarnitur', 'Satz', 8, 2, 'Bahnerdung & Schaltung'],
      ];
      for (const [name, unit, q, min, category] of mats) d.materials.push({ id: id(), workspaceId: 1, name, unit, quantity: q, minStock: min, notes: '', category, createdAt: now(9000) });
      const ws = [['Mehmet Yıldız', 'Sicherungsaufsicht (SAKRA)', '+49 151 2345678'], ['Ali Kaya', 'Sicherungsposten (SIPO)', '+49 160 9876543'], ['Jonas Weber', 'Bahnübergangsposten (BÜP)', ''], ['Stefan Braun', 'Bahnerdungsberechtigter (BAE)', '+49 171 5550123']];
      for (const [name, role, phone] of ws) d.workers.push({ id: id(), workspaceId: 1, name, role, phone, email: name.split(' ')[0].toLowerCase().replace('ı','i') + '@beispiel.de', supervisorId: null, notes: '', createdAt: now(9000) });
      d.workers[1].supervisorId = d.workers[0].id; d.workers[2].supervisorId = d.workers[0].id; d.workers[3].email = ''; d.workers.forEach((w) => { w.status = 'available'; w.statusNote = ''; w.statusSince = null; }); d.workers[1].status = 'working'; d.workers[1].statusNote = 'Dortmund Hbf, Gleis 7'; d.workers[1].statusSince = now(180); d.workers[3].status = 'absent'; d.workers[3].statusNote = 'Urlaub';
      d.settings = {};
      const mv = (kind, m, w, q, ago, note = '') => d.movements.push({ id: 0, workspaceId: 1, kind, materialName: m.name, workerName: w ? w.name : null, quantity: q, unit: m.unit, note, at: now(ago) });
      const give = (mi, wi, q, ago, ret = 0, used = 0) => {
        const m = d.materials[mi], w = d.workers[wi];
        const closed = q - ret - used <= EPS;
        d.assignments.push({ id: id(), materialId: m.id, workerId: w.id, quantity: q, returned: ret, consumed: used, note: '', assignedAt: now(ago), closedAt: closed ? now(ago - 30) : null });
        mv('assign', m, w, q, ago);
        if (ret) mv('return', m, w, ret, ago - 20);
        if (used) mv('used', m, w, used, ago - 30);
      };
      mv('restock', d.materials[1], null, 1000, 3000, 'Delivery from supplier');
      for (let k = 0; k < 46; k++) { const mi = [0,1,2,3,4,6,7][k % 7], wi = k % 4, ago = Math.floor(((k * 997) % 43000) + 60); const m = d.materials[mi]; const q = Math.max(1, Math.round(m.quantity * 0.04)); give(mi, wi, q, ago, k % 3 === 0 ? q : 0, k % 3 === 1 ? q : 0); if (k % 6 === 0) mv('restock', m, null, q * 5, ago + 200, 'Lieferung Hersteller'); }
      give(1, 2, 400, 2900); give(0, 2, 8, 1500); give(2, 1, 60, 700, 15);
      give(4, 0, 6, 400); give(3, 1, 4, 240, 0, 4); give(6, 0, 40, 90);
      d.movements.sort((a, b) => a.at.localeCompare(b.at)).forEach((m, i) => (m.id = 1000 + i));
      d.seq = 2000;
      return d;
    }

    const wsp = (id) => db.workspaces.find((w) => w.id === id) || fail('That workspace no longer exists.');
    const mat = (id) => db.materials.find((m) => m.id === id) || fail('That material no longer exists.');
    const wrk = (id) => db.workers.find((w) => w.id === id) || fail('That worker no longer exists.');
    const outstanding = (a) => Math.max(0, a.quantity - a.returned - a.consumed);
    const outFor = (mid) => db.assignments.filter((a) => a.materialId === mid).reduce((s, a) => s + outstanding(a), 0);
    const DAY = 864e5;
    const atMs = (s) => new Date(s.replace(' ', 'T')).getTime();
    const dailyUse = (m) => {
      const from = Date.now() - 30 * DAY;
      const net = db.movements.filter((x) => x.workspaceId === m.workspaceId && x.materialName === m.name && atMs(x.at) >= from)
        .reduce((s, x) => s + (x.kind === 'assign' ? x.quantity : x.kind === 'return' ? -x.quantity : 0), 0);
      return Math.max(0, net / 30);
    };
    const withOut = (m) => ({ ...m, out: outFor(m.id), dailyUse: dailyUse(m) });
    const daySeries = (ws) => {
      const out = [];
      for (let i = 29; i >= 0; i--) {
        const d = new Date(Date.now() - i * DAY); const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        const mv = db.movements.filter((x) => x.workspaceId === ws && x.at.slice(0, 10) === key);
        out.push({ day: key, assign: mv.filter((x) => x.kind === 'assign').length, returned: mv.filter((x) => x.kind === 'return').length,
          used: mv.filter((x) => x.kind === 'used').length, restock: mv.filter((x) => x.kind === 'restock' || (x.kind === 'create' && x.quantity > 0)).length });
      }
      return out;
    };
    const log = (m, worker, kind, quantity, note) =>
      db.movements.push({ id: ++db.seq, workspaceId: m.workspaceId, kind, materialName: m.name, workerName: worker || null, quantity, unit: m.unit, note: (note || '').trim(), at: now() });
    const positive = (v, what) => { if (!(v > 0) || !isFinite(v)) fail(`${what} must be greater than zero.`); };
    const fullAssignment = (a) => {
      const m = mat(a.materialId), w = wrk(a.workerId);
      return { ...a, materialName: m.name, unit: m.unit, workerName: w.name, outstanding: outstanding(a) };
    };
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    const recent = (ws, n) => db.movements.filter((m) => m.workspaceId === ws).sort((a, b) => b.id - a.id).slice(0, n);
    const isLow = (m) => m.minStock > 0 && m.quantity <= m.minStock;
    const inWs = (ws) => (x) => x.workspaceId === ws;
    const wsName = (name, except) => {
      name = (name || '').trim();
      if (!name) fail('Please enter a workspace name.');
      if (db.workspaces.some((w) => w.name.toLowerCase() === name.toLowerCase() && w.id !== except)) fail(`A workspace called "${name}" already exists.`);
      return name;
    };

    let session = null;
    const pubUser = (u) => ({ id: u.id, username: u.username, displayName: u.displayName, role: u.role, active: u.active, workspaceIds: u.workspaceIds || [], lastLogin: u.lastLogin || null, createdAt: u.createdAt });
    const needAdmin = () => { if (!session || session.role !== 'admin') fail('Nur Administratoren dürfen das.'); };
    const handlers = {
      auth_status() {
        const users = db.users || [];
        let u = session ? users.find((x) => x.id === session.id) : null;
        if (!u && db.rememberUserId != null) {
          const rem = users.find((x) => x.id === db.rememberUserId && x.active);
          if (rem) { session = { id: rem.id, role: rem.role }; u = rem; }
          else db.rememberUserId = null;
        }
        return { needsSetup: !users.length, hasCompanies: db.workspaces.length > 0, companyNames: db.workspaces.map((w) => w.name), user: u ? pubUser(u) : null };
      },
      setup_admin({ company, displayName, username, password, remember }) {
        db.users = db.users || [];
        if (db.users.length) fail('Die Einrichtung wurde bereits abgeschlossen. Bitte anmelden.');
        if (!/^[a-z0-9._-]{3,32}$/i.test((username || '').trim())) fail('Benutzername: 3–32 Zeichen, nur Buchstaben, Zahlen, Punkt, Unter- oder Bindestrich.');
        if (!(displayName || '').trim()) fail('Bitte Ihren Namen eingeben.');
        if ((password || '').length < 8) fail('Das Passwort muss mindestens 8 Zeichen lang sein.');
        if (company && company.trim() && !db.workspaces.some((w) => w.name.toLowerCase() === company.trim().toLowerCase())) db.workspaces.push({ id: ++db.seq, name: company.trim() });
        const u = { id: ++db.seq, username: username.trim().toLowerCase(), displayName: displayName.trim(), role: 'admin', active: true, password, workspaceIds: [], lastLogin: now(), createdAt: now() };
        db.users.push(u); session = { id: u.id, role: 'admin' }; db.rememberUserId = (remember ?? true) ? u.id : null; return pubUser(u);
      },
      login({ username, password, remember }) {
        const u = (db.users || []).find((x) => x.username === (username || '').trim().toLowerCase());
        if (!u || u.password !== password) fail('Benutzername oder Passwort ist falsch.');
        if (!u.active) fail('Dieses Konto ist deaktiviert. Bitte an einen Administrator wenden.');
        u.lastLogin = now(); session = { id: u.id, role: u.role }; db.rememberUserId = remember === true ? u.id : null; return pubUser(u);
      },
      logout() { session = null; db.rememberUserId = null; },
      list_users() { needAdmin(); return db.users.map(pubUser); },
      save_user({ input }) {
        needAdmin();
        const username = (input.username || '').trim().toLowerCase();
        if (!/^[a-z0-9._-]{3,32}$/.test(username)) fail('Benutzername: 3–32 Zeichen, nur Buchstaben, Zahlen, Punkt, Unter- oder Bindestrich.');
        if (db.users.some((u) => u.username === username && u.id !== input.id)) fail(`Der Benutzername „${username}“ ist schon vergeben.`);
        if ((!input.id || input.password) && (input.password || '').length < 8) fail('Das Passwort muss mindestens 8 Zeichen lang sein.');
        const data = { username, displayName: input.displayName.trim(), role: input.role, active: input.active, workspaceIds: input.role === 'admin' ? [] : input.workspaceIds };
        if (input.id) { const u = db.users.find((x) => x.id === input.id); Object.assign(u, data); if (input.password) u.password = input.password; return u.id; }
        const u = { id: ++db.seq, ...data, password: input.password, createdAt: now() }; db.users.push(u); return u.id;
      },
      delete_user({ id }) { needAdmin(); if (id === session.id) fail('Sie können Ihr eigenes Konto nicht löschen.'); db.users = db.users.filter((u) => u.id !== id); },
      change_password({ oldPassword, newPassword }) {
        const u = db.users.find((x) => x.id === session.id);
        if (u.password !== oldPassword) fail('Das aktuelle Passwort ist falsch.');
        if ((newPassword || '').length < 8) fail('Das Passwort muss mindestens 8 Zeichen lang sein.');
        u.password = newPassword;
      },
      list_workspaces: () => db.workspaces.map((w) => ({
        ...w, materialCount: db.materials.filter(inWs(w.id)).length, workerCount: db.workers.filter(inWs(w.id)).length,
      })),
      create_workspace({ name }) { const w = { id: ++db.seq, name: wsName(name) }; db.workspaces.push(w); return w.id; },
      rename_workspace({ id, name }) { wsp(id).name = wsName(name, id); },
      delete_workspace({ id }) {
        if (db.workspaces.length <= 1) fail('You need at least one workspace.');
        if (db.materials.some(inWs(id)) || db.workers.some(inWs(id))) fail('Only empty workspaces can be deleted. Remove its materials and workers first.');
        db.workspaces = db.workspaces.filter((w) => w.id !== id);
        db.movements = db.movements.filter((m) => m.workspaceId !== id);
      },
      get_dashboard({ workspaceId: ws }) {
        const workers = db.workers.filter(inWs(ws));
        const open = db.assignments.filter((a) => !a.closedAt && workers.some((w) => w.id === a.workerId));
        const holders = workers
          .map((w) => ({ workerId: w.id, name: w.name, role: w.role, openCount: open.filter((a) => a.workerId === w.id).length }))
          .filter((h) => h.openCount > 0)
          .sort((a, b) => b.openCount - a.openCount || a.name.localeCompare(b.name))
          .slice(0, 6);
        const low = db.materials.filter(inWs(ws)).filter(isLow).map(withOut).sort((a, b) => a.quantity / a.minStock - b.quantity / b.minStock);
        return {
          materialCount: db.materials.filter(inWs(ws)).length, workerCount: workers.length, workingCount: workers.filter((w) => w.status === 'working').length, openAssignments: open.length,
          lowStockCount: low.length, lowStock: low.slice(0, 8), topHolders: holders, recent: recent(ws, 12), days: daySeries(ws),
        };
      },
      get_stats({ workspaceId: ws }) {
        const from30 = Date.now() - 30 * DAY, from90 = Date.now() - 90 * DAY;
        const mvs = db.movements.filter((x) => x.workspaceId === ws);
        const top = new Map();
        mvs.filter((x) => x.kind === 'assign' && atMs(x.at) >= from30).forEach((x) => {
          const k = x.materialName + '|' + x.unit; const t = top.get(k) || { name: x.materialName, unit: x.unit, count: 0, quantity: 0 };
          t.count++; t.quantity += x.quantity; top.set(k, t);
        });
        const mats = db.materials.filter(inWs(ws));
        const cats = new Map();
        mats.forEach((m) => { const k = m.category || 'Ohne Kategorie'; const c = cats.get(k) || { name: k, count: 0, low: 0 }; c.count++; if (isLow(m)) c.low++; cats.set(k, c); });
        const heat = new Map();
        mvs.filter((x) => atMs(x.at) >= from90).forEach((x) => { const d = new Date(atMs(x.at)); const k = `${d.getDay()}-${d.getHours()}`; heat.set(k, (heat.get(k) || 0) + 1); });
        const workers = db.workers.filter(inWs(ws)).map((w) => {
          const as = db.assignments.filter((a) => a.workerId === w.id);
          return { name: w.name, open: as.filter((a) => !a.closedAt).length, total: as.length };
        }).sort((a, b) => b.open - a.open || b.total - a.total).slice(0, 8);
        return {
          days: daySeries(ws),
          topMaterials: [...top.values()].sort((a, b) => b.count - a.count).slice(0, 8),
          workers,
          categories: [...cats.values()].sort((a, b) => b.count - a.count),
          heat: [...heat.entries()].map(([k, count]) => { const [weekday, hour] = k.split('-').map(Number); return { weekday, hour, count }; }),
          healthOk: mats.filter((m) => m.quantity > 0 && !isLow(m)).length,
          healthLow: mats.filter((m) => m.quantity > 0 && isLow(m)).length,
          healthOut: mats.filter((m) => m.quantity <= 0).length,
          materials: mats.map(withOut),
        };
      },
      list_materials: ({ workspaceId }) => db.materials.filter(inWs(workspaceId)).sort(byName).map(withOut),
      save_material({ input }) {
        const ws = input.workspaceId; wsp(ws);
        const name = (input.name || '').trim(), unit = (input.unit || '').trim(), minStock = input.minStock || 0;
        if (!name) fail('Please enter a material name.');
        if (!unit) fail('Please enter a unit (e.g. pcs, kg, m).');
        if (minStock < 0) fail("Low-stock alert can't be negative.");
        if (db.materials.some((m) => m.workspaceId === ws && m.name.toLowerCase() === name.toLowerCase() && m.id !== input.id)) fail(`A material called "${name}" already exists in this workspace.`);
        const category = (input.category || '').trim(), serial = (input.serial || '').trim();
        if (serial && db.materials.some((m) => m.workspaceId === ws && (m.serial || '').toLowerCase() === serial.toLowerCase() && m.id !== input.id)) fail(`Die Seriennummer „${serial}“ ist in dieser Firma schon vergeben.`);
        if (input.id) { Object.assign(mat(input.id), { name, unit, minStock, category, serial, notes: (input.notes || '').trim() }); return input.id; }
        const q = input.quantity || 0;
        if (q < 0) fail("Starting stock can't be negative.");
        const m = { id: ++db.seq, workspaceId: ws, name, unit, quantity: q, minStock, category, serial, notes: (input.notes || '').trim(), createdAt: now() };
        db.materials.push(m); log(m, null, 'create', q, 'Material added');
        return m.id;
      },
      delete_material({ id }) {
        const m = mat(id), out = outFor(id);
        if (out > EPS) fail(`${fq(out)} ${m.unit} of "${m.name}" is still with workers. Return it or mark it as used first.`);
        log(m, null, 'delete', 0, 'Material removed');
        db.materials = db.materials.filter((x) => x.id !== id);
        db.assignments = db.assignments.filter((a) => a.materialId !== id);
      },
      restock_material({ id, amount, note }) { positive(amount, 'Amount'); const m = mat(id); m.quantity += amount; log(m, null, 'restock', amount, note); },
      correct_stock({ id, quantity, note }) {
        if (!(quantity >= 0)) fail("Stock can't be negative.");
        const m = mat(id), delta = quantity - m.quantity;
        if (Math.abs(delta) < EPS) return;
        m.quantity = quantity; log(m, null, 'adjust', delta, note);
      },
      list_workers({ workspaceId }) {
        return db.workers.filter(inWs(workspaceId)).sort(byName).map((w) => {
          const map = new Map();
          for (const a of db.assignments.filter((a) => a.workerId === w.id && !a.closedAt)) {
            const m = mat(a.materialId);
            const h = map.get(m.id) || { materialId: m.id, materialName: m.name, unit: m.unit, outstanding: 0 };
            h.outstanding += outstanding(a); map.set(m.id, h);
          }
          return { ...w, holdings: [...map.values()].sort((a, b) => a.materialName.localeCompare(b.materialName)) };
        });
      },
      save_worker({ input }) {
        wsp(input.workspaceId);
        const name = (input.name || '').trim();
        if (!name) fail("Please enter the worker's name.");
        const email = (input.email || '').trim();
        if (email && !/^[^@\s]+@[^@\s]+$/.test(email)) fail('Bitte eine gültige E-Mail-Adresse eingeben (z. B. name@firma.de).');
        const data = { name, role: (input.role || '').trim(), phone: (input.phone || '').trim(), email, supervisorId: input.supervisorId || null, notes: (input.notes || '').trim() };
        if (input.id) { Object.assign(wrk(input.id), data); return input.id; }
        const w = { id: ++db.seq, workspaceId: input.workspaceId, ...data, createdAt: now() };
        db.workers.push(w); return w.id;
      },
      delete_worker({ id }) {
        if (db.assignments.some((a) => a.workerId === id && !a.closedAt)) fail('This worker still has material. Return it or mark it as used first.');
        db.workers = db.workers.filter((w) => w.id !== id);
        db.assignments = db.assignments.filter((a) => a.workerId !== id);
      },
      list_assignments({ workspaceId, workerId, openOnly }) {
        return db.assignments
          .filter((a) => mat(a.materialId).workspaceId === workspaceId)
          .filter((a) => (workerId == null || a.workerId === workerId) && (!openOnly || !a.closedAt))
          .sort((a, b) => (!!a.closedAt - !!b.closedAt) || b.id - a.id)
          .map(fullAssignment);
      },
      assign_material({ materialId, workerId, quantity, note }) {
        positive(quantity, 'Quantity');
        const m = db.materials.find((x) => x.id === materialId) || fail('Please choose a material.');
        const w = db.workers.find((x) => x.id === workerId) || fail('Please choose a worker.');
        if (m.workspaceId !== w.workspaceId) fail('This worker belongs to a different workspace.');
        if (quantity > m.quantity + EPS) fail(`Only ${fq(m.quantity)} ${m.unit} of "${m.name}" left in stock.`);
        m.quantity = Math.max(0, m.quantity - quantity);
        const a = { id: ++db.seq, materialId, workerId, quantity, returned: 0, consumed: 0, note: (note || '').trim(), assignedAt: now(), closedAt: null };
        db.assignments.push(a); log(m, w.name, 'assign', quantity, note);
        return a.id;
      },
      return_assignment({ id, amount, note }) {
        positive(amount, 'Amount');
        const a = db.assignments.find((x) => x.id === id) || fail('That assignment no longer exists.');
        const left = outstanding(a);
        if (a.closedAt || left <= EPS) fail('This assignment is already closed.');
        const m = mat(a.materialId), w = wrk(a.workerId);
        if (amount > left + EPS) fail(`${w.name} only has ${fq(left)} ${m.unit} of this assignment.`);
        amount = Math.min(amount, left);
        a.returned += amount; if (left - amount <= EPS) a.closedAt = now();
        m.quantity += amount; log(m, w.name, 'return', amount, note);
      },
      consume_assignment({ id, note }) {
        const a = db.assignments.find((x) => x.id === id) || fail('That assignment no longer exists.');
        const left = outstanding(a);
        if (a.closedAt || left <= EPS) fail('This assignment is already closed.');
        a.consumed += left; a.closedAt = now();
        log(mat(a.materialId), wrk(a.workerId).name, 'used', left, note);
      },
      confirm_received({ id }) {
        const a = db.assignments.find((x) => x.id === id) || fail('Diese Ausgabe gibt es nicht mehr.');
        if (a.closedAt) fail('Diese Ausgabe ist bereits abgeschlossen.');
        if (a.receivedAt) return;
        a.receivedAt = now(); log(mat(a.materialId), wrk(a.workerId).name, 'received', outstanding(a), '');
      },
      set_worker_status({ id, status, note }) { const w = wrk(id); w.status = status; w.statusNote = (note || '').trim(); w.statusSince = now(); },
      get_setting: ({ key }) => ((db.settings || {})[key] ?? null),
      set_setting({ key, value }) { db.settings = db.settings || {}; db.settings[key] = value; },
      dismiss_worker({ id, date, reason }) {
        if (db.assignments.some((a) => a.workerId === id && !a.closedAt)) fail('Noch offene Ausgaben bei diesem Mitarbeiter. Bitte zuerst zurücknehmen oder als verbraucht markieren.');
        const w = wrk(id); w.leftAt = date || now().slice(0, 10); w.leaveReason = (reason || '').trim(); w.status = 'available';
        db.workers.filter((x) => x.supervisorId === id).forEach((x) => (x.supervisorId = w.supervisorId || null));
      },
      rehire_worker({ id }) { const w = wrk(id); w.leftAt = null; w.leaveReason = ''; },
      client_config: () => ({ mode: 'local', host: '', company: '', username: '', requestId: 0 }),
      client_reset() {},
      submit_request({ command, payload }) {
        const u = db.users.find((x) => x.id === session.id);
        const summary = `${command} (Vorschau)`;
        (db.requests = db.requests || []).push({ id: ++db.seq, userId: u.id, userName: u.displayName, workspaceName: db.workspaces[0].name, command, payload, summary, status: 'pending', reason: '', createdAt: now(), decidedAt: null, decidedBy: null });
        return summary;
      },
      list_requests: () => (db.requests || []).filter((r) => session.role === 'admin' || r.userId === session.id).slice().reverse(),
      request_counts: () => ({ changes: (db.requests || []).filter((r) => r.status === 'pending' && (session.role === 'admin' || r.userId === session.id)).length, joins: (db.joins || []).filter((j) => j.status === 'pending').length }),
      decide_request({ id, accept, reason }) { const r = db.requests.find((x) => x.id === id); r.status = accept ? 'accepted' : 'rejected'; r.reason = reason || ''; r.decidedAt = now(); r.decidedBy = 'Admin'; },
      list_join_requests: () => db.joins || [],
      decide_join({ id, accept }) { const j = db.joins.find((x) => x.id === id); j.status = accept ? 'accepted' : 'rejected'; },
      network_status: () => ({ enabled: !!db.net, running: !!db.net, ip: '192.168.178.20', port: 47800 }),
      network_set({ enabled }) { db.net = enabled; if (enabled && !(db.joins || []).length) db.joins = [{ id: ++db.seq, displayName: 'Ali Kaya', username: 'a.kaya', workspaceName: db.workspaces[0].name, status: 'pending', createdAt: now() }]; },
      list_invites: () => db.workspaces.map((w) => ({ workspaceId: w.id, workspaceName: w.name, code: 'K7Q2-M9XP', invite: '192.168.178.20:47800/K7Q2-M9XP' })),
      new_invite() {},
      list_catalog: () => (db.catalog = db.catalog || []).slice().sort((x, y) => (x.category + x.name).localeCompare(y.category + y.name)),
      save_catalog_item({ input }) {
        db.catalog = db.catalog || [];
        const name = (input.name || '').trim(), unit = (input.unit || '').trim();
        if (!name) fail('Bitte einen Namen für die Vorlage eingeben.');
        if (!unit) fail('Bitte eine Einheit eingeben (z. B. Stk).');
        const ex = db.catalog.find((c) => c.name.toLowerCase() === name.toLowerCase());
        const data = { name, unit, category: (input.category || '').trim(), minStock: input.minStock || 0 };
        if (ex) { Object.assign(ex, data); return ex.id; }
        const it = { id: ++db.seq, ...data }; db.catalog.push(it); return it.id;
      },
      delete_catalog_item({ id }) { db.catalog = (db.catalog || []).filter((c) => c.id !== id); },
      list_movements: ({ workspaceId, limit }) => recent(workspaceId, limit || 300),
      parse_import({ name, data }) {
        if (!/\.(csv|txt)$/i.test(name)) fail('Vorschau: Excel-Dateien kann nur die App lesen. Hier bitte eine CSV-Datei nehmen.');
        const text = new TextDecoder().decode(new Uint8Array(data)).replace(/^﻿/, '');
        const first = text.split(/\r?\n/)[0], sep = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
        const rows = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, '').trim() || null));
        return [{ name: 'CSV', rows }];
      },
      import_materials({ workspaceId, rows, mode }) {
        const r = { created: 0, updated: 0, skipped: 0, errors: [] };
        for (const x of rows) {
          const ex = db.materials.find((m) => m.workspaceId === workspaceId && m.name.toLowerCase() === x.name.trim().toLowerCase());
          if (ex && mode !== 'add') { r.skipped++; continue; }
          if (ex) { ex.quantity += x.quantity || 0; if (x.quantity) log(ex, null, 'restock', x.quantity, 'Import'); r.updated++; continue; }
          const m = { id: ++db.seq, workspaceId, name: x.name.trim(), unit: x.unit || 'Stk', quantity: x.quantity || 0, minStock: x.minStock || 0, category: x.category || '', serial: x.serial || '', notes: x.notes || '', createdAt: now() };
          db.materials.push(m); log(m, null, 'create', m.quantity, 'Import'); r.created++;
        }
        return r;
      },
      backup_database: () => ({ path: 'Dokumente\\Stockroom Sicherungen\\stockroom-vorschau.db (Vorschau: nichts gespeichert)', bytes: 98304 }),
    };

    return {
      call(cmd, args) {
        return new Promise((resolve, reject) => {
          setTimeout(() => {
            try {
              const h = handlers[cmd] || fail(`Unknown command ${cmd}`);
              const res = h(JSON.parse(JSON.stringify(args)));
              save();
              resolve(res === undefined ? null : JSON.parse(JSON.stringify(res)));
            } catch (e) { reject(typeof e === 'string' ? e : String(e)); }
          }, 40);
        });
      },
    };
  })();

  window.api = { call, isPreview: !tauri, setRemote: (v) => (remote = !!v), isRemote: () => remote };
})();
