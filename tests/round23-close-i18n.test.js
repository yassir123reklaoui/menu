// Round 23: the daily-close card was half English in Arabic. It composed its
// sentences from fragments ("Freezes today (" + day + ", " + tz + ") into a
// close record..."), so the Arabic console showed English words around the
// numbers. Every one of those sentences is now one keyed template with named
// placeholders, translated in all four languages.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const i18n = require('../js/i18n.js');

const ROOT = path.join(__dirname, '..');
const KEYS = [
  'Freezes {day} ({tz}) into a close record. The order log is untouched; last {cap} closes kept.',
  'Today is closed: {n} orders · {total} · closed {time}',
  'Day closed: {n} orders · {total}',
  '{name} · {n} orders · {total}',
  '{day} · {n} orders · {total}',
  'reopened',
  'reopens {n}',
  'est. {n} min',
  '{n} min off ({count} orders, {late} late / {early} early)',
];

const stripPlaceholders = (text) => text.replace(/\{[a-z]+\}/g, '');

test('every daily-close template is translated in all four languages', () => {
  for (const key of KEYS) {
    for (const lang of ['ar', 'fr', 'es']) {
      const text = i18n.SOURCE_TEXT[lang][key];
      assert.ok(text, lang + ' has ' + key);
      // "est." is the same abbreviation in French and Spanish; every other
      // template must differ from the English source.
      if (key !== 'est. {n} min') assert.notEqual(text, key, lang + ' actually translates: ' + key);
    }
  }
});

test('the Arabic templates carry no Latin words left over from English', () => {
  for (const key of KEYS) {
    const text = stripPlaceholders(i18n.SOURCE_TEXT.ar[key]);
    assert.doesNotMatch(text, /[A-Za-z]{2,}/, 'no Latin word in Arabic: ' + key);
    assert.match(text, /[\u0600-\u06FF]/, 'Arabic letters present: ' + key);
  }
});

test('placeholders survive translation, so no number is dropped', () => {
  for (const key of KEYS) {
    const names = (key.match(/\{([a-z]+)\}/g) || []).sort();
    for (const lang of ['ar', 'fr', 'es']) {
      const translated = i18n.SOURCE_TEXT[lang][key];
      const kept = (translated.match(/\{([a-z]+)\}/g) || []).sort();
      assert.deepEqual(kept, names, lang + ' keeps every placeholder in: ' + key);
    }
  }
});

test('the close card composes those templates instead of concatenating English', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js', 'admin.js'), 'utf8');
  assert.doesNotMatch(source, /'Freezes today \('/, 'the old fragment is gone');
  assert.match(source, /TT\('Freezes \{day\} \(\{tz\}\) into a close record\./, 'the card asks for the keyed sentence');
  assert.match(source, /TT\('Today is closed: \{n\} orders · \{total\} · closed \{time\}'/, 'the closed line is keyed');
});
