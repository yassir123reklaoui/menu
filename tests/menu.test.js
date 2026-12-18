// Menu document: validation, persistence across a reload, export/import.
// A tiny localStorage shim lets us simulate a browser reload in node.
const test = require('node:test');
const assert = require('node:assert/strict');

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => { storage.set(k, String(v)); },
  removeItem: (k) => { storage.delete(k); },
};

function freshMenu() {
  delete require.cache[require.resolve('../js/menu.js')];
  delete require.cache[require.resolve('../js/store.js')];
  return require('../js/menu.js');
}

const menuModule = freshMenu();
const store = require('../js/store.js');

test('the seed menu is a valid document in all four locales', () => {
  const menu = menuModule.getMenu();
  assert.equal(menuModule.validateMenu(menu).ok, true);
  for (const item of menu.items) {
    for (const lang of ['en', 'ar', 'fr', 'es']) {
      assert.ok(item.name[lang] && item.name[lang].trim(), item.id + ' name.' + lang);
      assert.ok(item.desc[lang] && item.desc[lang].trim(), item.id + ' desc.' + lang);
    }
  }
});

test('every option group has at least two choices with integer deltas', () => {
  for (const item of menuModule.getMenu().items) {
    for (const group of item.options || []) {
      assert.ok(group.choices.length >= 2, item.id + '/' + group.id);
      for (const choice of group.choices) {
        assert.ok(Number.isInteger(choice.priceDeltaMinor), item.id + '/' + group.id + '/' + choice.id);
      }
    }
  }
});

test('the menu carries a nuts item, so the allergen filter has something to hide', () => {
  assert.ok(menuModule.allergensInMenu().includes('nuts'));
  assert.ok(menuModule.getMenu().items.some((i) => i.available && i.allergens.includes('nuts')));
});

test('editing a price survives a reload', () => {
  const menu = menuModule.getMenu();
  const edited = JSON.parse(JSON.stringify(menu));
  edited.items.find((i) => i.id === 'tagine').priceMinor = 9900;
  assert.equal(menuModule.setMenu(edited).ok, true);

  const reloaded = freshMenu();
  assert.equal(reloaded.getMenu().items.find((i) => i.id === 'tagine').priceMinor, 9900);
  menuModule.resetToSeed();
});

test('export -> wipe storage -> import gives back an identical menu', () => {
  const before = menuModule.exportJSON();
  storage.clear();
  const reloaded = freshMenu();
  assert.equal(reloaded.exportJSON(), before, 'fresh browser starts from the same seed');

  const edited = JSON.parse(before);
  edited.items[0].priceMinor = 12345;
  const exported = JSON.stringify(edited);
  const result = reloaded.importJSON(exported);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(JSON.parse(reloaded.exportJSON()).items[0].priceMinor, 12345);
  menuModule.resetToSeed();
});

test('an invalid import is rejected and keeps the current menu', () => {
  const good = menuModule.exportJSON();
  const broken = JSON.parse(good);
  broken.items[0].priceMinor = 65.5;
  broken.items[1].categoryId = 'nope';
  const result = menuModule.importJSON(JSON.stringify(broken));
  assert.equal(result.ok, false);
  assert.ok(result.errors.length >= 2);
  assert.ok(result.errors.some((e) => /priceMinor/.test(e)));
  assert.ok(result.errors.some((e) => /unknown category/.test(e)));
  assert.equal(menuModule.exportJSON(), good, 'existing data untouched');
});

test('import rejects text that is not JSON, and JSON that is not a menu', () => {
  const notJson = menuModule.importJSON('{oops');
  assert.equal(notJson.ok, false);
  assert.match(notJson.errors[0], /not valid JSON/);
  assert.equal(menuModule.importJSON('[]').ok, false);
  assert.equal(menuModule.importJSON('{"hello":1}').ok, false);
});

test('validation catches duplicate ids, bad currency, bad timezone and bad hours', () => {
  const doc = JSON.parse(menuModule.exportJSON());
  doc.items.push(JSON.parse(JSON.stringify(doc.items[0])));
  doc.restaurant.currency = 'MOROCCO';
  doc.restaurant.timezone = 'Mars/Olympus';
  doc.restaurant.hours.mon = [['9am', '17:00']];
  const result = menuModule.validateMenu(doc);
  assert.equal(result.ok, false);
  const joined = result.errors.join('\n');
  assert.match(joined, /duplicate item id/);
  assert.match(joined, /3-letter ISO code/);
  assert.match(joined, /not a known IANA timezone/);
  assert.match(joined, /time must look like/);
});

test('a document from a newer schema version is not guessed at', () => {
  storage.set('menu.v1.menu', JSON.stringify({ schemaVersion: 99, value: { nope: true } }));
  const reloaded = freshMenu();
  assert.equal(reloaded.validateMenu(reloaded.getMenu()).ok, true);
  assert.equal(reloaded.getMenu().items.length, menuModule.getMenu().items.length);
  storage.clear();
  menuModule.resetToSeed();
});

test('store wraps values with a schemaVersion and reads round-0 bare values', () => {
  storage.clear();
  store.save('lang', 'ar');
  const raw = JSON.parse(storage.get('menu.v1.lang'));
  assert.equal(raw.schemaVersion, 1);
  assert.equal(raw.value, 'ar');
  assert.equal(store.load('lang', 'en'), 'ar');

  storage.set('menu.v1.lang', JSON.stringify('fr')); // round-0 shape
  assert.equal(store.load('lang', 'en'), 'fr');
  assert.equal(store.load('missing', 'en'), 'en');
  storage.clear();
});

test('a new item may start with empty descriptions but not with non-text ones', () => {
  const doc = JSON.parse(menuModule.exportJSON());
  doc.items.push({
    id: 'brand-new', categoryId: doc.categories[0].id, priceMinor: 4500, allergens: [], available: true,
    name: { en: 'New item', ar: 'طبق جديد', fr: 'Nouveau plat', es: 'Nuevo plato' },
    desc: { en: '', ar: '', fr: '', es: '' },
    options: [],
  });
  assert.equal(menuModule.validateMenu(doc).ok, true);
  doc.items[doc.items.length - 1].desc = { en: 42 };
  const result = menuModule.validateMenu(doc);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /desc: locale "en" must be text/.test(e)));
});

// Round 7 changed this contract: an empty language is a missing translation,
// not a broken document (the Translations card reports those gaps, and the
// console writes '' for a language the owner has not filled yet). A name with
// no language at all is still refused.
test('a name may be missing a translation but not every language', () => {
  const doc = JSON.parse(menuModule.exportJSON());
  doc.items[0].name = { en: 'Msemen', ar: '   ' };
  assert.equal(menuModule.validateMenu(doc).ok, true, 'a missing Arabic name is a translation gap');
  doc.items[0].name = { en: '  ', ar: '   ' };
  const result = menuModule.validateMenu(doc);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /name: must have at least one language filled in/.test(e)));
});
