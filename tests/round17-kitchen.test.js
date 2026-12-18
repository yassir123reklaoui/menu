// Round 17 task 4: per-station capacity feeding the honest pause, the live
// queue board, a guest's own position that moves, and prep-time learning from
// measured ready times that only an owner confirmation applies.
const test = require('node:test');
const assert = require('node:assert/strict');

const kitchen = require('../platform/kitchen-ops.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const notify = require('../platform/notify.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const MINUTE = 60 * 1000;

const MENU = {
 items: [
  { id: 'tagine', name: { en: 'Chicken Tagine' }, prepMinutes: 25, station: 'grill' },
  { id: 'salad', name: { en: 'Garden Salad' }, prepMinutes: 6, station: 'cold' },
  { id: 'tea', name: { en: 'Mint Tea' }, prepMinutes: 4, station: 'bar' },
 ],
 categories: [{ id: 'mains', name: { en: 'Mains' } }],
};

// ------------------------------------------------------------- the module --
test('stations: an unconfigured station is uncapped, a configured one is not', () => {
 const free = kitchen.stationCapacity({});
 assert.equal(free.grill.maxWorkMinutes, null, 'no silent default ceiling');
 const set = kitchen.stationCapacity({ stationCapacity: { grill: { maxWorkMinutes: 30 } } });
 assert.equal(set.grill.maxWorkMinutes, 30);
 assert.equal(set.cold.maxWorkMinutes, null);
});

test('stations: load is measured against the station ceiling, not the kitchen', () => {
 const orders = [
  { id: 'o1', created_at: NOW - MINUTE, status: 'preparing', lines: [{ itemId: 'tagine', qty: 2 }] },
  { id: 'o2', created_at: NOW - MINUTE, status: 'preparing', lines: [{ itemId: 'tagine', qty: 1 }] },
 ];
 const load = kitchen.stationLoad(orders, { menu: MENU, nowMs: NOW, stationCapacity: { grill: { maxWorkMinutes: 40 } } });
 const grill = load.rows.find((row) => row.station === 'grill');
 const cold = load.rows.find((row) => row.station === 'cold');
 assert.equal(grill.state, 'full');
 assert.equal(grill.tickets, 2);
 assert.equal(cold.state, 'free');
 assert.equal(cold.workMinutes, 0);
 assert.ok(load.reasons[0].indexOf('grill') !== -1, 'the reason names the station');
});

test('stations: a full station pauses new orders through the same honest pause', () => {
 const orders = [
  { id: 'o1', created_at: NOW - MINUTE, status: 'preparing', lines: [{ itemId: 'tagine', qty: 2 }] },
 ];
 const state = kitchen.capacityState(orders, { menu: MENU, nowMs: NOW,
  stationCapacity: { grill: { maxWorkMinutes: 20 } } });
 assert.equal(state.paused, true);
 assert.deepEqual(state.stationFull, ['grill']);
 assert.match(state.reason, /grill/);
});

test('queue: a guest position counts only the orders ahead and moves as they finish', () => {
 const orders = [
  { id: 'a', created_at: NOW - MINUTE, status: 'preparing', lines: [{ itemId: 'tagine', qty: 1 }] },
  { id: 'b', created_at: NOW - MINUTE, status: 'preparing', lines: [{ itemId: 'tea', qty: 1 }] },
  { id: 'c', created_at: NOW - MINUTE, status: 'new', lines: [{ itemId: 'tea', qty: 1 }] },
 ];
 const first = kitchen.queuePosition(orders, 'c', { menu: MENU, nowMs: NOW });
 assert.equal(first.position, 3);
 assert.equal(first.ahead, 2);
 const later = kitchen.queuePosition(orders.slice(1), 'c', { menu: MENU, nowMs: NOW });
 assert.equal(later.position, 2, 'the position drops as orders leave the queue');
 assert.ok(later.readyInMinutes <= first.readyInMinutes);
});

test('prep learning: a thin sample stays quiet, a real gap asks the owner', () => {
 const few = kitchen.prepLearning([
  { itemId: 'tagine', configuredMinutes: 25, minutes: 40 },
  { itemId: 'tagine', configuredMinutes: 25, minutes: 41 },
 ]);
 assert.equal(few.rows[0].confident, false);
 assert.equal(few.rows[0].needsConfirmation, false);
 const many = kitchen.prepLearning([
  { itemId: 'tagine', configuredMinutes: 25, minutes: 34 },
  { itemId: 'tagine', configuredMinutes: 25, minutes: 35 },
  { itemId: 'tagine', configuredMinutes: 25, minutes: 33 },
  { itemId: 'tagine', configuredMinutes: 25, minutes: 36 },
  { itemId: 'tagine', configuredMinutes: 25, minutes: 34 },
 ]);
 assert.equal(many.rows[0].measuredMinutes, 34);
 assert.equal(many.rows[0].needsConfirmation, true);
 assert.equal(many.pending.length, 1);
});

// -------------------------------------------------------------- the routes --
async function harness() {
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const delivered = [];
 const notifier = notify.createNotifier({ now: () => now,
  deliver: async (n) => { delivered.push(n); return { delivery: 'sent', id: 'p' + delivered.length }; } });
 const api = createApi({ store, now: () => now, local: true, notifier, env: {} });
 const call = (method, path, body, headers) => api.handle({ method, path, body, headers: headers || {} });
 const signed = await call('POST', '/api/sessions', OWNER);
 assert.equal(signed.status, 201, 'sign in: ' + JSON.stringify(signed.body));
 const owner = { authorization: 'Bearer ' + signed.body.token };
 const restaurant = await store.first('restaurants', { slug: 'cafe-atlas' });
 return { store, api, call, owner, restaurant, delivered, advance: (ms) => { now += ms; } };
}

test('routes: the board shows station load, the guest sees their place, the owner confirms a prep change', async () => {
 const h = await harness();
 const base = '/api/restaurants/' + h.restaurant.id;
 const settings = await h.call('PATCH', base, { stationCapacity: { grill: { maxWorkMinutes: 60 } } }, h.owner);
 assert.equal(settings.status, 200, JSON.stringify(settings.body));
 const menu = await h.call('GET', '/api/restaurants/cafe-atlas');
 const tagine = menu.body.menu.items.find((item) => item.id.endsWith(':tagine'));
 const first = await h.call('POST', base + '/orders',
  { id: 'k1', table: '4', lines: [{ itemId: tagine.id, qty: 1 }] });
 assert.equal(first.status, 201, JSON.stringify(first.body));
 const board = await h.call('GET', base + '/kitchen/board', null, h.owner);
 assert.equal(board.status, 200, 'board: ' + JSON.stringify(board.body));
 assert.equal(board.body.activeCount, 1);
 assert.ok(board.body.stations.some((row) => row.station === 'grill' && row.workMinutes > 0));
 const queue = await h.call('GET', '/api/orders/k1/queue');
 assert.equal(queue.status, 200, JSON.stringify(queue.body));
 assert.equal(queue.body.position, 1);
 assert.ok(queue.body.readyInMinutes >= 0, "readyInMinutes: " + queue.body.readyInMinutes);
 assert.ok(Number.isFinite(queue.body.readyInMinutes));
 const learn = await h.call('GET', base + '/kitchen/prep-learning', null, h.owner);
 assert.equal(learn.status, 200, 'learn: ' + JSON.stringify(learn.body));
 const apply = await h.call('POST', base + '/kitchen/prep-learning/apply',
  { items: [{ itemId: tagine.id, minutes: 31 }] }, h.owner);
 assert.equal(apply.status, 200, 'apply: ' + JSON.stringify(apply.body));
 assert.equal(apply.body.count, 1);
 const after = await h.call('GET', '/api/restaurants/cafe-atlas');
 assert.equal(after.body.menu.items.find((item) => item.id.endsWith(':tagine')).prepMinutes, 31,
  'the confirmed number is what the guest quote now uses');
});
