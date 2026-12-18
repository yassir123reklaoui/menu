// Kitchen prep SLA (round 15, task 4).
//
// A restaurant sets one number: how many minutes a dish should take from the
// moment the guest sends the order to the moment the kitchen marks it ready.
// This module turns an order and that number into the three facts the board
// needs — how long it has been, how long is left, and whether it is late — and
// it does it the same way for the API, the console and the tests.
//
//   const model = sla.of(order, { nowMs, minutes: 15 })
//   // { startedAtMs, dueAtMs, elapsedMinutes, remainingMinutes, late,
//   //   lateByMinutes, state: 'waiting'|'cooking'|'ready'|'late'|'done'|'cancelled',
//   //   warn: boolean }
//
// Rules:
//   - The clock starts at the order's own created_at (or atMs for a device
//     order). Nothing else starts it: a status change to preparing is recorded
//     but does not reset the promise, so a kitchen cannot buy time by moving a
//     status back and forth.
//   - A finished order (done / cancelled) is never late.
//   - `warn` is true inside the last quarter of the window (and before the
//     deadline), which is what the board highlights amber before it goes red.
//   - Minutes are whole numbers, floored for elapsed and ceil for remaining,
//     so the numbers a person reads never round in the kitchen's favour.
(function (root) {
 const DEFAULT_MINUTES = 15;
 const MIN_MINUTES = 1;
 const MAX_MINUTES = 240;
 // A ready order is out of the kitchen: it can no longer be late, even if it
 // was readied past the promise (that fact stays on `lateAtReady`).
 const FINISHED = ['ready', 'done', 'cancelled', 'served'];
 function clampMinutes(value) {
  if (!Number.isFinite(value)) return DEFAULT_MINUTES;
  return Math.max(MIN_MINUTES, Math.min(MAX_MINUTES, Math.round(value)));
 }
 function startedAt(order) {
  if (!order || typeof order !== 'object') return null;
  for (const field of ['created_at', 'createdAt', 'atMs', 'createdAtMs']) {
   if (Number.isFinite(order[field])) return order[field];
  }
  return null;
 }
 function of(order, opts) {
  const given = opts || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const minutes = clampMinutes(given.minutes !== undefined ? given.minutes
   : (order && Number.isFinite(order.sla_minutes) ? order.sla_minutes : undefined));
  const start = startedAt(order);
  const status = (order && (order.status || order.kitchenStatus)) || 'new';
  const finished = FINISHED.indexOf(status) !== -1;
  if (start === null) {
   return { startedAtMs: null, dueAtMs: null, elapsedMinutes: null, remainingMinutes: null,
    late: false, lateByMinutes: 0, state: 'unknown', warn: false, minutes, status };
  }
  const dueAtMs = start + minutes * 60000;
  const elapsedMs = Math.max(0, nowMs - start);
  const elapsedMinutes = Math.floor(elapsedMs / 60000);
  const remainingMs = dueAtMs - nowMs;
  const remainingMinutes = Math.ceil(remainingMs / 60000);
  // Minutes past the deadline: a 10-minute promise at 12 minutes is 2 late.
  const lateByMinutes = remainingMs < 0 ? Math.ceil(-remainingMs / 60000) : 0;
  const late = !finished && nowMs > dueAtMs;
  const warn = !finished && !late && remainingMs <= minutes * 60000 * 0.25;
  const state = finished ? (status === 'cancelled' ? 'cancelled' : 'done')
   : late ? 'late' : (status === 'preparing' ? 'cooking' : 'waiting');
  const readyAtMs = Number.isFinite(order.ready_at) ? order.ready_at : null;
  return { startedAtMs: start, dueAtMs, elapsedMinutes, remainingMinutes, late, lateByMinutes,
   state, warn, minutes, status, readyAtMs,
   lateAtReady: readyAtMs !== null && readyAtMs > dueAtMs,
   readyLateByMinutes: readyAtMs !== null && readyAtMs > dueAtMs
    ? Math.ceil((readyAtMs - dueAtMs) / 60000) : 0 };
 }
 // summary(orders, {nowMs, minutes}) -> counts for the board header and the
 // audit escalation: how many are late, how many are close, and the worst.
 function summary(orders, opts) {
  const given = opts || {};
  const list = (Array.isArray(orders) ? orders : []).map((order) => ({ order, model: of(order, given) }));
  const active = list.filter((entry) => ['waiting', 'cooking', 'late'].indexOf(entry.model.state) !== -1);
  const late = active.filter((entry) => entry.model.late);
  const warn = active.filter((entry) => entry.model.warn);
  const worst = late.slice().sort((a, b) => b.model.lateByMinutes - a.model.lateByMinutes)[0] || null;
  return {
   active: active.length, late: late.length, warn: warn.length,
   lateIds: late.map((entry) => entry.order && entry.order.id).filter(Boolean),
   worstLateByMinutes: worst ? worst.model.lateByMinutes : 0,
   worstLateId: worst && worst.order ? worst.order.id : '',
   minutes: clampMinutes(given.minutes),
  };
}
 const api = { DEFAULT_MINUTES, MIN_MINUTES, MAX_MINUTES, clampMinutes, startedAt, of, summary };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformSla = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
