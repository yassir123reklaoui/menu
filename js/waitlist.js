// The waitlist (round 25): the queue at the door, measured against the tables
// that are actually free. A party is added with a name and a size, gets a wait
// quoted from the floor, is called when a table opens, and is seated, leaves or
// is marked no-show. The quote is arithmetic on real tables, never a promise.
(function (root) {
 const VERSION = 1;
 const STATES = ['waiting', 'called', 'seated', 'left', 'no-show'];
 const OPEN = ['waiting', 'called'];
 const text = (v) => String(v === undefined || v === null ? '' : v).trim();
 const at = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
 function clean(list) {
  const rows = Array.isArray(list) ? list : [];
  const seen = new Set(), out = [];
  for (const row of rows) {
   if (!row || !STATES.includes(row.state)) continue;
   const addedAtMs = Number(row.addedAtMs);
   if (!Number.isFinite(addedAtMs)) continue;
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
  const entry = { id: text(o.id) || 'party-' + addedAtMs + '-' + (rows.length + 1), name: name.slice(0, 40),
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
  const rows = clean(list);
  const ahead = rows.filter((row) => row.state === 'waiting').length;
  const floor = tablesModule && tablesModule.clean ? tablesModule.clean(tables) : [];
  const free = floor.filter((table) => table.state === 'free' && table.seats >= partySize);
  const freeSeats = free.reduce((n, table) => n + table.seats, 0);
  if (free.length) return { ok: true, waitMinutes: 0, ahead, freeTables: free.map((t) => t.id), freeSeats, fits: true };
  // No table fits now: the wait is the parties ahead spread over the tables
  // that could fit them once they turn.
  const fitting = floor.filter((table) => table.seats >= partySize).length;
  const waitMinutes = ahead === 0 ? turnMinutes : Math.ceil((ahead * turnMinutes) / Math.max(1, fitting));
  return { ok: true, waitMinutes, ahead, freeTables: [], freeSeats, fits: fitting > 0, fitting };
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
 const api = { VERSION, STATES, OPEN, LEGAL, clean, queue, add, quote, move, stats };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuWaitlist = api;
})(typeof window !== 'undefined' ? window : globalThis);
