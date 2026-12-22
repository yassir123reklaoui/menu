// Round 26 (Instinct): the owner-approved 26.0 system has to be the palette the
// app actually computes, not only the one written in the sheet. The 26.0 token
// blocks were written as `html body` / `html[data-theme] body`, which lose on
// specificity to the older `body:not(.admin)` and
// `html[data-theme="light"] body:not(.admin)` rules, so the shipped colours
// were still cream/brown. These tests read computed values in a browser, plus
// the rail's one-line labels, the RTL masks, and the auth header's contrast.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const css = read('styles.css');
const NO_CHROME = !chromeBinary();

const LIGHT = { bg: '#faf5ea', card: '#fffdf7', accent: '#0a4d36', gold: '#b98a2f', ink: '#0c2b21' };
const DARK = { bg: '#070707', card: '#161513', accent: '#d9b45c', ink: '#f5edd8' };

async function pageWith(width, height, theme) {
  const page = await openBrowser({ width, height });
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try{localStorage.setItem('menu.v1.theme', JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`,
  });
  return page;
}

const tokens = `(() => {
  const cs = getComputedStyle(document.body);
  const g = (name) => cs.getPropertyValue(name).trim();
  return { bg: g('--bg'), card: g('--card'), accent: g('--accent'), gold: g('--gold'), ink: g('--ink') };
})()`;

test('26.1: the approved palette is declared at the selectors that win', () => {
  const layer = css.slice(css.indexOf('26.1 — Round 26 (Instinct)'));
  assert.ok(layer.length > 2000, 'the 26.1 layer is in styles.css');
  assert.match(layer, /html\[data-theme="light"\] body:not\(\.admin\)/);
  assert.match(layer, /html\[data-theme="dark"\] body:not\(\.admin\)/);
  assert.match(layer, /body\.admin/);
  // the legacy aliases follow the approved palette instead of the cream set
  assert.match(layer, /--own-cream: #faf5ea/);
  assert.match(layer, /--muse-card: #fffdf7/);
  // the rail's two-line clamp and the tile's box outline are gone
  assert.match(layer, /\.rail-label \{[^}]*white-space: nowrap/);
  assert.match(layer, /\.rail-tile\[aria-pressed="true"\] \{\s*background: transparent; box-shadow: none;/);
});

test('26.1: guest home computes emerald/ivory/gold in light and black/gold in dark', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const [theme, want] of [['light', LIGHT], ['dark', DARK]]) {
      const page = await pageWith(390, 844, theme);
      try {
        await page.goto(server.origin + '/?lang=en', 1700);
        const got = await page.waitFor(tokens, 6000);
        for (const key of Object.keys(want)) {
          assert.equal(got[key], want[key], `${theme} --${key} is the approved value`);
        }
        const overflow = await page.evaluate(`document.documentElement.scrollWidth - window.innerWidth`);
        assert.ok(overflow <= 0, `${theme}: no horizontal overflow, got ${overflow}`);
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1: the owner console wears the same tokens as the guest app', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const [theme, want] of [['light', LIGHT], ['dark', DARK]]) {
      const page = await pageWith(1280, 900, theme);
      try {
        await page.goto(server.origin + '/admin.html?lang=en', 2400);
        const got = await page.waitFor(tokens, 6000);
        for (const key of Object.keys(want)) {
          assert.equal(got[key], want[key], `console ${theme} --${key} is the approved value`);
        }
        const head = await page.evaluate(`(() => {
          const h = document.getElementById('console-title');
          return h ? getComputedStyle(h).fontFamily : '';
        })()`);
        assert.match(head, /Iowan|Palatino|Georgia/, 'console headings use the serif display stack');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1: category labels stay on one line and the rail does not widen the page', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const lang of ['en', 'ar']) {
      const page = await pageWith(390, 844, 'light');
      try {
        await page.goto(server.origin + '/?lang=' + lang, 1700);
        await page.evaluate(`document.querySelector('[data-tab="menu"]').click()`);
        const rail = await page.waitFor(`(() => {
          const label = Array.from(document.querySelectorAll('.rail-label'))
            .find((node) => node.textContent.trim().length > 3);
          const tile = label ? label.closest('.rail-tile') : null;
          if (!label || !tile) return null;
          const style = getComputedStyle(label);
          const box = label.getBoundingClientRect();
          return {
            whiteSpace: style.whiteSpace,
            height: box.height,
            lineHeight: parseFloat(style.lineHeight),
            label: label.textContent.trim(),
            tileRadius: getComputedStyle(tile).borderRadius,
            tileShadow: getComputedStyle(tile).boxShadow,
            overflow: document.documentElement.scrollWidth - window.innerWidth,
          };
        })()`, 6000);
        assert.ok(rail, lang + ': the rail rendered');
        assert.equal(rail.whiteSpace, 'nowrap', lang + ': labels do not wrap');
        assert.ok(rail.height <= rail.lineHeight * 1.6,
          lang + ': "' + rail.label + '" is one line, got ' + rail.height + 'px over ' + rail.lineHeight + 'px line');
        assert.equal(rail.tileShadow, 'none', lang + ': no box outline around the selected tile');
        assert.ok(rail.overflow <= 0, lang + ': rail does not widen the page, got ' + rail.overflow);
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1: the discovery photo fades on its inline side in Arabic, not across the title', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const [lang, dir] of [['en', 'ltr'], ['ar', 'rtl']]) {
      const page = await pageWith(390, 844, 'light');
      try {
        await page.goto(server.origin + '/?lang=' + lang, 1700);
        const hero = await page.waitFor(`(() => {
          const photo = document.querySelector('.discovery-hero-photo');
          const title = document.getElementById('discovery-title');
          if (!photo || !title) return null;
          const cs = getComputedStyle(photo);
          const mask = cs.maskImage && cs.maskImage !== 'none' ? cs.maskImage : cs.webkitMaskImage;
          const p = photo.getBoundingClientRect();
          const t = title.getBoundingClientRect();
          return {
            dir: document.documentElement.dir,
            mask: String(mask || ''),
            photoLeft: Math.round(p.left),
            photoRight: Math.round(p.right),
            titleLeft: Math.round(t.left),
            titleRight: Math.round(t.right),
            vw: window.innerWidth,
          };
        })()`, 6000);
        assert.ok(hero, lang + ': hero rendered');
        assert.equal(hero.dir, dir, lang + ': direction');
        assert.match(hero.mask, /linear-gradient/, lang + ': the photo carries a fade');
        if (dir === 'rtl') {
          // the photo sits on the left in RTL; the fade runs 90deg, i.e. opaque
          // at the outer edge and transparent toward the copy on its right
          assert.match(hero.mask, /90deg/, 'RTL fade runs toward the inline start');
          assert.ok(!/270deg/.test(hero.mask), 'RTL no longer uses the LTR fade direction');
          assert.ok(hero.photoLeft < hero.vw / 2, 'RTL photo is on the left');
          assert.ok(hero.titleRight > hero.vw / 2, 'RTL copy is on the right');
        }
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1: the auth header is serif with a scrim behind the title, in both themes', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const theme of ['light', 'dark']) {
      const page = await pageWith(390, 844, theme);
      try {
        await page.goto(server.origin + '/admin.html?lang=en', 2400);
        await page.evaluate(`document.getElementById('tab-platform').click()`);
        const auth = await page.waitFor(`(() => {
          const card = document.querySelector('.auth-card');
          if (!card) return null;
          const title = card.querySelector('.auth-title');
          const hero = card.querySelector('.auth-hero');
          const waves = card.querySelector('.auth-waves');
          if (!title || !hero) return null;
          return {
            titleFont: getComputedStyle(title).fontFamily,
            scrim: getComputedStyle(hero, '::before').backgroundImage,
            waves: waves ? parseFloat(getComputedStyle(waves).opacity) : 1,
          };
        })()`, 6000);
        assert.ok(auth, theme + ': the platform card is reachable from the console');
        assert.match(auth.titleFont, /Iowan|Palatino|Georgia/, theme + ': serif display title');
        assert.match(auth.scrim, /linear-gradient/, theme + ': a scrim sits under the title');
        assert.ok(auth.waves < 1, theme + ': the waves are toned down behind the copy');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1: dark is matte black and gold, not deep-emerald dark, on guest and console', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const emerald = ['rgb(10, 77, 54)', 'rgb(6, 54, 38)', 'rgb(13, 110, 76)', '#0a4d36', '#063626'];
  try {
    for (const [width, height, where] of [[390, 844, 'guest'], [1280, 900, 'guest'], [390, 844, 'console'], [1280, 900, 'console']]) {
      const page = await pageWith(width, height, 'dark');
      try {
        const url = where === 'guest' ? '/?lang=en' : '/admin.html?lang=en';
        await page.goto(server.origin + url, where === 'guest' ? 1800 : 2400);
        const got = await page.waitFor(`(() => {
          const cs = getComputedStyle(document.body);
          const g = (name) => cs.getPropertyValue(name).trim();
          const bg = getComputedStyle(document.body).backgroundColor;
          const html = getComputedStyle(document.documentElement).backgroundColor;
          const bar = document.getElementById('tabbar');
          const centre = document.querySelector('.tabbar-center-btn');
          return {
            bg: g('--bg'), card: g('--card'), accent: g('--accent'), ink: g('--ink'), emerald: g('--emerald'),
            bodyBg: bg, htmlBg: html,
            barBg: bar ? getComputedStyle(bar).backgroundColor : '',
            centreBg: centre ? (getComputedStyle(centre).backgroundImage || getComputedStyle(centre).backgroundColor) : '',
          };
        })()`, 6000);
        const label = where + ' at ' + width;
        assert.equal(got.bg, '#070707', label + ': matte black ground');
        assert.equal(got.card, '#161513', label + ': charcoal cards');
        assert.equal(got.accent, '#d9b45c', label + ': gold accent');
        assert.equal(got.ink, '#f5edd8', label + ': cream text');
        assert.equal(got.htmlBg, 'rgb(7, 7, 7)', label + ': the page ground is black');
        for (const value of [got.bodyBg, got.barBg, got.centreBg, got.emerald]) {
          for (const banned of emerald) {
            assert.ok(!String(value).includes(banned), label + ': no deep-emerald dark surface (' + banned + ' in ' + value + ')');
          }
        }
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1: the five-label pill nav fits at 390 in EN, FR, ES and AR', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const lang of ['en', 'fr', 'es', 'ar']) {
      const page = await pageWith(390, 844, 'light');
      try {
        await page.goto(server.origin + '/?lang=' + lang, 1700);
        const nav = await page.waitFor(`(() => {
          const bar = document.getElementById('tabbar');
          if (!bar) return null;
          const items = Array.from(bar.querySelectorAll('.tabbar-item, .tabbar-center'));
          const rows = items.map((el) => {
            const label = el.querySelector('.tabbar-center-label') || el.querySelector('span:last-child');
            const box = label ? label.getBoundingClientRect() : null;
            return {
              text: label ? label.textContent.trim() : '',
              left: box ? box.left : 0, right: box ? box.right : 0,
              scrollW: label ? label.scrollWidth : 0, clientW: label ? label.clientWidth : 0,
            };
          }).filter((row) => row.text);
          const overlaps = [];
          for (let i = 0; i < rows.length; i += 1) {
            for (let j = i + 1; j < rows.length; j += 1) {
              if (rows[i].right > rows[j].left + 0.5 && rows[j].right > rows[i].left + 0.5) {
                overlaps.push(rows[i].text + ' / ' + rows[j].text);
              }
            }
          }
          const clipped = rows.filter((row) => row.scrollW > row.clientW + 1).map((row) => row.text);
          return { overlaps, clipped, labels: rows.map((row) => row.text) };
        })()`, 6000);
        assert.ok(nav, lang + ': the pill nav rendered');
        assert.equal(nav.labels.length, 5, lang + ': five labels');
        assert.deepEqual(nav.overlaps, [], lang + ': no two labels overlap');
        assert.deepEqual(nav.clipped, [], lang + ': no label is cut mid-word');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1: the floating pill nav is emerald in light and black in dark, on the home too', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const [theme, want] of [['light', /rgb\(10, 77, 54\)/], ['dark', /rgb\(23, 20, 16\)|rgb\(10, 9, 8\)/]]) {
      const page = await pageWith(390, 844, theme);
      try {
        await page.goto(server.origin + '/?lang=fr', 1700);
        const bar = await page.waitFor(`(() => {
          const el = document.getElementById('tabbar');
          if (!el) return null;
          return { background: getComputedStyle(el).backgroundImage, isHome: document.body.classList.contains('is-home') };
        })()`, 6000);
        assert.ok(bar, theme + ': the pill nav rendered');
        assert.equal(bar.isHome, true, theme + ': this is the discovery page, where the old cream rule lived');
        assert.match(bar.background, want, theme + ': the pill keeps its system colour on the home');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test("26.1b: a dish badge never runs under the favourite star at 390", async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const theme of ['light', 'dark']) {
      for (const lang of ['en', 'fr', 'es', 'ar']) {
        const page = await pageWith(390, 844, theme);
        try {
          await page.goto(server.origin + '/?lang=' + lang, 1700);
          await page.evaluate(`document.querySelector('[data-tab="menu"]').click()`);
          await new Promise((r) => setTimeout(r, 900));
          const rows = await page.evaluate(`(() => {
            const out = [];
            for (const card of document.querySelectorAll('.special-card, #menu .item')) {
              const b = card.querySelector('.dish-badges .dish-badge');
              const f = card.querySelector('.fav-btn');
              if (!b || !f) continue;
              const rb = b.getBoundingClientRect(), rf = f.getBoundingClientRect();
              const overlap = !(rb.right <= rf.left || rb.left >= rf.right || rb.bottom <= rf.top || rb.top >= rf.bottom);
              out.push({ text: b.textContent.trim(), overlap, clipped: b.scrollWidth > b.clientWidth + 1 });
            }
            return out;
          })()`);
          assert.ok(rows.length > 0, theme + '/' + lang + ': badges rendered');
          for (const row of rows) {
            assert.equal(row.overlap, false, theme + '/' + lang + ': "' + row.text + '" must not sit under the star');
            assert.equal(row.clipped, false, theme + '/' + lang + ': "' + row.text + '" must not be clipped');
          }
        } finally { await page.close(); }
      }
    }
  } finally { await server.close(); }
});
