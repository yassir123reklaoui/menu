// Round 18: console surfaces for round-17 APIs, offline-first guest queue
// with conflict resolution, kitchen throughput analytics, dish-level menu
// versioning, accessibility/RTL audit — plus the round-17 review fixes
// (ramp/history persisted and exposed; prep-learning apply needs menu-edit).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const analytics = require('../platform/kitchen-analytics.js');
const offline = require('../js/offline-queue.js');
const focusTrap = require('../js/focus-trap.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const MINUTE = 60000;
const DAY = 86400000;
const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

function menuDoc(taginePrice, teaPrice) {
 return {
  restaurant: { name: { en: 'Café Atlas' }, city: 'Tétouan', country: 'MA',
   lat: 35.5785, lng: -5.3684, currency: 'MAD', timezone: 'Africa/Casablanca',
   whatsapp: '212600000000', cuisines: ['cafe'], slug: 'cafe-atlas', published: true },
  categories: [{ id: 'mains', name: { en: 'Mains' }, sort: 1 }],
  items: [
   { id: 'tagine', categoryId: 'mains', name: { en: 'Chicken Tagine' },
    priceMinor: taginePrice || 6500, sort: 1, prepMinutes: 25, station: 'grill' },
   { id: 'tea', categoryId: 'mains', name: { en: 'Mint Tea' },
    priceMinor: teaPrice || 2000, sort: 2, prepMinutes: 4, station: 'bar' },
  ],
 };
}
async function harness() {
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const api = createApi({ store, now: () => now, local: true, env: {} });
 const call = (method, path, body, headers) =>
  api.handle({ method, path, body, headers: headers || {} });
 const signed = await call('POST', '/api/sessions', OWNER);
 assert.equal(signed.status, 201, JSON.stringify(signed.body));
 const owner = { authorization: 'Bearer ' + signed.body.token };
 const restaurant = await store.first('restaurants', {});
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 return { store, api, call, owner, restaurant,
  advance: (ms) => { now += ms; }, now: () => now };
}

// ---------------------------------------------------------- review fixes --
test('review: the ramp, its index and its history survive a save and are exposed', async () => {
 const h = await harness();
 const base = '/api/restaurants/' + h.restaurant.id;
 const draft = await h.call('POST', base + '/menu/versions', menuDoc(7000), h.owner);
 const created = await h.call('POST', base + '/menu/rollouts',
  { versionId: draft.body.version.id, percent: 10 }, h.owner);
 const id = created.body.rollout.id;
 await h.store.update('menu_rollouts', id, { status: 'rolling-out' });
 const ramp = await h.call('POST', base + '/menu/rollouts/' + id + '/ramp',
  { ramp: [{ percent: 10, holdMinutes: 30 }, { percent: 100, holdMinutes: 0 }],
   startIndex: 99 }, h.owner);
 assert.equal(ramp.status, 200, JSON.stringify(ramp.body));
 assert.equal(ramp.body.rollout.rampIndex, 1, 'start index clamped into the plan');
 assert.deepEqual(ramp.body.rollout.ramp.map((step) => step.percent), [10, 100]);
 assert.ok(ramp.body.rollout.history.some((entry) => entry.action === 'ramp-plan'),
  'the ramp-plan history entry is persisted, not dropped');
 const named = await h.call('POST', base + '/menu/rollouts/' + id + '/named-list',
  { guests: [{ guestKey: 'g1' }, { guestKey: 'g2', version: 'current' }] }, h.owner);
 assert.equal(named.status, 200, JSON.stringify(named.body));
 assert.ok(named.body.rollout.history.some((entry) => entry.action === 'named-list'),
  'the named-list history entry is persisted');
 const listed = await h.call('GET', base + '/menu/rollouts', null, h.owner);
 const view = listed.body.rollouts.find((row) => row.id === id);
 assert.equal(view.ramp.length, 2, 'the list view carries the ramp for the console');
 assert.ok(view.history.length >= 2, 'the list view carries the audit trail');
});

test('review: a kitchen account cannot apply prep-learning (menu-edit only)', async () => {
 const h = await harness();
 const base = '/api/restaurants/' + h.restaurant.id;
 const invite = await h.call('POST', base + '/staff/invites',
  { email: 'kitchen@cafe-atlas.test', role: 'kitchen' }, h.owner);
 assert.equal(invite.status, 201, JSON.stringify(invite.body));
 const accepted = await h.call('POST', '/api/staff/invites/accept',
  { token: invite.body.token, name: 'kitchen', password: 'staff-pass-123' });
 assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
 const kitchen = { authorization: 'Bearer ' + accepted.body.token };
 const menu = await h.call('GET', '/api/restaurants/cafe-atlas');
 const tagine = menu.body.menu.items.find((item) => item.id.endsWith(':tagine'));
 const refused = await h.call('POST', base + '/kitchen/prep-learning/apply',
  { items: [{ itemId: tagine.id, minutes: 99 }] }, kitchen);
 assert.equal(refused.status, 403, 'kitchen reads the queue; it does not edit the menu');
 const allowed = await h.call('POST', base + '/kitchen/prep-learning/apply',
  { items: [{ itemId: tagine.id, minutes: 31 }] }, h.owner);
 assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
});

// ------------------------------------------------------- task 2: offline --
test('offline: queue folds repeat edits, keeps the true base, replays in order', () => {
 let queue = offline.enqueue([], { kind: 'cart', itemId: 'tagine', base: 1, desired: 2, atMs: 1 });
 queue = offline.enqueue(queue, { kind: 'cart', itemId: 'tagine', base: 2, desired: 3, atMs: 2 });
 queue = offline.enqueue(queue, { kind: 'favourite', itemId: 'tea', base: false, desired: true, atMs: 3 });
 assert.equal(queue.length, 2, 'one decision per dish');
 assert.equal(queue[0].base, 1, 'base is what the guest first saw');
 assert.equal(queue[0].desired, 3);
 const undone = offline.enqueue(queue, { kind: 'favourite', itemId: 'tea', base: true, desired: false, atMs: 4 });
 assert.equal(undone.length, 1, 'toggling back to base cancels the queued action');
});

test('offline: resolution names the winner — applied, merged, already, conflict', () => {
 const queue = [
  { kind: 'cart', itemId: 'a', base: 1, desired: 3, seq: 1, atMs: 1 },
  { kind: 'cart', itemId: 'b', base: 1, desired: 2, seq: 2, atMs: 2 },
  { kind: 'cart', itemId: 'c', base: 2, desired: 0, seq: 3, atMs: 3 },
  { kind: 'favourite', itemId: 'd', base: false, desired: true, seq: 4, atMs: 4 },
  { kind: 'favourite', itemId: 'e', base: true, desired: false, seq: 5, atMs: 5 },
 ];
 // a: untouched elsewhere -> applied. b: both added -> merged (3 + 1).
 // c: queued removal vs other device raised qty -> conflict, theirs kept.
 // d: already favourite elsewhere -> already. e: untouched -> applied.
 const resolved = offline.resolve(queue, { cart: { a: 1, b: 3, c: 5 }, favourites: ['d', 'e'] });
 assert.deepEqual(resolved.results.map((row) => row.outcome),
  ['applied', 'merged', 'conflict', 'already', 'applied']);
 assert.deepEqual(resolved.results.map((row) => row.winner),
  ['this-device', 'both', 'other-device', 'same', 'this-device']);
 assert.equal(resolved.cart.a, 3);
 assert.equal(resolved.cart.b, 4, 'adds combine: current 3 + queued +1');
 assert.equal(resolved.cart.c, 5, 'a removal never silently beats another device');
 assert.deepEqual(resolved.favourites, ['d']);
 assert.equal(resolved.conflicts.length, 1);
});

// ----------------------------------------------------- task 3: analytics --
test('analytics: station cycle, late by hour/dish and the weekly digest', () => {
 const items = [
  { id: 'tagine', name: { en: 'Tagine' }, station: 'grill' },
  { id: 'tea', name: { en: 'Tea' }, station: 'bar' },
 ];
 const order = (id, daysAgo, hour, cycle, promise, itemId) => {
  const created = NOW - daysAgo * DAY - (12 - hour) * 60 * MINUTE;
  return { id, created_at: created, ready_at: created + cycle * MINUTE,
   estimate_minutes: promise, lines_json: [{ itemId, qty: 1 }] };
 };
 const orders = [
  order('o1', 1, 19, 40, 25, 'tagine'), // late, evening
  order('o2', 1, 19, 30, 25, 'tagine'), // late, evening
  order('o3', 2, 12, 20, 25, 'tagine'),
  order('o4', 2, 12, 6, 10, 'tea'),
  order('o5', 10, 12, 50, 25, 'tagine'), // prior week, very late
  { id: 'open', created_at: NOW - MINUTE, ready_at: null, lines_json: [] },
 ];
 const model = analytics.build({ orders, items, nowMs: NOW, tzOffsetMinutes: 0 });
 assert.equal(model.totals.orders, 4, 'only measured orders in the window count');
 assert.equal(model.totals.late, 2);
 assert.equal(model.digest.medianCycleMinutes, 25);
 assert.equal(model.digest.prior.orders, 1);
 assert.equal(model.digest.slowestStation, 'grill');
 const grill = model.stations.find((row) => row.station === 'grill');
 assert.equal(grill.medianCycleMinutes, 30);
 const evening = model.byHour.find((row) => row.hour === 19);
 assert.equal(evening.lateRate, 1);
 assert.equal(model.byDish[0].itemId, 'tagine');
 assert.equal(model.digest.latestDish.itemId, 'tagine');
});

test('analytics route: measured orders only, kitchen-time hours', async () => {
 const h = await harness();
 const base = '/api/restaurants/' + h.restaurant.id;
 const menu = await h.call('GET', '/api/restaurants/cafe-atlas');
 const tagine = menu.body.menu.items.find((item) => item.id.endsWith(':tagine'));
 const inserted = await h.store.insert('orders', {
  id: 'measured-1', restaurant_id: h.restaurant.id, status: 'done',
  created_at: NOW - DAY, ready_at: NOW - DAY + 40 * MINUTE,
  prep_estimate_minutes: 25, total_minor: 6500,
  updated_at: NOW - DAY,
 });
 const lineInserted = await h.store.insert('order_lines', {
  id: 'measured-1-line', order_id: 'measured-1', item_id: tagine.id,
  name: 'Chicken Tagine', qty: 1, unit_minor: 6500,
  line_minor: 6500,
 });
 assert.equal(lineInserted.ok, true, JSON.stringify(lineInserted));
 assert.equal(inserted.ok, true, JSON.stringify(inserted));
 const result = await h.call('GET', base + '/kitchen/analytics', null, h.owner);
 assert.equal(result.status, 200, JSON.stringify(result.body));
 assert.equal(result.body.digest.orders, 1);
 assert.equal(result.body.digest.late, 1);
 assert.equal(result.body.stations[0].station, 'grill');
 const anon = await h.call('GET', base + '/kitchen/analytics');
 assert.equal(anon.status, 401);
 // Review fix: prep-learning reads order_lines, so a measured order is a sample.
 const learn = await h.call('GET', base + '/kitchen/prep-learning', null, h.owner);
 assert.equal(learn.body.samples, 1, 'prep-learning sees the measured order');
});

// ----------------------------------------------- task 4: dish versioning --
test('dish versions: per-dish diff, roll one dish forward, audit names it', async () => {
 const h = await harness();
 const base = '/api/restaurants/' + h.restaurant.id;
 // v-next: tagine 7000, tea 2500. Live stays 6500/2000.
 const draft = await h.call('POST', base + '/menu/versions', menuDoc(7000, 2500), h.owner);
 assert.equal(draft.status, 201, JSON.stringify(draft.body));
 const versionId = draft.body.version.id;
 const diff = await h.call('GET',
  base + '/menu/versions/' + versionId + '/diff/live', null, h.owner);
 assert.equal(diff.status, 200, JSON.stringify(diff.body));
 assert.equal(diff.body.dishes.length, 2);
 const tagineDiff = diff.body.dishes.find((dish) => dish.name === 'Chicken Tagine');
 assert.equal(tagineDiff.changes.priceMinor.from, 7000);
 assert.equal(tagineDiff.changes.priceMinor.to, 6500);

 const rolled = await h.call('POST',
  base + '/menu/versions/' + versionId + '/dishes/tagine/roll-forward', {}, h.owner);
 assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
 assert.equal(rolled.body.unchanged, false);
 assert.equal(rolled.body.change, 'changed');
 const live = await h.call('GET', '/api/restaurants/cafe-atlas');
 const items = Object.fromEntries(live.body.menu.items
  .map((item) => [item.id.split(':').pop(), item.priceMinor]));
 assert.equal(items.tagine, 7000, 'the rolled dish is live');
 assert.equal(items.tea, 2000, 'the other dish did not move — no full republish');

 const again = await h.call('POST',
  base + '/menu/versions/' + versionId + '/dishes/tagine/roll-forward', {}, h.owner);
 assert.equal(again.body.unchanged, true, 'already matching is a stated no-op');

 const versions = await h.call('GET', base + '/menu/versions?includeSnapshot=false',
  null, h.owner);
 const newest = versions.body.versions[0];
 assert.equal(newest.summary.dishRollForward.name, 'Chicken Tagine');
 assert.equal(newest.summary.dishRollForward.change, 'changed');
 assert.match(newest.summary.text, /Chicken Tagine/);
 const audit = await h.call('GET', base + '/audit', null, h.owner);
 assert.ok(JSON.stringify(audit.body).includes('menu.dish.roll-forward'),
  'the audit trail names the single-dish move');
});

// ------------------------------------------------------ task 5: a11y/RTL --
test('focus: Tab wraps in a trap, arrows walk a tablist (RTL-aware)', () => {
 assert.equal(focusTrap.nextIndex(3, 2, 'Tab'), 0);
 assert.equal(focusTrap.nextIndex(3, 0, 'Tab', { shiftKey: true }), 2);
 assert.equal(focusTrap.nextIndex(3, 1, 'Tab'), null, 'mid-list Tab is the browser’s');
 assert.equal(focusTrap.nextIndex(4, 0, 'ArrowRight'), 1);
 assert.equal(focusTrap.nextIndex(4, 0, 'ArrowRight', { rtl: true }), 3,
  'in RTL, ArrowRight moves back');
 assert.equal(focusTrap.nextIndex(4, 2, 'ArrowLeft', { rtl: true }), 3);
 assert.equal(focusTrap.nextIndex(4, 2, 'Home'), 0);
 assert.equal(focusTrap.nextIndex(4, 2, 'End'), 3);
});

function luminance(hex) {
 const channels = [1, 3, 5].map((index) => {
  const value = parseInt(hex.slice(index, index + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
 });
 return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a, b) {
 const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
 return (hi + 0.05) / (lo + 0.05);
}
function cssVars(block) {
 const vars = {};
 for (const match of block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})/g)) {
  vars[match[1]] = match[2];
 }
 return vars;
}
test('a11y: AA contrast for text pairs in light and dark, console included', () => {
 const css = read('styles.css');
 // 31.0: light tokens in :root, dark tokens in html[data-theme="dark"].
 const lightBlock = css.slice(css.indexOf(':root{'), css.indexOf('html[data-theme="dark"]'));
 const light = cssVars(lightBlock);
 light['--accent'] = light['--green']; // var() alias in 31.0
 light['--accent-ink'] = '#ffffff';
 const darkStart = css.indexOf('html[data-theme="dark"]{');
 const darkBlock = css.slice(darkStart, css.indexOf('@media (prefers-color-scheme: dark)', darkStart));
 assert.ok(darkBlock.includes('--bg:#0D1712'), 'dark palette');
 const dark = { ...light, ...cssVars(darkBlock) };
 for (const [name, vars] of [['light', light], ['dark', dark]]) {
  for (const [fg, bg] of [['--ink', '--bg'], ['--ink', '--card'],
   ['--muted', '--bg'], ['--muted', '--card'],
   ['--accent-ink', '--accent'], ['--ok', '--ok-soft'],
   ['--warn', '--warn-soft'], ['--danger', '--card']]) {
   assert.ok(vars[fg] && vars[bg], name + ' defines ' + fg + '/' + bg);
   assert.ok(contrast(vars[fg], vars[bg]) >= 4.5,
    name + ' ' + fg + ' on ' + bg + ' = ' + contrast(vars[fg], vars[bg]).toFixed(2));
  }
 }
});

