// Round 17 review of round 16 (342edfbf). Each test reproduces a defect
// exactly as it was found before the fix; the fix is what makes it pass.
const test = require('node:test');
const assert = require('node:assert/strict');

const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const notify = require('../platform/notify.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };

function menuDoc() {
 return {
  restaurant: { name: { en: 'Café Atlas' }, city: 'Tétouan', country: 'MA',
   lat: 35.5785, lng: -5.3684, currency: 'MAD', timezone: 'Africa/Casablanca',
   whatsapp: '212600000000', cuisines: ['cafe'], slug: 'cafe-atlas', published: true },
  categories: [{ id: 'mains', name: { en: 'Mains' }, sort: 1 }],
  items: [
   { id: 'tagine', categoryId: 'mains', name: { en: 'Chicken Tagine' },
    priceMinor: 6500, sort: 1, prepMinutes: 25, station: 'grill' },
   { id: 'tea', categoryId: 'mains', name: { en: 'Mint Tea' },
    priceMinor: 2000, sort: 2, prepMinutes: 4, station: 'bar' },
  ],
 };
}

async function harness() {
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const delivered = [];
 const notifier = notify.createNotifier({ now: () => now,
  deliver: async (n) => { delivered.push(n); return { delivery: 'sent', id: 'p' + delivered.length }; } });
 const sent = [];
 const pushTransport = {
  configured: true,
  deliver: async (model, subscription) => {
   sent.push({ to: subscription.endpoint, kind: model.kind, body: model.body });
   if (String(subscription.endpoint).indexOf('gone') !== -1) return { delivery: 'failed', reason: 'subscription-gone' };
   return { delivery: 'sent' };
  },
 };
 const api = createApi({ store, now: () => now, local: true, notifier, pushTransport });
 const call = (method, path, body, headers) => api.handle({ method, path, body, headers: headers || {} });
 const signIn = async () => {
  const result = await call('POST', '/api/sessions', OWNER);
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return { authorization: 'Bearer ' + result.body.token };
 };
 const restaurant = await store.first('restaurants', {});
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 return { store, api, call, owner, restaurant, sent, delivered,
  advance: (ms) => { now += ms; }, now: () => now };
}

async function newGuest(h) {
 const result = await h.call('POST', '/api/guest/sync',
  { state: { savedRestaurants: [], favourites: [], cart: {}, updatedAt: 0 } });
 assert.ok(result.body.code, JSON.stringify(result.body));
 return result.body;
}

async function subscribe(h, endpoint, extra) {
 const result = await h.call('POST', '/api/push/subscriptions', {
  endpoint, keys: { p256dh: 'B' + endpoint.length + 'key', auth: 'auth-' + endpoint.length },
  restaurantId: h.restaurant.id, ...(extra || {}),
 });
 assert.equal(result.status, 201, JSON.stringify(result.body));
 return result.body.subscription;
}

// ---------------------------------------------------------------- defect 1
// An anonymous restaurant-scoped subscription received every guest's order
// push. Reproduction: subscribe once without a guest code, place two orders
// from two different guests, mark both ready — the anonymous endpoint got
// both messages.
test('review: an anonymous restaurant subscription never receives a guest order push', async () => {
 const h = await harness();
 await subscribe(h, 'https://push.example/anonymous');
 const guestA = await newGuest(h);
 await subscribe(h, 'https://push.example/guest-a', { guestCode: guestA.code });

 await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/orders',
  { id: 'oA', table: '4', lines: [{ itemId: h.restaurant.id + ':tagine', qty: 1 }], guestCode: guestA.code });
 const guestB = await newGuest(h);
 await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/orders',
  { id: 'oB', table: '9', lines: [{ itemId: h.restaurant.id + ':tagine', qty: 1 }], guestCode: guestB.code });
 for (const order of await h.store.all('orders', {})) {
  await h.call('PATCH', '/api/orders/' + order.id, { status: 'preparing' }, h.owner);
 }
 h.sent.length = 0;
 for (const order of await h.store.all('orders', {})) {
  await h.call('PATCH', '/api/orders/' + order.id, { status: 'ready' }, h.owner);
 }
 const toAnonymous = h.sent.filter((entry) => entry.to === 'https://push.example/anonymous');
 assert.deepEqual(toAnonymous, [], 'the anonymous endpoint must receive nothing');
 // The guest who ordered still hears, and hears only their own table.
 const toGuestA = h.sent.filter((entry) => entry.to === 'https://push.example/guest-a');
 assert.equal(toGuestA.length, 1, JSON.stringify(h.sent));
 assert.match(toGuestA[0].body, /table 4/);
});

