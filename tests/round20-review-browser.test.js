// Round-20 review fixes, proven in a real browser.
//
// The review found surfaces that were right in the DOM and wrong on screen:
// a card in the page but hidden behind the discovery home, a progress bar
// drawn at zero under "ready", an unstyled email field, a checkbox stretched
// across the card. jsdom cannot see any of that, so these tests drive headless
// Chrome at 390x844 and 1280x900 and assert what a person actually sees.
//
// They skip when no Chrome binary is installed: the app itself has no browser
// dependency, and the node tests beside this file cover the rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');
const notify = require('../platform/notify.js');

const NO_CHROME = !chromeBinary();

function skipWithoutChrome(t) {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return true; }
  return false;
}

async function seedReadyOrder(server, id, table) {
  const created = await server.api.handle({ method: 'POST', path: '/api/restaurants/cafe-atlas/orders',
    body: { id, table, lines: [{ itemId: 'tagine', qty: 2 }] }, headers: {} });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const signed = await server.api.handle({ method: 'POST', path: '/api/sessions',
    body: { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' }, headers: {} });
  const auth = { authorization: 'Bearer ' + signed.body.token };
  for (const status of ['preparing', 'ready']) {
    const moved = await server.api.handle({ method: 'PATCH', path: '/api/orders/' + id, body: { status }, headers: auth });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
  }
}

// Point the page at the local platform and set the language, from the origin
// the page will run on (localStorage is per origin).
async function configure(page, server, lang) {
  await page.goto(server.origin + '/index.html?view=menu', 900);
  await page.evaluate(`(() => {
    localStorage.setItem('menu.v1.platformUrl', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(server.origin)} }));
    localStorage.setItem('menu.v1.lang', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(lang)} }));
    return 1;
  })()`);
}

const CARD_STATE = `(() => {
  const card = document.getElementById('tracking-queue');
  if (!card || card.hidden) return null;
  const rect = card.getBoundingClientRect();
  if (!rect.height) return null;
  return { body: document.body.className, top: Math.round(rect.top), bottom: Math.round(rect.bottom),
    height: Math.round(rect.height), text: card.innerText.replace(/\\s+/g, ' ').trim(),
    viewport: window.innerHeight, cardClass: card.className };
})()`;

test('review-01: the push deep link lands on the card, in EN and AR', async (t) => {
  if (skipWithoutChrome(t)) return;
  const server = await startServer();
  let page = null;
  try {
    await seedReadyOrder(server, 'push1', '7');
    // The exact URL the ready push carries, built by the notifier itself.
    const url = notify.build({ kind: 'order-ready', order: { id: 'push1', table: '7' },
      restaurant: { name: { en: 'Café Atlas', ar: 'مقهى الأطلس' } } }).push.url;
    assert.equal(url, '/index.html?order=push1');
    for (const lang of ['en', 'ar']) {
      page = await openBrowser();
      await configure(page, server, lang);
      await page.goto(server.origin + url, 1200);
      const state = await page.waitFor(CARD_STATE, 9000);
      assert.ok(state, lang + ': the ready card never appeared');
      assert.ok(state.body.indexOf('is-home') === -1, lang + ': the page is still in discovery mode (' + state.body + ')');
      assert.ok(state.height > 0, lang + ': the card has no height');
      assert.ok(state.top >= 0 && state.top < state.viewport,
        lang + ': the card starts at ' + state.top + 'px, outside the first screen');
      assert.match(state.text, lang === 'ar' ? /الطاولة 7/ : /table 7/);
      assert.match(state.cardClass, /is-ready/);
      await page.close();
      page = null;
    }
  } finally {
    if (page) await page.close();
    await server.close();
  }
});
