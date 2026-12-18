const test = require('node:test');
const assert = require('node:assert/strict');
const i18n = require('../js/i18n.js');

test('every locale defines every English key, non-empty', () => {
  const englishKeys = Object.keys(i18n.STRINGS.en).sort();
  for (const lang of i18n.LOCALES) {
    const keys = Object.keys(i18n.STRINGS[lang]).sort();
    assert.deepEqual(keys, englishKeys, lang + ' must have exactly the English key set');
    for (const key of englishKeys) {
      assert.equal(typeof i18n.STRINGS[lang][key], 'string', lang + '.' + key + ' must be a string');
      assert.ok(i18n.STRINGS[lang][key].trim().length > 0, lang + '.' + key + ' must not be empty');
    }
  }
});

test('no locale silently falls back to the key name for a real UI string', () => {
  const keys = Object.keys(i18n.STRINGS.en);
  for (const lang of i18n.LOCALES) {
    for (const key of keys) assert.notEqual(i18n.t(lang, key), key, lang + '.' + key);
  }
});

test('Arabic and French/Spanish actually differ from English', () => {
  assert.notEqual(i18n.t('ar', 'cart'), i18n.t('en', 'cart'));
  assert.notEqual(i18n.t('fr', 'cart'), i18n.t('en', 'cart'));
  assert.notEqual(i18n.t('es', 'cart'), i18n.t('en', 'cart'));
});

test('placeholders are filled, and missing ones are left visible', () => {
  assert.equal(i18n.t('en', 'closesAt', { time: '15:00' }), 'Closes 15:00');
  assert.match(i18n.t('ar', 'hiddenCount', { n: 3 }), /3/);
  assert.equal(i18n.t('en', 'closesAt'), 'Closes {time}');
});

test('unknown keys and unknown locales degrade safely', () => {
  assert.equal(i18n.t('de', 'cart'), i18n.t('en', 'cart'));
  assert.equal(i18n.t('en', 'nope.nope'), 'nope.nope');
});

test('direction and locale checks', () => {
  assert.equal(i18n.dirFor('ar'), 'rtl');
  for (const lang of ['en', 'fr', 'es']) assert.equal(i18n.dirFor(lang), 'ltr');
  assert.equal(i18n.isLocale('ar'), true);
  assert.equal(i18n.isLocale('de'), false);
});

test('localized names fall back en -> any value, never undefined', () => {
  assert.equal(i18n.pickName({ en: 'Tea', fr: 'Thé' }, 'fr'), 'Thé');
  assert.equal(i18n.pickName({ en: 'Tea' }, 'ar'), 'Tea');
  assert.equal(i18n.pickName({ ar: 'أتاي' }, 'ar'), 'أتاي');
  assert.equal(i18n.pickName({}, 'ar'), '');
  assert.equal(i18n.pickName('plain', 'ar'), 'plain');
});
