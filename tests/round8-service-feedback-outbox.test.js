// Round 8 (tasks 2, 3, 5): service requests, feedback + receipt, outbox.
// Pure modules only — storage is exercised through the in-memory
// localStorage shim, exactly as in bookings.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => { storage.set(k, String(v)); },
  removeItem: (k) => { storage.delete(k); },
};
function fresh(name) {
  for (const m of [name, 'store', 'hours']) {
    delete require.cache[require.resolve('../js/' + m + '.js')];
  }
  return require('../js/' + name + '.js');
}
const service = fresh('service');
const feedback = fresh('feedback');
const outbox = fresh('outbox');
const orders = require('../js/orders.js');

const MIN = 60 * 1000;
// Friday 18 Dec 2026, 12:00 UTC.
const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);

/* ---------------- service: validate / create ---------------- */

test('service validate: kind and table problems carry field + code', () => {
  assert.deepEqual(service.validate({ kind: 'waiter', table: ' 7 ' }),
    { ok: true, problems: [], value: { kind: 'waiter', table: '7' } });
  assert.deepEqual(service.validate({ kind: 'chef', table: '' }).problems, [
    { field: 'kind', code: 'kind-invalid' },
    { field: 'table', code: 'table-required' },
  ]);
  assert.deepEqual(service.validate({ kind: 'bill', table: 'x'.repeat(25) }).problems,
    [{ field: 'table', code: 'table-too-long' }]);
  assert.equal(service.validate(null).ok, false);
});

test('service create: defaults, profileId absent when empty, null when invalid', () => {
  const req = service.create({ kind: 'bill', table: ' 12 ', profileId: 'lunch' }, NOW);
  assert.equal(req.kind, 'bill');
  assert.equal(req.table, '12');
  assert.equal(req.atMs, NOW);
  assert.equal(req.state, 'waiting');
  assert.equal(req.profileId, 'lunch');
  assert.ok(req.id.startsWith('s'));
  assert.equal(service.create({ kind: 'waiter', table: '1' }, NOW).profileId, undefined);
  assert.equal(service.create({ kind: 'nope', table: '1' }, NOW), null);
  assert.equal(service.create({ kind: 'waiter', table: '' }, NOW), null);
});

/* ---------------- service: duplicate window ---------------- */

test('service isDuplicate: same kind+table+profile inside 5 minutes only', () => {
  const existing = service.create(
    { id: 'a', kind: 'waiter', table: '7', profileId: 'lunch', atMs: NOW });
  const log = [existing];
  const candidate = (extra) => ({
    kind: 'waiter', table: '7', profileId: 'lunch', atMs: NOW + 4 * MIN, ...extra,
  });
  assert.equal(service.isDuplicate(log, candidate()), true, 'inside the window');
  assert.equal(service.isDuplicate(log, candidate({ atMs: NOW + 5 * MIN })), true,
    'boundary is inclusive');
  assert.equal(service.isDuplicate(log, candidate({ atMs: NOW + 5 * MIN + 1 })), false,
    'past the window');
  assert.equal(service.isDuplicate(log, candidate({ kind: 'bill' })), false, 'other kind');
  assert.equal(service.isDuplicate(log, candidate({ table: '8' })), false, 'other table');
  assert.equal(service.isDuplicate(log, candidate({ profileId: 'dinner' })), false,
    'other profile');
  assert.equal(service.isDuplicate(log, candidate({ profileId: undefined })), false,
    'profile-less is a different profile');
  // A custom window, and the { requests } log shape.
  assert.equal(service.isDuplicate({ requests: log }, candidate(), 60 * MIN), true);
  assert.equal(service.isDuplicate(log, candidate(), MIN), false, 'shorter window');
  // Acknowledged still blocks; done does not; itself does not.
  const acked = service.transition(existing, 'ack', NOW + MIN).request;
  assert.equal(service.isDuplicate([acked], candidate()), true);
  const done = service.transition(acked, 'done', NOW + 2 * MIN).request;
  assert.equal(service.isDuplicate([done], candidate()), false, 'done frees the table');
  assert.equal(service.isDuplicate(log, { ...existing }), false, 'never its own duplicate');
});

