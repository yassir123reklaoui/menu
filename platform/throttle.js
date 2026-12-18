// Rate limits for the three ways an account can be attacked (round 15, task 2):
// signing in, accepting an invite, and asking for a password reset.
//
// Pure policy plus a tiny store-shaped counter, so the same rules run in the
// Worker (rows in D1) and under `node --test` (the in-memory adapter):
//
//   const limit = throttle.check('sign-in', key, {nowMs, rows})
//   -> {allowed, remaining, retryAfterMs, reason}
//   const next = throttle.record(limit, {nowMs, rows})   // the row to store
//
// Rules, stated once and tested:
//   - A window is a fixed number of milliseconds with a hard cap of hits.
//     Sign-in: 5 failures per 15 minutes per (email, address); the 6th is
//     refused with 429 and a retry-after. A *successful* sign-in clears the
//     counter for that key, so a person who mistypes twice and then gets it
//     right is not punished for the rest of the window.
//   - Invites: 20 per hour per owner. Resets: 5 per hour per email. Invite
//     acceptance: 10 per hour per address. These are volume limits, not
//     failure counters: every attempt counts.
//   - The key is hashed before it is stored (a key can contain an email
//     address), so no table of counters carries a plain address.
//   - The window slides only by starting over: no smoothing, no tokens, so a
//     row's meaning is obvious to whoever reads the table.
(function (root) {
 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 const RULES = {
  'sign-in': { limit: 5, windowMs: 15 * 60 * 1000, counts: 'failures' },
  'sign-in-ip': { limit: 30, windowMs: 15 * 60 * 1000, counts: 'failures' },
  // Round 16: per-email ceiling, so rotating/spoofing the address header
  // cannot buy unlimited guesses against one account.
  'sign-in-email': { limit: 20, windowMs: 15 * 60 * 1000, counts: 'failures' },
  invite: { limit: 20, windowMs: 60 * 60 * 1000, counts: 'attempts' },
  reset: { limit: 5, windowMs: 60 * 60 * 1000, counts: 'attempts' },
  'invite-accept': { limit: 10, windowMs: 60 * 60 * 1000, counts: 'attempts' },
 };
 function rule(name) { return RULES[name] || null; }
 // A row is {id, count, window_start, blocked_until}. `blocked_until` is set
 // when the cap is hit so a caller can answer without recomputing.
 function freshRow(key, nowMs) {
  return { id: key, count: 0, window_start: nowMs, blocked_until: 0 };
 }
 function check(name, key, opts) {
  const given = opts || {};
  const policy = rule(name);
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  if (!policy) return { allowed: true, remaining: Infinity, retryAfterMs: 0, reason: 'no-rule', name, key: text(key) };
  const row = given.row || null;
  if (!row) return { allowed: true, remaining: policy.limit, retryAfterMs: 0, reason: 'first', name, key: text(key), row: freshRow(text(key), nowMs) };
  const started = Number.isFinite(row.window_start) ? row.window_start : nowMs;
  const expired = nowMs - started >= policy.windowMs;
  const count = expired ? 0 : Math.max(0, Number.isFinite(row.count) ? row.count : 0);
  if (count >= policy.limit) {
   const until = Number.isFinite(row.blocked_until) && row.blocked_until > nowMs
    ? row.blocked_until : started + policy.windowMs;
   return { allowed: false, remaining: 0, retryAfterMs: Math.max(0, until - nowMs),
    reason: 'throttled', name, key: text(key), row: { ...row, count, window_start: expired ? nowMs : started, blocked_until: until } };
  }
  return { allowed: true, remaining: policy.limit - count, retryAfterMs: 0, reason: 'ok', name,
   key: text(key), row: { ...row, count, window_start: expired ? nowMs : started, blocked_until: 0 } };
 }
 // record(decision, {nowMs}) -> the row to store after one hit. A decision that
 // was refused stores nothing new (the counter is already at the cap).
 function record(decision, opts) {
  const given = opts || {};
  const policy = rule(decision && decision.name);
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const base = decision && decision.row ? decision.row : freshRow(text(decision && decision.key), nowMs);
  if (!policy) return base;
  const count = (Number.isFinite(base.count) ? base.count : 0) + 1;
  const blockedUntil = count >= policy.limit ? (base.window_start || nowMs) + policy.windowMs : 0;
  return { ...base, count, blocked_until: blockedUntil };
 }
 // clear(key) — the row to store after a success: a zeroed window, which the
 // caller may keep or delete. Keeping it is cheaper than a delete and reads the
 // same to check().
 function clear(key, nowMs) { return { id: text(key), count: 0, window_start: Number.isFinite(nowMs) ? nowMs : Date.now(), blocked_until: 0 }; }
 function retryAfterSeconds(decision) {
  return Math.max(1, Math.ceil((decision && decision.retryAfterMs ? decision.retryAfterMs : 0) / 1000));
 }
 const api = { RULES, rule, check, record, clear, freshRow, retryAfterSeconds };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformThrottle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
