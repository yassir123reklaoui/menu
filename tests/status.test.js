// Round 6: kitchen status over the order log. The legacy `status` field is
// the delivery state ('sent' | 'queued'); kitchen progress is statusHistory.
const test = require('node:test');
const assert = require('node:assert/strict');
const status = require('../js/status.js');
const hours = require('../js/hours.js');

const TZ = 'Africa/Casablanca';
const T0 = Date.UTC(2026, 11, 18, 12, 0);
const MIN = 60000;
const order = (atMs, extra) => ({ id: 'o' + atMs, atMs, status: 'sent', totalMinor: 1000, lines: [], ...extra });

test('full path new -> preparing -> ready -> served, history appended each step', () => {
  let o = order(T0);
  assert.equal(status.current(o), 'new');
  assert.equal(status.next(o), 'preparing');
  assert.equal(status.undoTarget(o), null);
  o = status.move(o, 'preparing', { atMs: T0 + 2 * MIN });
  assert.equal(status.current(o), 'preparing');
  assert.deepEqual(o.statusHistory, [
    { status: 'new', atMs: T0 },
    { status: 'preparing', atMs: T0 + 2 * MIN },
  ], 'a history-less order is seeded with new at its placed time');
  o = status.move(o, 'ready', { atMs: T0 + 12 * MIN });
  assert.equal(status.next(o), 'served');
  assert.equal(status.undoTarget(o), 'preparing');
  o = status.move(o, 'served', { atMs: T0 + 15 * MIN });
  assert.equal(status.current(o), 'served');
  assert.equal(status.next(o), null, 'served is the end of the line');
  assert.equal(status.csvStatus(o), 'served');
  assert.equal(o.status, 'sent', 'the delivery state is untouched');
});

test('skipping, staying put and unknown statuses are refused with reasons', () => {
  const o = order(T0);
  assert.deepEqual(status.canMove(o, 'ready'), { ok: false, reason: 'skip' });
  assert.deepEqual(status.canMove(o, 'served'), { ok: false, reason: 'skip' });
  assert.deepEqual(status.canMove(o, 'new'), { ok: false, reason: 'same' });
  assert.deepEqual(status.canMove(o, 'sent'), { ok: false, reason: 'unknown' },
    'the delivery state is not a kitchen status');
  assert.deepEqual(status.canMove(o, 'bogus'), { ok: false, reason: 'unknown' });
  assert.deepEqual(status.canMove(null, 'preparing'), { ok: false, reason: 'unknown' });
  assert.equal(status.move(o, 'ready', { atMs: T0 }), null, 'a refused move returns null');
});

test('backwards needs an explicit undo, and undo is one step only', () => {
  let o = order(T0);
  o = status.move(o, 'preparing', { atMs: T0 + MIN });
  o = status.move(o, 'ready', { atMs: T0 + 10 * MIN });
  assert.deepEqual(status.canMove(o, 'preparing'), { ok: false, reason: 'backwards' });
  assert.equal(status.move(o, 'preparing', { atMs: T0 + 11 * MIN }), null);
  const undone = status.move(o, 'preparing', { undo: true, atMs: T0 + 11 * MIN });
  assert.equal(status.current(undone), 'preparing');
  assert.equal(undone.statusHistory.length, 4, 'undo appends, it does not erase');
  assert.deepEqual(status.canMove(o, 'new', { undo: true }), { ok: false, reason: 'skip' },
    'even undo may not skip a step');
  assert.deepEqual(status.canMove(o, 'new'), { ok: false, reason: 'backwards' });
});

test('a queued order moves through the kitchen like any other (round 15, owner)', () => {
  // Round 15: cooking and delivery are separate axes. Whether the WhatsApp
  // message went out says nothing about whether the food is ready, so an
  // unsent order can be prepared, readied and served. The board shows the
  // unsent message as its own badge with its own Send action.
  let o = order(T0, { status: 'queued' });
  assert.deepEqual(status.canMove(o, 'preparing'), { ok: true });
  o = status.move(o, 'preparing', { atMs: T0 + MIN });
  assert.deepEqual(status.canMove(o, 'ready'), { ok: true });
  const ready = status.move(o, 'ready', { atMs: T0 + 5 * MIN });
  assert.ok(ready, 'the move produces the new order');
  assert.equal(status.current(ready), 'ready');
  assert.equal(ready.status, 'queued', 'the delivery state is untouched by cooking');
  assert.deepEqual(status.canMove(ready, 'served'), { ok: true });
  assert.deepEqual(status.canMove(ready, 'preparing', { undo: true }), { ok: true });
  assert.deepEqual(status.canMove(ready, 'preparing'), { ok: false, reason: 'backwards' });
  assert.deepEqual(status.canMove(ready, 'new'), { ok: false, reason: 'backwards' });
});

