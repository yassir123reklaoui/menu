// Round 19 task 4: dish versioning depth — several dishes rolled forward as
// one version, a single dish scheduled for a set time, and one dish's own
// history across the menu's versions.
const test = require('node:test');
const assert = require('node:assert/strict');

const history = require('../platform/dish-history.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const data = require('../js/data.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const HOUR = 3600000;

// ------------------------------------------------------------------- pure ---
test('timeline: a dish is added, changed field by field, and removed', () => {
 const versions = [
  { id: 'v1', versionNo: 1, created_at: 1, snapshot: { items: [
   { id: 'a:tagine', name: { en: 'Tagine' }, priceMinor: 6000, available: true }] } },
  { id: 'v2', versionNo: 2, created_at: 2, snapshot: { items: [
   { id: 'a:tagine', name: { en: 'Tagine' }, priceMinor: 6500, available: true },
   { id: 'a:tea', name: { en: 'Tea' }, priceMinor: 1500, available: true }] } },
  { id: 'v3', versionNo: 3, created_at: 3, snapshot: { items: [
   { id: 'a:tagine', name: { en: 'Tagine Royale' }, priceMinor: 6500, available: false },
   { id: 'a:tea', name: { en: 'Tea' }, priceMinor: 1500, available: true }] } },
  { id: 'v4', versionNo: 4, created_at: 4, snapshot: { items: [
   { id: 'a:tea', name: { en: 'Tea' }, priceMinor: 1500, available: true }] } },
 ];
 const tagine = history.timeline(versions, 'tagine');
 assert.deepEqual(tagine.map((row) => row.change), ['added', 'changed', 'changed', 'removed']);
 assert.deepEqual(tagine[1].changedLabels, ['price']);
 assert.deepEqual(tagine[2].changedLabels, ['availability', 'name']);
 assert.equal(tagine[2].available, false);
 assert.equal(history.timeline(versions, 'a:tagine').length, 4, 'the platform id finds the same dish');
 const tea = history.timeline(versions, 'tea');
 // The dish did not exist in v1, so its story starts where it appeared.
 assert.deepEqual(tea.map((row) => row.change), ['added', 'same', 'same']);
 assert.deepEqual(history.timeline(versions, 'couscous'), []);
});

test('schedule plan: only a scheduled row whose time has come is due', () => {
 const rows = [
  { id: 'a', status: 'scheduled', scheduled_for: NOW - HOUR },
  { id: 'b', status: 'scheduled', scheduled_for: NOW + HOUR },
  { id: 'c', status: 'done', scheduled_for: NOW - HOUR },
  { id: 'd', status: 'cancelled', scheduled_for: NOW - HOUR },
 ];
 const plan = history.schedulePlan(rows, NOW);
 assert.deepEqual(plan.due.map((row) => row.id), ['a']);
 assert.deepEqual(plan.pending.map((row) => row.id), ['b']);
 assert.equal(plan.nextAtMs, NOW + HOUR);
});

test('selection: ids are cleaned, de-duplicated and capped', () => {
 assert.deepEqual(history.selection([' a ', 'a', '', null, 'b']), ['a', 'b']);
 assert.equal(history.selection(Array.from({ length: 90 }, (_, i) => 'x' + i)).length, 60);
 assert.deepEqual(history.selection('not a list'), []);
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
 const base = '/api/restaurants/' + restaurant.id;
 const doc = JSON.parse(JSON.stringify({ restaurant: data.RESTAURANT, categories: data.CATEGORIES, items: data.ITEMS }));
 doc.items[2].priceMinor += 100;
 const published = await call('PUT', '/api/restaurants/cafe-atlas/menu', doc, owner);
 assert.equal(published.status, 200, JSON.stringify(published.body));
 const draft = JSON.parse(JSON.stringify(doc));
 draft.items[0].priceMinor += 200;
 draft.items[1].available = false;
 draft.items[3].desc = { ...draft.items[3].desc, en: 'Seven vegetables, chickpeas, saffron.' };
 const made = await call('POST', base + '/menu/versions', draft, owner);
 assert.equal(made.status, 201, JSON.stringify(made.body));
 return { store, call, owner, base, doc, draft, versionId: made.body.version.id,
  advance: (ms) => { now += ms; } };
}

test('routes: several selected dishes roll forward as one version', async () => {
 const h = await harness();
 const ids = [h.draft.items[0].id, h.draft.items[1].id];
 const result = await h.call('POST', h.base + '/menu/versions/' + h.versionId + '/dishes/roll-forward',
  { itemIds: ids }, h.owner);
 assert.equal(result.status, 200, JSON.stringify(result.body));
 assert.equal(result.body.count, 2);
 assert.equal(result.body.version.versionNo, 3, 'one version for two dishes, not two versions');
 const versions = await h.call('GET', h.base + '/menu/versions', null, h.owner);
 assert.equal(versions.body.count, 3);
 const live = versions.body.versions.find((row) => row.versionNo === 3);
 assert.equal(live.summary.dishRollForward.count, 2, 'the summary names both dishes');
 const again = await h.call('POST', h.base + '/menu/versions/' + h.versionId + '/dishes/roll-forward',
  { itemIds: ids }, h.owner);
 assert.equal(again.status, 200);
 assert.equal(again.body.unchanged, true, 'a second run is a stated no-op');
 const empty = await h.call('POST', h.base + '/menu/versions/' + h.versionId + '/dishes/roll-forward',
  { itemIds: [] }, h.owner);
 assert.equal(empty.status, 400, 'nothing selected is refused, not guessed');
});

test('routes: a dish scheduled for a time goes live when that time comes', async () => {
 const h = await harness();
 const dish = h.draft.items[3];
 const at = NOW + 2 * HOUR;
 const made = await h.call('POST', h.base + '/menu/versions/' + h.versionId + '/dishes/'
  + encodeURIComponent(dish.id) + '/schedule', { atMs: at, note: 'lunch service' }, h.owner);
 assert.equal(made.status, 201, JSON.stringify(made.body));
 assert.equal(made.body.schedule.status, 'scheduled');
 assert.equal(made.body.schedule.atMs, at);
 const past = await h.call('POST', h.base + '/menu/versions/' + h.versionId + '/dishes/'
  + encodeURIComponent(dish.id) + '/schedule', { atMs: NOW - HOUR }, h.owner);
 assert.equal(past.status, 400, 'a time in the past is refused');

 const listed = await h.call('GET', h.base + '/menu/dish-schedules', null, h.owner);
 assert.equal(listed.body.count, 1);
 assert.equal(listed.body.nextAtMs, at);
 const early = await h.call('POST', h.base + '/menu/dish-schedules/run-due', {}, h.owner);
 assert.equal(early.body.ran, 0, 'nothing is due yet');

 h.advance(3 * HOUR);
 const run = await h.call('POST', h.base + '/menu/dish-schedules/run-due', {}, h.owner);
 assert.equal(run.body.ran, 1);
 assert.equal(run.body.results[0].ok, true);
 const after = await h.call('GET', h.base + '/menu/dish-schedules', null, h.owner);
 assert.equal(after.body.schedules[0].status, 'done');
 assert.ok(after.body.schedules[0].resultVersionNo >= 3, 'it says which version it produced');
 assert.equal(after.body.nextAtMs, null);

 const menu = await h.call('GET', '/api/restaurants/cafe-atlas');
 const liveDish = menu.body.menu.items.find((item) =>
  item.id === dish.id || item.id.endsWith(':' + dish.id));
 assert.equal(liveDish.desc.en, 'Seven vegetables, chickpeas, saffron.', 'the dish really changed');
});

test('routes: a dish history names what changed in each version', async () => {
 const h = await harness();
 const dish = h.draft.items[0];
 const path = h.base + '/menu/dishes/' + encodeURIComponent(dish.id) + '/history';
 const view = await h.call('GET', path, null, h.owner);
 assert.equal(view.status, 200, JSON.stringify(view.body));
 assert.equal(view.body.count, 2);
 assert.equal(view.body.timeline[0].change, 'added');
 assert.equal(view.body.timeline[1].change, 'changed');
 assert.deepEqual(view.body.timeline[1].changedLabels, ['price']);
 const missing = await h.call('GET', h.base + '/menu/dishes/nope/history', null, h.owner);
 assert.equal(missing.status, 404);
});
