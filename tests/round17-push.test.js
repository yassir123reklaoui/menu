// Round 17 task 2: push subscription UX and delivery hardening — a guest can
// subscribe, hear a ready push, turn it off and stop hearing; the owner sees
// subscription counts; a scheduled sweep retries due notifications; a dead
// letter can be requeued from the console in one tap and delivers; a 410
// removes the subscription for good.
const test = require('node:test');
const assert = require('node:assert/strict');

const push = require('../platform/push.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const notify = require('../platform/notify.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const MINUTE = 60 * 1000;

function menuDoc() {
 return {
  restaurant: { name: { en: 'Café Atlas' }, city: 'Tétouan', country: 'MA',
   lat: 35.5785, lng: -5.3684, currency: 'MAD', timezone: 'Africa/Casablanca',
   whatsapp: '212600000000', cuisines: ['cafe'], slug: 'cafe-atlas', published: true },
  categories: [{ id: 'mains', name: { en: 'Mains' }, sort: 1 }],
  items: [{ id: 'tea', categoryId: 'mains', name: { en: 'Mint Tea' }, priceMinor: 2000, sort: 1, prepMinutes: 4, station: 'bar' }],
 };
}

// A transport whose answers the test decides per endpoint.
function fakeTransport(behaviour) {
 const sent = [];
 return {
  sent,
  configured: true,
  async deliver(model, subscription) {
   const endpoint = String(subscription.endpoint);
   sent.push({ endpoint, kind: model.kind, body: model.body });
   const answer = (behaviour || (() => 'sent'))(endpoint, sent.length);
   if (answer === 'gone') return { delivery: 'failed', reason: 'subscription-gone' };
   if (answer === 'fail') return { delivery: 'failed', error: 'push-failed' };
   return { delivery: 'sent' };
  },
 };
}

async function harness(opts) {
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const transport = (opts && opts.transport) || fakeTransport();
 const delivered = [];
 const notifier = notify.createNotifier({ now: () => now,
  deliver: async (n) => { delivered.push(n); return { delivery: 'sent', id: 'p' + delivered.length }; } });
 const api = createApi({ store, now: () => now, local: true, notifier, pushTransport: transport,
  env: (opts && opts.env) || {} });
 const call = (method, path, body, headers) => api.handle({ method, path, body, headers: headers || {} });
 const signIn = async () => {
  const result = await call('POST', '/api/sessions', OWNER);
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return { authorization: 'Bearer ' + result.body.token };
 };
 const restaurant = await store.first('restaurants', {});
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 return { store, api, call, owner, restaurant, transport, delivered,
  advance: (ms) => { now += ms; }, now: () => now };
}

async function guest(h) {
 const result = await h.call('POST', '/api/guest/sync',
  { state: { savedRestaurants: [], favourites: [], cart: {}, updatedAt: 0 } });
 return result.body;
}
async function subscribe(h, endpoint, code) {
 return h.call('POST', '/api/push/subscriptions', { endpoint,
  keys: { p256dh: 'Bkey-' + endpoint.length, auth: 'auth-' + endpoint.length },
  restaurantId: h.restaurant.id, ...(code ? { guestCode: code } : {}) });
}
async function orderAndReady(h, code, id) {
 await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/orders',
  { id, table: '4', lines: [{ itemId: h.restaurant.id + ':tea', qty: 1 }], guestCode: code });
 const orders = await h.store.all('orders', {});
 const order = orders.find((row) => row.id === id);
 await h.call('PATCH', '/api/orders/' + order.id, { status: 'preparing' }, h.owner);
 return h.call('PATCH', '/api/orders/' + order.id, { status: 'ready' }, h.owner);
}

