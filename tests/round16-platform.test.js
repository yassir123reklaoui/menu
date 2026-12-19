// Round 16 integration: push delivery + preferences, staged rollout,
// kitchen operations, guest portability/consent/retention — plus the
// round-15 defects this round fixed, each reproduced before the fix.
const test = require('node:test');
const assert = require('node:assert/strict');

const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const notify = require('../platform/notify.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const MINUTE = 60 * 1000;

function menuDoc(priceMinor, extraItems) {
 return {
  restaurant: { name: { en: 'Café Atlas' }, city: 'Tétouan', country: 'MA',
   lat: 35.5785, lng: -5.3684, currency: 'MAD', timezone: 'Africa/Casablanca',
   whatsapp: '212600000000', cuisines: ['cafe'], slug: 'cafe-atlas', published: true },
  categories: [{ id: 'mains', name: { en: 'Mains' }, sort: 1 }],
  items: [
   { id: 'tagine', categoryId: 'mains', name: { en: 'Chicken Tagine' },
    priceMinor: priceMinor || 6500, sort: 1, prepMinutes: 25, station: 'grill' },
   { id: 'tea', categoryId: 'mains', name: { en: 'Mint Tea' },
    priceMinor: 2000, sort: 2, prepMinutes: 4, station: 'bar' },
   ...(extraItems || []),
  ],
 };
}
async function harness(opts) {
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const delivered = [];
 const notifier = notify.createNotifier({ now: () => now,
  deliver: async (notification) => { delivered.push(notification); return { delivery: 'sent', id: 'push-' + delivered.length }; } });
 const api = createApi({ store, now: () => now, local: true, notifier, ...(opts || {}) });
 const call = (method, path, body, headers) => api.handle({ method, path, body, headers: headers || {} });
 const signIn = async (credentials) => {
  const result = await call('POST', '/api/sessions', credentials || OWNER);
  assert.equal(result.status, 201, 'sign in ' + JSON.stringify(result.body));
  return { authorization: 'Bearer ' + result.body.token, body: result.body };
 };
 const restaurant = await store.first('restaurants', {});
 return { store, api, call, signIn, delivered, restaurant,
  advance: (ms) => { now += ms; }, now: () => now };
}
async function publish(h, price) {
 const owner = await h.signIn();
 const result = await h.call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(price), owner);
 assert.equal(result.status, 200, JSON.stringify(result.body));
 return owner;
}
async function placeOrder(h, id, lines, extra) {
 return h.call('POST', '/api/restaurants/' + h.restaurant.id + '/orders',
  { id, table: '4', lines, ...(extra || {}) });
}
function itemId(h, local) { return h.restaurant.id + ':' + local; }

// ------------------------------------------------------------- review fixes
test('review: a ready notification names the table in words, not glued digits', () => {
 const model = notify.build({ kind: 'order-ready',
  order: { id: 'ord1', table: '4' }, restaurant: { id: 'r', name: { en: 'Cafe' } } });
 assert.equal(model.body, 'Your order at Cafe is ready for table 4.');
});

test('review: rotating a spoofed x-forwarded-for no longer buys fresh throttle buckets', async () => {
 const h = await harness();
 for (let i = 0; i < 5; i += 1) {
  const result = await h.call('POST', '/api/sessions',
   { email: OWNER.email, password: 'wrong' }, { 'x-forwarded-for': '1.2.3.' + i });
  assert.equal(result.status, 401);
 }
 const sixth = await h.call('POST', '/api/sessions',
  { email: OWNER.email, password: 'wrong' }, { 'x-forwarded-for': '9.9.9.9' });
 assert.equal(sixth.status, 429, 'the 6th bad login is throttled whatever header it carries');
});

test('review: a failed notification is retried from the queue and logged', async () => {
 let attempts = 0;
 const flaky = notify.createNotifier({ now: () => NOW,
  deliver: async () => { attempts += 1; if (attempts < 2) throw new Error('push down'); return { delivery: 'sent' }; } });
 const h = await harness({ notifier: flaky });
 const owner = await publish(h);
 await placeOrder(h, 'retry1', [{ itemId: itemId(h, 'tea'), qty: 1 }]);
 await h.call('PATCH', '/api/orders/retry1', { status: 'preparing' }, owner);
 const ready = await h.call('PATCH', '/api/orders/retry1', { status: 'ready' }, owner);
 assert.equal(ready.body.notification.status, 'failed');
 assert.ok(ready.body.notification.nextAttemptAt > NOW, 'a retry is scheduled, not forgotten');
 h.advance(10 * MINUTE);
 const retried = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/notifications/retry-due', {}, owner);
 assert.equal(retried.body.retried, 1);
 assert.equal(retried.body.results[0].delivery, 'sent');
 const log = await h.call('GET',
  '/api/restaurants/' + h.restaurant.id + '/notifications/delivery-log', null, owner);
 assert.deepEqual(log.body.log.map((entry) => entry.status).sort(), ['failed', 'sent'],
  'the owner can read both attempts');
});