/* ---------------- service: transitions + undo ---------------- */

test('service transition: waiting -> acknowledged -> done, undo one step', () => {
  const req = service.create({ id: 'a', kind: 'waiter', table: '7', atMs: NOW });
  const acked = service.transition(req, 'ack', NOW + MIN);
  assert.equal(acked.ok, true);
  assert.equal(acked.request.state, 'acknowledged');
  assert.equal(acked.request.acknowledgedAtMs, NOW + MIN);
  assert.equal(req.state, 'waiting', 'input is not mutated');

  const done = service.transition(acked.request, 'done', NOW + 2 * MIN);
  assert.equal(done.request.state, 'done');
  assert.equal(done.request.doneAtMs, NOW + 2 * MIN);

  const undone = service.transition(done.request, 'undo', NOW + 3 * MIN);
  assert.equal(undone.request.state, 'acknowledged');
  assert.equal(undone.request.doneAtMs, undefined);
  const undone2 = service.transition(undone.request, 'undo', NOW + 4 * MIN);
  assert.equal(undone2.request.state, 'waiting');
  assert.equal(undone2.request.acknowledgedAtMs, undefined);
});

test('service transition: invalid moves are refused with a reason', () => {
  const req = service.create({ id: 'a', kind: 'bill', table: '7', atMs: NOW });
  assert.deepEqual(service.transition(req, 'done', NOW),
    { ok: false, reason: 'not-acknowledged', request: req });
  assert.equal(service.transition(req, 'undo', NOW).reason, 'nothing-to-undo');
  const acked = service.transition(req, 'ack', NOW).request;
  assert.equal(service.transition(acked, 'ack', NOW).reason, 'already-acknowledged');
  const done = service.transition(acked, 'done', NOW).request;
  assert.equal(service.transition(done, 'ack', NOW).reason, 'already-done');
  assert.equal(service.transition(done, 'done', NOW).reason, 'already-done');
  assert.equal(service.transition(req, 'poke', NOW).reason, 'unknown-action');
  assert.equal(service.transition(null, 'ack', NOW).reason, 'invalid-request');
  assert.equal(service.transition({ id: 'x' }, 'ack', NOW).reason, 'invalid-request');
});

/* ---------------- service: cap, strip count, board ---------------- */

test('service prune: cap keeps the newest, default 100', () => {
  const log = Array.from({ length: 105 }, (_, i) => service.create(
    { id: 'r' + i, kind: 'waiter', table: '1', atMs: NOW + i }));
  assert.equal(service.prune(log).length, 100);
  assert.equal(service.prune(log)[0].id, 'r5');
  assert.deepEqual(service.prune(log, 2).map((r) => r.id), ['r103', 'r104']);
  assert.deepEqual(service.prune(null), []);
  assert.equal(service.prune(log, 0).length, 100, 'bad cap falls back to the default');
});

test('service waitingCount: the strip badge, by profile and time window', () => {
  const mk = (id, state, profileId, atMs) => service.create(
    { id, kind: 'waiter', table: '1', state, profileId, atMs });
  const log = [
    mk('a', 'waiting', 'lunch', NOW),
    mk('b', 'waiting', 'lunch', NOW + MIN),
    mk('c', 'acknowledged', 'lunch', NOW),
    mk('d', 'done', 'lunch', NOW),
    mk('e', 'waiting', 'dinner', NOW),
    mk('f', 'waiting', undefined, NOW),
  ];
  assert.equal(service.waitingCount(log), 4, 'every profile');
  assert.equal(service.waitingCount(log, { profileId: 'lunch' }), 2);
  assert.equal(service.waitingCount(log, 'lunch'), 2, 'string shorthand');
  assert.equal(service.waitingCount(log, { profileId: '' }), 1, 'profile-less only');
  assert.equal(service.waitingCount(log, { fromMs: NOW + MIN }), 1);
  assert.equal(service.waitingCount(log, { toMs: NOW }), 3);
  assert.equal(service.waitingCount(null), 0);
});

