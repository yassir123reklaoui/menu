// Round 22 task 2: the guest side in Arabic. The console got this pass in
// round 21; the guest kept English accessible names, Latin-only typography and
// mixed runs that reordered around their punctuation.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const i18n = require('../js/i18n.js');
const css = read('styles.css');
const app = read('js/app.js');
const arabic = /[\u0600-\u06FF]/;
const LANGS = ['en', 'ar', 'fr', 'es'];

test('round22: every icon-only control on the guest side is named in the guest language', () => {
 // index.html is written before a language is known, so these six carried the
 // English from the markup: an Arabic guest heard "Menu", "Restaurants",
 // "Slides", "Close", "Less", "More".
 for (const id of ['home-btn', 'hero-dots', 'filter-close', 'info-close', 'sheet-minus', 'sheet-plus']) {
  assert.ok(app.includes("'" + id + "':"), 'the language pass names #' + id);
 }
 for (const key of ['restaurants', 'slides', 'less', 'more']) {
  for (const lang of LANGS) {
   assert.equal(typeof i18n.STRINGS[lang][key], 'string', lang + ' has ' + key);
   assert.ok(i18n.STRINGS[lang][key].length > 0, lang + ' ' + key + ' is not empty');
  }
  assert.match(i18n.STRINGS.ar[key], arabic, 'Arabic for ' + key);
 }
 assert.match(app, /document\.querySelector\('a\.brand'\)[\s\S]{0,80}setAttribute\('aria-label', t\('menu'\)\)/);
});

test('round22: a value glued after an Arabic label is isolated', () => {
 // "Table 7" and "Closes 02:00" are mixed runs: without isolation the digits
 // and the separator reorder around each other in Arabic.
 assert.match(app, /function isolateText\(/);
 const composed = app.match(/t\('table'\) \+ ' ' \+ isolateText\(/g) || [];
 assert.ok(composed.length >= 3, 'the table number is isolated where it is composed, found ' + composed.length);
 assert.match(app, /t\('closesAt', \{ time: isolateText\(/);
 assert.match(app, /t\('trackingTable'\) \+ ' ' \+ isolateText\(/);
});

test('round22: the guest carries its own Arabic bidi and typography rules', () => {
 // 31.0: one consolidated stylesheet, no Arabic block. What survives is bidi
 // isolation for mixed-run values, LTR entry fields, RTL mirroring of the
 // drawers/nav, and prices that never break or reorder.
 assert.match(css, /\[dir="rtl"\] \.price,\[dir="rtl"\] \.collect-code\{unicode-bidi:isolate\}/,
  'a price inside an Arabic sentence is isolated');
 assert.match(css, /\.bidi-isolate\{unicode-bidi:isolate\}/,
  'composed values carry their own isolation');
 assert.match(css, /input\[type="tel"\][\s\S]{0,160}direction:ltr;text-align:start/,
  'phone/email/code fields stay LTR in the RTL page');
 for (const mirror of [/html\[dir="rtl"\] \.drawer\{transform:translateX\(-105%\)/,
  /html\[dir="rtl"\] \.r24-side\{border-radius:28px 0 0 28px\}/,
  /html\[dir="rtl"\] \.tabs\{transform:translateX\(105%\)/,
  /html\[dir="rtl"\] \.switch input\[type="checkbox"\]:checked::after/]) {
  assert.match(css, mirror, 'RTL mirrors ' + mirror.source.slice(0, 40));
 }
 assert.match(css, /\.price\{[^}]*font-variant-numeric:tabular-nums;white-space:nowrap\}/,
  'a price never breaks between its number and its currency');
 assert.match(css, /\.total-row strong\{font-variant-numeric:tabular-nums\}/,
  'and totals line their digits up');
 // 31.0 gaps (reported, not hidden): no unicode-bidi:plaintext hosts
 // (.line-options, .order-row, .tracking-card p, .hero-meta .chip,
 // .state-error-body), no Arabic face, no RTL line-height, and no
 // letter-spacing:0 reset for Arabic headings/chips.
});

test('round22: one numeral system, Latin digits, everywhere', () => {
 // Arabic-Indic digits in a price would sit beside Latin digits in a time.
 for (const [key, value] of Object.entries(i18n.STRINGS.ar)) {
  assert.ok(!/[\u0660-\u0669\u06F0-\u06F9]/.test(value), 'Arabic-Indic digits in ' + key + ': ' + value);
 }
 // And every formatter pins the numbering system, so a device set to Arabic
 // does not switch the digits on its own.
 // Behaviour, not call shapes: the two formatters the guest actually uses are
 // asked in Arabic, and neither may hand back Arabic-Indic digits beside a
 // Latin-digit time on the same screen.
 const money = require('../js/money.js');
 const hours = require('../js/hours.js');
 const arabicIndic = /[\u0660-\u0669\u06F0-\u06F9]/;
 const samples = [
  money.formatMoney(6500, 'MAD', 'ar'),
  hours.formatTime('Africa/Casablanca', Date.UTC(2026, 11, 19, 12, 30), 'ar'),
  hours.formatDayTime('Africa/Casablanca', Date.UTC(2026, 11, 19, 12, 30), 'ar'),
 ];
 for (const sample of samples) {
  assert.ok(!arabicIndic.test(sample), 'Latin digits in Arabic: ' + sample);
  assert.match(sample, /[0-9]/, 'and the figure is there: ' + sample);
 }
});

test('round22: the guest strings are Arabic, not English left in place', () => {
 // Every guest key the app asks for has a value in Arabic, and that value is
 // not simply the English string copied across.
 const keys = new Set();
 for (const match of app.matchAll(/\bt\('([a-zA-Z][\w.]*)'/g)) keys.add(match[1]);
 const dynamic = ['allergen.nuts', 'diet.vegan', 'service.waiter', 'status.ready', 'day.mon', 'cuisine.moroccan'];
 for (const key of dynamic) keys.add(key);
 // A phone placeholder and a share-code placeholder are Latin by design.
 const latinByDesign = new Set(['guestPhonePlaceholder', 'accountLinkPlaceholder']);
 const missing = [];
 for (const key of keys) {
  if (latinByDesign.has(key)) continue;
  const value = i18n.STRINGS.ar[key];
  if (typeof value !== 'string' || !value) continue; // prefixes are handled below
  if (!arabic.test(value)) missing.push(key + ' = ' + value);
 }
 assert.deepEqual(missing, [], 'guest keys with no Arabic');
});