// --------------------------------------------------------------- the flow --
test('push: a guest subscribes, hears ready, unsubscribes and hears nothing more', async () => {
 const h = await harness();
 const g = await guest(h);
 const endpoint = 'https://push.example/guest-device';
 const sub = await subscribe(h, endpoint, g.code);
 assert.equal(sub.status, 201, JSON.stringify(sub.body));
 // The toggle reads the truth from the server, not from a browser guess.
 const state = await h.call('GET', '/api/push/subscriptions?guestCode=' + g.code);
 assert.equal(state.status, 200);
 assert.equal(state.body.subscribed, true);
 assert.equal(state.body.count, 1);
 await orderAndReady(h, g.code, 'o1');
 assert.equal(h.transport.sent.filter((e) => e.endpoint === endpoint).length, 1);
 assert.match(h.transport.sent[0].body, /ready/);
 // Turn it off.
 const off = await h.call('DELETE', '/api/push/subscriptions', { endpoint });
 assert.equal(off.status, 200);
 assert.equal(off.body.removed, true);
 const after = await h.call('GET', '/api/push/subscriptions?guestCode=' + g.code);
 assert.equal(after.body.subscribed, false);
 await orderAndReady(h, g.code, 'o2');
 assert.equal(h.transport.sent.filter((e) => e.endpoint === endpoint).length, 1, 'nothing after unsubscribe');
});

test('push: the owner sees subscription counts per restaurant', async () => {
 const h = await harness();
 const a = await guest(h);
 const b = await guest(h);
 await subscribe(h, 'https://push.example/one', a.code);
 await subscribe(h, 'https://push.example/two', b.code);
 await subscribe(h, 'https://push.example/three');
 const counts = await h.call('GET', '/api/restaurants/' + h.restaurant.id + '/push/subscriptions', null, h.owner);
 assert.equal(counts.status, 200, JSON.stringify(counts.body));
 assert.equal(counts.body.subscriptions.total, 3);
 assert.equal(counts.body.subscriptions.guestScoped, 2);
 assert.equal(counts.body.subscriptions.anonymous, 1);
 assert.equal(counts.body.pushConfigured, true);
 // Counts are counts: no endpoint leaves the platform.
 assert.equal(JSON.stringify(counts.body).includes('push.example'), false);
});

// ------------------------------------------------------------- retries ----
test('push: a failed send is retried by the sweep and then delivers', async () => {
 let failures = 1;
 const transport = fakeTransport(() => (failures > 0 ? (failures -= 1, 'fail') : 'sent'));
 const h = await harness({ transport });
 const g = await guest(h);
 const endpoint = 'https://push.example/flaky';
 await subscribe(h, endpoint, g.code);
 const ready = await orderAndReady(h, g.code, 'flaky-order');
 assert.equal(ready.status, 200, JSON.stringify(ready.body));
 const notifications = await h.store.all('notifications', {});
 const failed = notifications.find((row) => row.status === 'failed');
 assert.ok(failed, 'the first attempt failed: ' + JSON.stringify(notifications.map((r) => r.status)));
 assert.ok(failed.next_attempt_at > h.now(), 'a retry is scheduled');
 // Nothing is due yet.
 const early = await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/notifications/sweep', {}, h.owner);
 assert.equal(early.body.swept, 0);
 // After the backoff window the sweep picks it up and it delivers.
 h.advance(10 * MINUTE);
 const swept = await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/notifications/sweep', {}, h.owner);
 assert.equal(swept.status, 200, JSON.stringify(swept.body));
 assert.equal(swept.body.swept, 1);
 assert.equal(swept.body.sent, 1);
 const row = await h.store.get('notifications', failed.id);
 assert.equal(row.status, 'sent');
});

test('push: a notification that keeps failing becomes a dead letter the owner can requeue', async () => {
 let mode = 'fail';
 const transport = fakeTransport(() => mode);
 const h = await harness({ transport });
 const g = await guest(h);
 const endpoint = 'https://push.example/dead';
 await subscribe(h, endpoint, g.code);
 await orderAndReady(h, g.code, 'dead-order');
 // Burn the attempt budget through the sweep.
 for (let i = 0; i < 6; i += 1) {
  h.advance(60 * MINUTE);
  await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/notifications/sweep', {}, h.owner);
 }
 const dead = await h.call('GET', '/api/restaurants/' + h.restaurant.id + '/notifications/dead-letters', null, h.owner);
 assert.equal(dead.status, 200, JSON.stringify(dead.body));
 assert.equal(dead.body.count, 1, JSON.stringify(dead.body));
 const letter = dead.body.deadLetters[0];
 assert.equal(letter.canRequeue, true);
 assert.match(letter.lastError, /push-failed/);
 assert.equal(letter.orderId, 'dead-order');
 // The transport recovers, and one tap on the dead letter delivers.
 mode = 'sent';
 const requeued = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/notifications/dead-letters/' + letter.id + '/requeue', {}, h.owner);
 assert.equal(requeued.status, 200, JSON.stringify(requeued.body));
 assert.equal(requeued.body.delivery, 'sent');
 assert.equal(requeued.body.notification.status, 'sent');
 const after = await h.call('GET', '/api/restaurants/' + h.restaurant.id + '/notifications/dead-letters', null, h.owner);
 assert.equal(after.body.count, 0, 'the dead letter is gone from the list');
});

