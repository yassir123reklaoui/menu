// Favourites and the honest order-again rebuild.
const test = require('node:test');
const assert = require('node:assert/strict');
const favourites = require('../js/favourites.js');
const hours = require('../js/hours.js');

const TZ = 'Africa/Casablanca';
const NOW = hours.localToUtc(TZ, 2026, 12, 18, 12, 0);
const items = {
  tagine: {
    id: 'tagine', available: true, priceMinor: 6500,
    options: [
      { id: 'size', required: true, choices: [
        { id: 'normal', priceDeltaMinor: 0, default: true },
        { id: 'large', priceDeltaMinor: 1500 },
      ] },
      { id: 'spice', required: false, choices: [
        { id: 'mild', priceDeltaMinor: 0 }, { id: 'hot', priceDeltaMinor: 0 },
      ] },
    ],
  },
  tea: { id: 'tea', available: true, priceMinor: 1500, options: [] },
  soup: { id: 'soup', available: true, priceMinor: 2500, soldOutOn: '2026-12-18', options: [] },
};

test('favourites toggle, dedupe and cap', () => {
  let list = [];
  list = favourites.toggle(list, 'tagine');
  list = favourites.toggle(list, 'tea');
  assert.deepEqual(list, ['tagine', 'tea']);
  assert.equal(favourites.has(list, 'tea'), true);
  list = favourites.toggle(list, 'tagine');
  assert.deepEqual(list, ['tea']);
  assert.deepEqual(favourites.clean(['a', 'a', '', 3, 'b']), ['a', 'b']);
  assert.equal(favourites.clean(Array.from({ length: 500 }, (_, i) => 'i' + i)).length,
    favourites.MAX_FAVOURITES);
});

test('order again restores lines and reports the deleted item', () => {
  const order = { lines: [
    { itemId: 'tagine', name: 'Tagine', qty: 1, unitMinor: 8000, choices: { size: 'large', spice: 'hot' }, note: '' },
    { itemId: 'tea', name: 'Tea', qty: 2, unitMinor: 1500, choices: {}, note: 'no sugar' },
    { itemId: 'gone', name: 'Gone', qty: 1, unitMinor: 1000, choices: {}, note: '' },
  ] };
  const { cart, report } = favourites.rebuild(order, items, { nowMs: NOW, tz: TZ });
  assert.equal(report.restoredLines, 2);
  assert.equal(report.missing, 1);
  assert.equal(report.unavailable, 0);
  assert.equal(report.optionsRemoved, 0);
  assert.equal(report.priceChanged, 0);
  const tagine = cart.lines.find((l) => l.itemId === 'tagine');
  assert.deepEqual(tagine.choices, { size: 'large', spice: 'hot' });
});

test('same item, options and note merge; different note does not', () => {
  const order = { lines: [
    { itemId: 'tea', qty: 1, unitMinor: 1500, choices: {}, note: '' },
    { itemId: 'tea', qty: 2, unitMinor: 1500, choices: {}, note: '' },
    { itemId: 'tea', qty: 1, unitMinor: 1500, choices: {}, note: 'extra mint' },
  ] };
  const { cart, report } = favourites.rebuild(order, items, { nowMs: NOW, tz: TZ });
  assert.equal(report.restoredLines, 2);
  assert.equal(report.restoredQty, 4);
  assert.equal(cart.lines.find((l) => !l.note).qty, 3);
});

test('unknown items are skipped and counted; quantities clamp', () => {
  const order = { lines: [
    { itemId: 'nope', qty: 5, unitMinor: 1 },
    { itemId: 'tea', qty: 250, unitMinor: 1500, choices: {}, note: '' },
    { itemId: 'tea', qty: 10, unitMinor: 1500, choices: {}, note: '' },
  ] };
  const { cart, report } = favourites.rebuild(order, items, { nowMs: NOW, tz: TZ });
  assert.equal(report.missing, 1);
  assert.equal(report.clamped, 2);
  assert.equal(cart.lines[0].qty, favourites.MAX_QTY);
});

test('now-unavailable, removed options and changed prices are reported', () => {
  const order = { lines: [
    { itemId: 'soup', qty: 1, unitMinor: 2500, choices: {}, note: '' },
    // size 'family' no longer exists; spice group choice kept; price moved.
    { itemId: 'tagine', qty: 1, unitMinor: 7000, choices: { size: 'family', spice: 'hot', sauce: 'x' }, note: '' },
  ] };
  const { cart, report } = favourites.rebuild(order, items, { nowMs: NOW, tz: TZ });
  assert.equal(report.unavailable, 1);
  assert.equal(report.restoredLines, 1);
  assert.equal(report.optionsRemoved, 2, 'removed choice and removed group');
  assert.equal(report.priceChanged, 1);
  assert.deepEqual(cart.lines[0].choices, { size: 'normal', spice: 'hot' },
    'required group falls back to its default');
});

test('an old order without recorded choices reports the stand-in defaults', () => {
  const order = { lines: [{ itemId: 'tagine', qty: 1, unitMinor: 6500, note: '' }] };
  const { cart, report } = favourites.rebuild(order, items, { nowMs: NOW, tz: TZ });
  assert.equal(report.optionsRemoved, 1);
  assert.deepEqual(cart.lines[0].choices, { size: 'normal' });
});
