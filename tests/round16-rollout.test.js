// Round 16, task 3: menu publishing v2 — deterministic percentage rollout,
// named guest override, two-step approval with a comment thread, automatic
// rollback on an order/error spike, and per-version exposure records.
//
// Every acceptance criterion has a test here, named after the criterion.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rollout = require('../platform/rollout.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const MINUTE = 60 * 1000;
const MANAGER = { id: 'mgr-1', name: 'Manager', role: 'manager' };
const MANAGER2 = { id: 'mgr-2', name: 'Second Manager', role: 'manager' };
const OWNER = { id: 'own-1', name: 'Owner', role: 'owner' };
const KITCHEN = { id: 'cook-1', name: 'Cook', role: 'kitchen' };

function proposed(overrides) {
 return rollout.createRollout({
  id: 'roll-1', restaurantId: 'rst-1',
  currentVersionId: 'menu-v1', candidateVersionId: 'menu-v2',
  proposedBy: MANAGER, nowMs: NOW, ...(overrides || {}),
 });
}
function rollingOut(overrides) {
 let current = proposed(overrides);
 current = rollout.approve(current, MANAGER, { nowMs: NOW + MINUTE }).rollout;
 current = rollout.approve(current, OWNER, { nowMs: NOW + 2 * MINUTE }).rollout;
 const started = rollout.transition(current, 'start-rollout', { actor: OWNER, nowMs: NOW + 3 * MINUTE });
 assert.equal(started.ok, true, JSON.stringify(started));
 return started.rollout;
}
function guestInSlice(rolloutState, wantCandidate) {
 for (let i = 0; i < 10000; i += 1) {
  const key = 'guest-' + i;
  if (rollout.assignVersion(rolloutState, key).isCandidate === wantCandidate) return key;
 }
 throw new Error('no guest found');
}

// ------------------------------------------------------------- bucketing ---
test('bucketFor is a stable hash: same guest, same bucket, always 0..99', () => {
 for (const key of ['guest-1', 'sara@example.test', '+212600111222', 'ضيف-٧']) {
  const bucket = rollout.bucketFor(key, 'roll-1');
  assert.equal(bucket, rollout.bucketFor(key, 'roll-1'));
  assert.ok(Number.isInteger(bucket) && bucket >= 0 && bucket <= 99, key);
 }
 assert.equal(rollout.bucketFor(''), null);
 assert.equal(rollout.bucketFor(null), null);
 assert.notEqual(rollout.bucketFor('guest-1', 'roll-1'), undefined);
});

test('10% serves both menus deterministically, roughly a tenth of guests', () => {
 const live = rollingOut();
 assert.equal(live.percentage, 10, 'the default slice is 10%');
 let candidate = 0;
 const total = 4000;
 for (let i = 0; i < total; i += 1) {
  const key = 'guest-' + i;
  const first = rollout.assignVersion(live, key);
  const second = rollout.assignVersion(live, key);
  assert.equal(first.versionId, second.versionId, key + ' never flips');
  assert.equal(first.bucket, rollout.bucketFor(key, 'roll-1'));
  if (first.isCandidate) candidate += 1;
 }
 const share = candidate / total;
 assert.ok(share > 0.06 && share < 0.14, 'about a tenth, got ' + share);
 assert.ok(candidate > 0 && candidate < total, 'both menus are being served');
});

test('raising the percentage only adds guests, never takes the new menu away', () => {
 const live = rollingOut();
 const at10 = new Set();
 for (let i = 0; i < 2000; i += 1) {
  if (rollout.assignVersion(live, 'guest-' + i).isCandidate) at10.add('guest-' + i);
 }
 const widened = rollout.transition(live, 'adjust-percentage',
  { actor: MANAGER, percentage: 50, nowMs: NOW + 4 * MINUTE }).rollout;
 for (const key of at10) {
  assert.equal(rollout.assignVersion(widened, key).isCandidate, true, key + ' stays');
 }
 // 0% and 100% are the two honest extremes.
 const none = { ...live, percentage: 0 };
 const all = { ...live, percentage: 100 };
 for (let i = 0; i < 200; i += 1) {
  assert.equal(rollout.assignVersion(none, 'guest-' + i).versionId, 'menu-v1');
  assert.equal(rollout.assignVersion(all, 'guest-' + i).versionId, 'menu-v2');
 }
 assert.equal(rollout.assignVersion(live, '').reason, 'no-guest-key');
 assert.equal(rollout.assignVersion(live, '').versionId, 'menu-v1');
});

