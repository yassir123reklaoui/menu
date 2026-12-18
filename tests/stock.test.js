// Round 5: stock counts that run out. Decrement on the device that logs the
// order, zero means sold out for guests, and a cart asking for more than
// remains is flagged rather than trimmed.
const test = require('node:test');
const assert = require('node:assert/strict');
const stock = require('../js/stock.js');
const availability = require('../js/availability.js');
const cart = require('../js/cart.js');
const orders = require('../js/orders.js');

const TZ = 'Africa/Casablanca';
const NOON = Date.UTC(2026, 11, 18, 12, 0);
const item = (extra) => ({ id: 'tagine', priceMinor: 6500, available: true, name: { en: 'Tagine' }, ...(extra || {}) });

test('an untracked item is untouched; a tracked one decrements', () => {
  const items = [item(), item({ id: 'tea', stockQty: 5 })];
  const result = stock.decrement(items, [
   { itemId: 'tagine', qty: 3 },
   { itemId: 'tea', qty: 2 },
  ]);
  assert.equal(result.items[0].stockQty, undefined);
  assert.equal(result.items[1].stockQty, 3);
  assert.deepEqual(result.changed, [{ id: 'tea', from: 5, to: 3 }]);
});

test('merged lines of one item are summed before the decrement', () => {
  const items = [item({ stockQty: 5 })];
  const result = stock.decrement(items, [
   { itemId: 'tagine', qty: 2, choices: { size: 'normal' } },
   { itemId: 'tagine', qty: 2, choices: { size: 'large' } },
  ]);
  assert.equal(result.items[0].stockQty, 1);
});

test('stock floors at zero and reports the zero crossing once', () => {
  const items = [item({ stockQty: 2 })];
  const result = stock.decrement(items, [{ itemId: 'tagine', qty: 5 }]);
  assert.equal(result.items[0].stockQty, 0);
  assert.deepEqual(result.changed, [{ id: 'tagine', from: 2, to: 0 }]);
  const again = stock.decrement(result.items, [{ itemId: 'tagine', qty: 1 }]);
  assert.equal(again.items[0].stockQty, 0);
  assert.deepEqual(again.changed, [], 'no change, no revision');
});

test('restock is just a new count, and the threshold decides "low"', () => {
  const shop = { lowStockThreshold: 3 };
  assert.equal(stock.isLow(item({ stockQty: 3 }), stock.threshold(shop)), true);
  assert.equal(stock.isLow(item({ stockQty: 4 }), stock.threshold(shop)), false);
  assert.equal(stock.isLow(item({ stockQty: 0 }), stock.threshold(shop)), false, 'zero is out, not low');
  assert.equal(stock.isLow(item(), stock.threshold(shop)), false);
  assert.equal(stock.threshold({}), stock.DEFAULT_LOW);
});

test('zero stock is the same guest treatment as the sold-out switch', () => {
  const out = availability.status(item({ stockQty: 0 }), NOON, TZ);
  assert.equal(out.available, false);
  assert.equal(out.reason, 'sold-out');
  assert.equal(out.stock, 0);
  const low = availability.status(item({ stockQty: 2 }), NOON, TZ);
  assert.equal(low.available, true);
  assert.equal(low.stock, 2);
  const untracked = availability.status(item(), NOON, TZ);
  assert.equal(untracked.stock, null);
});

test('a cart asking for more than remains is flagged, never trimmed', () => {
  const items = { tagine: item({ stockQty: 2 }), tea: item({ id: 'tea', stockQty: 5 }) };
  let basket = cart.createCart();
  basket = cart.addLine(basket, 'tagine', 3);
  basket = cart.addLine(basket, 'tea', 2);
  const problems = stock.cartProblems(basket.lines, items);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].itemId, 'tagine');
  assert.equal(problems[0].want, 3);
  assert.equal(problems[0].remaining, 2);
  const reduced = cart.setLineQty(basket, basket.lines[0].key, 2);
  assert.deepEqual(stock.cartProblems(reduced.lines, items), []);
});

test('low items are listed lowest first for the console warning', () => {
  const items = [item({ id: 'a', stockQty: 2 }), item({ id: 'b', stockQty: 0 }), item({ id: 'c', stockQty: 9 })];
  const low = stock.lowItems(items, { lowStockThreshold: 3 });
  assert.deepEqual(low.map((entry) => entry.id), ['b', 'a']);
});

test('validation refuses a negative or fractional count', () => {
  assert.deepEqual(stock.problems(item({ stockQty: 2 }), 'items[0]'), []);
  assert.equal(stock.problems(item({ stockQty: -1 }), 'items[0]').length, 1);
  assert.equal(stock.problems(item({ stockQty: 1.5 }), 'items[0]').length, 1);
  assert.deepEqual(stock.restaurantProblems({ lowStockThreshold: 3 }), []);
  assert.equal(stock.restaurantProblems({ lowStockThreshold: -2 }).length, 1);
});

test('an order logged on this device takes the stock out of the menu document', () => {
  const storage = new Map();
  globalThis.localStorage = {
   getItem: (k) => (storage.has(k) ? storage.get(k) : null),
   setItem: (k, v) => { storage.set(k, String(v)); },
   removeItem: (k) => { storage.delete(k); },
  };
  for (const name of ['menu', 'store', 'orders']) delete require.cache[require.resolve('../js/' + name + '.js')];
  const menu = require('../js/menu.js');
  menu.resetToSeed();
  const doc = JSON.parse(menu.exportJSON());
  doc.items[0].stockQty = 2;
  assert.equal(menu.setMenu(doc).ok, true);
  const basket = cart.addLine(cart.createCart(), doc.items[0].id, 2);
  const lines = basket.lines.map((line) => ({ itemId: line.itemId, qty: line.qty, unitMinor: 100, lineMinor: 100 }));
  orders.append({ totalMinor: 200, currency: 'MAD', lines, atMs: NOON });
  const after = stock.decrement(menu.getMenu().items, basket.lines);
  assert.equal(after.items[0].stockQty, 0);
  assert.equal(menu.setMenu({ ...menu.getMenu(), items: after.items }, { summary: 'Stock after order' }).ok, true);
  const stored = JSON.parse(menu.exportJSON());
  assert.equal(stored.items[0].stockQty, 0);
  assert.equal(availability.status(stored.items[0], NOON, TZ).reason, 'sold-out');
  assert.ok(menu.listRevisions().some((rev) => /Stock/.test(rev.summary)), 'stock is revisioned');
  menu.resetToSeed();
});
