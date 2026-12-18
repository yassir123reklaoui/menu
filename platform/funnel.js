// Owner analytics v2 (round 13): the discovery -> menu -> order funnel, in one
// pure module so the API, the console and the tests count the same rows the
// same way.
//
//   const model = funnel.build({ events, days: 7, nowMs, tz });
//   model.totals.views -> { device, api, total }
//
// Rules, stated once:
// - An event is one guest signal: { id, type, atMs, source, deviceId,
//   phoneHash?, cuisine?, daypart?, orderId? }. `type` is one of
//   `discovery-view` | `menu-open` | `order`; `source` is `device` (the
//   console's own log) or `api` (the platform). The two are counted apart and
//   summed only in `total`, so a funnel never hides which half it came from.
// - The window is the last `days` local calendar days in the restaurant's
//   timezone, exactly like analytics.report, so the two panels agree on what
//   "today" means.
// - A repeat guest is a phone hash with two or more orders in the window. The
//   module never sees a raw phone: `phoneHashInput` is the string that gets
//   hashed (restaurant id + normalised digits) and hashing itself is the
//   caller's job (SHA-256 on both sides), so no phone number can leak in here.
// - Daypart and cuisine cuts read the tag the event carries. An untagged row
//   is bucketed as `none` rather than guessed from the clock: the console
//   knows the menu's windows, this module does not.
// - Rates are percentages with one decimal, or null when the denominator is
//   zero. A 0% conversion is stated; a missing one is not invented.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('../js/hours.js') : root.MenuHours;

 const TYPES = Object.freeze(['discovery-view', 'menu-open', 'order']);
 const SOURCES = Object.freeze(['device', 'api']);
 const MAX_EVENTS = 5000;
 const MAX_GUESTS = 200;
 const NONE = 'none';
 const pad = (n) => String(n).padStart(2, '0');
 const text = (value) => (typeof value === 'string' ? value.trim() : '');

 function dayKey(ms, tz) {
  try {
   const parts = hours.localParts(tz || 'UTC', ms);
   return parts.year + '-' + pad(parts.month) + '-' + pad(parts.day);
  } catch (e) {
   const date = new Date(ms);
   return date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate());
  }
 }
 function shift(date, delta) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + delta));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
 }
 function keyOf(date) { return date.year + '-' + pad(date.month) + '-' + pad(date.day); }

 // The exact string both sides hash for a phone. Normalising to digits with a
 // country code is the only thing this module does with a phone number, and
 // the result never leaves the caller that hashes it.
 function phoneHashInput(phone, restaurantId) {
  const digits = String(phone === undefined || phone === null ? '' : phone).replace(/[^0-9]/g, '');
  if (!digits) return '';
  return 'menu.guest:' + text(restaurantId) + ':' + digits;
 }
 function cleanEvent(event) {
  if (!event || typeof event !== 'object') return null;
  const type = text(event.type);
  if (TYPES.indexOf(type) === -1) return null;
  const atMs = Number.isFinite(event.atMs) ? Math.round(event.atMs) : null;
  if (atMs === null) return null;
  const source = SOURCES.indexOf(text(event.source)) === -1 ? 'api' : text(event.source);
  const clean = {
   id: text(event.id) || type + ':' + atMs + ':' + Math.random().toString(36).slice(2, 8),
   type, source, atMs,
   deviceId: text(event.deviceId).slice(0, 64),
  };
  const phoneHash = text(event.phoneHash).toLowerCase();
  if (phoneHash) clean.phoneHash = phoneHash.slice(0, 64);
  const cuisine = text(event.cuisine).toLowerCase();
  if (cuisine) clean.cuisine = cuisine.slice(0, 40);
  const daypart = text(event.daypart);
  if (daypart) clean.daypart = daypart.slice(0, 40);
  const orderId = text(event.orderId);
  if (orderId) clean.orderId = orderId.slice(0, 80);
  return clean;
 }
 // clean(events): valid rows, newest first, capped. A malformed row is dropped
 // rather than counted as something it is not.
 function clean(events) {
  const out = [];
  const seen = new Set();
  for (const event of Array.isArray(events) ? events : []) {
   const row = cleanEvent(event);
   if (!row) continue;
   if (seen.has(row.id)) continue;
   seen.add(row.id);
   out.push(row);
   if (out.length >= MAX_EVENTS) break;
  }
  return out.sort((a, b) => b.atMs - a.atMs);
 }
 // eventsFromOrders(orders, opts): the order half of the funnel, from the
 // local order log or the API's order list. One event per order, tagged with
 // whatever the caller knows (source, cuisine, daypart, phone hash).
 function eventsFromOrders(orders, opts) {
  const given = opts || {};
  const out = [];
  for (const order of Array.isArray(orders) ? orders : []) {
   if (!order || typeof order !== 'object') continue;
   const atMs = Number.isFinite(order.atMs) ? order.atMs
    : (Number.isFinite(order.createdAtMs) ? order.createdAtMs
     : (Number.isFinite(order.createdAt) ? order.createdAt : null));
   if (atMs === null) continue;
   const id = text(order.id);
   out.push({
    id: 'order:' + (id || atMs), type: 'order', atMs,
    source: given.source === 'device' ? 'device' : 'api',
    deviceId: text(order.deviceId) || given.deviceId || 'server',
    phoneHash: text(order.phoneHash) || '',
    cuisine: text(order.cuisine) || '',
    daypart: text(order.daypart) || '',
    orderId: id,
   });
  }
  return out;
 }
 function zero() { return { device: 0, api: 0, total: 0 }; }
 function add(bucket, source) {
  if (source === 'device') bucket.device += 1; else bucket.api += 1;
  bucket.total += 1;
 }
 function rate(part, whole) {
  if (!whole) return null;
  return Math.round((part / whole) * 1000) / 10;
 }
 function cutName(value) { return text(value) || NONE; }

 // build({events, days, nowMs, tz}) -> the funnel model.
 function build(input) {
  const given = input || {};
  const days = given.days === 30 ? 30 : (given.days === 90 ? 90 : 7);
  const tz = text(given.tz) || 'UTC';
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const events = clean(given.events);
  const today = (() => {
   try { return hours.localParts(tz, nowMs); } catch (e) { return { year: 1970, month: 1, day: 1 }; }
  })();
  const window = [];
  for (let i = days - 1; i >= 0; i -= 1) window.push(keyOf(shift(today, -i)));
  const inWindow = new Set(window);

  const totals = { views: zero(), opens: zero(), orders: zero() };
  const byDay = new Map(window.map((day) => [day, {
   day, views: zero(), opens: zero(), orders: zero(),
  }]));
  const dayparts = new Map();
  const cuisines = new Map();
  const guests = new Map();
  const devices = new Set();
  const ordersByDay = new Map();

  const cutBucket = (map, name) => {
   if (!map.has(name)) map.set(name, { views: zero(), opens: zero(), orders: zero() });
   return map.get(name);
  };
  for (const event of events) {
   const day = dayKey(event.atMs, tz);
   if (!inWindow.has(day)) continue;
   const bucket = event.type === 'discovery-view' ? totals.views
    : event.type === 'menu-open' ? totals.opens : totals.orders;
   add(bucket, event.source);
   add(byDay.get(day)[event.type === 'discovery-view' ? 'views'
    : event.type === 'menu-open' ? 'opens' : 'orders'], event.source);
   add(cutBucket(dayparts, cutName(event.daypart))[event.type === 'discovery-view' ? 'views'
    : event.type === 'menu-open' ? 'opens' : 'orders'], event.source);
   add(cutBucket(cuisines, cutName(event.cuisine))[event.type === 'discovery-view' ? 'views'
    : event.type === 'menu-open' ? 'opens' : 'orders'], event.source);
   if (event.deviceId) devices.add(event.deviceId);
   if (event.type === 'order') {
    if (event.phoneHash) {
     const guest = guests.get(event.phoneHash) || { phoneHash: event.phoneHash, orders: 0, firstAtMs: event.atMs, lastAtMs: event.atMs };
     guest.orders += 1;
     guest.firstAtMs = Math.min(guest.firstAtMs, event.atMs);
     guest.lastAtMs = Math.max(guest.lastAtMs, event.atMs);
     guests.set(event.phoneHash, guest);
    }
    const dayOrders = ordersByDay.get(day) || [];
    dayOrders.push(event);
    ordersByDay.set(day, dayOrders);
   }
  }
  const guestList = [...guests.values()].sort((a, b) => b.orders - a.orders || b.lastAtMs - a.lastAtMs);
  const repeat = guestList.filter((guest) => guest.orders >= 2);
  const byDaypart = [...dayparts.entries()].map(([name, bucket]) => ({ daypartId: name === NONE ? null : name, name, ...bucket }))
   .sort((a, b) => (b.orders.total - a.orders.total) || (b.views.total - a.views.total) || (a.name < b.name ? -1 : 1));
  const byCuisine = [...cuisines.entries()].map(([name, bucket]) => ({ cuisine: name === NONE ? null : name, name, ...bucket }))
   .sort((a, b) => (b.orders.total - a.orders.total) || (b.views.total - a.views.total) || (a.name < b.name ? -1 : 1));
  return {
   days, tz, from: window[0], to: window[window.length - 1],
   totals,
   conversion: {
    viewToOpen: rate(totals.opens.total, totals.views.total),
    openToOrder: rate(totals.orders.total, totals.opens.total),
    viewToOrder: rate(totals.orders.total, totals.views.total),
   },
   byDay: window.map((day) => byDay.get(day)),
   byDaypart,
   byCuisine,
   repeat: {
    guests: guestList.length,
    repeatGuests: repeat.length,
    repeatRate: rate(repeat.length, guestList.length),
    repeatOrders: repeat.reduce((sum, guest) => sum + guest.orders, 0),
    top: guestList.slice(0, MAX_GUESTS).map((guest) => ({
     phoneHash: guest.phoneHash, orders: guest.orders,
     firstAtMs: guest.firstAtMs, lastAtMs: guest.lastAtMs,
    })),
   },
   devices: devices.size,
   eventCount: events.filter((event) => inWindow.has(dayKey(event.atMs, tz))).length,
   hasRawPhone: events.some((event) => Object.prototype.hasOwnProperty.call(event, 'phone')),
  };
}

const api = {
 TYPES, SOURCES, NONE, MAX_EVENTS, dayKey, phoneHashInput, cleanEvent, clean,
 eventsFromOrders, build, rate,
};
if (isNode) module.exports = api;
root.MenuPlatformFunnel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
