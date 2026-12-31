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

test('27: the round-27 layer covers the five surfaces', () => {
  const layer = css.slice(css.indexOf('26.2 — Round 27 (Muse)'));
  assert.ok(layer.length > 8000, 'the 26.2 layer is in styles.css');
  for (const marker of ['#sheet-photo', '#cart-lines .line-thumb', '.order-list li',
    '#booking-send', '.restaurant-card', 'html body.admin thead th',
    'html body.admin .status-line', '#cart:has(#cart-empty:not([hidden]))']) {
    assert.ok(layer.includes(marker), 'layer styles ' + marker);
  }
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal((bare.match(/\{/g) || []).length, (bare.match(/\}/g) || []).length,
    'styles.css braces balance — an unclosed rule swallows every layer after it');
  assert.ok(!/#[0-9a-f]{6}/i.test(layer.replace(/#faf5ea|#fffdf7|#f4ecd9|#f1e9d6|#0c2b21|#4f6257|#e4d9bf|#0a4d36|#063626|#fff8e7|#e0eee2|#b98a2f|#7a5a12|#241a05|#d9b45c|#fff8ec|#9dbeac|#0d6e3f|#e2f2e4|#8a5a00|#fbf0d3|#a61c1c|#c9a24a|#0d6e4c|#f3dd9e|#1a1306|#e9c877|#000000|#0b0b0c|#111114|#12261a|#14100e|#14120f|#146c3f|#151517|#1c1c20|#26262b|#2a1413|#2a1a14|#2a2110|#2f2f35|#33333a|#4ade80|#6b6b73|#a1a1aa|#a82813|#b3261e|#c7331a|#d4d4d8|#d9d9de|#e6e6ea|#e6f4ec|#e8e8ec|#f0c4c0|#f2542d|#f3f3f5|#f4f4f6|#f5f5f7|#f6f6f7|#fbbf24|#fbe9e7|#fdece7|#fdf1d6|#ff6a3d|#ff8a63|#ff8a80|#ffffff|#f7f3ea|#173b2a|#e3a82b|#f1ebdd|#14231b|#5e6b5f|#dde3d5|#1f4d37|#7a5205|#0f2b1e|#e4ede2|#c9d6c2|#1c6b43|#e1f0e4|#8a5f08|#fbefd2|#0d1712|#16241c|#1c2e23|#2f6b4c|#3a7d5a|#f0c46a|#f3efe3|#a9b8aa|#2a3d30|#24513a|#1e3528|#7fb894|#a9d3b8|#7ee2a8|#ff9d94|#3a1d1a|#3a2e12|#e3eaf6|#f6e3ec|#1e2a3d|#35202b|#2c4a3a|#d8decf/gi, '')),
    'no palette outside the approved v26 system');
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
        assert.ok(label.fs >= 10.5, `${label.text} is ${label.fs}px, not 9.4px`);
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
            chipBg: chip ? getComputedStyle(chip).backgroundImage : '',
            waveOpacity: parseFloat(getComputedStyle(document.querySelector('.discovery-head'), '::before').opacity) };
        })()`);
        assert.ok(got.docW <= got.winW + 1, `${width}/${lang}: no horizontal overflow`);
        assert.ok(got.cardRadius.includes('30px'), `${width}/${lang}: photo-first card radius`);
        if (got.photoRatio) assert.ok(got.photoRatio > 1.5, `${width}/${lang}: card photo is 16/9-ish`);
        assert.ok(got.waveOpacity <= 0.45, `${width}/${lang}: silk band no longer cuts the headline`);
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
