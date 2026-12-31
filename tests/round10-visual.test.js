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
  // 31.0: the bottom bar is opaque ivory with muted text and a green active
  // state; both pairs are already listed above.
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
  for (const cls of ['dish-badges', 'is-chef', 'is-popular']) {
    assert.ok(css.includes('.' + cls), 'styles.css has .' + cls);
  }
  // 31.0 has no .is-discount rule: the discount badge falls back to the
  // default warn-soft dish-badge pill (noted as a gap).
  assert.match(app, /cls: 'is-discount'/);
  assert.match(css, /\.dish-badge,\.allergen-tag[\s\S]{0,300}background:var\(--warn-soft\);color:var\(--warn\)/);
});

test('seed: special flags set, photos map to their own dish, files exist', () => {
  const byId = Object.fromEntries(data.ITEMS.map((item) => [item.id, item]));
  assert.equal(byId.tagine.special, true);
  assert.ok(data.ITEMS.filter((item) => item.special === true).length >= 3);
  assert.equal(byId.chebakia.photoUrl, 'photos/dish-chebakia.webp');
  assert.equal(byId.beghrir.photoUrl, 'photos/categories/pastries.webp');
  for (const item of data.ITEMS) {
    if (!item.photoUrl) continue;
    assert.ok(fs.existsSync(path.join(root, item.photoUrl)), item.photoUrl + ' exists');
  }
});

test('31.0 ivory/deep-green/amber light palette pairs are WCAG AA', () => {
  // 31.0: one consolidated sheet; the light tokens are the :root block.
  const lightBlock = css.slice(css.indexOf(':root{'), css.indexOf('html[data-theme="dark"]'));
  const light = varsIn(lightBlock);
  // Aliases declared as var() in 31.0 resolve to these tokens.
  Object.assign(light, { accent: light.green, 'accent-deep': light['green-deep'],
    'accent-ink': '#ffffff', 'gold-ink': light['amber-ink'] });
  assert.equal(light.accent, '#173b2a', 'deep green primary');
  assert.equal(light.amber, '#e3a82b');
  assert.equal(light.bg, '#f7f3ea');
  for (const [fg, bg] of PAIRS) {
    assert.ok(light[fg] && light[bg], fg + '/' + bg + ' defined');
    const ratio = contrast(light[fg], light[bg]);
    assert.ok(ratio >= 4.5, 'light ' + fg + ' on ' + bg + ' = ' + ratio.toFixed(2));
  }
});

test('31.0 dark green-black palette pairs are WCAG AA', () => {
  const darkStart = css.indexOf('html[data-theme="dark"]{');
  const darkBlock = css.slice(darkStart, css.indexOf('@media (prefers-color-scheme: dark)', darkStart));
  const dark = varsIn(darkBlock);
  assert.equal(dark.bg, '#0d1712', 'green-black ground');
  assert.equal(dark.green, '#2f6b4c', 'dark primary fill');
  assert.equal(dark.ink, '#f3efe3', 'ivory text');
  for (const [fg, bg] of PAIRS) {
    assert.ok(dark[fg] && dark[bg], 'dark ' + fg + '/' + bg + ' defined');
    const ratio = contrast(dark[fg], dark[bg]);
    assert.ok(ratio >= 4.5, 'dark ' + fg + ' on ' + bg + ' = ' + ratio.toFixed(2));
  }
});

test('31.0 opaque bottom nav with raised centre cart count', () => {
  // Round 17 replaced the bar with the owner's reference: five slots, the
  // centre one a raised cream circle with a gold ring and the order count.
  const order = ['data-tab="home"', 'data-tab="menu"', 'id="tab-order"',
    'id="tab-order-count"', 'data-tab="orders"', 'data-tab="profile"'];
  let at = -1;
  for (const marker of order) {
    const next = html.indexOf(marker);
    assert.ok(next > at, marker + ' in nav order');
    at = next;
  }
  // 31.0: full-width opaque ivory bar (not a floating pill), raised centre.
  assert.match(css, /\.tabbar\{position:fixed;z-index:75;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:transparent;inset-block-end:14px;inset-inline:0/);
  assert.match(css, /\.tabbar\{[\s\S]{0,500}background:var\(--bg\)/);
  assert.match(css, /\.tabbar\{[\s\S]{0,300}env\(safe-area-inset-bottom\)/);
  assert.match(css, /\.tabbar-center-btn\{[^}]*margin-block-start:-26px/);
  assert.match(css, /\.tabbar-item\.is-active,\.tabbar-item\[aria-current="page"\]\{color:var\(--green\)\}/);
  assert.match(app, /centre\.setAttribute\('aria-label', t\('tabOrder'\)/);
});

test('photo-first cards, glowing category tiles, print and motion guards', () => {
  // 31.0 photo-first cards (16/10 media), green active category pill.
  assert.match(css, /\.menu-grid,\.items-grid\{[\s\S]{0,120}grid-template-columns:repeat\(auto-fit,minmax\(min\(300px,100%\),1fr\)\)/);
  assert.match(css, /\.item-media\{position:relative;display:block;overflow:hidden;aspect-ratio:16\/10;max-height:240px/);
  assert.match(css, /\.chip\[aria-pressed="true"\],\.chip\.is-active,\.rail-tile\[aria-pressed="true"\],[\s\S]{0,80}background:var\(--green\)/);
  assert.match(app, /rail-photo/, 'category tiles use a real dish photo');
  assert.match(css, /@media print\{[\s\S]{0,300}\.tabbar/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\{[\s\S]{0,200}animation:none !important/);
  // RTL: no physical side properties anywhere in the consolidated sheet.
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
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
  // 31.0: dark tokens key off data-theme; the system-dark block excludes an
  // explicit light choice, so the toggle overrides the OS either way.
  assert.match(read('styles.css'), /html\[data-theme="dark"\]\{/);
  assert.match(read('styles.css'), /@media \(prefers-color-scheme: dark\)\{\s*html:not\(\[data-theme="light"\]\)\{/);
});

test('update reload activates waiting worker, clears old caches, banner does not loop', () => {
  const app = read('js/app.js');
  assert.match(app, /caches\.delete\(k\)/);
  assert.match(app, /postMessage\('skip-waiting'\)/);
  assert.doesNotMatch(app, /unregister\(\)/);
  assert.match(app, /menu\.updateDismissed/);
});
