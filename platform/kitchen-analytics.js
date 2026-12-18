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

 function dayKeyOf(ms, offsetMinutes) {
  const shifted = ms + (Number.isFinite(offsetMinutes) ? offsetMinutes : 0) * 60000;
  return new Date(shifted).toISOString().slice(0, 10);
 }

 // The weekly target the owner sets, and whether the last `days` breached it.
 // A target of 0 or nothing set means "no target", never "zero late allowed".
 function lateTarget(digest, targetPct) {
  const target = Number.isFinite(targetPct) && targetPct > 0
   ? Math.min(100, Math.round(targetPct * 10) / 10) : null;
  if (target === null) {
   return { targetPct: null, actualPct: null, breached: false, deltaPoints: null };
  }
  const actual = digest && Number.isFinite(digest.lateRate) ? digest.lateRate : 0;
  const actualPct = Math.round(actual * 1000) / 10;
  return { targetPct: target, actualPct, breached: actualPct > target,
   deltaPoints: Math.round((actualPct - target) * 10) / 10 };
 }

 // The sparkline's geometry, as numbers the console turns into one inline SVG
 // path. No CDN, no chart library, no canvas: a polyline over the daily series.
 function sparkline(values, opts) {
  const given = opts || {};
  const width = Number.isFinite(given.width) ? given.width : 132;
  const height = Number.isFinite(given.height) ? given.height : 34;
  const pad = Number.isFinite(given.pad) ? given.pad : 3;
  const numbers = (Array.isArray(values) ? values : [])
   .map((value) => (Number.isFinite(value) ? value : 0));
  if (!numbers.length) {
   return { width, height, path: '', points: [], min: 0, max: 0, last: null };
  }
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  const span = max - min || 1;
  const stepX = numbers.length > 1 ? (width - pad * 2) / (numbers.length - 1) : 0;
  const points = numbers.map((value, index) => ({
   x: Math.round((pad + index * stepX) * 100) / 100,
   y: Math.round((height - pad - ((value - min) / span) * (height - pad * 2)) * 100) / 100,
   value,
  }));
  return { width, height, points, min, max, last: numbers[numbers.length - 1],
   path: points.map((point, index) => (index ? 'L' : 'M') + point.x + ' ' + point.y).join(' ') };
 }

 // "Who should be on at the busiest hour": the busiest hour's order count,
 // the station that carries the longest cycle, and how many pairs of hands
 // that hour needs at that station's pace. A hint, and named as one.
 function staffingHint(model) {
  const hours = Array.isArray(model && model.byHour) ? model.byHour : [];
  const busiest = hours.slice().sort((a, b) => b.orders - a.orders)[0] || null;
  if (!busiest) return null;
  const stations = Array.isArray(model && model.stations) ? model.stations : [];
  const slowest = stations.slice().sort((a, b) =>
   (b.medianCycleMinutes || 0) - (a.medianCycleMinutes || 0))[0] || null;
  const pace = slowest && slowest.medianCycleMinutes ? slowest.medianCycleMinutes : 15;
  const hands = Math.max(1, Math.min(6, Math.ceil((busiest.orders * pace) / 60)));
  return { hour: busiest.hour, orders: busiest.orders, station: slowest ? slowest.station : null,
   stationCycleMinutes: slowest ? slowest.medianCycleMinutes : null, hands };
 }

 function csvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(raw) ? '"' + raw.replace(/"/g, '""') + '"' : raw;
 }

 // The weekly digest as CSV: one row per fact, plus a row per day so the
 // owner can open it in a spreadsheet and keep their own history.
 function digestCsv(model) {
  const given = model || {};
  const digest = given.digest || {};
  const rows = [['section', 'key', 'value']];
  const push = (section, key, value) => rows.push([section, key, value]);
  push('window', 'days', digest.days);
  push('window', 'orders', digest.orders);
  push('window', 'late', digest.late);
  push('window', 'lateRatePct', Math.round((digest.lateRate || 0) * 1000) / 10);
  push('window', 'medianCycleMinutes', digest.medianCycleMinutes);
  push('window', 'meanCycleMinutes', given.totals ? given.totals.meanCycleMinutes : '');
  push('window', 'p90CycleMinutes', given.totals ? given.totals.p90CycleMinutes : '');
  push('prior', 'orders', digest.prior ? digest.prior.orders : '');
  push('prior', 'lateRatePct', digest.prior ? Math.round((digest.prior.lateRate || 0) * 1000) / 10 : '');
  push('prior', 'medianCycleMinutes', digest.prior ? digest.prior.medianCycleMinutes : '');
  if (given.target) {
   push('target', 'lateRatePct', given.target.targetPct === null ? '' : given.target.targetPct);
   push('target', 'breached', given.target.breached ? 'yes' : 'no');
  }
  if (given.staffing) {
   push('staffing', 'busiestHour', given.staffing.hour);
   push('staffing', 'station', given.staffing.station || '');
   push('staffing', 'hands', given.staffing.hands);
  }
  for (const day of Array.isArray(given.byDay) ? given.byDay : []) {
   push('day', day.dayKey, [day.orders + ' orders',
    Math.round((day.lateRate || 0) * 1000) / 10 + '% late',
    (day.medianCycleMinutes === null ? '-' : day.medianCycleMinutes) + ' min median'].join('; '));
  }
  for (const station of Array.isArray(given.stations) ? given.stations : []) {
   push('station', station.station, [station.orders + ' orders',
    Math.round((station.lateRate || 0) * 1000) / 10 + '% late',
    (station.medianCycleMinutes === null ? '-' : station.medianCycleMinutes) + ' min median'].join('; '));
  }
  for (const row of Array.isArray(given.byHour) ? given.byHour : []) {
   if (!row.late) continue;
   push('hour', row.hour + ':00', [row.orders + ' orders',
    Math.round((row.lateRate || 0) * 1000) / 10 + '% late'].join('; '));
  }
  for (const row of Array.isArray(given.byDish) ? given.byDish : []) {
   if (!row.late) continue;
   const name = typeof row.name === 'object' ? (row.name.en || '') : row.name;
   push('dish', name || row.itemId, [row.orders + ' orders',
    Math.round((row.lateRate || 0) * 1000) / 10 + '% late'].join('; '));
  }
  return rows.map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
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

  // Round 19: the day-by-day trend the sparkline draws, in kitchen time, with
  // empty days kept so a quiet Tuesday reads as quiet rather than missing.
  const byDay = [];
  for (let index = days - 1; index >= 0; index -= 1) {
   const dayStart = nowMs - index * DAY_MS;
   const key = dayKeyOf(dayStart, offset);
   const inDay = current.filter((order) => dayKeyOf(order.createdAt, offset) === key);
   byDay.push({ dayKey: key, ...summarise(inDay) });
  }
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
   byDay,
   ordersTrend: byDay.map((row) => row.orders),
   lateRateTrend: byDay.map((row) => Math.round(row.lateRate * 1000) / 10),
   cycleTrend: byDay.map((row) => row.medianCycleMinutes || 0),
  };
  const model = { window: { days, sinceMs, untilMs: nowMs, measured: measured.length },
   totals, stations, byHour, byDish, digest, byDay };
  model.target = lateTarget(digest, given.lateTargetPct);
  model.staffing = staffingHint(model);
  digest.target = model.target;
  digest.staffing = model.staffing;
  return model;
 }

 const api = { STATIONS, build, measuredOrder, summarise, median,
  dayKeyOf, lateTarget, sparkline, staffingHint, digestCsv };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformKitchenAnalytics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
