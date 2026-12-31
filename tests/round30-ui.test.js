// 29.3.1 — the UI/UX consistency pass the owner asked for ("sidebar, icons,
// buttons"). Every assertion here is a measurement that failed on c1b0d838:
// the app bar's four controls were 44/44/44/38 tall, the dish sheet's CTA
// label sat under the stepper's "+" and its price pill ran past the viewport,
// the hero kicker painted a 604px gold band across the photo at 1280, the
// console's tab strip sat 1445px down a 390x844 console with three ragged
// centred rows at 1280, the header buttons were 69px tall, and the guest side
// drawer was a bare four-word list with no header, close button or scrim.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const NO_CHROME = !chromeBinary();

let server;
test.before(async () => { if (!NO_CHROME) server = await startServer(); });
test.after(async () => { if (server) await server.close(); });

async function pageAt(width, height, theme) {
  const page = await openBrowser({ width, height });
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try{localStorage.setItem('menu.v1.theme', JSON.stringify({schemaVersion:1,value:'${theme || 'light'}'}));}catch(e){}`,
  });
  return page;
}

test('30.1 the guest app bar is four controls of one height', { skip: NO_CHROME }, async () => {
  const page = await pageAt(390, 844);
  try {
    await page.goto(server.origin + '/index.html?view=menu&lang=en', 1600);
    const boxes = await page.evaluate(`(() => [...document.querySelectorAll('.appbar-actions > *')].map((el) => {
      const r = el.getBoundingClientRect();
      return { tag: el.tagName.toLowerCase(), w: Math.round(r.width), h: Math.round(r.height) };
    }))()`);
    assert.equal(boxes.length, 4, 'four controls in the app bar');
    for (const box of boxes) {
      assert.equal(box.h, 44, box.tag + ' is 44px tall, was 38 or 44');
      assert.ok(box.w >= 44, box.tag + ' is at least 44px wide, was 38');
    }
  } finally { await page.close(); }
});

test('30.2 the bottom nav draws one icon set', { skip: NO_CHROME }, async () => {
  const page = await pageAt(390, 844);
  try {
    await page.goto(server.origin + '/index.html?view=menu&lang=en', 1600);
    const icons = await page.evaluate(`(() => [...document.querySelectorAll('#tabbar svg, #tabbar img')].map((el) => {
      const r = el.getBoundingClientRect();
      return { tag: el.tagName.toLowerCase(), w: Math.round(r.width), h: Math.round(r.height), stroke: el.getAttribute('stroke-width') };
    }))()`);
    assert.equal(icons.length, 5, 'four item icons and the centre cart');
    const glyphs = icons.filter((i) => i.tag === 'svg');
    assert.equal(glyphs.length, 4);
    for (const glyph of glyphs) {
      assert.equal(glyph.w, 23);
      assert.equal(glyph.h, 23);
      assert.equal(glyph.stroke, '1.8', 'the items are stroked at 1.8, not filled at another weight');
    }
    const cart = icons.find((i) => i.tag === 'img');
    assert.equal(cart.w, 26, 'the centre cart is 26px, was 36');
  } finally { await page.close(); }
});

test('30.3 the dish sheet footer fits 390 and nothing sits on the stepper', { skip: NO_CHROME }, async () => {
  const page = await pageAt(390, 844);
  try {
    await page.goto(server.origin + '/index.html?view=menu&lang=en', 1600);
    await page.evaluate(`document.querySelector('#menu .item').click()`);
    await page.waitFor(`!document.getElementById('sheet').hidden`);
    await new Promise((r) => setTimeout(r, 500));
    const m = await page.evaluate(`(() => {
      const st = document.querySelector('#sheet .stepper').getBoundingClientRect();
      const add = document.querySelector('#sheet-add').getBoundingClientRect();
      const label = document.querySelector('#sheet-add-label');
      const lr = label.getBoundingClientRect();
      const price = document.querySelector('#sheet-price').getBoundingClientRect();
      return { stepperRight: st.right, stepperBottom: st.bottom, labelLeft: lr.left, labelTop: lr.top,
        priceRight: price.right, addRight: add.right, addTop: add.top,
        truncated: label.scrollWidth > label.clientWidth + 1, vw: window.innerWidth };
    })()`);
    assert.ok(m.addTop >= m.stepperBottom - 1, '31.0 stacks the CTA under the stepper, not under its +');
    assert.ok(m.priceRight <= m.vw, 'the price pill stays inside the viewport (was x=396 at 390)');
    assert.ok(m.priceRight <= m.addRight, 'the price sits inside the button');
    assert.equal(m.truncated, false, 'the CTA label is not ellipsised at 390');
  } finally { await page.close(); }
});

test('30.4 the hero kicker is amber eyebrow text, not a gold band, at 1280', { skip: NO_CHROME }, async () => {
  const page = await pageAt(1280, 900);
  try {
    await page.goto(server.origin + '/index.html?view=menu&lang=en', 1600);
    const k = await page.evaluate(`(() => { const el = document.querySelector('.hero-copy .hero-kicker');
      return el ? { w: el.getBoundingClientRect().width, bg: getComputedStyle(el).backgroundColor,
        color: getComputedStyle(el).color } : null; })()`);
    assert.ok(k && k.w > 0, 'the kicker is on the page');
    assert.equal(k.bg, 'rgba(0, 0, 0, 0)', 'the kicker paints no band behind the eyebrow text');
    assert.equal(k.color, 'rgb(227, 168, 43)', 'the kicker is amber #E3A82B');
  } finally { await page.close(); }
});

test('30.5 the console nav is reachable at 390 and its tabs never overlap at 1280', { skip: NO_CHROME }, async () => {
  const narrow = await pageAt(390, 844);
  try {
    await narrow.goto(server.origin + '/admin.html?lang=en', 1800);
    const top = await narrow.evaluate(`document.getElementById('tabs').getBoundingClientRect().top`);
    assert.ok(top < 400, 'the tab strip starts in the first screen (was 1445px down)');
  } finally { await narrow.close(); }
  const wide = await pageAt(1280, 900);
  try {
    await wide.goto(server.origin + '/admin.html?lang=en', 1800);
    const m = await wide.evaluate(`(() => {
      const tabs = [...document.querySelectorAll('.tab')];
      const overlaps = [];
      for (let i = 0; i < tabs.length; i += 1) {
        const a = tabs[i].getBoundingClientRect();
        for (let j = i + 1; j < tabs.length; j += 1) {
          const b = tabs[j].getBoundingClientRect();
          if (Math.abs(a.top - b.top) < 2 && a.right > b.left + 0.5 && a.left < b.right - 0.5) overlaps.push([tabs[i].textContent, tabs[j].textContent]);
        }
      }
      return { overlaps, top: document.getElementById('tabs').getBoundingClientRect().top };
    })()`);
    assert.deepEqual(m.overlaps, [], 'no tab label is painted over another');
    assert.ok(m.top < 300, 'the strip is near the top of the console (was 633px down)');
  } finally { await wide.close(); }
});

test('30.6 the console header actions are one height (48px), and "Saved" is quiet', { skip: NO_CHROME }, async () => {
  const page = await pageAt(1280, 900);
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 1800);
    const m = await page.evaluate(`(() => {
      const h = (id) => Math.round(document.getElementById(id).getBoundingClientRect().height);
      const save = getComputedStyle(document.getElementById('save-button'));
      return { role: h('role-switch'), menu: h('view-menu'), save: h('save-button'), saveBg: save.backgroundColor, saveBorder: save.borderTopStyle };
    })()`);
    assert.equal(m.role, 48, 'Staff view is the 31.0 button height');
    assert.equal(m.menu, 48, 'View menu is the 31.0 button height');
    assert.equal(m.save, 48, 'Save is the 31.0 button height');
    assert.equal(m.saveBorder, 'solid', '31.0 saved state is a solid cream disabled pill');
    assert.equal(m.saveBg, 'rgb(241, 235, 221)', 'saved pill is cream #F1EBDD, not deep green');
  } finally { await page.close(); }
});

test('30.7 the guest side drawer has a header, a close button, icons and a scrim', { skip: NO_CHROME }, async () => {
  const page = await pageAt(390, 844);
  try {
    await page.goto(server.origin + '/index.html?view=menu&lang=en', 1600);
    await page.evaluate(`document.querySelector('.r24-side-toggle').click()`);
    await page.waitFor(`!document.getElementById('r24-side').hidden`);
    const m = await page.evaluate(`(() => {
      const nav = document.getElementById('r24-side');
      const head = nav.querySelector('.r24-side-head');
      const links = [...nav.querySelectorAll('a')];
      const scrim = getComputedStyle(document.body, '::after');
      return {
        title: head ? head.querySelector('strong').textContent.trim() : '',
        close: !!nav.querySelector('.r24-side-close'),
        icons: links.filter((a) => a.querySelector('svg')).length,
        links: links.length,
        scrim: scrim.content !== 'none' && scrim.content !== '',
        width: Math.round(nav.getBoundingClientRect().width),
      };
    })()`);
    assert.equal(m.title, 'Café Atlas', 'the drawer names the restaurant');
    assert.equal(m.close, true, 'there is a close button');
    assert.equal(m.icons, 4, 'every link carries an icon');
    assert.equal(m.links, 4);
    assert.equal(m.scrim, true, 'a scrim dims the page behind the drawer');
    assert.ok(m.width >= 320, 'the panel is 320px wide, was 300');
  } finally { await page.close(); }
});

test('30.8 the version pins agree', () => {
  const v = JSON.parse(read('version.json')).version;
  assert.equal(v, '31.1.0');
  assert.equal(JSON.parse(read('package.json')).version, '31.1.0');
  assert.match(read('sw.js'), /const VERSION = '31\.1\.0'/);
  assert.match(read('js/app.js'), /const VERSION = '31\.1\.0'/);
  assert.match(read('platform/api.js'), /const VERSION = '31\.1\.0'/);
});
