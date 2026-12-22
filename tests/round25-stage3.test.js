// Round 25, stage 3: the things the owner read as unfinished — a fact said
// twice, a floating cart over the search field, "line(s)", and a cart line
// whose stepper and price did not sit together.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser, sleep } = require('./helpers/browser.js');

const NO_CHROME = !chromeBinary();
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
const i18n = fs.readFileSync(path.join(__dirname, '..', 'js', 'i18n.js'), 'utf8');

test('round25 stage3: the floating cart shows with items and the plural is real', () => {
  assert.doesNotMatch(css, /@media \(max-width: 640px\) \{ body:not\(\.admin\) #cart-fab \{ display: none; \} \}/);
  assert.doesNotMatch(css, /body\[data-tab="orders"\]:not\(\.admin\) #cart-fab \{ display: none; \}/);
  // The cart's price-change notice is the one that was on screen; it takes a
  // real singular in every language instead of "(s)".
  assert.doesNotMatch(i18n, /daypartChanged:[^\n]*line\(s\)/, 'no "line(s)" in the price-change notice');
  assert.doesNotMatch(i18n, /daypartChanged:[^\n]*ligne\(s\)|daypartChanged:[^\n]*línea\(s\)/, 'and none in its translations');
  assert.match(i18n, /daypartChangedOne:/);
  assert.match(i18n, /offerToggle:/);
});

const seed = (lang) => `(() => {
  localStorage.setItem('menu.v1.lang', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(lang)} }));
  localStorage.setItem('menu.v1.cart', JSON.stringify({ schemaVersion: 1, value: { lines: [
    { key: 'a', itemId: 'tagine', qty: 1, choices: { size: 'normal' }, note: '' },
    { key: 'b', itemId: 'msemen', qty: 2, choices: {}, note: '' } ] } }));
  return 1; })()`;

for (const lang of ['en', 'ar']) {
  test('round25 stage3: one device line, no floating cart over the search, cart line reads in one row, ' + lang, async (t) => {
    if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
    const server = await startServer();
    const page = await openBrowser({ width: 390, height: 844 });
    try {
      await page.goto(server.origin + '/index.html?view=menu', 900);
      await page.evaluate(seed(lang));
      await page.goto(server.origin + '/index.html?view=menu', 2000);
      const fab = await page.evaluate(`(() => {
        const el = document.getElementById('cart-fab');
        const cs = getComputedStyle(el);
        return { display: cs.display, right: Math.round(el.getBoundingClientRect().right), vw: innerWidth }; })()`);
      assert.notEqual(fab.display, 'none', 'the floating cart shows with items on a phone (' + lang + ')');
      await page.evaluate(`(() => { document.querySelector('[data-tab="orders"]').click(); return 1; })()`);
      await sleep(900);
      const notes = await page.evaluate(`(() => {
        const a = document.getElementById('status-device-note').textContent.trim();
        const b = document.getElementById('sync-note').textContent.trim();
        return { a, b, fab: getComputedStyle(document.getElementById('cart-fab')).display }; })()`);
      assert.equal(notes.a, '', 'the device note stays quiet when the sync note states the fact');
      // The copy now names the console as well as the device (round 29 fixed
      // the note that said nothing was sent when the console on the same
      // device did receive the order), so the guard holds it to one line
      // rather than to the old 90-character wording.
      assert.ok(notes.b.length > 0 && notes.b.length < 200, 'one short line says it: ' + notes.b);
      assert.equal(notes.fab, 'none', 'and no floating cart on the orders screen');
      await page.evaluate(`(() => { document.getElementById('tab-order').click(); return 1; })()`);
      await sleep(900);
      const line = await page.waitFor(`(() => {
        const li = document.querySelector('#cart-lines li');
        if (!li) return null;
        const name = li.querySelector('.line-name');
        const nameBox = name.getBoundingClientRect();
        const liBox = li.getBoundingClientRect();
        const side = li.querySelector('.line-side');
        const sideBox = side.getBoundingClientRect();
        const stepper = side.querySelector('.stepper').getBoundingClientRect();
        const price = side.querySelector('strong').getBoundingClientRect();
        return { dir: document.documentElement.dir, vw: innerWidth,
          nameText: name.textContent.trim(), nameW: Math.round(nameBox.width), liW: Math.round(liBox.width),
          nameClipped: name.scrollWidth > name.clientWidth + 1,
          nameBottom: Math.round(nameBox.bottom), sideTop: Math.round(sideBox.top),
          stepperTop: Math.round(stepper.top), stepperBottom: Math.round(stepper.bottom),
          stepperStart: Math.round(stepper.left), stepperEnd: Math.round(stepper.right),
          priceStart: Math.round(price.left), priceEnd: Math.round(price.right),
          priceTop: Math.round(price.top), priceBottom: Math.round(price.bottom),
          sideLeft: Math.round(sideBox.left), sideRight: Math.round(sideBox.right) };
      })()`, 6000);
      assert.ok(line, 'a cart line rendered');
      assert.ok(!line.nameClipped, 'the dish name is never cut: ' + line.nameText + ' in ' + line.nameW + 'px');
      if (line.vw <= 640) {
        // Phone: name owns its line, the controls take the row beneath.
        assert.ok(line.nameW >= line.liW * 0.6, 'the name has the row width: ' + line.nameW + ' of ' + line.liW);
        assert.ok(line.sideTop >= line.nameBottom - 2, 'the controls sit under the name: ' + line.sideTop + ' vs ' + line.nameBottom);
        // In RTL the start edge is the right one: the stepper sits there and the
        // price takes the far edge.
        const startGap = line.dir === 'rtl' ? Math.abs(line.stepperEnd - line.sideRight) : Math.abs(line.stepperStart - line.sideLeft);
        const endGap = line.dir === 'rtl' ? Math.abs(line.priceStart - line.sideLeft) : Math.abs(line.priceEnd - line.sideRight);
        assert.ok(startGap < 24, 'the stepper starts at the start edge: ' + startGap);
        assert.ok(endGap < 24, 'the price ends at the end edge: ' + endGap);
      } else {
        assert.ok(line.stepperTop < line.priceBottom && line.priceTop < line.stepperBottom,
          'on desktop the controls share the name line');
      }
    } finally { await page.close(); await server.close(); }
  });
}

// The desktop branch above only runs off a phone, so the assertion it holds
// was never exercised. This case makes it real: at 1280 the drawer is still
// 480px wide and the media query at 900 puts the controls back on the name's
// line. The name still may not be cut, and it keeps most of the row.
test('round25 stage3: on desktop the controls share the name line, name not cut', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 1280, height: 900 });
  try {
    await page.goto(server.origin + '/index.html?view=menu', 900);
    await page.evaluate(seed('en'));
    await page.goto(server.origin + '/index.html?view=menu', 2000);
    await page.evaluate(`(() => { document.getElementById('tab-order').click(); return 1; })()`);
    await sleep(900);
    const line = await page.waitFor(`(() => {
      const li = document.querySelector('#cart-lines li');
      if (!li) return null;
      const nameEl = li.querySelector('.line-name');
      const name = nameEl.getBoundingClientRect();
      const liBox = li.getBoundingClientRect();
      const side = li.querySelector('.line-side');
      const sideBox = side.getBoundingClientRect();
      const stepper = side.querySelector('.stepper').getBoundingClientRect();
      const price = side.querySelector('strong').getBoundingClientRect();
      return { vw: innerWidth, nameText: nameEl.textContent.trim(),
        nameW: Math.round(name.width), liW: Math.round(liBox.width),
        nameClipped: nameEl.scrollWidth > nameEl.clientWidth + 1,
        nameTop: Math.round(name.top), nameBottom: Math.round(name.bottom),
        nameRight: Math.round(name.right), sideLeft: Math.round(sideBox.left),
        sideTop: Math.round(sideBox.top),
        stepperTop: Math.round(stepper.top), stepperBottom: Math.round(stepper.bottom),
        priceTop: Math.round(price.top), priceBottom: Math.round(price.bottom) };
    })()`, 6000);
    assert.ok(line, 'a cart line rendered at 1280');
    assert.ok(line.vw > 640, 'the desktop case really is off a phone: ' + line.vw);
    assert.ok(!line.nameClipped, 'the dish name is never cut: ' + line.nameText + ' in ' + line.nameW + 'px');
    assert.ok(line.nameW > 120, 'the name still has room: ' + line.nameW + 'px');
    assert.ok(line.nameRight <= line.sideLeft + 2, 'the name and the controls do not overlap');
    assert.ok(line.stepperTop < line.priceBottom && line.priceTop < line.stepperBottom,
      'the stepper and the price share one line');
    assert.ok(line.sideTop < line.nameBottom,
      'and the controls share the name line: ' + line.sideTop + ' vs ' + line.nameBottom);
  } finally { await page.close(); await server.close(); }
});
