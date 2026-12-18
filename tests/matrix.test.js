// Round 6: the printable allergen/dietary matrix model. Columns shrink to
// the tags some dish carries (canonical order), rows cover every dish in
// category order, and labels arrive localized from the caller.
const test = require('node:test');
const assert = require('node:assert/strict');
const matrix = require('../js/matrix.js');
const data = require('../js/data.js');
const i18n = require('../js/i18n.js');

const seedDoc = () => JSON.parse(JSON.stringify({
 restaurant: data.RESTAURANT, categories: data.CATEGORIES, items: data.ITEMS,
}));
const labelsFor = (lang) => ({
 allergens: Object.fromEntries(matrix.ALLERGENS.map((key) => [key, i18n.t(lang, 'allergen.' + key)])),
 diet: Object.fromEntries(matrix.DIETARY.map((key) => [key, i18n.t(lang, 'diet.' + key)])),
 dish: 'Dish', contains: 'Contains',
});
const rowOf = (model, itemId) => model.rows.find((row) => row.itemId === itemId);
const cell = (model, itemId, key) =>
 rowOf(model, itemId).cells[model.columns.findIndex((column) => column.key === key)];

test('seeded menu: used allergens only, canonical order, cells match', () => {
 const model = matrix.build(seedDoc(), 'en', labelsFor('en'));
 assert.deepEqual(model.columns.map((c) => c.key),
  ['gluten', 'nuts', 'sesame', 'dairy', 'eggs', 'celery']);
 assert.ok(model.columns.every((c) => c.kind === 'allergen'));
 assert.equal(model.columns[0].label, 'Gluten');
 assert.equal(model.rows.length, data.ITEMS.length);
 assert.equal(model.empty, false);
 assert.equal(model.dir, 'ltr');
 // Almond Briouat: nuts, sesame, gluten. Mint Tea: none.
 assert.deepEqual(rowOf(model, 'briouat').cells, [true, true, true, false, false, false]);
 assert.deepEqual(rowOf(model, 'mint-tea').cells, [false, false, false, false, false, false]);
 assert.equal(cell(model, 'beghrir', 'eggs'), true);
 assert.equal(cell(model, 'beghrir', 'dairy'), true);
 assert.equal(cell(model, 'harira', 'celery'), true);
 assert.equal(cell(model, 'harira', 'nuts'), false);
 assert.equal(rowOf(model, 'tagine').name, 'Chicken Tagine');
 assert.equal(rowOf(model, 'tagine').category, 'Mains');
});

test('rows follow category sort, then dish name', () => {
 const doc = seedDoc();
 doc.categories.reverse();
 doc.items.reverse();
 const model = matrix.build(doc, 'en', labelsFor('en'));
 assert.deepEqual(model.rows.map((row) => row.itemId), [
  'beghrir', 'msemen', // Breakfast, alphabetical
  'couscous', 'tagine', 'harira', // Mains
  'mint-tea', 'orange-juice', // Drinks
  'briouat', 'chebakia', // Desserts
 ]);
});

test('unavailable dishes stay on the staff sheet, flagged', () => {
 const model = matrix.build(seedDoc(), 'en', labelsFor('en'));
 assert.equal(rowOf(model, 'chebakia').available, false);
 assert.equal(rowOf(model, 'briouat').available, true);
 assert.equal(cell(model, 'chebakia', 'sesame'), true);
});

test('dietary columns join after allergens, in dietary order', () => {
 const doc = seedDoc();
 const byId = Object.fromEntries(doc.items.map((item) => [item.id, item]));
 byId.tagine.diet = ['halal', 'spicy'];
 byId.couscous.diet = ['halal'];
 byId['mint-tea'].diet = ['vegan', 'vegetarian'];
 const model = matrix.build(doc, 'en', labelsFor('en'));
 assert.deepEqual(model.columns.slice(6), [
  { key: 'vegetarian', kind: 'diet', label: 'Vegetarian' },
  { key: 'vegan', kind: 'diet', label: 'Vegan' },
  { key: 'spicy', kind: 'diet', label: 'Spicy' },
  { key: 'halal', kind: 'diet', label: 'Halal' },
 ]);
 assert.equal(cell(model, 'tagine', 'halal'), true);
 assert.equal(cell(model, 'tagine', 'vegan'), false);
 assert.equal(cell(model, 'mint-tea', 'vegan'), true);
 assert.equal(cell(model, 'couscous', 'spicy'), false);
});

test('columns shrink to what is used and the legend covers every column', () => {
 const doc = {
  restaurant: { name: { en: 'Café' } },
  categories: [{ id: 'mains', sort: 1, name: { en: 'Mains' } }],
  items: [
   { id: 'soup', categoryId: 'mains', name: { en: 'Soup' }, allergens: ['dairy'], diet: ['vegan'] },
   { id: 'salad', categoryId: 'mains', name: { en: 'Salad' }, allergens: [], diet: ['vegan'] },
  ],
 };
 const model = matrix.build(doc, 'en', labelsFor('en'));
 assert.deepEqual(model.columns.map((c) => [c.key, c.kind]),
  [['dairy', 'allergen'], ['vegan', 'diet']]);
 assert.deepEqual(model.legend, model.columns.map((c) => ({ key: c.key, label: c.label, kind: c.kind })));
 assert.deepEqual(rowOf(model, 'soup').cells, [true, true]);
 assert.deepEqual(rowOf(model, 'salad').cells, [false, true]);
});

test('Arabic build is RTL with Arabic names and labels', () => {
 const model = matrix.build(seedDoc(), 'ar', labelsFor('ar'));
 assert.equal(model.lang, 'ar');
 assert.equal(model.dir, 'rtl');
 assert.equal(rowOf(model, 'tagine').name, 'طاجين الدجاج');
 assert.equal(rowOf(model, 'tagine').category, 'الأطباق الرئيسية');
 assert.equal(model.columns[0].label, i18n.t('ar', 'allergen.gluten'));
 assert.equal(model.legend.length, model.columns.length);
});

test('names fall back to English, labels fall back to the key', () => {
 const doc = {
  restaurant: { name: { en: 'Café' } },
  categories: [{ id: 'mains', sort: 1, name: { en: 'Mains' } }],
  items: [{ id: 'soup', categoryId: 'mains', name: { en: 'Soup' }, allergens: ['soy'], diet: [] }],
 };
 const model = matrix.build(doc, 'fr');
 assert.equal(model.rows[0].name, 'Soup');
 assert.equal(model.rows[0].category, 'Mains');
 assert.deepEqual(model.columns, [{ key: 'soy', kind: 'allergen', label: 'soy' }]);
 assert.deepEqual(model.labels, { dish: 'Dish', contains: 'Contains' });
});

test('empty menu is empty, with no columns or legend', () => {
 for (const doc of [{}, { restaurant: {}, categories: [], items: [] }, null]) {
  const model = matrix.build(doc, 'en', labelsFor('en'));
  assert.equal(model.empty, true);
  assert.deepEqual(model.rows, []);
  assert.deepEqual(model.columns, []);
  assert.deepEqual(model.legend, []);
 }
});
