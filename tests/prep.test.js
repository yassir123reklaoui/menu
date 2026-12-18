// Round 7: prep-time estimates and kitchen load. Hand-computed cases for the
// documented rule (longest dish + one minute per pair of plates beyond the
// first two + what the board still has to cook), the closed restaurant and
// the estimate accuracy.
const test = require('node:test');
const assert = require('node:assert/strict');
const prep = require('../js/prep.js');
const hours = require('../js/hours.js');

const TZ = 'Africa/Casablanca';
const MIN = 60000;
const at = (h, m) => hours.localToUtc(TZ, 2026, 12, 18, h, m);
const HOURS = { mon: [['11:00', '22:00']], tue: [['11:00', '22:00']], wed: [['11:00', '22:00']],
 thu: [['11:00', '22:00']], fri: [['11:00', '22:00']], sat: [['11:00', '22:00']], sun: [['11:00', '22:00']] };
const MENU = {
 restaurant: { name: { en: 'Café Atlas' }, currency: 'MAD', timezone: TZ, hours: HOURS },
 categories: [
  { id: 'breakfast', name: { en: 'Breakfast' }, prepMinutes: 6 },
  { id: 'mains', name: { en: 'Mains' }, prepMinutes: 18 },
  { id: 'drinks', name: { en: 'Drinks' } },
 ],
 items: [
  { id: 'msemen', categoryId: 'breakfast', name: { en: 'Msemen' } },
  { id: 'tagine', categoryId: 'mains', name: { en: 'Tagine' } },
  { id: 'tea', categoryId: 'drinks', name: { en: 'Mint Tea' } },
 ],
};
const order = (over) => ({
 id: 'o' + Math.random().toString(36).slice(2, 7), atMs: at(12, 0), totalMinor: 1000,
 statusHistory: [{ status: 'new', atMs: at(12, 0) }],
 lines: [{ itemId: 'tagine', name: 'Tagine', qty: 1, unitMinor: 1000, lineMinor: 1000 }],
 ...over,
});

test('no category configured means no estimate at all', () => {
  const bare = { restaurant: MENU.restaurant, categories: [{ id: 'mains', name: { en: 'Mains' } }], items: MENU.items };
  const result = prep.estimate({ menu: bare, lines: [{ itemId: 'tagine', qty: 1 }], orders: [], nowMs: at(12, 0), tz: TZ });
  assert.equal(result.available, false);
  assert.equal(result.minutes, null);
  assert.equal(result.readyAtMs, null);
});

test('base is the longest dish in the cart, volume one minute per pair beyond two', () => {
  const lines = [{ itemId: 'tagine', qty: 1 }, { itemId: 'msemen', qty: 2 }];
  const base = prep.baseMinutes(MENU, lines);
  assert.equal(base.configured, true);
  assert.equal(base.minutes, 18, 'the tagine, not the msemen');
  assert.equal(base.volume, 1, '3 plates -> ceil(3/2)-1 = 1');
  const one = prep.estimate({ menu: MENU, lines: [{ itemId: 'tagine', qty: 1 }], orders: [], nowMs: at(12, 0), tz: TZ });
  assert.equal(one.minutes, 18, 'one plate, empty board');
  const five = prep.estimate({ menu: MENU, lines: [{ itemId: 'tagine', qty: 5 }], orders: [], nowMs: at(12, 0), tz: TZ });
  assert.equal(five.minutes, 20, '18 + ceil(5/2)-1 = 2');
  const drink = prep.estimate({ menu: MENU, lines: [{ itemId: 'tea', qty: 2 }], orders: [], nowMs: at(12, 0), tz: TZ });
  assert.equal(drink.available, false, 'a dish nobody estimated is never promised a time');
  const mixed = prep.estimate({ menu: MENU, lines: [{ itemId: 'tea', qty: 2 }, { itemId: 'tagine', qty: 1 }], orders: [], nowMs: at(12, 0), tz: TZ });
  assert.equal(mixed.available, true, 'one estimated dish is enough for the cart');
  assert.equal(mixed.minutes, 19, '18 for the tagine + 1 for the third plate (the drink adds no base)');
});

test('the board load is what the kitchen still has to cook, floored at a minute', () => {
  const now = at(12, 20);
  const board = [
   // 18-minute dish placed 2 minutes ago: 16 minutes left.
   order({ atMs: now - 2 * MIN }),
   // placed 5 minutes ago: 13 left.
   order({ atMs: now - 5 * MIN }),
   // placed an hour ago: nothing left to wait for, but still one minute of work.
   order({ atMs: now - 60 * MIN }),
  ];
  const load = prep.loadMinutes(board, MENU, now);
  assert.equal(load.active, 3);
  assert.equal(load.minutes, 16 + 13 + 1);
  const result = prep.estimate({ menu: MENU, lines: [{ itemId: 'tagine', qty: 1 }], orders: board, nowMs: now, tz: TZ });
  assert.equal(result.minutes, 18 + 30);
  assert.equal(result.activeOrders, 3);
  assert.equal(result.readyAtMs, now + 48 * MIN);
});

