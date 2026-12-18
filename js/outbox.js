// Outbox: orders whose WhatsApp send has not (yet) succeeded, retried in
// order when the connection comes back. Pure state machine and planning;
// runSendAll is the one async piece and takes the send function from the
// caller, so this module never touches the network, storage or the DOM.
// The clock and the online flag arrive as arguments.
//
// An entry is { orderId, state: 'queued'|'sending'|'sent'|'failed',
// attempts, nextRetryMs, lastError, queuedAtMs, updatedAtMs, sentAtMs? }.
// attempts counts sends STARTED. nextRetryMs is null once sent. lastError
// is a short string or null — enough for the owner strip, never a stack.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const STATES = Object.freeze(['queued', 'sending', 'sent', 'failed']);
 const ACTIONS = Object.freeze(['queue', 'start', 'sent', 'failed', 'retry']);
 // Retry delay after the 1st, 2nd, 3rd, 4th failure; the 5th and every
 // later failure wait the cap. A café connection that is down for an hour
 // should not be hammered, and one that blips should recover in half a
 // minute: 30s, 1m, 2m, 5m, then 10m flat.
 const BACKOFF_MS = Object.freeze([30 * 1000, 60 * 1000, 2 * 60 * 1000,
  5 * 60 * 1000, 10 * 60 * 1000]);
 const ERROR_MAX = 200;
 const STALE_SENDING_MS = 5 * 60 * 1000;
 // Delay before the next retry after `attempt` failed sends (attempt >= 1;
 // anything smaller or unusable is treated as the first failure).
 function backoff(attempt) {
  const n = Number.isInteger(attempt) && attempt > 0 ? attempt : 1;
  return BACKOFF_MS[Math.min(n, BACKOFF_MS.length) - 1];
 }
 function cleanError(error) {
  if (error === undefined || error === null || error === '') return null;
  const text = error instanceof Error ? error.message : String(error);
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine ? Array.from(oneLine).slice(0, ERROR_MAX).join('') : null;
 }
 // From an order record ({ id, atMs }) or a bare order id. Null without an
 // id — an entry that cannot name its order can never be sent or pruned.
 // queuedAtMs is the order's own time when known, so send-all stays
 // oldest-order-first even if the entry was rebuilt later.
 function create(order, nowMs) {
  const orderId = typeof order === 'string' ? order
   : (order && typeof order.id === 'string' ? order.id
    : (order && typeof order.orderId === 'string' ? order.orderId : ''));
  if (!orderId.trim()) return null;
  const queuedAtMs = order && Number.isFinite(order.atMs) ? order.atMs
   : (Number.isFinite(nowMs) ? nowMs : Date.now());
  const when = Number.isFinite(nowMs) ? nowMs : queuedAtMs;
  return {
   orderId: orderId.trim(),
   state: 'queued',
   attempts: 0,
   nextRetryMs: when,
   lastError: null,
   queuedAtMs,
   updatedAtMs: when,
  };
 }
 function validEntry(entry) {
  return !!entry && typeof entry === 'object' &&
   typeof entry.orderId === 'string' && !!entry.orderId.trim() &&
   STATES.indexOf(entry.state) !== -1 &&
   Number.isInteger(entry.attempts) && entry.attempts >= 0 &&
   (entry.nextRetryMs === null || entry.nextRetryMs === undefined ||
    Number.isFinite(entry.nextRetryMs)) &&
   (entry.lastError === null || entry.lastError === undefined ||
    typeof entry.lastError === 'string') &&
   (entry.queuedAtMs === undefined || Number.isFinite(entry.queuedAtMs)) &&
   (entry.updatedAtMs === undefined || Number.isFinite(entry.updatedAtMs));
 }
 // queued --start--> sending --sent--> sent
 //                     |
 //                     +--failed--> failed --retry/queue--> queued
 // start is also allowed straight from failed (send-all does not need the
 // intermediate queue step). sent is terminal: every action on a sent entry
 // is refused ('already-sent'), so a delivered order can never be re-sent
 // by a stray retry. retry/queue make the entry due immediately but keep
 // attempts, so the backoff keeps escalating across manual retries
 // (opts.resetAttempts zeroes it). Returns { ok: true, entry } with a NEW
 // object (input never mutated) or { ok: false, reason, entry: input }.
 // Reasons: invalid-entry, unknown-action, already-sent, already-queued,
 // already-sending, in-flight, not-sending.
 // opts { nowMs, error, resetAttempts }.
 function transition(entry, action, opts) {
  const refuse = (reason) => ({ ok: false, reason, entry });
  if (!validEntry(entry)) return refuse('invalid-entry');
  if (ACTIONS.indexOf(action) === -1) return refuse('unknown-action');
  if (entry.state === 'sent') return refuse('already-sent');
  const given = opts || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const next = { ...entry, updatedAtMs: nowMs };
  if (action === 'queue' || action === 'retry') {
   if (entry.state === 'queued') return refuse('already-queued');
   if (entry.state === 'sending') return refuse('in-flight');
   next.state = 'queued';
   next.nextRetryMs = nowMs;
   if (given.resetAttempts) next.attempts = 0;
  } else if (action === 'start') {
   if (entry.state === 'sending') return refuse('already-sending');
   next.state = 'sending';
   next.attempts = entry.attempts + 1;
  } else if (action === 'sent') {
   if (entry.state !== 'sending') return refuse('not-sending');
   next.state = 'sent';
   next.sentAtMs = nowMs;
   next.nextRetryMs = null;
   next.lastError = null;
  } else { // failed
   if (entry.state !== 'sending') return refuse('not-sending');
   next.state = 'failed';
   next.lastError = cleanError(given.error) || 'send-failed';
   next.nextRetryMs = nowMs + backoff(entry.attempts);
  }
  return { ok: true, entry: next };
 }
 // Add an order to the outbox unless it is already there (any state — a sent
 // entry is the proof it went out and must not be queued again).
 // { entries, entry, added } with a NEW list; entry is null for a bad order.
 function enqueue(entries, order, nowMs) {
  const list = Array.isArray(entries) ? entries.slice() : [];
  const entry = create(order, nowMs);
  if (!entry) return { entries: list, entry: null, added: false };
  const existing = list.find((candidate) => candidate && candidate.orderId === entry.orderId);
  if (existing) return { entries: list, entry: existing, added: false };
  list.push(entry);
  return { entries: list, entry, added: true };
 }
 function isDue(entry, nowMs) {
  if (!validEntry(entry)) return false;
  if (entry.state !== 'queued' && entry.state !== 'failed') return false;
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  return !Number.isFinite(entry.nextRetryMs) || entry.nextRetryMs <= now;
 }
 // The outcome of a WhatsApp hand-off: an order is 'sent' only when the
