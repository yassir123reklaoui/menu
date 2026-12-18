// Round 3: search matching is case-, accent- and Arabic-insensitive.
const test = require('node:test');
const assert = require('node:assert/strict');
const search = require('../js/search.js');
const menu = require('../js/menu.js');

const seed = () => JSON.parse(menu.exportJSON());

test('normalize folds case, Latin accents and Arabic marks', () => {
  assert.equal(search.normalize('Tajín'), 'tajin');
  assert.equal(search.normalize('  Crêpe   FEUILLETÉE '), 'crepe feuilletee');
  assert.equal(search.normalize('طَاجِين'), 'طاجين');
  assert.equal(search.normalize('أتاى'), 'اتاي');
  assert.equal(search.normalize('١٢٣'), '123');
  assert.equal(search.normalize(undefined), '');
});

test('an empty query returns every item, and does not mutate the input', () => {
  const items = seed().items;
  const out = search.filterItems(items, '', 'en');
  assert.equal(out.length, items.length);
  assert.notEqual(out, items);
  assert.equal(search.filterItems(items, '   ', 'en').length, items.length);
});

test('search "mint" leaves only the mint tea', () => {
  const out = search.filterItems(seed().items, 'mint', 'en');
  assert.deepEqual(out.map((i) => i.id), ['mint-tea']);
});

test('accent-free query finds an accented name in Spanish', () => {
  const items = seed().items;
  const out = search.filterItems(items, 'tajin', 'es');
  assert.ok(out.some((i) => i.id === 'tagine'), 'tajin must find Tajín de pollo');
});

test('Arabic query finds the Arabic name', () => {
  const out = search.filterItems(seed().items, 'طاجين', 'ar');
  assert.deepEqual(out.map((i) => i.id), ['tagine']);
});

test('names and descriptions are both searched, English as fallback', () => {
  const items = seed().items;
  assert.ok(search.filterItems(items, 'saffron', 'en').some((i) => i.id === 'tagine'), 'description match');
  assert.ok(search.filterItems(items, 'saffron', 'ar').some((i) => i.id === 'tagine'), 'English fallback in Arabic');
});

test('every term must match, and no term means no filtering', () => {
  const items = seed().items;
  assert.equal(search.filterItems(items, 'mint tea', 'en').length, 1);
  assert.equal(search.filterItems(items, 'mint tagine', 'en').length, 0);
  assert.equal(search.matches({ name: 'Mint Tea' }, '', 'en'), true);
});

test('a query with no match returns an empty list', () => {
  assert.deepEqual(search.filterItems(seed().items, 'zzzz', 'en'), []);
});
