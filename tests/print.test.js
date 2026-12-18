// Printable menu sheet and poster models (rendering needs a DOM; the model
// is what decides what reaches paper).
const test = require('node:test');
const assert = require('node:assert/strict');
const print = require('../js/print.js');
const menuModule = require('../js/menu.js');

test('the sheet lists categories, items, prices and allergens, no photos', () => {
  const doc = JSON.parse(menuModule.exportJSON());
  doc.items[0].photo = 'data:image/jpeg;base64,AAAA';
  const model = print.buildSheet(doc, 'en');
  assert.equal(model.restaurant, 'Café Atlas');
  assert.equal(model.dir, 'ltr');
  assert.deepEqual(model.sections.map((s) => s.name), ['Breakfast', 'Mains', 'Drinks', 'Desserts']);
  const msemen = model.sections[0].items.find((i) => i.id === 'msemen');
  assert.equal(msemen.priceMinor, 2000);
  assert.deepEqual(msemen.allergens, ['gluten']);
  assert.ok(!('photo' in msemen), 'photos stay off the sheet by default');
  // Chebakia is available:false in the seed, so it stays off paper too.
  const desserts = model.sections.find((s) => s.id === 'desserts');
  assert.deepEqual(desserts.items.map((i) => i.id), ['briouat']);
});

test('the Arabic sheet mirrors and uses Arabic names', () => {
  const doc = JSON.parse(menuModule.exportJSON());
  const model = print.buildSheet(doc, 'ar');
  assert.equal(model.dir, 'rtl');
  assert.equal(model.restaurant, 'مقهى الأطلس');
  assert.equal(model.sections[1].name, 'الأطباق الرئيسية');
  assert.ok(model.sections[1].items.some((i) => i.name === 'طاجين الدجاج'));
});

test('empty categories are omitted and tax note follows the settings', () => {
  const doc = JSON.parse(menuModule.exportJSON());
  doc.categories.push({ id: 'empty', sort: 9, name: { en: 'Empty' } });
  doc.restaurant.taxPercent = 20;
  doc.restaurant.pricesIncludeTax = true;
  const model = print.buildSheet(doc, 'en');
  assert.ok(!model.sections.some((s) => s.id === 'empty'));
  assert.equal(model.pricesIncludeTax, true);
  assert.equal(model.taxPercent, 20);
});

test('the poster model carries restaurant, table and both URLs', () => {
  const doc = JSON.parse(menuModule.exportJSON());
  const model = print.buildPoster({
    restaurant: doc.restaurant, table: '7',
    tableUrl: 'https://x.example/index.html?table=7',
    shareUrl: 'https://x.example/index.html#m=abc', lang: 'ar',
  });
  assert.equal(model.restaurant, 'مقهى الأطلس');
  assert.equal(model.table, '7');
  assert.equal(model.dir, 'rtl');
  assert.match(model.shareUrl, /#m=/);
});
