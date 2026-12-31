// Round 25, stage 1: the guest home, the dish cards, the category carousel and
// the dish sheet, held to the owner's reference and to WCAG AA in both themes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser, sleep } = require('./helpers/browser.js');

const NO_CHROME = !chromeBinary();
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');

test('round25 stage1: the card, the rail and the sheet are one system in the stylesheet', () => {
  // 31.0: the photo is the card's top at 16/10; Add is a deep-green circle.
  assert.match(css, /\.item-media\{position:relative;aspect-ratio:16\/10;background:var\(--cream\)\}/);
  assert.match(css, /\.add-hint,\.special-add\{width:44px;height:44px;[^}]*border-radius:50%;background:var\(--green\);color:#fff/);
  // No dead card foot: the card itself carries no padding.
  assert.match(css, /\.item\{position:relative;display:grid;overflow:hidden;[^}]*padding:0;/);
  // The rail is a nowrap pill scroller; the chosen tile is deep green, and
  // the edge fade mirrors in RTL.
  assert.match(css, /\.chips,\.rail\{display:flex;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;/);
  assert.match(css, /\.chip\[aria-pressed="true"\],\.chip\.is-active,\.rail-tile\[aria-pressed="true"\],\.rail-tile\.is-active\{\s*background:var\(--green\);border-color:var\(--green\);color:#fff\}/);
  assert.match(css, /\[dir="rtl"\] \.cat-nav\{mask-image:linear-gradient\(to left/);
  // The sheet's photo and CTA carry the same scale as the home.
  assert.match(css, /\.sheet-photo\{width:100%;aspect-ratio:4\/3;object-fit:cover;border-radius:20px/);
  assert.match(css, /#sheet-add,#checkout\{width:100%;min-height:56px/);
});

const CONTRAST = `(function () {
  const parse = (value) => {
    const s = String(value);
    const m = s.match(/rgba?\\(([^)]+)\\)/);
    if (m) {
      const parts = m[1].split(',').map((n) => parseFloat(n));
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    }
    // Chrome serialises a color-mix() result as color(srgb r g b / a) with the
    // channels in 0..1, and round 24.1 builds its surfaces on color-mix. Without
    // this the ratio came back null and the AA check could not read them at all.
    const c = s.match(/color\\(srgb ([^)]+)\\)/);
    if (!c) return null;
    const parts = c[1].replace('/', ' ').trim().split(/\\s+/).map(Number);
    return { r: parts[0] * 255, g: parts[1] * 255, b: parts[2] * 255, a: parts.length > 3 ? parts[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
  window.__ratio = (fgSel, bgSel) => {
    const fgEl = document.querySelector(fgSel), bgEl = document.querySelector(bgSel);
    if (!fgEl || !bgEl) return null;
    const fg = parse(getComputedStyle(fgEl).color);
    const bg = parse(getComputedStyle(bgEl).backgroundColor);
    if (!fg || !bg) return null;
    const solid = bg.a < 1 ? over(bg, { r: 11, g: 9, b: 8, a: 1 }) : bg;
    const front = fg.a < 1 ? over(fg, solid) : fg;
    const l1 = lum(front), l2 = lum(solid);
    return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
  };
  return true;
})()`;

async function open(page, server, lang, theme) {
  await page.goto(server.origin + '/index.html?view=menu', 900);
  await page.evaluate(`(() => {
    localStorage.setItem('menu.v1.lang', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(lang)} }));
    localStorage.setItem('menu.v1.theme', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(theme)} }));
    return 1; })()`);
  await page.goto(server.origin + '/index.html?view=menu', 2000);
  await page.evaluate(CONTRAST);
}

for (const [lang, theme] of [['en', 'dark'], ['ar', 'light']]) {
  test('round25 stage1: cards, carousel and contrast at 390, ' + lang + ' ' + theme, async (t) => {
    if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
    const server = await startServer();
    const page = await openBrowser({ width: 390, height: 844 });
    try {
      await open(page, server, lang, theme);
      const out = await page.waitFor(`(() => {
        const card = document.querySelector('#menu .item');
        const media = card && card.querySelector('.item-media');
        const add = card && card.querySelector('.add-hint');
        const rail = document.querySelector('.rail-tile[aria-pressed="true"] .rail-icon');
        const other = [...document.querySelectorAll('.rail-tile')].map((el) => el.querySelector('.rail-icon'))
          .find((el) => el && el !== rail);
        if (!card || !media || !add || !rail || !other) return null;
        const c = card.getBoundingClientRect(), a = add.getBoundingClientRect(), m = media.getBoundingClientRect();
        // Round 25: cards in one row share a height, so a card with a short name
        // is as tall as its neighbour. The compact-body bound applies to the row,
        // and every card in a row must match.
        const row = [...document.querySelectorAll('#menu .item')]
          .filter((el) => Math.abs(el.getBoundingClientRect().top - c.top) < 2)
          .map((el) => Math.round(el.getBoundingClientRect().height));
        const rowTallest = Math.max(...row), rowShortest = Math.min(...row);
        return {
          rowTallest, rowShortest,
          cardH: Math.round(c.height), mediaH: Math.round(m.height),
          addInside: a.bottom <= c.bottom + 1 && a.top >= c.top && a.right <= c.right + 1 && a.left >= c.left - 1,
          addBottomGap: Math.round(c.bottom - a.bottom),
          chosen: Math.round(rail.getBoundingClientRect().width), neighbour: Math.round(other.getBoundingClientRect().width),
          ratioTitle: window.__ratio('#menu .item h3', '#menu .item'),
          ratioPrice: window.__ratio('#menu .item .price', '#menu .item'),
          ratioDesc: window.__ratio('#menu .item-body p', '#menu .item'),
        };
      })()`, 6000);
      assert.ok(out, lang + ' rendered a card, a rail and an add');
      assert.ok(out.addInside, 'the gold Add is inside its own card');
      assert.ok(out.addBottomGap <= 24, 'the Add sits at the card foot, not on a dead band: ' + out.addBottomGap);
      assert.equal(out.rowTallest, out.rowShortest, 'cards in a row share one height: ' + out.rowTallest + ' vs ' + out.rowShortest);
      assert.ok(out.rowTallest <= out.mediaH + 240, 'the row is its photo plus a compact body: ' + out.rowTallest + ' for a ' + out.mediaH + ' photo');
      assert.equal(out.chosen, out.neighbour, '31.0 tiles are one size; the chosen one is deep green, not raised: ' + out.chosen + ' vs ' + out.neighbour);
      for (const key of ['ratioTitle', 'ratioPrice', 'ratioDesc']) {
        assert.ok(out[key] >= 4.5, key + ' clears AA in ' + theme + ': ' + out[key]);
      }
    } finally {
      await page.close();
      await server.close();
    }
  });
}

test('round25 stage1: the dish sheet CTA is inside the phone', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await open(page, server, 'en', 'dark');
    await page.evaluate(`(() => { const b = document.querySelector('#menu .item .add-hint'); if (b) b.click(); return 1; })()`);
    await sleep(900); // the sheet slides and its photo lays out before the footer settles
    const out = await page.waitFor(`(() => {
      const sheet = document.getElementById('sheet');
      const cta = sheet && sheet.querySelector('.sheet-foot .primary');
      if (!sheet || !sheet.classList.contains('is-open') || !cta) return null;
      const r = cta.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: window.innerHeight,
        w: Math.round(r.width), photo: !!sheet.querySelector('.sheet-photo') };
    })()`, 5000);
    assert.ok(out, 'the sheet opened with its CTA');
    assert.ok(out.bottom <= out.vh, 'the CTA is fully on screen: ' + out.bottom + ' of ' + out.vh);
    assert.ok(out.w >= 200, 'the CTA is the sheet footer, not a small pill');
    assert.equal(out.photo, true, 'the sheet carries the dish photo');
  } finally {
    await page.close();
    await server.close();
  }
});
