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
 // Loaded before this module in the console; read lazily as well so a page
 // that orders its scripts differently still resolves tomorrow's opening.
 const closures = isNode ? require('./closures.js') : root.MenuClosures;

 const KINDS = Object.freeze(['order', 'booking', 'service']);
 const KIND_ORDER = { order: 0, booking: 1, service: 2 };
 const SEEN_CAP = 300;
 const META_CAP = 300;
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
  const atMs = Number.isFinite(request.atMs) ? request.atMs : (Number.isFinite(request.createdAtMs) ? request.createdAtMs : 0);
  return {
   id: 'service:' + request.id, kind: 'service', ref: request.id, atMs,
   title: (ctx.tableLabel || 'Table') + ' ' + (text(request.table) || '—'),
   subtitle: text(request.kind) || 'waiter',
   count: 1, status: text(request.state) || text(request.status) || 'waiting', totalMinor: null, currency: '',
   profileId: text(request.profileId), daypart: ctx.daypartFor(atMs), updatedAtMs: Math.max(atMs, request.doneAtMs || 0, request.acknowledgedAtMs || 0),
  };
 }
 // Round 12: the meta sidecar. Assignment, an internal note and a snooze are
 // console state about a record, not part of the record itself (the order log
 // is the guest's receipt), so they live in one map keyed by inbox item id:
 //   meta = { 'order:o1': {assignee, note, noteOwnerOnly, snoozeUntilMs, updatedAtMs} }
 // The mutators below are pure — each returns a new capped map — and `build`
 // is the only place the sidecar meets the items, which is also where an
 // owner-only note is withheld from staff.
 function cleanMetaEntry(entry) {
  if (!object(entry)) return null;
  const clean = {};
  if (text(entry.assignee)) clean.assignee = text(entry.assignee).slice(0, 80);
  if (text(entry.note)) {
   clean.note = text(entry.note).slice(0, 500);
   if (entry.noteOwnerOnly === true) clean.noteOwnerOnly = true;
  }
  if (Number.isFinite(entry.snoozeUntilMs) && entry.snoozeUntilMs > 0) {
   clean.snoozeUntilMs = Math.floor(entry.snoozeUntilMs);
  }
  if (!Object.keys(clean).length) return null;
  if (Number.isFinite(entry.updatedAtMs)) clean.updatedAtMs = Math.floor(entry.updatedAtMs);
  return clean;
 }
 // Capped like the seen map: the least recently touched entries go first, so
 // a long-lived device cannot grow the sidecar without bound.
 function cleanMeta(meta) {
  const given = object(meta) || {};
  const entries = [];
  for (const id of Object.keys(given)) {
   const entry = cleanMetaEntry(given[id]);
   if (entry && text(id)) entries.push([id, entry]);
  }
  if (entries.length > META_CAP) {
   entries.sort((a, b) => (a[1].updatedAtMs || 0) - (b[1].updatedAtMs || 0));
   entries.splice(0, entries.length - META_CAP);
  }
  return Object.fromEntries(entries);
 }
 function withMeta(meta, id, patch, nowMs) {
  const next = cleanMeta(meta);
  const wanted = text(id);
  if (!wanted) return next;
  const merged = { ...(next[wanted] || {}), ...(patch || {}) };
  for (const key of Object.keys(merged)) if (merged[key] === undefined || merged[key] === null || merged[key] === '') delete merged[key];
  const entry = cleanMetaEntry(merged);
  if (entry) {
   entry.updatedAtMs = Number.isFinite(nowMs) ? Math.floor(nowMs) : Date.now();
   // Re-insert so insertion order tracks recency when timestamps tie.
   delete next[wanted];
   next[wanted] = entry;
  } else delete next[wanted];
  return cleanMeta(next);
 }
 function assign(meta, id, assignee, nowMs) {
  return withMeta(meta, id, { assignee: text(assignee) }, nowMs);
 }
 // setNote(meta, id, note, {ownerOnly, nowMs}) — ownerOnly may also be a bare
 // boolean. An empty note clears the note and its owner-only flag together.
 function setNote(meta, id, note, opts) {
  const given = typeof opts === 'boolean' ? { ownerOnly: opts } : (opts || {});
  const ownerOnly = given.ownerOnly === true || given.noteOwnerOnly === true;
  return withMeta(meta, id, {
   note: text(note), noteOwnerOnly: text(note) && ownerOnly ? true : undefined,
  }, given.nowMs);
 }
 // snooze(meta, id, untilMs, nowMs) — a null/0/past-less until clears it.
 function snooze(meta, id, untilMs, nowMs) {
  const until = object(untilMs) ? (untilMs.untilMs ?? untilMs.snoozeUntilMs) : untilMs;
  return withMeta(meta, id, {
   snoozeUntilMs: Number.isFinite(until) && until > 0 ? Math.floor(until) : undefined,
  }, nowMs);
 }
 function clearMeta(meta, id) {
  if (id === undefined || id === null) return {};
  const next = cleanMeta(meta);
  delete next[text(id)];
  return next;
 }
 // build({orders, bookings, service, dayparts, profileId, nowMs, tz, lang, seen, meta, role})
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
  const meta = cleanMeta(given.meta);
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const staff = text(given.role) === 'staff';
  for (const item of items) {
   const marker = seen[item.id];
   const entry = meta[item.id] || {};
   item.assignee = entry.assignee || '';
   item.noteOwnerOnly = entry.noteOwnerOnly === true;
   // An owner-only note is withheld from staff here, at the one place items
   // are built, so no view can leak it by forgetting to check.
   item.note = staff && item.noteOwnerOnly ? '' : (entry.note || '');
   item.snoozeUntilMs = entry.snoozeUntilMs || null;
   item.snoozed = item.snoozeUntilMs !== null && item.snoozeUntilMs > nowMs;
   // A snoozed item is not unread: it asked to be looked at later, so it
   // stays out of the unread count (and the unread filter) until it wakes.
   item.unread = (!Number.isInteger(marker) || item.updatedAtMs > marker) && !item.snoozed;
  }
  items.sort((a, b) => b.atMs - a.atMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.id < b.id ? -1 : 1));
  return { items, counts: counts(items) };
 }
 function counts(items) {
  const out = { all: 0, unread: 0, order: 0, booking: 0, service: 0 };
  for (const item of list(items)) {
   out.all += 1;
   if (item.unread && !item.snoozed) out.unread += 1;
   if (Object.prototype.hasOwnProperty.call(out, item.kind)) out[item.kind] += 1;
  }
  return out;
 }
 // filter(items, {kind, unreadOnly, daypartId, query, assignee, snoozedOnly, hideSnoozed})
 function filter(items, opts) {
  const given = opts || {};
  const kind = given.kind && given.kind !== 'all' ? given.kind : '';
  const query = text(given.query).toLowerCase();
  return list(items).filter((item) => {
   if (kind && item.kind !== kind) return false;
   if (given.unreadOnly && (!item.unread || item.snoozed)) return false;
   if (given.snoozedOnly && !item.snoozed) return false;
   if (given.hideSnoozed && item.snoozed) return false;
   if (given.assignee !== undefined && text(item.assignee) !== text(given.assignee)) return false;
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
 function unreadCount(items) { return list(items).filter((item) => item.unread && !item.snoozed).length; }
 // snoozeOptions(nowMs, tz, restaurant?) -> [{id, label, untilMs, minutes?}]
 // 15 minutes, an hour, and tomorrow's opening. Tomorrow's opening is the
 // first range start on tomorrow's local date, resolved through closures and
 // special hours like every other opening in the app; a closed tomorrow
 // rolls to the next real opening. With no schedule to read, it is tomorrow
 // 09:00 wall-clock in the timezone — an approximation, stated as one: a
 // guess at when the day starts, not a claim about the restaurant.
 function snoozeOptions(nowMs, tz, restaurant) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const given = object(restaurant) && object(restaurant.restaurant) ? restaurant.restaurant : object(restaurant);
  const zone = text(tz) || text(given && given.timezone) || 'Africa/Casablanca';
  let tomorrowOpening = null;
  try {
   const local = hours.localParts(zone, now);
   const closuresApi = closures || root.MenuClosures;
   if (given && closuresApi && closuresApi.hasSchedule(given)) {
    for (let offset = 1; offset <= closuresApi.MAX_LOOKAHEAD_DAYS && tomorrowOpening === null; offset += 1) {
     const date = closuresApi.addDays(local, offset);
     const day = closuresApi.rangesOn(given, date);
     for (const range of day.ranges) {
      const candidate = hours.localToUtc(zone, date.year, date.month, date.day,
       Math.floor(range.start / 60), range.start % 60);
      if (candidate > now && (tomorrowOpening === null || candidate < tomorrowOpening)) tomorrowOpening = candidate;
     }
    }
   }
   if (tomorrowOpening === null) {
    const date = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    tomorrowOpening = hours.localToUtc(zone, date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), 9, 0);
   }
  } catch (e) {
   tomorrowOpening = now + 24 * 60 * 60000;
  }
  return [
   { id: '15m', label: '15 minutes', minutes: 15, untilMs: now + 15 * 60000 },
   { id: '1h', label: '1 hour', minutes: 60, untilMs: now + 60 * 60000 },
   { id: 'tomorrow-opening', label: 'Tomorrow opening', untilMs: tomorrowOpening },
  ];
 }
 // mergePoll(localItems, remoteItems) -> items
 // One list from what this device already shows and what a poll just brought
 // back. Union by id: an item only the device has (placed here, not yet on
 // the server) is kept, never dropped by a poll that has not seen it. For an
 // item both have, the remote record fields win (a status move is news) but
 // local console state — assignee, note, snooze — survives when set locally,
 // because the server does not own it. Newest first, as `build` orders.
 function mergePoll(localItems, remoteItems) {
  const asItems = (value) => (Array.isArray(value) ? value : list(value && value.items));
  const byId = new Map();
  for (const item of asItems(localItems)) {
   if (object(item) && text(item.id)) byId.set(item.id, { ...item });
  }
  for (const item of asItems(remoteItems)) {
   if (!object(item) || !text(item.id)) continue;
   const local = byId.get(item.id);
   if (!local) { byId.set(item.id, { ...item }); continue; }
   const merged = { ...local, ...item };
   if (text(local.assignee)) merged.assignee = local.assignee;
   if (text(local.note)) { merged.note = local.note; merged.noteOwnerOnly = local.noteOwnerOnly === true; }
   if (Number.isFinite(local.snoozeUntilMs)) {
    merged.snoozeUntilMs = local.snoozeUntilMs;
    merged.snoozed = local.snoozed === true;
    if (merged.snoozed) merged.unread = false;
   }
   byId.set(item.id, merged);
  }
  return [...byId.values()].sort((a, b) =>
   (b.atMs || 0) - (a.atMs || 0) ||
   (KIND_ORDER[a.kind] ?? 3) - (KIND_ORDER[b.kind] ?? 3) ||
   (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
 }
 function kindLabel(kind, labels) {
  const given = labels || {};
  return given[kind] || kind;
 }
 const api = {
  KINDS, SEEN_CAP, META_CAP, build, counts, filter, markSeen, unreadCount, kindLabel,
  dayKeyOf, minutesOf, daypartAt, orderStatus,
  cleanMeta, assign, setNote, snooze, clearMeta, snoozeOptions, mergePoll,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuInbox = api;
})(typeof window !== 'undefined' ? window : globalThis);
