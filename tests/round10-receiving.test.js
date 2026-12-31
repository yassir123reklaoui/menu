// Round 10, tasks 2 and 5: receiving a delivery (js/receiving.js) and
// backup reminders / restore diff (js/backupstate.js). Pure modules, so
// every acceptance line is asserted directly, DOM-free.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const receiving = require('../js/receiving.js');
const backupState = require('../js/backupstate.js');
const backup = require('../js/backup.js');
const pantry = require('../js/pantry.js');

const flourMenu = () => ({
 restaurant: { currency: 'MAD', timezone: 'Africa/Casablanca' },
 categories: [{ id: 'mains', name: { en: 'Mains' } }],
 items: [{ id: 'bread', categoryId: 'mains', name: { en: 'Bread' }, priceMinor: 2000,
  recipe: [{ ingredientId: 'flour', qty: 140 }] }],
 ingredients: [{ id: 'flour', name: { en: 'Flour' }, unit: 'g', unitCostMinor: 1200,
  perQty: 1000, onHand: 200, reorderLevel: 1000, supplier: 'Souk wholesale' }],
});

test('receiving acceptance: plan 1200 g flour, receive 1000 g, stock and variance follow', () => {
 const menu = flourMenu();
 const plan = pantry.purchaseList(menu, { covers: 10 });
 assert.equal(plan.rows[0].buyQty, 1200, 'the round-9 plan: need 1400, have 200, buy 1200');
 const result = receiving.receive({
  ingredients: menu.ingredients, rows: plan.rows,
  received: [{ ingredientId: 'flour', qty: 1000, actualUnitCostMinor: 1300 }],
 });
 assert.equal(result.ok, true);
 assert.equal(result.ingredients[0].onHand, 1200, '200 on hand + 1000 received');
 assert.equal(menu.ingredients[0].onHand, 200, 'the caller\u2019s ingredients are not mutated');
 const row = result.variance[0];
 assert.equal(row.plannedQty, 1200);
 assert.equal(row.receivedQty, 1000);
 assert.equal(row.shortQty, 200);
 assert.equal(row.plannedCostMinor, 1440, '1200 g at 1200 minor per 1000 g');
 assert.equal(row.actualCostMinor, 1300, '1000 g at the actual 1300 per 1000 g');
 assert.equal(row.varianceMinor, -140, 'paid 140 minor less than planned');
 assert.equal(result.totals.varianceMinor, -140);
 assert.match(result.summary, /Delivery received: Flour \+1000 g \(planned 1200 g\)/,
  'the revision summary names the delivery');
});

test('receiving: from an empty shelf the stock is exactly what arrived', () => {
 const result = receiving.receive({
  ingredients: [{ id: 'flour', name: { en: 'Flour' }, unit: 'g', unitCostMinor: 1200, perQty: 1000 }],
  rows: [{ ingredientId: 'flour', buyQty: 1200, costMinor: 1440, unitCostMinor: 1200, perQty: 1000 }],
  received: [{ ingredientId: 'flour', qty: 1000, actualUnitCostMinor: 1200 }],
 });
 assert.equal(result.ingredients[0].onHand, 1000);
 assert.equal(result.variance[0].onHandKnown, false);
 assert.ok(result.variance[0].problems.includes('stock-missing'), 'the uncounted shelf is named');
});

test('receiving acceptance: a cancelled delivery changes nothing', () => {
 const menu = flourMenu();
 const result = receiving.receive({
  ingredients: menu.ingredients, rows: [], received: [], cancelled: true,
 });
 assert.equal(result.ok, true);
 assert.equal(result.cancelled, true);
 assert.deepEqual(result.ingredients, menu.ingredients);
 assert.deepEqual(result.variance, []);
 assert.match(result.summary, /cancelled/);
});

test('receiving: paying more than planned is a positive variance, in integer minor', () => {
 const result = receiving.receive({
  ingredients: [{ id: 'oil', name: { en: 'Oil' }, unit: 'ml', unitCostMinor: 900, perQty: 1000, onHand: 0 }],
  rows: [{ ingredientId: 'oil', buyQty: 500, costMinor: 450, unitCostMinor: 900, perQty: 1000 }],
  received: [{ ingredientId: 'oil', qty: 500, actualUnitCostMinor: 1100 }],
 });
 assert.equal(result.variance[0].actualCostMinor, 550);
 assert.equal(result.variance[0].varianceMinor, 100);
 assert.ok(Number.isInteger(result.variance[0].actualCostMinor));
 // Half-up rounding, the pantry/costs rule: 1 unit at 5 minor per 2 = 3.
 assert.equal(receiving.costMinor(1, 5, 2), 3);
 assert.equal(receiving.costMinor(1, null, 1), null, 'unpriced is null, never zero');
});

