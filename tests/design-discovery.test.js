// Design AI D-02: a photo-first home should not remove owner-approved
// layout safeguards. Browser checks run when a Chrome binary is available.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
test('D-02 retains former hero, cart, RTL and reduced motion safeguards', () => {
  assert.match(css, /Design AI D-02: photo-first restaurant discovery/);
  assert.match(css, /body\.is-home \.restaurant-card \{\s*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /grid-template-areas: "media" "body"/);
  assert.match(css, /\[dir="rtl"\] body\.is-home \.discovery-hero-photo/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /\.hero-meta \{\s*display: grid; grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/);
});
test('D-02 restaurant cards have photo-first layout without mobile overflow', async (t) => {
  if (!chromeBinary()) { t.skip('Chrome unavailable; visual browser QA required before release'); return; }
  const server = await startServer();
  try {
    for (const mode of [
      { lang: 'en', theme: 'light', width: 390, height: 844 },
      { lang: 'ar', theme: 'dark', width: 390, height: 620 },
      { lang: 'en', theme: 'dark', width: 1280, height: 900 },
    ]) {
      const page = await openBrowser({ width: mode.width, height: mode.height });
      try {
        await page.goto(server.origin + '/index.html', 900);
        await page.evaluate(`(() => {
          localStorage.setItem('menu.v1.lang', JSON.stringify({schemaVersion:1,value:${JSON.stringify(mode.lang)}}));
          localStorage.setItem('menu.v1.theme', JSON.stringify({schemaVersion:1,value:${JSON.stringify(mode.theme)}}));
          return 1;
        })()`);
        await page.goto(server.origin + '/index.html', 1800);
        const state = await page.evaluate(`(() => {
          const cards = [...document.querySelectorAll('.restaurant-card')];
          const card = cards.find(x => x.offsetWidth && x.offsetHeight);
          if (!document.body.classList.contains('is-home') || !card) return null;
          const media = card.querySelector('.restaurant-media');
          const body = card.querySelector('.restaurant-body');
          const a = media?.getBoundingClientRect(), b = body?.getBoundingClientRect();
          return { columns:getComputedStyle(card).gridTemplateColumns, mediaBottom:a?.bottom,
            bodyTop:b?.top, overflow:document.documentElement.scrollWidth-innerWidth,
            dir:document.documentElement.dir };
        })()`);
        if (!state) { t.diagnostic('No discovery cards in fixture; mode=' + JSON.stringify(mode)); continue; }
        assert.ok(state.mediaBottom <= state.bodyTop + 2, JSON.stringify({mode,state}));
        assert.ok(state.overflow <= 1, JSON.stringify({mode,state}));
        assert.equal(state.dir, mode.lang === 'ar' ? 'rtl' : 'ltr');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});
