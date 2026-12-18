// Service: "call the waiter" / "ask for the bill" requests from the table.
// Pure state machine and selectors; the log follows js/orders.js and
// js/bookings.js — never throws, a corrupt/oversized/hand-deleted log is
// discarded with a notice the owner can acknowledge. The clock and timezone
// arrive as arguments.
//
// A request is { id, kind: 'waiter'|'bill', table, atMs,
// state: 'waiting'|'acknowledged'|'done', profileId? } plus the
// acknowledgedAtMs / doneAtMs stamps transition() maintains. profileId is
// absent (not '') for a single-menu shop, exactly as on order records, so
// profile filtering compares normalised values.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 // Guarded: in the browser MenuStore/MenuHours load before this module, but
 // a missing global must degrade to session memory / Intl day keys, never
 // throw at load time and blank the page.
 const memory = new Map();
 const store = isNode ? require('./store.js') : (root.MenuStore || {
  load: (key, fallback) => (memory.has(key) ? memory.get(key) : fallback),
  save: (key, value) => { memory.set(key, value); return true; },
  remove: (key) => { memory.delete(key); },
 });
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const KEY = 'serviceRequests', MARKER = 'serviceRequestsSeen', CAP_KEY = 'serviceRequestsCap';
 const DEFAULT_CAP = 100, MAX_BYTES = 512 * 1024;
 const KINDS = Object.freeze(['waiter', 'bill']);
 const STATES = Object.freeze(['waiting', 'acknowledged', 'done']);
 const ACTIONS = Object.freeze(['ack', 'done', 'undo']);
 const TABLE_MAX = 24;
 const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
 const pad = (n) => String(n).padStart(2, '0');
 const listOf = (log) => (Array.isArray(log) ? log
  : (log && Array.isArray(log.requests) ? log.requests : []));
 const profileOf = (record) => (record && typeof record.profileId === 'string'
  ? record.profileId : '');
 // One line, bounded: the table label is printed on the owner board and in
 // messages, so newlines and bidi controls must not survive into it.
 function cleanTable(text) {
  return Array.from(String(text === undefined || text === null ? '' : text)
   .replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim())
   .slice(0, TABLE_MAX).join('');
 }
 function dayKey(ms, tz) {
  try {
   const p = hours.localParts(tz || 'UTC', ms);
   return p.year + '-' + pad(p.month) + '-' + pad(p.day);
  } catch (e) { /* no MenuHours, or a bad zone: fall through to Intl */ }
  try {
   const parts = {};
   const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
   });
   for (const part of dtf.formatToParts(new Date(ms))) parts[part.type] = part.value;
   return parts.year + '-' + parts.month + '-' + parts.day;
  } catch (e) { return new Date(ms).toISOString().slice(0, 10); }
 }
 // { ok, problems: [{ field, code }], value: { kind, table } } — the caller
 // localizes the code, as in bookings.validate / guest.check.
 // Codes: kind-invalid, table-required, table-too-long.
 function validate(input) {
  const given = input || {};
  const problems = [];
  if (KINDS.indexOf(given.kind) === -1) problems.push({ field: 'kind', code: 'kind-invalid' });
  const rawTable = String(given.table === undefined || given.table === null ? '' : given.table)
   .replace(/\s+/g, ' ').trim();
  if (!rawTable) problems.push({ field: 'table', code: 'table-required' });
  else if (Array.from(rawTable).length > TABLE_MAX) {
   problems.push({ field: 'table', code: 'table-too-long' });
  }
  return {
   ok: problems.length === 0, problems,
   value: { kind: given.kind, table: cleanTable(given.table) },
  };
 }
 // The stored record, or null when validate() refuses — a request that could
 // never be read back must not poison the log. id/atMs/state may be supplied
 // (imports, tests); state defaults to 'waiting'.
 function create(input, nowMs) {
  const given = input || {};
  const checked = validate(given);
  if (!checked.ok) return null;
  const atMs = Number.isFinite(given.atMs) ? given.atMs
   : (Number.isFinite(nowMs) ? nowMs : Date.now());
  const request = {
   id: typeof given.id === 'string' && given.id ? given.id
    : 's' + atMs.toString(36) + Math.random().toString(36).slice(2, 7),
   kind: checked.value.kind,
   table: checked.value.table,
   atMs,
   state: STATES.indexOf(given.state) !== -1 ? given.state : 'waiting',
   profileId: typeof given.profileId === 'string' && given.profileId
    ? given.profileId : undefined,
  };
  if (Number.isFinite(given.acknowledgedAtMs)) request.acknowledgedAtMs = given.acknowledgedAtMs;
  if (Number.isFinite(given.doneAtMs)) request.doneAtMs = given.doneAtMs;
  return request;
 }
 function validRequest(request) {
  return !!request && typeof request === 'object' &&
   typeof request.id === 'string' && !!request.id &&
   KINDS.indexOf(request.kind) !== -1 &&
   typeof request.table === 'string' && !!request.table.trim() &&
   Array.from(request.table).length <= TABLE_MAX &&
   Number.isFinite(request.atMs) &&
   (request.state === undefined || STATES.indexOf(request.state) !== -1) &&
   (request.profileId === undefined || typeof request.profileId === 'string') &&
   (request.acknowledgedAtMs === undefined || Number.isFinite(request.acknowledgedAtMs)) &&
   (request.doneAtMs === undefined || Number.isFinite(request.doneAtMs));
 }
 // True when an open (not done) request for the same kind + table + profile
 // already exists within windowMs of the candidate (boundary inclusive).
 // A done request never blocks a fresh call — the table may need the waiter
 // again. The candidate itself (same id) is ignored so re-checking a stored
 // request does not match itself.
 function isDuplicate(log, candidate, windowMs) {
  if (!candidate || KINDS.indexOf(candidate.kind) === -1) return false;
  const window = Number.isFinite(windowMs) && windowMs >= 0 ? windowMs : DUPLICATE_WINDOW_MS;
  const atMs = Number.isFinite(candidate.atMs) ? candidate.atMs : Date.now();
  const table = cleanTable(candidate.table);
  if (!table) return false;
  return listOf(log).some((request) => validRequest(request) &&
   request.id !== candidate.id &&
   request.kind === candidate.kind &&
   cleanTable(request.table) === table &&
   profileOf(request) === profileOf(candidate) &&
   (request.state || 'waiting') !== 'done' &&
   Math.abs(atMs - request.atMs) <= window);
 }
 // waiting --ack--> acknowledged --done--> done; undo walks one step back.
 // Done is refused straight from waiting ('not-acknowledged'): the chain is
 // the point, it proves someone saw the request before closing it.
 // Returns { ok: true, request } with a NEW object (input never mutated) or
 // { ok: false, reason, request: input }. Reasons: invalid-request,
 // unknown-action, already-acknowledged, already-done, not-acknowledged,
 // nothing-to-undo.
 function transition(request, action, atMs) {
  const refuse = (reason) => ({ ok: false, reason, request });
  if (!validRequest(request)) return refuse('invalid-request');
  const verb = action === 'acknowledge' ? 'ack' : action;
  if (ACTIONS.indexOf(verb) === -1) return refuse('unknown-action');
  const state = request.state || 'waiting';
  const when = Number.isFinite(atMs) ? atMs : Date.now();
  const next = { ...request };
  if (verb === 'ack') {
   if (state === 'acknowledged') return refuse('already-acknowledged');
   if (state === 'done') return refuse('already-done');
   next.state = 'acknowledged';
   next.acknowledgedAtMs = when;
   delete next.doneAtMs;
  } else if (verb === 'done') {
   if (state === 'waiting') return refuse('not-acknowledged');
   if (state === 'done') return refuse('already-done');
   next.state = 'done';
   next.doneAtMs = when;
  } else { // undo, one step only
   if (state === 'waiting') return refuse('nothing-to-undo');
   if (state === 'acknowledged') {
    next.state = 'waiting';
    delete next.acknowledgedAtMs;
    delete next.doneAtMs;
   } else {
    next.state = 'acknowledged';
    delete next.doneAtMs;
   }
  }
  return { ok: true, request: next };
 }
 function prune(list, max) {
  const n = Number.isInteger(max) && max > 0 ? max : DEFAULT_CAP;
  return (Array.isArray(list) ? list : []).slice(-n);
 }
 // The owner-strip badge: requests still waiting (acknowledged ones have a
 // human on them already). opts { profileId, fromMs, toMs } — profileId
 // omitted counts every profile, '' counts only profile-less requests;
 // fromMs/toMs bound atMs inclusively. A bare string opts is a profileId.
 function waitingCount(log, opts) {
  const given = typeof opts === 'string' ? { profileId: opts } : (opts || {});
  return listOf(log).filter((request) => validRequest(request) &&
   (request.state || 'waiting') === 'waiting' &&
   (given.profileId === undefined || profileOf(request) === given.profileId) &&
   (!Number.isFinite(given.fromMs) || request.atMs >= given.fromMs) &&
   (!Number.isFinite(given.toMs) || request.atMs <= given.toMs)).length;
 }
 // Today's board in the restaurant timezone: { day, rows, counts }. Rows are
 // { request, id, kind, table, state, profileId, atMs, ageMin, ageMinutes }
 // (ageMinutes mirrors status.board's name), sorted waiting first, then
 // acknowledged, then done, oldest first inside each state — the table that
 // has waited longest is the one to walk to. opts { profileId, nowMs, tz |
 // timezone, dayKey } — dayKey overrides which local day is shown.
 // The owner strip's number: waiting requests on the SAME local day and
 // profile the board shows. A rolling 24-hour window counted last night's
 // requests while the board showed none (round-8 defect).
 function waitingToday(log, opts) {
  return board(log, opts).counts.waiting;
 }
 function board(log, opts) {
  const given = opts || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const tz = given.tz || given.timezone || 'UTC';
  const day = typeof given.dayKey === 'string' && given.dayKey
   ? given.dayKey : dayKey(nowMs, tz);
  const rank = { waiting: 0, acknowledged: 1, done: 2 };
  const rows = listOf(log)
   .filter((request) => validRequest(request) &&
    (given.profileId === undefined || profileOf(request) === given.profileId) &&
    dayKey(request.atMs, tz) === day)
   .map((request) => {
    const state = request.state || 'waiting';
    const ageMin = Math.max(0, Math.floor((nowMs - request.atMs) / 60000));
    return {
     request, id: request.id, kind: request.kind, table: request.table, state,
     profileId: profileOf(request) || undefined, atMs: request.atMs,
     ageMin, ageMinutes: ageMin,
    };
   })
   .sort((a, b) => (rank[a.state] - rank[b.state]) || (a.atMs - b.atMs) ||
    String(a.id).localeCompare(String(b.id)));
  const counts = { waiting: 0, acknowledged: 0, done: 0 };
  for (const row of rows) counts[row.state] += 1;
  return { day, rows, counts };
 }
 function cap() {
  const n = store.load(CAP_KEY, DEFAULT_CAP);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 1000) : DEFAULT_CAP;
 }
 function setCap(n) {
  const v = Number.isInteger(n) && n > 0 ? Math.min(n, 1000) : DEFAULT_CAP;
  store.save(CAP_KEY, v);
  const log = loadLog();
  if (log.requests.length > v) save(prune(log.requests, v));
  return v;
 }
 function loadLog() {
  const seen = store.load(MARKER, null);
  const raw = store.load(KEY, null);
  if (raw === null || raw === undefined) {
   return { requests: [], notice: seen ? 'discarded' : null };
  }
  const list = Array.isArray(raw) ? raw : raw.requests;
  if (!Array.isArray(list) || !list.every(validRequest) ||
      JSON.stringify(list).length > MAX_BYTES) {
   store.remove(KEY);
   return { requests: [], notice: 'discarded' };
  }
  return {
   requests: list.map((request) => ({ ...request, state: request.state || 'waiting' })),
   notice: null,
  };
 }
 function save(list) {
  store.save(MARKER, 1);
  return store.save(KEY, { requests: list });
 }
 // { ok, request, requests, notice, duplicate?, problems? }. A duplicate tap
 // inside the window is refused with the EXISTING request, so the guest UI
 // can say "already called" instead of stacking a second row on the board.
 function append(input, nowMs) {
  const log = loadLog();
  const checked = validate(input);
  if (!checked.ok) {
   return { ok: false, request: null, requests: log.requests, notice: log.notice, problems: checked.problems };
  }
  const request = create(input, nowMs);
  if (isDuplicate(log.requests, request)) {
   const existing = log.requests.find((entry) => entry.id !== request.id &&
    entry.kind === request.kind && cleanTable(entry.table) === request.table &&
    profileOf(entry) === profileOf(request) && (entry.state || 'waiting') !== 'done' &&
    Math.abs(request.atMs - entry.atMs) <= DUPLICATE_WINDOW_MS);
   return { ok: false, duplicate: true, request: existing || request, requests: log.requests, notice: log.notice };
  }
  const requests = prune(log.requests.concat(request), cap());
  save(requests);
  return { ok: true, request, requests, notice: log.notice };
 }
 // transition() against the stored log. { ok, request, requests, notice,
 // reason? } — reason 'not-found' for an unknown id.
 function transitionById(id, action, atMs) {
  const log = loadLog();
  const current = log.requests.find((request) => request.id === id);
  if (!current) {
   return { ok: false, reason: 'not-found', request: null, requests: log.requests, notice: log.notice };
  }
  const moved = transition(current, action, atMs);
  if (!moved.ok) {
   return { ok: false, reason: moved.reason, request: current, requests: log.requests, notice: log.notice };
  }
  const requests = log.requests.map((request) => (request.id === id ? moved.request : request));
  save(requests);
  return { ok: true, request: moved.request, requests, notice: log.notice };
 }
 function clear() { save([]); }
 function ackNotice() { store.remove(MARKER); }
 const api = {
  KEY, MARKER, CAP_KEY, DEFAULT_CAP, MAX_BYTES, KINDS, STATES, ACTIONS,
  TABLE_MAX, DUPLICATE_WINDOW_MS,
  cleanTable, dayKey, validate, create, makeRequest: create, validRequest,
  isDuplicate, transition, prune, waitingCount, waitingToday, board,
  cap, setCap, loadLog, save, append, transitionById, clear, ackNotice,
 };
 if (isNode) module.exports = api; root.MenuService = api;
})(typeof window !== 'undefined' ? window : globalThis);
