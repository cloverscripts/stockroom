/*
 * Monochrome charts (SVG / HTML, no libraries).
 * One series per chart, ink on paper; hover tooltips via [data-tip];
 * every chart offers a table view. Animations are applied by Motion.reveal.
 */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
  const num = (v) => nf.format(v);

  function niceMax(v) {
    // Always divisible by 4 so the five ticks are whole numbers (counts).
    for (const c of [4, 8, 12, 16, 20, 40, 60, 80, 100]) if (v <= c) return c;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [2, 4, 8, 10]) if (m * p >= v) return m * p;
    return 20 * p;
  }

  function tableView(head, rows, label = 'Als Tabelle anzeigen') {
    return `<details class="tbl-view"><summary>${label}</summary><table>
      <thead><tr>${head.map((h, i) => `<th${i ? ' class="r"' : ''}>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="r num"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></details>`;
  }

  /** Column chart. points: [{label, short, value, tip}] */
  function columns(points, { height = 240, unit = '' } = {}) {
    const W = 760, H = height, L = 34, R = 6, T = 22, B = 26;
    const pw = W - L - R, ph = H - T - B;
    const max = Math.max(0, ...points.map((p) => p.value));
    const top = niceMax(max);
    const band = pw / Math.max(points.length, 1);
    const bw = Math.min(16, band * 0.62);
    const y = (v) => T + ph - (v / top) * ph;
    const ticks = [0, top / 4, top / 2, (top * 3) / 4, top];
    const maxIdx = points.findIndex((p) => p.value === max && max > 0);

    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Säulendiagramm">`;
    for (const t of ticks) {
      s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/>`;
      s += `<text class="axis" x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${num(t)}</text>`;
    }
    points.forEach((p, i) => {
      const cx = L + band * i + band / 2;
      const x = cx - bw / 2;
      if (p.value > 0) {
        const yy = y(p.value), base = T + ph, h = base - yy, r = Math.min(4, h);
        s += `<path class="col grow-y" d="M${x},${base} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + bw - r} Q${x + bw},${yy} ${x + bw},${yy + r} V${base} Z"/>`;
      }
      if (i === maxIdx) s += `<text class="lbl" x="${cx}" y="${y(p.value) - 7}" text-anchor="middle">${num(p.value)}</text>`;
      if (p.short) s += `<text class="axis" x="${cx}" y="${H - 6}" text-anchor="middle">${esc(p.short)}</text>`;
      s += `<rect class="hit" x="${L + band * i}" y="${T}" width="${band}" height="${ph}" data-tip="${esc(p.tip)}"/>`;
    });
    s += `<line class="base" x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}"/>`;
    if (max === 0) s += `<text class="empty-lbl" x="${L + pw / 2}" y="${T + ph / 2}" text-anchor="middle">Noch keine Daten in diesem Zeitraum</text>`;
    return s + '</svg>';
  }

  /** Sparkline: values[] → tiny line with end dot. */
  function sparkline(values) {
    const W = 140, H = 36, P = 5;
    const max = Math.max(1, ...values);
    const step = (W - P * 2) / Math.max(values.length - 1, 1);
    const pts = values.map((v, i) => [P + i * step, H - P - (v / max) * (H - P * 2)]);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const end = pts[pts.length - 1] || [P, H - P];
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true">
      <path class="spark-line draw" pathLength="1" d="${d}"/>
      <circle class="spark-dot pop" cx="${end[0]}" cy="${end[1]}" r="4"/></svg>`;
  }

  /** Horizontal bars (HTML). items: [{label, value, valueLabel, tip, sub}] */
  function hbars(items, { empty = 'Noch keine Daten' } = {}) {
    if (!items.length) return `<div class="empty-sm">${esc(empty)}</div>`;
    const max = Math.max(1, ...items.map((i) => i.value));
    return `<div class="hb">${items.map((it) => `
      <div class="hb-row" data-tip="${esc(it.tip || '')}" tabindex="0">
        <span class="hb-label"><span class="hb-name">${esc(it.label)}</span>${it.sub ? `<span class="hb-sub">${esc(it.sub)}</span>` : ''}</span>
        <span class="hb-track"><span class="hb-fill grow-x ${it.cls || ''}" style="width:${Math.max(it.value > 0 ? 1.5 : 0, (it.value / max) * 100)}%"></span></span>
        <span class="hb-val num">${esc(it.valueLabel != null ? it.valueLabel : num(it.value))}</span>
      </div>`).join('')}</div>`;
  }

  /** Tall segmented bar (one whole, split into parts). parts: [{label, value, cls}] */
  function segmented(parts) {
    const total = parts.reduce((s, p) => s + p.value, 0);
    if (!total) return `<div class="empty-sm">Noch kein Material angelegt</div>`;
    return `<div class="seg-bar" role="img" aria-label="${esc(parts.map((p) => `${p.label}: ${p.value}`).join(', '))}">
      ${parts.filter((p) => p.value > 0).map((p) => {
        const pct = (p.value / total) * 100;
        return `<div class="seg-part grow-x ${p.cls}" style="flex:${p.value}" data-tip="${esc(`${p.label}: ${p.value} (${Math.round(pct)} %)`)}">
          ${pct >= 12 ? `<span>${Math.round(pct)} %</span>` : ''}</div>`;
      }).join('')}
    </div>
    <div class="legend">${parts.map((p) => `<span class="lg"><i class="sw ${p.cls}"></i>${esc(p.label)} <b class="num">${p.value}</b></span>`).join('')}</div>`;
  }

  /** Weekday × hour heatmap. cells: [{weekday (0=So), hour, count}] */
  function heatmap(cells) {
    const days = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
    const order = [1, 2, 3, 4, 5, 6, 0];
    const grid = new Map(cells.map((c) => [`${c.weekday}-${c.hour}`, c.count]));
    const max = Math.max(0, ...cells.map((c) => c.count));
    const level = (v) => (v <= 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
    let html = '<div class="heat" role="img" aria-label="Aktivität nach Wochentag und Uhrzeit">';
    html += '<span></span>' + Array.from({ length: 24 }, (_, h) => `<span class="heat-h">${h % 3 === 0 ? h : ''}</span>`).join('');
    order.forEach((wd, r) => {
      html += `<span class="heat-d">${days[r]}</span>`;
      for (let h = 0; h < 24; h++) {
        const v = grid.get(`${wd}-${h}`) || 0;
        html += `<span class="heat-c lv${level(v)} pop" data-i="${r * 24 + h}" data-tip="${days[r]}, ${h}–${h + 1} Uhr: ${v} ${v === 1 ? 'Vorgang' : 'Vorgänge'}"></span>`;
      }
    });
    html += '</div><div class="legend heat-legend">weniger <i class="heat-c lv0"></i><i class="heat-c lv1"></i><i class="heat-c lv2"></i><i class="heat-c lv3"></i><i class="heat-c lv4"></i> mehr</div>';
    if (!max) html += '<div class="empty-sm">Noch keine Vorgänge in den letzten 90 Tagen</div>';
    return html;
  }

  window.Charts = { columns, sparkline, hbars, segmented, heatmap, tableView, niceMax };
})();
