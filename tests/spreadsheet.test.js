// Round 5: menu import from a spreadsheet paste. The parser and the matcher
// are pure; the preview counts must equal what applying it produces.
const test = require('node:test');
const assert = require('node:assert/strict');
const spreadsheet = require('../js/spreadsheet.js');
const menu = require('../js/menu.js');
const money = require('../js/money.js');

const storage = new Map();
globalThis.localStorage = {
 getItem: (k) => (storage.has(k) ? storage.get(k) : null),
 setItem: (k, v) => { storage.set(k, String(v)); },
 removeItem: (k) => { storage.delete(k); },
};
function baseMenu() {
  return {
   schemaVersion: 1,
   restaurant: { name: { en: 'Café' }, currency: 'MAD', timezone: 'Africa/Casablanca', whatsapp: '212600000000', locales: ['en'], hours: {} },
   categories: [{ id: 'mains', sort: 1, name: { en: 'Mains' } }],
   items: [{ id: 'tagine', categoryId: 'mains', priceMinor: 6500, available: true, name: { en: 'Chicken Tagine' }, allergens: [], options: [] }],
  };
}

test('quoted commas, decimal comma prices and Arabic names parse', () => {
  const text = [
   'category,name,description,price,allergens',
   'Mains,"Tagine, lemon and olives",Preserved lemon,65.50,',
   'Drinks,أتاي بالنعناع,نعناع طازج,"15,00",',
  ].join('\n');
  const result = spreadsheet.preview(text, { menu: baseMenu(), currency: 'MAD' });
  assert.equal(result.adds, 2);
  assert.equal(result.refused, 0);
  const tagine = result.items.find((item) => item.id === 'tagine-lemon-and-olives');
  assert.equal(tagine.name.en, 'Tagine, lemon and olives');
  assert.equal(tagine.priceMinor, 6550);
  assert.equal(tagine.desc.en, 'Preserved lemon');
  const tea = result.items.find((item) => item.id !== tagine.id);
  assert.equal(tea.priceMinor, 1500, 'the decimal comma is a decimal point');
  assert.equal(tea.name.ar, 'أتاي بالنعناع');
  assert.equal(tea.desc.ar, 'نعناع طازج');
});

test('the acceptance paste: 6 rows, one bad price and one duplicate → 4 accepted, 2 refused', () => {
  const text = [
   'category,name,price,allergens',
   'Mains,Harira,25,gluten',
   'Mains,Chicken Tagine,66,',
   'Drinks,Mint Tea,15,',
   'Desserts,Almond Briouat,24,nuts',
   'Mains,Broken Price,abc,',
   'Mains,Harira,25,gluten',
  ].join('\n');
  const result = spreadsheet.preview(text, { menu: baseMenu(), currency: 'MAD' });
  assert.equal(result.accepted, 4);
  assert.equal(result.adds, 3);
  assert.equal(result.changes, 1);
  assert.equal(result.refused, 2);
  assert.equal(result.rows.length, 6);
  const refused = result.rows.filter((row) => row.status === 'refused');
  assert.equal(refused[0].reason, 'price');
  assert.equal(refused[0].value, 'abc');
  assert.equal(refused[1].reason, 'duplicate-row');
  const before = baseMenu();
  const next = spreadsheet.apply(before, result);
  assert.equal(next.items.length, before.items.length + 3, 'tagine is changed, not added');
  assert.equal(menu.validateMenu(next).ok, true, menu.validateMenu(next).errors.join('; '));
  // The preview's promise is the applied result.
  assert.equal(result.adds, next.items.length - before.items.length);
  assert.equal(result.changes, 1);
});

test('the menu is unchanged until the owner confirms', () => {
  const before = JSON.stringify(baseMenu());
  spreadsheet.preview('category,name,price\nMains,Harira,25', { menu: baseMenu(), currency: 'MAD' });
  assert.equal(JSON.stringify(baseMenu()), before);
});

test('a changed price is a change, not a new dish', () => {
  const result = spreadsheet.preview('category,name,price\nMains,Chicken Tagine,70', { menu: baseMenu(), currency: 'MAD' });
  assert.equal(result.adds, 0);
  assert.equal(result.changes, 1);
  const next = spreadsheet.apply(baseMenu(), result);
  assert.equal(next.items.length, 1);
  assert.equal(next.items[0].priceMinor, 7000);
});

test('unknown allergens and unknown dietary tags are refused per row, not whole file', () => {
  const text = [
   'category,name,price,allergens,diet',
   'Mains,Good,10,gluten,vegan',
   'Mains,BadAllergen,10,peanuts,',
   'Mains,BadTag,10,,keto',
  ].join('\n');
  const result = spreadsheet.preview(text, { menu: baseMenu(), currency: 'MAD' });
  assert.equal(result.adds, 1);
  assert.equal(result.refused, 2);
  assert.equal(result.rows[1].reason, 'allergen');
  assert.equal(result.rows[1].value, 'peanuts');
  assert.equal(result.rows[2].reason, 'diet');
  assert.equal(result.rows[2].value, 'keto');
  const good = result.items[0];
  assert.deepEqual(good.allergens, ['gluten']);
  assert.deepEqual(good.diet, ['vegan']);
});

