// Close: the daily close — freezing one local day's orders into a record
// the owner can reconcile against the till. Pure aggregation in the
// restaurant timezone, integer minor units, plus storage helpers shaped
// like orders.js. Never throws: a corrupt/oversized saved list is
// discarded with a notice, the menu and the order log are unaffected.
//
// A close is a snapshot, not a lock: reopening marks the record
// (reopenedAtMs, reopenCount) and keeps it, and closing the day again
// appends a fresh record. History is kept, capped at the last CAP closes.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const store = isNode ? require('./store.js') : root.MenuStore;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const KEY = 'closes', MARKER = 'closesSeen';
 const CAP = 30, MAX_BYTES = 256 * 1024;
 const pad = (n) => String(n).padStart(2, '0');
 const intOr = (value, fallback) => (Number.isInteger(value) ? value : fallback);
 function safeParts(tz, ms) {
  try { return hours.localParts(tz || 'UTC', ms); } catch (e) { return hours.localParts('UTC', ms); }
 }
 function dayKey(ms, tz) {
  const p = safeParts(tz, ms);
  return p.year + '-' + pad(p.month) + '-' + pad(p.day);
 }
 function prune(closes) {
  return (Array.isArray(closes) ? closes : []).slice(-CAP);
 }
 function byQty(a, b) {
  return b.qty - a.qty || b.revenueMinor - a.revenueMinor ||
   (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
   (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
 }
 // Freeze the orders whose local day (restaurant tz) is `day`. Missing
 // money fields default to 0, subtotal falls back to the total (orders
 // logged before subtotals were recorded). taxMinor is summed as
 // recorded: when prices include tax it is already inside the subtotal,
 // so the frozen fields are a record, not an equation to re-add.
 function buildClose(orders, opts) {
  const given = opts || {}, tz = given.tz || 'UTC';
  const closedAtMs = Number.isFinite(given.closedAtMs) ? given.closedAtMs : Date.now();
  const day = hours.validDay(given.day) ? given.day : dayKey(closedAtMs, tz);
  const included = (Array.isArray(orders) ? orders : [])
   .filter((o) => o && typeof o === 'object' && Number.isFinite(o.atMs) && dayKey(o.atMs, tz) === day)
   .sort((a, b) => a.atMs - b.atMs || (String(a.id || '') < String(b.id || '') ? -1 : 1));
  const close = {
   id: typeof given.id === 'string' && given.id
    ? given.id
    : 'c' + closedAtMs.toString(36) + Math.random().toString(36).slice(2, 7),
   day, closedAtMs, reopenedAtMs: null, reopenCount: 0,
   orderIds: included.filter((o) => typeof o.id === 'string').map((o) => o.id),
   count: included.length,
   subtotalMinor: 0, discountMinor: 0, taxMinor: 0, serviceMinor: 0,
   deliveryMinor: 0, totalMinor: 0,
   topItems: [], perHour: new Array(24).fill(0),
   firstAtMs: included.length ? included[0].atMs : null,
   lastAtMs: included.length ? included[included.length - 1].atMs : null,
   currency: typeof given.currency === 'string' && given.currency ? given.currency
    : (included.find((o) => typeof o.currency === 'string' && o.currency) || {}).currency || 'MAD',
  };
  // The menu profile the day was closed for, so the console can show one
  // café's closes at a time; a record without one belongs to the first. Only
  // set when known, so a close record round-trips through storage unchanged.
  if (typeof given.profileId === 'string' && given.profileId) close.profileId = given.profileId;
  const items = new Map();
  for (const order of included) {
   const total = intOr(order.totalMinor, 0);
   close.subtotalMinor += intOr(order.subtotalMinor, total);
   close.discountMinor += intOr(order.discountMinor, 0);
   close.taxMinor += intOr(order.taxMinor, 0);
   close.serviceMinor += intOr(order.serviceMinor, 0);
   close.deliveryMinor += intOr(order.deliveryMinor, 0);
   close.totalMinor += total;
   close.perHour[Math.floor(safeParts(tz, order.atMs).minutes / 60) % 24] += 1;
   for (const line of Array.isArray(order.lines) ? order.lines : []) {
    const qty = Number.isInteger(line && line.qty) && line.qty > 0 ? line.qty : 0;
    if (!qty) continue;
    const money = Number.isInteger(line.lineMinor) ? line.lineMinor
     : (Number.isInteger(line.unitMinor) ? line.unitMinor * qty : 0);
    const id = line.itemId || line.name || '?';
    const entry = items.get(id) || { id, name: String(line.name || id), qty: 0, revenueMinor: 0 };
    entry.qty += qty; entry.revenueMinor += money;
    entry.name = String(line.name || entry.name); items.set(id, entry);
   }
  }
  close.topItems = [...items.values()].sort(byQty).slice(0, 3);
  return close;
 }
 function activeClose(closes, day) {
  const list = Array.isArray(closes) ? closes : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
   if (list[i] && list[i].day === day && !list[i].reopenedAtMs) return list[i];
  }
  return null;
 }
 // Close a day unless an active (not reopened) close already covers it.
 // Inputs are never mutated; the returned list is pruned to CAP.
 function closeDay(closes, orders, opts) {
  const given = opts || {}, tz = given.tz || 'UTC';
  const closedAtMs = Number.isFinite(given.closedAtMs) ? given.closedAtMs : Date.now();
  const day = hours.validDay(given.day) ? given.day : dayKey(closedAtMs, tz);
  const list = Array.isArray(closes) ? closes.slice() : [];
  if (activeClose(list, day)) return { ok: false, reason: 'already-closed', closes: list };
  const close = buildClose(orders, { ...given, day, tz, closedAtMs });
  return { ok: true, closes: prune(list.concat(close)), close };
 }
 // Reopen the active close for a day: the record stays, stamped and
 // counted, so the reopening itself is part of the history.
 function reopen(closes, day, atMs) {
  const list = Array.isArray(closes) ? closes.slice() : [];
  const active = activeClose(list, day);
  if (!active) return { ok: false, reason: 'not-closed', closes: list };
  const updated = {
   ...active,
   reopenedAtMs: Number.isFinite(atMs) ? atMs : Date.now(),
   reopenCount: intOr(active.reopenCount, 0) + 1,
  };
  list[list.indexOf(active)] = updated;
  return { ok: true, closes: list, close: updated };
 }
 // One row per local day in the last 7 or 30 days (oldest first, like
 // analytics): the frozen close if the day is actively closed, the live
 // log's current figures, and whether they still match — a mismatch
 // means orders were added, removed or pruned after the close.
 function compare(closes, orders, opts) {
  const given = opts || {}, tz = given.tz || 'UTC', days = given.days === 30 ? 30 : 7;
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const today = safeParts(tz, nowMs), rows = [], byDay = new Map();
  for (let i = days - 1; i >= 0; i -= 1) {
   const d = new Date(Date.UTC(today.year, today.month - 1, today.day - i));
   const day = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
   const row = { day, closed: activeClose(closes, day), liveCount: 0, liveTotalMinor: 0, matches: null };
   rows.push(row); byDay.set(day, row);
  }
  for (const order of Array.isArray(orders) ? orders : []) {
   if (!order || !Number.isFinite(order.atMs)) continue;
   const row = byDay.get(dayKey(order.atMs, tz));
   if (!row) continue;
   row.liveCount += 1; row.liveTotalMinor += intOr(order.totalMinor, 0);
  }
  for (const row of rows) {
   if (row.closed) {
    row.matches = row.closed.count === row.liveCount && row.closed.totalMinor === row.liveTotalMinor;
   }
  }
  return rows;
 }
 function validClose(c) {
  return !!c && typeof c === 'object' && typeof c.id === 'string' && hours.validDay(c.day) &&
   Number.isFinite(c.closedAtMs) &&
   (c.reopenedAtMs === null || Number.isFinite(c.reopenedAtMs)) &&
   Number.isInteger(c.reopenCount) && c.reopenCount >= 0 &&
   Array.isArray(c.orderIds) && c.orderIds.every((id) => typeof id === 'string') &&
   Number.isInteger(c.count) && c.count >= 0 &&
   ['subtotalMinor', 'discountMinor', 'taxMinor', 'serviceMinor', 'deliveryMinor', 'totalMinor']
    .every((k) => Number.isInteger(c[k])) &&
   Array.isArray(c.topItems) && c.topItems.every((t) => t && typeof t.id === 'string' &&
    typeof t.name === 'string' && Number.isInteger(t.qty) && Number.isInteger(t.revenueMinor)) &&
   Array.isArray(c.perHour) && c.perHour.length === 24 &&
   c.perHour.every((n) => Number.isInteger(n) && n >= 0) &&
   (c.firstAtMs === null || Number.isFinite(c.firstAtMs)) &&
   (c.lastAtMs === null || Number.isFinite(c.lastAtMs)) &&
   typeof c.currency === 'string';
 }
 function loadCloses() {
  try {
   const seen = store.load(MARKER, null); const raw = store.load(KEY, null);
   if (raw === null || raw === undefined) return { closes: [], notice: seen ? 'discarded' : null };
   const list = Array.isArray(raw) ? raw : raw.closes;
   if (!Array.isArray(list) || !list.every(validClose) || JSON.stringify(list).length > MAX_BYTES) {
    store.remove(KEY); return { closes: [], notice: 'discarded' };
   }
   return { closes: prune(list), notice: null };
  } catch (e) { return { closes: [], notice: 'discarded' }; }
 }
 function saveCloses(list) {
  try {
   store.save(MARKER, 1);
   return store.save(KEY, { closes: prune(list) });
  } catch (e) { return false; }
 }
 function ackNotice() {
  try { store.remove(MARKER); } catch (e) { /* never throws */ }
 }
 const api = {
  KEY, MARKER, CAP, MAX_BYTES, buildClose, closeDay, reopen, prune, compare,
  validClose, loadCloses, saveCloses, ackNotice,
 };
 if (isNode) module.exports = api; root.MenuClose = api;
})(typeof window !== 'undefined' ? window : globalThis);
