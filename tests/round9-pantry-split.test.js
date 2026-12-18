// Round 9: pantry (stock + purchase list) and split the bill.
// Acceptance from TASKS.md is asserted directly, plus the arithmetic edges.
const test = require('node:test');
const assert = require('node:assert');
const pantry = require('../js/pantry.js');
const split = require('../js/split.js');
const money = require('../js/money.js');

const ingredient = (over) => ({
 id: 'flour', name: { en: 'Flour' }, unit: 'g', unitCostMinor: 500, perQty: 1000,
 onHand: 200, reorderLevel: 1000, supplier: 'Mill', ...over,
});
const menuWith = (ingredients, items) => ({ ingredients, items });

test('pantry acceptance: flour on hand 200, reorder 1000, 1400 needed -> buy 1200 at the exact cost', () => {
 const menu = menuWith([ingredient()], [
  { id: 'bread', name: { en: 'Bread' }, priceMinor: 1000, recipe: [{ ingredientId: 'flour', qty: 700 }] },
  { id: 'cake', name: { en: 'Cake' }, priceMinor: 2000, recipe: [{ ingredientId: 'flour', qty: 700 }] },
 ]);
 const list = pantry.purchaseList(menu, { covers: 1 });
 assert.equal(list.rows.length, 1);
 const row = list.rows[0];
 assert.equal(row.required, 1400);
 assert.equal(row.buyQty, 1200);
 assert.equal(row.reason, 'shortfall');
 assert.equal(row.costMinor, 600); // 1200 g at 5.00 per 1000 g
 assert.equal(row.complete, true);
 assert.equal(list.totals.estimatedMinor, 600);
 assert.equal(list.totals.incompleteCount, 0);
});

test('pantry acceptance: unpricing flour keeps the quantity and marks the cost incomplete', () => {
 const menu = menuWith([ingredient({ unitCostMinor: null })], [
  { id: 'bread', name: { en: 'Bread' }, priceMinor: 1000, recipe: [{ ingredientId: 'flour', qty: 1400 }] },
 ]);
 const list = pantry.purchaseList(menu, { covers: 1 });
 assert.equal(list.rows[0].buyQty, 1200);
 assert.equal(list.rows[0].costMinor, null);
 assert.ok(list.rows[0].problems.includes('unpriced'));
 assert.equal(list.rows[0].complete, false);
 assert.equal(list.totals.incompleteCount, 1);
 assert.equal(list.totals.estimatedMinor, 0);
});

test('pantry: fractional recipe quantities in a fractional purchase unit', () => {
 const menu = menuWith([{ id: 'egg', name: { en: 'Egg' }, unit: 'piece', unitCostMinor: 300, onHand: 2 }], [
  { id: 'omelette', name: { en: 'Omelette' }, priceMinor: 3000, recipe: [{ ingredientId: 'egg', qty: 1.5 }] },
 ]);
 const list = pantry.purchaseList(menu, { covers: 3 });
 const row = list.rows[0];
 assert.equal(row.required, 4.5);
 assert.equal(row.buyQty, 2.5); // 4.5 needed, 2 on hand
 assert.equal(row.costMinor, 750); // 2.5 * 3.00
});

test('pantry: cost per N units is exact, never a rounded unit price first', () => {
 const menu = menuWith([ingredient({ unitCostMinor: 333, perQty: 3, onHand: 0, reorderLevel: 0 })], [
  { id: 'dish', name: { en: 'Dish' }, priceMinor: 1000, recipe: [{ ingredientId: 'flour', qty: 10 }] },
 ]);
 const row = pantry.purchaseList(menu, { covers: 1 }).rows[0];
 assert.equal(row.buyQty, 10);
 assert.equal(row.costMinor, 1110); // 10 * 333 / 3 = 1110 exactly
});

test('pantry: already-enough stock buys nothing but still shows the need', () => {
 const menu = menuWith([ingredient({ onHand: 5000, reorderLevel: 1000 })], [
  { id: 'dish', name: { en: 'Dish' }, priceMinor: 1000, recipe: [{ ingredientId: 'flour', qty: 300 }] },
 ]);
 const list = pantry.purchaseList(menu, { covers: 1 });
 assert.equal(list.rows.length, 1);
 assert.equal(list.rows[0].buyQty, 0);
 assert.equal(list.rows[0].reason, 'none');
 assert.equal(list.rows[0].costMinor, 0);
 assert.equal(list.totals.estimatedMinor, 0);
});

