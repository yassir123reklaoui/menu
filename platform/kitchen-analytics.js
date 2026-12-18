// Kitchen throughput analytics (round 18, task 3): per-station cycle time,
// late rate by hour and by dish, and a weekly digest the owner can read on
// one screen — all derived from measured ready times (ready_at - created_at),
// never from estimates. Estimates only decide what "late" means: an order is
// late when its measured cycle beat the promise it was quoted
// (estimate_minutes, or the restaurant SLA when no quote was stored).
//
// Pure module: orders and the menu go in, numbers come out. The clock is
// injected as nowMs; the restaurant's UTC offset (minutes) is injected as
// tzOffsetMinutes so "late by hour" reads in kitchen time, not UTC.
(function (root) {
 'use strict';
 const STATIONS = ['grill', 'cold', 'pastry', 'bar', 'other'];
 const DAY_MS = 86400000;

 function finite(value) { return Number.isFinite(value) ? value : null; }
 function round1(value) { return Math.round(value * 10) / 10; }
 function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
 }
 function mean(values) {
  return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
 }
 function rate(late, total) { return total > 0 ? Math.round((late / total) * 1000) / 1000 : 0; }

 // One measured order, normalised from either a platform row
 // (created_at/ready_at/lines_json) or a plain object (createdAtMs/...).
 function measuredOrder(order, itemsById, slaMinutes) {
  if (!order || typeof order !== 'object') return null;
  const createdAt = finite(order.created_at) !== null ? order.created_at
   : finite(order.createdAtMs);
  const readyAt = finite(order.ready_at) !== null ? order.ready_at
   : finite(order.readyAtMs);
  if (createdAt === null || readyAt === null || readyAt <= createdAt) return null;
  const cycleMinutes = (readyAt - createdAt) / 60000;
  if (cycleMinutes > 24 * 60) return null; // a forgotten ticket is not a cycle
  const promise = finite(order.prep_estimate_minutes) !== null
   ? order.prep_estimate_minutes
   : finite(order.estimate_minutes) !== null ? order.estimate_minutes
    : finite(order.estimateMinutes) !== null ? order.estimateMinutes
     : (Number.isFinite(slaMinutes) && slaMinutes > 0 ? slaMinutes : null);
  const lines = Array.isArray(order.lines) ? order.lines
   : Array.isArray(order.lines_json) ? order.lines_json : [];
  const dishes = [];
  for (const line of lines) {
   if (!line || typeof line !== 'object') continue;
   const itemId = line.itemId || line.item_id || '';
   const item = itemsById[itemId]
    || itemsById[String(itemId).split(':').pop()] || null;
   const station = (item && STATIONS.indexOf(item.station) !== -1) ? item.station
    : (STATIONS.indexOf(line.station) !== -1 ? line.station : 'other');
   dishes.push({ itemId: item ? item.id : String(itemId),
    name: (item && item.name) || line.name || String(itemId),
    station, qty: Number.isInteger(line.qty) && line.qty > 0 ? line.qty : 1 });
  }
  return { id: order.id || null, createdAt, readyAt, cycleMinutes,
   promiseMinutes: promise,
   late: promise !== null && cycleMinutes > promise,
   lateByMinutes: promise !== null ? Math.max(0, cycleMinutes - promise) : 0,
   dishes };
 }

 function summarise(orders) {
  const cycles = orders.map((order) => order.cycleMinutes);
  const late = orders.filter((order) => order.late).length;
  return { orders: orders.length, late, lateRate: rate(late, orders.length),
   medianCycleMinutes: cycles.length ? round1(median(cycles)) : null,
   meanCycleMinutes: cycles.length ? round1(mean(cycles)) : null,
   p90CycleMinutes: cycles.length
    ? round1(cycles.slice().sort((a, b) => a - b)[Math.min(cycles.length - 1,
      Math.floor(cycles.length * 0.9))]) : null };
 }

 // build({orders, menu|items, nowMs, tzOffsetMinutes, slaMinutes, days})
 // -> { window, totals, stations, byHour, byDish, digest }
 // digest compares the last `days` (default 7) with the same span before it.
 function build(input) {
  const given = input || {};
  const nowMs = finite(given.nowMs) !== null ? given.nowMs : Date.now();
  const days = Number.isInteger(given.days) && given.days > 0 ? given.days : 7;
  const offset = finite(given.tzOffsetMinutes) || 0;
  const items = Array.isArray(given.items) ? given.items
   : (given.menu && Array.isArray(given.menu.items) ? given.menu.items : []);
  const itemsById = {};
  for (const item of items) {
   if (!item || !item.id) continue;
   itemsById[item.id] = item;
   itemsById[String(item.id).split(':').pop()] = item;
  }
  const measured = (Array.isArray(given.orders) ? given.orders : [])
   .map((order) => measuredOrder(order, itemsById, given.slaMinutes))
   .filter(Boolean)
   .sort((a, b) => a.createdAt - b.createdAt);
  const sinceMs = nowMs - days * DAY_MS;
  const priorSinceMs = nowMs - 2 * days * DAY_MS;
  const current = measured.filter((order) => order.createdAt >= sinceMs
   && order.createdAt <= nowMs);
  const prior = measured.filter((order) => order.createdAt >= priorSinceMs
   && order.createdAt < sinceMs);

  // Per-station cycle: an order counts toward every station it touched; its
  // cycle is the order's measured cycle (stations ran in parallel, so this
  // is "orders through this station took this long", stated as such).
  const stations = STATIONS.map((station) => {
   const through = current.filter((order) =>
    order.dishes.some((dish) => dish.station === station));
   const summary = summarise(through);
   return { station, ...summary,
    dishes: through.reduce((sum, order) => sum + order.dishes
     .filter((dish) => dish.station === station)
     .reduce((qty, dish) => qty + dish.qty, 0), 0) };
  }).filter((row) => row.orders > 0)
   .sort((a, b) => (b.medianCycleMinutes || 0) - (a.medianCycleMinutes || 0));

  const byHour = [];
  for (let hour = 0; hour < 24; hour += 1) {
   const inHour = current.filter((order) =>
    new Date(order.createdAt + offset * 60000).getUTCHours() === hour);
   if (!inHour.length) continue;
   byHour.push({ hour, ...summarise(inHour) });
  }

  const dishBuckets = {};
  for (const order of current) {
   const seen = new Set();
   for (const dish of order.dishes) {
    if (seen.has(dish.itemId)) continue;
    seen.add(dish.itemId);
    const bucket = dishBuckets[dish.itemId] || (dishBuckets[dish.itemId] = {
     itemId: dish.itemId, name: dish.name, station: dish.station, orders: [] });
    bucket.orders.push(order);
   }
  }
  const byDish = Object.values(dishBuckets).map((bucket) => ({
   itemId: bucket.itemId, name: bucket.name, station: bucket.station,
   ...summarise(bucket.orders),
  })).sort((a, b) => b.lateRate - a.lateRate || b.orders - a.orders);

  const totals = summarise(current);
  const priorTotals = summarise(prior);
  const busiestHour = byHour.slice().sort((a, b) => b.orders - a.orders)[0] || null;
  const latestHour = byHour.filter((row) => row.orders >= 3)
   .sort((a, b) => b.lateRate - a.lateRate)[0] || null;
  const digest = {
   days, sinceMs, untilMs: nowMs,
   orders: totals.orders, late: totals.late, lateRate: totals.lateRate,
   medianCycleMinutes: totals.medianCycleMinutes,
   prior: { orders: priorTotals.orders, lateRate: priorTotals.lateRate,
    medianCycleMinutes: priorTotals.medianCycleMinutes },
   lateRateDelta: Math.round((totals.lateRate - priorTotals.lateRate) * 1000) / 1000,
   medianCycleDeltaMinutes: (totals.medianCycleMinutes !== null
    && priorTotals.medianCycleMinutes !== null)
    ? round1(totals.medianCycleMinutes - priorTotals.medianCycleMinutes) : null,
   slowestStation: stations.length ? stations[0].station : null,
   busiestHour: busiestHour ? busiestHour.hour : null,
   latestHour: latestHour ? latestHour.hour : null,
   latestDish: byDish.length && byDish[0].late > 0
    ? { itemId: byDish[0].itemId, name: byDish[0].name, lateRate: byDish[0].lateRate }
    : null,
  };
  return { window: { days, sinceMs, untilMs: nowMs, measured: measured.length },
   totals, stations, byHour, byDish, digest };
 }

 const api = { STATIONS, build, measuredOrder, summarise, median };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformKitchenAnalytics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