test('review: a guest subscription never receives another guest\'s notification', async () => {
 const h = await harness();
 const guestA = await newGuest(h);
 const guestB = await newGuest(h);
 await subscribe(h, 'https://push.example/a', { guestCode: guestA.code });
 await subscribe(h, 'https://push.example/b', { guestCode: guestB.code });
 await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/orders',
  { id: 'only-b', table: '7', lines: [{ itemId: h.restaurant.id + ':tea', qty: 1 }], guestCode: guestB.code });
 const order = (await h.store.all('orders', {}))[0];
 await h.call('PATCH', '/api/orders/' + order.id, { status: 'preparing' }, h.owner);
 h.sent.length = 0;
 await h.call('PATCH', '/api/orders/' + order.id, { status: 'ready' }, h.owner);
 assert.deepEqual(h.sent.map((entry) => entry.to), ['https://push.example/b']);
});

// ---------------------------------------------------------------- defect 2
// `?orderId=` was a no-op (`filter((row) => !query.orderId || true)`), so the
// console's per-order delivery view returned every order's rows.
test('review: the delivery log honours ?orderId= instead of returning every order', async () => {
 const h = await harness();
 const guest = await newGuest(h);
 await subscribe(h, 'https://push.example/g', { guestCode: guest.code });
 for (const id of ['first', 'second']) {
  await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/orders',
   { id, table: '4', lines: [{ itemId: h.restaurant.id + ':tea', qty: 1 }], guestCode: guest.code });
 }
 const orders = await h.store.all('orders', {});
 for (const order of orders) {
  await h.call('PATCH', '/api/orders/' + order.id, { status: 'preparing' }, h.owner);
  await h.call('PATCH', '/api/orders/' + order.id, { status: 'ready' }, h.owner);
 }
 const all = await h.call('GET', '/api/restaurants/' + h.restaurant.id + '/notifications/delivery-log', null, h.owner);
 assert.ok(all.body.count >= 2, 'both notifications are logged');
 const first = orders.find((row) => row.id === 'first');
 const only = await h.call('GET',
  '/api/restaurants/' + h.restaurant.id + '/notifications/delivery-log?orderId=' + encodeURIComponent(first.id), null, h.owner);
 assert.ok(only.body.count >= 1);
 assert.ok(only.body.log.every((row) => row.orderId === first.id),
  'every row belongs to the requested order: ' + JSON.stringify(only.body.log.map((row) => row.orderId)));
 const none = await h.call('GET',
  '/api/restaurants/' + h.restaurant.id + '/notifications/delivery-log?orderId=does-not-exist', null, h.owner);
 assert.equal(none.body.count, 0);
});

// ---------------------------------------------------------------- defect 3
// Deleting a guest profile left orders pointing at it, so the "delete
// everything" promise was not kept.
test('review: deleting a guest leaves zero rows referencing the profile', async () => {
 const h = await harness();
 const guest = await newGuest(h);
 await subscribe(h, 'https://push.example/doomed', { guestCode: guest.code });
 await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/orders',
  { id: 'doomed-order', table: '3', lines: [{ itemId: h.restaurant.id + ':tagine', qty: 1 }], guestCode: guest.code });
 const share = await h.call('POST', '/api/guest/share', { code: guest.code, savedRestaurants: ['cafe-atlas'] });
 assert.equal(share.status, 201, JSON.stringify(share.body));
 const order = (await h.store.all('orders', {}))[0];
 await h.call('PATCH', '/api/orders/' + order.id, { status: 'preparing' }, h.owner);
 const before = (await h.store.all('orders', {})).filter((row) => row.guest_profile_id);
 assert.equal(before.length, 1, 'the order starts out pointing at the guest');

 const deleted = await h.call('POST', '/api/guest/' + guest.code + '/delete', { confirm: true });
 assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
 assert.equal(deleted.body.deleted, true);
 assert.equal(deleted.body.remainingReferences, 0, JSON.stringify(deleted.body.remaining));
 assert.equal(deleted.body.remaining.orders, 0);
 assert.equal(deleted.body.remaining.subscriptions, 0);
 assert.equal(deleted.body.remaining.shares, 0);
 // The order itself survives for the restaurant's books, without the guest.
 const survivor = await h.store.get('orders', order.id);
 assert.ok(survivor, 'the order is kept for the owner');
 assert.equal(survivor.guest_profile_id, null);
 // And nothing in the database still names the profile.
 const references = [
  ...(await h.store.all('guest_shares', {})).filter((row) => row.profile_id === deleted.body.profileId),
  ...(await h.store.all('guest_conflicts', {})).filter((row) => row.profile_id === deleted.body.profileId),
  ...(await h.store.all('push_subscriptions', {})).filter((row) => row.guest_profile_id === deleted.body.profileId),
  ...(await h.store.all('orders', {})).filter((row) => row.guest_profile_id === deleted.body.profileId),
 ];
 assert.equal(references.length, 0);
});
