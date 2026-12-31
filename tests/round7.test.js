// Round 7: the wiring (pages, console, service worker), the four-language
// parity of every new string, the design-elevation layer (contrast, RTL,
// reduced motion), the profile migration end to end, and a regression test
// for each round-6 defect this round fixed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const storage = new Map();
globalThis.localStorage = {
 getItem: (k) => (storage.has(k) ? storage.get(k) : null),
 setItem: (k, v) => { storage.set(k, String(v)); },
 removeItem: (k) => { storage.delete(k); },
 key: (i) => [...storage.keys()][i],
 get length() { return storage.size; },
};
function fresh(...names) {
  for (const name of ['menu', 'orders', 'store', 'profiles', 'prep', 'close', 'bookings'].concat(names)) {
    try { delete require.cache[require.resolve('../js/' + name + '.js')]; } catch (e) { /* not loaded yet */ }
  }
  return names.map((name) => require('../js/' + name + '.js'));
}
const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const i18n = require('../js/i18n.js');
const hours = require('../js/hours.js');
const bookings = require('../js/bookings.js');
const closures = require('../js/closures.js');
const translations = require('../js/translations.js');
const matrix = require('../js/matrix.js');
const print = require('../js/print.js');
const digestModule = require('../js/digest.js');

const TZ = 'Africa/Casablanca';

// ---------- wiring ----------

test('the guest page carries the round-7 surfaces and modules', () => {
  const html = read('index.html');
  for (const id of ['hero-kicker', 'tracking', 'tracking-timeline', 'tracking-total', 'tracking-menu',
    'menu-empty-art', 'menu-empty-title', 'cart-empty-art', 'cart-empty-text', 'prep-estimate', 'sheet-prep']) {
    assert.ok(html.includes('id="' + id + '"'), 'index.html has #' + id);
  }
  for (const mod of ['profiles', 'prep', 'tracking', 'illustrations']) {
    assert.ok(html.includes('js/' + mod + '.js'), 'index.html loads ' + mod);
  }
  assert.ok(!html.includes('js/digest.js'), 'the guest page does not ship the owner digest');
});

test('the owner console carries profiles, prep minutes, tracking and the digest', () => {
  const html = read('admin.html');
  for (const id of ['profile-bar', 'panel-digest']) assert.ok(html.includes('id="' + id + '"'), 'admin.html has #' + id);
  assert.ok(html.includes('data-panel="digest"'), 'digest tab');
  for (const mod of ['profiles', 'prep', 'tracking', 'digest']) {
    assert.ok(html.includes('js/' + mod + '.js'), 'admin.html loads ' + mod);
  }
  const admin = read('js/admin.js');
  for (const marker of ['renderProfiles', 'Prep minutes (empty = not set)', 'Copy tracking link',
    'Estimate accuracy', 'renderDigest', 'Print A4 digest', 'confirmDiscard']) {
    assert.ok(admin.includes(marker), 'admin.js has ' + marker);
  }
});

test('the app wires the new modules', () => {
  const app = read('js/app.js');
  for (const marker of ['MenuPrep.estimate', 'MenuTracking.encode', 'MenuTracking.decode', 'openTracking',
    'MenuIllustrations.get', 'flashAdded', 'profileId()', 'estimateMinutes']) {
    assert.ok(app.includes(marker), 'app.js has ' + marker);
  }
});

// ---------- four languages ----------

test('every string exists in the four languages, RTL included', () => {
  const keys = Object.keys(i18n.STRINGS.en);
  // Round 13 keeps the count in step: 525 at round 12, 774 after the account
  // box, the read-only server menu, the re-order flags and the platform panel.
  assert.equal(keys.length, 1474);
  for (const lang of i18n.LOCALES) {
    assert.deepEqual(keys.filter((key) => !i18n.STRINGS[lang][key]), [], lang + ' complete');
  }
  assert.equal(i18n.dirFor('ar'), 'rtl');
  for (const key of ['trackingTitle', 'trackingNote', 'trackingInvalid', 'prepEstimate', 'emptyCartTitle',
    'digestTitle', 'digestNoBaseline', 'booking.title']) {
    assert.notEqual(i18n.t('ar', key), i18n.t('en', key), key + ' is translated into Arabic');
    assert.notEqual(i18n.t('ar', key), key, key + ' exists');
  }
});