test('service board: today only, waiting first, oldest first, ageMin', () => {
  const mk = (id, state, atMs, profileId) => service.create(
    { id, kind: 'waiter', table: id, state, profileId, atMs });
  const log = [
    mk('done-old', 'done', NOW - 50 * MIN),
    mk('wait-new', 'waiting', NOW - 5 * MIN),
    mk('ack', 'acknowledged', NOW - 30 * MIN),
    mk('wait-old', 'waiting', NOW - 20 * MIN),
    mk('yesterday', 'waiting', NOW - 24 * 60 * MIN),
    mk('other-profile', 'waiting', NOW - MIN, 'dinner'),
  ];
  const board = service.board(log, { nowMs: NOW, tz: 'UTC' });
  assert.equal(board.day, '2026-12-18');
  assert.deepEqual(board.rows.map((r) => r.id),
    ['wait-old', 'wait-new', 'other-profile', 'ack', 'done-old']);
  assert.deepEqual(board.counts, { waiting: 3, acknowledged: 1, done: 1 });
  const waitOld = board.rows.find((r) => r.id === 'wait-old');
  assert.equal(waitOld.ageMin, 20);
  assert.equal(waitOld.ageMinutes, 20);
  assert.equal(waitOld.state, 'waiting');
  const lunch = service.board(log, { nowMs: NOW, tz: 'UTC', profileId: 'lunch' });
  assert.deepEqual(lunch.rows, [], 'no lunch-profile requests today');
  // Timezone decides "today": 23:30 UTC is already tomorrow in Casablanca
  // only when the offset says so — use a zone far ahead to prove the point.
  const late = mk('late', 'waiting', Date.UTC(2026, 11, 18, 23, 30));
  const tokyo = service.board([late], { nowMs: Date.UTC(2026, 11, 18, 23, 45), tz: 'Asia/Tokyo' });
  assert.equal(tokyo.day, '2026-12-19');
  assert.equal(tokyo.rows.length, 1);
});

/* ---------------- service: storage log ---------------- */

test('service log: append, duplicate refusal, transitionById, discard notice', () => {
  storage.clear();
  const svc = fresh('service');
  assert.deepEqual(svc.loadLog(), { requests: [], notice: null });

  const first = svc.append({ kind: 'waiter', table: '7', profileId: 'lunch' }, NOW);
  assert.equal(first.ok, true);
  assert.equal(first.requests.length, 1);

  const again = svc.append({ kind: 'waiter', table: '7', profileId: 'lunch' }, NOW + MIN);
  assert.equal(again.ok, false);
  assert.equal(again.duplicate, true);
  assert.equal(again.request.id, first.request.id, 'the existing request is handed back');
  assert.equal(svc.loadLog().requests.length, 1, 'no second row stacked');

  const bad = svc.append({ kind: 'chef', table: '7' }, NOW);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.problems, [{ field: 'kind', code: 'kind-invalid' }]);

  const acked = svc.transitionById(first.request.id, 'ack', NOW + 2 * MIN);
  assert.equal(acked.ok, true);
  assert.equal(svc.loadLog().requests[0].state, 'acknowledged');
  assert.equal(svc.transitionById('missing', 'ack', NOW).reason, 'not-found');
  assert.equal(svc.transitionById(first.request.id, 'ack', NOW).reason,
    'already-acknowledged');

  // Cap is enforced on save.
  svc.setCap(2);
  svc.append({ kind: 'bill', table: '1' }, NOW + 10 * MIN);
  svc.append({ kind: 'bill', table: '2' }, NOW + 11 * MIN);
  assert.equal(svc.loadLog().requests.length, 2);
  svc.setCap(100);

  // Corrupt log: discarded with a notice, marker remembers it was seen.
  const store = require('../js/store.js');
  store.save(svc.KEY, { requests: [{ id: 42 }] });
  assert.deepEqual(svc.loadLog(), { requests: [], notice: 'discarded' });
  assert.equal(svc.loadLog().notice, 'discarded', 'hand-deleted after discard still notices');
  svc.ackNotice();
  assert.equal(svc.loadLog().notice, null);
});

