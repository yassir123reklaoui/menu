// Round 17 task 3: rollout guardrails — a time-based ramp that holds on a
// guardrail breach and promotes on a clean window, every step audited, a
// named-list editor, and a per-version funnel.
const test = require('node:test');
const assert = require('node:assert/strict');

const rollout = require('../platform/rollout.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const notify = require('../platform/notify.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const MINUTE = 60 * 1000;

function menuDoc(priceMinor) {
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
 const api = createApi({ store, now: () => now, local: true, notifier, env: {} });
 const call = (method, path, body, headers) => api.handle({ method, path, body, headers: headers || {} });
 const signed = await call('POST', '/api/sessions', OWNER);
 assert.equal(signed.status, 201, JSON.stringify(signed.body));
 const owner = { authorization: 'Bearer ' + signed.body.token };
 const restaurant = await store.first('restaurants', {});
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(6500), owner);
 return { store, api, call, owner, restaurant, delivered,
  advance: (ms) => { now += ms; }, now: () => now };
}
// A published version plus an approved, started rollout of a price change.
async function rollingOut(h) {
 const draft = await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/menu/versions',
  menuDoc(7000), h.owner);
 assert.equal(draft.status, 201, JSON.stringify(draft.body));
 const created = await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/menu/rollouts',
  { versionId: draft.body.version.id, percent: 10, comment: 'Price test' }, h.owner);
 assert.equal(created.status, 201, JSON.stringify(created.body));
 const id = created.body.rollout.id;
 const approve = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + id + '/approve', {}, h.owner);
 assert.ok(approve.status === 200 || approve.status === 403, JSON.stringify(approve.body));
 const start = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + id + '/start', {}, h.owner);
 if (!start.body.rollout || start.body.rollout.status !== 'rolling-out') {
  // Two signatures are the round-16 rule; this test is about the ramp routes,
  // so put the rollout into its rolling state directly rather than staffing a
  // second approver.
  await h.store.update('menu_rollouts', id, { status: 'rolling-out' });
 }
 return id;
}

// ------------------------------------------------------- the ramp itself ---
test('ramp: a plan is normalised, ordered and bounded', () => {
 const steps = rollout.normalizeRamp([{ percent: 50, holdMinutes: 60 }, { percent: 10, holdMinutes: 30 },
  { percent: 400, holdMinutes: -5 }, { percent: 'x' }]);
 assert.deepEqual(steps.map((s) => s.percent), [10, 50, 100]);
 assert.deepEqual(steps.map((s) => s.holdMinutes), [30, 60, 0]);
 assert.deepEqual(rollout.normalizeRamp([]).map((s) => s.percent), [10, 50, 100], 'empty falls back to the default');
});

test('ramp: advance holds inside the window, steps after it, promotes on the last step', () => {
 const plan = rollout.normalizeRamp([{ percent: 10, holdMinutes: 30 }, { percent: 50, holdMinutes: 60 },
  { percent: 100, holdMinutes: 0 }]);
 const clean = { orders: 40, lateOrders: 1, errors: 0, revenueMinor: 40000 };
 const base = { status: 'rolling-out', percent: 10, ramp: plan, rampIndex: 0, rampStepStartedAtMs: NOW, history: [] };
 const early = rollout.advanceRamp(base, { nowMs: NOW + 5 * MINUTE, candidate: clean,
  control: { orders: 40, lateOrders: 1 }, thresholds: {}, actor: { id: 'system', role: 'system' } });
 assert.equal(early.action, 'wait');
 assert.equal(early.reason, 'within-thresholds');
 const stepped = rollout.advanceRamp(base, { nowMs: NOW + 31 * MINUTE, candidate: clean,
  control: { orders: 40, lateOrders: 1 }, thresholds: {}, actor: { id: 'system', role: 'system' } });
 assert.equal(stepped.action, 'advance');
 assert.equal(stepped.rollout.percentage, 50);
 assert.equal(stepped.rollout.rampIndex, 1);
 const last = { status: 'rolling-out', percent: 50, ramp: plan, rampIndex: 2, rampStepStartedAtMs: NOW, history: [] };
 const promoted = rollout.advanceRamp(last, { nowMs: NOW + 90 * MINUTE, candidate: clean,
  control: { orders: 40, lateOrders: 1 }, thresholds: {},
  actor: { id: 'u1', role: 'owner', name: 'owner' } });
 assert.equal(promoted.action, 'promote');
});

