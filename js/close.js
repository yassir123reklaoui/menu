// Close: the daily close — freezing one local day's orders into a record
// the owner can reconcile against the till. Pure aggregation in the
// restaurant timezone, integer minor units, plus storage helpers shaped
// like orders.js. Never throws: a corrupt/oversized saved list is
// discarded with a notice, the menu and the order log are unaffected.
//
// A close is a snapshot, not a lock: reopening marks the record
// (reopenedAtMs, reopenCount) and keeps it, and closing the day again
// appends a fresh record. History is kept, capped at the last CAP closes.
//
// Dayparts (round 10): pass opts.dayparts and the frozen record gains a
// byDaypart split — each order attributed whole to the window active at
// its timestamp, money fields and top items (with per-price rows at the
// price actually paid) split the same way, summing back to the close.
// With no dayparts the record is exactly the pre-round-10 record.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const store = isNode ? require('./store.js') : root.MenuStore;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const daypartsModule = isNode ? require('./dayparts.js') : root.MenuDayparts;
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
 const VOID = ['cancelled', 'canceled', 'void', 'refunded'];
 // A cancelled/void/refunded order is not revenue (bug 4): wherever the
 // void was recorded — flag, kitchen/platform status, a void `status`, or
 // the last status-history entry — it stays out of the frozen close and
 // out of the live figures compared against it. Same rule as analytics.
 function isVoid(o) {
  if (!o || typeof o !== 'object') return true;
  if (o.cancelled === true) return true;
  const word = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
  if (VOID.indexOf(word(o.kitchenStatus)) !== -1) return true;
  if (VOID.indexOf(word(o.platformStatus)) !== -1) return true;
  if (VOID.indexOf(word(o.status)) !== -1) return true;
  const hist = Array.isArray(o.statusHistory) ? o.statusHistory : [];
  for (let i = hist.length - 1; i >= 0; i -= 1) {
   const w = word(hist[i] && hist[i].status);
   if (w) return VOID.indexOf(w) !== -1;
  }
  return false;
 }
 function byQty(a, b) {
  return b.qty - a.qty || b.revenueMinor - a.revenueMinor ||
   (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
   (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
 }
 // Same reporting rule as analytics.effectiveDayparts: only windows with a
 // usable id and a real span attribute orders, first definition winning a
 // duplicate id; anything else reports as no dayparts at all.
 function effectiveDayparts(dayparts) {
  if (!daypartsModule || !Array.isArray(dayparts)) return [];
  const seen = new Set(), out = [];
  for (const daypart of dayparts) {
   if (!daypart || typeof daypart !== 'object' || Array.isArray(daypart)) continue;
   if (typeof daypart.id !== 'string' || !daypart.id.trim() || seen.has(daypart.id)) continue;
   const from = daypartsModule.minutesOf(daypart.from), to = daypartsModule.minutesOf(daypart.to);
   if (from === null || to === null || from === to) continue;
   seen.add(daypart.id); out.push(daypart);
  }
  return out;
 }
 // daypartAt(dayparts, atMs, tz) -> the window active at that instant in
 // the restaurant timezone, or null. Boundary and past-midnight rules are
 // dayparts.activeAt's, reused.
 function daypartAt(dayparts, atMs, tz) {
  if (!Number.isFinite(atMs)) return null;
  const parts = effectiveDayparts(dayparts);
  if (!parts.length) return null;
  return daypartsModule.activeAt(parts, { nowMs: atMs, tz: tz || 'UTC' });
 }
 // Top-item aggregation with per-price rows beside the combined quantity,
 // attached only when dayparts are in play (see analytics.addLine).
 function addLine(items, line) {
  const qty = Number.isInteger(line && line.qty) && line.qty > 0 ? line.qty : 0;
  if (!qty) return;
  const money = Number.isInteger(line.lineMinor) ? line.lineMinor
   : (Number.isInteger(line.unitMinor) ? line.unitMinor * qty : 0);
  const id = line.itemId || line.name || '?';
  const slot = items.get(id) || {
   entry: { id, name: String(line.name || id), qty: 0, revenueMinor: 0 }, prices: new Map(),
  };
  slot.entry.qty += qty; slot.entry.revenueMinor += money;
  slot.entry.name = String(line.name || slot.entry.name); items.set(id, slot);
  const unitMinor = Number.isInteger(line.unitMinor) ? line.unitMinor
   : (money % qty === 0 ? money / qty : null);
  const priceKey = unitMinor === null ? 'unknown' : String(unitMinor);
  const price = slot.prices.get(priceKey) || { unitMinor, qty: 0, revenueMinor: 0 };
  price.qty += qty; price.revenueMinor += money; slot.prices.set(priceKey, price);
 }
 function finalizeItems(items, withPrices) {
  const entries = [...items.values()].map((slot) => {
   if (!withPrices) return slot.entry;
   const prices = [...slot.prices.values()].sort((a, b) =>
    (a.unitMinor === null ? 1 : 0) - (b.unitMinor === null ? 1 : 0) ||
    (a.unitMinor || 0) - (b.unitMinor || 0) || b.qty - a.qty);
   return { ...slot.entry, prices };
  });
  return entries.sort(byQty).slice(0, 3);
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
   .filter((o) => o && typeof o === 'object' && Number.isFinite(o.atMs) && dayKey(o.atMs, tz) === day && !isVoid(o))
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
  const parts = effectiveDayparts(given.dayparts), hasParts = parts.length > 0;
  const partBuckets = parts.map((daypart) => ({
   daypartId: daypart.id,
   name: daypart.name && typeof daypart.name === 'object' ? { ...daypart.name } : (daypart.name || ''),
   from: daypart.from, to: daypart.to, orderIds: [], count: 0,
   subtotalMinor: 0, discountMinor: 0, taxMinor: 0, serviceMinor: 0,
   deliveryMinor: 0, totalMinor: 0, items: new Map(), firstAtMs: null, lastAtMs: null,
  }));
  const outside = {
   daypartId: null, name: null, from: null, to: null, orderIds: [], count: 0,
   subtotalMinor: 0, discountMinor: 0, taxMinor: 0, serviceMinor: 0,
   deliveryMinor: 0, totalMinor: 0, items: new Map(), firstAtMs: null, lastAtMs: null,
  };
  const partById = new Map(partBuckets.map((bucket) => [bucket.daypartId, bucket]));
  const items = new Map();
  for (const order of included) {
   const total = intOr(order.totalMinor, 0);
   const money = {
    subtotalMinor: intOr(order.subtotalMinor, total),
    discountMinor: intOr(order.discountMinor, 0),
    taxMinor: intOr(order.taxMinor, 0),
    serviceMinor: intOr(order.serviceMinor, 0),
    deliveryMinor: intOr(order.deliveryMinor, 0),
    totalMinor: total,
   };
   for (const field of Object.keys(money)) close[field] += money[field];
   close.perHour[Math.floor(safeParts(tz, order.atMs).minutes / 60) % 24] += 1;
   let partBucket = null;
   if (hasParts) {
    const daypart = daypartsModule.activeAt(parts, { nowMs: order.atMs, tz });
    partBucket = daypart ? partById.get(daypart.id) : outside;
    partBucket.count += 1;
    if (typeof order.id === 'string') partBucket.orderIds.push(order.id);
    for (const field of Object.keys(money)) partBucket[field] += money[field];
    if (partBucket.firstAtMs === null) partBucket.firstAtMs = order.atMs;
    partBucket.lastAtMs = order.atMs;
   }
   for (const line of Array.isArray(order.lines) ? order.lines : []) {
    addLine(items, line);
    if (partBucket) addLine(partBucket.items, line);
   }
  }
  close.topItems = finalizeItems(items, hasParts);
  if (hasParts) {
   // Defined windows in document order (zeros when quiet), then outside.
   // Every money field and the count sum back to the close itself.
   close.byDaypart = partBuckets.concat(outside).map((bucket) => ({
    daypartId: bucket.daypartId, name: bucket.name, from: bucket.from, to: bucket.to,
    orderIds: bucket.orderIds, count: bucket.count,
    subtotalMinor: bucket.subtotalMinor, discountMinor: bucket.discountMinor,
    taxMinor: bucket.taxMinor, serviceMinor: bucket.serviceMinor,
    deliveryMinor: bucket.deliveryMinor, totalMinor: bucket.totalMinor,
    topItems: finalizeItems(bucket.items, true),
    firstAtMs: bucket.firstAtMs, lastAtMs: bucket.lastAtMs,
   }));
  }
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
   if (!order || !Number.isFinite(order.atMs) || isVoid(order)) continue;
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
 function validTopItem(t) {
  return !!t && typeof t === 'object' && typeof t.id === 'string' &&
   typeof t.name === 'string' && Number.isInteger(t.qty) && Number.isInteger(t.revenueMinor) &&
   (t.prices === undefined || (Array.isArray(t.prices) && t.prices.every((p) => p &&
    typeof p === 'object' && (p.unitMinor === null || Number.isInteger(p.unitMinor)) &&
    Number.isInteger(p.qty) && Number.isInteger(p.revenueMinor))));
 }
 // One frozen daypart bucket. Shape only, like the close itself: internal
 // sums are the builder's job, not a reason to discard a stored history.
 function validDaypartClose(b) {
  return !!b && typeof b === 'object' && !Array.isArray(b) &&
   (b.daypartId === null || (typeof b.daypartId === 'string' && !!b.daypartId)) &&
   (b.name === undefined || b.name === null || typeof b.name === 'string' ||
    (typeof b.name === 'object' && !Array.isArray(b.name))) &&
   (b.from === undefined || b.from === null || typeof b.from === 'string') &&
   (b.to === undefined || b.to === null || typeof b.to === 'string') &&
   Array.isArray(b.orderIds) && b.orderIds.every((id) => typeof id === 'string') &&
   Number.isInteger(b.count) && b.count >= 0 &&
   ['subtotalMinor', 'discountMinor', 'taxMinor', 'serviceMinor', 'deliveryMinor', 'totalMinor']
    .every((k) => Number.isInteger(b[k])) &&
   Array.isArray(b.topItems) && b.topItems.every(validTopItem) &&
   (b.firstAtMs === null || Number.isFinite(b.firstAtMs)) &&
   (b.lastAtMs === null || Number.isFinite(b.lastAtMs));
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
   Array.isArray(c.topItems) && c.topItems.every(validTopItem) &&
   // Absent on every close frozen before round 10 (or without dayparts):
   // those records stay valid and load unchanged.
   (c.byDaypart === undefined ||
    (Array.isArray(c.byDaypart) && c.byDaypart.every(validDaypartClose))) &&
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
  KEY, MARKER, CAP, MAX_BYTES, VOID, isVoid, buildClose, closeDay, reopen, prune, compare,
  validClose, validDaypartClose, loadCloses, saveCloses, ackNotice,
  effectiveDayparts, daypartAt,
 };
 if (isNode) module.exports = api; root.MenuClose = api;
})(typeof window !== 'undefined' ? window : globalThis);