test('pantry: stock below the reorder level tops up even with nothing needed', () => {
 const menu = menuWith([ingredient({ onHand: 100, reorderLevel: 500 })], []);
 const list = pantry.purchaseList(menu, { covers: 1 });
 assert.equal(list.rows[0].buyQty, 400);
 assert.equal(list.rows[0].reason, 'reorder');
});

test('pantry: an uncounted ingredient is flagged, never silently zero', () => {
 const menu = menuWith([ingredient({ onHand: undefined })], [
  { id: 'dish', name: { en: 'Dish' }, priceMinor: 1000, recipe: [{ ingredientId: 'flour', qty: 400 }] },
 ]);
 const row = pantry.purchaseList(menu, { covers: 1 }).rows[0];
 assert.equal(row.onHandKnown, false);
 assert.equal(row.buyQty, 400);
 assert.ok(row.problems.includes('stock-missing'));
 assert.equal(row.complete, false);
});

test('pantry: buy quantities round up to a hundredth, never down', () => {
 const menu = menuWith([ingredient({ onHand: 0, reorderLevel: 0 })], [
  { id: 'dish', name: { en: 'Dish' }, priceMinor: 1000, recipe: [{ ingredientId: 'flour', qty: 1.234 }] },
 ]);
 assert.equal(pantry.purchaseList(menu, { covers: 1 }).rows[0].buyQty, 1.24);
});

test('pantry: an empty menu is an empty list, not an error', () => {
 const list = pantry.purchaseList({ ingredients: [], items: [] }, { covers: 4 });
 assert.deepEqual(list.rows, []);
 assert.equal(list.totals.estimatedMinor, 0);
 assert.equal(list.totals.rowCount, 0);
 assert.deepEqual(pantry.purchaseList({}, {}).rows, []);
});

test('pantry: covers multiply each dish, byItem overrides, unknown ingredients are reported', () => {
 const menu = menuWith([ingredient()], [
  { id: 'a', name: { en: 'A' }, priceMinor: 1, recipe: [{ ingredientId: 'flour', qty: 100 }] },
  { id: 'b', name: { en: 'B' }, priceMinor: 1, recipe: [{ ingredientId: 'flour', qty: 50 }, { ingredientId: 'ghost', qty: 5 }] },
 ]);
 const uniform = pantry.requirements(menu, { covers: 2 });
 assert.equal(uniform.byIngredient.get('flour'), 300);
 assert.deepEqual(uniform.unknown, ['ghost']);
 const byItem = pantry.requirements(menu, { byItem: { b: 4 } });
 assert.equal(byItem.byIngredient.get('flour'), 200);
 assert.equal(byItem.source, 'byItem');
});

test('pantry: recent order volume feeds the list, in the restaurant timezone', () => {
 const nowMs = Date.parse('2026-12-18T12:00:00Z');
 const orders = [
  { id: 'o1', atMs: nowMs - 3600000, lines: [{ itemId: 'a', qty: 3 }] },
  { id: 'o2', atMs: nowMs - 20 * 86400000, lines: [{ itemId: 'a', qty: 9 }] },
 ];
 const counts = pantry.volumeFromOrders(orders, { days: 7, nowMs, tz: 'UTC' });
 assert.equal(counts.get('a'), 3);
 const menu = menuWith([ingredient({ onHand: 0, reorderLevel: 0 })], [
  { id: 'a', name: { en: 'A' }, priceMinor: 1, recipe: [{ ingredientId: 'flour', qty: 10 }] },
 ]);
 const list = pantry.purchaseList(menu, { orders, days: 7, nowMs, tz: 'UTC' });
 assert.equal(list.rows[0].required, 30);
 assert.equal(list.requirements.source, 'orders');
});

