// Availability windows and the sold-out switch, in the restaurant timezone.
const test = require('node:test');
const assert = require('node:assert/strict');
const availability = require('../js/availability.js');
const hours = require('../js/hours.js');

const TZ = 'Africa/Casablanca';
const at = (y, mo, d, h, mi) => hours.localToUtc(TZ, y, mo, d, h, mi);
const breakfast = { id: 'msemen', available: true, availableFrom: '07:00', availableTo: '11:30' };

test('window boundaries: start inclusive, end exclusive', () => {
  assert.equal(availability.status(breakfast, at(2026, 12, 18, 6, 59), TZ).available, false);
  assert.equal(availability.status(breakfast, at(2026, 12, 18, 7, 0), TZ).available, true);
  assert.equal(availability.status(breakfast, at(2026, 12, 18, 11, 29), TZ).available, true);
  const after = availability.status(breakfast, at(2026, 12, 18, 11, 30), TZ);
  assert.equal(after.available, false);
  assert.equal(after.reason, 'outside-window');
  assert.equal(availability.status(breakfast, at(2026, 12, 18, 11, 31), TZ).available, false);
});

test('a window past midnight wraps', () => {
  const late = { id: 'soup', available: true, availableFrom: '18:00', availableTo: '02:00' };
  assert.equal(availability.status(late, at(2026, 12, 18, 17, 59), TZ).available, false);
  assert.equal(availability.status(late, at(2026, 12, 18, 18, 0), TZ).available, true);
  assert.equal(availability.status(late, at(2026, 12, 18, 23, 59), TZ).available, true);
  assert.equal(availability.status(late, at(2026, 12, 19, 0, 0), TZ).available, true);
  assert.equal(availability.status(late, at(2026, 12, 19, 1, 59), TZ).available, true);
  assert.equal(availability.status(late, at(2026, 12, 19, 2, 0), TZ).available, false);
  assert.equal(availability.status(late, at(2026, 12, 19, 12, 0), TZ).available, false);
});

test('no window means all day; a single bound is open-ended', () => {
  assert.equal(availability.status({ id: 'x', available: true }, at(2026, 12, 18, 3, 0), TZ).available, true);
  const fromOnly = { id: 'x', available: true, availableFrom: '18:00' };
  assert.equal(availability.status(fromOnly, at(2026, 12, 18, 17, 0), TZ).available, false);
  assert.equal(availability.status(fromOnly, at(2026, 12, 18, 23, 0), TZ).available, true);
  const toOnly = { id: 'x', available: true, availableTo: '11:30' };
  assert.equal(availability.status(toOnly, at(2026, 12, 18, 3, 0), TZ).available, true);
  assert.equal(availability.status(toOnly, at(2026, 12, 18, 12, 0), TZ).available, false);
});

test('sold out today resets at local midnight', () => {
  const item = { id: 'tagine', available: true, soldOutOn: '2026-12-18' };
  assert.equal(availability.status(item, at(2026, 12, 18, 0, 0), TZ).reason, 'sold-out');
  assert.equal(availability.status(item, at(2026, 12, 18, 23, 59), TZ).reason, 'sold-out');
  assert.equal(availability.status(item, at(2026, 12, 19, 0, 0), TZ).available, true);
  // A stale soldOutOn from yesterday never hides the dish.
  assert.equal(availability.isSoldOut(item, at(2026, 12, 19, 12, 0), TZ), false);
});

test('the owner switch wins over sold-out and window', () => {
  const item = { ...breakfast, available: false, soldOutOn: '2026-12-18' };
  assert.equal(availability.status(item, at(2026, 12, 18, 8, 0), TZ).reason, 'unavailable');
});

test('clock change: repeated and skipped wall-clock hours', () => {
  // 2026-02-15 Africa/Casablanca falls back: 02:00-02:59 happens twice.
  const early = { id: 'x', available: true, availableFrom: '02:15', availableTo: '02:45' };
  const first = Date.UTC(2026, 1, 15, 1, 30); // 02:30 local, first pass (UTC+1)
  const second = Date.UTC(2026, 1, 15, 2, 30); // 02:30 local, second pass (UTC+0)
  assert.equal(hours.localParts(TZ, first).minutes, 150);
  assert.equal(hours.localParts(TZ, second).minutes, 150);
  assert.equal(availability.status(early, first, TZ).available, true);
  assert.equal(availability.status(early, second, TZ).available, true);
  // 2026-03-22 springs forward: 02:00-02:59 never happens, so a window
  // inside it is simply never open that day.
  assert.equal(availability.status(early, Date.UTC(2026, 2, 22, 1, 59), TZ).available, false);
  assert.equal(availability.status(early, Date.UTC(2026, 2, 22, 2, 0), TZ).available, false);
  assert.equal(hours.localParts(TZ, Date.UTC(2026, 2, 22, 2, 0)).minutes, 180);
});

test('sold-out reset on the 23-hour day still lands at local midnight', () => {
  const item = { id: 'x', available: true, soldOutOn: '2026-03-22' };
  assert.equal(availability.status(item, at(2026, 3, 22, 23, 59), TZ).reason, 'sold-out');
  assert.equal(availability.status(item, at(2026, 3, 23, 0, 0), TZ).available, true);
});

test('cart re-validation flags unavailable and missing lines', () => {
  const items = {
    msemen: breakfast,
    tagine: { id: 'tagine', available: true, soldOutOn: '2026-12-18' },
    tea: { id: 'tea', available: true },
  };
  const lines = [
    { key: 'msemen', itemId: 'msemen', qty: 1 },
    { key: 'tagine', itemId: 'tagine', qty: 1 },
    { key: 'tea', itemId: 'tea', qty: 1 },
    { key: 'gone', itemId: 'gone', qty: 1 },
  ];
  const problems = availability.cartProblems(lines, items, at(2026, 12, 18, 11, 31), TZ);
  assert.deepEqual(problems.map((p) => [p.itemId, p.reason]), [
    ['msemen', 'outside-window'],
    ['tagine', 'sold-out'],
    ['gone', 'missing'],
  ]);
  assert.deepEqual(availability.cartProblems(lines.slice(2, 3), items, at(2026, 12, 18, 11, 31), TZ), []);
});

test('validation problems name the field', () => {
  assert.match(availability.problems({ availableFrom: '7am' }, 'items[0]')[0], /availableFrom/);
  assert.match(availability.problems({ availableFrom: '07:00', availableTo: '07:00' }, 'items[0]')[0], /same time/);
  assert.match(availability.problems({ soldOutOn: '2026-02-31' }, 'items[0]')[0], /soldOutOn/);
  assert.deepEqual(availability.problems(breakfast, 'items[0]'), []);
});
