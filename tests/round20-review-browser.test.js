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
const { chromeBinary, startServer, openBrowser, sleep } = require('./helpers/browser.js');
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
    // Round 23: the push URL is scope-relative on purpose, so a site served
    // from /menu/ opens /menu/index.html and not the domain root. The old
    // assertion pinned the absolute form, which is why this test was red.
    assert.equal(url, 'index.html?order=push1');
    assert.equal(new URL(url, 'https://restaurant.test/menu/').href, 'https://restaurant.test/menu/index.html?order=push1',
      'a nested scope keeps its prefix');
    assert.equal(new URL(url, 'https://restaurant.test/').href, 'https://restaurant.test/index.html?order=push1');
    for (const lang of ['en', 'ar']) {
      page = await openBrowser();
      await configure(page, server, lang);
      await page.goto(new URL(url, server.origin + '/').href, 1200);
      const appeared = await page.waitFor(CARD_STATE, 9000);
      assert.ok(appeared, lang + ': the ready card never appeared');
      // The landing scroll runs once the first status read has settled.
      await sleep(800);
      const state = await page.evaluate(CARD_STATE);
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

// The owner console, signed in against the local platform.
async function openConsole(page, server, lang) {
  const signed = await server.api.handle({ method: 'POST', path: '/api/sessions',
    body: { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' }, headers: {} });
  // Storage first, from a page on the same origin: the console reads the
  // language once, when its script loads.
  await page.goto(server.origin + '/index.html?view=menu', 900);
  await page.evaluate(`(() => {
    localStorage.setItem('menu.v1.platformUrl', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(server.origin)} }));
    localStorage.setItem('menu.v1.lang', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(lang || 'en')} }));
    localStorage.setItem('menu.v1.platformSession', JSON.stringify({ schemaVersion: 1, value: {
      token: ${JSON.stringify(signed.body.token)}, expiresAt: ${signed.body.expiresAt},
      owner: ${JSON.stringify(signed.body.owner)}, atMs: Date.now() } }));
    localStorage.removeItem('menu.v1.pin');
    return 1;
  })()`);
  await page.goto(server.origin + '/admin.html#publishing', 1200);
  await page.waitFor(`!!document.querySelector('.digest-delivery .digest-email')`, 9000);
}

test('review-04: "send now" keeps the typed address and sends it', async (t) => {
  if (skipWithoutChrome(t)) return;
  const server = await startServer();
  let page = null;
  try {
    page = await openBrowser({ width: 1280, height: 900 });
    await openConsole(page, server, 'en');
    await page.evaluate(`(() => {
      const email = document.querySelector('.digest-email');
      email.value = 'owner@cafe-atlas.test';
      email.dispatchEvent(new Event('input', { bubbles: true }));
      const send = [...document.querySelectorAll('.digest-delivery button')]
        .find((b) => /Send now/.test(b.textContent));
      send.click();
      return email.value;
    })()`);
    const status = await page.waitFor(`(() => { const line = document.getElementById('status');
      return line && /sent|Not sent/i.test(line.innerText) ? line.innerText.trim() : null; })()`, 9000);
    assert.ok(status, 'no result line');
    assert.match(status, /Digest sent/, 'the digest went out: ' + status);
    assert.equal(server.sent.length, 1, 'one mail');
    assert.equal(server.sent[0].to, 'owner@cafe-atlas.test');
    // The console saved the form before sending it.
    const requests = page.requests().filter((r) => r.url.indexOf('/api/') !== -1);
    const patch = requests.findIndex((r) => r.method === 'PATCH' && /\/api\/restaurants\/[^/]+$/.test(r.url));
    const run = requests.findIndex((r) => r.method === 'POST' && /digest-delivery\/run$/.test(r.url));
    assert.ok(patch !== -1, 'the form was saved');
    assert.ok(run !== -1, 'the digest was sent');
    assert.ok(patch < run, 'the save happens before the send');
    const kept = await page.evaluate(`document.querySelector('.digest-email').value`);
    assert.equal(kept, 'owner@cafe-atlas.test', 'the address is still in the field');
  } finally {
    if (page) await page.close();
    await server.close();
  }
});

// A scheduled dish change that drops an allergen, held by the run-due pass.
async function seedHeldSchedule(server) {
  const data = require('../js/data.js');
  const signed = await server.api.handle({ method: 'POST', path: '/api/sessions',
    body: { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' }, headers: {} });
  const auth = { authorization: 'Bearer ' + signed.body.token };
  const doc = JSON.parse(JSON.stringify({ restaurant: data.RESTAURANT, categories: data.CATEGORIES, items: data.ITEMS }));
  const published = await server.api.handle({ method: 'PUT', path: '/api/restaurants/cafe-atlas/menu', body: doc, headers: auth });
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const draft = JSON.parse(JSON.stringify(doc));
  draft.items.find((item) => item.id === 'briouat').allergens = ['sesame'];
  const version = await server.api.handle({ method: 'POST', path: '/api/restaurants/' + published.body.restaurant.id + '/menu/versions', body: draft, headers: auth });
  assert.equal(version.status, 201, JSON.stringify(version.body));
  const base = '/api/restaurants/' + published.body.restaurant.id;
  const made = await server.api.handle({ method: 'POST',
    path: base + '/menu/versions/' + version.body.version.id + '/dishes/briouat/schedule',
    body: { atMs: Date.now() + 60000 }, headers: auth });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  server.advance(120000);
  const run = await server.api.handle({ method: 'POST', path: base + '/menu/dish-schedules/run-due', body: {}, headers: auth });
  assert.equal(run.body.results[0].held, true, JSON.stringify(run.body));
}

test('review-06: the held-dish line names the dish and its allergens in Arabic', async (t) => {
  if (skipWithoutChrome(t)) return;
  const server = await startServer();
  let page = null;
  try {
    await seedHeldSchedule(server);
    page = await openBrowser({ width: 390, height: 844 });
    await openConsole(page, server, 'ar');
    const line = await page.waitFor(`(() => {
      const row = document.querySelector('.dish-schedule-row');
      return row ? row.innerText.replace(/\\s+/g, ' ').trim() : null;
    })()`, 9000);
    assert.ok(line, 'no scheduled-dish row');
    assert.match(line, /بريوات/, 'the dish is named in Arabic: ' + line);
    assert.match(line, /الغلوتين/, 'the dropped allergen is named in Arabic: ' + line);
    assert.equal(/briouat|gluten|nuts/.test(line), false, 'no id slug or allergen key on screen: ' + line);
  } finally {
    if (page) await page.close();
    await server.close();
  }
});

test('review-07: the owner-email field matches every other console field', async (t) => {
  if (skipWithoutChrome(t)) return;
  const server = await startServer();
  let page = null;
  try {
    page = await openBrowser({ width: 390, height: 844 });
    await openConsole(page, server, 'en');
    const fields = await page.evaluate(`(() => {
      const style = (selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const css = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return { border: css.borderTopWidth + ' ' + css.borderTopStyle, padding: css.paddingTop,
          height: Math.round(rect.height) };
      };
      return { email: style('.digest-email'), hour: style('.digest-hour'), select: style('.digest-channel') };
    })()`);
    assert.ok(fields.email && fields.hour, 'the digest fields are on screen');
    assert.equal(fields.email.border, fields.hour.border, 'same border as the hour field');
    assert.equal(fields.email.border, '1px solid');
    assert.equal(fields.email.padding, fields.hour.padding);
    assert.ok(Math.abs(fields.email.height - fields.hour.height) <= 2,
      'same height: ' + fields.email.height + ' vs ' + fields.hour.height);
  } finally {
    if (page) await page.close();
    await server.close();
  }
});

test('review-08: the "Send weekly" toggle keeps its size and sits with its label', async (t) => {
  if (skipWithoutChrome(t)) return;
  const server = await startServer();
  let page = null;
  try {
    for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      page = await openBrowser(size);
      await openConsole(page, server, 'en');
      const toggle = await page.evaluate(`(() => {
        const box = document.querySelector('.digest-delivery input[type=checkbox]');
        if (!box) return null;
        const label = box.parentElement;
        const boxRect = box.getBoundingClientRect();
        const labelRect = label.getBoundingClientRect();
        const text = [...label.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
        const range = document.createRange();
        if (text) range.selectNodeContents(text);
        const textRect = text ? range.getBoundingClientRect() : null;
        return { boxWidth: Math.round(boxRect.width), boxHeight: Math.round(boxRect.height),
          boxTop: Math.round(boxRect.top), boxBottom: Math.round(boxRect.bottom),
          labelHeight: Math.round(labelRect.height), labelWidth: Math.round(labelRect.width),
          textTop: textRect ? Math.round(textRect.top) : null, textBottom: textRect ? Math.round(textRect.bottom) : null };
      })()`);
      assert.ok(toggle, size.width + ': the toggle is on screen');
      assert.ok(toggle.boxWidth <= 30, size.width + ': checkbox is its own size, not ' + toggle.boxWidth + 'px');
      assert.ok(toggle.boxHeight >= 16 && toggle.boxHeight <= 30, size.width + ': checkbox height ' + toggle.boxHeight);
      assert.ok(toggle.labelHeight <= 34, size.width + ': label is one line (' + toggle.labelHeight + 'px)');
      if (toggle.textTop !== null) {
        assert.ok(toggle.boxTop < toggle.textBottom && toggle.boxBottom > toggle.textTop,
          size.width + ': checkbox and words share a line');
      }
      await page.close();
      page = null;
    }
  } finally {
    if (page) await page.close();
    await server.close();
  }
});

test('review-09: the ready card has no progress bar, the queued card does', async (t) => {
  if (skipWithoutChrome(t)) return;
  const server = await startServer();
  let page = null;
  try {
    await seedReadyOrder(server, 'bar1', '7');
    const queuedOrder = await server.api.handle({ method: 'POST', path: '/api/restaurants/cafe-atlas/orders',
      body: { id: 'bar2', table: '9', lines: [{ itemId: 'couscous', qty: 1 }] }, headers: {} });
    assert.equal(queuedOrder.status, 201, JSON.stringify(queuedOrder.body));
    const barState = `(() => { const bar = document.getElementById('tracking-queue-bar');
      if (!bar) return null; const rect = bar.getBoundingClientRect();
      return { hidden: bar.hidden, height: Math.round(rect.height), display: getComputedStyle(bar).display }; })()`;
    page = await openBrowser();
    await configure(page, server, 'en');
    await page.goto(server.origin + '/index.html?order=bar1', 1200);
    await page.waitFor(`!document.getElementById('tracking-queue').hidden`, 9000);
    const ready = await page.evaluate(barState);
    assert.equal(ready.hidden, true, 'the ready bar is hidden');
    assert.equal(ready.display, 'none');
    assert.equal(ready.height, 0);
    await page.goto(server.origin + '/index.html?order=bar2', 1200);
    await page.waitFor(`!document.getElementById('tracking-queue').hidden`, 9000);
    const queued = await page.evaluate(barState);
    assert.equal(queued.hidden, false, 'the queued bar is visible');
    assert.ok(queued.height > 0, 'the queued bar has height ' + queued.height);
  } finally {
    if (page) await page.close();
    await server.close();
  }
});

test('review-10: a dine-in ready card names the table, not the counter', async (t) => {
  if (skipWithoutChrome(t)) return;
  const server = await startServer();
  let page = null;
  try {
    await seedReadyOrder(server, 'mode1', '7');
    // The same order shape as pickup: no table, so the counter line is right.
    const pickup = await server.api.handle({ method: 'POST', path: '/api/restaurants/cafe-atlas/orders',
      body: { id: 'mode2', mode: 'pickup', lines: [{ itemId: 'tagine', qty: 1 }] }, headers: {} });
    assert.equal(pickup.status, 201, JSON.stringify(pickup.body));
    const signed = await server.api.handle({ method: 'POST', path: '/api/sessions',
      body: { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' }, headers: {} });
    const auth = { authorization: 'Bearer ' + signed.body.token };
    for (const status of ['preparing', 'ready']) {
      await server.api.handle({ method: 'PATCH', path: '/api/orders/mode2', body: { status }, headers: auth });
    }
    const detail = `document.getElementById('tracking-queue-detail').innerText.trim()`;
    for (const lang of ['en', 'ar']) {
      page = await openBrowser();
      await configure(page, server, lang);
      await page.goto(server.origin + '/index.html?order=mode1', 1200);
      await page.waitFor(`!document.getElementById('tracking-queue').hidden`, 9000);
      const dineIn = await page.evaluate(detail);
      assert.match(dineIn, lang === 'ar' ? /طاولتك/ : /your table/, lang + ' dine-in: ' + dineIn);
      assert.equal(/counter|الكونتر/.test(dineIn), false, lang + ' dine-in does not send the guest to the counter');
      await page.goto(server.origin + '/index.html?order=mode2', 1200);
      await page.waitFor(`!document.getElementById('tracking-queue').hidden`, 9000);
      const pickupDetail = await page.evaluate(detail);
      assert.match(pickupDetail, lang === 'ar' ? /الكونتر/ : /counter/, lang + ' pickup keeps the counter line');
      await page.close();
      page = null;
    }
  } finally {
    if (page) await page.close();
    await server.close();
  }
});

test('review-12: the first queue read announces nothing', async (t) => {
  if (skipWithoutChrome(t)) return;
  const server = await startServer();
  let page = null;
  try {
    const made = await server.api.handle({ method: 'POST', path: '/api/restaurants/cafe-atlas/orders',
      body: { id: 'q-a', table: '3', lines: [{ itemId: 'couscous', qty: 1 }] }, headers: {} });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    await server.api.handle({ method: 'POST', path: '/api/restaurants/cafe-atlas/orders',
      body: { id: 'q-b', table: '5', lines: [{ itemId: 'msemen', qty: 1 }] }, headers: {} });
    page = await openBrowser();
    await configure(page, server, 'en');
    await page.goto(server.origin + '/index.html?order=q-b', 1200);
    await page.waitFor(`!document.getElementById('tracking-queue').hidden`, 9000);
    const said = await page.evaluate(`[...document.querySelectorAll('[aria-live]')]
      .map((node) => (node.textContent || '').trim()).filter(Boolean).join(' | ')`);
    assert.equal(/moved up/i.test(said), false, 'first read announced: ' + said);
    assert.equal(/تقدّمت/.test(said), false);
  } finally {
    if (page) await page.close();
    await server.close();
  }
});
