// Hotfix after round 17: a menu saved before the category tiles existed keeps
// its categories with no photo, so the guest rail fell back to a dish photo or
// an icon and the owner never saw the new tiles. migrate() now fills the
// bundled tile for a category that has none, and never touches an owner's pick.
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

function legacyDocument() {
  // A menu as rounds 1-16 wrote it: categories with no photo, focal or alt.
  return {
    schemaVersion: 1,
    restaurant: { name: { en: 'Café Atlas', ar: 'مقهى الأطلس' }, currency: 'MAD', timezone: 'Africa/Casablanca' },
    categories: [
      { id: 'breakfast', sort: 1, name: { en: 'Breakfast', ar: 'الفطور' } },
      { id: 'mains', sort: 2, name: { en: 'Mains', ar: 'الأطباق الرئيسية' } },
      { id: 'drinks', sort: 3, name: { en: 'Drinks', ar: 'المشروبات' } },
      { id: 'desserts', sort: 4, name: { en: 'Desserts', ar: 'الحلويات' } },
    ],
    items: [
      { id: 'msemen', categoryId: 'breakfast', priceMinor: 2000, allergens: [], available: true, name: { en: 'Msemen', ar: 'مسمن' } },
    ],
  };
}

test('a saved menu gains the bundled category tiles', () => {
  const menu = freshMenu();
  const migrated = menu.migrate(legacyDocument());
  const byId = Object.fromEntries(migrated.categories.map((c) => [c.id, c]));
  assert.equal(byId.breakfast.photo, 'photos/categories/breakfast.webp');
  assert.equal(byId.mains.photo, 'photos/categories/mains.webp');
  assert.equal(byId.drinks.photo, 'photos/categories/drinks.webp');
  assert.equal(byId.desserts.photo, 'photos/categories/desserts.webp');
  assert.ok(byId.breakfast.focal && typeof byId.breakfast.focal.x === 'number');
  assert.ok(byId.breakfast.alt && byId.breakfast.alt.ar);
});

test('a category matched only by its English name still gets a tile', () => {
  const menu = freshMenu();
  const doc = legacyDocument();
  doc.categories = [{ id: 'cat-9f2', sort: 1, name: { en: 'drinks' } }];
  const migrated = menu.migrate(doc);
  assert.equal(migrated.categories[0].photo, 'photos/categories/drinks.webp');
});

test("an owner's own category photo is never replaced", () => {
  const menu = freshMenu();
  const doc = legacyDocument();
  doc.categories[0].photo = 'photos/hero-1.webp';
  doc.categories[0].focal = { x: 0.2, y: 0.8 };
  doc.categories[1].photoUrl = '/api/photos/mine.webp';
  const migrated = menu.migrate(doc);
  assert.equal(migrated.categories[0].photo, 'photos/hero-1.webp');
  assert.deepEqual(migrated.categories[0].focal, { x: 0.2, y: 0.8 });
  assert.equal(migrated.categories[1].photoUrl, '/api/photos/mine.webp');
  assert.equal(migrated.categories[1].photo, undefined);
});

test('a category with no bundled tile is left alone', () => {
  const menu = freshMenu();
  const doc = legacyDocument();
  doc.categories = [{ id: 'sushi', sort: 1, name: { en: 'Sushi' } }];
  doc.items = [{ id: 'nigiri', categoryId: 'sushi', priceMinor: 3000, allergens: [], available: true, name: { en: 'Nigiri' } }];
  const migrated = menu.migrate(doc);
  assert.equal(migrated.categories[0].photo, undefined);
  assert.equal(menu.validateMenu(migrated).ok, true);
});

test('the migrated document still validates', () => {
  const menu = freshMenu();
  const migrated = menu.migrate(legacyDocument());
  assert.equal(menu.validateMenu(migrated).ok, true);
});
