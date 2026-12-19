// Round 24 defects logged by Instinct in BUGS.md: each reproduction from the
// entry, asserted fixed. Integration wiring is checked against the shipped
// sources because this machine has no Chrome for the browser harness.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Delivery = require('../js/delivery.js');
const Loyalty = require('../js/loyalty.js');
const Branches = require('../js/branches.js');
const Import = require('../js/menu-import.js');
const Orders = require('../js/orders.js');
const Menu = require('../js/menu.js');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('delivery: missing distance is refused, never quoted as 0 km', () => {
  const zones = [{ id: 'near', maxKm: 3, feeMinor: 1000 }];
  assert.deepEqual(Delivery.quote(zones, null, 10000), { ok: false, reason: 'no-distance' });
  assert.equal(Delivery.quote(zones, '', 10000).reason, 'no-distance');
  assert.equal(Delivery.quote(zones, undefined, 10000).reason, 'no-distance');
  assert.equal(Delivery.quote(zones, 0, 10000).ok, true);
});

test('delivery: capacity counts placed and preparing orders already in flight', () => {
  const assigned = Delivery.assignDriver(
    [{ id: 'd1', name: 'One', capacity: 1 }, { id: 'd2', name: 'Two', capacity: 1 }],
    [{ driverId: 'd1', state: 'preparing' }, { driverId: 'd1', state: 'placed' }]);
  assert.equal(assigned.ok, true);
  assert.equal(assigned.driver.id, 'd2');
});

test('delivery: an order record carries its delivery state and driver', () => {
  const delivery = Delivery.create({ driverId: 'd1', driverName: 'Sara', feeMinor: 1000, atMs: 10 });
  const order = Orders.makeOrder({ id: 'o1', atMs: 10, totalMinor: 5000, mode: 'delivery',
    delivery, branchId: 'beach', branchName: 'Corniche', loyalty: { earnedPoints: 0 },
    lines: [{ itemId: 'x', name: 'Tagine', qty: 1, unitMinor: 5000 }] });
  assert.equal(order.delivery.state, 'placed');
  assert.equal(order.delivery.driverName, 'Sara');
  assert.equal(order.branchId, 'beach');
  const moved = Delivery.transition(order.delivery, 'preparing', 20);
  assert.equal(moved.ok, true);
  assert.deepEqual(moved.delivery.history.map((h) => h.state), ['placed', 'preparing']);
});

test('loyalty: earn uses the currency exponent, not two-decimal money', () => {
  assert.equal(Loyalty.earn([], { id: 'j', totalMinor: 100000, currency: 'JPY' }).points, 100000);
  assert.equal(Loyalty.earn([], { id: 'k', totalMinor: 100000, currency: 'KWD' }).points, 100);
  assert.equal(Loyalty.earn([], { id: 'm', totalMinor: 10000, currency: 'MAD' }).points, 100);
});

test('loyalty: redeem is idempotent per order', () => {
  const ledger = [{ id: 'e1', kind: 'earn', points: 500, atMs: 1, orderId: 'old' }];
  const first = Loyalty.redeem(ledger, 200, 10000, null, 2, 'order-9');
  assert.equal(first.ok, true);
  const second = Loyalty.redeem(first.ledger, 200, 10000, null, 3, 'order-9');
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'already-redeemed');
  assert.equal(second.ledger.length, first.ledger.length);
});

test('branches: overrides change price, stock and visibility without mutating base', () => {
  const items = [
    { id: 'a', priceMinor: 5000, stock: 4 },
    { id: 'b', priceMinor: 3000, stock: 2 },
  ];
  const branch = { id: 'beach', name: 'Corniche', overrides: {
    a: { priceMinor: 6000, stock: 1 }, b: { available: false } } };
  const menu = Branches.menuFor(branch, items);
  assert.equal(menu.length, 1);
  assert.equal(menu[0].priceMinor, 6000);
  assert.equal(menu[0].stock, 1);
  assert.equal(items[0].priceMinor, 5000);
});

test('import: Arabic-only dish matches instead of duplicating', () => {
  const preview = Import.preview(Import.parse('طاجين 60'),
    [{ id: 'm', name: { ar: 'طاجين', en: '' }, priceMinor: 6000, categoryId: 'c' }],
    [{ id: 'c', name: { ar: 'رئيسي', en: 'Mains' } }]);
  assert.equal(preview.rows[0].action, 'unchanged');
  assert.equal(preview.rows[0].id, 'm');
});

test('import: same dish name in two categories both arrive, localized, categorized', () => {
  const preview = Import.preview(Import.parse('# Pizza\nMargherita 65\n# Pasta\nMargherita 80'), [], []);
  assert.deepEqual(preview.rows.map((r) => r.action), ['add', 'add']);
  const applied = Import.apply(preview.rows, [], null, { categories: [], locale: 'ar' });
  assert.equal(applied.items.length, 2);
  assert.notEqual(applied.items[0].categoryId, applied.items[1].categoryId);
  for (const item of applied.items) {
    for (const locale of ['en', 'ar', 'fr', 'es']) assert.equal(item.name[locale], 'Margherita');
  }
  const doc = Menu.getMenu();
  const saved = Menu.setMenu({ ...doc, items: [...doc.items, ...applied.items],
    categories: [...doc.categories, ...applied.categories] });
  assert.equal(saved.ok, true, saved.errors && saved.errors.join('; '));
});

test('round24 wiring reaches checkout, orders, console and the live menu', () => {
  const app = read('js/app.js');
  const admin = read('js/admin.js');
  const round24 = read('js/round24.js');
  assert.match(app, /MenuDelivery\.assignDriver/);
  assert.match(app, /MenuLoyalty\.earn/);
  assert.match(app, /MenuLoyalty\.redeem\(/);
  assert.match(app, /MenuBranches\.menuFor\(branch, view\.items\)/);
  assert.match(round24, /branchOpen/);
  assert.match(round24, /MenuMenu\.setMenu\(\{ \.\.\.doc, items: result\.items, categories: result\.categories \}/);
  assert.doesNotMatch(round24, /importedItems/);
  assert.match(admin, /advanceDelivery/);
  assert.match(admin, /assignDeliveryDriver/);
});
