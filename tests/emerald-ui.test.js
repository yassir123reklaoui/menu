// 26.0 owner-approved whole-UI regeneration: light emerald/ivory/gold,
// dark black & gold. Palette tokens, no royal-blue/plum leftovers, pill
// tab bar with gold centre, silk-wave motif, auth morph preserved.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const css = read('styles.css');

test('emerald 26.0: light tokens are emerald/ivory/gold', () => {
  assert.match(css, /--av-bg:#F7F3EA/);
  assert.match(css, /--av-green:#173B2A/);
  assert.match(css, /--emerald-deep: #063626/);
  assert.match(css, /--av-amber:#E3A82B/);
  assert.match(css, /--sage: #9dbeac/);
});

test('emerald 26.0: dark tokens are black & gold, not emerald', () => {
  const dark = css.slice(css.indexOf('html[data-theme="dark"] body {'));
  assert.match(dark, /--av-bg:#0D1712/);
  assert.match(dark, /--av-card:#16241C/);
  assert.match(dark, /--av-amber:#E3A82B/);
  assert.match(dark, /--av-ink:#F3EFE3/);
});

test('emerald 26.0: no blue/purple/pink palette leftovers ship', () => {
  for (const hex of ['#5046e5', '#6d5df0', '#4338ca', '#2743c7', '#3d8fe0',
    '#7fd4f7', '#b7a6f2', '#f2a7d8', '#5b5bd6', '#141c7d', '#0a1160',
    '#3d1745', '#71204f', '#2a0f33', '#17101f', '#ff8fa3']) {
    assert.ok(!css.toLowerCase().includes(hex), hex + ' gone from styles.css');
    assert.ok(!read('js/admin.js').toLowerCase().includes(hex), hex + ' gone from admin.js');
    assert.ok(!read('index.html').toLowerCase().includes(hex), hex + ' gone from index.html');
  }
});

test('emerald 26.0: silk waves, serif display, pill tab bar, reduced motion', () => {
  assert.match(css, /@keyframes silk-drift/);
  assert.match(css, /--display: "Iowan Old Style"/);
  assert.match(css, /\.tabbar \{[^}]*border-radius: 999px/);
  assert.match(css, /\.tabbar-center-btn \{[^}]*border-radius: 50%/);
  assert.match(css, /@keyframes sheet-rise/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*html body \*/);
});

test('emerald 26.0: version pins move together', () => {
  assert.equal(require('../version.json').version, '30.4.0');
  assert.equal(require('../package.json').version, '30.4.0');
  assert.match(read('sw.js'), /const VERSION = '30\.4\.0'/);
  assert.match(read('js/app.js'), /const VERSION = '30\.4\.0'/);
  assert.match(read('platform/api.js'), /const VERSION = '30\.4\.0'/);
});

const NO_CHROME = !chromeBinary();

test('emerald 26.0: home and login wear the new system in a browser at 390', async (t) => {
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
      };
    })()`, 6000);
    assert.ok(login, 'auth card rendered');
    assert.ok(login.visible && login.panelActive, 'auth card is visible, not computed while hidden');
    assert.match(login.heroBg, /rgb\(13, 110, 76\)|rgb\(6, 54, 38\)/, 'auth header is emerald, not royal blue');
    assert.equal(login.waves, 5, 'silk waves present');

    // dark: black & gold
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
    assert.match(dark.nearBg, /none|rgb\(21, 21, 23\)/, 'dark secondary is a quiet surface: ' + dark.nearBg);
  } finally {
    await page.close();
    await server.close();
  }
});