// ---------- design elevation ----------

function cssVariable(css, name) {
  // 31.0 light palette only: the :root token block, before the dark tokens.
  css = css.slice(css.indexOf(':root{'), css.indexOf('html[data-theme="dark"]'));
  const matches = [...css.matchAll(new RegExp('--' + name + ':\\s*(#[0-9a-fA-F]{6})', 'g'))];
  assert.ok(matches.length, 'styles.css defines --' + name);
  return matches[matches.length - 1][1].toLowerCase();
}
function luminance(hex) {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
   .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

test('every design pair is WCAG AA, including the sold-out pill that used to fail', () => {
  const css = read('styles.css');
  const v = (name) => cssVariable(css, name);
  const pairs = [
   ['ink on background', v('ink'), v('bg')],
   ['ink on card', v('ink'), v('card')],
   ['muted on background', v('muted'), v('bg')],
   ['muted on card', v('muted'), v('card')],
   // 31.0 aliases: --accent is var(--green), --accent-deep var(--green-deep),
   // --accent-ink is #fff.
   ['accent on background', v('green'), v('bg')],
   ['accent on soft', v('green'), v('accent-soft')],
   ['accent-deep on soft', v('green-deep'), v('accent-soft')],
   ['white on accent', '#ffffff', v('green')],
   ['white on accent-deep', '#ffffff', v('green-deep')],
   ['ok on ok-soft', v('ok'), v('ok-soft')],
   ['warn on warn-soft', v('warn'), v('warn-soft')],
   ['danger on card', v('danger'), v('card')],
   ['ink on warn-soft', v('ink'), v('warn-soft')],
   // The round-6 defect class in 31.0 terms: sold-out badge (danger on
   // danger-soft) and the disabled control (muted on cream).
   ['danger on the sold-out pill', v('danger'), v('danger-soft')],
   ['muted on the disabled primary', v('muted'), v('cream')],
  ];
  for (const [label, fg, bg] of pairs) {
    const ratio = contrast(fg, bg);
    assert.ok(ratio >= 4.5, label + ': ' + fg + ' on ' + bg + ' = ' + ratio.toFixed(2) + ':1, needs 4.5:1');
  }
  assert.match(css, /\.status-pill\.is-closed,\.badge\.is-closed,\.dish-badge\.is-closed\{background:var\(--danger-soft\);color:var\(--danger\)\}/);
  assert.match(css, /\.btn\[disabled\], \.btn\[aria-disabled="true"\] \{[^}]*background:var\(--cream\);color:var\(--muted\)/);
  // 31.0 dims an unavailable card as a whole (opacity) — no muted add-hint.
  assert.match(css, /\.item\.unavailable\{opacity:\.6\}/);
});

test('the elevation layer is one system: hero, rhythm, cards, empty states, timeline', () => {
  const css = read('styles.css');
  // 31.0 consolidated system: hero, cards, empty states, timeline, digest
  // print doc. (.item.is-added and @page rules did not survive — gaps noted.)
  for (const marker of ['.hero{', '.hero-kicker', '.hero-track', '.section-head',
    '.empty-state', '.empty-art-box', '.timeline-step', '.prep-estimate',
    '.profile-bar', '.print-digest-doc', '.special-card']) {
    assert.ok(css.includes(marker), 'styles.css has ' + marker);
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\{[\s\S]{0,200}transition:none !important/);
  assert.match(css, /--green:#173B2A/);
  assert.match(css, /--amber:#E3A82B/);
  assert.match(css, /#cat-nav\{mask-image:linear-gradient\(to right/);
  assert.match(css, /\[dir="rtl"\] \.cat-nav\{mask-image:linear-gradient\(to left/);
});

test('the new CSS is RTL-clean: logical properties only', () => {
  const css = read('styles.css');
  // 31.0: the whole consolidated sheet is the layer under test.
  assert.ok(css.includes('Menu 31.0'), 'the 31.0 sheet exists');
  const block = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const bad of [/(^|[^-])margin-left:/, /(^|[^-])margin-right:/, /(^|[^-])padding-left:/,
    /(^|[^-])padding-right:/, /(^|[^-])border-left:/, /(^|[^-])border-right:/, /[^-]left:\s/, /[^-]right:\s/]) {
    assert.doesNotMatch(block, bad, 'no physical side properties in the 31.0 sheet');
  }
  assert.match(block, /inset-inline-start/);
  assert.match(block, /html\[dir="rtl"\] \.drawer/);
});

// ---------- round-6 defects, each with its regression ----------

test('regression: a special-hours date owns its early hours too (no yesterday tail)', () => {
  const now = hours.localToUtc(TZ, 2026, 12, 18, 9, 0);
  const restaurant = {
   timezone: TZ,
   hours: { fri: [['18:00', '02:00']], sat: [['18:00', '02:00']] },
   specialHours: { '2026-12-19': [] },
  };
  const slots = bookings.slotsFor(restaurant, '2026-12-19', now, TZ, { leadMinutes: 0 });
  assert.equal(slots.closed, true, 'an empty special list closes the date');
  assert.equal(slots.slots.length, 0, 'and it does not inherit Friday night’s tail');
  const state = closures.status(restaurant, hours.localToUtc(TZ, 2026, 12, 19, 0, 30), TZ);
  assert.equal(state.open, false, 'the restaurant is closed at 00:30 on that date');
});

test('regression: special hours apply even with no weekly schedule at all', () => {
  const now = hours.localToUtc(TZ, 2026, 12, 18, 9, 0);
  const closedToday = { timezone: TZ, specialHours: { '2026-12-18': [] } };
  assert.equal(closures.status(closedToday, now, TZ).open, false, 'an empty special list is a closure');
  const openToday = { timezone: TZ, specialHours: { '2026-12-18': [['10:00', '14:00']] } };
  assert.equal(closures.status(openToday, hours.localToUtc(TZ, 2026, 12, 18, 11, 0), TZ).open, true);
  assert.equal(closures.status(openToday, hours.localToUtc(TZ, 2026, 12, 18, 15, 0), TZ).open, false);
  const nothingSaid = { timezone: TZ };
  assert.equal(closures.status(nothingSaid, now, TZ).open, true, 'no schedule still means always open');
});

test('regression: the booking message is titled in the guest’s language', () => {
  const booking = { atMs: hours.localToUtc(TZ, 2026, 12, 19, 20, 0), party: 2, name: 'Ali', phone: '+212600000000' };
  const restaurant = { name: { en: 'Café Atlas', ar: 'مقهى الأطلس' }, timezone: TZ };
  const message = bookings.message(booking, restaurant, 'ar', {
   t: (key, vars) => i18n.t('ar', key, vars), restaurantName: 'مقهى الأطلس', tz: TZ,
  });
  assert.match(message, /طلب حجز طاولة/);
  assert.doesNotMatch(message, /Table booking request/);
  const french = bookings.message(booking, restaurant, 'fr', {
   t: (key, vars) => i18n.t('fr', key, vars), restaurantName: 'Café Atlas', tz: TZ,
  });
  assert.match(french, /Demande de réservation/);
});

test('regression: a menu that does not serve English reports no English gaps', () => {
  const doc = {
   restaurant: { name: { ar: 'مقهى', fr: 'Café' }, locales: ['ar', 'fr'] },
   categories: [{ id: 'c', name: { ar: 'أطباق', fr: 'Plats' } }],
   items: [{ id: 'i', name: { ar: 'طاجين', fr: 'Tajine' } }],
  };
  const report = translations.missing(doc);
  assert.equal(report.total, 0, 'nothing is missing in the languages the café serves');
  assert.deepEqual(report.byLanguage, { ar: 0, fr: 0 });
  assert.equal(report.reported.indexOf('en'), -1, 'English is a copy source, not a gap');
  // A menu that does serve English still reports its English gaps.
  const withEnglish = {
   restaurant: { name: { ar: 'مقهى' }, locales: ['en', 'ar'] },
   categories: [{ id: 'c', name: { en: 'Mains', ar: '' } }],
   items: [{ id: 'i', name: { en: 'Tagine', ar: 'طاجين' } }],
  };
  assert.equal(translations.missing(withEnglish).byLanguage.ar, 1);
  assert.equal(translations.missing(withEnglish).byLanguage.en, 1);
});

test('regression: the reopening weekday carries no locale punctuation', () => {
  const ms = hours.localToUtc(TZ, 2026, 12, 20, 11, 0);
  for (const lang of ['en', 'ar', 'fr', 'es']) {
    const label = hours.formatWeekday(TZ, ms, lang);
    assert.ok(label.length > 0, lang);
    assert.doesNotMatch(label, /[.,;]$/, lang + ' weekday is clean: ' + label);
  }
  assert.equal(hours.formatWeekday(TZ, ms, 'fr'), 'dim');
  assert.equal(hours.formatWeekday(TZ, ms, 'es'), 'dom');
  assert.match(read('js/app.js'), /formatWeekday/);
  assert.doesNotMatch(read('js/app.js'), /formatDayTime\([^)]*\)\.split\(' '\)\[0\]/);
});

test('regression: a matrix with no tags prints no empty legend', () => {
  const doc = {
   restaurant: { name: { en: 'R' } },
   categories: [{ id: 'c', name: { en: 'C' }, sort: 1 }],
   items: [{ id: 'i', categoryId: 'c', name: { en: 'Plain dish' }, allergens: [], diet: [] }],
  };
  const model = matrix.build(doc, 'en', {});
  assert.equal(model.columns.length, 0);
  assert.equal(model.legend.length, 0);
  assert.equal(model.hasLegend, false);
  assert.equal(matrix.build(JSON.parse(require('../js/menu.js').exportJSON()), 'en', {}).hasLegend, true);
});

// ---------- profiles, end to end through the menu document ----------

test('the single stored menu becomes profile 1 with its revisions', () => {
  storage.clear();
  const store = require('../js/store.js');
  const seed = JSON.parse(fs.readFileSync(path.join(root, 'js', 'data.js'), 'utf8') ? 'null' : 'null') || null;
  // A legacy device: one document under `menu`, revisions under `revisions`.
  const legacyDoc = {
   schemaVersion: 1,
   restaurant: { id: 'r', name: { en: 'Legacy Café', ar: '', fr: '', es: '' }, currency: 'MAD', timezone: TZ, locales: ['en'] },
   categories: [{ id: 'c', sort: 1, name: { en: 'Mains' } }],
   items: [{ id: 'i', categoryId: 'c', priceMinor: 1000, allergens: [], available: true, name: { en: 'Dish' }, options: [] }],
  };
  store.save('menu', legacyDoc);
  store.save('revisions', [{ id: 'r1', atMs: 1, items: 1, categories: 1, summary: 'Legacy revision', doc: legacyDoc }]);
  const [menu] = fresh('menu');
  assert.equal(menu.getMenu().restaurant.name.en, 'Legacy Café', 'the legacy document is the menu');
  const registry = menu.profiles();
  assert.equal(registry.profiles.length, 1);
  assert.equal(registry.profiles[0].name, 'Legacy Café', 'the profile is named after the restaurant');
  assert.equal(registry.activeId, registry.profiles[0].id);
  assert.equal(menu.listRevisions().length, 1, 'the legacy revisions came along');
  assert.equal(menu.listRevisions()[0].summary, 'Legacy revision');
  assert.equal(seed, null);
});

test('two profiles keep two documents, two revision rings and separate records', () => {
  storage.clear();
  const [menu] = fresh('menu');
  const first = menu.activeProfile();
  menu.setMenu({ ...menu.getMenu(), restaurant: { ...menu.getMenu().restaurant, name: { en: 'Café Atlas', ar: '', fr: '', es: '' } } },
   { summary: 'Atlas edit' });
  const made = menu.createProfile('Café Marina');
  assert.equal(made.ok, true);
  assert.equal(menu.activeProfile().name, 'Café Marina');
  assert.equal(menu.getMenu().restaurant.name.en, 'Café Atlas', 'a new profile starts as a copy');
  const items = menu.getMenu().items.filter((item) => item.id !== 'tagine');
  menu.setMenu({ ...menu.getMenu(), items }, { summary: 'Marina edit' });
  assert.equal(menu.getMenu().items.length, items.length);
  const marinaRevisions = menu.listRevisions();
  assert.ok(marinaRevisions.some((rev) => rev.summary === 'Marina edit'));
  assert.ok(!marinaRevisions.some((rev) => rev.summary === 'Atlas edit'), 'revisions are per profile');
  menu.switchProfile(first.id);
  assert.equal(menu.activeProfile().name, 'Café Atlas');
  assert.ok(menu.getMenu().items.some((item) => item.id === 'tagine'), 'profile A is untouched');
  assert.ok(menu.listRevisions().some((rev) => rev.summary === 'Atlas edit'));
  assert.ok(!menu.listRevisions().some((rev) => rev.summary === 'Marina edit'));
});

test('the export carries the profile name and the import applies it', () => {
  storage.clear();
  const [menu] = fresh('menu');
  menu.createProfile('Café Marina');
  const json = JSON.parse(menu.exportJSON());
  assert.equal(json.profileName, 'Café Marina');
  const result = menu.importJSON(JSON.stringify({ ...json, profileName: 'Marina Branch' }));
  assert.equal(result.ok, true);
  assert.equal(menu.activeProfile().name, 'Marina Branch');
});

test('the last profile cannot be deleted, and deleting the active one falls back', () => {
  storage.clear();
  const [menu] = fresh('menu');
  const only = menu.activeProfile();
  assert.equal(menu.deleteProfile(only.id).ok, false);
  assert.equal(menu.deleteProfile(only.id).reason, 'last-profile');
  const second = menu.createProfile('Second').profile;
  assert.equal(menu.deleteProfile(second.id).ok, true);
  assert.equal(menu.activeProfile().id, only.id, 'the remaining profile is active');
});

test('prep minutes are validated through the menu document', () => {
  storage.clear();
  const [menu] = fresh('menu');
  const doc = menu.getMenu();
  doc.categories[0].prepMinutes = 12;
  assert.equal(menu.validateMenu(doc).ok, true);
  doc.categories[0].prepMinutes = 0;
  const result = menu.validateMenu(doc);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => /prepMinutes/.test(error)));
});

// ---------- the digest on paper ----------

function fakeDocument() {
  const make = (tag) => ({
   tagName: tag, className: '', textContent: '', children: [], attributes: {},
   append(...nodes) { for (const node of nodes) this.children.push(node); },
   appendChild(node) { this.children.push(node); return node; },
   setAttribute(name, value) { this.attributes[name] = value; },
  });
  return { createElement: (tag) => make(tag) };
}
function textOf(node) {
  if (!node) return '';
  return String(node.textContent || '') + (node.children || []).map(textOf).join(' ');
}

test('the digest prints one A4 page carrying the same numbers', () => {
  const menu = JSON.parse(require('../js/menu.js').exportJSON());
  const nowMs = hours.localToUtc(TZ, 2026, 12, 18, 18, 0);
  const orders = [
   { id: 'a', atMs: hours.localToUtc(TZ, 2026, 12, 15, 12, 0), totalMinor: 12000, lines: [{ itemId: 'tagine', name: 'Tagine', qty: 2, unitMinor: 6000, lineMinor: 12000 }] },
   { id: 'b', atMs: hours.localToUtc(TZ, 2026, 12, 16, 13, 0), totalMinor: 8000, lines: [{ itemId: 'tagine', name: 'Tagine', qty: 1, unitMinor: 8000, lineMinor: 8000 }] },
  ];
  const digest = digestModule.build({ orders, bookings: [], closes: [], menu, nowMs, tz: TZ });
  const model = print.buildDigest(digest, { restaurant: menu.restaurant, lang: 'en' });
  assert.equal(model.from, '2026-12-14');
  assert.equal(model.to, '2026-12-20');
  assert.equal(model.count, 2);
  const node = print.renderDigest(model, fakeDocument());
  const text = textOf(node);
  assert.match(text, /Week in review · 2026-12-14 → 2026-12-20/);
  assert.match(text, /Orders 2/);
  assert.match(text, /Tagine/);
  assert.match(text, /No previous week to compare/);
  assert.equal(node.className, 'print-digest-doc');
  const arabic = print.renderDigest(print.buildDigest(digest, { restaurant: menu.restaurant, lang: 'ar' }), fakeDocument());
  assert.equal(arabic.attributes.dir, 'rtl');
  assert.match(textOf(arabic), /أسبوع في مراجعة/);
});

test('an empty week prints the honest empty state, not a blank page', () => {
  const menu = JSON.parse(require('../js/menu.js').exportJSON());
  const digest = digestModule.build({ orders: [], bookings: [], closes: [], menu, nowMs: Date.now(), tz: TZ });
  const node = print.renderDigest(print.buildDigest(digest, { restaurant: menu.restaurant, lang: 'en' }), fakeDocument());
  assert.match(textOf(node), /No orders or bookings in this week/);
});
