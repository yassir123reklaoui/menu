// Round 27 (Muse): five UI surfaces inside the v26 system, plus the
// round-26 defects found while testing Instinct's work. Browser tests read
// computed layout at 390 (and 1280 where it matters), light and dark, EN/AR/FR.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser, sleep } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const NO_CHROME = !chromeBinary();

async function pageWith(width, height, theme) {
  const page = await openBrowser({ width, height });
  if (theme) {
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try{localStorage.setItem('menu.v1.theme', JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`,
    });
  }
  return page;
}

test('27 surfaces in the 31.0 consolidated system', () => {
  assert.match(css, /Menu 31\.0 — complete redesign, one consolidated system/);
  assert.ok(css.split('\n').length < 1000, 'one consolidated sheet, no stacked legacy layers');
  for (const marker of ['.sheet-photo', '.line-thumb', '.order-list',
    '#sheet-add,#checkout', '.restaurant-card', '.status-line',
    '.empty-state', '.tabs{display:grid', '.console-quicknav']) {
    assert.ok(css.includes(marker), 'system styles ' + marker);
  }
  assert.match(css, /\nth\{background:var\(--cream\);color:var\(--muted\)/);
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal((bare.match(/\{/g) || []).length, (bare.match(/\}/g) || []).length,
    'styles.css braces balance');
  assert.ok(!/#[0-9a-f]{6}/i.test(bare.replace(/#0a1f15|#0d1712|#0f2b1e|#14231b|#16241c|#173b2a|#1a2a20|#1c2e23|#1c6b43|#1e2a3d|#1e3528|#1f4d37|#241a05|#2a3d30|#2f6b4c|#35202b|#3a1d1a|#3a2e12|#3a7d5a|#5e6b5f|#7a5205|#7ee2a8|#7fb894|#8a5f08|#a9b8aa|#a9d3b8|#b3261e|#dde3d5|#e1f0e4|#e3a82b|#e3e3e3|#e3eaf6|#e4ede2|#f0c46a|#f1ebdd|#f3efe3|#f3f3f3|#f6e3ec|#f7f3ea|#fbe9e7|#fbefd2|#fbf8f1|#ff9d94|#ffffff/gi, '')),
    'no palette outside the approved 31.0 system');
});

test('27 fix: a first-visit guest on a light system gets ivory, not black', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    const page = await pageWith(390, 844, null);
    try {
      await page.goto(server.origin + '/?lang=en', 1700);
      const got = await page.evaluate(`(() => {
        const cs = getComputedStyle(document.body);
        return { theme: document.documentElement.dataset.theme || null,
          prefDark: matchMedia('(prefers-color-scheme: dark)').matches,
          bg: cs.getPropertyValue('--bg').trim(),
          accent: cs.getPropertyValue('--accent').trim(),
          htmlBg: getComputedStyle(document.documentElement).backgroundColor };
      })()`);
      if (!got.prefDark) {
        assert.equal(got.bg, '#F7F3EA', 'no saved theme + light system = warm ivory');
        assert.equal(got.accent, '#173B2A', 'deep green primary');
        assert.equal(got.htmlBg, 'rgb(247, 243, 234)', 'the page ground follows the theme on <html> too');
      }
    } finally { await page.close(); }
  } finally { await server.close(); }
});

test('27 fix: a long category label ellipsises inside its tile', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    const page = await pageWith(390, 844, 'light');
    try {
      await page.goto(server.origin + '/?lang=en', 1700);
      await page.evaluate(`document.querySelector('[data-tab="menu"]').click()`);
      await page.waitFor(`document.querySelectorAll('.rail-tile').length > 2 &&
        document.querySelector('.rail-tile').getBoundingClientRect().width > 0`, 6000);
      await sleep(400);
      const got = await page.evaluate(`(() => {
        const tiles = [...document.querySelectorAll('.rail-tile')];
        const lab = tiles[1].querySelector('.rail-label');
        lab.textContent = 'Plats traditionnels maison';
        const r = lab.getBoundingClientRect(), n = tiles[2].getBoundingClientRect();
        return { labelRight: r.right, nextLeft: n.left, tileW: tiles[1].getBoundingClientRect().width };
      })()`);
      assert.ok(got.tileW >= 70, 'tile keeps its width under the carousel scale, got ' + got.tileW);
      assert.ok(got.labelRight <= got.nextLeft + 1,
        `label does not paint over the next tile (${got.labelRight} vs ${got.nextLeft})`);
    } finally { await page.close(); }
  } finally { await server.close(); }
});

test('27 fix: pill-nav labels stay readable and fit at 390 in FR', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    const page = await pageWith(390, 844, 'light');
    try {
      await page.goto(server.origin + '/?lang=fr', 1700);
      const labels = await page.evaluate(
        `[...document.querySelectorAll('.tabbar-item > span,.tabbar-center-label')]
          .map((el) => ({ text: el.textContent.trim(), fs: parseFloat(getComputedStyle(el).fontSize),
            sw: el.scrollWidth, cw: el.clientWidth }))`);
      assert.equal(labels.length, 5);
      for (const label of labels) {
        assert.ok(label.fs >= 9.5, `${label.text} is ${label.fs}px (31.0 nav label size)`);
        assert.ok(label.sw <= label.cw + 1, `${label.text} is not truncated`);
      }
    } finally { await page.close(); }
  } finally { await server.close(); }
});

test('27: dish sheet and cart drawer are finished surfaces, light and dark', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const theme of ['light', 'dark']) {
      const page = await pageWith(390, 844, theme);
      try {
        await page.goto(server.origin + '/?lang=en', 1700);
        await page.evaluate(`document.querySelector('[data-tab="menu"]').click()`);
        await sleep(800);
        await page.evaluate(`window.scrollTo(0, 300)`);
        await sleep(200);
        const beforeY = await page.evaluate(`window.scrollY`);
        await page.evaluate(`document.querySelector('.item-main:not([disabled])').click()`);
        await sleep(700);
        const sheet = await page.evaluate(`(() => {
          const sh = document.querySelector('#sheet');
          const photo = document.querySelector('#sheet-photo');
          const add = document.querySelector('#sheet-add');
          return { open: sh.classList.contains('is-open'),
            locked: document.body.classList.contains('is-scroll-locked'),
            title: document.querySelector('#sheet-title').textContent,
            photoW: photo.hidden ? 0 : photo.getBoundingClientRect().width,
            photoLeft: photo.getBoundingClientRect().left,
            sheetW: sh.getBoundingClientRect().width,
            sheetLeft: sh.getBoundingClientRect().left,
            bodyPad: parseFloat(getComputedStyle(document.querySelector('#sheet .sheet-body')).paddingLeft) || 0,
            addH: add.getBoundingClientRect().height,
            bodyScrolls: document.querySelector('#sheet .sheet-body').scrollHeight >=
              document.querySelector('#sheet .sheet-body').clientHeight };
        })()`);
        assert.ok(sheet.open && sheet.title, theme + ': sheet opens with a dish');
        assert.ok(sheet.locked, theme + ': background scroll is locked');
        assert.ok(sheet.addH >= 56, theme + ': gold Add is a full-height action');
        if (sheet.photoW) {
          assert.ok(sheet.photoW >= sheet.sheetW - 2 * sheet.bodyPad - 2,
            theme + ': photo hero fills the sheet body inset edge to edge');
          assert.ok(Math.abs((sheet.photoLeft - sheet.sheetLeft) - sheet.bodyPad) <= 1.5,
            theme + ': the photo sits on the body inset, not off-centre');
        }
        await page.evaluate(`document.querySelector('#sheet-plus').click()`);
        await page.evaluate(`document.querySelector('#sheet-add').click()`);
        await sleep(700);
        await page.evaluate(`document.querySelector('#tab-order').click()`);
        await sleep(700);
        const cart = await page.evaluate(`(() => {
          const line = document.querySelector('#cart-lines li');
          const thumb = line ? line.querySelector('.line-thumb') : null;
          return { open: document.querySelector('#cart').classList.contains('is-open'),
            lines: document.querySelectorAll('#cart-lines li').length,
            thumbW: thumb ? thumb.getBoundingClientRect().width : 0,
            total: document.querySelector('#cart-total').textContent,
            checkoutH: document.querySelector('#checkout').getBoundingClientRect().height,
            footVisible: getComputedStyle(document.querySelector('#cart .drawer-foot')).display !== 'none' };
        })()`);
        assert.ok(cart.open && cart.lines >= 1, theme + ': cart opens with the added dish');
        assert.ok(cart.thumbW >= 56, theme + ': cart line carries a thumbnail');
        assert.ok(cart.checkoutH >= 56 && cart.footVisible, theme + ': checkout footer is present');
        await page.evaluate(`document.querySelector('#cart-close').click()`);
        await sleep(600);
        const after = await page.evaluate(`({ y: window.scrollY,
          locked: document.body.classList.contains('is-scroll-locked'),
          tabVisible: getComputedStyle(document.querySelector('#tabbar')).visibility })`);
        assert.ok(!after.locked, theme + ': scroll lock released on close');
        assert.ok(Math.abs(after.y - beforeY) <= 2,
          `${theme}: scroll restored (${beforeY} -> ${after.y})`);
        assert.notEqual(after.tabVisible, 'hidden', theme + ': pill nav back after close');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('27: an empty cart is an empty state, not a checkout form', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    const page = await pageWith(390, 844, 'light');
    try {
      await page.goto(server.origin + '/?lang=en', 1700);
      await page.evaluate(`document.querySelector('#tab-order').click()`);
      await sleep(700);
      const got = await page.evaluate(`(() => ({
        emptyVisible: !document.querySelector('#cart-empty').hidden,
        foot: getComputedStyle(document.querySelector('#cart .drawer-foot')).display,
        guestVisible: document.querySelector('#guest-box').checkVisibility(),
      }))()`);
      assert.ok(got.emptyVisible, 'empty state shows');
      assert.equal(got.foot, 'none', 'no promo/details/timing/checkout under an empty cart');
      assert.ok(!got.guestVisible, 'guest form is not rendered into the empty cart');
    } finally { await page.close(); }
  } finally { await server.close(); }
});

test('27: discovery cards, chips and view toggle fit 390 and 1280, EN and AR', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const [width, lang] of [[390, 'en'], [390, 'ar'], [1280, 'en']]) {
      const page = await pageWith(width, width < 600 ? 844 : 900, 'light');
      try {
        await page.goto(server.origin + '/?lang=' + lang, 1800);
        const got = await page.evaluate(`(() => {
          const card = document.querySelector('.restaurant-card');
          const photo = card ? card.querySelector('.restaurant-photo') : null;
          const chip = document.querySelector('.chips .chip[aria-pressed="true"]');
          return { docW: document.documentElement.scrollWidth, winW: innerWidth,
            cardRadius: card ? getComputedStyle(card).borderRadius : '',
            photoRatio: photo ? photo.getBoundingClientRect().width / photo.getBoundingClientRect().height : 0,
            chipBg: chip ? getComputedStyle(chip).backgroundColor : '',
            scrim: getComputedStyle(document.querySelector('.discovery-head'), '::after').backgroundImage,
            spark: getComputedStyle(document.querySelector('.discovery-spark')).display };
        })()`);
        assert.ok(got.docW <= got.winW + 1, `${width}/${lang}: no horizontal overflow`);
        assert.ok(got.cardRadius.includes('24px'), `${width}/${lang}: 31.0 card radius (--radius)`);
        if (got.photoRatio) assert.ok(got.photoRatio > 1.5, `${width}/${lang}: card photo is 16/9-ish`);
        assert.match(got.scrim, /linear-gradient/, `${width}/${lang}: deep-green scrim over the hero photo`);
        assert.equal(got.spark, 'none', `${width}/${lang}: no spark decoration`);
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('27: orders, booking and console data surfaces wear the system', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    const page = await pageWith(390, 844, 'dark');
    try {
      await page.goto(server.origin + '/?lang=en', 1700);
      await page.evaluate(`document.querySelector('[data-tab="orders"]').click()`);
      await sleep(800);
      const orders = await page.evaluate(`(() => {
        const box = document.querySelector('#my-orders');
        return { visible: !box.hidden, radius: getComputedStyle(box).borderRadius,
          docW: document.documentElement.scrollWidth, winW: innerWidth };
      })()`);
      assert.ok(orders.visible && orders.docW <= orders.winW + 1, 'orders surface fits 390 dark');
      await page.evaluate(`document.querySelector('[data-tab="menu"]').click()`);
      await sleep(600);
      await page.evaluate(`document.querySelector('#book-btn').click()`);
      await sleep(700);
      const booking = await page.evaluate(`(() => ({
        open: document.querySelector('#booking').classList.contains('is-open'),
        locked: document.body.classList.contains('is-scroll-locked'),
        sendH: document.querySelector('#booking-send').getBoundingClientRect().height,
        inputH: document.querySelector('#booking-name').getBoundingClientRect().height }))()`);
      assert.ok(booking.open && booking.locked, 'booking sheet opens scroll-locked');
      assert.ok(booking.sendH >= 54 && booking.inputH >= 48, 'booking fields and action are full-size');
      await page.evaluate(`document.querySelector('#booking-close').click()`);
      await sleep(500);
      assert.ok(!(await page.evaluate(`document.body.classList.contains('is-scroll-locked')`)),
        'booking close releases the scroll lock');
    } finally { await page.close(); }

    const admin = await pageWith(390, 844, 'light');
    try {
      await admin.goto(server.origin + '/admin.html?lang=en#platform', 2200);
      const auth = await admin.evaluate(`(() => {
        const card = document.querySelector('.auth-card');
        const panel = document.querySelector('#panel-platform');
        return { hash: location.hash, panelActive: panel.classList.contains('is-active'),
          cardVisible: !!(card && card.offsetWidth),
          statusRadius: getComputedStyle(document.querySelector('#status')).borderRadius };
      })()`);
      assert.equal(auth.hash, '#platform', 'the platform deep link stays on platform');
      assert.ok(auth.panelActive && auth.cardVisible,
        'the auth card the tests read is the card the owner sees');
      await admin.evaluate(`document.getElementById('tab-analytics').click()`);
      await sleep(900);
      const consoleGot = await admin.evaluate(`(() => {
        const th = document.querySelector('table thead th, table th');
        return { docW: document.documentElement.scrollWidth, winW: innerWidth,
          thTransform: th ? getComputedStyle(th).textTransform : 'none' };
      })()`);
      assert.ok(consoleGot.docW <= consoleGot.winW + 1, 'console fits 390');
    } finally { await admin.close(); }
  } finally { await server.close(); }
});