/* ---------------- feedback: validate / upsert ---------------- */

test('feedback validate: stars 0 and 6 refused, comment capped at 140', () => {
  assert.equal(feedback.validate({ orderId: 'o1', stars: 5 }).ok, true);
  assert.deepEqual(feedback.validate({ orderId: 'o1', stars: 0 }).problems,
    [{ field: 'stars', code: 'stars-range' }]);
  assert.deepEqual(feedback.validate({ orderId: 'o1', stars: 6 }).problems,
    [{ field: 'stars', code: 'stars-range' }]);
  assert.equal(feedback.validate({ orderId: 'o1', stars: 4.5 }).ok, false, 'integers only');
  assert.equal(feedback.validate({ orderId: '', stars: 5 }).ok, false);
  assert.deepEqual(
    feedback.validate({ orderId: 'o1', stars: 5, comment: 'x'.repeat(141) }).problems,
    [{ field: 'comment', code: 'comment-too-long' }]);
  assert.equal(feedback.validate({ orderId: 'o1', stars: 5, comment: 'x'.repeat(140) }).ok, true);
  assert.equal(feedback.create({ orderId: 'o1', stars: 0 }, NOW), null);
  const rating = feedback.create({ orderId: ' o1 ', stars: 4, comment: '  good\nfood ' }, NOW);
  assert.deepEqual(rating,
    { orderId: 'o1', profileId: undefined, stars: 4, comment: 'good food', atMs: NOW });
});

test('feedback upsert: one rating per order, re-rating replaces', () => {
  const five = feedback.create({ orderId: 'o1', stars: 5, atMs: NOW });
  const three = feedback.create({ orderId: 'o2', stars: 3, atMs: NOW });
  let list = feedback.upsert([], five);
  list = feedback.upsert(list, three);
  assert.equal(list.length, 2);
  const changed = feedback.create({ orderId: 'o1', stars: 2, comment: 'cold', atMs: NOW + MIN });
  const next = feedback.upsert(list, changed);
  assert.equal(next.length, 2, 'still one per order');
  assert.equal(next.find((r) => r.orderId === 'o1').stars, 2);
  assert.equal(list.find((r) => r.orderId === 'o1').stars, 5, 'input list not mutated');
  assert.deepEqual(feedback.upsert(list, { orderId: 'o3', stars: 9, atMs: NOW }), list,
    'invalid rating changes nothing');
});

/* ---------------- feedback: aggregate ---------------- */

test('feedback aggregate: 5 + 3 averages 4.0 with distribution and comments', () => {
  const list = [
    feedback.create({ orderId: 'o1', stars: 5, comment: 'great', atMs: NOW - MIN }),
    feedback.create({ orderId: 'o2', stars: 3, comment: 'ok', atMs: NOW }),
    feedback.create({ orderId: 'o3', stars: 1, comment: 'old', atMs: NOW - 40 * 24 * 60 * MIN }),
  ];
  const agg = feedback.aggregate(list, { days: 30, nowMs: NOW, tz: 'UTC' });
  assert.equal(agg.count, 2, 'the 40-day-old rating is outside the window');
  assert.equal(agg.average, 4.0);
  assert.deepEqual(agg.distribution, [0, 0, 1, 0, 1]);
  assert.deepEqual(agg.comments.map((c) => c.comment), ['ok', 'great'], 'newest first');
  assert.equal(agg.from, '2026-11-19');
  assert.equal(agg.to, '2026-12-18');
});

test('feedback aggregate: empty state is zeros and a null average', () => {
  const agg = feedback.aggregate([], { nowMs: NOW, tz: 'UTC' });
  assert.equal(agg.count, 0);
  assert.equal(agg.average, null);
  assert.deepEqual(agg.distribution, [0, 0, 0, 0, 0]);
  assert.deepEqual(agg.comments, []);
  assert.equal(feedback.aggregate(null, { nowMs: NOW }).count, 0);
  assert.equal(feedback.aggregate([{ junk: true }], { nowMs: NOW }).average, null);
});