test('receiving: no actual price keeps the stock and names the incomplete variance', () => {
 const result = receiving.receive({
  ingredients: [{ id: 'flour', name: { en: 'Flour' }, unit: 'g', unitCostMinor: null, onHand: 200 }],
  rows: [{ ingredientId: 'flour', buyQty: 1200, costMinor: null, unitCostMinor: null, perQty: 1 }],
  received: [{ ingredientId: 'flour', qty: 1000 }],
 });
 assert.equal(result.ok, true);
 assert.equal(result.ingredients[0].onHand, 1200, 'the flour is on the shelf either way');
 assert.equal(result.variance[0].actualCostMinor, null);
 assert.equal(result.variance[0].varianceMinor, null);
 assert.ok(result.variance[0].problems.includes('actual-unpriced'));
 assert.ok(result.variance[0].problems.includes('planned-unpriced'));
 assert.equal(result.totals.incompleteCount, 1);
});

test('receiving: a bad delivery is refused whole, problems named, stock untouched', () => {
 const ingredients = [{ id: 'flour', name: { en: 'Flour' }, unit: 'g', onHand: 200 }];
 for (const received of [
  [{ ingredientId: 'ghost', qty: 10, actualUnitCostMinor: 100 }],
  [{ ingredientId: 'flour', qty: -5, actualUnitCostMinor: 100 }],
  [{ ingredientId: 'flour', qty: 'lots', actualUnitCostMinor: 100 }],
  [{ ingredientId: 'flour', qty: 10, actualUnitCostMinor: 10.5 }],
  [{ ingredientId: 'flour', qty: 10 }, { ingredientId: 'flour', qty: 10 }],
 ]) {
  const result = receiving.receive({ ingredients, rows: [], received });
  assert.equal(result.ok, false, JSON.stringify(received));
  assert.ok(result.problems.length >= 1);
  assert.equal(result.ingredients[0].onHand, 200, 'no partial stock update');
 }
});

test('receiving: an ingredient off the purchase list can still arrive', () => {
 const result = receiving.receive({
  ingredients: [{ id: 'mint', name: { en: 'Mint' }, unit: 'g', unitCostMinor: 300, perQty: 100, onHand: 50 }],
  rows: [],
  received: [{ ingredientId: 'mint', qty: 200, actualUnitCostMinor: 300 }],
 });
 assert.equal(result.ok, true);
 assert.equal(result.ingredients[0].onHand, 250);
 assert.equal(result.variance[0].plannedQty, 0);
 assert.equal(result.variance[0].varianceMinor, 600, 'the whole cost is variance');
});

// ------------------------------------------------------------ backup state

const device = (orders, revisions) => ({
 profiles: { activeId: 'p1', profiles: [{ id: 'p1', name: 'Cafe' }] },
 documents: [{ profileId: 'p1', doc: { restaurant: { name: { en: 'Cafe' } }, items: [] } }],
 revisions: { p1: Array.from({ length: revisions }, (_, i) => ({ id: 'r' + i, summary: 's' + i })) },
 orders: Array.from({ length: orders }, (_, i) => ({ id: 'o' + i, profileId: 'p1', totalMinor: 100, lines: [] })),
 bookings: [], closes: [], service: [], feedback: [], outbox: [],
});
const fakeStore = () => {
 const map = new Map();
 return {
  load: (key, fallback) => (map.has(key) ? map.get(key) : fallback),
  save: (key, value) => { map.set(key, value); return true; },
  remove: (key) => { map.delete(key); },
  map,
 };
};