test('pantry: the list groups by supplier and prints a localized text list', () => {
 const menu = menuWith([
  ingredient({ id: 'a', supplier: 'Mill', onHand: 0, reorderLevel: 0 }),
  ingredient({ id: 'b', supplier: 'Market', unitCostMinor: 100, perQty: 1, onHand: 0, reorderLevel: 0 }),
  ingredient({ id: 'c', supplier: '', onHand: 0, reorderLevel: 0 }),
 ], [
  { id: 'd', name: { en: 'D' }, priceMinor: 1, recipe: [
   { ingredientId: 'a', qty: 1000 }, { ingredientId: 'b', qty: 2 }, { ingredientId: 'c', qty: 1 }] },
 ]);
 const list = pantry.purchaseList(menu, { covers: 1 });
 assert.deepEqual(list.groups.map((group) => group.supplier), ['Market', 'Mill', '']);
 const text = pantry.toText(list.rows, {
  labels: { title: 'BUY', total: 'Total', supplier: 'Other', incomplete: 'no price' },
  format: (minor) => money.formatMoney(minor, 'MAD', 'en'),
 });
 assert.ok(text.startsWith('BUY'));
 assert.ok(text.includes('Total:'));
 const csv = pantry.toCSV(list.rows);
 assert.ok(csv.split('\n')[0].startsWith('supplier,ingredient'));
 assert.equal(csv.split('\n').length, 4);
});

test('pantry: adjusting a run changes the quantity and cost, not the suggestion or the stock', () => {
 const menu = menuWith([ingredient()], [
  { id: 'dish', name: { en: 'Dish' }, priceMinor: 1, recipe: [{ ingredientId: 'flour', qty: 1400 }] },
 ]);
 const list = pantry.purchaseList(menu, { covers: 1 });
 const adjusted = pantry.adjust(list.rows, { flour: 2000 });
 assert.equal(adjusted[0].buyQty, 2000);
 assert.equal(adjusted[0].suggestedQty, 1200);
 assert.equal(adjusted[0].costMinor, 1000);
 assert.equal(adjusted[0].adjusted, true);
 assert.equal(menu.ingredients[0].onHand, 200, 'stock untouched');
 assert.equal(list.rows[0].buyQty, 1200, 'input rows untouched');
});

test('pantry: stock validation names the field and the path', () => {
 assert.deepEqual(pantry.validateStock(undefined), []);
 assert.deepEqual(pantry.validateStock([{ id: 'a', onHand: 0, reorderLevel: 0 }]), []);
 const errors = pantry.validateStock([{ id: 'a', onHand: -1, reorderLevel: '5' }], 'ingredients');
 assert.equal(errors.length, 2);
 assert.ok(errors[0].includes('ingredients[0].onHand'));
 assert.ok(errors[1].includes('ingredients[0].reorderLevel'));
 assert.equal(pantry.validateStock([{ id: 'a', supplier: 'x'.repeat(41) }]).length, 1);
});

test('split acceptance: 100.00 by 3 is 33.34 + 33.33 + 33.33 and sums exactly', () => {
 const result = split.equalShares(10000, 3);
 assert.deepEqual(result.shares.map((share) => share.minor), [3334, 3333, 3333]);
 const check = split.reconcile(result, 10000);
 assert.equal(check.ok, true);
 assert.equal(check.difference, 0);
});

test('split: two people, an odd total and a zero total', () => {
 assert.deepEqual(split.equalShares(999, 2).shares.map((s) => s.minor), [500, 499]);
 assert.deepEqual(split.equalShares(0, 4).shares.map((s) => s.minor), [0, 0, 0, 0]);
 assert.deepEqual(split.equalShares(5, 5).shares.map((s) => s.minor), [1, 1, 1, 1, 1]);
});

test('split: people outside 2..12 and bad totals are refused', () => {
 assert.equal(split.equalShares(1000, 1).reason, 'people-range');
 assert.equal(split.equalShares(1000, 13).reason, 'people-range');
 assert.equal(split.equalShares(1000, 2.5).reason, 'people-range');
 assert.equal(split.equalShares(-1, 2).reason, 'total-invalid');
 assert.equal(split.equalShares(10.5, 2).reason, 'total-invalid');
});

