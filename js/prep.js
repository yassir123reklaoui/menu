// Prep: how long the kitchen needs, and how loaded it already is. Pure: the
// clock, the timezone and the order log arrive as arguments.
//
// The rule, stated once and used everywhere (guest cart, item sheet, board):
//   base    = the longest prep time in the cart: a dish's own `prepMinutes`
//             (round 16) wins, else it inherits its category's; 0 when
//             neither is set. Dishes at different stations cook in parallel,
//             so the base is the longest station chain, not the sum.
//   volume  = one extra minute per pair of plates beyond the first two:
//             ceil(qty / 2) - 1
//   load    = for every order still in New or Preparing, the minutes it still
//             needs: its own base minus the minutes since it was placed, never
//             below 1 (a queued plate still has to be cooked)
//   estimate = base + volume + load, capped at MAX_TOTAL_MINUTES
// A restaurant that is closed right now counts the estimate from its next
// opening, never from "now" — the guest must not be promised a time before the
// doors open. With no category configured, `available` is false and the UI
// shows nothing at all.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const closures = isNode ? require('./closures.js') : root.MenuClosures;
 const statusModule = isNode ? require('./status.js') : root.MenuStatus;
 const ordersModule = isNode ? require('./orders.js') : root.MenuOrders;
 const MIN_PREP = 1, MAX_PREP = 240, MAX_TOTAL_MINUTES = 180, ACTIVE = ['new', 'preparing'];
 const pad = (n) => String(n).padStart(2, '0');
 const list = (value) => (Array.isArray(value) ? value : []);
 function safeParts(tz, ms) {
  try { return hours.localParts(tz || 'UTC', ms); } catch (e) { return hours.localParts('UTC', ms); }
 }
 function dayKey(ms, tz) {
  const p = safeParts(tz, ms);
  return p.year + '-' + pad(p.month) + '-' + pad(p.day);
 }
 function prepOfCategory(category) {
  const value = category && category.prepMinutes;
  if (!Number.isInteger(value) || value < MIN_PREP) return 0;
  return Math.min(value, MAX_PREP);
}
// {configured, minutes, longestId}: the base for one set of cart lines.
function baseMinutes(menu, lines) {
  const items = new Map(list(menu && menu.items).map((item) => [item.id, item]));
  const categories = new Map(list(menu && menu.categories).map((category) => [category.id, category]));
  let longest = 0, longestId = null, configured = false, qty = 0;
  for (const line of list(lines)) {
   const count = Number.isInteger(line && line.qty) && line.qty > 0 ? line.qty : 1;
   qty += count;
   const item = items.get(line && line.itemId);
   const own = item && Number.isInteger(item.prepMinutes) && item.prepMinutes >= MIN_PREP
    ? Math.min(item.prepMinutes, MAX_PREP) : 0;
   const minutes = own || prepOfCategory(item && categories.get(item.categoryId));
   if (minutes > 0) configured = true;
   if (minutes > longest) { longest = minutes; longestId = line.itemId; }
  }
  const volume = qty > 0 ? Math.max(0, Math.ceil(qty / 2) - 1) : 0;
  return { configured, minutes: longest, longestId, qty, volume };
}
function orderLines(order) {
  return list(order && order.lines).map((line) => ({ itemId: line.itemId, qty: line.qty }));
}
// The base an order was given when it was placed: recorded on the order, or
// recomputed from its lines when it predates the record.
function orderBase(order, menu) {
  if (order && Number.isInteger(order.estimateBaseMinutes) && order.estimateBaseMinutes >= 0) {
   return order.estimateBaseMinutes;
  }
  const base = baseMinutes(menu, orderLines(order));
  return base.configured ? base.minutes + base.volume : 0;
}
// Minutes of work still queued ahead of a new order: every New/Preparing order
// contributes what it still needs, floored at one minute.
function loadMinutes(orders, menu, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  let total = 0, active = 0;
  for (const order of list(orders)) {
   if (!order || !Number.isFinite(order.atMs)) continue;
   const status = statusModule ? statusModule.current(order) : 'new';
   if (ACTIVE.indexOf(status) === -1) continue;
   active += 1;
   const needs = orderBase(order, menu);
   const elapsed = Math.max(0, Math.floor((now - order.atMs) / 60000));
   total += Math.max(1, needs - elapsed);
  }
  return { minutes: total, active };
}
// {available, minutes, readyAtMs, baseMinutes, volumeMinutes, loadMinutes,
//  activeOrders, openNow, closed, nextOpenMs}
function estimate(input) {
  const given = input || {};
  const menu = given.menu || {};
  const restaurant = menu.restaurant || {};
  const tz = given.tz || restaurant.timezone || 'UTC';
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const base = baseMinutes(menu, given.lines);
  if (!base.configured) {
   return {
    available: false, minutes: null, readyAtMs: null, baseMinutes: null, volumeMinutes: null,
    loadMinutes: null, activeOrders: 0, openNow: false, closed: false, nextOpenMs: null,
   };
  }
  const load = loadMinutes(given.orders, menu, nowMs);
  const raw = base.minutes + base.volume + load.minutes;
  const minutes = Math.min(MAX_TOTAL_MINUTES, Math.max(MIN_PREP, raw));
  const state = closures.status(restaurant, nowMs, tz);
  const startMs = state.open ? nowMs : (Number.isFinite(state.nextOpenMs) ? state.nextOpenMs : null);
  return {
   available: true, minutes, readyAtMs: startMs === null ? null : startMs + minutes * 60000,
   baseMinutes: base.minutes, volumeMinutes: base.volume, loadMinutes: load.minutes,
   activeOrders: load.active, openNow: state.open === true, closed: !state.open,
   nextOpenMs: Number.isFinite(state.nextOpenMs) ? state.nextOpenMs : null,
  };
}
// Estimate accuracy over the last 7 or 30 local days: how far the promise was
// from the time the order actually reached Ready. Orders without a recorded
// estimate or without a Ready time are left out (count says how many counted).
function accuracy(orders, opts) {
  const given = opts || {}, tz = given.tz || 'UTC', days = given.days === 30 ? 30 : 7;
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const today = safeParts(tz, nowMs), window = new Set();
  for (let i = days - 1; i >= 0; i -= 1) {
   const d = new Date(Date.UTC(today.year, today.month - 1, today.day - i));
   window.add(d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()));
  }
  let count = 0, absTotal = 0, signedTotal = 0, over = 0, under = 0;
  for (const order of list(orders)) {
   if (!order || !Number.isFinite(order.atMs)) continue;
   if (!Number.isInteger(order.estimateMinutes) || order.estimateMinutes <= 0) continue;
   if (!window.has(dayKey(order.atMs, tz))) continue;
   const history = statusModule ? statusModule.history(order) : list(order.statusHistory);
   const ready = history.filter((entry) => entry.status === 'ready');
   if (!ready.length) continue;
   const actual = (ready[ready.length - 1].atMs - order.atMs) / 60000;
   if (!(actual >= 0)) continue;
   const diff = actual - order.estimateMinutes;
   count += 1; absTotal += Math.abs(diff); signedTotal += diff;
   if (diff > 0) over += 1; else if (diff < 0) under += 1;
  }
  return {
   count,
   meanAbsMinutes: count ? Math.round((absTotal / count) * 10) / 10 : null,
   meanSignedMinutes: count ? Math.round((signedTotal / count) * 10) / 10 : null,
   late: over, early: under,
  };
}
// The estimate a board card compares against the order's age.
function boardEstimate(order, menu) {
  if (order && Number.isInteger(order.estimateMinutes) && order.estimateMinutes > 0) {
   return order.estimateMinutes;
  }
  const minutes = orderBase(order, menu);
  return minutes > 0 ? minutes : null;
}
function problems(menu) {
  const E = [];
  for (const category of list(menu && menu.categories)) {
   if (!category || typeof category !== 'object') continue;
   const value = category.prepMinutes;
   if (value === undefined || value === null) continue;
   if (!Number.isInteger(value) || value < MIN_PREP || value > MAX_PREP) {
    E.push('categories[' + category.id + '].prepMinutes: must be a whole number of minutes 1..' + MAX_PREP);
   }
  }
  return E;
}
const api = {
 MIN_PREP, MAX_PREP, MAX_TOTAL_MINUTES, ACTIVE, prepOfCategory, baseMinutes, orderBase,
 loadMinutes, estimate, accuracy, boardEstimate, problems, dayKey,
};
if (isNode) module.exports = api; root.MenuPrep = api;
})(typeof window !== 'undefined' ? window : globalThis);