test('feedback aggregate: half-up rounding, profile filter, dayKeyFn injection', () => {
  const mk = (id, stars, atMs, profileId) => feedback.create(
    { orderId: id, stars, atMs, profileId });
  // (5+4+4+4)/4 = 4.25 -> 4.3 half-up, never 4.2.
  const list = [mk('a', 5, NOW), mk('b', 4, NOW), mk('c', 4, NOW), mk('d', 4, NOW),
    mk('e', 1, NOW, 'dinner')];
  assert.equal(feedback.aggregate(list, { nowMs: NOW, tz: 'UTC', profileId: '' }).average, 4.3);
  assert.equal(feedback.aggregate(list, { nowMs: NOW, tz: 'UTC' }).count, 5);
  assert.equal(feedback.aggregate(list, { nowMs: NOW, tz: 'UTC', profileId: 'dinner' }).average, 1);
  // Injected day keys replace timezone bucketing entirely.
  const byFn = feedback.aggregate(list, {
    nowMs: NOW, days: 1, dayKeyFn: (ms) => (ms === NOW ? '2026-12-18' : '2026-01-01'),
  });
  assert.equal(byFn.count, 5);
  assert.equal(byFn.from, '2026-12-18');
  // Timezone bucketing: 23:30 UTC on the 18th is the 19th in Tokyo, so a
  // 1-day window ending on the 19th Tokyo time includes it and UTC does not
  // include it in a window ending on the 18th... both windows end "today"
  // locally; the rating's local day is what matters.
  const late = [mk('late', 5, Date.UTC(2026, 11, 18, 23, 30))];
  const tokyo = feedback.aggregate(late,
    { days: 1, nowMs: Date.UTC(2026, 11, 19, 1, 0), tz: 'Asia/Tokyo' });
  assert.equal(tokyo.count, 1);
  assert.equal(tokyo.to, '2026-12-19');
});

/* ---------------- feedback: receipt model ---------------- */

function sampleOrder(extra) {
  return orders.makeOrder({
    id: 'o1', atMs: NOW, table: '7', currency: 'MAD', profileId: 'lunch',
    lines: [
      { itemId: 'a', name: 'Tagine', optionsLabel: 'spicy', note: 'no nuts', qty: 2, unitMinor: 5000 },
      { itemId: 'b', name: 'Mint tea', qty: 1, unitMinor: 1500 },
    ],
    subtotalMinor: 11500, discountMinor: 1000, code: 'WELCOME',
    taxMinor: 1050, taxPercent: 10, serviceMinor: 525, servicePercent: 5,
    deliveryMinor: 700, mode: 'delivery', totalMinor: 12775,
    ...(extra || {}),
  });
}

test('receipt model: money rows mirror the order, in order, total last', () => {
  const receipt = feedback.receiptModel(sampleOrder(),
    { restaurant: { name: { en: 'Café Atlas' }, currency: 'MAD' } });
  assert.equal(receipt.restaurantName, 'Café Atlas');
  assert.equal(receipt.table, '7');
  assert.equal(receipt.orderId, 'o1');
  assert.equal(receipt.profileId, 'lunch');
  assert.deepEqual(receipt.moneyRows.map((r) => r.key),
    ['subtotal', 'discount', 'tax', 'service', 'delivery', 'total']);
  assert.deepEqual(receipt.moneyRows.map((r) => [r.minor, r.sign]), [
    [11500, ''], [1000, '−'], [1050, '+'], [525, '+'], [700, '+'], [12775, ''],
  ]);
  assert.equal(receipt.moneyRows[1].code, 'WELCOME');
  assert.equal(receipt.moneyRows[2].percent, 10);
  assert.equal(receipt.moneyRows[2].included, false);
  assert.deepEqual(receipt.lines[0], {
    qty: 2, name: 'Tagine', optionsLabel: 'spicy', note: 'no nuts',
    unitMinor: 5000, lineMinor: 10000,
  });
  assert.equal(receipt.totalMinor, 12775);
  assert.equal(receipt.paid, false);
  assert.equal(receipt.paidNote, true, 'pay-at-the-counter note shows by default');
});