// --------------------------------------------------------- named guests ----
test('a named guest list overrides the percentage in both directions', () => {
 const plain = rollingOut();
 const outside = guestInSlice(plain, false);
 const inside = guestInSlice(plain, true);
 const live = rollingOut({
  guestList: [
   outside, // a bare name pins the guest to the candidate
   { guestKey: inside, version: 'current' }, // keep this guest out
   { name: 'Sara', email: 'Sara@Example.test', version: 'candidate' },
  ],
 });
 const pinned = rollout.assignVersion(live, outside);
 assert.equal(pinned.versionId, 'menu-v2');
 assert.equal(pinned.reason, 'named-guest');
 const held = rollout.assignVersion(live, inside);
 assert.equal(held.versionId, 'menu-v1');
 assert.equal(held.reason, 'named-guest');
 // Matching is case-insensitive and works through the guest's email.
 assert.equal(rollout.assignVersion(live, { id: 'g-9', email: 'sara@example.test' }).versionId, 'menu-v2');
 // The map shape of the list works too.
 const mapped = rollingOut({ guestList: { [outside]: 'candidate', [inside]: 'current' } });
 assert.equal(rollout.assignVersion(mapped, outside).versionId, 'menu-v2');
 assert.equal(rollout.assignVersion(mapped, inside).versionId, 'menu-v1');
});

test('an unapproved menu is never served, named list or not', () => {
 const draft = proposed({ guestList: ['vip'] });
 assert.equal(rollout.assignVersion(draft, 'vip').versionId, 'menu-v1');
 assert.equal(rollout.assignVersion(draft, 'vip').reason, 'not-rolling-out');
 const step1 = rollout.approve(draft, MANAGER, { nowMs: NOW }).rollout;
 assert.equal(rollout.assignVersion(step1, 'vip').versionId, 'menu-v1');
 const approved = rollout.approve(step1, OWNER, { nowMs: NOW }).rollout;
 assert.equal(rollout.assignVersion(approved, 'vip').versionId, 'menu-v1',
  'approved is not live until the rollout starts');
});

// ------------------------------------------------------------ approvals ----
test('two-step approval: manager signs step 1, owner signs step 2, in order', () => {
 let current = proposed();
 assert.equal(current.state, 'proposed');
 // The owner cannot jump the queue, and step 2 cannot come first.
 assert.equal(rollout.approve(current, OWNER, { nowMs: NOW }).ok, false);
 assert.equal(rollout.transition(current, 'approve-step2', { actor: OWNER, nowMs: NOW }).code,
  'invalid-state');
 assert.equal(rollout.approve(current, KITCHEN, { nowMs: NOW }).code, 'forbidden-role');
 const step1 = rollout.approve(current, MANAGER, { nowMs: NOW + MINUTE, comment: 'Prices checked.' });
 assert.equal(step1.ok, true);
 current = step1.rollout;
 assert.equal(current.state, 'step1-approved');
 assert.deepEqual(current.approvals.map((entry) => [entry.step, entry.actorId, entry.role]),
  [[1, 'mgr-1', 'manager']]);
 // A manager cannot give the final signature.
 assert.equal(rollout.approve(current, MANAGER2, { nowMs: NOW }).code, 'forbidden-role');
 const step2 = rollout.approve(current, OWNER, { nowMs: NOW + 2 * MINUTE });
 assert.equal(step2.ok, true);
 current = step2.rollout;
 assert.equal(current.state, 'approved');
 assert.equal(current.approvals.length, 2);
 // Nothing left to approve, and the rollout can now start.
 assert.equal(rollout.approve(current, OWNER, { nowMs: NOW }).ok, false);
 const started = rollout.startRollout(current, MANAGER, { nowMs: NOW + 3 * MINUTE });
 assert.equal(started.ok, true);
 assert.equal(started.rollout.state, 'rolling-out');
 assert.equal(started.rollout.rolloutStartedAtMs, NOW + 3 * MINUTE);
});

