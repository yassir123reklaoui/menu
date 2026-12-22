// Analytics: the order log answers what sells and when. Pure aggregation in the
// restaurant timezone, integer minor units, day buckets by local calendar day.
//
// Dayparts (round 10): pass opts.dayparts (the menu document's windows) and
// the report gains a byDaypart split — each order is attributed whole to the
// window active at its own timestamp (an order that crosses a boundary stays
// with the window it was placed in), revenue is the order total the guest
// owed, and top items gain per-price rows at the price actually paid (the
// recorded unitMinor, never repriced from today's rules). With no dayparts
// the report is exactly the pre-round-10 report, byte for byte.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const daypartsModule = isNode ? require('./dayparts.js') : root.MenuDayparts;
 const pad = (n) => String(n).padStart(2, '0');
 function dayKey(ms, tz) { const p = hours.localParts(tz, ms); return p.year + '-' + pad(p.month) + '-' + pad(p.day); }
 function shift(date, delta) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + delta));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
 }
 function key(date) { return date.year + '-' + pad(date.month) + '-' + pad(date.day); }
 const VOID = ['cancelled', 'canceled', 'void', 'refunded'];
 // Cancelled/void/refunded wherever it was recorded (bug 25): an explicit
 // kitchen/platform status, the last history entry, or a void `status`.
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
 // One population for every figure in the report (bug 25): no void orders,
 // no negative or unsafe money, no duplicated id, no epoch-from-null.
 function usable(orders) {
  const seen = new Set();
  return (Array.isArray(orders) ? orders : []).filter((o) => {
   if (!o || !Number.isFinite(o.atMs) || o.atMs < 0) return false;
   if (!Number.isSafeInteger(o.totalMinor) || o.totalMinor < 0) return false;
   if (isVoid(o)) return false;
   if (o.id) { if (seen.has(o.id)) return false; seen.add(o.id); }
   return true;
  });
 }
 function byQty(a, b) { return b.qty - a.qty || b.revenueMinor - a.revenueMinor || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); }
 function byRevenue(a, b) { return b.revenueMinor - a.revenueMinor || b.qty - a.qty || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); }
 // The windows that can actually attribute an order: a usable id and a real
 // window, first definition winning a duplicate id (validateDayparts refuses
 // duplicates; an old import still attributes deterministically). Anything
 // else is not a daypart for reporting, so a document with none of these
 // reports exactly as a document with no dayparts at all.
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
 // daypartAt(dayparts, atMs, tz) -> the window active at that instant in the
 // restaurant timezone, or null (outside every window). Start inclusive, end
 // exclusive, past-midnight windows keep their starting weekday — all of
 // that is dayparts.activeAt, reused rather than re-derived.
 function daypartAt(dayparts, atMs, tz) {
  if (!Number.isFinite(atMs)) return null;
  const parts = effectiveDayparts(dayparts);
  if (!parts.length) return null;
  return daypartsModule.activeAt(parts, { nowMs: atMs, tz: tz || 'UTC' });
 }
 // attributeOrder(order, dayparts, tz) -> { orderId, atMs, day, daypartId,
 // daypart } — the one place an order meets its window, for the console to
 // label a logged order with the daypart it was placed in.
 function attributeOrder(order, dayparts, tz) {
  const o = order && typeof order === 'object' ? order : {};
  const atMs = Number.isFinite(o.atMs) ? o.atMs : null;
  const daypart = atMs === null ? null : daypartAt(dayparts, atMs, tz);
  let day = null;
  if (atMs !== null) {
   try { day = dayKey(atMs, tz || 'UTC'); } catch (e) { day = dayKey(atMs, 'UTC'); }
  }
  return {
   orderId: typeof o.id === 'string' ? o.id : '', atMs, day,
   daypartId: daypart ? daypart.id : null, daypart,
  };
 }
 // Item aggregation shared by the combined list and each daypart bucket.
 // The entry keeps the combined quantity across prices; the price rows sit
 // beside it and are only attached to the output when dayparts are in play.
 function addLine(items, line) {
  const qty = Number.isSafeInteger(line && line.qty) ? line.qty : 0; if (qty < 1) return;
  const lineMoney = Number.isSafeInteger(line.lineMinor) && line.lineMinor >= 0 ? line.lineMinor : null;
  const unitMoney = Number.isSafeInteger(line.unitMinor) && line.unitMinor >= 0 ? line.unitMinor : null;
  const money = lineMoney !== null ? lineMoney
   : (unitMoney !== null && Number.isSafeInteger(unitMoney * qty) ? unitMoney * qty : 0);
  const id = line.itemId || line.name || '?';
  const slot = items.get(id) || {
   entry: { id, name: String(line.name || id), qty: 0, revenueMinor: 0 }, prices: new Map(),
  };
  slot.entry.qty += qty; slot.entry.revenueMinor += money;
  slot.entry.name = String(line.name || slot.entry.name); items.set(id, slot);
  // The price the guest actually paid for one: the recorded unit price, or
  // the line total divided back when it divides exactly. Unknown stays
  // null rather than inventing a price; its qty and revenue still count.
  const unitMinor = unitMoney !== null ? unitMoney
   : (qty > 0 && money % qty === 0 ? money / qty : null);
  const priceKey = unitMinor === null ? 'unknown' : String(unitMinor);
  const price = slot.prices.get(priceKey) || { unitMinor, qty: 0, revenueMinor: 0 };
  price.qty += qty; price.revenueMinor += money; slot.prices.set(priceKey, price);
 }
 function finalizeItems(items, sort, limit, withPrices) {
  const entries = [...items.values()].map((slot) => {
   if (!withPrices) return slot.entry;
   const prices = [...slot.prices.values()].sort((a, b) =>
    (a.unitMinor === null ? 1 : 0) - (b.unitMinor === null ? 1 : 0) ||
    (a.unitMinor || 0) - (b.unitMinor || 0) || b.qty - a.qty);
   return { ...slot.entry, prices };
  });
  return entries.sort(sort).slice(0, limit);
 }
 function report(orders, opts) {
  const given = opts || {}, tz = given.tz || 'UTC', days = given.days === 30 ? 30 : 7;
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now(), all = usable(orders);
  const today = hours.localParts(tz, nowMs), buckets = new Map(), window = [];
  for (let i = days - 1; i >= 0; i -= 1) {
   const k = key(shift(today, -i)); window.push(k); buckets.set(k, { day: k, count: 0, revenueMinor: 0 });
  }
  const parts = effectiveDayparts(given.dayparts), hasParts = parts.length > 0;
  const partBuckets = parts.map((daypart) => ({
   daypartId: daypart.id,
   name: daypart.name && typeof daypart.name === 'object' ? { ...daypart.name } : (daypart.name || ''),
   from: daypart.from, to: daypart.to, count: 0, revenueMinor: 0, items: new Map(),
  }));
  const outside = {
   daypartId: null, name: null, from: null, to: null, count: 0, revenueMinor: 0, items: new Map(),
  };
  const partById = new Map(partBuckets.map((bucket) => [bucket.daypartId, bucket]));
  const items = new Map(), perHour = new Array(24).fill(0);
  let count = 0, revenueMinor = 0, readyCount = 0, readyMinutes = 0;
  for (const order of all) {
   const bucket = buckets.get(dayKey(order.atMs, tz)); if (!bucket) continue;
   bucket.count += 1; bucket.revenueMinor += order.totalMinor; count += 1; revenueMinor += order.totalMinor;
   const hist = Array.isArray(order.statusHistory) ? order.statusHistory : [];
   let readyAt = null;
   for (const entry of hist) if (entry && entry.status === 'ready' && Number.isFinite(entry.atMs)) readyAt = entry.atMs;
   if (readyAt !== null && readyAt >= order.atMs) { readyCount += 1; readyMinutes += (readyAt - order.atMs) / 60000; }
   perHour[Math.floor(hours.localParts(tz, order.atMs).minutes / 60) % 24] += 1;
   let partBucket = null;
   if (hasParts) {
    const daypart = daypartsModule.activeAt(parts, { nowMs: order.atMs, tz });
    partBucket = daypart ? partById.get(daypart.id) : outside;
    partBucket.count += 1; partBucket.revenueMinor += order.totalMinor;
   }
   for (const line of Array.isArray(order.lines) ? order.lines : []) {
    addLine(items, line);
    if (partBucket) addLine(partBucket.items, line);
   }
  }
  let busiestHour = null;
  perHour.forEach((n, hour) => { if (n > 0 && (!busiestHour || n > busiestHour.count)) busiestHour = { hour, count: n }; });
  const result = {
   days, tz, from: window[0], to: window[window.length - 1], byDay: window.map((k) => buckets.get(k)),
   total: { count, revenueMinor }, averageMinor: count ? Math.round(revenueMinor / count) : 0,
   topItems: finalizeItems(items, byQty, 5, hasParts),
   topByRevenue: finalizeItems(items, byRevenue, 5, hasParts),
   busiestHour, perHour, logCount: all.length,
   ready: { count: readyCount, averageMinutes: readyCount ? Math.round((readyMinutes / readyCount) * 10) / 10 : null },
   // Capped means the log is at its retention cap, so older orders may have
   // been pruned; the caller passes the cap it enforces.
   capped: Number.isInteger(given.cap) && given.cap > 0 && all.length >= given.cap,
  };
  if (hasParts) {
   // Defined windows in document order (a quiet window still shows, with
   // zeros), then the outside-every-window bucket. Counts and revenue sum
   // back to result.total; top items are this window's own, priced as paid.
   result.byDaypart = partBuckets.concat(outside).map((bucket) => ({
    daypartId: bucket.daypartId, name: bucket.name, from: bucket.from, to: bucket.to,
    count: bucket.count, revenueMinor: bucket.revenueMinor,
    averageMinor: bucket.count ? Math.round(bucket.revenueMinor / bucket.count) : 0,
    topItems: finalizeItems(bucket.items, byQty, 5, true),
    topByRevenue: finalizeItems(bucket.items, byRevenue, 5, true),
   }));
  }
  return result;
 }
 const api = { dayKey, report, effectiveDayparts, daypartAt, attributeOrder, isVoid, VOID };
 if (isNode) module.exports = api; root.MenuAnalytics = api;
})(typeof window !== 'undefined' ? window : globalThis);