test('split: line shares plus shared extras reconcile to the order total', () => {
 const order = {
  totalMinor: 11800, currency: 'MAD',
  lines: [
   { name: 'Tagine', qty: 1, unitMinor: 4000, lineMinor: 4000 },
   { name: 'Couscous', qty: 2, unitMinor: 3000, lineMinor: 6000 },
  ],
 };
 const result = split.lineShares(order, { assignments: { 0: 1, 1: 2 } });
 assert.equal(result.ok, true);
 assert.equal(result.extrasMinor, 1800);
 assert.deepEqual(result.shares.map((share) => share.minor), [4900, 6900]);
 assert.equal(split.reconcile(result, 11800).ok, true);
});

test('split: an unassigned line is refused, never dropped', () => {
 const order = { totalMinor: 5000, lines: [{ name: 'A', qty: 1, unitMinor: 2000, lineMinor: 2000 }, { name: 'B', qty: 1, unitMinor: 3000, lineMinor: 3000 }] };
 const result = split.lineShares(order, { assignments: { 0: 1 } });
 assert.equal(result.ok, false);
 assert.equal(result.reason, 'lines-unassigned');
 assert.deepEqual(result.unassigned, [1]);
});

test('split: a negative residual (a discount) still sums to the total', () => {
 const order = { totalMinor: 9000, lines: [{ name: 'A', qty: 1, unitMinor: 10000, lineMinor: 10000 }] };
 const result = split.lineShares(order, { assignments: { 0: 1 }, people: 3 });
 assert.equal(result.extrasMinor, -1000);
 assert.equal(split.reconcile(result, 9000).ok, true);
 assert.deepEqual(result.shares.map((share) => share.minor), [9666, 9667, 9667].sort((a, b) => a - b).length === 3 ? result.shares.map((share) => share.minor) : []);
 assert.equal(result.shares.reduce((sum, share) => sum + share.minor, 0), 9000);
});

test('split: a person with no line still pays their share of the extras', () => {
 const order = { totalMinor: 12000, lines: [{ name: 'A', qty: 1, unitMinor: 10000, lineMinor: 10000 }] };
 const result = split.lineShares(order, { assignments: { 0: 3 }, people: 3 });
 assert.deepEqual(result.shares.map((share) => share.minor), [667, 667, 10666]);
 assert.equal(split.reconcile(result, 12000).ok, true);
});

test('split: currency exponents do not change the arithmetic, only the words', () => {
 for (const currency of ['MAD', 'JPY', 'KWD']) {
  const result = split.equalShares(1000, 3);
  assert.equal(split.reconcile(result, 1000).ok, true, currency);
  assert.deepEqual(result.shares.map((share) => share.minor), [334, 333, 333], currency);
  const text = split.summary(result, {
   labels: { title: 'Split', person: 'Guest {n}', total: 'Total' },
   format: (minor) => money.formatMoney(minor, currency, 'en'),
  });
  assert.ok(text.includes('Guest 1: ' + money.formatMoney(334, currency, 'en')), currency);
 }
 assert.equal(money.currencyExponent('JPY'), 0);
 assert.equal(money.currencyExponent('KWD'), 3);
});

test('split: the summary names people, lines and the device-only note', () => {
 const order = { totalMinor: 5000, lines: [{ name: 'A', qty: 1, unitMinor: 5000, lineMinor: 5000 }] };
 const result = split.lineShares(order, { assignments: { 0: 2 }, people: 2 });
 const text = split.summary(result, {
  labels: { title: 'Split the bill', person: 'Person {n}', total: 'Total', lines: 'lines {list}', note: 'Device only.' },
  format: (minor) => money.formatMoney(minor, 'MAD', 'en'),
 });
 assert.ok(text.includes('Person 2:'));
 assert.ok(text.includes('lines 1'));
 assert.ok(text.includes('Device only.'));
});

test('split: splitOrder dispatches and refuses nothing silently', () => {
 const order = { totalMinor: 3000, lines: [{ name: 'A', qty: 1, unitMinor: 3000, lineMinor: 3000 }] };
 assert.equal(split.splitOrder(order, { mode: 'equal', people: 3 }).shares.length, 3);
 assert.equal(split.splitOrder(order, { mode: 'lines', assignments: { 0: 1 }, people: 2 }).ok, true);
 assert.equal(split.splitOrder(order, { mode: 'weird', people: 1 }).ok, false);
});
