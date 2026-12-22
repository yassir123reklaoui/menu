// Reservations as a workflow. Round 23: a booking has a state (requested,
// confirmed, declined, seated, cancelled, no-show), real availability measured
// against table capacity, and a table it is assigned to. A booking that came in
// over WhatsApp is a `requested` row until the owner confirms or declines it.
(function (root) {
 const VERSION = 1, STATES = ['requested', 'confirmed', 'seated', 'declined', 'cancelled', 'no-show'];
 const LEGAL = {
  requested: ['confirmed', 'declined', 'cancelled'],
  confirmed: ['seated', 'cancelled', 'no-show'],
  seated: ['cancelled'],
  declined: [], cancelled: [], 'no-show': [],
 };
 const text = (v) => String(v === undefined || v === null ? '' : v).trim();
 // null is not the epoch (bug 48).
 const atOf = (v) => (v === null || v === undefined || v === '' ? null
  : (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null));
 // A clash window is at least a quarter hour (bug 50): a negative window
 // used to switch the clash check off and double-assign the table.
 const windowMsOf = (minutes) => {
  const n = Number(minutes);
  return (Number.isFinite(n) && n > 0 ? Math.max(15, Math.min(720, n)) : 90) * 60000;
 };
 function clean(list) {
  const rows = Array.isArray(list) ? list : [];
  const seen = new Set(), out = [];
  for (const row of rows) {
   if (!row || !STATES.includes(row.state)) continue;
   const atMs = atOf(row.atMs);
   if (atMs === null) continue;
   const id = text(row.id) || 'res-' + atMs;
   // One row per id (bug 50): a transition must never move two bookings.
   if (seen.has(id)) continue;
   seen.add(id);
   out.push({
    id,
    atMs,
    partySize: Math.max(1, Math.min(40, Math.round(Number(row.partySize) || 1))),
    name: text(row.name).slice(0, 40),
    phone: text(row.phone).slice(0, 24),
    note: text(row.note).slice(0, 200),
    state: row.state,
    tableId: text(row.tableId) || '',
    createdAtMs: atOf(row.createdAtMs) === null ? atMs : atOf(row.createdAtMs),
    sourceBookingId: text(row.sourceBookingId) || '',
    source: text(row.source) || '',
   });
  }
  return out;
 }
 // Guest bookings and floor reservations are one workflow (bug 16): a
 // booking from the guest page becomes a floor reservation, keyed by its
 // booking id so re-merging never duplicates it and never downgrades a
 // floor state the owner already advanced (seated stays seated).
 const BOOKING_STATES = { pending: 'requested', requested: 'requested',
  confirmed: 'confirmed', declined: 'declined', cancelled: 'cancelled' };
 function fromBooking(booking) {
  if (!booking || typeof booking !== 'object') return null;
  const atMs = atOf(booking.atMs);
  const bookingId = text(booking.id);
  if (atMs === null || !bookingId) return null;
  return {
   id: 'booking:' + bookingId,
   sourceBookingId: bookingId,
   source: 'guest-booking',
   atMs,
   partySize: Math.max(1, Math.min(40,
    Math.round(Number(booking.partySize !== undefined ? booking.partySize : booking.party) || 1))),
   name: text(booking.name).slice(0, 40),
   phone: text(booking.phone).slice(0, 24),
   note: text(booking.note).slice(0, 200),
   state: BOOKING_STATES[text(booking.status || booking.state).toLowerCase()] || 'requested',
   tableId: '',
   createdAtMs: atOf(booking.createdAtMs) === null ? atMs : atOf(booking.createdAtMs),
  };
 }
 function mergeBookings(reservations, bookings) {
  const rows = clean(reservations);
  const byBooking = new Map();
  rows.forEach((row, index) => {
   if (row.sourceBookingId) byBooking.set(row.sourceBookingId, index);
   if (row.id.indexOf('booking:') === 0) byBooking.set(row.id.slice(8), index);
  });
  let added = 0, updated = 0;
  for (const booking of Array.isArray(bookings) ? bookings : []) {
   const incoming = fromBooking(booking);
   if (!incoming) continue;
   const index = byBooking.get(incoming.sourceBookingId);
   if (index === undefined) {
    byBooking.set(incoming.sourceBookingId, rows.length);
    rows.push(incoming);
    added += 1;
    continue;
   }
   const current = rows[index];
   // Floor progress wins over the booking log's older word, except a
   // decline/cancel, which closes a booking that is not already seated.
   let state = current.state;
   if (current.state !== 'seated') {
    if (incoming.state === 'declined' || incoming.state === 'cancelled') state = incoming.state;
    else if (incoming.state === 'confirmed' && current.state === 'requested') state = 'confirmed';
   }
   rows[index] = { ...current, atMs: incoming.atMs, partySize: incoming.partySize,
    name: incoming.name || current.name, phone: incoming.phone || current.phone,
    note: incoming.note || current.note, state,
    sourceBookingId: incoming.sourceBookingId, source: current.source || incoming.source };
   updated += 1;
  }
  return { reservations: clean(rows), added, updated };
 }
 // A booking that is closed (declined, cancelled, no-show) is history: it takes
 // no table, and a seated booking is already at one.
 const OPEN_FOR_TABLE = ['requested', 'confirmed'];
 function transition(list, id, next, opts) {
  const o = opts || {}, rows = clean(list);
  const row = rows.find((entry) => entry.id === id);
  if (!row) return { ok: false, reason: 'missing', reservations: rows };
  if (!(LEGAL[row.state] || []).includes(next)) return { ok: false, reason: 'illegal', reservations: rows, from: row.state };
  // Seating means a table is taken: a booking with no table has nowhere to sit,
  // and saying it is seated would leave the floor and the booking disagreeing.
  if (next === 'seated' && !row.tableId) return { ok: false, reason: 'no-table', reservations: rows };
  // When the caller passes the floor, seating checks the table itself
  // (bug 19): a seated/too-small/missing table refuses the transition
  // instead of the booking claiming a seat the floor never gave it.
  if (next === 'seated' && o.tablesModule && o.tables) {
   const table = o.tablesModule.byId(o.tables, row.tableId);
   if (!table) return { ok: false, reason: 'no-table', reservations: rows };
   if (table.state === 'seated') return { ok: false, reason: 'taken', reservations: rows };
   if (table.state === 'reserved' && o.override !== true) {
    return { ok: false, reason: 'reserved', reservations: rows };
   }
   if (table.seats < row.partySize) {
    return { ok: false, reason: 'too-small', reservations: rows, seats: table.seats };
   }
  }
  return {
   ok: true,
   reservations: rows.map((entry) => (entry.id === id ? { ...entry, state: next } : entry)),
  };
 }
 // Which tables are still free at a time, counting confirmed and seated
 // bookings (a request does not hold a table) and the table's own state.
 function tablesFreeAt(tablesModule, tables, reservations, atMs, windowMinutes) {
  if (atOf(atMs) === null) return [];
  const windowMs = windowMsOf(windowMinutes);
  const held = new Set();
  for (const row of clean(reservations)) {
   if (!['confirmed', 'seated'].includes(row.state)) continue;
   if (!row.tableId) continue;
   if (Math.abs(row.atMs - atMs) < windowMs) held.add(row.tableId);
  }
  const rows = tablesModule.clean(tables);
  return rows.filter((table) => !held.has(table.id) && table.state !== 'seated');
 }
 // Availability for a party: slots on a grid, each with the tables that fit.
 function availability(opts) {
  const o = opts || {};
  const tables = o.tablesModule.clean(o.tables || []);
  const from = Number(o.fromMs), to = Number(o.toMs);
  const step = Math.max(15, Math.min(720, Number(o.stepMinutes) || 30)) * 60000;
  const partySize = Math.max(1, Math.round(Number(o.partySize) || 1));
  const windowMinutes = Number(o.windowMinutes) || 90;
  const slots = [];
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return slots;
  for (let at = from; at < to; at += step) {
   const freeTables = tablesFreeAt(o.tablesModule, tables, o.reservations, at, windowMinutes)
    .filter((table) => table.seats >= partySize);
   if (freeTables.length) slots.push({ atMs: at, tables: freeTables.map((table) => table.id), seats: freeTables.reduce((n, t) => n + t.seats, 0) });
  }
  return slots;
 }
 // Assigning a table checks the seat count and that nothing else holds it.
 function assignTable(tablesModule, tables, reservations, bookingId, tableId, opts) {
  const o = opts || {}, rows = clean(reservations);
  const row = rows.find((entry) => entry.id === bookingId);
  if (!row) return { ok: false, reason: 'missing', reservations: rows };
  if (!OPEN_FOR_TABLE.includes(row.state)) return { ok: false, reason: 'closed', reservations: rows, state: row.state };
  const table = tablesModule.byId(tables, tableId);
  if (!table) return { ok: false, reason: 'no-table', reservations: rows };
  if (table.seats < row.partySize) return { ok: false, reason: 'too-small', reservations: rows, seats: table.seats };
  // A table with a party on it is not assignable (bug 19).
  if (table.state === 'seated') return { ok: false, reason: 'taken', reservations: rows };
  const clash = rows.find((entry) => entry.id !== bookingId && entry.tableId === tableId
   && ['confirmed', 'seated'].includes(entry.state)
   && Math.abs(entry.atMs - row.atMs) < windowMsOf(o.windowMinutes));
  if (clash) return { ok: false, reason: 'clash', reservations: rows, withId: clash.id };
  return { ok: true, reservations: rows.map((entry) => (entry.id === bookingId ? { ...entry, tableId } : entry)) };
 }
 function upcoming(list, nowMs, limit) {
  const now = atOf(nowMs) === null ? Date.now() : atOf(nowMs);
  return clean(list).filter((row) => ['requested', 'confirmed'].includes(row.state) && row.atMs >= now - 3600000)
   .sort((a, b) => a.atMs - b.atMs).slice(0, limit || 50);
 }
 // Seat a reservation atomically (bug 19): the table is taken first, and
 // only a table that actually seated lets the booking become seated. On
 // any refusal both lists come back unchanged.
 function seatReservation(tablesModule, tables, reservations, bookingId, opts) {
  const o = opts || {}, rows = clean(reservations);
  const row = rows.find((entry) => entry.id === bookingId);
  const unchanged = { ok: false, reservations: rows, tables: tablesModule.clean(tables) };
  if (!row) return { ...unchanged, reason: 'missing' };
  if (!row.tableId) return { ...unchanged, reason: 'no-table' };
  const sat = tablesModule.seat(tables, row.tableId,
   { partySize: row.partySize, atMs: o.atMs, override: o.override === true });
  if (!sat.ok) return { ...unchanged, reason: sat.reason, seats: sat.seats };
  const moved = transition(rows, bookingId, 'seated');
  if (!moved.ok) return { ...unchanged, reason: moved.reason, from: moved.from };
  return { ok: true, reservations: moved.reservations, tables: sat.tables };
 }
 const api = { VERSION, STATES, LEGAL, OPEN_FOR_TABLE, clean, transition, availability, tablesFreeAt, assignTable, upcoming, fromBooking, mergeBookings, seatReservation, windowMsOf };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuReservations = api;
})(typeof window !== 'undefined' ? window : globalThis);