test('the same person cannot sign both steps, even claiming both roles', () => {
 const step1 = rollout.approve(proposed(), MANAGER, { nowMs: NOW }).rollout;
 const samePersonAsOwner = { id: 'mgr-1', role: 'owner' };
 const refused = rollout.approve(step1, samePersonAsOwner, { nowMs: NOW });
 assert.equal(refused.ok, false);
 assert.equal(refused.code, 'same-approver');
 assert.equal(refused.rollout.state, 'step1-approved', 'a refusal changes nothing');
});

test('rollout cannot start before both approvals', () => {
 assert.equal(rollout.transition(proposed(), 'start-rollout', { actor: OWNER, nowMs: NOW }).ok, false);
 const step1 = rollout.approve(proposed(), MANAGER, { nowMs: NOW }).rollout;
 assert.equal(rollout.transition(step1, 'start-rollout', { actor: OWNER, nowMs: NOW }).code,
  'invalid-state');
 assert.equal(rollout.transition(step1, 'promote', { actor: OWNER, nowMs: NOW }).ok, false);
});

test('the comment thread carries proposal, approvals and free comments', () => {
 let current = proposed({ comment: 'New prices for Ramadan.' });
 current = rollout.approve(current, MANAGER,
  { nowMs: NOW + MINUTE, comment: 'Tagine price is right.' }).rollout;
 const commented = rollout.addComment(current, OWNER, 'Watch the tea price.');
 assert.equal(commented.ok, true);
 current = commented.rollout;
 current = rollout.approve(current, OWNER,
  { nowMs: NOW + 2 * MINUTE, comment: 'Go at 10%.' }).rollout;
 assert.deepEqual(current.comments.map((entry) => entry.text),
  ['New prices for Ramadan.', 'Tagine price is right.', 'Watch the tea price.', 'Go at 10%.']);
 assert.deepEqual(current.comments.map((entry) => entry.role),
  ['manager', 'manager', 'owner', 'owner']);
 assert.equal(rollout.addComment(current, KITCHEN, 'me too').code, 'forbidden-role');
 assert.equal(rollout.addComment(current, OWNER, '   ').code, 'missing-comment');
 // History is the audit trail beside the thread.
 assert.deepEqual(current.history.map((entry) => entry.action),
  ['propose', 'approve', 'comment', 'approve']);
});

test('promote is owner-only and serves everybody; rollback serves nobody', () => {
 const live = rollingOut();
 assert.equal(rollout.promote(live, MANAGER, { nowMs: NOW }).code, 'forbidden-role');
 const promoted = rollout.promote(live, OWNER, { nowMs: NOW + 10 * MINUTE }).rollout;
 assert.equal(promoted.state, 'promoted');
 assert.equal(promoted.percentage, 100);
 for (let i = 0; i < 100; i += 1) {
  assert.equal(rollout.assignVersion(promoted, 'guest-' + i).versionId, 'menu-v2');
 }
 assert.equal(rollout.rollback(promoted, OWNER, { nowMs: NOW }).ok, false,
  'a promoted rollout is finished');

 const rolled = rollout.rollback(live, MANAGER,
  { nowMs: NOW + 10 * MINUTE, reason: 'kitchen confused' }).rollout;
 assert.equal(rolled.state, 'rolled-back');
 assert.equal(rolled.rollbackReason, 'kitchen confused');
 for (let i = 0; i < 100; i += 1) {
  assert.equal(rollout.assignVersion(rolled, 'guest-' + i).versionId, 'menu-v1');
 }
 assert.equal(rollout.assignVersion(rolled, 'guest-1').reason, 'rolled-back');
});

test('reject ends a proposal; a draft must be proposed first', () => {
 const rejected = rollout.reject(proposed(), OWNER,
  { nowMs: NOW, comment: 'Not this week.' }).rollout;
 assert.equal(rejected.state, 'rejected');
 assert.equal(rollout.approve(rejected, MANAGER, { nowMs: NOW }).ok, false);

 const draft = proposed({ draft: true });
 assert.equal(draft.state, 'draft');
 assert.equal(rollout.approve(draft, MANAGER, { nowMs: NOW }).ok, false);
 const sent = rollout.propose(draft, MANAGER, { nowMs: NOW });
 assert.equal(sent.ok, true);
 assert.equal(sent.rollout.state, 'proposed');
});

