// Round 5: dietary tags and the five filters composed in one place. Allergens
// exclude, dietary tags include, and the hidden count stays truthful.
const test = require('node:test');
const assert = require('node:assert/strict');
const filters = require('../js/filters.js');
const menu = require('../js/menu.js');
const print = require('../js/print.js');
const i18n = require('../js/i18n.js');

const storage = new Map();
globalThis.localStorage = {
 getItem: (k) => (storage.has(k) ? storage.get(k) : null),
 setItem: (k, v) => { storage.set(k, String(v)); },
 removeItem: (k) => { storage.delete(k); },
};
const item = (id, categoryId, diet, allergens, name) => ({
 id, categoryId, priceMinor: 2000, available: true, diet, allergens: allergens || [], name: { en: name || id }, options: [],
});
const doc = {
 schemaVersion: 1,
 restaurant: { name: { en: 'Café' }, currency: 'MAD', timezone: 'Africa/Casablanca', whatsapp: '212600000000', locales: ['en'], hours: {} },
 categories: [
  { id: 'mains', sort: 1, name: { en: 'Mains' } },
  { id: 'drinks', sort: 2, name: { en: 'Drinks' } },
 ],
 items: [
  item('tagine', 'mains', ['halal', 'spicy'], [], 'Chicken Tagine'),
  item('couscous', 'mains', ['vegan', 'halal'], ['gluten'], 'Vegetable Couscous'),
  item('salad', 'mains', ['vegan', 'vegetarian'], ['nuts'], 'Orange Salad'),
  item('mint', 'drinks', ['vegan', 'vegetarian'], [], 'Mint Tea'),
  item('milk', 'drinks', ['vegetarian'], ['dairy'], 'Milk Coffee'),
 ],
};
const ids = (selection) => selection.sections.flatMap((section) => section.items.map((entry) => entry.id));

test('no filter shows everything', () => {
  const selection = filters.select(doc, {});
  assert.equal(selection.shownCount, 5);
  assert.equal(selection.hiddenCount, 0);
});

test('three vegan dishes, even with a search term and a favourite filter', () => {
  const vegan = filters.select(doc, { diet: ['vegan'] });
  assert.deepEqual(ids(vegan).sort(), ['couscous', 'mint', 'salad']);
  const searched = filters.select(doc, { diet: ['vegan'], query: 'tea' });
  assert.deepEqual(ids(searched), ['mint']);
  const favourite = filters.select(doc, { diet: ['vegan'], category: '__fav', favourites: ['couscous', 'tagine'] });
  assert.deepEqual(ids(favourite), ['couscous']);
  const category = filters.select(doc, { diet: ['vegan'], category: 'drinks' });
  assert.deepEqual(ids(category), ['mint']);
});

test('the five filters compose and the hidden count is what failed any of them', () => {
  const selection = filters.select(doc, {
   diet: ['vegan'], allergens: ['nuts'], query: '', category: 'mains', favourites: [],
  });
  // Scope: the two mains... three mains. Vegan mains: couscous, salad. Nuts
  // hides salad. Hidden: tagine (diet) and salad (allergen).
  assert.deepEqual(ids(selection), ['couscous']);
  assert.equal(selection.hiddenCount, 2);
  assert.equal(selection.scopeCount, 3);
});

test('two dietary tags mean both, not either', () => {
  const selection = filters.select(doc, { diet: ['vegan', 'vegetarian'] });
  assert.deepEqual(ids(selection).sort(), ['mint', 'salad']);
});

test('an empty result is an empty result, not a crash', () => {
  const selection = filters.select(doc, { diet: ['vegan'], query: 'tagine' });
  assert.equal(selection.shownCount, 0);
  assert.deepEqual(selection.sections, []);
});

test('unknown dietary tags are refused, naming the tag', () => {
  const broken = JSON.parse(JSON.stringify(doc));
  broken.items[0].diet = ['halal', 'keto'];
  const check = menu.validateMenu(broken);
  assert.equal(check.ok, false);
  assert.ok(check.errors.some((error) => /unknown dietary tag "keto"/.test(error)), check.errors.join('; '));
  const notArray = JSON.parse(JSON.stringify(doc));
  notArray.items[0].diet = 'vegan';
  assert.ok(menu.validateMenu(notArray).errors.some((error) => /diet: must be an array/.test(error)));
});

test('old documents without tags keep working', () => {
  const old = JSON.parse(JSON.stringify(doc));
  old.items.forEach((entry) => { delete entry.diet; });
  assert.equal(menu.validateMenu(old).ok, true);
  const migrated = menu.migrate(old);
  assert.equal(migrated.items[0].diet, undefined);
  const selection = filters.select(migrated, { diet: ['vegan'] });
  assert.equal(selection.shownCount, 0);
  assert.equal(filters.select(migrated, {}).shownCount, 5);
});

test('tags are exported and imported with the document', () => {
  menu.resetToSeed();
  const seeded = JSON.parse(menu.exportJSON());
  seeded.items[0].diet = ['vegan', 'halal'];
  assert.equal(menu.setMenu(seeded).ok, true);
  const exported = JSON.parse(menu.exportJSON());
  assert.deepEqual(exported.items[0].diet, ['vegan', 'halal']);
  menu.resetToSeed();
});

test('the printed sheet carries the dietary tags next to the allergens', () => {
  const model = print.buildSheet(doc, 'en');
  const mains = model.sections.find((section) => section.id === 'mains');
  assert.deepEqual(mains.items.find((entry) => entry.id === 'couscous').diet, ['vegan', 'halal']);
  assert.deepEqual(mains.items.find((entry) => entry.id === 'tagine').allergens, []);
});

test('every dietary tag is localized in all four languages', () => {
  for (const lang of i18n.LOCALES) {
   for (const tag of menu.DIETARY) {
    const text = i18n.t(lang, 'diet.' + tag);
    assert.notEqual(text, 'diet.' + tag, lang + '.' + tag);
    assert.ok(text.trim().length > 0);
   }
  }
  assert.deepEqual(menu.DIETARY, ['vegetarian', 'vegan', 'spicy', 'halal']);
  assert.equal(menu.DIETARY.indexOf('gluten-free'), -1, 'gluten-free is an allergen absence, not a tag');
});
