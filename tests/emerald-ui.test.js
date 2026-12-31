// 31.0 consolidated redesign: light ivory/deep-green/amber, dark deep
// green-black. Palette tokens, no royal-blue/plum leftovers, full-width
// bottom nav with raised centre, loader thread, auth morph preserved.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const css = read('styles.css');

test('31.0: light tokens are ivory/deep-green/amber', () => {
  assert.match(css, /--bg:#F7F3EA/);
  assert.match(css, /--card:#FFFFFF/);
  assert.match(css, /--green:#173B2A/);
  assert.match(css, /--green-deep:#0F2B1E/);
  assert.match(css, /--amber:#E3A82B/);
  assert.match(css, /--ink:#14231B/);
});

test('31.0: dark tokens are deep green-black with amber ink', () => {
  const dark = css.slice(css.indexOf('html[data-theme="dark"]{'),
    css.indexOf('@media (prefers-color-scheme: dark)'));
  assert.match(dark, /--bg:#0D1712/);
  assert.match(dark, /--card:#16241C/);
  assert.match(dark, /--green:#2F6B4C/);
  assert.match(dark, /--amber-ink:#F0C46A/);
  assert.match(dark, /--ink:#F3EFE3/);
});

test('31.0: no blue/purple/pink palette leftovers ship', () => {
  for (const hex of ['#5046e5', '#6d5df0', '#4338ca', '#2743c7', '#3d8fe0',
    '#7fd4f7', '#b7a6f2', '#f2a7d8', '#5b5bd6', '#141c7d', '#0a1160',
    '#3d1745', '#71204f', '#2a0f33', '#17101f', '#ff8fa3']) {
    assert.ok(!css.toLowerCase().includes(hex), hex + ' gone from styles.css');
    assert.ok(!read('js/admin.js').toLowerCase().includes(hex), hex + ' gone from admin.js');
    assert.ok(!read('index.html').toLowerCase().includes(hex), hex + ' gone from index.html');
  }
});

test('31.0: loader thread, sans stack, bottom nav, spring sheets, reduced motion', () => {
  assert.match(css, /@keyframes load-thread/);
  assert.match(css, /--font:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter/);
  assert.match(css, /\.tabbar\{[^}]*background:var\(--bg\)/);
  assert.match(css, /\.tabbar-item\.is-active::after,[^}]*background:var\(--amber\)/);
  assert.match(css, /\.tabbar-center-btn\{[^}]*border-radius:50%;background:var\(--green-deep\)/);
  assert.match(css, /\.sheet\{[^}]*transition:transform \.38s var\(--ease-spring\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\{\s*html\{scroll-behavior:auto\}/);
});

test('31.0: version pins move together', () => {
  assert.equal(require('../version.json').version, '31.0.0');
  assert.equal(require('../package.json').version, '31.0.0');
  assert.match(read('sw.js'), /const VERSION = '31\.0\.0'/);
  assert.match(read('js/app.js'), /const VERSION = '31\.0\.0'/);
  assert.match(read('platform/api.js'), /const VERSION = '31\.0\.0'/);
});

const NO_CHROME = !chromeBinary();

test('31.0: home and login wear the new system in a browser at 390', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await page.goto(server.origin + '/?lang=en', 600);
    await page.evaluate(`localStorage.setItem('menu.v1.theme', JSON.stringify({schemaVersion:1,value:'light'}))`);
    await page.goto(server.origin + '/?lang=en', 900);
    const home = await page.waitFor(`(() => {
      const title = document.getElementById('discovery-title');
      const near = document.getElementById('near-me-btn');
      const bar = document.getElementById('tabbar');
      if (!title || !near || !bar) return null;
      return {
        titleColor: getComputedStyle(title).color,
        nearBg: getComputedStyle(near).backgroundImage,
        barRadius: getComputedStyle(bar).borderRadius,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    })()`, 6000);
    assert.ok(home, 'home rendered');
    assert.equal(home.titleColor, 'rgb(255, 255, 255)', 'headline is white on the photo scrim');
    assert.match(home.nearBg, /none|rgb\(255, 255, 255\)/, 'near-me is a quiet surface');
    assert.equal(home.barRadius, '0px', 'the tab bar is a full-width delivery bar');
    assert.ok(home.overflow <= 0, 'no horizontal overflow, got ' + home.overflow);

    await page.goto(server.origin + '/admin.html?lang=en#platform', 700);
    const login = await page.waitFor(`(() => {
      const card = document.querySelector('.auth-card');
      if (!card) return null;
      const hero = card.querySelector('.auth-hero');
      return {
        visible: !!(card.offsetWidth && card.offsetHeight),
        panelActive: document.querySelector('#panel-platform').classList.contains('is-active'),
        heroBg: getComputedStyle(hero).backgroundImage,
        mode: card.dataset.authMode,
        waves: card.querySelectorAll('.auth-wave').length,
        wavesDisplay: getComputedStyle(card.querySelector('.auth-waves')).display,
      };
    })()`, 6000);
    assert.ok(login, 'auth card rendered');
    assert.ok(login.visible && login.panelActive, 'auth card is visible, not computed while hidden');
    assert.equal(login.heroBg, 'none', 'auth header is a quiet card surface in 31.0');
    assert.equal(login.waves, 5, 'wave markup still ships for the morph');
    assert.equal(login.wavesDisplay, 'none', 'but the waves are not painted in 31.0');

    // dark: deep green-black
    await page.evaluate(`localStorage.setItem('menu.v1.theme', JSON.stringify({schemaVersion:1,value:'dark'}))`);
    await page.goto(server.origin + '/?lang=en', 900);
    const dark = await page.waitFor(`(() => {
      const near = document.getElementById('near-me-btn');
      if (!near) return null;
      return { nearBg: getComputedStyle(near).backgroundImage,
        bodyBg: getComputedStyle(document.body).backgroundColor };
    })()`, 6000);
    assert.ok(dark, 'dark home rendered');
    assert.ok(!/rgb\(10, 77, 54\)/.test(dark.nearBg), 'dark primary is not emerald: ' + dark.nearBg);
    assert.match(dark.nearBg, /none|rgb\(22, 36, 28\)/, 'dark secondary is a quiet surface: ' + dark.nearBg);
    assert.equal(dark.bodyBg, 'rgb(13, 23, 18)', 'dark ground is #0D1712');
  } finally {
    await page.close();
    await server.close();
  }
});
