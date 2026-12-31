// Round 24.1 UI, restyled by 31.0: the five surfaces are one ivory /
// deep-green / amber system, the centre order tab is labelled, the cart FAB
// shows with items, and modal scroll behaviour is proven in a browser when
// Chrome exists.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser, sleep } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
const NO_CHROME = !chromeBinary();

test('31.0 consolidated system covers all five surfaces in both themes', () => {
  for (const marker of [
    'GUEST — one shared column',
    '/* discovery */',
    '/* overlays, drawer, sheets */',
    '/* orders / tracking / profile */',
    'ADMIN CONSOLE — cream sidebar',
  ]) assert.ok(css.includes(marker), marker);
  assert.match(css, /:root\{\s*--bg:#F7F3EA; --card:#FFFFFF/);
  assert.match(css, /html\[data-theme="dark"\]\{\s*--bg:#0D1712; --card:#16241C/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)\{\s*html:not\(\[data-theme="light"\]\)\{\s*--bg:#0D1712/);
  assert.match(css, /\.tabs\{display:grid;[^}]*background:var\(--cream\)/);
  assert.match(css, /\.restaurant-card\{display:grid;overflow:hidden/);
  assert.match(css, /\.offer-box,\.loyalty-box,\.split-box,\.guest-box\{/);
});

test('centre order tab has a visible label and the cart FAB shows with items', () => {
  assert.match(html, /id="tab-order-label" class="tabbar-center-label"/);
  assert.match(app, /setText\('tab-order-label', 'tabOrder'\)/);
  assert.doesNotMatch(css, /body:not\(\.admin\) #cart-fab, body:not\(\.admin\) \.cart-fab \{ display: none !important; \}/, 'no FAB retirement rule');
  assert.match(css, /\.tabbar-center-label\{font-size:\.68rem;font-weight:800;color:var\(--ink\);/);
  assert.match(app, /fab\.hidden = !show;/);
});

test('modal bodies scroll internally and the tabbar sits under the overlay stack', () => {
  assert.match(css, /\.drawer-body,\.sheet-body\{flex:1;min-height:0;overflow-y:auto;padding:6px 22px 22px;overscroll-behavior:contain\}/);
  // 31.0: the nav stays painted but below overlay (80) and drawer/sheet (90).
  assert.match(css, /body\.has-panel \.tabbar\{z-index:75\}/);
  assert.match(css, /\.overlay\{position:fixed;inset:0;z-index:110/);
  assert.match(css, /\.drawer\{position:fixed;z-index:120/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media print/);
});

test('round24.1: the cart FAB shows with items and hides again when the cart empties', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await page.goto(server.origin + '/index.html?view=menu', 900);
    const fab = `(() => { const f = document.getElementById('cart-fab');
      return { display: getComputedStyle(f).display, hidden: f.hidden,
        count: document.getElementById('cart-fab-count').textContent }; })()`;
    const empty = await page.evaluate(fab);
    assert.equal(empty.display, 'none', 'empty cart: FAB hidden — ' + JSON.stringify(empty));
    assert.equal(empty.hidden, true);
    await page.evaluate(`(() => { localStorage.setItem('menu.v1.cart', JSON.stringify({ schemaVersion: 1, value: { lines: [
      { key: 'a', itemId: 'tagine', qty: 1, choices: { size: 'normal' }, note: '' } ] } })); return 1; })()`);
    await page.goto(server.origin + '/index.html?view=menu', 1600);
    const filled = await page.evaluate(fab);
    assert.notEqual(filled.display, 'none', 'one item: FAB visible — ' + JSON.stringify(filled));
    assert.equal(filled.hidden, false);
    assert.equal(filled.count, '1');
    await page.evaluate(`(() => { localStorage.setItem('menu.v1.cart', JSON.stringify({ schemaVersion: 1, value: { lines: [] } })); return 1; })()`);
    await page.goto(server.origin + '/index.html?view=menu', 1600);
    const cleared = await page.evaluate(fab);
    assert.equal(cleared.display, 'none', 'emptied cart: FAB hidden again — ' + JSON.stringify(cleared));
  } finally {
    await page.close();
    await server.close();
  }
});

for (const scenario of [
  { name: 'mobile Arabic dark', width: 390, height: 844, lang: 'ar', theme: 'dark' },
  { name: 'mobile English light', width: 390, height: 844, lang: 'en', theme: 'light' },
  { name: 'desktop English dark', width: 1280, height: 900, lang: 'en', theme: 'dark' },
]) {
  test('round24.1 browser geometry: ' + scenario.name, async (t) => {
    if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
    const server = await startServer();
    const page = await openBrowser({ width: scenario.width, height: scenario.height });
    try {
      await page.goto(server.origin + '/index.html?view=menu', 900);
      await page.evaluate(`(() => {
        localStorage.setItem('menu.v1.lang', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(scenario.lang)} }));
        localStorage.setItem('menu.v1.theme', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(scenario.theme)} }));
        // Round 29.3.2: the geometry run is the EMPTY-cart case. It used to seed
        // one tagine line and still assert the FAB was hidden, which stopped
        // being true the moment the FAB was allowed to show with items.
        localStorage.setItem('menu.v1.cart', JSON.stringify({ schemaVersion: 1, value: { lines: [] } }));
        return 1; })()`);
      await page.goto(server.origin + '/index.html?view=menu', 1800);
      const state = await page.evaluate(`(() => {
        const label = document.getElementById('tab-order-label');
        const fab = document.getElementById('cart-fab');
        const tabbar = document.querySelector('.tabbar');
        const lr = label.getBoundingClientRect();
        const tr = tabbar.getBoundingClientRect();
        return {
          label: label.textContent.trim(), labelWidth: lr.width, labelHeight: lr.height,
          labelDisplay: getComputedStyle(label).display,
          fabDisplay: getComputedStyle(fab).display,
          overflow: document.documentElement.scrollWidth - innerWidth,
          dir: document.documentElement.dir, theme: document.documentElement.dataset.theme || '',
          tabbarBottom: Math.round(tr.bottom), viewport: innerHeight,
        }; })()`);
      assert.ok(state.label.length > 0, JSON.stringify(state));
      assert.ok(state.labelWidth > 10 && state.labelHeight > 8, JSON.stringify(state));
      assert.notEqual(state.labelDisplay, 'none');
      assert.equal(state.fabDisplay, 'none', 'empty cart: FAB hidden');
      assert.ok(state.overflow <= 1, 'horizontal overflow ' + state.overflow);
      assert.equal(state.dir, scenario.lang === 'ar' ? 'rtl' : 'ltr');
      assert.ok(state.tabbarBottom <= state.viewport + 1, JSON.stringify(state));

      await page.screenshot(path.join(os.tmpdir(), 'menu-round241-' + scenario.name.replace(/\W+/g, '-') + '.png'));
      await page.evaluate(`(() => { document.getElementById('tab-order').click(); return 1; })()`);
      await sleep(700);
      const open = await page.evaluate(`(() => {
        const body = document.querySelector('#cart .drawer-body');
        const tabbar = document.querySelector('.tabbar');
        return {
          panel: document.body.classList.contains('has-panel'),
          locked: document.body.classList.contains('is-scroll-locked'),
          tabbarVisibility: getComputedStyle(tabbar).visibility,
          overflowY: getComputedStyle(body).overflowY,
          overscroll: getComputedStyle(body).overscrollBehavior,
          cartOpen: document.getElementById('cart').classList.contains('is-open'),
        }; })()`);
      assert.deepEqual(open, {
        panel: true, locked: true, tabbarVisibility: 'visible',
        overflowY: 'auto', overscroll: 'contain', cartOpen: true,
      });
      await page.evaluate(`(() => { document.getElementById('cart-close').click(); return 1; })()`);
      await sleep(700);
      const closed = await page.evaluate(`(() => ({
        panel: document.body.classList.contains('has-panel'),
        locked: document.body.classList.contains('is-scroll-locked'),
        tabbarVisibility: getComputedStyle(document.querySelector('.tabbar')).visibility,
        tabbarTransform: getComputedStyle(document.querySelector('.tabbar')).transform,
      }))()`);
      assert.equal(closed.panel, false);
      assert.equal(closed.locked, false);
      assert.equal(closed.tabbarVisibility, 'visible');
    } finally {
      await page.close();
      await server.close();
    }
  });
}