test('receipt model: plain order is total-only; included tax; paid flag', () => {
  const plain = feedback.receiptModel(orders.makeOrder({
    id: 'o2', atMs: NOW, table: '3', totalMinor: 5000,
    lines: [{ name: 'Soup', qty: 1, unitMinor: 5000 }],
  }), { name: 'Café Atlas' });
  assert.deepEqual(plain.moneyRows.map((r) => r.key), ['total'],
    'no extras, no subtotal row repeating the total');
  assert.equal(plain.restaurantName, 'Café Atlas', 'bare restaurant object works');

  const included = feedback.receiptModel(sampleOrder(
    { pricesIncludeTax: true, deliveryMinor: 0, mode: 'pickup' }), null, { paid: true });
  const tax = included.moneyRows.find((r) => r.key === 'tax');
  assert.equal(tax.sign, '', 'included tax is not added again');
  assert.equal(tax.included, true);
  assert.equal(included.moneyRows.some((r) => r.key === 'delivery'), false);
  assert.equal(included.paid, true);
  assert.equal(included.paidNote, false);
  assert.equal(feedback.receiptModel({ ...sampleOrder(), paid: true }, null).paidNote, false,
    'paid on the order record counts too');
});

/* ---------------- outbox: create / transitions ---------------- */

test('outbox create + enqueue: one entry per order, sent never re-queued', () => {
  const entry = outbox.create({ id: 'o1', atMs: NOW - MIN }, NOW);
  assert.deepEqual(entry, {
    orderId: 'o1', state: 'queued', attempts: 0, nextRetryMs: NOW,
    lastError: null, queuedAtMs: NOW - MIN, updatedAtMs: NOW,
  });
  assert.equal(outbox.create({}, NOW), null);
  assert.equal(outbox.create('o2', NOW).orderId, 'o2');

  const first = outbox.enqueue([], { id: 'o1', atMs: NOW }, NOW);
  assert.equal(first.added, true);
  const again = outbox.enqueue(first.entries, { id: 'o1', atMs: NOW }, NOW + MIN);
  assert.equal(again.added, false);
  assert.equal(again.entries.length, 1);
  const sent = { ...first.entry, state: 'sent', sentAtMs: NOW, nextRetryMs: null };
  assert.equal(outbox.enqueue([sent], { id: 'o1' }, NOW + MIN).added, false);
  assert.equal(outbox.pendingCount([sent, first.entry]), 1);
});

test('outbox transition: queue/start/sent/failed/retry, sent is terminal', () => {
  const queued = outbox.create('o1', NOW);
  assert.equal(outbox.transition(queued, 'retry', { nowMs: NOW }).reason, 'already-queued');
  assert.equal(outbox.transition(queued, 'sent', { nowMs: NOW }).reason, 'not-sending');
  assert.equal(outbox.transition(queued, 'failed', { nowMs: NOW }).reason, 'not-sending');

  const sending = outbox.transition(queued, 'start', { nowMs: NOW });
  assert.equal(sending.ok, true);
  assert.equal(sending.entry.state, 'sending');
  assert.equal(sending.entry.attempts, 1, 'attempts count sends started');
  assert.equal(queued.state, 'queued', 'input is not mutated');
  assert.equal(outbox.transition(sending.entry, 'start', { nowMs: NOW }).reason,
    'already-sending');
  assert.equal(outbox.transition(sending.entry, 'retry', { nowMs: NOW }).reason, 'in-flight');

  const failed = outbox.transition(sending.entry, 'failed',
    { nowMs: NOW, error: new Error('offline\nagain') });
  assert.equal(failed.entry.state, 'failed');
  assert.equal(failed.entry.lastError, 'offline again');
  assert.equal(failed.entry.nextRetryMs, NOW + 30 * 1000, 'first backoff is 30s');

  const retried = outbox.transition(failed.entry, 'retry', { nowMs: NOW + MIN });
  assert.equal(retried.entry.state, 'queued');
  assert.equal(retried.entry.nextRetryMs, NOW + MIN, 'manual retry is due now');
  assert.equal(retried.entry.attempts, 1, 'attempts survive a manual retry');

  const resent = outbox.transition(
    outbox.transition(retried.entry, 'start', { nowMs: NOW + MIN }).entry,
    'sent', { nowMs: NOW + MIN });
  assert.equal(resent.entry.state, 'sent');
  assert.equal(resent.entry.sentAtMs, NOW + MIN);
  assert.equal(resent.entry.nextRetryMs, null);
  assert.equal(resent.entry.lastError, null);
  for (const action of outbox.ACTIONS) {
    assert.equal(outbox.transition(resent.entry, action, { nowMs: NOW }).reason,
      'already-sent', 'sent refuses ' + action);
  }
  assert.equal(outbox.transition(queued, 'poke', { nowMs: NOW }).reason, 'unknown-action');
  assert.equal(outbox.transition(null, 'start', { nowMs: NOW }).reason, 'invalid-entry');
});

