// Live board polling (round 19, task 1): one honest answer to "is what I am
// looking at current?" for the console's kitchen board and the guest's queue
// card. The same rules serve both surfaces: poll on a cadence while the view
// is visible, stop while the page is hidden, never pile a second read on top
// of one in flight, and say plainly when the last good read is old instead of
// showing a stale number as if it were live.
//
// Pure: the clock, visibility and the last successful read are all injected,
// so the cadence and the staleness rule are testable without a browser.
(function (root) {
 'use strict';
 const DEFAULT_INTERVAL_MS = 15000;
 // Three missed reads is stale; one slow read is not. A board that paused
 // while the tab was hidden is stale on return, not "live".
 const STALE_FACTOR = 3;

 function finite(value) { return Number.isFinite(value) ? value : null; }

 // plan({lastPollMs, nowMs, intervalMs, visible, inFlight}) -> {poll, waitMs, reason}
 function plan(input) {
  const given = input || {};
  const interval = finite(given.intervalMs) && given.intervalMs > 0
   ? given.intervalMs : DEFAULT_INTERVAL_MS;
  const nowMs = finite(given.nowMs) !== null ? given.nowMs : Date.now();
  if (given.visible === false) return { poll: false, waitMs: interval, reason: 'hidden' };
  if (given.inFlight) return { poll: false, waitMs: interval, reason: 'busy' };
  const last = finite(given.lastPollMs);
  if (last === null || last <= 0) return { poll: true, waitMs: 0, reason: 'first' };
  const age = Math.max(0, nowMs - last);
  if (age >= interval) return { poll: true, waitMs: 0, reason: 'due' };
  return { poll: false, waitMs: interval - age, reason: 'fresh' };
 }

 // stale({lastPollMs, nowMs, intervalMs}) -> {ageMs, ageSeconds, level, stale}
 // level: 'unknown' (never read) | 'fresh' | 'aging' (one interval late) |
 // 'stale' (STALE_FACTOR intervals late).
 function stale(input) {
  const given = input || {};
  const interval = finite(given.intervalMs) && given.intervalMs > 0
   ? given.intervalMs : DEFAULT_INTERVAL_MS;
  const nowMs = finite(given.nowMs) !== null ? given.nowMs : Date.now();
  const last = finite(given.lastPollMs);
  if (last === null || last <= 0) {
   return { ageMs: null, ageSeconds: null, level: 'unknown', stale: false };
  }
  const ageMs = Math.max(0, nowMs - last);
  const level = ageMs >= interval * STALE_FACTOR ? 'stale'
   : ageMs >= interval ? 'aging' : 'fresh';
  return { ageMs, ageSeconds: Math.round(ageMs / 1000), level,
   stale: level === 'stale' };
 }

 // movement(previous, next) -> did the guest's place change?
 // previous/next: {position, readyInMinutes, status}. A missing side is a
 // change worth stating ("your place is known now"), never a silent redraw.
 function movement(previous, next) {
  const before = previous || {};
  const after = next || {};
  const beforePosition = finite(before.position);
  const afterPosition = finite(after.position);
  const beforeReady = finite(before.readyInMinutes);
  const afterReady = finite(after.readyInMinutes);
  const changed = beforePosition !== afterPosition || beforeReady !== afterReady
   || (before.status || '') !== (after.status || '');
  return {
   changed,
   from: beforePosition, to: afterPosition,
   improved: changed && afterPosition !== null
    && (beforePosition === null || afterPosition < beforePosition),
   readyDeltaMinutes: beforeReady !== null && afterReady !== null
    ? afterReady - beforeReady : null,
  };
 }

 // signature(board) -> a cheap string that changes when the board does, so a
 // poll that returns the same board does not repaint (or announce).
 function signature(board) {
  const given = board || {};
  const stations = (Array.isArray(given.stations) ? given.stations : [])
   .map((row) => [row.station, row.workMinutes, row.tickets, row.state].join(':')).join(',');
  const active = (Array.isArray(given.active) ? given.active : [])
   .map((order) => [order.id, order.status, order.position, order.readyInMinutes].join(':')).join(',');
  return [given.paused ? 'paused' : 'open', given.activeCount || 0, stations, active].join('|');
 }

 const api = { DEFAULT_INTERVAL_MS, STALE_FACTOR, plan, stale, movement, signature };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuLiveBoard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
