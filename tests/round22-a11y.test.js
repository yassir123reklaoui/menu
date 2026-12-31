// Round 22 task 3: accessibility, console and guest. The sweep that started
// this walked all 23 console panels and every guest surface at 390 in Arabic:
// one contrast failure (muted grey on the plum photo tile, 2.2:1) and a run of
// controls with no accessible name (the share link box, the range and daypart
// time fields, the photo and JSON file pickers). Keyboard navigation and the
// focus ring already existed from rounds 18 and 21; this holds them in place.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const i18n = require('../js/i18n.js');
const css = read('styles.css');
const admin = read('js/admin.js');

test('round22: muted text on the plum photo tile is legible', () => {
 // 31.0: the plum tile is gone. The focal preview sits on cream now, and the
 // dark photo tiles (discovery/hero) carry near-ivory muted text instead of
 // the 2.2:1 grey-on-plum this test was written for.
 assert.match(css, /\.r17-cat-preview,\.focal-preview\{[^}]*background:var\(--cream\)/,
  'the focal preview ground is cream');
 assert.match(css, /\.discovery-head \.muted\{color:rgba\(247,243,234,\.88\)/,
  'muted text on the dark discovery tile is near-ivory');
 assert.match(css, /\.hero-sub\{color:rgba\(247,243,234,\.88\)/,
  'and so is the hero sub-line');
 const token = (name) => css.match(new RegExp(name + ':(#[0-9a-f]{6})', 'i'))[1];
 const lum = (hex) => {
  const ch = [1, 3, 5].map((i) => {
   const v = parseInt(hex.slice(i, i + 2), 16) / 255;
   return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
 };
 const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
 };
 assert.ok(ratio(token('--muted'), token('--cream')) >= 4.5,
  'muted on the cream focal tile is ' + ratio(token('--muted'), token('--cream')).toFixed(2));
 assert.ok(ratio(token('--muted'), token('--bg')) >= 4.5,
  'muted on the ivory ground is ' + ratio(token('--muted'), token('--bg')).toFixed(2));
 assert.ok(ratio('#F7F3EA', token('--green-deep')) >= 4.5,
  'ivory on the deep-green tile is ' + ratio('#F7F3EA', token('--green-deep')).toFixed(2));
});

test('round22: no console control is left without a name', () => {
 // Every one of these was found by the sweep with no label, no aria-label and
 // no placeholder; a wrapping <label> is not a name for an input that has none.
 const named = [
  ["'aria-label': TT('Share link')", 'the share link box'],
  ["'aria-label': TT('Opening time')", 'the range start'],
  ["'aria-label': TT('Closing time')", 'the range end'],
  ["'aria-label': TT('Available from')", 'the dish window start'],
  ["'aria-label': TT('Available until')", 'the dish window end'],
  ["'aria-label': TT('Choose a photo')", 'the photo picker'],
  ["'aria-label': TT('Choose a JSON file')", 'the JSON picker'],
 ];
 for (const [needle, what] of named) {
  assert.ok(admin.includes(needle), what + ' is named');
 }
 // The time fields come in two shapes; both carry the labels.
 const timeInputs = admin.match(/el\('input', \{ type: 'time'[^}]*\}/g) || [];
 const bare = timeInputs.filter((call) => !call.includes('aria-label'));
 assert.deepEqual(bare, [], 'every time field is named');
 const fileInputs = admin.match(/el\('input', \{ type: 'file'[^}]*\}/g) || [];
 const bareFiles = fileInputs.filter((call) => !call.includes('aria-label'));
 assert.deepEqual(bareFiles, [], 'every file picker is named');
});

test('round22: the new names are translated, not English in the Arabic console', () => {
 const sources = ['Share link', 'Opening time', 'Closing time', 'Available from', 'Available until',
  'Choose a photo', 'Choose a JSON file'];
 for (const source of sources) {
  for (const lang of ['ar', 'fr', 'es']) {
   const text = i18n.SOURCE_TEXT[lang][source];
   assert.equal(typeof text, 'string', lang + ' translates ' + source);
   assert.ok(text.length > 0, lang + ' ' + source + ' is not empty');
  }
  assert.match(i18n.SOURCE_TEXT.ar[source], /[\u0600-\u06FF]/, 'Arabic for ' + source);
 }
});

test('round22: the focus ring and the keyboard path are still in place', () => {
 // Round 18 and 21 built these; the round-22 audit confirmed them rather than
 // rebuilding them, so the tests below are the guard that they survive.
 // 31.0 recolours the ring amber; it stays 3px with a 2px offset everywhere.
 assert.match(css, /:focus-visible\{outline:3px solid var\(--green\);outline-offset:2px/);
 assert.match(admin, /\$\('tabs'\)\.addEventListener\('keydown'/);
 assert.match(admin, /MenuFocusTrap\.nextIndex\(tabs\.length, current, event\.key/);
 // The guest side: every icon-only control is named at runtime (round 22 task 2)
 // and the sheets trap focus (round 2).
 const app = read('js/app.js');
 assert.match(app, /const named = \{/);
 assert.match(app, /MenuFocusTrap/);
});
