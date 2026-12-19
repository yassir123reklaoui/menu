// Round 25: the owner-approved round-23.1 design is the floor, and round 24
// replaced it. These tests hold the pieces the owner had already accepted and
// the geometry he checks with his own eyes: the CTA inside the hero card, and
// the strip plus every chip above the floating nav, at 390x844 and 390x620, in
// English and Arabic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser, sleep } = require('./helpers/browser.js');

const NO_CHROME = !chromeBinary();
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');

test('round25: the round-23.1 fixes round 24 deleted are back', () => {
  // The strip is a six-column grid, so it cannot wrap and push the chips down.
  assert.match(css, /\.hero-meta \{\s*display: grid; grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/);
  // Radios and checkboxes are drawn from the tokens with an inner mark.
  assert.match(css, /body:not\(\.admin\) input\[type="radio"\][\s\S]{0,400}?::after/);
  // The closed badge keeps its red-on-pale light-mode pair.
  assert.match(css, /html\[data-theme="light"\] body:not\(\.admin\) \.hero-meta \.badge\.is-closed/);
  // And the hero is never a fixed box that clips its own copy.
  assert.match(css, /@media \(min-height: 701px\)[\s\S]{0,400}?\.hero-track \{ height: auto;/);
});

async function geometry(page, server, lang) {
  await page.goto(server.origin + '/index.html?view=menu', 900);
  await page.evaluate(`(() => {
    localStorage.setItem('menu.v1.lang', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(lang)} }));
    localStorage.setItem('menu.v1.theme', JSON.stringify({ schemaVersion: 1, value: 'light' }));
    return 1; })()`);
  await page.goto(server.origin + '/index.html?view=menu', 1800);
  return page.waitFor(`(() => {
    const hero = document.querySelector('.hero-track');
    const cta = document.getElementById('hero-cta');
    const strip = document.querySelector('.hero-meta');
    const nav = document.getElementById('tabbar');
    if (!hero || !cta || !strip || !nav) return null;
    const box = (el) => el.getBoundingClientRect();
    const h = box(hero), c = box(cta), s = box(strip), n = box(nav);
    if (!h.height || !c.height || !s.height) return null;
    return { ctaBottom: Math.round(c.bottom), trackBottom: Math.round(h.bottom),
      stripBottom: Math.round(s.bottom), navTop: Math.round(n.top),
      chips: [...document.querySelectorAll('.hero-meta > *')].filter((el) => !el.hidden)
        .map((el) => Math.round(el.getBoundingClientRect().bottom)),
      vh: window.innerHeight };
  })()`, 6000);
}

for (const height of [844, 620]) {
  test('round25: hero copy and the strip clear the nav at 390x' + height, async (t) => {
    if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
    const server = await startServer();
    const page = await openBrowser({ width: 390, height });
    try {
      for (const lang of ['en', 'ar']) {
        const g = await geometry(page, server, lang);
        assert.ok(g, lang + ' rendered');
        assert.ok(g.ctaBottom <= g.trackBottom + 1,
          lang + ' at ' + height + ': the CTA is inside the hero card (' + g.ctaBottom + ' vs ' + g.trackBottom + ')');
        assert.ok(g.stripBottom <= g.navTop, lang + ' at ' + height + ': the strip clears the floating nav');
        for (const bottom of g.chips) {
          assert.ok(bottom <= g.navTop, lang + ' at ' + height + ': every chip is above the nav');
        }
      }
    } finally {
      await page.close();
      await server.close();
    }
  });
}