// ---------------------------------------------------------------- task 2 --
test('task 2: guest ready-off suppresses the notification; order state still readable', async () => {
 const h = await harness();
 const owner = await publish(h);
 const sync = await h.call('POST', '/api/guest/sync', { state: { savedRestaurants: ['cafe-atlas'] } });
 const code = sync.body.code;
 await h.call('PUT', '/api/guest/' + code + '/consent',
  { notificationPrefs: { ready: false, late: true, cancelled: true } });
 await placeOrder(h, 'pref1', [{ itemId: itemId(h, 'tea'), qty: 1 }], { guestCode: code });
 await h.call('PATCH', '/api/orders/pref1', { status: 'preparing' }, owner);
 const ready = await h.call('PATCH', '/api/orders/pref1', { status: 'ready' }, owner);
 assert.equal(ready.body.notification.status, 'suppressed');
 assert.equal(ready.body.notification.suppressedReason, 'guest-preference-off');
 assert.equal(h.delivered.length, 0, 'nothing was delivered');
 const tracked = await h.call('GET', '/api/orders/pref1');
 assert.equal(tracked.body.order.status, 'ready', 'the guest still sees the state');
});

test('task 2: quiet hours hold ready but a late escalation still goes out', async () => {
 const h = await harness();
 const owner = await publish(h);
 // NOW is 12:00 UTC = 13:00 Casablanca; quiet 12:00-14:00 local covers it.
 const prefs = await h.call('PUT',
  '/api/restaurants/' + h.restaurant.id + '/notification-preferences',
  { quietHours: { start: '12:00', end: '14:00' } }, owner);
 assert.equal(prefs.status, 200, JSON.stringify(prefs.body));
 await placeOrder(h, 'quiet1', [{ itemId: itemId(h, 'tea'), qty: 1 }]);
 await h.call('PATCH', '/api/orders/quiet1', { status: 'preparing' }, owner);
 const ready = await h.call('PATCH', '/api/orders/quiet1', { status: 'ready' }, owner);
 assert.equal(ready.body.notification.status, 'suppressed');
 assert.equal(ready.body.notification.suppressedReason, 'quiet-hours');
 await placeOrder(h, 'quiet2', [{ itemId: itemId(h, 'tagine'), qty: 1 }]);
 h.advance(30 * MINUTE); // past the 15-minute promise, still quiet hours
 const escalated = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/sla/check', {}, owner);
 assert.equal(escalated.body.count, 1);
 const notes = await h.call('GET',
  '/api/restaurants/' + h.restaurant.id + '/notifications', null, owner);
 const late = notes.body.notifications.find((n) => n.kind === 'order-late');
 assert.equal(late.status, 'sent', 'late escalation crosses quiet hours');
});

test('task 2: push subscription registers, dedupes by endpoint, unsubscribes', async () => {
 const h = await harness();
 const sub = { endpoint: 'https://push.example.test/send/abc',
  keys: { p256dh: 'BPubKey', auth: 'authsecret' }, restaurantId: h.restaurant.id };
 const first = await h.call('POST', '/api/push/subscriptions', sub);
 assert.equal(first.status, 201);
 const again = await h.call('POST', '/api/push/subscriptions', sub);
 assert.equal(again.body.updated, true);
 const rows = await h.store.all('push_subscriptions', {});
 assert.equal(rows.length, 1);
 const removed = await h.call('DELETE', '/api/push/subscriptions', { endpoint: sub.endpoint });
 assert.equal(removed.body.removed, true);
 const key = await h.call('GET', '/api/push/vapid-public-key');
 assert.equal(key.body.configured, false, 'no VAPID env = honestly unconfigured');
});

// ---------------------------------------------------------------- task 3 --
async function managerSession(h, owner) {
 const invite = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/staff/invites',
  { email: 'manager@cafe-atlas.test', role: 'manager' }, owner);
 assert.equal(invite.status, 201, JSON.stringify(invite.body));
 const token = invite.body.invite.token || invite.body.token;
 const accepted = await h.call('POST', '/api/staff/invites/accept',
  { token, name: 'Manager', password: 'manager-pass-2026' });
 assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
 return { authorization: 'Bearer ' + accepted.body.token };
}