test('ramp: a guardrail breach holds the ramp and names the metric', () => {
 const plan = rollout.normalizeRamp([{ percent: 10, holdMinutes: 30 }, { percent: 50, holdMinutes: 60 }]);
 const held = rollout.advanceRamp({ status: 'rolling-out', percent: 10, ramp: plan, rampIndex: 0, rampStepStartedAtMs: NOW, history: [] },
  { nowMs: NOW + 60 * MINUTE,
   candidate: { orders: 30, lateOrders: 12, errors: 0, revenueMinor: 90000 },
   control: { orders: 30, lateOrders: 2, revenueMinor: 90000 },
   thresholds: {}, actor: { id: 'system', role: 'system' } });
 assert.equal(held.action, 'hold');
 assert.equal(held.action, 'hold');
 assert.ok(held.reasons.includes('late-orders'));
 assert.equal(held.ramp.percent, 10, 'the ramp did not move');
});

test('funnel: views, orders and revenue per version, candidate against current', () => {
 const exposures = [
  { version_id: 'v2', seen_at: NOW - MINUTE }, { version_id: 'v2', seen_at: NOW - MINUTE },
  { version_id: 'v2', seen_at: NOW - MINUTE }, { version_id: 'v2', seen_at: NOW - MINUTE },
  { version_id: 'v1', seen_at: NOW - MINUTE }, { version_id: 'v1', seen_at: NOW - MINUTE },
 ];
 const orders = [
  { menu_version_id: 'v2', total_minor: 7000, created_at: NOW - MINUTE },
  { menu_version_id: 'v2', total_minor: 7000, created_at: NOW - MINUTE },
  { menu_version_id: 'v2', total_minor: 7000, created_at: NOW - MINUTE },
  { menu_version_id: 'v1', total_minor: 6500, created_at: NOW - MINUTE },
 ];
 const result = rollout.funnelCompare(exposures, orders, { sinceMs: NOW - 60 * MINUTE, untilMs: NOW });
 const v2 = result.rows.find((row) => row.versionId === 'v2');
 const v1 = result.rows.find((row) => row.versionId === 'v1');
 assert.equal(v2.views, 4); assert.equal(v2.orders, 3);
 assert.equal(v1.views, 2); assert.equal(v1.orders, 1);
 assert.ok(v2.conversion > v1.conversion, 'the candidate converts better here');
});

test('named list: entries are normalised, deduped and audited', () => {
 const result = rollout.setNamedList({ history: [] },
  [' guest-1 ', 'guest-2', 'guest-1', '', null], { actor: { id: 'u1', role: 'owner', name: 'owner' }, nowMs: NOW });
 assert.deepEqual(result.guestList.map((entry) => entry.guestKey), ['guest-1', 'guest-2']);
 assert.ok(result.guestList.every((entry) => entry.version === 'candidate'));
 assert.equal(result.rollout.history[result.rollout.history.length - 1].action, 'named-list');
});

// ------------------------------------------------------------ the routes ---
test('routes: ramp, advance, named list and funnel through the API', async () => {
 const h = await harness();
 const id = await rollingOut(h);
 const ramp = await h.call('POST', '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + id + '/ramp',
  { steps: [{ percent: 10, holdMinutes: 30 }, { percent: 50, holdMinutes: 60 }, { percent: 100, holdMinutes: 0 }] },
  h.owner);
 assert.equal(ramp.status, 200, JSON.stringify(ramp.body));
 assert.equal(ramp.body.ramp.length, 3);
 assert.equal(ramp.body.state.percent, 10);
 // Inside the hold: nothing moves.
 const early = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + id + '/ramp/advance',
  { nowMs: NOW + 2 * MINUTE }, h.owner);
 assert.equal(early.status, 200, JSON.stringify(early.body));
 assert.equal(early.body.action, 'wait', 'inside the hold the ramp waits, it does not move');
 // After the hold, a clean window steps the percent up and audits it.
 const later = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + id + '/ramp/advance',
  { nowMs: NOW + 45 * MINUTE }, h.owner);
 assert.equal(later.body.action, 'advance', JSON.stringify(later.body));
 assert.equal(later.body.percent, 50);
 const list = await h.call('POST',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + id + '/named-list',
  { guests: ['guest-a', 'guest-b', 'guest-a'] }, h.owner);
 assert.equal(list.status, 200, JSON.stringify(list.body));
 assert.deepEqual(list.body.guestList.map((entry) => entry.guestKey), ['guest-a', 'guest-b']);
 const funnel = await h.call('GET',
  '/api/restaurants/' + h.restaurant.id + '/menu/rollouts/' + id + '/funnel', null, h.owner);
 assert.equal(funnel.status, 200, JSON.stringify(funnel.body));
 assert.ok(Array.isArray(funnel.body.funnel));
 const auditRows = (await h.store.all('audit_log', {})).filter((row) => row.action.startsWith('menu.rollout.'));
 assert.ok(auditRows.some((row) => row.action === 'menu.rollout.ramp'), 'the plan is audited');
 assert.ok(auditRows.some((row) => row.action === 'menu.rollout.ramp-step'), 'the step is audited');
});
