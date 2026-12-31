'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const css = read('styles.css');
const app = read('js/app.js');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');

// Specificity (b = classes/attrs, c = elements) for the simple selectors used
// by the drawer rules; ids do not appear in them.
function specificity(selector) {
  const b = (selector.match(/(\.[\w-]+|\[[^\]]+\])/g) || []).length;
  const c = (selector.replace(/(\.[\w-]+|\[[^\]]+\])/g, ' ').match(/[a-z]+/gi) || []).length;
  return [b, c];
}
function winningTransform(dir) {
  // Collect top-level (non-media) drawer transform rules in source order.
  const top = css.slice(0, css.indexOf('@media (max-width:999px)'));
  let winner = null;
  for (const m of top.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim().split(',').pop().trim();
    if (!/\.drawer\b/.test(selector) || /\.drawer-/.test(selector)) continue;
    if (dir === 'ltr' && selector.includes('[dir="rtl"]')) continue;
    const decl = m[2].match(/(?:^|;)transform:([^;]+)/);
    if (!decl) continue;
    // Element under test: aside#cart.drawer.is-open
    if (selector.includes('.is-open') === false && selector !== '.drawer'
      && selector !== 'html[dir="rtl"] .drawer') continue;
    const spec = specificity(selector);
    if (!winner || spec[0] > winner.spec[0]
      || (spec[0] === winner.spec[0] && spec[1] >= winner.spec[1])) {
      winner = { selector, spec, value: decl[1].trim() };
    }
  }
  return winner;
}

test('31.4.1 root cause: open cart drawer transform wins in RTL and LTR', () => {
  for (const dir of ['ltr', 'rtl']) {
    const winner = winningTransform(dir);
    assert.ok(winner, dir);
    assert.equal(winner.value, 'translateX(0)', dir + ' winner ' + winner.selector);
  }
  assert.ok(css.includes('html[dir="rtl"] .drawer.is-open{transform:translateX(0)}'));
});

test('31.4.1 order modal stacking/taps at 390', () => {
  const mobile = css.slice(css.lastIndexOf('@media (max-width:480px)'));
  assert.ok(mobile.includes('.drawer{inset-inline:0;width:100vw;max-width:100vw}'));
  assert.ok(mobile.includes('html[dir="rtl"] .drawer.is-open{transform:translateX(0);visibility:visible;pointer-events:auto}'));
  assert.ok(mobile.includes('.drawer,.sheet{z-index:120}'));
  assert.ok(css.includes('#tab-order>*,.tabbar-item>*,.cart-fab>*{pointer-events:none}'));
  assert.ok(css.includes('touch-action:manipulation'));
  // Direct ORDER handler, not only tabbar delegation; focus must not scroll-jump.
  assert.ok(app.includes("orderBtn.addEventListener('click'"));
  assert.ok(app.includes('closeBtn.focus({ preventScroll: true })'));
  assert.ok(app.includes("panel.style.transform = ''; panel.classList.add('is-open')"));
});

test('31.4.1 browser 390 RTL: tap ORDER and cart pill open the drawer on-screen', async (t) => {
  if (!chromeBinary()) { t.skip('no Chrome'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await page.goto(server.origin + '/?r=cafe-atlas', 2000);
    await page.evaluate("document.documentElement.dir='rtl';document.documentElement.lang='ar'");
    await page.evaluate("document.querySelector('#tab-order').click()");
    await page.waitFor("document.querySelector('#cart').classList.contains('is-open')");
    const box = await page.evaluate(`(() => { const r = document.querySelector('#cart').getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width,
        transform: getComputedStyle(document.querySelector('#cart')).transform,
        visibility: getComputedStyle(document.querySelector('#cart')).visibility }; })()`);
    assert.equal(box.visibility, 'visible');
    assert.ok(box.left >= -1 && box.right <= 391 && box.width > 300, JSON.stringify(box));
    await page.evaluate("document.querySelector('#cart-close').click()");
    await page.waitFor("!document.querySelector('#cart').classList.contains('is-open')");
    // Cart pill path: add an item, then tap the pill.
    await page.evaluate("document.querySelector('.item .add-hint').click()");
    await page.waitFor("!document.querySelector('#cart-fab').hidden");
    await page.evaluate("document.querySelector('#cart-fab').click()");
    await page.waitFor("document.querySelector('#cart').classList.contains('is-open')");
  } finally {
    await page.close();
    await server.close();
  }
});
