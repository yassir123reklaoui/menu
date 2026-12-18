// Round 19 task 1: the live board and the guest's own place in the queue.
// The polling rule and the staleness rule are pure; the routes are exercised
// through the memory store so the board, the ceilings it is measured against
// and the guest's position all come from one source of truth.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const board = require('../platform/live-board.js');
const client = require('../js/platform-client.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const MINUTE = 60 * 1000;
const INTERVAL = 15000;

// ------------------------------------------------------------------ pure ---
test('polling: due on the cadence, never while hidden or already reading', () => {
 assert.deepEqual(board.plan({ lastPollMs: 0, nowMs: NOW, visible: true }),
  { poll: true, waitMs: 0, reason: 'first' });
 assert.equal(board.plan({ lastPollMs: NOW - 20000, nowMs: NOW, visible: true }).poll, true);
 const fresh = board.plan({ lastPollMs: NOW - 5000, nowMs: NOW, visible: true, intervalMs: INTERVAL });
 assert.equal(fresh.poll, false);
 assert.equal(fresh.waitMs, 10000, 'it says how long is left rather than polling early');
 assert.equal(board.plan({ lastPollMs: 0, nowMs: NOW, visible: false }).reason, 'hidden');
 assert.equal(board.plan({ lastPollMs: NOW - 60000, nowMs: NOW, inFlight: true }).reason, 'busy');
});

test('staleness: one slow read is aging, three missed reads is stale', () => {
 const fresh = board.stale({ lastPollMs: NOW - 2000, nowMs: NOW, intervalMs: INTERVAL });
 assert.equal(fresh.level, 'fresh');
 assert.equal(fresh.stale, false);
 const aging = board.stale({ lastPollMs: NOW - 20000, nowMs: NOW, intervalMs: INTERVAL });
 assert.equal(aging.level, 'aging');
 assert.equal(aging.stale, false, 'a single late read is not called stale');
 const stale = board.stale({ lastPollMs: NOW - 46000, nowMs: NOW, intervalMs: INTERVAL });
 assert.equal(stale.level, 'stale');
 assert.equal(stale.stale, true);
 assert.equal(stale.ageSeconds, 46);
 assert.equal(board.stale({ lastPollMs: 0, nowMs: NOW }).level, 'unknown');
});

test('movement: a guest moving up is announced, an unchanged place is not', () => {
 const up = board.movement({ position: 4, readyInMinutes: 18 }, { position: 2, readyInMinutes: 9 });
 assert.equal(up.changed, true);
 assert.equal(up.improved, true);
 assert.equal(up.readyDeltaMinutes, -9);
 const same = board.movement({ position: 2, readyInMinutes: 9 }, { position: 2, readyInMinutes: 9 });
 assert.equal(same.changed, false);
 assert.equal(same.improved, false);
 const first = board.movement(null, { position: 1, readyInMinutes: 5 });
 assert.equal(first.changed, true);
 assert.equal(first.improved, true, 'the first known place is worth stating');
});

test('signature: the same board signs the same, a moved queue does not', () => {
 const one = { activeCount: 2, paused: false, stations: [{ station: 'grill', workMinutes: 12, tickets: 1, state: 'busy' }],
  active: [{ id: 'a', status: 'new', position: 1, readyInMinutes: 9 }] };
 const copy = JSON.parse(JSON.stringify(one));
 const moved = JSON.parse(JSON.stringify(one));
 moved.active[0].position = 2;
 assert.equal(board.signature(one), board.signature(copy));
 assert.notEqual(board.signature(one), board.signature(moved));
});

// ----------------------------------------------------------------- routes ---
async function harness() {
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const api = createApi({ store, now: () => now, local: true, env: {} });
 const call = (method, p, body, headers) => api.handle({ method, path: p, body, headers: headers || {} });
 const signed = await call('POST', '/api/sessions', OWNER);
 const owner = { authorization: 'Bearer ' + signed.body.token };
 const restaurant = await store.first('restaurants', { slug: 'cafe-atlas' });
 return { store, call, owner, restaurant, base: '/api/restaurants/' + restaurant.id,
  advance: (ms) => { now += ms; } };
}

test('routes: the board carries its own ceilings, and a saved ceiling is enforced', async () => {
 const h = await harness();
 const before = await h.call('GET', h.base + '/kitchen/board', null, h.owner);
 assert.equal(before.status, 200, JSON.stringify(before.body));
 assert.ok(before.body.limits && before.body.limits.grill, 'the ceilings come with the board');
 assert.equal(before.body.limits.grill.maxWorkMinutes, null, 'no silent ceiling before one is set');
 assert.equal(before.body.boardUpdatedAtMs, NOW, 'the read says when it happened');

 const saved = await h.call('PATCH', h.base, { stationCapacity: { grill: { maxWorkMinutes: 30, slots: 3 } } }, h.owner);
 assert.equal(saved.status, 200, JSON.stringify(saved.body));
 const after = await h.call('GET', h.base + '/kitchen/board', null, h.owner);
 assert.equal(after.body.limits.grill.maxWorkMinutes, 30);
 assert.equal(after.body.limits.grill.slots, 3);
 // The console reads the same numbers from the restaurant it edits.
 const view = await h.call('GET', '/api/restaurants/cafe-atlas', null, h.owner);
 assert.equal(view.body.restaurant.stationCapacity.grill.maxWorkMinutes, 30);
});

test('routes: the guest position moves as the tickets ahead clear', async () => {
 const h = await harness();
 const menu = await h.call('GET', '/api/restaurants/cafe-atlas');
 const tagine = menu.body.menu.items.find((item) => item.id.endsWith(':tagine'));
 const tea = menu.body.menu.items.find((item) => item.id.endsWith(':mint-tea'));
 const first = await h.call('POST', h.base + '/orders', { id: 'q1', table: '2', lines: [{ itemId: tagine.id, qty: 1 }] });
 assert.equal(first.status, 201, JSON.stringify(first.body));
 const second = await h.call('POST', h.base + '/orders', { id: 'q2', table: '5', lines: [{ itemId: tea.id, qty: 1 }] });
 assert.equal(second.status, 201, JSON.stringify(second.body));

 const mine = await h.call('GET', '/api/orders/q2/queue');
 assert.equal(mine.status, 200, JSON.stringify(mine.body));
 assert.equal(mine.body.position, 2);
 assert.equal(mine.body.total, 2);
 assert.ok(Number.isFinite(mine.body.readyInMinutes));

 h.advance(5 * MINUTE);
 const cleared = await h.call('PATCH', '/api/orders/q1', { status: 'cancelled' }, h.owner);
 assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
 const moved = await h.call('GET', '/api/orders/q2/queue');
 assert.equal(moved.body.position, 1, 'the position drops as the order ahead finishes');
 assert.ok(moved.body.readyInMinutes <= mine.body.readyInMinutes);
});

test('client: orderQueue reads the route and normalises what it answers', async () => {
 const calls = [];
 const fetch = async (url, options) => {
  calls.push({ url, options: options || {} });
  return { ok: true, status: 200, json: async () => ({ orderId: 'q2', position: 2, ahead: 1,
   total: 3, waitMinutes: 6, readyInMinutes: 21, ready: false, nowMs: NOW,
   byStation: [{ station: 'grill', minutes: 6 }] }) };
 };
 const storage = { getItem: (key) => (key === 'menu.v1.platformUrl' ? 'https://api.example.com' : null) };
 const instance = client.createClient({ fetch, storage, root: {}, location: { protocol: 'https:' } });
 const result = await instance.orderQueue('q2');
 assert.equal(result.ok, true);
 assert.equal(result.position, 2);
 assert.equal(result.ahead, 1);
 assert.equal(result.readyInMinutes, 21);
 assert.deepEqual(result.byStation, [{ station: 'grill', minutes: 6 }]);
 assert.match(calls[0].url, /\/api\/orders\/q2\/queue$/);
 assert.equal((await instance.orderQueue('')).skipped, true, 'no id, no request');
});

test('wiring: the console polls the board and the guest reads the queue', () => {
 const admin = read('js/admin.js');
 const app = read('js/app.js');
 assert.match(admin, /ensurePublishingLive/, 'the panel loads itself');
 assert.match(admin, /MenuLiveBoard\.plan\(/, 'the console uses the shared polling rule');
 assert.match(admin, /MenuLiveBoard\.stale\(/, 'and states how old the read is');
 assert.match(admin, /visibilitychange/, 'a hidden tab pauses the board');
 assert.match(app, /MenuPlatformClient\.orderQueue\(/, 'the guest asks where they stand');
 assert.match(app, /MenuLiveBoard\.movement\(/, 'a move is announced, not silently redrawn');
 assert.match(read('index.html'), /id="tracking-queue"/, 'the queue card exists in the page');
});
