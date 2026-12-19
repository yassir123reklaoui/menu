// Tables as objects, not labels. Round 23: a table has a label, a seat count, a
// zone and a state (free, seated, reserved), and a party can be sat onto it.
// The old comma-separated label list migrates in place, so an owner who never
// opens this panel keeps exactly the tables they had.
(function (root) {
 const VERSION = 1, STATES = ['free', 'seated', 'reserved'];
 const MAX_SEATS = 40, MAX_TABLES = 200;
 const text = (value) => String(value === undefined || value === null ? '' : value).trim();
 function idFor(label, taken) {
  const base = text(label).toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, '-').replace(/^-+|-+$/g, '') || 'table';
  let id = base, n = 2;
  while (taken.has(id)) { id = base + '-' + n; n += 1; }
  return id;
 }
 function make(label, opts) {
  const o = opts || {};
  const seats = Math.round(Number(o.seats));
  return {
   id: text(o.id) || idFor(label, new Set()),
   label: text(label).slice(0, 12),
   seats: Number.isFinite(seats) && seats > 0 ? Math.min(MAX_SEATS, seats) : 4,
   zone: text(o.zone).slice(0, 16),
   state: STATES.includes(o.state) ? o.state : 'free',
   partySize: Number.isFinite(Number(o.partySize)) ? Math.max(0, Math.round(Number(o.partySize))) : 0,
   sinceMs: Number.isFinite(Number(o.sinceMs)) ? Number(o.sinceMs) : null,
  };
 }
 function clean(list) {
  const rows = Array.isArray(list) ? list : [];
  const taken = new Set(), out = [];
  for (const row of rows.slice(0, MAX_TABLES)) {
   if (!row) continue;
   const table = make(row.label, row);
   if (!table.label || taken.has(table.id)) continue;
   taken.add(table.id); out.push(table);
  }
  return out;
 }
 // The comma list round 2 shipped: each label becomes a four-seat table.
 function migrate(labels) {
  const list = Array.isArray(labels) ? labels : String(labels || '').split(',');
  return clean(list.map((label) => ({ label })).filter((row) => row.label));
 }
 function byId(list, id) { return clean(list).find((table) => table.id === id) || null; }
 function setState(list, id, state, opts) {
  if (!STATES.includes(state)) return clean(list);
  const o = opts || {};
  return clean(list).map((table) => {
   if (table.id !== id) return table;
   const next = { ...table, state, partySize: 0, sinceMs: null };
   if (state !== 'free') {
    next.partySize = Math.max(0, Math.round(Number(o.partySize) || 0));
    next.sinceMs = Number.isFinite(Number(o.atMs)) ? Number(o.atMs) : Date.now();
   }
   return next;
  });
 }
 // Seating is refused, not forced: a party bigger than the table or a table
 // already taken stays where it is and says why. A reserved table is held for a
 // booking, so a walk-in is refused too unless the caller is seating that very
 // reservation and says so with `override`.
 function seat(list, id, opts) {
  const o = opts || {}, table = byId(list, id);
  if (!table) return { ok: false, reason: 'missing', tables: clean(list) };
  if (table.state === 'seated') return { ok: false, reason: 'taken', tables: clean(list) };
  if (table.state === 'reserved' && o.override !== true) return { ok: false, reason: 'reserved', tables: clean(list) };
  const partySize = Math.max(1, Math.round(Number(o.partySize) || 1));
  if (partySize > table.seats) return { ok: false, reason: 'too-small', tables: clean(list), seats: table.seats };
  return { ok: true, tables: setState(list, id, 'seated', { partySize, atMs: o.atMs }) };
 }
 function free(list, id) { return setState(list, id, 'free'); }
 function stats(list) {
  const rows = clean(list);
  const counts = { free: 0, seated: 0, reserved: 0 };
  let seats = 0, seatedSeats = 0, guests = 0;
  for (const table of rows) {
   counts[table.state] = (counts[table.state] || 0) + 1;
   seats += table.seats;
   if (table.state === 'seated') { seatedSeats += table.seats; guests += table.partySize; }
  }
  return { total: rows.length, counts, seats, seatedSeats, guests, free: counts.free };
 }
 // The QR link a table carries: the guest page with ?table=<label>.
 function qrLink(baseUrl, table) {
  const base = String(baseUrl || '').split('?')[0];
  return base + '?table=' + encodeURIComponent(text(table && table.label));
 }
 const api = { VERSION, STATES, make, clean, migrate, byId, setState, seat, free, stats, qrLink };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuTables = api;
})(typeof window !== 'undefined' ? window : globalThis);
