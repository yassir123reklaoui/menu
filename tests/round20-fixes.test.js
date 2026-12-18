// Round-20 review fixes: the rules and routes behind each defect.
//
// One test per defect, named review-NN so the review list and the suite read
// the same. The browser-visible half of several of these lives in
// round20-review-browser.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const mail = require('../platform/mail.js');
const data = require('../js/data.js');

const ROOT = path.join(__dirname, '..');
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// The same shape the round-20 platform tests use: the real API over the
// in-memory store, the demo menu published, and a fake mail transport so the
// digest can actually go out.
async function harness(opts) {
  const given = opts || {};
  const NOW = given.nowMs || Date.UTC(2026, 11, 18, 19, 0, 0);
  let now = NOW;
  const store = createMemoryStore({ now: () => now });
  await seedDemo(store, { nowMs: NOW });
  const sent = [];
  const mailer = mail.createMailer({ send: async (message) => { sent.push(message); return { id: 'm' + sent.length }; } });
  const api = createApi({ store, now: () => now, local: true, env: {}, mailer });
  const call = (method, p, body, headers) => api.handle({ method, path: p, body, headers: headers || {} });
  const signed = await call('POST', '/api/sessions', OWNER);
  const owner = { authorization: 'Bearer ' + signed.body.token };
  const restaurant = await store.first('restaurants', { slug: 'cafe-atlas' });
  const base = '/api/restaurants/' + restaurant.id;
  const doc = JSON.parse(JSON.stringify({ restaurant: data.RESTAURANT, categories: data.CATEGORIES, items: data.ITEMS }));
  const published = await call('PUT', '/api/restaurants/cafe-atlas/menu', doc, owner);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  return { store, call, owner, base, doc, restaurant, sent, nowMs: NOW,
    advance: (ms) => { now += ms; } };
}

const THREE_ORDERS = [
  { id: 'c1', table: '4', lines: [{ itemId: 'tagine', qty: 2 }] },
  { id: 'c2', table: '5', lines: [{ itemId: 'couscous', qty: 1 }] },
  { id: 'c3', table: '6', lines: [{ itemId: 'msemen', qty: 3 }] },
];

test('review-02: roster load uses the kitchen station routing, so a tagine is grill work', async () => {
  const h = await harness();
  for (const spec of THREE_ORDERS) {
    const made = await h.call('POST', h.base + '/orders', spec);
    assert.equal(made.status, 201, JSON.stringify(made.body));
  }
  // What the board charges the stations for the same three orders.
  const board = await h.call('GET', h.base + '/kitchen/board', null, h.owner);
  const boardGrill = board.body.stations.find((row) => row.station === 'grill');
  assert.equal(boardGrill.workMinutes, 38, 'board grill work');
  // The roster must measure the same station vocabulary.
  const analytics = await h.call('GET', h.base + '/kitchen/analytics', null, h.owner);
  const rows = analytics.body.roster.comparison.rows;
  const grill = rows.find((row) => row.station === 'grill');
  assert.ok(grill, 'no grill row in ' + JSON.stringify(rows));
  assert.equal(grill.measuredPrepMinutes, 38, 'grill prep-minutes');
  assert.equal(grill.measuredOrders, 2, 'two orders touch the grill');
  const other = rows.find((row) => row.station === 'other');
  assert.equal(other.measuredPrepMinutes, 30, 'only the msemen is other work');
  assert.equal(other.measuredOrders, 1);
  assert.equal(rows.reduce((sum, row) => sum + row.measuredPrepMinutes, 0), 68, 'no minutes invented or lost');
});
