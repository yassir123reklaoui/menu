'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const css = read('styles.css');
const app = read('js/app.js');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');

test('31.4 version pins', () => {
  assert.equal(require('../version.json').version, '31.4.0');
  assert.equal(JSON.parse(read('package.json')).version, '31.4.0');
  for (const f of ['index.html', 'admin.html']) assert.ok(read(f).includes('styles.css?v=31.4.0'), f);
});

test('31.4 explicit 390 CSS: dialogs, nav padding, hero, sheet, cart, admin', () => {
  const mobile = css.slice(css.indexOf('@media (max-width:480px)'));
  for (const needle of [
    'padding-block-end:calc(196px + env(safe-area-inset-bottom))',
    '.search-field::after{display:none}',
    '.hero-dot{width:44px;height:44px}',
    '.sheet-photo{height:min(34dvh,280px)',
    '.guest-grid{grid-template-columns:minmax(0,1fr)}',
    '.offer-row{display:grid;grid-template-columns:minmax(0,1fr)',
    '.map-svg{height:320px}',
    '.today-strip{grid-template-columns:repeat(2,minmax(0,1fr))',
    '.board{grid-template-columns:minmax(0,1fr)}',
    'label:has(>input[type="checkbox"])',
    '.brand-name{max-width:24vw',
  ]) assert.ok(mobile.includes(needle), needle);
  assert.ok(css.includes('.sheet-head .fav-btn{width:44px;height:44px'));
  assert.ok(css.includes('.drawer-head .icon-btn,.sheet-head .icon-btn{width:48px;height:48px'));
  assert.ok(css.includes('.order-list,.account-conflicts-list{list-style:none'));
  assert.ok(css.includes('.r24-scrim{position:fixed'));
  assert.ok(css.includes('.r24-side{width:min(320px,86vw)}'));
});

test('31.4 guest behavior wiring: quick-add, profile, specials filter, drag trap', () => {
  assert.ok(app.includes("hint.addEventListener('click', () => quickAdd(item, hint))"));
  assert.ok(app.includes('card.append(main, hint, star)'));
  assert.ok(read('index.html').includes('data-tab="profile"'));
  assert.ok(app.includes("if (which === 'profile' || which === 'info') { showProfile(); }"));
  assert.ok(app.includes('selection.sections.flatMap((section) => section.items).slice(0, 6)'));
  assert.ok(app.includes("if (event.target.closest('button, a, input, select, textarea')) return;"));
  assert.ok(app.includes("phoneInput.setAttribute('aria-invalid'"));
  assert.ok(!app.includes("!details.ok ? guestProblemText(details.problems[0])"));
  assert.ok(read('js/round24.js').includes("attributeFilter: ['lang']"));
});

test('31.4 i18n: no raw account/profile keys in any locale', () => {
  global.window = global;
  delete require.cache[require.resolve('../js/i18n.js')];
  const I = require('../js/i18n.js');
  for (const locale of I.LOCALES) {
    for (const key of ['accountShareNote', 'accountShareOffline', 'accountDataNote', 'accountDataNoteLocal', 'tabProfile', 'filterDietNone', 'ordersRefreshLocal']) {
      assert.notEqual(I.t(locale, key), key, locale + ' ' + key);
    }
  }
  assert.match(I.t('ar', 'accountShareOffline'), /[\u0600-\u06FF]/);
});

test('31.4 browser 390: Add quick-adds, sheet X closes, profile opens account', async (t) => {
  if (!chromeBinary()) { t.skip('no Chrome'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await page.goto(server.origin + '/?r=cafe-atlas', 2000);
    await page.waitFor("document.querySelector('.item .add-hint')");
    const before = await page.evaluate("document.querySelector('#tab-order-count').textContent");
    await page.evaluate("document.querySelector('.item .add-hint').click()");
    await page.waitFor("document.querySelector('#tab-order-count').textContent !== " + JSON.stringify(before));
    assert.equal(await page.evaluate("document.querySelector('#sheet').classList.contains('is-open')"), false);
    await page.evaluate("document.querySelector('.item .item-main').click()");
    await page.waitFor("document.querySelector('#sheet').classList.contains('is-open')");
    await page.evaluate("document.querySelector('#sheet-close').click()");
    await page.waitFor("!document.querySelector('#sheet').classList.contains('is-open')");
    await page.evaluate("document.querySelector('[data-tab=profile]').click()");
    await page.waitFor("!document.querySelector('#my-orders').hidden");
    assert.equal(await page.evaluate("document.querySelector('#info').classList.contains('is-open')"), false);
    assert.equal(await page.evaluate('document.documentElement.scrollWidth <= 391'), true);
  } finally {
    await page.close();
    await server.close();
  }
});