test('RTL: no physical side properties sneak into the logical layout', () => {
 const css = read('styles.css');
 const offenders = [];
 css.split('\n').forEach((line, index) => {
  // The two pre-existing lines are the guest name/address fields, which set
  // direction explicitly per language — justified, and only those.
  if (/guest-name|#address/.test(line)) return;
  if (line.trim() === 'direction: ltr; text-align: left; unicode-bidi: isolate;') return;
  if (/\b(margin|padding|border)-(left|right)\b|text-align:\s*(left|right)\b/.test(line)) {
   offenders.push((index + 1) + ': ' + line.trim());
  }
 });
 assert.deepEqual(offenders, []);
});

// ------------------------------------------------- task 1: surfaces exist --
test('console surfaces: ramp, board, prep, analytics, dish versions, keep card', () => {
 const admin = read('js/admin.js');
 for (const marker of ['renderRolloutOps', 'renderStationBoardCard',
  'renderPrepLearningCard', 'renderKitchenAnalyticsCard',
  'renderDishVersionsCard', '/kitchen/board', '/kitchen/prep-learning',
  '/kitchen/analytics', '/named-list', '/ramp/advance', '/funnel',
  'roll-forward']) {
  assert.ok(admin.includes(marker), 'admin.js wires ' + marker);
 }
 const app = read('js/app.js');
 for (const marker of ['guestKeepProfile', 'replayOfflineQueue',
  'queueOffline', 'MenuFocusTrap.trapKeydown']) {
  assert.ok(app.includes(marker), 'app.js wires ' + marker);
 }
 const index = read('index.html');
 assert.ok(index.includes('account-keep-profile'), 'retention/keep card in the account sheet');
 assert.ok(index.includes('js/offline-queue.js') && index.includes('js/focus-trap.js'));
 assert.ok(read('admin.html').includes('js/focus-trap.js'));
 // Ramp / named-list text shapes round-trip.
 const pure = admin.slice(admin.indexOf('// round14-pure:start'),
  admin.indexOf('// round14-pure:end'));
 const helpers = new Function(pure + '; return { r18ParseRamp, r18FormatRamp,'
  + ' r18ParseNamedList, r18FormatNamedList };')();
 assert.deepEqual(helpers.r18ParseRamp('10:60, 50:120, 100:0'),
  [{ percent: 10, holdMinutes: 60 }, { percent: 50, holdMinutes: 120 },
   { percent: 100, holdMinutes: 0 }]);
 assert.equal(helpers.r18FormatRamp([{ percent: 10, holdMinutes: 60 }]), '10:60');
 assert.deepEqual(helpers.r18ParseNamedList('g1\ng2:current\n'),
  [{ guestKey: 'g1', version: 'candidate' },
   { guestKey: 'g2', version: 'current' }]);
 assert.equal(helpers.r18FormatNamedList(
  [{ guestKey: 'g2', version: 'current' }]), 'g2:current');
});