test('outbox backoff: 30s, 1m, 2m, 5m, then 10m flat', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 20].map((n) => outbox.backoff(n)),
    [30, 60, 120, 300, 600, 600, 600].map((s) => s * 1000));
  assert.equal(outbox.backoff(0), 30 * 1000);
  assert.equal(outbox.backoff(undefined), 30 * 1000);
  // The schedule drives nextRetryMs as attempts grow.
  let entry = { ...outbox.create('o1', NOW), attempts: 3, state: 'sending' };
  entry = outbox.transition(entry, 'failed', { nowMs: NOW, error: 'x' }).entry;
  assert.equal(entry.nextRetryMs, NOW + 2 * MIN, 'third failure waits 2m');
});

/* ---------------- outbox: plan + send-all ---------------- */

function entryAt(id, queuedAtMs, extra) {
  return { ...outbox.create({ id, atMs: queuedAtMs }, queuedAtMs), ...(extra || {}) };
}

test('outbox sendAllPlan: oldest first, due only, offline is empty', () => {
  const entries = [
    entryAt('newer', NOW - MIN),
    entryAt('older', NOW - 10 * MIN),
    entryAt('not-due', NOW - 20 * MIN, { state: 'failed', attempts: 2, nextRetryMs: NOW + MIN }),
    entryAt('due-failed', NOW - 5 * MIN, { state: 'failed', attempts: 1, nextRetryMs: NOW - MIN }),
    entryAt('sent', NOW - 30 * MIN, { state: 'sent', attempts: 1, nextRetryMs: null }),
    entryAt('sending', NOW - 40 * MIN, { state: 'sending', attempts: 1 }),
  ];
  assert.deepEqual(outbox.sendAllPlan(entries, NOW, true).map((e) => e.orderId),
    ['older', 'due-failed', 'newer']);
  assert.deepEqual(outbox.sendAllPlan(entries, NOW, false), [], 'offline: nothing fires');
  assert.deepEqual(outbox.sendAllPlan(entries, { nowMs: NOW, online: false }), []);
  assert.equal(outbox.isDue(entries[2], NOW), false);
  assert.equal(outbox.isDue(entries[3], NOW), true);
});