test('backup reminder acceptance: exporting clears it, new work brings it back', () => {
 const store = fakeStore();
 const before = backupState.reminder(device(3, 2), backupState.loadMarker(store));
 assert.equal(before.show, true);
 assert.equal(before.neverExported, true);
 assert.equal(before.unsavedOrders, 3);
 assert.equal(before.unsavedRevisions, 2);
 const marker = backupState.recordExport(store, device(3, 2), 100000);
 assert.equal(marker.schemaVersion, 1);
 assert.equal(marker.exportedAtMs, 100000);
 assert.equal(store.map.get(backupState.KEY).counts.orders, 3, 'marker lives under its versioned store key');
 const after = backupState.reminder(device(3, 2), backupState.loadMarker(store));
 assert.equal(after.show, false, 'exporting clears the reminder');
 assert.equal(after.unsavedTotal, 0);
 const later = backupState.reminder(device(5, 4), backupState.loadMarker(store));
 assert.equal(later.show, true);
 assert.equal(later.unsavedOrders, 2, 'only the orders since the export');
 assert.equal(later.unsavedRevisions, 2);
 assert.equal(later.neverExported, false);
});

test('backup reminder: an empty device and shrinking counts never nag', () => {
 assert.equal(backupState.reminder(device(0, 0), null).show, false);
 const marker = backupState.markerFor(device(10, 5), 1);
 const pruned = backupState.reminder(device(4, 2), marker);
 assert.equal(pruned.show, false, 'pruning/restoring down invents no unsaved work');
 assert.equal(backupState.normalizeMarker({ schemaVersion: 99, exportedAtMs: 1 }), null,
  'a marker from a newer shape reads as never exported, the safe direction');
 assert.equal(backupState.normalizeMarker('junk'), null);
 // Bare counts work too (the banner only needs orders/revisions).
 assert.equal(backupState.reminder({ orders: 2, revisions: 0 }, null).unsavedOrders, 2);
});

test('restore diff acceptance: more orders in the file show as added, before any write', () => {
 const current = device(2, 1);
 const incoming = device(5, 1);
 const diff = backupState.diff(current, incoming);
 const orders = diff.sections.find((s) => s.key === 'orders');
 assert.equal(orders.current, 2);
 assert.equal(orders.incoming, 5);
 assert.equal(orders.added, 3);
 assert.equal(orders.replaced, 2, 'the two known orders would be overwritten by the file copy');
 assert.equal(orders.removed, 0);
 const revisions = diff.sections.find((s) => s.key === 'revisions');
 assert.equal(revisions.added, 0);
 assert.equal(revisions.replaced, 1);
 assert.equal(diff.totals.added, 3);
});

test('restore diff: removed and renamed records are counted per section', () => {
 const current = device(3, 2);
 const file = backup.build(device(1, 0), { nowMs: 5 });
 const plan = backup.plan(file, { existingProfileIds: ['p1'] });
 assert.equal(plan.ok, true);
 const diff = backupState.diff(current, plan.writes);
 const profiles = diff.sections.find((s) => s.key === 'profiles');
 assert.equal(profiles.added, 1, 'the renamed p1-r2 profile is an addition');
 assert.equal(profiles.removed, 1, 'and the current p1 would go in a replace-all restore');
 const orders = diff.sections.find((s) => s.key === 'orders');
 assert.equal(orders.removed, 2, 'orders only on this device are named as removed');
 const documents = diff.sections.find((s) => s.key === 'documents');
 assert.equal(documents.added, 1);
 // The file itself is accepted as the incoming side too.
 assert.equal(backupState.diff(current, file).totals.incoming, diff.totals.incoming);
});

test('restore diff: identical device shows no added or removed', () => {
 const diff = backupState.diff(device(2, 2), device(2, 2));
 assert.equal(diff.totals.added, 0);
 assert.equal(diff.totals.removed, 0);
 for (const section of diff.sections) assert.equal(section.changed, false, section.key);
});

test('receiving and backupstate load in admin.html after the modules they sit beside', () => {
 const html = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
 const order = [...html.matchAll(/<script src="js\/([a-z0-9-]+)\.js(?:\?v=[^"]+)?"><\/script>/g)].map((m) => m[1]);
 assert.ok(order.indexOf('pantry') < order.indexOf('receiving'));
 assert.ok(order.indexOf('backup') < order.indexOf('backupstate'));
 assert.ok(order.indexOf('receiving') < order.indexOf('admin'));
 assert.ok(order.indexOf('backupstate') < order.indexOf('admin'));
 assert.equal(order[order.length - 1], 'admin');
});