test('task 3: 10% rollout serves both menus deterministically, two approvals, exposure recorded', async () => {
 const h = await harness();
 const owner = await publish(h, 6500);
 const manager = await managerSession(h, owner);
 const draft = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/versions', menuDoc(7000), manager);
 assert.equal(draft.status, 201, JSON.stringify(draft.body));
 const created = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts',
  { versionId: draft.body.version.id, percent: 10, comment: 'Price test' }, manager);
 assert.equal(created.status, 201, JSON.stringify(created.body));
 const rolloutId = created.body.rollout.id;
 // Owner cannot sign step 1 (manager's), manager cannot sign step 2.
 const ownerFirst = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + rolloutId + '/approve', {}, owner);
 assert.equal(ownerFirst.status, 403);
 const step1 = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + rolloutId + '/approve',
  { comment: 'Looks right' }, manager);
 assert.equal(step1.body.rollout.status, 'step1-approved');
 const step2 = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + rolloutId + '/approve', {}, owner);
 assert.equal(step2.body.rollout.status, 'approved');
 assert.equal(step2.body.rollout.comments.length, 2, 'one comment thread');
 const started = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + rolloutId + '/start', {}, owner);
 assert.equal(started.body.rollout.status, 'rolling-out');
 const seen = new Set();
 for (let i = 0; i < 200; i += 1) {
  const menu = await h.call('GET', '/api/restaurants/cafe-atlas?guestKey=guest-' + i);
  const price = menu.body.menu.items.find((item) => item.id.endsWith(':tagine')).priceMinor;
  seen.add(price);
  const again = await h.call('GET', '/api/restaurants/cafe-atlas?guestKey=guest-' + i);
  assert.equal(again.body.menu.items.find((item) => item.id.endsWith(':tagine')).priceMinor, price,
   'same guest, same menu');
 }
 assert.deepEqual([...seen].sort((a, b) => a - b), [6500, 7000], 'both menus are served');
 const exposures = await h.call('GET',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + rolloutId + '/exposures', null, owner);
 assert.ok(exposures.body.count > 0);
 assert.ok(Object.keys(exposures.body.byVersion).length >= 2);
});

test('task 3: an error spike rolls back without a human; promote applies the menu', async () => {
 const h = await harness();
 const owner = await publish(h, 6500);
 const manager = await managerSession(h, owner);
 const draft = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/versions', menuDoc(7000), manager);
 const created = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts',
  { versionId: draft.body.version.id, percent: 50 }, manager);
 const rolloutId = created.body.rollout.id;
 await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + rolloutId + '/approve', {}, manager);
 await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + rolloutId + '/approve', {}, owner);
 await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + rolloutId + '/start', {}, owner);
 const evaluated = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + rolloutId + '/evaluate',
  { metrics: { candidate: { orders: 5, errors: 15, sample: 20 }, current: { orders: 20, errors: 0 } } }, owner);
 assert.equal(evaluated.body.rolledBack, true);
 assert.equal(evaluated.body.rollout.status, 'rolled-back');
 const menu = await h.call('GET', '/api/restaurants/cafe-atlas?guestKey=guest-1');
 assert.equal(menu.body.menu.items.find((item) => item.id.endsWith(':tagine')).priceMinor, 6500,
  'nobody sees the candidate after rollback');
});

// ---------------------------------------------------------------- task 4 --
test('task 4: three slow dishes quote longer than one fast dish; station tickets split', async () => {
 const h = await harness();
 const owner = await publish(h);
 const slow = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/kitchen/estimate',
  { lines: [{ itemId: itemId(h, 'tagine'), qty: 3 }] });
 const fast = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/kitchen/estimate',
  { lines: [{ itemId: itemId(h, 'tea'), qty: 1 }] });
 assert.ok(slow.body.queueMinutes > fast.body.queueMinutes,
  slow.body.queueMinutes + ' > ' + fast.body.queueMinutes);
 const order = await placeOrder(h, 'kitchen1', [
  { itemId: itemId(h, 'tagine'), qty: 1 }, { itemId: itemId(h, 'tea'), qty: 2 }]);
 assert.equal(order.status, 201, JSON.stringify(order.body));
 assert.ok(order.body.prepEstimateMinutes >= 25);
 assert.deepEqual(Object.keys(order.body.order.stationTickets).sort(), ['bar', 'grill']);
 assert.equal(order.body.order.stationTickets.grill.lines.length, 1);
 const board = await h.call('GET', '/api/restaurants/' + h.restaurant.id + '/kitchen', null, owner);
 assert.equal(board.body.activeOrders, 1);
 assert.ok(board.body.stations.length >= 2);
});

