// The waitlist (round 25): the queue at the door, measured against the tables
// that are actually free. A party is added with a name and a size, gets a wait
// quoted from the floor, is called when a table opens, and is seated, leaves or
// is marked no-show. The quote is arithmetic on real tables, never a promise.
(function (root) {
 const VERSION = 1;
 const STATES = ['waiting', 'called', 'seated', 'left', 'no-show'];
 const OPEN = ['waiting', 'called'];
 const text = (v) => String(v === undefined || v === null ? '' : v).trim();
 // null is not the epoch (bug 48).
 const at = (v, fallback) => (v === null || v === undefined || v === '' ? fallback
  : (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : fallback));
 function clean(list) {
  const rows = Array.isArray(list) ? list : [];
  const seen = new Set(), out = [];
  for (const row of rows) {
   if (!row || !STATES.includes(row.state)) continue;
   const addedAtMs = at(row.addedAtMs, null);
   if (addedAtMs === null) continue;
   const id = text(row.id) || 'party-' + addedAtMs;
   if (seen.has(id)) continue;
   seen.add(id);
   out.push({
    id, name: text(row.name).slice(0, 40) || '#', partySize: Math.max(1, Math.min(40, Math.round(Number(row.partySize) || 1))),
    phone: text(row.phone).slice(0, 24), note: text(row.note).slice(0, 120),
    state: row.state, addedAtMs, calledAtMs: at(row.calledAtMs, null), seatedAtMs: at(row.seatedAtMs, null),
    closedAtMs: at(row.closedAtMs, null), tableId: text(row.tableId),
    priority: row.priority === true,
   });
  }
  return out;
 }
 // The queue as the door sees it: parties with a reservation flag first, then
 // first come, first served.
 function queue(list) {
  return clean(list).filter((row) => OPEN.includes(row.state))
   .sort((a, b) => (Number(b.priority) - Number(a.priority)) || (a.addedAtMs - b.addedAtMs));
 }
 function add(list, opts) {
  const o = opts || {}, rows = clean(list);
  const name = text(o.name);
  if (!name) return { ok: false, reason: 'no-name', list: rows };
  // A mistyped party is refused, not silently queued as one guest: the size
  // decides which tables can seat it and how long the door quotes.
  const rawSize = o.partySize;
  const partySize = (rawSize === undefined || rawSize === null || rawSize === '')
   ? 1 : Math.round(Number(rawSize));
  if (!Number.isFinite(partySize) || partySize < 1 || partySize > 40) {
   return { ok: false, reason: 'party-size', list: rows };
  }
  const addedAtMs = at(o.atMs, Date.now());
  // An explicit id that is already queued is refused, not silently dropped
  // by the next clean() (bug 47); a generated id is made unique.
  const wantedId = text(o.id);
  if (wantedId && rows.some((row) => row.id === wantedId)) {
   return { ok: false, reason: 'duplicate-id', list: rows };
  }
  let generatedId = 'party-' + addedAtMs + '-' + (rows.length + 1);
  let suffix = 2;
  while (!wantedId && rows.some((row) => row.id === generatedId)) {
   generatedId = 'party-' + addedAtMs + '-' + (rows.length + suffix);
   suffix += 1;
  }
  const entry = { id: wantedId || generatedId, name: name.slice(0, 40),
   partySize,
   phone: text(o.phone), note: text(o.note), state: 'waiting', addedAtMs,
   calledAtMs: null, seatedAtMs: null, closedAtMs: null, tableId: '', priority: o.priority === true };
  return { ok: true, entry, list: [...rows, entry] };
 }
 // What the door can honestly say: how many tables fit this party right now,
 // how many parties are ahead, and a wait from the owner's own turn time.
 function quote(list, tablesModule, tables, opts) {
  const o = opts || {}, partySize = Math.max(1, Math.round(Number(o.partySize) || 1));
  const turnMinutes = Math.max(5, Math.round(Number(o.turnMinutes) || 45));
  const floor = tablesModule && tablesModule.clean ? tablesModule.clean(tables) : [];
  const fittingTables = floor.filter((table) => table.seats >= partySize);
  const fitting = fittingTables.length;
  // Everyone still in the queue is ahead — called parties included (bug
  // 47) — except parties no fitting table could ever seat, who are not
  // competing for this party's tables. A priority party only queues
  // behind other priority parties.
  const queued = queue(list).filter((row) => fittingTables.some((t) => t.seats >= row.partySize)
   || row.partySize <= partySize);
  const aheadRows = o.priority === true ? queued.filter((row) => row.priority) : queued;
  const ahead = aheadRows.length;
  const called = aheadRows.filter((row) => row.state === 'called').length;
  // Free fitting tables seat the queue first, smallest fit first; only a
  // table left over after that seats the new party now (bug 47).
  const free = fittingTables.filter((table) => table.state === 'free')
   .sort((a, b) => a.seats - b.seats);
  const remaining = free.slice();
  let seatedFromFree = 0;
  for (const row of aheadRows) {
   const index = remaining.findIndex((table) => table.seats >= row.partySize);
   if (index === -1) break;
   remaining.splice(index, 1);
   seatedFromFree += 1;
   if (!remaining.length) break;
  }
  const freeSeats = remaining.reduce((n, table) => n + table.seats, 0);
  if (remaining.length) {
   return { ok: true, waitMinutes: 0, ahead, called,
    freeTables: remaining.map((t) => t.id), freeSeats, fits: true, fitting };
  }
  if (!fitting) {
   return { ok: true, waitMinutes: turnMinutes, ahead, called,
    freeTables: [], freeSeats: 0, fits: false, fitting };
  }
  // Queue position spread over the fitting tables: with a free table the
  // first round seats now, otherwise it seats after one turn. Two ahead,
  // one occupied table, 30-minute turns: 60. One ahead, one free table:
  // the party ahead takes it and the new party waits one turn.
  const stillAhead = ahead - seatedFromFree;
  const turns = free.length
   ? Math.ceil((stillAhead + 1) / fitting)
   : Math.max(1, Math.ceil(ahead / fitting));
  const waitMinutes = turns * turnMinutes;
  return { ok: true, waitMinutes, ahead, called, freeTables: [], freeSeats, fits: true, fitting };
 }
 // Moving a party: only legal edges, and seating takes a table.
 const LEGAL = { waiting: ['called', 'seated', 'left', 'no-show'], called: ['seated', 'left', 'no-show'],
  seated: [], left: [], 'no-show': [] };
 function move(list, id, next, opts) {
  const o = opts || {}, rows = clean(list);
  const row = rows.find((entry) => entry.id === id);
  if (!row) return { ok: false, reason: 'missing', list: rows };
  if (!(LEGAL[row.state] || []).includes(next)) return { ok: false, reason: 'illegal', list: rows, from: row.state };
  const when = at(o.atMs, Date.now());
  if (next === 'seated' && !text(o.tableId)) return { ok: false, reason: 'no-table', list: rows };
  // With the floor passed in, seating checks the table (bug 19) instead of
  // marking the party seated onto a taken or too-small table.
  if (next === 'seated' && o.tablesModule && o.tables) {
   const table = o.tablesModule.byId(o.tables, text(o.tableId));
   if (!table) return { ok: false, reason: 'no-table', list: rows };
   if (table.state === 'seated') return { ok: false, reason: 'taken', list: rows };
   if (table.seats < row.partySize) return { ok: false, reason: 'too-small', list: rows, seats: table.seats };
  }
  return {
   ok: true,
   list: rows.map((entry) => (entry.id !== id ? entry : {
    ...entry, state: next, tableId: next === 'seated' ? text(o.tableId) : entry.tableId,
    calledAtMs: next === 'called' ? when : entry.calledAtMs,
    seatedAtMs: next === 'seated' ? when : entry.seatedAtMs,
    closedAtMs: ['left', 'no-show'].includes(next) ? when : entry.closedAtMs,
   })),
  };
 }
 // How the door did today: how many were seated, the average wait between
 // arriving and sitting, and the longest wait still standing.
 // Seat a party atomically (bug 19): the table must actually seat before
 // the party leaves the queue; on refusal both lists are unchanged.
 function seatParty(tablesModule, tables, list, id, tableId, opts) {
  const o = opts || {}, rows = clean(list);
  const row = rows.find((entry) => entry.id === id);
  const unchanged = { ok: false, list: rows, tables: tablesModule.clean(tables) };
  if (!row) return { ...unchanged, reason: 'missing' };
  if (!text(tableId)) return { ...unchanged, reason: 'no-table' };
  const sat = tablesModule.seat(tables, tableId,
   { partySize: row.partySize, atMs: o.atMs, override: o.override === true });
  if (!sat.ok) return { ...unchanged, reason: sat.reason, seats: sat.seats };
  const moved = move(rows, id, 'seated', { tableId, atMs: o.atMs });
  if (!moved.ok) return { ...unchanged, reason: moved.reason, from: moved.from };
  return { ok: true, list: moved.list, tables: sat.tables };
 }
 function stats(list, nowMs) {
  const rows = clean(list), now = at(nowMs, Date.now());
  const seated = rows.filter((row) => row.state === 'seated' && row.seatedAtMs !== null);
  const waits = seated.map((row) => Math.max(0, Math.round((row.seatedAtMs - row.addedAtMs) / 60000)));
  const waiting = rows.filter((row) => row.state === 'waiting');
  const standing = waiting.map((row) => Math.max(0, Math.round((now - row.addedAtMs) / 60000)));
  return {
   waiting: waiting.length, called: rows.filter((row) => row.state === 'called').length,
   seated: seated.length, left: rows.filter((row) => row.state === 'left').length,
   noShow: rows.filter((row) => row.state === 'no-show').length,
   averageWaitMinutes: waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : null,
   longestWaitMinutes: standing.length ? Math.max(...standing) : null,
   guestsWaiting: waiting.reduce((n, row) => n + row.partySize, 0),
  };
 }
 const api = { VERSION, STATES, OPEN, LEGAL, clean, queue, add, quote, move, seatParty, stats };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuWaitlist = api;
})(typeof window !== 'undefined' ? window : globalThis);
