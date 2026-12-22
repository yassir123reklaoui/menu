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
 const atOf = (v) => (v === null || v === undefined || v === '' ? null
  : (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null));
 function make(label, opts) {
  const o = opts || {};
  const seatsRaw = Math.round(Number(o.seats));
  const seats = Number.isFinite(seatsRaw) && seatsRaw > 0 ? Math.min(MAX_SEATS, seatsRaw) : 4;
  const state = STATES.includes(o.state) ? o.state : 'free';
  // A party never outnumbers its table (bug 49), a free table has no
  // party, and null is not the epoch (bug 48). Labels keep enough length
  // that two tables differing late in the name stay two tables.
  const partyRaw = o.partySize === null || o.partySize === undefined || o.partySize === ''
   ? 0 : Math.round(Number(o.partySize));
  const partySize = state === 'free' ? 0
   : Math.max(state === 'seated' ? 1 : 0,
     Math.min(seats, Number.isFinite(partyRaw) ? partyRaw : 0));
  return {
   id: text(o.id) || idFor(label, new Set()),
   label: text(label).slice(0, 40),
   seats,
   zone: text(o.zone).slice(0, 16),
   state,
   partySize,
   sinceMs: state === 'free' ? null : atOf(o.sinceMs),
  };
 }
 function clean(list) {
  const rows = Array.isArray(list) ? list : [];
  const taken = new Set(), out = [];
  for (const row of rows.slice(0, MAX_TABLES)) {
   if (!row) continue;
   const table = make(row.label, row);
   if (!table.label) continue;
   // A duplicated label/id is a second table with a unique id, not a row
   // to drop silently (bug 49).
   if (taken.has(table.id)) table.id = idFor(table.id, taken);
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
    const partyRaw = o.partySize === null || o.partySize === undefined || o.partySize === ''
     ? table.partySize : Math.round(Number(o.partySize));
    next.partySize = Math.max(state === 'seated' ? 1 : 0,
     Math.min(table.seats, Number.isFinite(partyRaw) ? partyRaw : 0));
    next.sinceMs = atOf(o.atMs) === null ? Date.now() : atOf(o.atMs);
   }
   return next;
  });
 }
 // Add one table with a stated refusal instead of a silent drop (bug 49).
 function addTable(list, label, opts) {
  const rows = clean(list), o = opts || {};
  if (!text(label)) return { ok: false, reason: 'no-label', tables: rows };
  if (rows.length >= MAX_TABLES) return { ok: false, reason: 'too-many', tables: rows };
  const table = make(label, o);
  if (rows.some((row) => row.id === table.id)) {
   table.id = idFor(table.label, new Set(rows.map((row) => row.id)));
  }
  return { ok: true, table, tables: clean(rows.concat(table)) };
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
  if (o.partySize !== undefined && o.partySize !== null && o.partySize !== ''
   && (!Number.isFinite(Number(o.partySize)) || Math.round(Number(o.partySize)) < 1)) {
   return { ok: false, reason: 'bad-party', tables: clean(list) };
  }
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
 const api = { VERSION, STATES, MAX_SEATS, MAX_TABLES, make, clean, migrate, byId, setState, seat, free, stats, qrLink, addTable };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuTables = api;
})(typeof window !== 'undefined' ? window : globalThis);
