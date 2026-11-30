/*
 * Motion: a tiny tween engine on top of requestAnimationFrame and the Web
 * Animations API. Everything honours "reduce motion" in Windows settings.
 */
(function () {
  'use strict';
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => mq.matches;

  const ease = {
    outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
    inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  };
  // CSS equivalents
  const EXPO = 'cubic-bezier(.16, 1, .3, 1)';
  const IN = 'cubic-bezier(.4, 0, 1, 1)';

  /** Numeric tween. Returns a cancel function. */
  function tween({ from = 0, to = 1, duration = 700, easing = ease.outExpo, update, done }) {
    if (reduced() || duration <= 0) { update(to); if (done) done(); return () => {}; }
    let raf = 0, start = 0;
    const step = (ts) => {
      if (!start) start = ts;
      const p = Math.min(1, (ts - start) / duration);
      update(from + (to - from) * easing(p));
      if (p < 1) raf = requestAnimationFrame(step); else if (done) done();
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }

  /** Web Animations wrapper; returns a promise that resolves when finished. */
  function animate(el, keyframes, { duration = 600, delay = 0, easing = EXPO, fill = 'both' } = {}) {
    if (!el || !el.animate) return Promise.resolve();
    const d = reduced() ? 0 : duration, dl = reduced() ? 0 : delay;
    const a = el.animate(keyframes, { duration: d, delay: dl, easing, fill });
    // Safety net: never wait longer than the animation should take (throttled/hidden windows).
    const timeout = new Promise((r) => setTimeout(() => { try { a.finish(); } catch (_) { /* detached */ } r(); }, d + dl + 120));
    return Promise.race([a.finished.catch(() => {}), timeout]);
  }

  // Remembers the last value shown for a key so numbers tween from old to new.
  const last = new Map();
  const nf = (dec) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  function countUp(el) {
    const to = parseFloat(el.dataset.count);
    if (!isFinite(to)) return;
    const dec = Number(el.dataset.dec || 0);
    const key = el.dataset.key;
    const from = key && last.has(key) ? last.get(key) : 0;
    if (key) last.set(key, to);
    const fmt = nf(dec);
    el.textContent = fmt.format(from);
    tween({ from, to, duration: from === to ? 0 : 1200, update: (v) => (el.textContent = fmt.format(v)) });
  }

  /**
   * Bring a freshly rendered subtree to life:
   *  [data-reveal]  fade + rise, staggered
   *  [data-count]   number count-up
   *  .grow-x        horizontal bars scale in from the left
   *  .grow-y        SVG columns grow from the baseline
   *  .draw          SVG lines draw themselves
   *  .pop           heatmap cells / dots fade-scale in
   */
  function reveal(root, { soft = false } = {}) {
    if (!root) return;
    if (!soft) {
      [...root.querySelectorAll('[data-reveal]')].forEach((el, i) =>
        animate(el, [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }],
          { duration: 800, delay: 60 + Math.min(i, 16) * 55 }));
    }
    root.querySelectorAll('[data-count]').forEach(countUp);
    [...root.querySelectorAll('.grow-x')].forEach((el, i) =>
      animate(el, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
        { duration: 1100, delay: (soft ? 0 : 180) + Math.min(i, 24) * 35 }));
    const cols = [...root.querySelectorAll('.grow-y')];
    cols.forEach((el, i) =>
      animate(el, [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }],
        { duration: 900, delay: (soft ? 0 : 200) + i * (cols.length > 20 ? 14 : 40) }));
    root.querySelectorAll('.draw').forEach((el) =>
      animate(el, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 1600, delay: soft ? 0 : 250, easing: 'cubic-bezier(.65,0,.35,1)' }));
    [...root.querySelectorAll('.pop')].forEach((el, i) =>
      animate(el, [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'none' }],
        { duration: 600, delay: (soft ? 0 : 250) + (Number(el.dataset.i) || i) * 6 }));
  }

  /** Fade-out the current content before a page swap. */
  function leave(el) {
    if (!el || !el.firstElementChild) return Promise.resolve();
    return animate(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-10px)' }],
      { duration: 200, easing: IN });
  }
  function enter(el) {
    return animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 10 });
  }

  window.Motion = { tween, animate, countUp, reveal, leave, enter, ease, EXPO, IN, reduced };
})();
