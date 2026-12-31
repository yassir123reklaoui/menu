// Round 10 visual guest slice: DOM-free assertions over the markup,
// the render paths, the palette (light + Lumina dark) and the seed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const html = read('index.html');
const app = read('js/app.js');
const css = read('styles.css');
const i18n = require('../js/i18n.js');
const data = require('../js/data.js');

function luminance(hex) {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function varsIn(block) {
  const vars = {};
  for (const m of block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)) vars[m[1]] = m[2].toLowerCase();
  return vars;
}
const PAIRS = [
  ['ink', 'bg'], ['ink', 'card'], ['muted', 'bg'], ['muted', 'card'],
  ['accent', 'bg'], ['accent', 'card'], ['accent', 'accent-soft'],
  ['accent-ink', 'accent'], ['accent-ink', 'accent-deep'],
  ['ok', 'ok-soft'], ['warn', 'warn-soft'], ['danger', 'card'],
  ['gold-ink', 'bg'], ['gold-ink', 'card'],
  // 30.0: the cream-on-plum bar is retired. The bottom bar is card with ink
  // text and an accent active state, and both pairs are already listed above.
];

test('hero is Todays Special: dish name, price, rating pill and Try Now hooks', () => {
  for (const id of ['hero-special-photo', 'hero-special', 'hero-special-name',
    'hero-special-price', 'hero-rating', 'hero-cta']) {
    assert.ok(html.includes('id="' + id + '"'), 'index.html has #' + id);
  }
  assert.match(app, /function renderHeroSpecial\(\)/);
  assert.match(app, /setText\('hero-kicker', 'todaySpecial'\)/);
  assert.match(app, /setText\('hero-cta', 'tryNow'\)/);
  assert.match(app, /heroSpecialItem\(\)[\s\S]{0,200}openSheet\(item\)/);
  // Rating only from real saved feedback, never a typed-in dish rating.
  assert.match(app, /MenuFeedback\.aggregate\(loadFeedback\(\)/);
  assert.doesNotMatch(app, /item\.rating/);
});

test('new strings have EN/AR/FR/ES parity, search placeholder included', () => {
  const keys = ['tryNow', 'todaySpecial', 'popularBadge', 'chefSpecialBadge',
    'discountBadge', 'searchPlaceholder'];
  for (const key of keys) {
    for (const lang of i18n.LOCALES) {
      assert.ok(i18n.STRINGS[lang][key], lang + ' has ' + key);
      assert.notEqual(i18n.t(lang, key), key, lang + ' ' + key + ' resolves');
    }
    assert.notEqual(i18n.t('ar', key), i18n.t('en', key), key + ' translated to Arabic');
  }
  assert.match(i18n.t('en', 'discountBadge', { n: 20 }), /20/);
  // The placeholder is actually wired, not just labelled.
  assert.match(app, /input\.placeholder = t\('searchPlaceholder'\)/);
  assert.match(html, /id="search-input"[^>]*placeholder=""/);
});

test('unavailable reason renders once per card (the pill), not twice', () => {
  // Round 19 pulled the card out of the render loop; the invariant is about
  // the card, so the slice starts there.
  const start = app.indexOf('function itemCard(item)');
  const end = app.indexOf('function renderSheetFav()');
  const block = app.slice(start, end);
  assert.equal((block.match(/reasonText\(state\)/g) || []).length, 1,
    'exactly one reasonText render path in the card');
  assert.doesNotMatch(block, /item-reason/);
});

test('badges come from special flag, favourites and a live no-code offer', () => {
  assert.match(app, /function dishBadges\(item\)/);
  assert.match(app, /item\.special === true[\s\S]{0,120}chefSpecialBadge/);
  assert.match(app, /MenuFavourites\.has\(favourites, item\.id\)[\s\S]{0,120}popularBadge/);
  assert.match(app, /function autoDiscountPercent\(\)/);
  assert.match(app, /offer\.code/);
  assert.match(app, /discountBadge/);
  for (const cls of ['dish-badges', 'is-chef', 'is-popular', 'is-discount']) {
    assert.ok(css.includes('.' + cls), 'styles.css has .' + cls);
  }
});

test('seed: special flags set, photos map to their own dish, files exist', () => {
  const byId = Object.fromEntries(data.ITEMS.map((item) => [item.id, item]));
  assert.equal(byId.tagine.special, true);
  assert.ok(data.ITEMS.filter((item) => item.special === true).length >= 3);
  assert.equal(byId.chebakia.photoUrl, 'photos/dish-chebakia.webp');
  assert.equal(byId.beghrir.photoUrl, undefined, 'beghrir keeps the illustrated fallback');
  for (const item of data.ITEMS) {
    if (!item.photoUrl) continue;
    assert.ok(fs.existsSync(path.join(root, item.photoUrl)), item.photoUrl + ' exists');
  }
});

test('emerald/ivory/gold light palette pairs are WCAG AA (26.0)', () => {
  const layer = css.slice(css.indexOf('30.4 \u2014 Aviro-style'));
  // 30.0 ships two token blocks per theme (a base set and the winning set at
  // html[data-theme] body:not(.admin)); the palette that ships is the last one.
  const lightBlock = layer.slice(0, layer.indexOf('html[data-theme="dark"]'));
  const light = varsIn(lightBlock);
  Object.assign(light, { ink: light['av-ink'], bg: light['av-bg'], card: light['av-card'],
    muted: light['av-muted'], accent: light['av-green'], 'accent-ink': '#ffffff',
    'gold-ink': light['av-amber-ink'] });
  assert.equal(light.accent, '#173b2a', 'deep green primary');
  assert.equal(light['av-amber'], '#e3a82b');
  assert.equal(light.bg, '#f7f3ea');
  for (const [fg, bg] of PAIRS) {
    assert.ok(light[fg] && light[bg], fg + '/' + bg + ' defined');
    const ratio = contrast(light[fg], light[bg]);
    assert.ok(ratio >= 4.5, 'light ' + fg + ' on ' + bg + ' = ' + ratio.toFixed(2));
  }
});

test('dark black & gold palette pairs are WCAG AA (26.0)', () => {
  const layer = css.slice(css.indexOf('30.4 \u2014 Aviro-style'));
  const darkStart = layer.indexOf('html[data-theme="dark"]');
  const darkBlock = layer.slice(darkStart, layer.indexOf('@media (prefers-color-scheme: dark)', darkStart));
  const dark = varsIn(darkBlock);
  Object.assign(dark, { ink: dark['av-ink'], bg: dark['av-bg'], card: dark['av-card'],
    muted: dark['av-muted'], 'accent-ink': '#0d1712',
    'gold-ink': dark['av-amber-ink'] });
  assert.equal(dark.bg, '#0d1712', 'green-black ground');
  assert.equal(dark['av-green'], '#2f6b4c', 'dark primary fill');
  assert.equal(dark.ink, '#f3efe3', 'ivory text');
  for (const [fg, bg] of PAIRS) {
    assert.ok(dark[fg] && dark[bg], 'dark ' + fg + '/' + bg + ' defined');
    const ratio = contrast(dark[fg], dark[bg]);
    assert.ok(ratio >= 4.5, 'dark ' + fg + ' on ' + bg + ' = ' + ratio.toFixed(2));
  }
});

test('floating pill bottom nav with raised centre cart count', () => {
  // Round 17 replaced the bar with the owner's reference: five slots, the
  // centre one a raised cream circle with a gold ring and the order count.
  const order = ['data-tab="home"', 'data-tab="menu"', 'id="tab-order"',
    'id="tab-order-count"', 'data-tab="orders"', 'data-tab="info"'];
  let at = -1;
  for (const marker of order) {
    const next = html.indexOf(marker);
    assert.ok(next > at, marker + ' in nav order');
    at = next;
  }
  const layer = css.slice(css.indexOf('round 17 nav'));
  assert.match(layer, /\.tabbar \{[^}]*inset-inline: 12px/);
  assert.match(layer, /\.tabbar \{[^}]*border-radius: 999px/);
  assert.match(layer, /\.tabbar \{[^}]*env\(safe-area-inset-bottom\)/);
  assert.match(layer, /\.tabbar-center-btn \{[^}]*margin-top: -34px/);
  assert.match(layer, /\.tabbar-item svg \{[^}]*fill: currentColor/);
  assert.match(app, /centre\.setAttribute\('aria-label', t\('tabOrder'\)/);
});

test('photo-first cards, glowing category tiles, print and motion guards', () => {
  const layer = css.slice(css.indexOf('round 10'));
  assert.match(layer, /\.menu section \{[^}]*grid-template-columns: repeat\(2,/);
  assert.match(layer, /\.item-media \{[^}]*aspect-ratio: 4 \/ 3/);
  assert.match(layer, /\.rail-tile\[aria-pressed="true"\] \.rail-icon \{[^}]*var\(--gold\)/);
  assert.match(layer, /\.rail-glow \{[^}]*box-shadow:[^}]*var\(--gold\)/);
  assert.match(app, /rail-photo/, 'category tiles use a real dish photo');
  assert.match(layer, /@media print \{[^}]*\.tabbar/);
  assert.match(layer, /@media print \{[\s\S]{0,220}\.hero,/);
  assert.match(layer, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,300}animation: none/);
  // RTL: no physical side properties in the round-10 layer.
  const clean = layer.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const bad of [/margin-left:/, /margin-right:/, /padding-left:/, /padding-right:/,
    /border-left:/, /border-right:/, /[^-]left:\s/, /[^-]right:\s/]) {
    assert.doesNotMatch(clean, bad, 'no physical properties: ' + bad);
  }
});

test('hotfix 10.1.1: guest renders before async start view, SW precache is resilient', () => {
  const app = read('js/app.js'); const sw = read('sw.js');
  assert.match(app, /renderAll\(\); \$\('offline-banner'\)/);
  assert.match(app, /\.catch\(\(\) => \{ renderAll\(\); \}\)/);
  assert.match(sw, /Promise\.allSettled\(SHELL\.map/);
});

test('light/dark theme toggle overrides system and persists', () => {
  assert.match(read('index.html'), /id="theme-btn"/);
  assert.match(read('js/app.js'), /MenuStore\.save\('theme', next\)/);
  assert.match(read('styles.css'), /html\[data-theme="light"\] body/);
  assert.match(read('styles.css'), /html\[data-theme="dark"\] body/);
});

test('update reload clears caches and unregisters, banner does not loop', () => {
  const app = read('js/app.js');
  assert.match(app, /caches\.delete\(k\)/);
  assert.match(app, /swReg\.unregister\(\)/);
  assert.match(app, /menu\.updateDismissed/);
});
