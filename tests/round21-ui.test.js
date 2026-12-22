// Round 21: the UI round. One design system instead of per-panel styling, a
// console chrome that fits a phone, dense tables that become labelled rows,
// Arabic that keeps its own direction inside a mixed sentence, and the console
// panels the user opens most speaking the console's language.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../js/i18n.js');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const css = read('styles.css');
const admin = read('js/admin.js');
const LANGS = ['en', 'ar', 'fr', 'es'];

// The design-system block is the last section of the stylesheet; the tests below
// only read it, so an older rule earlier in the file cannot make them pass.
const system = css.slice(css.indexOf('Round 21: the design system'));

test('round21: one design system, defined once and last', () => {
 assert.ok(system.length > 2000, 'the design-system block is present');
 for (const token of ['--s1:', '--s4:', '--s7:', '--t-base:', '--r-md:', '--control-h:']) {
  assert.ok(system.includes(token), 'tokens define ' + token);
 }
 for (const rule of ['.card {', '.btn, a.btn {', '.field', '.badge, .pill {', '.empty {',
  '.data-table', '.action-grid', '.tabs {']) {
  assert.ok(system.includes(rule), 'the design system defines ' + rule);
 }
 // The brand survives: cream ground, burgundy accent, gold, serif display.
 assert.match(css, /--accent:\s*#[0-9a-f]{6}/i, 'the accent colour is still a token');
 assert.match(css, /--gold:\s*#[0-9a-f]{6}/i, 'gold is still a token');
 assert.match(css, /--display:/, 'the serif display face is still a token');
});

test('round21: the console chrome fits a phone', () => {
 const tabs = system.match(/\.tabs \{[^}]+\}/);
 assert.ok(tabs, 'the tab strip is styled in the design system');
 assert.match(tabs[0], /flex-wrap: nowrap/, '23 tabs stay on one scrolling row');
 assert.match(tabs[0], /overflow-x: auto/, 'the strip scrolls sideways');
 const bar = system.match(/@media \(max-width: 720px\) \{\s*\.admin-bar \{[^}]+\}/);
 assert.ok(bar, 'the admin bar restacks below 720px');
 assert.match(bar[0], /grid-template-columns: minmax\(0, 1fr\)/, 'title and actions stack');
});

test('round21: a dense table becomes labelled rows on a phone', () => {
 const narrow = system.match(/@media \(max-width: 640px\) \{[\s\S]*?\n\}/);
 assert.ok(narrow, 'there is a narrow-screen rule for tables');
 assert.match(narrow[0], /thead \{ display: none/, 'column headers are hidden, not squeezed');
 assert.match(narrow[0], /td::before \{[^}]*content: attr\(data-label\)/, 'each cell shows its column name');
 assert.ok(/\.data-table td, \.funnel-table td/.test(narrow[0]), 'every dense table gets it, not one');
 // The label comes from the header at render time, so no table needs per-cell markup.
 assert.match(admin, /function r21LabelTables\(\)/, 'the labeller exists');
 assert.match(admin, /new MutationObserver\(\(\) => r21LabelTables\(\)\)/, 're-rendered panels are relabelled');
 assert.match(admin, /setAttribute\('data-label', heads\[index\]\)/, 'the header text becomes the label');
});

test('round21: Arabic keeps its direction inside a mixed sentence', () => {
 assert.match(system, /unicode-bidi: plaintext/, 'paragraph direction follows the first strong character');
 assert.match(system, /html\[dir="rtl"\] body \{ font-family: "Noto Naskh Arabic"/,
  'Arabic gets an Arabic face first');
 assert.match(system, /html\[dir="rtl"\] \{ --lh-body: 1\.75/, 'and a line height that holds its marks');
 assert.match(system, /html\[dir="rtl"\] h1, html\[dir="rtl"\] h2, html\[dir="rtl"\] h3 \{[^}]*letter-spacing: 0/,
  'no letter-spacing on Arabic display type');
});

test('round21: every control a thumb must find is tall enough', () => {
 const targets = system.match(/\.chip, \.today-chip, \.saved-filter, \.brand \{ min-height: var\(--control-h-sm\)/);
 assert.ok(targets, 'chips and the brand are 40px tall');
 assert.match(system, /\.hero-dot::after \{ content: ""; position: absolute; inset: -8px; \}/,
  'the 8px hero dot carries a 24px hit area');
 assert.match(css, /\.appbar-actions \.chip \{ min-height: var\(--control-h-sm\)/,
  'the appbar chips use the token, not their own number');
});

test('round21: the console chrome and the digest speak all four languages', () => {
 const keys = Object.keys(i18n.STRINGS.en).filter((key) => key.startsWith('admin.r21.'));
 assert.ok(keys.length >= 19, 'the round-21 keys are present, found ' + keys.length);
 for (const lang of LANGS) {
  for (const key of keys) {
   assert.equal(typeof i18n.STRINGS[lang][key], 'string', lang + ' has ' + key);
   assert.ok(i18n.STRINGS[lang][key].length > 0, lang + ' ' + key + ' is not empty');
  }
 }
 // The same placeholders in every language, so no translation loses a figure.
 for (const key of keys) {
  const en = (i18n.STRINGS.en[key].match(/\{\w+\}/g) || []).sort().join(',');
  for (const lang of LANGS) {
   const other = (i18n.STRINGS[lang][key].match(/\{\w+\}/g) || []).sort().join(',');
   assert.equal(other, en, lang + ' ' + key + ' keeps its placeholders');
  }
 }
 // The menu-profile bar was hardcoded English inside a translated console.
 for (const key of ['profileLabel', 'profileNew', 'profileRename', 'profileDuplicate', 'profileDelete', 'profileNote']) {
  assert.ok(admin.includes("TX('admin.r21." + key + "'"), 'the profile bar translates ' + key);
 }
 assert.ok(!/class: 'profile-label', text: 'Menu profile'/.test(admin), 'no hardcoded profile label is left');
});

test('round21: the digest panel is fully translated and its actions fit a phone', () => {
 for (const key of ['thisWeek', 'lastWeek', 'rating', 'ratingNone', 'digestIntro', 'printA4',
  'copyText', 'sendWhatsApp', 'textVersion', 'clipboardMissing', 'copied', 'copyFailed', 'whatsappFirst']) {
  assert.ok(admin.includes("admin.r21." + key), 'the digest uses admin.r21.' + key);
 }
 const digest = admin.slice(admin.indexOf('function renderDigest()'));
 const body = digest.slice(0, digest.indexOf('function renderShare()'));
 assert.ok(!/text: '(This week|Last week|Print A4 digest|Copy text|Send on WhatsApp|Text version)'/.test(body),
  'no English button label is left in the digest');
 assert.ok(body.includes("class: 'action-grid'"), 'the digest actions use the shared action grid');
 assert.ok(system.includes('.action-grid { display: grid'), 'which is one column on a phone');
});

test('round21: no key is an English copy in another language', () => {
 // A key whose English value is prose must be real prose in every language.
 // The round-14 batch was added with the English text copied into all four
 // languages, so an Arabic owner saw an Arabic console frame around English
 // panels. This guards the whole file, not just the keys touched this round.
 const arabic = /[\u0600-\u06FF]/;
 const prose = Object.keys(i18n.STRINGS.en).filter((key) =>
  i18n.STRINGS.en[key].length >= 20 && /\s/.test(i18n.STRINGS.en[key]));
 assert.ok(prose.length > 300, 'the file has prose to check, found ' + prose.length);
 const englishIn = { ar: [], fr: [], es: [] };
 for (const key of prose) {
  if (!arabic.test(i18n.STRINGS.ar[key])) englishIn.ar.push(key);
  if (i18n.STRINGS.fr[key] === i18n.STRINGS.en[key]) englishIn.fr.push(key);
  if (i18n.STRINGS.es[key] === i18n.STRINGS.en[key]) englishIn.es.push(key);
 }
 assert.deepEqual(englishIn.ar, [], 'Arabic keys without Arabic letters');
 assert.deepEqual(englishIn.fr, [], 'French keys that are still English');
 assert.deepEqual(englishIn.es, [], 'Spanish keys that are still English');
});

test('round21: the kitchen board, staff, versions and storage panels speak Arabic', () => {
 // The panels the owner opens first: their whole batch, not a sample.
 const keys = Object.keys(i18n.STRINGS.en).filter((key) => key.startsWith('admin.r14.'));
 assert.ok(keys.length >= 70, 'the round-14 batch is present, found ' + keys.length);
 for (const key of keys) {
  assert.match(i18n.STRINGS.ar[key], /[\u0600-\u06FF]/, 'admin.r14 key ' + key + ' is Arabic');
 }
});

test('round21: the orders panel and its log speak the console language', () => {
 for (const key of ['orderOne', 'orderMany', 'ordersToday', 'ordersHolds', 'ordersCorrupt',
  'ordersCap', 'ordersCapSaved', 'ordersCsv', 'ordersClear', 'ordersClearConfirm',
  'ordersRecent', 'ordersNone', 'ordersOutbox', 'ordersTax', 'ordersIncl', 'ordersService',
  'ordersDelivery', 'ordersDeliveryTo', 'ordersPrintTicket']) {
  assert.ok(admin.includes('admin.r21.' + key), 'the orders panel uses admin.r21.' + key);
  for (const lang of LANGS) {
   assert.ok(i18n.STRINGS[lang]['admin.r21.' + key], lang + ' has admin.r21.' + key);
  }
 }
 const orders = admin.slice(admin.indexOf('function renderOrders()'));
 const body = orders.slice(0, orders.indexOf('// Round 15: a failed action'));
 // A TX() fallback is allowed to carry the English text; a rendered literal is not.
 for (const english of ["text: 'Today: ", "text: 'Yesterday: ", "text: 'Log holds ",
  "text: 'Recent orders'", "text: 'No orders yet.'", "text: 'Download CSV'",
  "text: 'Clear order log'", "text: 'Print ticket'", "field('Keep at most",
  "window.confirm('Delete the order log?')"]) {
  assert.ok(!body.includes(english), 'no hardcoded ' + english + ' is left');
 }
});

test('round21: numerals are Latin digits in every language, on both sides', () => {
 // One decision, applied once: Arabic text, Latin digits, on the console and
 // on the guest side. Morocco writes prices with Latin digits, and mixing the
 // two systems inside one figure is the defect this guards against.
 const money = require('../js/money.js');
 const arabicIndic = /[\u0660-\u0669\u06F0-\u06F9]/;
 for (const value of [0, 1250, 123450]) {
  const text = money.formatMoney(value, 'MAD', 'ar');
  assert.ok(!arabicIndic.test(text), 'Arabic money keeps Latin digits: ' + text);
 }
 assert.ok(!arabicIndic.test(money.formatMoney(123450, 'EUR', 'ar')), 'and so does another currency');
 assert.match(read('js/money.js'), /opts\.numberingSystem = 'latn'/, 'money formatter');
 assert.match(read('js/bookings.js'), /opts\.numberingSystem = 'latn'/, 'booking formatter');
 const app = read('js/app.js');
 const dateFormatters = app.match(/new Intl\.DateTimeFormat\([^)]*\)/g) || [];
 const withLang = dateFormatters.filter((call) => /\(lang\b/.test(call));
 assert.ok(withLang.length > 0, 'the guest side formats dates with the guest language');
 for (const call of withLang) {
  assert.match(call, /numberingSystem: 'latn'/, 'guest date formatter keeps Latin digits: ' + call);
 }
});

test('round21: the console translates its older inline labels by their own text', () => {
 // Panels older than the key system write their labels inline in English. One
 // source-text table covers them, so a label needs no invented key and a
 // missing entry stays English instead of showing a raw key.
 const table = i18n.SOURCE_TEXT;
 assert.ok(table && table.ar && table.fr && table.es, 'the source-text table exists');
 const sources = Object.keys(table.ar);
 assert.ok(sources.length >= 100, 'the table covers the older panels, found ' + sources.length);
 assert.equal(Object.keys(table.fr).length, sources.length, 'French covers every source');
 assert.equal(Object.keys(table.es).length, sources.length, 'Spanish covers every source');
 const arabic = /[\u0600-\u06FF]/;
 for (const source of sources) {
  assert.ok(table.ar[source] && arabic.test(table.ar[source]), 'Arabic for: ' + source);
  // A single word can be the same word in French or Spanish ("Restaurant",
  // "Total"); a phrase must actually be translated.
  const phrase = /\s/.test(source.trim());
  assert.ok(table.fr[source] && (!phrase || table.fr[source] !== source), 'French for: ' + source);
  assert.ok(table.es[source] && (!phrase || table.es[source] !== source), 'Spanish for: ' + source);
  const vars = (source.match(/\{\w+\}/g) || []).sort().join(',');
  for (const lang of ['ar', 'fr', 'es']) {
   const other = (table[lang][source].match(/\{\w+\}/g) || []).sort().join(',');
   assert.equal(other, vars, lang + ' keeps the placeholders of: ' + source);
  }
 }
 assert.match(admin, /const TT = \(source, vars\) => \{/, 'the console looks a label up by its text');
 assert.ok(admin.includes("TT('Opening hours')"), 'and the older labels go through it');
 assert.ok(admin.includes("TT('Sold out today')"), 'including the inline ones');
});

test('round21: every label the console looks up has a translation', () => {
 // The source-text table only works if it is complete: a missing entry falls
 // back to English, which is exactly the defect this round is fixing. So every
 // string handed to TT() in the console must exist in all three languages.
 const table = i18n.SOURCE_TEXT;
 const used = new Set();
 for (const match of admin.matchAll(/TT\('((?:[^'\\]|\\.)*)'/g)) used.add(match[1]);
 assert.ok(used.size > 200, 'the console looks up its labels, found ' + used.size);
 const missing = [];
 for (const source of used) {
  for (const lang of ['ar', 'fr', 'es']) {
   if (!table[lang] || typeof table[lang][source] !== 'string' || !table[lang][source]) {
    missing.push(lang + ': ' + source);
   }
  }
 }
 assert.deepEqual(missing, [], 'untranslated console labels');
});

test('round21: a list with nothing in it says so in the empty-state shape', () => {
 // The design system has one empty state; the console had 21 bare muted
 // paragraphs standing in for it, which read as blank boxes on a phone.
 const muted = admin.match(/el\('p', \{ class: 'muted', text:/g) || [];
 assert.equal(muted.length, 0, 'no list falls back to a bare muted paragraph');
 const empty = admin.match(/el\('p', \{ class: 'empty', text:/g) || [];
 assert.ok(empty.length >= 20, 'the console uses the empty-state component, found ' + empty.length);
 assert.match(system, /\.empty \{/, 'and it is defined once in the design system');
 assert.match(system, /\.empty strong \{/, 'with a strong line over its hint');
});

test('round21: the Save buttons and the date field follow the console language', () => {
 // common.save was one of four keys the console called that never existed, so
 // three Save buttons read English in every language.
 for (const lang of LANGS) {
  assert.equal(typeof i18n.STRINGS[lang]['common.save'], 'string', lang + ' has common.save');
 }
 assert.match(admin, /publishingAction\(TX\('common\.save', 'Save'\)/, 'the buttons use the key');
 // A native date field formats itself from the browser's locale; declaring a
 // day-first one is a hint (Chrome ignores it on datetime-local), so this only
 // holds the declaration in place.
 assert.match(admin, /const r21DateLang = \(\) => \(consoleLang === 'en' \? 'en-GB' : 'fr-MA'\);/);
 assert.equal((admin.match(/type: 'datetime-local'[^}]*lang: r21DateLang\(\)/g) || []).length, 2,
  'both date fields carry the locale');
});

test('round21: the composed status lines are templates, not English fragments', () => {
 // A sentence built by pasting numbers into English reads as English in the
 // Arabic console however many labels are translated around it.
 const templates = {
  'admin.r21.stripCloses': ['time'],
  'admin.r21.stripClosedFor': ['reason'],
  'admin.r21.stripOpens': ['when'],
  'admin.r21.discoveryAt': ['city', 'lat', 'lng'],
  'admin.r21.serviceCounts': ['waiting', 'acknowledged', 'done'],
 };
 for (const [key, vars] of Object.entries(templates)) {
  for (const lang of LANGS) {
   const text = i18n.STRINGS[lang][key];
   assert.ok(text, lang + ' has ' + key);
   for (const name of vars) {
    assert.ok(text.includes('{' + name + '}'), lang + ' ' + key + ' keeps {' + name + '}');
   }
  }
  assert.ok(admin.includes("'" + key + "'"), 'the console uses ' + key);
 }
 // The landmarks in admin.html are reached by one pass over aria-labels.
 assert.match(admin, /function r21LandmarkLabels\(\)/);
 assert.match(admin, /querySelectorAll\('\[aria-label\]'\)/);
 // It has to run from applyConsoleLang, not from anywhere that merely compiles:
 // the first version sat after a return and never ran, so the landmarks stayed
 // English while the test passed on the source text alone.
 const langBody = admin.slice(admin.indexOf('function applyConsoleLang()'), admin.indexOf('function clone(value)'));
 assert.ok(langBody.includes('r21LandmarkLabels();'), 'the pass runs when the language is applied');
});

test('round21: every landmark in the console shell has a translation', () => {
 // admin.html is written before any language is known, so its aria-labels are
 // English in the source and the console translates them at runtime. A label
 // with no entry is a landmark that stays English for a screen reader.
 const labels = [...read('admin.html').matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
 const labelledBy = [...read('admin.html').matchAll(/aria-labelledby="([^"]+)"/g)].map((m) => m[1]);
 assert.ok(labels.length + labelledBy.length >= 8, 'the shell still declares its landmarks');
 for (const id of labelledBy) assert.ok(read('admin.html').includes('id="' + id + '"'), id + ' exists');
 for (const lang of ['ar', 'fr', 'es']) {
  const missing = labels.filter((label) => !i18n.SOURCE_TEXT[lang][label]);
  assert.deepEqual(missing, [], lang + ' translates every landmark');
 }
});