test('outbox runSendAll: sequential oldest-first, stops at first failure', async () => {
  const entries = [entryAt('c', NOW - MIN), entryAt('a', NOW - 10 * MIN),
    entryAt('b', NOW - 5 * MIN)];
  const calls = [];
  const result = await outbox.runSendAll(entries, async (entry) => {
    calls.push(entry.orderId);
    if (entry.orderId === 'b') throw new Error('connection dropped');
    return true;
  }, NOW, true);
  assert.deepEqual(calls, ['a', 'b'], 'oldest first, c never attempted');
  assert.equal(result.sent, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.stoppedAt, 'b');
  assert.equal(result.offline, false);
  assert.deepEqual(result.results, [
    { orderId: 'a', ok: true, error: null },
    { orderId: 'b', ok: false, error: 'connection dropped' },
  ]);
  const byId = Object.fromEntries(result.entries.map((e) => [e.orderId, e]));
  assert.equal(byId.a.state, 'sent');
  assert.equal(byId.b.state, 'failed');
  assert.equal(byId.b.attempts, 1);
  assert.equal(byId.b.nextRetryMs, NOW + 30 * 1000);
  assert.equal(byId.c.state, 'queued', 'untouched after the stop');
  assert.equal(byId.c.attempts, 0);
  assert.deepEqual(result.entries.map((e) => e.orderId), ['c', 'a', 'b'],
    'original list order preserved for persistence');
  assert.equal(entries[1].state, 'queued', 'inputs not mutated');
});

test('outbox runSendAll: all succeed; false return is a failure; offline no-fire', async () => {
  const entries = [entryAt('a', NOW - 2 * MIN), entryAt('b', NOW - MIN)];
  const ok = await outbox.runSendAll(entries, async () => {}, NOW, true);
  assert.equal(ok.sent, 2);
  assert.equal(ok.stoppedAt, null);
  assert.ok(ok.entries.every((e) => e.state === 'sent'));

  const refused = await outbox.runSendAll(entries, async () => false, NOW, true);
  assert.equal(refused.failed, 1);
  assert.equal(refused.results[0].error, 'send-returned-false');
  assert.equal(refused.entries.find((e) => e.orderId === 'b').attempts, 0);

  let fired = 0;
  const offline = await outbox.runSendAll(entries, async () => { fired += 1; }, NOW, false);
  assert.equal(fired, 0, 'sendFn never called offline');
  assert.equal(offline.offline, true);
  assert.deepEqual(offline.results, []);
  assert.deepEqual(offline.entries, entries, 'entries unchanged offline');
});

/* ---------------- outbox: prune + stale recovery ---------------- */

test('outbox pruneOutbox: pruned orders drop, queued drops are reported', () => {
  const entries = [
    entryAt('keep-queued', NOW),
    entryAt('drop-queued', NOW),
    entryAt('drop-sent', NOW, { state: 'sent', attempts: 1, nextRetryMs: null }),
    entryAt('drop-failed', NOW, { state: 'failed', attempts: 2, nextRetryMs: NOW + MIN }),
  ];
  const pruned = outbox.pruneOutbox(entries, ['keep-queued']);
  assert.deepEqual(pruned.entries.map((e) => e.orderId), ['keep-queued']);
  assert.equal(pruned.droppedCount, 3);
  assert.deepEqual(pruned.dropped.map((e) => e.orderId),
    ['drop-queued', 'drop-sent', 'drop-failed']);
  assert.equal(pruned.droppedQueuedCount, 2, 'queued + failed are unsent, never silent');
  assert.deepEqual(pruned.droppedQueued.map((e) => e.orderId),
    ['drop-queued', 'drop-failed']);
  // Surviving orders may be passed as records or a Set.
  assert.equal(outbox.pruneOutbox(entries, [{ id: 'keep-queued' }]).droppedCount, 3);
  assert.equal(outbox.pruneOutbox(entries, new Set(['keep-queued'])).droppedCount, 3);
  assert.equal(outbox.pruneOutbox(entries, entries.map((e) => e.orderId)).droppedCount, 0);
});

test('outbox recoverStale: a stuck sending entry goes back to queued', () => {
  const stuck = entryAt('stuck', NOW - 60 * MIN,
    { state: 'sending', attempts: 1, updatedAtMs: NOW - 10 * MIN });
  const freshSending = entryAt('fresh', NOW - MIN,
    { state: 'sending', attempts: 1, updatedAtMs: NOW - MIN });
  const recovered = outbox.recoverStale([stuck, freshSending], NOW);
  assert.equal(recovered[0].state, 'queued');
  assert.equal(recovered[0].nextRetryMs, NOW);
  assert.equal(recovered[1].state, 'sending', 'a live send is left alone');
});