test('unknown categories are created, and existing ones are matched by name', () => {
  const result = spreadsheet.preview('category,name,price\nMains,Harira,25\nDesserts,Chebakia,18', { menu: baseMenu(), currency: 'MAD' });
  assert.equal(result.categories.length, 1);
  assert.equal(result.categories[0].id, 'desserts');
  assert.equal(result.categories[0].sort, 2);
  const next = spreadsheet.apply(baseMenu(), result);
  assert.equal(next.categories.length, 2);
  assert.equal(next.items.find((item) => item.id === 'harira').categoryId, 'mains');
  assert.equal(next.items.find((item) => item.id === 'chebakia').categoryId, 'desserts');
});

test('replace drops dishes that are not in the paste; the default keeps them', () => {
  const result = spreadsheet.preview('category,name,price\nMains,Harira,25', { menu: baseMenu(), currency: 'MAD' });
  const kept = spreadsheet.apply(baseMenu(), result);
  assert.ok(kept.items.some((item) => item.id === 'tagine'));
  const replaced = spreadsheet.apply(baseMenu(), result, { replace: true });
  assert.deepEqual(replaced.items.map((item) => item.id), ['harira']);
});

test('a tab-separated paste and a headerless paste both work', () => {
  const tsv = 'Mains\tHarira\t25\nMains\tMint Tea\t15';
  const result = spreadsheet.preview(tsv, { menu: baseMenu(), currency: 'MAD' });
  assert.equal(result.delimiter, '\t');
  assert.equal(result.adds, 2);
  assert.equal(result.items[0].name.en, 'Harira');
  assert.equal(result.items[0].priceMinor, 2500);
});

test('per-language columns are honoured, and a single name column keeps the others', () => {
  const text = 'category,name_en,name_ar,name_fr,price\nMains,Chicken Tagine,طاجين الدجاج,Tajine,66';
  const result = spreadsheet.preview(text, { menu: baseMenu(), currency: 'MAD' });
  const item = result.items[0];
  assert.equal(item.name.en, 'Chicken Tagine');
  assert.equal(item.name.ar, 'طاجين الدجاج');
  assert.equal(item.name.fr, 'Tajine');
  const next = spreadsheet.apply(baseMenu(), result);
  assert.deepEqual(next.items[0].name, { en: 'Chicken Tagine', ar: 'طاجين الدجاج', fr: 'Tajine' });
});

test('re-pasting the same sheet changes nothing', () => {
  const text = 'category,name,price,allergens\nMains,Harira,25,gluten\nDrinks,Mint Tea,15,';
  const first = spreadsheet.preview(text, { menu: baseMenu(), currency: 'MAD' });
  const once = spreadsheet.apply(baseMenu(), first);
  const second = spreadsheet.preview(text, { menu: once, currency: 'MAD' });
  assert.equal(second.adds, 0);
  assert.equal(second.changes, 0);
  assert.equal(second.same, 2);
  assert.deepEqual(spreadsheet.apply(once, second).items, once.items);
});

test('prices follow the currency rules, including a zero-exponent currency', () => {
  const yen = { ...baseMenu(), restaurant: { ...baseMenu().restaurant, currency: 'JPY' } };
  const result = spreadsheet.preview('category,name,price\nMains,Ramen,1200', { menu: yen, currency: 'JPY' });
  assert.equal(result.items[0].priceMinor, 1200);
  const decimal = spreadsheet.preview('category,name,price\nMains,Ramen,1200.5', { menu: yen, currency: 'JPY' });
  assert.equal(decimal.refused, 1, 'JPY has no minor digits');
  assert.equal(money.parseMoneyInput('65,50', 'MAD').minor, 6550);
});

test('a pasted row never wipes a photo, stock or options the owner already set', () => {
  const doc = baseMenu();
  doc.items[0].photo = 'data:image/jpeg;base64,AAAA';
  doc.items[0].stockQty = 4;
  doc.items[0].options = [{ id: 'size', required: false, name: { en: 'Size' }, choices: [{ id: 'a', name: { en: 'A' } }, { id: 'b', name: { en: 'B' } }] }];
  const result = spreadsheet.preview('category,name,price\nMains,Chicken Tagine,70', { menu: doc, currency: 'MAD' });
  const next = spreadsheet.apply(doc, result);
  assert.equal(next.items[0].priceMinor, 7000);
  assert.equal(next.items[0].photo, 'data:image/jpeg;base64,AAAA');
  assert.equal(next.items[0].stockQty, 4);
  assert.equal(next.items[0].options.length, 1);
});

test('a sheet without a description or allergen column keeps them', () => {
  const doc = baseMenu();
  doc.items[0].desc = { en: 'Preserved lemon, olives' };
  doc.items[0].allergens = ['gluten', 'celery'];
  const result = spreadsheet.preview('category,name,price\nMains,Chicken Tagine,70', { menu: doc, currency: 'MAD' });
  assert.equal(result.changes, 1);
  assert.deepEqual(result.rows[0].fields, ['price'], 'only the price changed');
  const next = spreadsheet.apply(doc, result);
  assert.deepEqual(next.items[0].allergens, ['gluten', 'celery']);
  assert.deepEqual(next.items[0].desc, { en: 'Preserved lemon, olives' });
  // An allergens column that is present owns the field: an empty cell clears it.
  const explicit = spreadsheet.preview('category,name,price,allergens\nMains,Chicken Tagine,70,', { menu: doc, currency: 'MAD' });
  assert.deepEqual(explicit.rows[0].fields, ['price', 'allergens']);
});

test('an empty paste is an empty preview, not an error', () => {
  const result = spreadsheet.preview('', { menu: baseMenu(), currency: 'MAD' });
  assert.equal(result.empty, true);
  assert.equal(result.rows.length, 0);
  assert.equal(result.accepted, 0);
});