test('push: a 410 (subscription gone) removes the subscription instead of retrying forever', async () => {
 const transport = fakeTransport((endpoint) => (endpoint.includes('gone') ? 'gone' : 'sent'));
 const h = await harness({ transport });
 const g = await guest(h);
 await subscribe(h, 'https://push.example/gone', g.code);
 assert.equal((await h.store.all('push_subscriptions', {})).length, 1);
 await orderAndReady(h, g.code, 'gone-order');
 const rows = await h.store.all('push_subscriptions', {});
 assert.equal(rows.length, 0, 'the dead subscription is deleted');
 const counts = await h.call('GET', '/api/restaurants/' + h.restaurant.id + '/push/subscriptions', null, h.owner);
 assert.equal(counts.body.subscriptions.total, 0);
});

test('push: the worker contract needs its token and sweeps every restaurant', async () => {
 const h = await harness({ env: { PUSH_SWEEP_TOKEN: 'sweep-secret' } });
 const g = await guest(h);
 await subscribe(h, 'https://push.example/w', g.code);
 const noToken = await h.call('POST', '/api/push/sweep', {});
 assert.equal(noToken.status, 403);
 const wrong = await h.call('POST', '/api/push/sweep', {}, { 'x-sweep-token': 'nope' });
 assert.equal(wrong.status, 403);
 const good = await h.call('POST', '/api/push/sweep', {}, { 'x-sweep-token': 'sweep-secret' });
 assert.equal(good.status, 200, JSON.stringify(good.body));
 assert.equal(typeof good.body.swept, 'number');
 // Without a token configured the route refuses rather than opening itself.
 const open = await harness();
 const refused = await open.call('POST', '/api/push/sweep', {});
 assert.equal(refused.status, 503);
 assert.equal(refused.body.error.code, 'sweep-not-configured');
});

// -------------------------------------------------------------- module ----
test('push module: subscriptionSummary and sweepPlan are pure and honest', () => {
 const now = NOW;
 const rows = [
  { id: 's1', restaurant_id: 'r1', guest_profile_id: 'g1', last_seen_at: now - 1000 },
  { id: 's2', restaurant_id: 'r1', guest_profile_id: null, last_seen_at: now - 40 * 86400000 },
  { id: 's3', restaurant_id: 'r2', guest_profile_id: 'g2', last_seen_at: now },
 ];
 const summary = push.subscriptionSummary(rows, { nowMs: now });
 assert.equal(summary.total, 3);
 assert.equal(summary.guestScoped, 2);
 assert.equal(summary.anonymous, 1);
 assert.equal(summary.stale, 1);
 assert.equal(summary.byRestaurant[0].restaurantId, 'r1');
 const plan = push.sweepPlan([
  { id: 'n1', status: 'failed', next_attempt_at: now - 1 },
  { id: 'n2', status: 'failed', next_attempt_at: now + 5000 },
  { id: 'n3', status: 'dead' },
  { id: 'n4', status: 'sent' },
 ], now);
 assert.deepEqual(plan.due.map((row) => row.id), ['n1']);
 assert.deepEqual(plan.dead.map((row) => row.id), ['n3']);
 assert.equal(plan.nextDueAtMs, now + 5000);
 const patch = push.requeuePatch({ status: 'dead', attempts: 5, last_error: 'boom' }, { nowMs: now, actor: 'owner@x' });
 assert.equal(patch.patch.status, 'queued');
 assert.equal(patch.patch.attempts, 0);
 assert.equal(patch.detail.previousAttempts, 5);
});