test('createRollout refuses a rollout that cannot exist', () => {
 assert.throws(() => rollout.createRollout({ currentVersionId: 'v1' }), TypeError);
 assert.throws(() => rollout.createRollout(
  { currentVersionId: 'v1', candidateVersionId: 'v1' }), TypeError);
 assert.throws(() => rollout.createRollout({
  currentVersionId: 'v1', candidateVersionId: 'v2', proposedBy: KITCHEN,
 }), TypeError);
 const clamped = proposed({ percentage: 250 });
 assert.equal(clamped.percentage, 100);
 assert.equal(proposed({ percentage: -5 }).percentage, 0);
});

test('helpers never mutate the rollout they were given', () => {
 const before = proposed();
 const snapshot = JSON.stringify(before);
 const after = rollout.approve(before, MANAGER, { nowMs: NOW, comment: 'ok' }).rollout;
 assert.equal(JSON.stringify(before), snapshot);
 assert.notEqual(after, before);
 const live = rollingOut();
 const liveSnapshot = JSON.stringify(live);
 rollout.recordExposure(live, { guestKey: 'guest-1', orderId: 'ord-1', nowMs: NOW });
 rollout.autoRollback(live, { candidate: { orders: 0, errors: 50 } }, { nowMs: NOW + 30 * MINUTE });
 assert.equal(JSON.stringify(live), liveSnapshot);
});

// --------------------------------------------------------- spike decision --
test('an error spike over threshold with enough sample rolls back', () => {
 const live = rollingOut();
 const decision = rollout.evaluateSpike(live,
  { candidate: { orders: 30, errors: 20 } }, { nowMs: NOW + 30 * MINUTE });
 assert.equal(decision.shouldRollback, true);
 assert.equal(decision.action, 'rollback');
 assert.deepEqual(decision.reasons, ['error-spike']);
 assert.equal(decision.metrics.sample, 50);
 assert.equal(decision.metrics.errorRate, 0.4);
 // Exactly at the threshold is not over it.
 const atThreshold = rollout.evaluateSpike(live,
  { candidate: { orders: 90, errors: 10 } }, { nowMs: NOW + 30 * MINUTE });
 assert.equal(atThreshold.shouldRollback, false);
 assert.equal(atThreshold.reason, 'within-thresholds');
});

test('a small sample cannot kill a rollout, however bad it looks', () => {
 const live = rollingOut();
 const decision = rollout.evaluateSpike(live,
  { candidate: { orders: 0, errors: 5 } }, { nowMs: NOW + 10 * MINUTE });
 assert.equal(decision.shouldRollback, false);
 assert.equal(decision.reason, 'insufficient-sample');
 // The thresholds are the restaurant's to set.
 const stricter = rollout.evaluateSpike(live,
  { candidate: { orders: 0, errors: 5 } },
  { nowMs: NOW + 10 * MINUTE, thresholds: { minSample: 5 } });
 assert.equal(stricter.shouldRollback, true);
});

test('orders collapsing against expectation rolls back; healthy orders hold', () => {
 const live = rollingOut();
 const collapsed = rollout.evaluateSpike(live,
  { candidate: { orders: 2, errors: 0 }, expectedOrders: 40 },
  { nowMs: NOW + 30 * MINUTE });
 assert.equal(collapsed.shouldRollback, true);
 assert.deepEqual(collapsed.reasons, ['order-drop']);
 assert.ok(collapsed.metrics.orderDropRate > 0.9);
 const healthy = rollout.evaluateSpike(live,
  { candidate: { orders: 36, errors: 1 }, expectedOrders: 40 },
  { nowMs: NOW + 30 * MINUTE });
 assert.equal(healthy.shouldRollback, false);
 // Expectation can be derived from the current menu and the 10% split:
 // 180 current orders imply about 20 candidate orders; 2 is a collapse.
 const derived = rollout.evaluateSpike(live,
  { candidate: { orders: 2, errors: 0 }, current: { orders: 180, errors: 2 } },
  { nowMs: NOW + 30 * MINUTE });
 assert.equal(Math.round(derived.metrics.expectedOrders), 20);
 assert.equal(derived.shouldRollback, true);
 // A tiny expectation is not evidence either.
 const tiny = rollout.evaluateSpike(live,
  { candidate: { orders: 0, errors: 0 }, expectedOrders: 3 },
  { nowMs: NOW + 30 * MINUTE });
 assert.equal(tiny.shouldRollback, false);
});

