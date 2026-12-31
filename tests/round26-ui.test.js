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

const LIGHT = { bg: '#F7F3EA', card: '#FFFFFF', accent: '#173B2A', gold: '#E3A82B', ink: '#14231B' };
const DARK = { bg: '#0D1712', card: '#16241C', accent: '#7FB894', ink: '#F3EFE3' };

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

test('31.0: the approved palette is declared once, at the token selectors that win', () => {
  assert.match(css, /Menu 31\.0 — complete redesign, one consolidated system/);
  assert.match(css, /:root\{\s*--bg:#F7F3EA; --card:#FFFFFF; --cream:#F1EBDD; --inset:#FBF8F1;\s*--green:#173B2A; --green-2:#1F4D37; --green-deep:#0F2B1E;\s*--amber:#E3A82B;/);
  assert.match(css, /html\[data-theme="dark"\]\{\s*--bg:#0D1712; --card:#16241C;/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)\{\s*html:not\(\[data-theme="light"\]\)\{\s*--bg:#0D1712/);
  // the legacy aliases follow the 31.0 palette, not the old cream set
  assert.match(css, /--accent:var\(--green\); --accent-deep:var\(--green-deep\);/);
  assert.match(css, /--gold:var\(--amber\); --gold-ink:var\(--amber-ink\);/);
  assert.match(css, /--emerald:var\(--green\);/);
  // rail labels centre and may wrap inside their pill; the chosen tile is
  // deep green with no box outline
  assert.match(css, /\.rail-tile \.rail-label\{white-space:normal;text-align:center/);
  assert.match(css, /\.rail-tile\[aria-pressed="true"\][^{]*\{\s*background:var\(--green\);border-color:var\(--green\);color:#fff\}/);
});

test('31.0: guest home computes ivory/deep-green/amber in light and green-black in dark', async (t) => {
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

test('31.0: the owner console wears the same tokens as the guest app', async (t) => {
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
        assert.ok(!/Iowan|Palatino|Georgia/.test(head), 'console headings use the sans stack, not a serif');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('31.0: category labels centre in their pill and the rail does not widen the page', async (t) => {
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
        assert.equal(rail.whiteSpace, 'normal', lang + ': 31.0 labels centre and may wrap in the pill');
        assert.ok(rail.height <= rail.lineHeight * 2.6,
          lang + ': "' + rail.label + '" is at most two lines, got ' + rail.height + 'px over ' + rail.lineHeight + 'px line');
        assert.equal(rail.tileShadow, 'none', lang + ': no box outline around the selected tile');
        assert.ok(rail.overflow <= 0, lang + ': rail does not widen the page, got ' + rail.overflow);
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('31.0: the discovery scrim gradients over the photo, copy at the inline start', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const [lang, dir] of [['en', 'ltr'], ['ar', 'rtl']]) {
      const page = await pageWith(390, 844, 'light');
      try {
        await page.goto(server.origin + '/?lang=' + lang, 1700);
        const hero = await page.waitFor(`(() => {
          const head = document.querySelector('.discovery-head');
          const title = document.getElementById('discovery-title');
          if (!head || !title) return null;
          const t = title.getBoundingClientRect();
          return {
            dir: document.documentElement.dir,
            scrim: getComputedStyle(head, '::after').backgroundImage,
            spark: getComputedStyle(head.querySelector('.discovery-spark')).display,
            titleLeft: Math.round(t.left),
            titleRight: Math.round(t.right),
            vw: window.innerWidth,
          };
        })()`, 6000);
        assert.ok(hero, lang + ': hero rendered');
        assert.equal(hero.dir, dir, lang + ': direction');
        assert.match(hero.scrim, /linear-gradient\(100deg/, lang + ': the deep-green scrim sits over the photo');
        assert.equal(hero.spark, 'none', lang + ': no spark decoration in 31.0');
        if (dir === 'rtl') {
          assert.ok(hero.titleRight > hero.vw / 2, 'RTL copy sits at the inline start (right)');
        } else {
          assert.ok(hero.titleLeft < hero.vw / 2, 'LTR copy sits at the inline start (left)');
        }
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('31.0: the auth header is a quiet sans card with unpainted waves, in both themes', async (t) => {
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
            heroBg: getComputedStyle(hero).backgroundImage,
            wavesDisplay: waves ? getComputedStyle(waves).display : 'none',
          };
        })()`, 6000);
        assert.ok(auth, theme + ': the platform card is reachable from the console');
        assert.ok(!/Iowan|Palatino|Georgia/.test(auth.titleFont), theme + ': sans display title');
        assert.equal(auth.heroBg, 'none', theme + ': no scrim/gradient behind the title in 31.0');
        assert.equal(auth.wavesDisplay, 'none', theme + ': the waves are not painted');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('31.0: dark is deep green-black #0D1712, not the old emerald/black sets, on guest and console', async (t) => {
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
        assert.equal(got.bg, '#0D1712', label + ': deep green-black ground');
        assert.equal(got.card, '#16241C', label + ': deep green cards');
        assert.equal(got.accent, '#7FB894', label + ': dark accent');
        assert.equal(got.ink, '#F3EFE3', label + ': text');
        assert.equal(got.htmlBg, 'rgb(13, 23, 18)', label + ': the page ground is #0D1712');
        for (const value of [got.bodyBg, got.barBg, got.centreBg, got.emerald]) {
          for (const banned of emerald) {
            assert.ok(!String(value).includes(banned), label + ': no deep-emerald dark surface (' + banned + ' in ' + value + ')');
          }
        }
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('31.0: the five-label bottom nav fits at 390 in EN, FR, ES and AR', async (t) => {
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

test('31.0: the bottom nav is a quiet solid bar in both themes, on the home too', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const [theme, want] of [['light', /none/], ['dark', /none/]]) {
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

test("31.0: a dish badge never runs under the favourite star at 390", async (t) => {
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
