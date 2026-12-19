// Round 20 routes: queue ready hand-off, digest delivery, dish schedule
// safety hold/approve, station roster comparison, offline/deep-link wiring.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const mail = require('../platform/mail.js');
const notify = require('../platform/notify.js');
const data = require('../js/data.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0); // Friday
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const HOUR = 3600000;
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

async function harness(opts) {
 const given = opts || {};
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const sent = [];
 const mailer = given.mailer === undefined
  ? mail.createMailer({ send: async (m) => { sent.push(m); return { id: 'm1' }; } })
  : given.mailer;
 const api = createApi({ store, now: () => now, local: true, env: {}, mailer });
 const call = (method, p, body, headers) => api.handle({ method, path: p, body, headers: headers || {} });
 const signed = await call('POST', '/api/sessions', OWNER);
 const owner = { authorization: 'Bearer ' + signed.body.token };
 const restaurant = await store.first('restaurants', { slug: 'cafe-atlas' });
 const base = '/api/restaurants/' + restaurant.id;
 const doc = JSON.parse(JSON.stringify(
  { restaurant: data.RESTAURANT, categories: data.CATEGORIES, items: data.ITEMS }));
 const published = await call('PUT', '/api/restaurants/cafe-atlas/menu', doc, owner);
 assert.equal(published.status, 200, JSON.stringify(published.body));
 return { store, call, owner, base, doc, restaurant, sent,
  advance: (ms) => { now += ms; } };
}
async function draftWith(h, mutate) {
 const draft = JSON.parse(JSON.stringify(h.doc));
 mutate(draft);
 const made = await h.call('POST', h.base + '/menu/versions', draft, h.owner);
 assert.equal(made.status, 201, JSON.stringify(made.body));
 return { draft, versionId: made.body.version.id };
}

test('dish safety: allergen dropped is held at run-due, then approved and applied', async () => {
 const h = await harness();
 const { draft, versionId } = await draftWith(h, (d) => {
  const dish = d.items.find((i) => i.id === 'briouat');
  dish.allergens = ['sesame', 'gluten']; // nuts silently dropped
 });
 const dish = draft.items.find((i) => i.id === 'briouat');
 const made = await h.call('POST', h.base + '/menu/versions/' + versionId
  + '/dishes/' + encodeURIComponent(dish.id) + '/schedule',
  { atMs: NOW + HOUR }, h.owner);
 assert.equal(made.status, 201, JSON.stringify(made.body));
 assert.deepEqual(made.body.schedule.safety.reasons, ['allergen-dropped']);
 assert.deepEqual(made.body.schedule.safety.droppedAllergens, ['nuts']);
 h.advance(2 * HOUR);
 const run = await h.call('POST', h.base + '/menu/dish-schedules/run-due', {}, h.owner);
 assert.equal(run.body.results[0].held, true);
 assert.deepEqual(run.body.results[0].reasons, ['allergen-dropped']);
 const listed = await h.call('GET', h.base + '/menu/dish-schedules', null, h.owner);
 assert.equal(listed.body.schedules[0].status, 'held');
 const menu = await h.call('GET', '/api/restaurants/cafe-atlas');
 const live = menu.body.menu.items.find((i) => i.id.endsWith(':briouat'));
 assert.ok(live.allergens.includes('nuts'), 'held change did not go live');
 const approved = await h.call('POST', h.base + '/menu/dish-schedules/'
  + listed.body.schedules[0].id + '/approve', {}, h.owner);
 assert.equal(approved.body.schedule.status, 'scheduled');
 assert.ok(approved.body.schedule.approvedBy);
 const rerun = await h.call('POST', h.base + '/menu/dish-schedules/run-due', {}, h.owner);
 assert.equal(rerun.body.results[0].ok, true, JSON.stringify(rerun.body));
 const after = await h.call('GET', '/api/restaurants/cafe-atlas');
 assert.ok(!after.body.menu.items.find((i) => i.id.endsWith(':briouat'))
  .allergens.includes('nuts'), 'approved change applied');
});

test('dish safety: a clean scheduled change still applies without approval', async () => {
 const h = await harness();
 const { draft, versionId } = await draftWith(h, (d) => {
  d.items.find((i) => i.id === 'tagine').priceMinor += 500;
 });
 const made = await h.call('POST', h.base + '/menu/versions/' + versionId
  + '/dishes/tagine/schedule', { atMs: NOW + HOUR }, h.owner);
 assert.equal(made.body.schedule.safety.ok, true);
 h.advance(2 * HOUR);
 const run = await h.call('POST', h.base + '/menu/dish-schedules/run-due', {}, h.owner);
 assert.equal(run.body.results[0].ok, true);
 assert.ok(!run.body.results[0].held);
});

test('digest: email send carries CSV attachment and verdict subject', async () => {
 const h = await harness();
 const patched = await h.call('PATCH', h.base, {
  digestDelivery: { enabled: true, channel: 'email', weekday: 1, hour: 8,
   email: 'owner@example.com' },
  analyticsTargets: { lateRatePct: 10 },
 }, h.owner);
 assert.equal(patched.status, 200, JSON.stringify(patched.body));
 assert.equal(patched.body.restaurant.digestDelivery.email, 'owner@example.com');
 const analytics = await h.call('GET', h.base + '/kitchen/analytics', null, h.owner);
 assert.equal(analytics.body.digestDelivery.plan.ok, true);
 assert.match(analytics.body.digestDelivery.subject, /weekly kitchen digest/);
 assert.ok(analytics.body.digestDelivery.nextAtMs > NOW);
 const run = await h.call('POST', h.base + '/kitchen/digest-delivery/run',
  { force: true }, h.owner);
 assert.equal(run.body.delivered, true, JSON.stringify(run.body));
 assert.equal(h.sent.length, 1);
 assert.equal(h.sent[0].to, 'owner@example.com');
 assert.equal(h.sent[0].attachments[0].filename, 'kitchen-digest.csv');
 assert.match(h.sent[0].attachments[0].content, /section,key,value/);
 assert.match(h.sent[0].subject, /late .*target 10%/);
 const again = await h.call('POST', h.base + '/kitchen/digest-delivery/run', {}, h.owner);
 assert.equal(again.body.reason, 'not-due', 'scheduled run does not double-send');
});

test('digest: no transport is a stated refusal, never a pretend send', async () => {
 const h = await harness({ mailer: mail.createMailer() });
 await h.call('PATCH', h.base, {
  digestDelivery: { enabled: true, channel: 'email', weekday: 1, hour: 8,
   email: 'owner@example.com' } }, h.owner);
 const run = await h.call('POST', h.base + '/kitchen/digest-delivery/run',
  { force: true }, h.owner);
 assert.equal(run.body.delivered, false);
 assert.equal(run.body.reason, 'mail-not-configured');
 const analytics = await h.call('GET', h.base + '/kitchen/analytics', null, h.owner);
 assert.equal(analytics.body.digestDelivery.lastReason, 'mail-not-configured');
 const push = await h.call('PATCH', h.base, {
  digestDelivery: { enabled: true, channel: 'push', weekday: 1, hour: 8 } }, h.owner);
 assert.equal(push.status, 200);
 const pushRun = await h.call('POST', h.base + '/kitchen/digest-delivery/run',
  { force: true }, h.owner);
 assert.equal(pushRun.body.delivered, false);
 assert.equal(pushRun.body.reason, 'push-not-configured');
});

test('roster: saved plan compares against measured station load', async () => {
 const h = await harness();
 // One order at 17:05 UTC; Casablanca is UTC+0 on this December date.
 const placed = Date.UTC(2026, 11, 17, 17, 5, 0);
 const order = await h.store.insert('orders', {
  id: 'ord-r20', restaurant_id: h.restaurant.id, status: 'done',
  table_label: '7', total_minor: 6500, currency: 'MAD',
  created_at: placed, updated_at: placed + 20 * 60000,
  ready_at: placed + 20 * 60000 });
 assert.equal(order.ok, true, JSON.stringify(order));
 const line = await h.store.insert('order_lines', {
  id: 'line-r20', order_id: 'ord-r20', item_id: h.restaurant.id + ':tagine',
  name: 'Tagine', qty: 4, unit_minor: 6500, line_minor: 26000 });
 assert.equal(line.ok, true, JSON.stringify(line));
 // Review fix 2: a tagine is grill work by the same routing the board uses,
 // so the plan that meets it is a grill plan, not an "other" one.
 const patched = await h.call('PATCH', h.base,
  { staffingRoster: { hours: { 17: { grill: 1 } } } }, h.owner);
 assert.equal(patched.status, 200, JSON.stringify(patched.body));
 assert.equal(patched.body.restaurant.staffingRoster.hours['17'].grill, 1);
 const analytics = await h.call('GET', h.base + '/kitchen/analytics', null, h.owner);
 const rows = analytics.body.roster.comparison.rows;
 assert.ok(rows.length >= 1, JSON.stringify(rows));
 const row = rows.find((r) => r.hour === 17 && r.station === 'grill');
 assert.ok(row, 'measured hour present: ' + JSON.stringify(rows));
 assert.ok(row.measuredPrepMinutes > 0, JSON.stringify(rows));
 assert.ok(row.neededHands >= 1);
 assert.equal(row.plannedHands, 1);
});

test('queue: ready order reports ready state, table and deep link', async () => {
 const h = await harness();
 const placed = NOW - 10 * 60000;
 await h.store.insert('orders', {
  id: 'ord-ready', restaurant_id: h.restaurant.id, status: 'ready',
  table_label: '7', total_minor: 1500, currency: 'MAD',
  created_at: placed, updated_at: NOW, ready_at: NOW });
 const queue = await h.call('GET', '/api/orders/ord-ready/queue');
 assert.equal(queue.status, 200, JSON.stringify(queue.body));
 assert.equal(queue.body.state, 'ready');
 assert.equal(queue.body.ready, true);
 assert.equal(queue.body.table, '7');
 assert.equal(queue.body.position, null);
 assert.equal(queue.body.deepLink, 'index.html?order=ord-ready');
 const note = notify.build({ kind: 'order-ready',
  order: { id: 'ord-ready', table: '7', guestPhone: '212600111222' },
  restaurant: { name: { en: 'Café Atlas' } }, lang: 'en' });
 assert.equal(note.push.url, 'index.html?order=ord-ready',
  'push opens the tracking card directly');
});

test('wiring: guest accepts ?track=, ready card, offline replay on load', () => {
 const app = read('js/app.js');
 assert.match(app, /params\.get\('track'\)/);
 assert.match(app, /guest\.r20\.queueReadyTable/);
 assert.match(app, /is-ready/);
 assert.match(app, /if \(navigator\.onLine\) replayOfflineQueue\(\)/);
 const admin = read('js/admin.js');
 assert.match(admin, /renderDigestDelivery/);
 assert.match(admin, /renderRoster/);
 assert.match(admin, /scheduleApprove/);
 assert.match(read('index.html'), /platform\/round20\.js/);
 assert.match(read('admin.html'), /platform\/round20\.js/);
 assert.match(read('sw.js'), /platform\/round20\.js/);
 assert.equal(JSON.parse(read('version.json')).version, JSON.parse(read('package.json')).version);
});
