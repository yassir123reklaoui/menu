// Round 6: missing-translation detection and copy-from-English. English is
// the source; optional text (descriptions, closure reasons) only counts when
// the English text exists, and copy operations never mutate the input.
const test = require('node:test');
const assert = require('node:assert/strict');
const translations = require('../js/translations.js');
const data = require('../js/data.js');

const L = (en, ar, fr, es) => ({ en, ar: ar === undefined ? en + ' ar' : ar,
 fr: fr === undefined ? en + ' fr' : fr, es: es === undefined ? en + ' es' : es });
const item = (id, name, extra) => ({ id, categoryId: 'mains', priceMinor: 1000,
 available: true, allergens: [], options: [], name, ...(extra || {}) });
const baseDoc = () => ({
 schemaVersion: 1,
 restaurant: { id: 'demo', name: L('Café Atlas'), currency: 'MAD',
  timezone: 'Africa/Casablanca', locales: ['en', 'ar', 'fr', 'es'], offers: [], closures: [] },
 categories: [
  { id: 'mains', sort: 1, name: L('Mains') },
  { id: 'drinks', sort: 2, name: L('Drinks') },
 ],
 items: [item('tagine', L('Chicken Tagine')), item('couscous', L('Beef Couscous')),
  item('mint-tea', L('Mint Tea'))],
});

test('two items missing Arabic and one category missing French total three', () => {
 const doc = baseDoc();
 doc.items[0].name.ar = '';
 delete doc.items[1].name.ar;
 doc.categories[1].name.fr = '  ';
 const report = translations.missing(doc);
 assert.equal(report.total, 3);
 assert.deepEqual(report.byLanguage, { en: 0, ar: 2, fr: 1, es: 0 });
 assert.deepEqual(report.fields.map((f) => [f.kind, f.id, f.language]),
  [['category', 'drinks', 'fr'], ['item', 'tagine', 'ar'], ['item', 'couscous', 'ar']]);
 const field = report.fields[1];
 assert.equal(field.itemId, 'tagine');
 assert.equal(field.field, 'name');
 assert.equal(field.label, 'Chicken Tagine');
 assert.equal(field.path, 'items[tagine].name.ar');
});

test('copyAll fills one language from English and leaves the original alone', () => {
 const doc = baseDoc();
 doc.items[0].name.ar = '';
 delete doc.items[1].name.ar;
 doc.categories[1].name.fr = '';
 const before = JSON.stringify(doc);
 const arabic = translations.copyAll(doc, 'ar');
 assert.equal(arabic.filled, 2);
 assert.equal(arabic.doc.items[0].name.ar, 'Chicken Tagine');
 assert.equal(arabic.doc.items[1].name.ar, 'Beef Couscous');
 assert.equal(translations.missing(arabic.doc).byLanguage.ar, 0);
 const french = translations.copyAll(arabic.doc, 'fr');
 assert.equal(french.filled, 1);
 assert.equal(french.doc.categories[1].name.fr, 'Drinks');
 assert.equal(translations.missing(french.doc).total, 0);
 assert.equal(JSON.stringify(doc), before);
 assert.notEqual(arabic.doc, doc);
});

test('a fully translated menu reports zero, including the seed', () => {
 assert.equal(translations.missing(baseDoc()).total, 0);
 const seed = { restaurant: data.RESTAURANT, categories: data.CATEGORIES, items: data.ITEMS };
 const report = translations.missing(seed);
 assert.equal(report.total, 0);
 assert.deepEqual(report.byLanguage, { en: 0, ar: 0, fr: 0, es: 0 });
 assert.equal(translations.copyAll(seed, 'ar').filled, 0);
});

test('option groups, choices, offers and closure reasons are counted', () => {
 const doc = baseDoc();
 doc.items[0].options = [{ id: 'size', required: true, name: L('Size', ''), choices: [
  { id: 'normal', name: L('Normal'), priceDeltaMinor: 0 },
  { id: 'large', name: L('Large', undefined, ''), priceDeltaMinor: 1500 },
 ] }];
 doc.restaurant.offers = [{ id: 'welcome', kind: 'percent', value: 10, code: 'HI',
  name: L('Welcome offer', undefined, undefined, '') }];
 doc.restaurant.closures = [{ id: 'eid', from: '2026-12-25', to: '2026-12-26',
  reason: L('Eid holiday', '') }];
 const report = translations.missing(doc);
 assert.equal(report.total, 4);
 assert.deepEqual(report.byLanguage, { en: 0, ar: 2, fr: 1, es: 1 });
 assert.deepEqual(report.fields.map((f) => f.kind),
  ['option-group', 'option-choice', 'offer', 'closure']);
 const choice = report.fields[1];
 assert.equal(choice.itemId, 'tagine');
 assert.equal(choice.groupId, 'size');
 assert.equal(choice.path, 'items[tagine].options[size].choices[large].name.fr');
 assert.equal(report.fields[3].field, 'reason');
 assert.equal(report.fields[3].path, 'restaurant.closures[eid].reason.ar');
 const all = translations.copyAll(doc, 'ar');
 assert.equal(all.filled, 2);
 assert.equal(all.doc.items[0].options[0].name.ar, 'Size');
 assert.equal(all.doc.restaurant.closures[0].reason.ar, 'Eid holiday');
});