// window actually opened. A blocked popup or an offline send stays 'queued'
// so the outbox can retry it, and the guest is told the truth.
function handoffStatus(opened) { return opened === true ? 'sent' : 'queued'; }
function pendingCount(entries) {
  return (Array.isArray(entries) ? entries : [])
   .filter((entry) => validEntry(entry) && entry.state !== 'sent').length;
 }
 // The send-all plan: due entries, oldest order first (queuedAtMs, then
 // orderId so the plan is deterministic), one per order. Offline the plan
 // is empty — nothing fires, nothing is marked attempted. `online` is
 // false only when the caller says so; undefined means "try".
 // Accepts (entries, nowMs, online) or (entries, { nowMs, online }).
 function sendAllPlan(entries, nowMs, online) {
  const given = nowMs && typeof nowMs === 'object' ? nowMs : { nowMs, online };
  if (given.online === false) return [];
  const now = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const seen = new Set();
  return (Array.isArray(entries) ? entries : [])
   .filter((entry) => isDue(entry, now) && !seen.has(entry.orderId) && seen.add(entry.orderId))
   .sort((a, b) => ((a.queuedAtMs || 0) - (b.queuedAtMs || 0)) ||
    String(a.orderId).localeCompare(String(b.orderId)));
 }
 // Send the plan one entry at a time, oldest first, and STOP at the first
 // failure: if the connection just died again, the remaining orders keep
 // their place and their attempt counts instead of all failing in a row.
 // sendFn(entry) may resolve truthy/undefined for success, resolve false,
 // throw, or reject for failure. Inputs are never mutated; the returned
 // entries list keeps the original order with the attempted entries
 // replaced by their post-send states, ready to persist.
 // -> { entries, results: [{ orderId, ok, error }], sent, failed,
 //      stoppedAt: orderId|null, offline }
 // Offline: results [], stoppedAt null, offline true, entries unchanged
 // (copies) — sendFn is never called.
 async function runSendAll(entries, sendFn, nowMs, online) {
  const given = nowMs && typeof nowMs === 'object' ? nowMs : { nowMs, online };
  const now = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const list = (Array.isArray(entries) ? entries : []).slice();
  const byId = new Map(list.map((entry, index) => [entry && entry.orderId, index]));
  const results = [];
  let stoppedAt = null;
  if (given.online === false) {
   return { entries: list, results, sent: 0, failed: 0, stoppedAt, offline: true };
  }
  for (const planned of sendAllPlan(list, now, true)) {
   const started = transition(planned, 'start', { nowMs: now });
   if (!started.ok) continue; // plan and transition agree; belt and braces
   let failure = null;
   try {
    const outcome = await sendFn(started.entry);
    if (outcome === false) failure = 'send-returned-false';
   } catch (error) {
    failure = cleanError(error) || 'send-failed';
   }
   const settled = failure
    ? transition(started.entry, 'failed', { nowMs: now, error: failure })
    : transition(started.entry, 'sent', { nowMs: now });
   const index = byId.get(planned.orderId);
   if (index !== undefined) list[index] = settled.entry;
   results.push({ orderId: planned.orderId, ok: !failure, error: failure });
   if (failure) { stoppedAt = planned.orderId; break; }
  }
  return {
   entries: list,
   results,
   sent: results.filter((result) => result.ok).length,
   failed: results.filter((result) => !result.ok).length,
   stoppedAt,
   offline: false,
  };
 }
 // An entry left 'sending' by a closed tab or a crashed send would block
 // its order forever; after staleMs it goes back to queued, due now.
 // Returns a NEW list.
 function recoverStale(entries, nowMs, staleMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const stale = Number.isFinite(staleMs) && staleMs >= 0 ? staleMs : STALE_SENDING_MS;
  return (Array.isArray(entries) ? entries : []).map((entry) => {
   if (!validEntry(entry) || entry.state !== 'sending') return entry;
   const since = Number.isFinite(entry.updatedAtMs) ? entry.updatedAtMs : entry.queuedAtMs;
   if (Number.isFinite(since) && now - since < stale) return entry;
   return { ...entry, state: 'queued', nextRetryMs: now, updatedAtMs: now };
  });
 }
 // Keep the outbox in step with the order log's cap: entries whose order was
 // pruned are dropped, but never silently — a dropped QUEUED entry is an
 // order that will now never be sent, so the caller gets every dropped
 // entry and the queued subset to warn with. `orderIds` is the surviving
 // ids (array or Set) or the surviving order records themselves.
 // -> { entries, dropped, droppedCount, droppedQueued, droppedQueuedCount }
 function pruneOutbox(entries, orderIds) {
  const surviving = new Set();
  const source = orderIds instanceof Set ? [...orderIds]
   : (Array.isArray(orderIds) ? orderIds : []);
  for (const item of source) {
   if (typeof item === 'string') surviving.add(item);
   else if (item && typeof item.id === 'string') surviving.add(item.id);
   else if (item && typeof item.orderId === 'string') surviving.add(item.orderId);
  }
  const kept = [], dropped = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
   if (entry && surviving.has(entry.orderId)) kept.push(entry);
   else if (entry) dropped.push(entry);
  }
  const droppedQueued = dropped.filter((entry) => entry.state === 'queued' ||
   entry.state === 'failed' || entry.state === 'sending');
  return {
   entries: kept,
   dropped,
   droppedCount: dropped.length,
   droppedQueued,
   droppedQueuedCount: droppedQueued.length,
   // Same unsent subset under the plainer name.
   droppedUnsent: droppedQueued,
   droppedUnsentCount: droppedQueued.length,
  };
 }
 const api = {
  STATES, ACTIONS, BACKOFF_MS, ERROR_MAX, STALE_SENDING_MS,
  backoff, cleanError, create, makeEntry: create, fromOrder: create, validEntry,
  transition, enqueue, isDue, pendingCount, handoffStatus, sendAllPlan, runSendAll,
  recoverStale, pruneOutbox,
 };
 if (isNode) module.exports = api; root.MenuOutbox = api;
})(typeof window !== 'undefined' ? window : globalThis);