test('old records without history are new; malformed history entries are ignored', () => {
  assert.equal(status.current(order(T0)), 'new');
  assert.equal(status.current({}), 'new');
  assert.equal(status.current(null), 'new');
  const junk = order(T0, {
    statusHistory: [null, { status: 'sent', atMs: T0 }, { status: 'ready', atMs: 'soon' }, { status: 'preparing', atMs: T0 + MIN }],
  });
  assert.equal(status.current(junk), 'preparing', 'the last well-formed entry wins');
  const moved = status.move(order(T0, { statusHistory: 'nope' }), 'preparing', { atMs: T0 + MIN });
  assert.deepEqual(moved.statusHistory, [
    { status: 'new', atMs: T0 }, { status: 'preparing', atMs: T0 + MIN },
  ]);
});

test('move never mutates its input', () => {
  const o = order(T0, { statusHistory: [{ status: 'new', atMs: T0 }] });
  const snapshot = JSON.stringify(o);
  const moved = status.move(o, 'preparing', { atMs: T0 + MIN });
  assert.notEqual(moved, o);
  assert.notEqual(moved.statusHistory, o.statusHistory);
  assert.equal(JSON.stringify(o), snapshot);
  moved.statusHistory[0].atMs = 0;
  assert.equal(o.statusHistory[0].atMs, T0, 'history entries are copied, not shared');
});

test('board groups by status, oldest first, with floored non-negative ages', () => {
  const now = T0 + 30 * MIN;
  const ready = status.move(status.move(order(T0 + 5 * MIN), 'preparing', { atMs: T0 + 6 * MIN }), 'ready', { atMs: T0 + 20 * MIN });
  const served = status.move(ready, 'served', { atMs: T0 + 25 * MIN });
  const { columns } = status.board([
    order(T0 + 10 * MIN),
    order(T0),
    ready,
    served,
    order(now + 5 * MIN), // clock skew: age floors at 0, never negative
    null,
    { id: 'no-time' },
  ], now, TZ);
  assert.deepEqual(columns.new.map((e) => e.order.atMs), [T0, T0 + 10 * MIN, now + 5 * MIN]);
  assert.deepEqual(columns.new.map((e) => e.ageMinutes), [30, 20, 0]);
  assert.equal(columns.ready.length, 1);
  assert.equal(columns.ready[0].status, 'ready');
  assert.equal(columns.ready[0].ageMinutes, 25);
  assert.equal(columns.served.length, 1, 'served orders are included in their column');
  assert.equal(columns.preparing.length, 0);
  assert.doesNotThrow(() => status.board([], now, 'Not/AZone'), 'a bad tz is validated, not thrown');
});

test('average ready minutes: unfinished ignored, last ready wins, window by local day', () => {
  const local = (d, h, m) => hours.localToUtc(TZ, 2026, 12, d, h, m);
  const readyIn = (atMs, minutes) => order(atMs, {
    statusHistory: [
      { status: 'new', atMs },
      { status: 'preparing', atMs: atMs + MIN },
      { status: 'ready', atMs: atMs + minutes * MIN },
    ],
  });
  const undone = order(local(18, 10, 0), {
    statusHistory: [
      { status: 'new', atMs: local(18, 10, 0) },
      { status: 'preparing', atMs: local(18, 10, 1) },
      { status: 'ready', atMs: local(18, 10, 10) },
      { status: 'preparing', atMs: local(18, 10, 11) },
      { status: 'ready', atMs: local(18, 10, 20) },
    ],
  });
  const log = [
    readyIn(local(18, 12, 0), 12),
    readyIn(local(17, 20, 0), 18),
    undone, // counts 20 (the last ready), not 10
    order(local(18, 11, 0), { statusHistory: [{ status: 'preparing', atMs: local(18, 11, 2) }] }),
    order(local(18, 11, 30)), // never started
    readyIn(local(10, 12, 0), 60), // outside the 7-day window, inside 30
  ];
  const nowMs = local(18, 21, 0);
  const week = status.averageReadyMinutes(log, { nowMs, days: 7, tz: TZ });
  assert.equal(week.count, 3);
  assert.equal(week.averageMinutes, 16.7, '(12 + 18 + 20) / 3, one decimal');
  const month = status.averageReadyMinutes(log, { nowMs, days: 30, tz: TZ });
  assert.equal(month.count, 4);
  assert.equal(month.averageMinutes, 27.5, '(12 + 18 + 20 + 60) / 4');
  assert.deepEqual(status.averageReadyMinutes([], { nowMs, days: 7, tz: TZ }),
    { count: 0, averageMinutes: null });
  assert.deepEqual(status.averageReadyMinutes([order(local(18, 9, 0))], { nowMs, days: 7, tz: TZ }),
    { count: 0, averageMinutes: null }, 'nothing ready yet is null, not zero');
});