test('only events inside the window count toward the spike', () => {
 const live = rollingOut();
 const nowMs = NOW + 3 * 60 * MINUTE;
 const oldErrors = Array.from({ length: 40 }, (_, i) => (
  { atMs: NOW + i * MINUTE, type: 'error', versionId: 'menu-v2' }));
 const freshOrders = Array.from({ length: 30 }, (_, i) => (
  { atMs: nowMs - i * MINUTE, type: 'order', versionId: 'menu-v2' }));
 const decision = rollout.evaluateSpike(live,
  { events: oldErrors.concat(freshOrders) }, { nowMs });
 assert.equal(decision.metrics.errors, 0, 'last hour\'s errors are outside the window');
 assert.equal(decision.metrics.orders, 30);
 assert.equal(decision.shouldRollback, false);
 assert.equal(decision.windowEndMs - decision.windowStartMs, 60 * MINUTE);
 // The same errors inside the window do trigger.
 const inside = rollout.evaluateSpike(live, {
  events: freshOrders.concat(Array.from({ length: 20 }, (_, i) => (
   { atMs: nowMs - i * MINUTE, type: 'error', versionId: 'menu-v2' }))),
 }, { nowMs });
 assert.equal(inside.shouldRollback, true);
 assert.deepEqual(inside.reasons, ['error-spike']);
});

test('order volume spiking only rolls back when opted in', () => {
 const live = rollingOut();
 const busy = { candidate: { orders: 200, errors: 0 }, expectedOrders: 40 };
 assert.equal(rollout.evaluateSpike(live, busy, { nowMs: NOW }).shouldRollback, false,
  'more orders is good news by default');
 const optedIn = rollout.evaluateSpike(live, busy,
  { nowMs: NOW, thresholds: { maxOrderSpikeRate: 2 } });
 assert.equal(optedIn.shouldRollback, true);
 assert.deepEqual(optedIn.reasons, ['order-spike']);
});

test('autoRollback rolls back as the system and explains itself in the thread', () => {
 const live = rollingOut();
 const held = rollout.autoRollback(live,
  { candidate: { orders: 40, errors: 1 } }, { nowMs: NOW + 30 * MINUTE });
 assert.equal(held.shouldRollback, false);
 assert.equal(held.rollout.state, 'rolling-out');

 const fired = rollout.autoRollback(live,
  { candidate: { orders: 10, errors: 30 } }, { nowMs: NOW + 30 * MINUTE });
 assert.equal(fired.ok, true);
 assert.equal(fired.shouldRollback, true);
 assert.equal(fired.rollout.state, 'rolled-back');
 assert.equal(fired.rollout.rollbackReason, 'auto:error-spike');
 const last = fired.rollout.comments[fired.rollout.comments.length - 1];
 assert.match(last.text, /Automatic rollback: error-spike/);
 assert.equal(last.role, 'system');
 // And the candidate stops being served immediately.
 assert.equal(rollout.assignVersion(fired.rollout, guestInSlice(live, true)).versionId, 'menu-v1');
 // A rollout that is not running cannot auto-roll-back.
 const notRunning = rollout.evaluateSpike(proposed(),
  { candidate: { orders: 0, errors: 100 } }, { nowMs: NOW });
 assert.equal(notRunning.shouldRollback, false);
 assert.equal(notRunning.reason, 'not-rolling-out');
});

// -------------------------------------------------------------- exposures --
test('exposures answer which version a guest and an order actually saw', () => {
 const live = rollingOut();
 const candidateGuest = guestInSlice(live, true);
 const currentGuest = guestInSlice(live, false);
 let recorded = rollout.recordExposure(live,
  { guestKey: candidateGuest, orderId: 'ord-1', nowMs: NOW + 10 * MINUTE });
 assert.equal(recorded.exposure.versionId, 'menu-v2');
 assert.equal(recorded.exposure.version, 'candidate');
 assert.equal(recorded.exposure.reason, 'percentage');
 let current = recorded.rollout;
 recorded = rollout.recordExposure(current,
  { guestKey: currentGuest, orderId: 'ord-2', nowMs: NOW + 11 * MINUTE });
 current = recorded.rollout;
 assert.equal(recorded.exposure.versionId, 'menu-v1');

 assert.equal(rollout.versionForGuest(current, candidateGuest), 'menu-v2');
 assert.equal(rollout.versionForGuest(current, currentGuest), 'menu-v1');
 assert.equal(rollout.versionForOrder(current, 'ord-1'), 'menu-v2');
 assert.equal(rollout.versionForOrder(current, { id: 'ord-2' }), 'menu-v1');
 assert.equal(rollout.exposureFor(current, { orderId: 'ord-1' }).guestKey, candidateGuest);
 assert.equal(rollout.exposureFor(current, candidateGuest).orderId, 'ord-1');
 assert.equal(rollout.exposureFor(current, 'nobody'), null);
 assert.equal(rollout.versionForOrder(current, 'ord-unknown'), null);
});

