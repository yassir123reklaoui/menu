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
 function clean(list) {
  const rows = Array.isArray(list) ? list : [];
  return rows.filter((row) => row && STATES.includes(row.state) && Number.isFinite(Number(row.atMs)))
   .map((row) => ({
    id: text(row.id) || 'res-' + Number(row.atMs),
    atMs: Number(row.atMs),
    partySize: Math.max(1, Math.min(40, Math.round(Number(row.partySize) || 1))),
    name: text(row.name).slice(0, 40),
    phone: text(row.phone).slice(0, 24),
    note: text(row.note).slice(0, 200),
    state: row.state,
    tableId: text(row.tableId) || '',
    createdAtMs: Number.isFinite(Number(row.createdAtMs)) ? Number(row.createdAtMs) : Number(row.atMs),
   }));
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
  return {
   ok: true,
   reservations: rows.map((entry) => (entry.id === id ? { ...entry, state: next } : entry)),
  };
 }
 // Which tables are still free at a time, counting confirmed and seated
 // bookings (a request does not hold a table) and the table's own state.
 function tablesFreeAt(tablesModule, tables, reservations, atMs, windowMinutes) {
  const windowMs = Math.max(15, Number(windowMinutes) || 90) * 60000;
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
  const step = Math.max(15, Number(o.stepMinutes) || 30) * 60000;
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
  const clash = rows.find((entry) => entry.id !== bookingId && entry.tableId === tableId
   && ['confirmed', 'seated'].includes(entry.state)
   && Math.abs(entry.atMs - row.atMs) < (Number(o.windowMinutes) || 90) * 60000);
  if (clash) return { ok: false, reason: 'clash', reservations: rows, withId: clash.id };
  return { ok: true, reservations: rows.map((entry) => (entry.id === bookingId ? { ...entry, tableId } : entry)) };
 }
 function upcoming(list, nowMs, limit) {
  return clean(list).filter((row) => ['requested', 'confirmed'].includes(row.state) && row.atMs >= nowMs - 3600000)
   .sort((a, b) => a.atMs - b.atMs).slice(0, limit || 50);
 }
 const api = { VERSION, STATES, LEGAL, OPEN_FOR_TABLE, clean, transition, availability, tablesFreeAt, assignTable, upcoming };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuReservations = api;
})(typeof window !== 'undefined' ? window : globalThis);