test('ready and served orders are not kitchen load any more', () => {
  const now = at(12, 20);
  const board = [
   order({ atMs: now - 3 * MIN, statusHistory: [{ status: 'new', atMs: now - 3 * MIN }, { status: 'ready', atMs: now - MIN }] }),
   order({ atMs: now - 3 * MIN, statusHistory: [{ status: 'new', atMs: now - 3 * MIN }, { status: 'preparing', atMs: now - 2 * MIN }, { status: 'ready', atMs: now - MIN }, { status: 'served', atMs: now }] }),
  ];
  assert.equal(prep.loadMinutes(board, MENU, now).minutes, 0);
});

test('a closed restaurant never promises a time before it opens', () => {
  const now = at(9, 0); // closed: opens 11:00
  const result = prep.estimate({ menu: MENU, lines: [{ itemId: 'tagine', qty: 1 }], orders: [], nowMs: now, tz: TZ });
  assert.equal(result.available, true);
  assert.equal(result.openNow, false);
  assert.equal(result.closed, true);
  const opens = hours.localToUtc(TZ, 2026, 12, 18, 11, 0);
  assert.equal(result.nextOpenMs, opens);
  assert.equal(result.readyAtMs, opens + 18 * MIN);
});

test('the estimate is capped so a busy board cannot promise hours', () => {
  const now = at(12, 0);
  const board = Array.from({ length: 30 }, (_, i) => order({ atMs: now - i * MIN }));
  const result = prep.estimate({ menu: MENU, lines: [{ itemId: 'tagine', qty: 1 }], orders: board, nowMs: now, tz: TZ });
  assert.equal(result.minutes, prep.MAX_TOTAL_MINUTES);
});

test('accuracy compares the promise with the actual Ready time', () => {
  const base = at(12, 0);
  const done = (estimateMinutes, actualMinutes) => order({
   atMs: base, estimateMinutes,
   statusHistory: [{ status: 'new', atMs: base },
    ...(actualMinutes === null ? [] : [{ status: 'ready', atMs: base + actualMinutes * MIN }])],
  });
  const orders = [done(12, 15), done(20, 17), done(10, null), order({ atMs: base, statusHistory: [] })];
  const report = prep.accuracy(orders, { days: 7, nowMs: at(18, 0), tz: TZ });
  assert.equal(report.count, 2, 'unfinished and estimate-less orders are left out');
  assert.equal(report.meanAbsMinutes, 3, '(3 + 3) / 2');
  assert.equal(report.meanSignedMinutes, 0, '+3 and -3 cancel');
  assert.equal(report.late, 1);
  assert.equal(report.early, 1);
  const empty = prep.accuracy([], { days: 30, nowMs: at(18, 0), tz: TZ });
  assert.deepEqual(empty, { count: 0, meanAbsMinutes: null, meanSignedMinutes: null, late: 0, early: 0 });
});

test('accuracy respects the 7/30-day window', () => {
  const old = order({
   atMs: hours.localToUtc(TZ, 2026, 11, 1, 12, 0), estimateMinutes: 10,
   statusHistory: [{ status: 'new', atMs: hours.localToUtc(TZ, 2026, 11, 1, 12, 0) },
    { status: 'ready', atMs: hours.localToUtc(TZ, 2026, 11, 1, 12, 20) }],
  });
  const now = at(18, 0);
  assert.equal(prep.accuracy([old], { days: 7, nowMs: now, tz: TZ }).count, 0);
  assert.equal(prep.accuracy([old], { days: 30, nowMs: now, tz: TZ }).count, 0, 'December 18 minus 30 days is November 18');
});

test('a board card reads the recorded estimate, or recomputes one', () => {
  const recorded = order({ estimateMinutes: 25 });
  assert.equal(prep.boardEstimate(recorded, MENU), 25);
  const legacy = order({ statusHistory: [] });
  assert.equal(prep.boardEstimate(legacy, MENU), 18, 'recomputed from the lines');
  const unconfigured = order({ lines: [{ itemId: 'tea', qty: 1 }] });
  assert.equal(prep.boardEstimate(unconfigured, MENU), null, 'nothing to show when nothing is set');
});

test('prep minutes are validated as whole minutes in range', () => {
  assert.deepEqual(prep.problems(MENU), []);
  assert.match(prep.problems({ categories: [{ id: 'a', prepMinutes: 0 }] })[0], /1\.\.240/);
  assert.match(prep.problems({ categories: [{ id: 'a', prepMinutes: 400 }] })[0], /1\.\.240/);
  assert.match(prep.problems({ categories: [{ id: 'a', prepMinutes: 7.5 }] })[0], /1\.\.240/);
  assert.deepEqual(prep.problems({ categories: [{ id: 'a' }] }), [], 'absent is fine');
});
