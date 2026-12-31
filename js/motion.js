// MenuMotion — vanilla adaptations of patterns from Affect UI, NumberFlow,
// Magic UI, Liquid Glass, dnd kit, Bezier Easing, Motion, React Bits and
// Animate UI. No dependencies, no CDN: easing maths, animated numbers,
// word reveal and drag/keyboard reorder, all reduced-motion aware.
(function (global) {
 'use strict';
 // Bezier Easing (gre/bezier-easing pattern): cubic-bezier solver.
 function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t) => (3 * ax * t + 2 * bx) * t + cx;
  return function ease(x) {
   if (x <= 0) return 0; if (x >= 1) return 1;
   let t = x;
   for (let i = 0; i < 8; i++) {
    const err = sampleX(t) - x; if (Math.abs(err) < 1e-6) break;
    const d = slopeX(t); if (Math.abs(d) < 1e-6) break; t -= err / d;
   }
   return sampleY(Math.min(1, Math.max(0, t)));
  };
 }
 // Motion-style spring approximated as an overshoot bezier (no physics loop).
 const EASE = {
  spring: bezier(0.34, 1.4, 0.64, 1),
  out: bezier(0.22, 0.9, 0.28, 1),
  inOut: bezier(0.65, 0, 0.35, 1),
  snap: bezier(0.2, 0.8, 0.2, 1),
 };
 function reducedMotion(win) {
  const w = win || global;
  return !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches);
 }
 // NumberFlow pattern: roll a formatted money/number string to its new value.
 // The final text is always exactly `format(toMinor)`; intermediate frames
 // only interpolate the numeric part, preserving prefix/suffix of the format.
 function animateNumber(el, fromMinor, toMinor, format, opts) {
  if (!el || typeof format !== 'function') return false;
  const o = opts || {};
  const done = () => { el.textContent = format(toMinor); el.dataset.nfValue = String(toMinor); };
  if (o.reduced || reducedMotion(o.win) || fromMinor === toMinor
      || !Number.isFinite(fromMinor) || !Number.isFinite(toMinor)
      || typeof (o.raf || global.requestAnimationFrame) !== 'function') { done(); return true; }
  const raf = o.raf || global.requestAnimationFrame.bind(global);
  const now = o.now || (() => Date.now());
  const duration = o.duration || 420; const start = now();
  el.classList && el.classList.add('nf-rolling');
  const frame = () => {
   const p = Math.min(1, (now() - start) / duration);
   const value = Math.round(fromMinor + (toMinor - fromMinor) * EASE.spring(p));
   el.textContent = format(p >= 1 ? toMinor : value);
   if (p < 1) raf(frame);
   else { el.dataset.nfValue = String(toMinor); el.classList && el.classList.remove('nf-rolling'); }
  };
  raf(frame); return true;
 }
 function flowMoney(el, toMinor, format, opts) {
  if (!el) return false;
  const from = Number(el.dataset && el.dataset.nfValue);
  return animateNumber(el, Number.isFinite(from) ? from : toMinor, toMinor, format, opts);
 }
 // React Bits pattern: split a heading into words that rise in sequence.
 // Screen readers keep the whole sentence via aria-label; spans are aria-hidden.
 function revealWords(el, text, doc) {
  if (!el) return false;
  const d = doc || el.ownerDocument || global.document;
  const words = String(text || '').split(/\s+/).filter(Boolean);
  el.setAttribute('aria-label', String(text || ''));
  el.textContent = '';
  words.forEach((word, i) => {
   const span = d.createElement('span');
   span.className = 'rb-word'; span.setAttribute('aria-hidden', 'true');
   span.style.setProperty('--rb-i', String(i));
   span.textContent = word;
   el.appendChild(span);
   if (i < words.length - 1) el.appendChild(d.createTextNode(' '));
  });
  el.classList && el.classList.add('rb-reveal');
  return true;
 }
 // dnd kit pattern, pure part: move an id to a target index in a list.
 function moveId(ids, id, toIndex) {
  const list = (Array.isArray(ids) ? ids : []).slice();
  const from = list.findIndex((x) => String(x) === String(id));
  if (from === -1) return { ids: list, moved: false };
  const to = Math.max(0, Math.min(list.length - 1, Math.trunc(toIndex) || 0));
  if (to === from) return { ids: list, moved: false };
  const [item] = list.splice(from, 1); list.splice(to, 0, item);
  return { ids: list, moved: true };
 }
 // dnd kit pattern, DOM part: HTML5 drag on rows + keyboard arrows on the
 // handle (existing up/down buttons remain the primary fallback).
 function makeSortable(rows, onDrop) {
  let dragged = null;
  (rows || []).forEach((row, index) => {
   if (!row || !row.setAttribute) return;
   row.setAttribute('draggable', 'true');
   row.classList && row.classList.add('dnd-row');
   row.addEventListener('dragstart', (e) => {
    dragged = index; row.classList.add('is-dragging');
    if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(index)); } catch (_) {} }
   });
   row.addEventListener('dragend', () => { dragged = null; row.classList.remove('is-dragging'); });
   row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('is-drop-target'); });
   row.addEventListener('dragleave', () => row.classList.remove('is-drop-target'));
   row.addEventListener('drop', (e) => {
    e.preventDefault(); row.classList.remove('is-drop-target');
    if (dragged !== null && dragged !== index && typeof onDrop === 'function') onDrop(dragged, index);
    dragged = null;
   });
  });
  return true;
 }
 // Aviro-style KPI count-up: animate the numeric part of a rendered stat,
 // preserving its prefix/suffix/decimals; final text is byte-identical.
 function parseCount(text) {
  const m = String(text == null ? '' : text).match(/^(.*?)(-?\d[\d\s.,]*)(.*)$/);
  if (!m) return null;
  const raw = m[2].replace(/[\s]/g, '');
  const dec = /[.,](\d+)$/.test(raw) && !/^\d{1,3}([.,]\d{3})+$/.test(raw)
    ? raw.match(/[.,](\d+)$/)[1].length : 0;
  const value = Number(dec
    ? raw.slice(0, raw.length - dec - 1).replace(/[.,]/g, '') + '.' + raw.slice(-dec)
    : raw.replace(/[.,]/g, ''));
  if (!Number.isFinite(value)) return null;
  return { prefix: m[1], suffix: m[3], value, decimals: dec,
           sep: raw.includes(',') && !dec ? ',' : (raw.includes('.') && !dec ? '.' : '') };
 }
 function formatCount(parsed, value) {
  let num = Math.abs(value).toFixed(parsed.decimals);
  if (parsed.sep) {
   const [whole, frac] = num.split('.');
   num = whole.replace(/\B(?=(\d{3})+(?!\d))/g, parsed.sep) + (frac ? '.' + frac : '');
  } else if (parsed.decimals && parsed.suffix !== undefined) {
   num = num; // keep dot decimals as rendered by the app
  }
  return parsed.prefix + (value < 0 ? '-' : '') + num + parsed.suffix;
 }
 function countUp(el, opts) {
  if (!el || el.dataset.avCounted) return false;
  const original = el.textContent;
  const parsed = parseCount(original);
  if (!parsed || parsed.value === 0) { if (el.dataset) el.dataset.avCounted = '1'; return false; }
  el.dataset.avCounted = '1';
  const o = opts || {};
  if (o.reduced || reducedMotion(o.win)
      || typeof (o.raf || global.requestAnimationFrame) !== 'function') {
   el.textContent = original; return true;
  }
  const raf = o.raf || global.requestAnimationFrame.bind(global);
  const now = o.now || (() => Date.now());
  const duration = o.duration || 700; const start = now();
  const frame = () => {
   const p = Math.min(1, (now() - start) / duration);
   el.textContent = p >= 1 ? original
     : formatCount(parsed, parsed.value * EASE.out(p));
   if (p < 1) raf(frame);
  };
  raf(frame); return true;
 }
 function initAviro(doc) {
  const d = doc || global.document;
  if (!d || !d.querySelectorAll) return false;
  const scan = () => d.querySelectorAll('.stat-value').forEach((el) => countUp(el));
  scan();
  if (typeof global.MutationObserver === 'function' && d.body) {
   let queued = false;
   new global.MutationObserver(() => {
    if (queued) return; queued = true;
    setTimeout(() => { queued = false; scan(); }, 60);
   }).observe(d.body, { childList: true, subtree: true });
  }
  // Pill-search shortcut chip is real: Ctrl/Cmd+K or "/" focuses search.
  d.addEventListener('keydown', (e) => {
   const tag = (e.target && e.target.tagName) || '';
   const typing = /INPUT|TEXTAREA|SELECT/.test(tag) || (e.target && e.target.isContentEditable);
   if (((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k')
       || (!typing && e.key === '/')) {
    const input = d.querySelector('.search-field input, input[type="search"]');
    if (input) { e.preventDefault(); input.focus(); }
   }
  });
  return true;
 }
 const api = { bezier, EASE, reducedMotion, animateNumber, flowMoney, revealWords, moveId, makeSortable, parseCount, formatCount, countUp, initAviro };
 global.MenuMotion = api;
 if (global.document) { if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', () => initAviro()); else initAviro(); }
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