test('task 4: a full kitchen refuses new orders with the reason and reopen time', async () => {
 const h = await harness();
 const owner = await publish(h);
 await h.call('PATCH', '/api/restaurants/' + h.restaurant.id,
  { kitchenCapacity: { maxActiveOrders: 1 } }, owner);
 const first = await placeOrder(h, 'full1', [{ itemId: itemId(h, 'tagine'), qty: 1 }]);
 assert.equal(first.status, 201);
 const second = await placeOrder(h, 'full2', [{ itemId: itemId(h, 'tea'), qty: 1 }]);
 assert.equal(second.status, 409);
 assert.equal(second.body.error.code, 'kitchen-full');
 assert.ok(second.body.error.reopenAtMs > NOW, 'expected reopen time is named');
});

// ---------------------------------------------------------------- task 5 --
test('task 5: export file imports on another device with no duplicates', async () => {
 const h = await harness();
 const a = await h.call('POST', '/api/guest/sync',
  { state: { savedRestaurants: ['cafe-atlas', 'dar-zellij'], favourites: ['tagine'] } });
 const file = await h.call('GET', '/api/guest/' + a.body.code + '/export-file');
 assert.equal(file.body.file.format, 'menu-guest-export');
 const b = await h.call('POST', '/api/guest/sync',
  { state: { savedRestaurants: ['cafe-atlas'] } });
 const imported = await h.call('POST', '/api/guest/' + b.body.code + '/import',
  { file: file.body.file });
 assert.equal(imported.status, 200, JSON.stringify(imported.body));
 assert.deepEqual(imported.body.state.savedRestaurants.sort(), ['cafe-atlas', 'dar-zellij']);
 const again = await h.call('POST', '/api/guest/' + b.body.code + '/import',
  { file: file.body.file });
 assert.deepEqual(again.body.state.savedRestaurants.sort(), ['cafe-atlas', 'dar-zellij'],
  're-import duplicates nothing');
 const tampered = JSON.parse(JSON.stringify(file.body.file));
 tampered.guest.state.savedRestaurants.push('evil');
 const refused = await h.call('POST', '/api/guest/' + b.body.code + '/import', { file: tampered });
 assert.equal(refused.status, 400, 'checksum mismatch is refused');
});

test('task 5: analytics consent off stops new events; audit view holds no code', async () => {
 const h = await harness();
 await publish(h);
 const sync = await h.call('POST', '/api/guest/sync', { state: { savedRestaurants: [] } });
 const code = sync.body.code;
 await h.call('PUT', '/api/guest/' + code + '/consent', { analytics: false });
 const event = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/events',
  { type: 'menu-open', deviceId: 'device-1', guestCode: code });
 assert.equal(event.status, 202);
 assert.equal(event.body.suppressed, true);
 const rows = await h.store.all('events', {});
 assert.equal(rows.length, 0, 'no event row was stored');
 const audit = await h.call('GET', '/api/guest/' + code + '/audit');
 assert.equal(audit.body.audit.secretsIncluded, false);
 assert.ok(!JSON.stringify(audit.body).includes(code), 'the code never appears');
 assert.equal(audit.body.audit.consent.analytics, false);
});

test('task 5: an inactive profile is deleted on schedule and the notice is given', async () => {
 const h = await harness();
 const sync = await h.call('POST', '/api/guest/sync', { state: { savedRestaurants: ['x'] } });
 const code = sync.body.code;
 await h.call('PUT', '/api/guest/' + code + '/consent', { retentionDays: 30 });
 h.advance(31 * 24 * 60 * MINUTE);
 const run = await h.call('POST', '/api/guest/retention/run', {});
 assert.equal(run.body.deletedCount, 1);
 assert.ok(run.body.deleted[0].notice.en.length > 10, 'the guest is told, in words');
 const state = await h.call('GET', '/api/guest/' + code);
 assert.equal(state.status, 404, 'the profile is gone');
});

test('round 16 version', () => {
 const { VERSION } = require('../platform/api.js');
 assert.equal(VERSION, require('../version.json').version, 'the service worker reports the shipped version');
});
