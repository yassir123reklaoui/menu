// Status: kitchen progress for a logged order — new, preparing, ready,
// served. Pure functions; the caller owns storage.
//
// The order record already has a `status` field, but that is the DELIVERY
// state ('sent' | 'queued': whether the WhatsApp message went out). Kitchen
// status is a different axis and must not clash with it, so it lives in
// `statusHistory`: [{ status, atMs }] in append order. An order with no
// (valid) history — every order logged before this module — is 'new'.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const STATUSES = Object.freeze(['new', 'preparing', 'ready', 'served']);
 const pad = (n) => String(n).padStart(2, '0');
 function isStatus(value) { return STATUSES.indexOf(value) !== -1; }
 // Only well-formed entries count; junk in a hand-edited log is ignored
 // rather than trusted or thrown over.
 function history(order) {
  const list = order && Array.isArray(order.statusHistory) ? order.statusHistory : [];
  return list.filter((e) => e && isStatus(e.status) && Number.isFinite(e.atMs))
   .map((e) => ({ ...e }));
 }
 function current(order) {
  const list = history(order);
  return list.length ? list[list.length - 1].status : 'new';
 }
 function next(order) {
  const i = STATUSES.indexOf(current(order));
  return i >= 0 && i < STATUSES.length - 1 ? STATUSES[i + 1] : null;
 }
 function undoTarget(order) {
  const i = STATUSES.indexOf(current(order));
  return i > 0 ? STATUSES[i - 1] : null;
 }
 // One step forward, or one step back only when the caller says so
 // explicitly ({ undo: true }) — a stray tap must not walk an order
 // backwards.
 //
 // Round 15 (owner): cooking and delivery are two different axes. Whether the
 // WhatsApp message went out says nothing about whether the food is ready, so
 // an unsent ("queued") order moves forward like any other. The board shows
 // that the message is still unsent as its own badge with its own Send action;
 // it no longer blocks Ready behind a control that looked enabled and did
 // nothing.
 function canMove(order, to, opts) {
  if (!order || typeof order !== 'object' || !isStatus(to)) return { ok: false, reason: 'unknown' };
  const from = STATUSES.indexOf(current(order)), target = STATUSES.indexOf(to);
  if (target === from) return { ok: false, reason: 'same' };
  if (target === from + 1) return { ok: true };
  if (target === from - 1) {
   return opts && opts.undo ? { ok: true } : { ok: false, reason: 'backwards' };
  }
  if (target > from) return { ok: false, reason: 'skip' };
  // More than one step back: without undo it is backwards, with undo it
  // still skips the step in between.
  return { ok: false, reason: opts && opts.undo ? 'skip' : 'backwards' };
 }
 // The order after the move, as a NEW object with the entry appended; the
 // input is never mutated. Returns null when canMove refuses — check
 // canMove first for the reason to show. A history-less order is seeded
 // with { status: 'new', atMs: order.atMs } so the timeline is complete.
 function move(order, to, opts) {
  const given = opts || {};
  if (!canMove(order, to, given).ok) return null;
  const atMs = Number.isFinite(given.atMs) ? given.atMs : Date.now();
  const list = history(order);
  if (!list.length) list.push({ status: 'new', atMs: Number.isFinite(order.atMs) ? order.atMs : atMs });
  list.push({ status: to, atMs });
  return { ...order, statusHistory: list };
 }
 function safeParts(tz, ms) {
  try { return hours.localParts(tz || 'UTC', ms); } catch (e) { return hours.localParts('UTC', ms); }
 }
 function dayKey(ms, tz) {
  const p = safeParts(tz, ms);
  return p.year + '-' + pad(p.month) + '-' + pad(p.day);
 }
 // Kitchen board: every order in its status column, oldest first (the one
 // waiting longest is the one to cook next). Age is elapsed minutes since
 // the order was placed, floored and never negative; tz is accepted and
 // validated for symmetry with the other selectors but cannot change an
 // elapsed time. Orders without a usable timestamp are left out.
 function board(orders, nowMs, tz) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  safeParts(tz, now); // validate the zone; age itself is elapsed time
  const columns = { new: [], preparing: [], ready: [], served: [] };
  const usable = (Array.isArray(orders) ? orders : [])
   .filter((o) => o && typeof o === 'object' && Number.isFinite(o.atMs))
   .sort((a, b) => a.atMs - b.atMs || (String(a.id || '') < String(b.id || '') ? -1 : 1));
  for (const order of usable) {
   const status = current(order);
   columns[status].push({
    order, status, ageMinutes: Math.max(0, Math.floor((now - order.atMs) / 60000)),
   });
  }
  return { columns };
 }
 // Mean minutes from placed to ready over the last 7 or 30 local days
 // (by the order's local day, like analytics). Orders that never reached
 // ready are ignored. Ready time is the LAST 'ready' entry: an order
 // undone back to preparing and readied again took until the second
 // ready, and one currently undone after a ready still counts that ready.
 function averageReadyMinutes(orders, opts) {
  const given = opts || {}, tz = given.tz || 'UTC', days = given.days === 30 ? 30 : 7;
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const today = safeParts(tz, nowMs), window = new Set();
  for (let i = days - 1; i >= 0; i -= 1) {
   const d = new Date(Date.UTC(today.year, today.month - 1, today.day - i));
   window.add(d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()));
  }
  let count = 0, totalMinutes = 0;
  for (const order of Array.isArray(orders) ? orders : []) {
   if (!order || !Number.isFinite(order.atMs) || !window.has(dayKey(order.atMs, tz))) continue;
   const ready = history(order).filter((e) => e.status === 'ready');
   if (!ready.length) continue;
   const minutes = (ready[ready.length - 1].atMs - order.atMs) / 60000;
   if (minutes < 0) continue;
   count += 1; totalMinutes += minutes;
  }
  return { count, averageMinutes: count ? Math.round((totalMinutes / count) * 10) / 10 : null };
 }
 // The kitchen status as a CSV cell value, for the order export.
 function csvStatus(order) { return current(order); }
 const api = {
  STATUSES, history, current, canMove, move, next, undoTarget, board, averageReadyMinutes, csvStatus,
 };
 if (isNode) module.exports = api; root.MenuStatus = api;
})(typeof window !== 'undefined' ? window : globalThis);
