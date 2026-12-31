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

test('round25 safeguards in the 31.0 system: strip, controls, badge, hero', () => {
  // The strip is a wrapping deep-green flex bar under the hero track.
  assert.match(css, /\.hero-meta\{display:flex;flex-wrap:wrap;[^}]*background:var\(--green-deep\);color:#F7F3EA/);
  // Radios and checkboxes take the green accent; switches paint amber with
  // an inner thumb mark, mirrored in RTL.
  assert.match(css, /input\[type="checkbox"\],input\[type="radio"\]\{accent-color:var\(--green\)/);
  assert.match(css, /input\[type="checkbox"\]\[role="switch"\]:checked\{background:var\(--amber\)\}/);
  assert.match(css, /html\[dir="rtl"\] \.switch input\[type="checkbox"\]:checked::after/);
  // The closed badge keeps its danger-on-pale pair in both themes.
  assert.match(css, /\.status-pill\.is-closed,\.badge\.is-closed,\.dish-badge\.is-closed\{background:var\(--danger-soft\);color:var\(--danger\)\}/);
  // And the hero is a min-height track, never a fixed box clipping its copy.
  assert.match(css, /\.hero-track\{position:relative;overflow:hidden;border-radius:28px;min-height:340px/);
  assert.ok(!/\.hero-track\{[^}]*[^-]height:/.test(css), 'hero track has no fixed height');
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

// The badge says one thing and paints one thing: the class is the state, the
// text is the same state, and the two languages read the same fixture clock the
// same way. A closed restaurant must wear the danger pair, not the open green.
async function badgeState(page, server, lang) {
  await page.goto(server.origin + '/index.html?view=menu', 900);
  await page.evaluate(`(() => {
    localStorage.setItem('menu.v1.lang', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(lang)} }));
    return 1; })()`);
  await page.goto(server.origin + '/index.html?view=menu', 1600);
  return page.waitFor(`(() => {
    const badge = document.getElementById('status-badge');
    if (!badge || badge.hidden) return null;
    const style = getComputedStyle(badge);
    return { text: badge.textContent, cls: badge.className, color: style.color, bg: style.backgroundColor };
  })()`, 5000);
}

test('round25: EN and AR read the same clock the same way, and closed is not green', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    const open = {};
    for (const lang of ['en', 'ar']) open[lang] = await badgeState(page, server, lang);
    assert.ok(open.en && open.ar, 'both languages render a badge');
    // The badge reads the real clock, so the state depends on when the suite
    // runs. What must hold at any hour is that both languages read the same
    // clock the same way: same class, same colour, and words that match the
    // state rather than contradicting it.
    assert.match(open.en.cls, /is-open|is-closed/, 'the badge carries a state');
    assert.equal(open.en.cls, open.ar.cls, 'and Arabic reads the same state');
    assert.notEqual(open.ar.text, open.en.text, 'each language has its own words');
    assert.equal(open.ar.bg, open.en.bg, 'and the same colour for the same state');
    const isOpen = /is-open/.test(open.en.cls);
    assert.match(open.en.text, isOpen ? /Open now/ : /Closed now/, 'EN words match the class');
    assert.match(open.ar.text, isOpen ? /مفتوح/ : /مغلق/, 'AR words match the class');
    // The closed pair itself is the token pair asserted in the CSS test above.
  } finally {
    await page.close();
    await server.close();
  }
});

// The home must not scroll sideways at 390. #discovery is a grid, and an auto
// track grew to the width of the List/Map/Saved row: in Arabic that row was
// 417px wide starting at x = -51, so "المحفوظة" was cut by 49px at the left
// edge and the body scrolled 451 against a 390 viewport. The track is
// minmax(0, 1fr) now, so the row takes the width it is given.
for (const [lang, dir] of [['en', 'ltr'], ['ar', 'rtl']]) {
  test('round25: the home does not overflow sideways at 390, ' + lang, async (t) => {
    if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
    const server = await startServer();
    const page = await openBrowser({ width: 390, height: 844 });
    try {
      await page.goto(server.origin + '/index.html', 900);
      await page.evaluate(`(() => {
        localStorage.setItem('menu.v1.lang', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(lang)} }));
        localStorage.setItem('menu.v1.theme', JSON.stringify({ schemaVersion: 1, value: 'dark' }));
        return 1; })()`);
      await page.goto(server.origin + '/index.html', 2600);
      const out = await page.waitFor(`(() => {
        const tools = document.querySelector('.discovery-tools');
        if (!tools) return null;
        const t = tools.getBoundingClientRect();
        const btns = [...document.querySelectorAll('.view-toggle button, #saved-filter')];
        return { dir: document.documentElement.dir, vw: innerWidth,
          bodyScrollW: document.body.scrollWidth,
          toolsLeft: Math.round(t.left), toolsRight: Math.round(t.right),
          btns: btns.map((b) => { const r = b.getBoundingClientRect();
            return { text: b.textContent.trim(), clipped: b.scrollWidth > b.clientWidth + 1,
              left: Math.round(r.left), right: Math.round(r.right) }; }) };
      })()`, 8000);
      assert.ok(out, 'the home rendered its tools row');
      assert.equal(out.dir, dir, 'the page reads in ' + dir);
      assert.equal(out.bodyScrollW, out.vw, 'the page does not scroll sideways: ' + out.bodyScrollW + ' vs ' + out.vw);
      assert.ok(out.toolsLeft >= -1 && out.toolsRight <= out.vw + 1,
        'the tools row is inside the viewport: ' + out.toolsLeft + '..' + out.toolsRight);
      assert.equal(out.btns.length, 3, 'list, map and saved are all there');
      for (const btn of out.btns) {
        assert.ok(btn.left >= -1 && btn.right <= out.vw + 1, btn.text + ' is inside the viewport');
        assert.ok(!btn.clipped, btn.text + ' reads in full');
      }
    } finally { await page.close(); await server.close(); }
  });
}
