// Round 17 task 5: guest v5 — consent and notification preferences carried by
// the guest code, an export that includes the orders and bookings the platform
// holds, a one-tap delete that proves the cascade, and a retention warning the
// guest can answer by keeping their profile.
const test = require('node:test');
const assert = require('node:assert/strict');

const portability = require('../platform/guest-portability.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const notify = require('../platform/notify.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const DAY = 24 * 60 * 60 * 1000;

async function harness() {
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const notifier = notify.createNotifier({ now: () => now,
  deliver: async () => ({ delivery: 'sent', id: 'p1' }) });
 const api = createApi({ store, now: () => now, local: true, notifier, env: {} });
 const call = (method, path, body, headers) => api.handle({ method, path, body, headers: headers || {} });
 const signed = await call('POST', '/api/sessions', OWNER);
 assert.equal(signed.status, 201, JSON.stringify(signed.body));
 const owner = { authorization: 'Bearer ' + signed.body.token };
 const restaurant = await store.first('restaurants', { slug: 'cafe-atlas' });
 const guest = await call('POST', '/api/guest/sync',
  { state: { savedRestaurants: [], favourites: [], cart: {}, updatedAt: 0 } });
 assert.ok(guest.status === 200 || guest.status === 201, JSON.stringify(guest.body));
 return { store, call, owner, restaurant, code: guest.body.code, advance: (ms) => { now += ms; } };
}

test('export carries the orders the platform holds, not only the device state', async () => {
 const h = await harness();
 const menu = await h.call('GET', '/api/restaurants/cafe-atlas');
 const tea = menu.body.menu.items[0];
 const placed = await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/orders',
  { id: 'g1', table: '2', lines: [{ itemId: tea.id, qty: 2 }], guestCode: h.code });
 assert.equal(placed.status, 201, JSON.stringify(placed.body));
 const exported = await h.call('GET', '/api/guest/' + h.code + '/export-file');
 assert.equal(exported.status, 200, JSON.stringify(exported.body));
 const file = exported.body.file;
 assert.equal(file.guest.orders.length, 1, 'the order travels with the export');
 assert.equal(file.guest.orders[0].id, 'g1');
 assert.equal(file.guest.orders[0].lines.length, 1);
 assert.ok(file.guest.counts.orders >= 1);
 assert.ok(Array.isArray(file.guest.bookings));
});

test('consent and notification preferences follow the code to another device', async () => {
 const h = await harness();
 const put = await h.call('PUT', '/api/guest/' + h.code + '/consent',
  { analytics: false, notifications: { orderUpdates: true, offers: false, bookings: true },
   notificationPrefs: { offers: false, quietHours: { from: 22, to: 8 } } });
 assert.equal(put.status, 200, JSON.stringify(put.body));
 // A second device reads the same code and sees the same answers.
 const read = await h.call('GET', '/api/guest/' + h.code + '/consent');
 assert.equal(read.status, 200);
 assert.equal(read.body.consent.analytics, false);
 assert.equal(read.body.consent.notifications.orderUpdates, true);
 assert.equal(read.body.notificationPrefs.ready, true, 'ready updates stay on');
 assert.equal(read.body.notificationPrefs.quietHours.startMinutes, 22, 'quiet hours follow the code');
});

test('one-tap delete leaves nothing behind and says so', async () => {
 const h = await harness();
 const menu = await h.call('GET', '/api/restaurants/cafe-atlas');
 const placed = await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/orders',
  { id: 'g2', table: '3', lines: [{ itemId: menu.body.menu.items[0].id, qty: 1 }], guestCode: h.code });
 assert.equal(placed.status, 201, JSON.stringify(placed.body));
 const deleted = await h.call('DELETE', '/api/guest/' + h.code, { confirm: true });
 assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
 assert.deepEqual(deleted.body.remainingReferences || [], [], 'no row still points at the profile');
 const after = await h.call('GET', '/api/guest/' + h.code);
 assert.equal(after.status, 404, 'the code is gone');
});

test('retention: a warning the guest answers by keeping the profile', async () => {
 const h = await harness();
 // Age the profile to just inside its warning window.
 const rows = await h.store.all('guest_profiles', {});
 assert.equal(rows.length, 1, 'one profile for the code');
 const row = rows[0];
 await h.store.update('guest_profiles', row.id, {
  last_active_at: NOW - 360 * DAY, retention_days: 365 });
 const before = await h.call('GET', '/api/guest/' + h.code + '/consent');
 assert.equal(before.status, 200);
 assert.equal(before.body.retention.status, 'expiring-soon');
 assert.ok(before.body.retention.shouldWarn);
 const kept = await h.call('POST', '/api/guest/' + h.code + '/keep', {});
 assert.equal(kept.status, 200, JSON.stringify(kept.body));
 assert.equal(kept.body.kept, true);
 assert.equal(kept.body.retention.status, 'active', 'the clock restarted');
 assert.ok(kept.body.retention.daysRemaining > 300);
});
