// Inbox: one list over the three things a restaurant receives — orders,
// bookings and service requests — with unread counts, kind filters and the
// daypart each one landed in.
//
// The three logs stay where they are (orders.js, bookings.js, service.js own
// their storage and their caps); this module only merges their records into one
// shape the console can render, and keeps the read marker. Pure: the clock, the
// timezone and the "seen" map arrive as arguments.
//
// Rules, stated once:
// - One item per record, newest first. Two records at the same millisecond keep
//   the order orders -> bookings -> service, so the list is deterministic.
// - Unread is a marker comparison, not a separate log: an item is unread when
//   its id is absent from `seen`, or when the record changed after it was seen
//   (a status move re-opens it, because the owner has something new to look at).
// - A daypart tag is the window that was active when the record was created, in
//   the restaurant's timezone. No dayparts means no tag, not a guessed one.
// - Staff see the same three kinds; nothing here reads the menu, prices or costs.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const dayparts = isNode ? require('./dayparts.js') : root.MenuDayparts;

 const KINDS = Object.freeze(['order', 'booking', 'service']);
 const KIND_ORDER = { order: 0, booking: 1, service: 2 };
 const SEEN_CAP = 300;
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const text = (value) => (typeof value === 'string' ? value.trim() : '');

 function dayKeyOf(ms, tz) {
  try {
   const parts = hours.localParts(tz || 'UTC', ms);
   return parts.year + '-' + String(parts.month).padStart(2, '0') + '-' + String(parts.day).padStart(2, '0');
  } catch (e) {
   const date = new Date(ms);
   return date.getUTCFullYear() + '-' + String(date.getUTCMonth() + 1).padStart(2, '0') + '-' + String(date.getUTCDate()).padStart(2, '0');
  }
 }
 function minutesOf(ms, tz) {
  try { return hours.localParts(tz || 'UTC', ms).minutes; } catch (e) {
   const date = new Date(ms);
   return date.getUTCHours() * 60 + date.getUTCMinutes();
  }
 }
 function daypartAt(daypartsList, atMs, tz, lang) {
  const active = dayparts.activeAt(daypartsList, { dayKey: dayKeyOf(atMs, tz), minutes: minutesOf(atMs, tz) });
  if (!active) return null;
  return { id: active.id, name: dayparts.nameOf(active, lang || 'en') };
 }
 // The kitchen status of an order, read from its history (status.js owns the
 // transitions; this is only the last step for the list's subtitle).
 function orderStatus(order) {
  const history = list(order && order.statusHistory);
  const last = history.length ? history[history.length - 1] : null;
  if (last && text(last.status)) return last.status;
  return 'new';
 }
 function orderTotal(order) {
  return Number.isInteger(order && order.totalMinor) ? order.totalMinor : 0;
 }
 function orderLines(order) {
  const lines = list(order && order.lines);
  const count = lines.reduce((sum, line) => sum + (Number.isInteger(line && line.qty) ? line.qty : 0), 0);
  const names = lines.slice(0, 3).map((line) => (line && line.name ? line.qty + '× ' + line.name : '')).filter(Boolean);
  return { count, summary: names.join(', ') + (lines.length > 3 ? ' +' + (lines.length - 3) : '') };
 }
 function itemFromOrder(order, ctx) {
  const atMs = Number.isFinite(order.atMs) ? order.atMs : (Number.isFinite(order.createdAtMs) ? order.createdAtMs : 0);
  const history = list(order && order.statusHistory);
  const last = history.length ? history[history.length - 1] : null;
  // A status move is the moment the owner has something new to look at, so it
  // is the record's "changed at", not the time the order was placed.
  const updatedAtMs = last && Number.isFinite(last.atMs) && last.atMs > atMs ? last.atMs : atMs;
  const lines = orderLines(order);
  return {
   id: 'order:' + order.id, kind: 'order', ref: order.id, atMs,
   title: text(order.table) ? (ctx.tableLabel || 'Table') + ' ' + text(order.table) : (text(order.guestName) || ctx.orderLabel || 'Order'),
   subtitle: lines.summary, count: lines.count,
   status: orderStatus(order), totalMinor: orderTotal(order), currency: text(order.currency) || ctx.currency,
   profileId: text(order.profileId), daypart: ctx.daypartFor(atMs), updatedAtMs,
  };
 }
 function itemFromBooking(booking, ctx) {
  const atMs = Number.isFinite(booking.createdAtMs) ? booking.createdAtMs : (Number.isFinite(booking.atMs) ? booking.atMs : 0);
  return {
   id: 'booking:' + booking.id, kind: 'booking', ref: booking.id, atMs,
   title: text(booking.name) || ctx.bookingLabel || 'Booking',
   // The booking's own time is rendered by the view in the restaurant's
   // timezone; a raw millisecond stamp in the subtitle was unreadable.
   subtitle: Number.isInteger(booking.party) ? booking.party + ' ' + (ctx.peopleLabel || 'people') : '',
   count: Number.isInteger(booking.party) ? booking.party : 0,
   status: text(booking.status) || 'pending', totalMinor: null, currency: '',
   profileId: text(booking.profileId), daypart: ctx.daypartFor(atMs), updatedAtMs: atMs,
  };
 }
 function itemFromService(request, ctx) {
  const atMs = Number.isFinite(request.createdAtMs) ? request.createdAtMs : 0;
  return {
   id: 'service:' + request.id, kind: 'service', ref: request.id, atMs,
   title: (ctx.tableLabel || 'Table') + ' ' + (text(request.table) || '—'),
   subtitle: text(request.kind) || 'waiter',
   count: 1, status: text(request.status) || 'waiting', totalMinor: null, currency: '',
   profileId: text(request.profileId), daypart: ctx.daypartFor(atMs), updatedAtMs: atMs,
  };
 }
 // build({orders, bookings, service, dayparts, profileId, nowMs, tz, lang, seen})
 // -> {items, counts}
 function build(input) {
  const given = input || {};
  const tz = text(given.tz) || 'Africa/Casablanca';
  const lang = text(given.lang) || 'en';
  const daypartsList = list(given.dayparts);
  const cache = new Map();
  const daypartFor = (atMs) => {
   if (!daypartsList.length || !Number.isFinite(atMs)) return null;
   const key = String(atMs);
   if (!cache.has(key)) cache.set(key, daypartAt(daypartsList, atMs, tz, lang));
   return cache.get(key);
  };
  const ctx = { tz, lang, daypartFor, currency: text(given.currency) || 'MAD',
   tableLabel: given.tableLabel, orderLabel: given.orderLabel, bookingLabel: given.bookingLabel, peopleLabel: given.peopleLabel };
  const profileId = text(given.profileId);
  const belongs = (record) => !profileId || !record.profileId || record.profileId === profileId;
  const items = [];
  for (const order of list(given.orders)) if (object(order) && text(order.id) && belongs(order)) items.push(itemFromOrder(order, ctx));
  for (const booking of list(given.bookings)) if (object(booking) && text(booking.id) && belongs(booking)) items.push(itemFromBooking(booking, ctx));
  for (const request of list(given.service)) if (object(request) && text(request.id) && belongs(request)) items.push(itemFromService(request, ctx));
  const seen = object(given.seen) || {};
  for (const item of items) {
   const marker = seen[item.id];
   item.unread = !Number.isInteger(marker) || item.updatedAtMs > marker;
  }
  items.sort((a, b) => b.atMs - a.atMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.id < b.id ? -1 : 1));
  return { items, counts: counts(items) };
 }
 function counts(items) {
  const out = { all: 0, unread: 0, order: 0, booking: 0, service: 0 };
  for (const item of list(items)) {
   out.all += 1;
   if (item.unread) out.unread += 1;
   if (Object.prototype.hasOwnProperty.call(out, item.kind)) out[item.kind] += 1;
  }
  return out;
 }
 // filter(items, {kind, unreadOnly, daypartId, query})
 function filter(items, opts) {
  const given = opts || {};
  const kind = given.kind && given.kind !== 'all' ? given.kind : '';
  const query = text(given.query).toLowerCase();
  return list(items).filter((item) => {
   if (kind && item.kind !== kind) return false;
   if (given.unreadOnly && !item.unread) return false;
   if (given.daypartId && (!item.daypart || item.daypart.id !== given.daypartId)) return false;
   if (query && (item.title + ' ' + item.subtitle).toLowerCase().indexOf(query) === -1) return false;
   return true;
  });
 }
 // markSeen(items, seen, atMs) -> a new marker map with every listed item read.
 // The map is capped so a long-lived device cannot grow it without bound: the
 // oldest ids are dropped, which at worst re-opens a very old item.
 function markSeen(items, seen, atMs) {
  const nowMs = Number.isFinite(atMs) ? atMs : Date.now();
  const next = { ...(object(seen) || {}) };
  for (const item of list(items)) next[item.id] = nowMs;
  const ids = Object.keys(next);
  if (ids.length > SEEN_CAP) {
   ids.sort((a, b) => next[a] - next[b]);
   for (const id of ids.slice(0, ids.length - SEEN_CAP)) delete next[id];
  }
  return next;
 }
 function unreadCount(items) { return list(items).filter((item) => item.unread).length; }
 function kindLabel(kind, labels) {
  const given = labels || {};
  return given[kind] || kind;
 }
 const api = { KINDS, SEEN_CAP, build, counts, filter, markSeen, unreadCount, kindLabel, dayKeyOf, minutesOf, daypartAt, orderStatus };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuInbox = api;
})(typeof window !== 'undefined' ? window : globalThis);
