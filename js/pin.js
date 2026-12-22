// PIN: an optional local lock for the owner console on a shared device, plus
// the staff role it unlocks. This is a convenience lock, NOT account
// security: the menu lives in this browser's storage, anyone with the device
// can read it, and the hash below is a cheap local check rather than a
// password hash for the internet. The UI says so in every language.
//
// Record (versioned, stored under menu.v1.pin):
//   { schemaVersion: 1, salt, hash, iterations, updatedAtMs }
// The PIN itself is never stored, never logged and never put in a backup.
//
// Rate limiting is local and monotonic in failures: every fifth consecutive
// wrong PIN locks the console for 30s, then 1m, then 5m, then 15m flat. The
// clock arrives as an argument so the schedule is testable.
//
// Roles: owner sees every tab; staff sees Orders, Service and Bookings only
// (advancing kitchen/service states) and can never open menu, prices or the
// data export. Inside a staff tab the same line holds per action (bug 15):
// staff advance states, but exporting or clearing the order log, changing
// its cap, recording payments, reading guest/customer phones, closing the
// day and managing the driver list are owner work.
// An unknown role fails closed to staff, never open to owner (bug 44). A forgotten PIN never deletes the menu: the console offers the
// recovery path (clear the PIN record with the device, menu untouched), and
// removing a PIN that exists requires the current PIN.
(function (root) {
 const SCHEMA_VERSION = 1;
 const PIN_MIN = 4, PIN_MAX = 8;
 const DEFAULT_ITERATIONS = 6000;
 const LOCK_STEPS_MS = Object.freeze([30 * 1000, 60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000]);
 const ROLES = Object.freeze(['owner', 'staff']);
 const STAFF_TABS = Object.freeze(['inbox', 'orders', 'service', 'bookings']);
 const isText = (value) => typeof value === 'string';
 function validatePin(pin) {
  if (!isText(pin) || !/^[0-9]+$/.test(pin)) return { ok: false, reason: 'pin-format' };
  if (pin.length < PIN_MIN || pin.length > PIN_MAX) return { ok: false, reason: 'pin-length' };
  return { ok: true };
 }
 // A 32-bit avalanche mix. Deliberately simple and dependency-free: it keeps
 // the PIN out of plain text and makes a shoulder-surfer's copy useless
 // without the salt, and it is not a defence against someone with the device.
 function mix(value) {
  let x = value >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
 }
 function hash(pin, salt, iterations) {
  const rounds = Number.isInteger(iterations) && iterations > 0 ? iterations : DEFAULT_ITERATIONS;
  const text = String(salt === undefined || salt === null ? '' : salt) + '\u0000' + String(pin === undefined ? '' : pin);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = mix(h ^ text.charCodeAt(i));
  for (let i = 0; i < rounds; i += 1) h = mix(h ^ (i & 0xffff) ^ (i >>> 16));
  return ('00000000' + h.toString(16)).slice(-8);
 }
 function makeSalt(seed) {
  const base = Number.isFinite(seed) ? seed : Date.now();
  return (mix(base) >>> 0).toString(16) + (mix(base ^ 0x9e3779b9) >>> 0).toString(16);
 }
 // createRecord(pin, {salt, iterations, nowMs}) -> {ok, record} | {ok:false}
 function createRecord(pin, opts) {
  const given = opts || {};
  const check = validatePin(pin);
  if (!check.ok) return { ok: false, reason: check.reason };
  const salt = isText(given.salt) && given.salt ? given.salt : makeSalt(given.nowMs);
  const iterations = Number.isInteger(given.iterations) && given.iterations > 0 ? given.iterations : DEFAULT_ITERATIONS;
  return {
   ok: true,
   record: {
    schemaVersion: SCHEMA_VERSION, salt, iterations,
    hash: hash(pin, salt, iterations),
    updatedAtMs: Number.isFinite(given.nowMs) ? given.nowMs : Date.now(),
   },
  };
 }
 function validRecord(record) {
  return !!record && typeof record === 'object' &&
   (record.schemaVersion === undefined || record.schemaVersion === SCHEMA_VERSION) &&
   isText(record.salt) && !!record.salt &&
   isText(record.hash) && /^[0-9a-f]{8}$/.test(record.hash) &&
   (record.iterations === undefined || (Number.isInteger(record.iterations) && record.iterations > 0));
 }
 // load(stored) -> { record, notice }. No PIN (or a shape this version does
 // not understand) means unlocked, never a locked-out console: a corrupt PIN
 // record must not make the menu unreachable.
 function load(stored) {
  if (stored === undefined || stored === null) return { record: null, notice: null };
  if (!validRecord(stored)) return { record: null, notice: 'discarded' };
  return {
   record: { ...stored, schemaVersion: SCHEMA_VERSION, iterations: stored.iterations || DEFAULT_ITERATIONS },
   notice: null,
  };
 }
 function verify(record, pin) {
  if (!validRecord(record) || !isText(pin)) return false;
  const iterations = record.iterations || DEFAULT_ITERATIONS;
  const candidate = hash(pin, record.salt, iterations);
  // Constant-ish compare: same number of character comparisons either way.
  let diff = 0;
  for (let i = 0; i < record.hash.length; i += 1) diff |= record.hash.charCodeAt(i) ^ candidate.charCodeAt(i);
  return diff === 0;
 }
 const emptyState = () => ({ failures: 0, lockedUntilMs: 0 });
 function normalizeState(state) {
  const given = state && typeof state === 'object' ? state : {};
  return {
   failures: Number.isInteger(given.failures) && given.failures > 0 ? given.failures : 0,
   lockedUntilMs: Number.isFinite(given.lockedUntilMs) && given.lockedUntilMs > 0 ? given.lockedUntilMs : 0,
  };
 }
 function lockFor(failures) {
  // Every fifth consecutive failure locks, escalating 30s, 1m, 5m, then
  // 15m flat (bug 44): failures between the fifths do not re-lock at the
  // previous step.
  if (!Number.isSafeInteger(failures) || failures < 5 || failures % 5 !== 0) return 0;
  const step = failures / 5;
  return LOCK_STEPS_MS[Math.min(step, LOCK_STEPS_MS.length) - 1];
 }
 // The lockout notice as data, so the console says it in its own language
 // instead of a hardcoded English sentence (bug 44).
 function lockNotice(retryInMs) {
  const ms = Number.isFinite(Number(retryInMs)) ? Math.max(0, Number(retryInMs)) : 0;
  return { key: 'admin.pin.locked', retryInMs: ms,
   seconds: Math.ceil(ms / 1000), minutes: Math.ceil(ms / 60000) };
 }
 // attempt(record, pin, state, nowMs) -> { ok, reason, state, retryInMs? }
 // Reasons: locked, wrong, unlocked, no-pin, pin-format.
 function attempt(record, pin, state, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const current = normalizeState(state);
  if (current.lockedUntilMs > now) {
   return { ok: false, reason: 'locked', state: current, retryInMs: current.lockedUntilMs - now };
  }
  if (!record) return { ok: true, reason: 'no-pin', state: emptyState() };
  if (verify(record, pin)) return { ok: true, reason: 'unlocked', state: emptyState() };
  const failures = current.failures + 1;
  const wait = lockFor(failures);
  const next = { failures, lockedUntilMs: wait ? now + wait : 0 };
  return { ok: false, reason: 'wrong', state: next, retryInMs: wait || 0 };
 }
 // change(record, currentPin, newPin, opts) -> {ok, record} | {ok:false, reason}
 function change(record, currentPin, newPin, opts) {
  if (!record) return { ok: false, reason: 'no-pin' };
  if (!verify(record, currentPin)) return { ok: false, reason: 'wrong-pin' };
  const created = createRecord(newPin, opts);
  if (!created.ok) return created;
  return { ok: true, record: created.record };
 }
 // remove(record, currentPin) -> {ok, record:null} | {ok:false, reason}
 function remove(record, currentPin) {
  if (!record) return { ok: true, record: null };
  if (!verify(record, currentPin)) return { ok: false, reason: 'wrong-pin' };
  return { ok: true, record: null };
 }
 function roleOf(value) { return value === 'owner' ? 'owner' : 'staff'; }
 function tabsFor(role) { return roleOf(role) === 'staff' ? STAFF_TABS.slice() : ['*']; }
 // canAccess(role, tab): the owner reaches every tab; staff only its tabs,
 // and never the menu/prices/data surfaces. A missing role or tab is a no.
 function canAccess(role, tab) {
  if (typeof tab !== 'string' || !tab) return false;
  if (roleOf(role) === 'owner') return true;
  return STAFF_TABS.indexOf(tab) !== -1;
 }
 // Action-level permissions inside the tabs staff can open (bug 15).
 const STAFF_ACTIONS = Object.freeze([
  'kitchen.advance', 'kitchen.undo', 'kitchen.cancel', 'order.send',
  'order.print', 'booking.confirm', 'booking.decline', 'service.advance',
  'inbox.view', 'inbox.reply',
 ]);
 const OWNER_ACTIONS = Object.freeze([
  'orders.export', 'orders.clear', 'orders.cap', 'orders.customers',
  'orders.guestPhone', 'day.close', 'delivery.drivers',
  'payments.record', 'payments.split', 'till.open', 'till.move', 'till.close',
  'floor.assign', 'floor.seat', 'waitlist.manage', 'menu.edit',
  'settings.edit', 'data.export', 'data.import', 'pin.manage', 'staff.manage',
 ]);
 function canDo(role, action) {
  if (typeof action !== 'string' || !action) return false;
  if (roleOf(role) === 'owner') return true;
  return STAFF_ACTIONS.indexOf(action) !== -1;
 }
 function actionsFor(role) {
  return roleOf(role) === 'owner'
   ? STAFF_ACTIONS.concat(OWNER_ACTIONS) : STAFF_ACTIONS.slice();
 }
 const api = {
  SCHEMA_VERSION, PIN_MIN, PIN_MAX, DEFAULT_ITERATIONS, LOCK_STEPS_MS, ROLES, STAFF_TABS,
  validatePin, hash, makeSalt, createRecord, validRecord, load, verify,
  normalizeState, lockFor, lockNotice, attempt, change, remove, roleOf, tabsFor, canAccess,
  STAFF_ACTIONS, OWNER_ACTIONS, canDo, actionsFor,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuPin = api;
})(typeof window !== 'undefined' ? window : globalThis);