test('a recorded exposure wins over re-deriving after the slice changes', () => {
 const live = rollingOut();
 const guest = guestInSlice(live, true);
 const recorded = rollout.recordExposure(live,
  { guestKey: guest, orderId: 'ord-1', nowMs: NOW + 10 * MINUTE }).rollout;
 // The rollout is rolled back: the guest would now be served v1, but the
 // order was placed under v2 and the record still says so.
 const rolled = rollout.rollback(recorded, OWNER, { nowMs: NOW + 20 * MINUTE }).rollout;
 assert.equal(rollout.assignVersion(rolled, guest).versionId, 'menu-v1');
 assert.equal(rollout.versionForGuest(rolled, guest), 'menu-v2');
 assert.equal(rollout.versionForOrder(rolled, 'ord-1'), 'menu-v2');
});

test('one exposure per order, and per-version counts for the report', () => {
 let exposures = [];
 const first = rollout.recordExposure(exposures, {
  rolloutId: 'roll-1', guestKey: 'g-1', orderId: 'ord-1',
  versionId: 'menu-v2', version: 'candidate', nowMs: NOW,
 });
 exposures = first.exposures;
 const again = rollout.recordExposure(exposures, {
  rolloutId: 'roll-1', guestKey: 'g-1', orderId: 'ord-1',
  versionId: 'menu-v1', version: 'current', nowMs: NOW + MINUTE,
 });
 assert.equal(again.deduped, true);
 assert.equal(again.exposure.versionId, 'menu-v2', 'the first record stands');
 assert.equal(again.exposures.length, 1);
 exposures = rollout.recordExposure(exposures, {
  rolloutId: 'roll-1', guestKey: 'g-2', orderId: 'ord-2',
  versionId: 'menu-v1', version: 'current', nowMs: NOW,
 }).exposures;
 exposures = rollout.recordExposure(exposures, {
  rolloutId: 'roll-1', guestKey: 'g-1', versionId: 'menu-v2',
  version: 'candidate', nowMs: NOW + 2 * MINUTE,
 }).exposures;
 const summary = rollout.exposureSummary(exposures);
 assert.equal(summary.total, 3);
 assert.equal(summary.byVersion['menu-v2'].exposures, 2);
 assert.equal(summary.byVersion['menu-v2'].guestCount, 1);
 assert.equal(summary.byVersion['menu-v2'].orderCount, 1);
 assert.equal(summary.byVersion['menu-v1'].guestCount, 1);
 // Latest by default, first on request.
 assert.equal(rollout.exposureFor(exposures, 'g-1').orderId, null);
 assert.equal(rollout.exposureFor(exposures, 'g-1', { first: true }).orderId, 'ord-1');
 assert.equal(rollout.versionForGuest(exposures, 'g-2'), 'menu-v1');
 assert.equal(rollout.versionForGuest(exposures, 'nobody'), null);
});

// --------------------------------------------------------------- module ----
test('the module is pure: UMD global, no clock, storage or network', () => {
 assert.equal(globalThis.MenuPlatformRollout, rollout);
 for (const name of ['bucketFor', 'assignVersion', 'createRollout', 'transition',
  'approve', 'addComment', 'evaluateSpike', 'recordExposure', 'exposureFor',
  'versionForGuest', 'versionForOrder']) {
  assert.equal(typeof rollout[name], 'function', name);
 }
 const source = fs.readFileSync(path.join(__dirname, '..', 'platform', 'rollout.js'), 'utf8');
 assert.doesNotMatch(source, /Date\.now|new Date|localStorage|sessionStorage|fetch\(|XMLHttpRequest|Math\.random/);
});