test('copyField fills exactly the referenced field, once', () => {
 const doc = baseDoc();
 doc.items[0].name.ar = '';
 doc.items[1].name.ar = '';
 const [first] = translations.missing(doc).fields;
 const before = JSON.stringify(doc);
 const result = translations.copyField(doc, first);
 assert.equal(result.filled, 1);
 assert.equal(result.doc.items[0].name.ar, 'Chicken Tagine');
 assert.equal(result.doc.items[1].name.ar, '');
 assert.equal(translations.copyField(result.doc, first).filled, 0);
 assert.equal(translations.copyField(doc, { kind: 'item', id: 'ghost', field: 'name', language: 'ar' }).filled, 0);
 assert.equal(JSON.stringify(doc), before);
});

test('missing English counts once and copies from the first written language', () => {
 const doc = baseDoc();
 doc.items[0].name = { ar: 'طاجين الدجاج', fr: 'Tajine de poulet', es: 'Tajín de pollo' };
 const report = translations.missing(doc);
 assert.equal(report.total, 1);
 assert.deepEqual(report.byLanguage, { en: 1, ar: 0, fr: 0, es: 0 });
 assert.equal(report.fields[0].label, 'طاجين الدجاج');
 const filled = translations.copyAll(doc, 'en');
 assert.equal(filled.filled, 1);
 assert.equal(filled.doc.items[0].name.en, 'طاجين الدجاج');
 assert.equal(doc.items[0].name.en, undefined);
});

test('descriptions count only when the English description exists', () => {
 const doc = baseDoc();
 doc.items[0].desc = L('Preserved lemon and olives.', '');
 doc.items[1].desc = { en: '', ar: 'كسكس بالخضار' };
 // items[2] has no desc at all.
 const report = translations.missing(doc);
 assert.equal(report.total, 1);
 assert.equal(report.fields[0].kind, 'description');
 assert.equal(report.fields[0].field, 'desc');
 assert.equal(report.fields[0].label, 'Chicken Tagine');
 const filled = translations.copyAll(doc, 'ar');
 assert.equal(filled.filled, 1);
 assert.equal(filled.doc.items[0].desc.ar, 'Preserved lemon and olives.');
 assert.equal(filled.doc.items[1].desc.ar, 'كسكس بالخضار');
});

test('restaurant name is counted and a plain string means English', () => {
 const doc = baseDoc();
 doc.restaurant.name = 'Café Atlas';
 const report = translations.missing(doc);
 assert.equal(report.total, 3);
 assert.deepEqual(report.fields.map((f) => [f.kind, f.language, f.path]), [
  ['restaurant', 'ar', 'restaurant.name.ar'],
  ['restaurant', 'fr', 'restaurant.name.fr'],
  ['restaurant', 'es', 'restaurant.name.es'],
 ]);
 const filled = translations.copyAll(doc, 'ar');
 assert.equal(filled.filled, 1);
 assert.deepEqual(filled.doc.restaurant.name, { en: 'Café Atlas', ar: 'Café Atlas' });
 assert.equal(doc.restaurant.name, 'Café Atlas');
});

test('restaurant.locales scopes the languages, defaulting to all four', () => {
 const doc = baseDoc();
 doc.restaurant.locales = ['en', 'ar'];
 doc.items[0].name.fr = '';
 doc.items[0].name.ar = '';
 const scoped = translations.missing(doc);
 assert.equal(scoped.total, 1);
 assert.deepEqual(scoped.byLanguage, { en: 0, ar: 1 });
 assert.deepEqual(scoped.languages, ['en', 'ar']);
 delete doc.restaurant.locales;
 const unscoped = translations.missing(doc);
 assert.equal(unscoped.total, 2);
 assert.deepEqual(unscoped.languages, ['en', 'ar', 'fr', 'es']);
});

test('firstOffenders slices the field list', () => {
 const doc = baseDoc();
 for (const entry of doc.items) entry.name.ar = '';
 doc.categories[0].name.fr = '';
 assert.equal(translations.firstOffenders(doc).length, 4);
 assert.deepEqual(translations.firstOffenders(doc, 2).map((f) => f.id), ['mains', 'tagine']);
 assert.deepEqual(translations.firstOffenders(baseDoc()), []);
});
