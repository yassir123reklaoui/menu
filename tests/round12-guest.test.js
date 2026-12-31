// Round 12 guest slice: the platform client (fake fetch) and the guest
// wiring in app.js / index.html / sw.js / i18n.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const client = require('../js/platform-client.js');
const discovery = require('../js/discovery.js');
const i18n = require('../js/i18n.js');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

function storageOf(map) {
 return { getItem: (key) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null) };
}
function fakeFetch(handler) {
 const calls = [];
 const fetch = async (url, options) => {
  calls.push({ url, options: options || {} });
  const reply = handler(url, options || {}, calls.length);
  return {
   ok: reply.status >= 200 && reply.status < 300,
   status: reply.status,
   json: async () => reply.body,
  };
 };
 return { fetch, calls };
}
const ORDER = {
 id: 'oabc123', table: '4', mode: 'pickup', currency: 'MAD',
 guestName: 'Sara', guestPhone: '0600000000',
 subtotalMinor: 6500, discountMinor: 0, taxMinor: 0, serviceMinor: 0,
 deliveryMinor: 0, totalMinor: 6500,
 lines: [{ itemId: 'tagine', name: 'Chicken Tagine', qty: 1, unitMinor: 6500, lineMinor: 6500 }],
};

// ---------------------------------------------------------- platform client
test('unconfigured and file:// clients are no-ops that never fetch', async () => {
 const { fetch, calls } = fakeFetch(() => ({ status: 200, body: {} }));
 const bare = client.createClient({ fetch, storage: storageOf({}), root: {}, location: { protocol: 'https:' } });
 assert.equal(bare.configured(), false);
 assert.equal(bare.config().reason, 'unconfigured');
 const skipped = await bare.pushOrder(ORDER, 'cafe-atlas');
 assert.deepEqual(
  { ok: skipped.ok, skipped: skipped.skipped, queued: skipped.queued, reason: skipped.reason },
  { ok: false, skipped: true, queued: true, reason: 'unconfigured' });
 assert.deepEqual((await bare.listOrders('cafe-atlas')).orders, []);
 assert.equal(calls.length, 0, 'nothing was fetched');

 const file = client.createClient({
  fetch, storage: storageOf({ 'menu.v1.platformUrl': 'https://api.example.com' }),
  root: {}, location: { protocol: 'file:' },
 });
 assert.equal(file.configured(), false);
 assert.equal((await file.pushOrder(ORDER, 'cafe-atlas')).reason, 'file-protocol');
 assert.equal(calls.length, 0, 'file:// never fetches, even when configured');
});

test('config: localStorage (plain or wrapped) wins over window.MENU_PLATFORM_URL', async () => {
 const { fetch } = fakeFetch(() => ({ status: 201, body: { order: { id: ORDER.id } } }));
 const plain = client.createClient({
  fetch, storage: storageOf({ 'menu.v1.platformUrl': 'https://api.example.com/api/' }),
  root: { MENU_PLATFORM_URL: 'https://other.example.com' }, location: { protocol: 'https:' },
 });
 assert.equal(plain.baseUrl(), 'https://api.example.com', 'trailing /api and slash are tolerated');
 assert.equal(plain.configured(), true);

 const wrapped = client.createClient({
  fetch,
  storage: storageOf({ 'menu.v1.platformUrl': JSON.stringify({ schemaVersion: 1, value: 'http://localhost:8787/' }) }),
  root: {}, location: { protocol: 'http:' },
 });
 assert.equal(wrapped.baseUrl(), 'http://localhost:8787', 'MenuStore wrapper unwraps');

 const fromWindow = client.createClient({
  fetch, storage: storageOf({}), root: { MENU_PLATFORM_URL: 'https://win.example.com' },
  location: { protocol: 'https:' },
 });
 assert.equal(fromWindow.baseUrl(), 'https://win.example.com');

 const junk = client.createClient({
  fetch, storage: storageOf({ 'menu.v1.platformUrl': 'javascript:alert(1)' }),
  root: {}, location: { protocol: 'https:' },
 });
 assert.equal(junk.configured(), false, 'a non-http(s) value is not a platform');
});

test('pushOrder posts the order under its own id, table orders as dine-in', async () => {
 const { fetch, calls } = fakeFetch(() => ({ status: 201, body: { order: { id: ORDER.id, status: 'new' } } }));
 const api = client.createClient({
  fetch, storage: storageOf({ 'menu.v1.platformUrl': 'https://api.example.com' }),
  root: {}, location: { protocol: 'https:' },
 });
 const result = await api.pushOrder(ORDER, 'rst_1');
 assert.equal(result.ok, true);
 assert.equal(result.synced, true);
 assert.equal(calls.length, 1, 'a direct id needs no resolve round-trip');
 assert.equal(calls[0].url, 'https://api.example.com/api/restaurants/rst_1/orders');
 assert.equal(calls[0].options.method, 'POST');
 const body = JSON.parse(calls[0].options.body);
 assert.equal(body.id, ORDER.id, 'same id: the create is idempotent');
 assert.equal(body.mode, 'dine-in');
 assert.equal(body.table, '4');
 assert.deepEqual(body.guest, { name: 'Sara', phone: '0600000000' });
 assert.equal(body.totalMinor, 6500);
 assert.deepEqual(body.lines, [{ itemId: 'tagine', name: 'Chicken Tagine', qty: 1, unitMinor: 6500 }]);
});

test('pushOrder resolves a slug and local item ids through refresh, once', async () => {
 const { fetch, calls } = fakeFetch((url) => {
  if (url.endsWith('/api/restaurants/cafe-atlas/orders')) {
   return { status: 404, body: { error: { code: 'not-found', message: 'No such restaurant.' } } };
  }
  if (url.endsWith('/api/restaurants/cafe-atlas')) {
   return { status: 200, body: {
    restaurant: { id: 'rst_9', slug: 'cafe-atlas' },
    menu: { categories: [], items: [{ id: 'rst_9:tagine' }, { id: 'rst_9:tea' }] },
   } };
  }
  if (url.endsWith('/api/restaurants/rst_9/orders')) {
   return { status: 200, body: { order: { id: ORDER.id }, duplicate: true, idempotent: true } };
  }
  return { status: 500, body: {} };
 });
 const api = client.createClient({
  fetch, storage: storageOf({ 'menu.v1.platformUrl': 'https://api.example.com' }),
  root: {}, location: { protocol: 'https:' },
 });
 const result = await api.pushOrder(ORDER, 'cafe-atlas');
 assert.equal(result.ok, true);
 assert.equal(result.duplicate, true, 'a replayed push is answered, not duplicated');
 assert.deepEqual(calls.map((call) => call.url.replace('https://api.example.com', '')), [
  '/api/restaurants/cafe-atlas/orders',
  '/api/restaurants/cafe-atlas',
  '/api/restaurants/rst_9/orders',
 ]);
 const retryBody = JSON.parse(calls[2].options.body);
 assert.equal(retryBody.lines[0].itemId, 'rst_9:tagine', 'local item id mapped to the platform id');
 assert.equal(retryBody.id, ORDER.id);

 // The mapping is cached: the next push goes straight to the resolved id.
 const again = await api.pushOrder({ ...ORDER, id: 'odef456' }, 'cafe-atlas');
 assert.equal(again.ok, true);
 assert.equal(calls.length, 4);
 assert.ok(calls[3].url.endsWith('/api/restaurants/rst_9/orders'));
});

test('pushOrder failures stay queued and never throw', async () => {
 const down = client.createClient({
  fetch: async () => { throw new Error('socket gone'); },
  storage: storageOf({ 'menu.v1.platformUrl': 'https://api.example.com' }),
  root: {}, location: { protocol: 'https:' },
 });
 const network = await down.pushOrder(ORDER, 'rst_1');
 assert.deepEqual(
  { ok: network.ok, queued: network.queued, reason: network.reason },
  { ok: false, queued: true, reason: 'network' });

 const { fetch } = fakeFetch(() => ({
  status: 409, body: { error: { code: 'item-unavailable', message: 'tagine is not available' } },
 }));
 const refused = client.createClient({
  fetch, storage: storageOf({ 'menu.v1.platformUrl': 'https://api.example.com' }),
  root: {}, location: { protocol: 'https:' },
 });
 const conflict = await refused.pushOrder(ORDER, 'rst_1');
 assert.equal(conflict.ok, false);
 assert.equal(conflict.status, 409);
 assert.equal(conflict.code, 'item-unavailable');
 assert.equal(conflict.queued, true);

 assert.equal((await refused.pushOrder({ lines: [] }, 'rst_1')).reason, 'no-order-id');
 assert.equal((await refused.pushOrder(ORDER, '')).reason, 'no-restaurant');
});

test('listOrders sends the owner token; refresh re-reads the config', async () => {
 const stored = {};
 const { fetch, calls } = fakeFetch((url) => (url.includes('/orders')
  ? { status: 200, body: { count: 1, orders: [{ id: ORDER.id }] } }
  : { status: 200, body: { restaurant: { id: 'rst_1', slug: 'cafe-atlas' }, menu: { items: [] } } }));
 const api = client.createClient({
  fetch, storage: storageOf(stored), root: {}, location: { protocol: 'https:' },
 });
 assert.equal(api.configured(), false);
 stored['menu.v1.platformUrl'] = 'https://api.example.com';
 const refreshed = await api.refresh();
 assert.equal(refreshed.ok, true);
 assert.equal(api.configured(), true, 'refresh picks up a config written after load');

 const listed = await api.listOrders('rst_1', { token: 'tok123', sinceMs: 42 });
 assert.equal(listed.ok, true);
 assert.equal(listed.orders[0].id, ORDER.id);
 assert.ok(calls[0].url.endsWith('/api/restaurants/rst_1/orders?sinceMs=42'));
 assert.equal(calls[0].options.headers.authorization, 'Bearer tok123');
});

// ------------------------------------------------------------------- wiring
test('index.html: discovery tools, sync note, client loads before app.js', () => {
 const html = read('index.html');
 for (const id of ['cuisine-chips', 'discovery-tools', 'view-toggle', 'view-list-btn',
  'view-map-btn', 'saved-filter', 'restaurant-map', 'discovery-notice', 'sync-note']) {
  assert.ok(html.includes('id="' + id + '"') || html.includes('class="' + id + '"'), id + ' container exists');
 }
 const order = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1].split('?')[0]);
 assert.ok(order.indexOf('js/platform-client.js') !== -1, 'platform client is loaded');
 assert.ok(order.indexOf('js/platform-client.js') < order.indexOf('js/app.js'),
  'platform client loads before app.js');
 assert.ok(order.indexOf('platform/order-sync.js') < order.indexOf('js/app.js'),
  'order-sync reconciler loads before app.js');
 const sw = read('sw.js');
 assert.ok(sw.includes("'platform-client'"), 'sw.js precaches js/platform-client.js');
 assert.ok(sw.includes("'platform/order-sync.js'"), 'sw.js precaches platform/order-sync.js');
});

test('app.js: discovery, deep link, sync and QA wiring', () => {
 const app = read('js/app.js');
 // Discovery: cuisine + saved + view feed the pure view model, all persisted.
 assert.match(app, /cuisine: homeCuisine/);
 assert.match(app, /savedOnly: homeSavedOnly, savedIds: savedRestaurants/);
 assert.match(app, /MenuStore\.load\('savedRestaurants'/);
 assert.match(app, /MenuStore\.save\('savedRestaurants', savedRestaurants\)/);
 assert.match(app, /MenuDiscovery\.toggleSaved\(savedRestaurants/);
 assert.match(app, /MenuStore\.load\('discoveryView'/);
 assert.match(app, /MenuStore\.save\('discoveryView', homeView\)/);
 assert.match(app, /t\('cuisine\.' \+ cuisine\)/, 'cuisine chips are localized');
 // Card restructured: article + open button + save button, focal on the photo.
 assert.match(app, /el\('article', 'restaurant-card-wrap'\)/);
 assert.match(app, /el\('button', 'save-btn'/);
 assert.match(app, /objectPosition = MenuPhotos\.objectPosition\(card\.focal\)/);
 // Map: pins from mapPins, keyboard reachable, unmapped named.
 assert.match(app, /MenuDiscovery\.mapPins\(cards, homeOrigin\)/);
 assert.match(app, /setAttribute\('tabindex', '0'\)/);
 assert.match(app, /event\.key === 'Enter'/);
 assert.match(app, /t\('mapUnmapped'/);
 // Deep link both ways.
 assert.match(app, /params\.get\('r'\)/);
 assert.match(app, /candidate\.slug === deepSlug/);
 assert.match(app, /homeMissingSlug = deepSlug/);
 assert.match(app, /t\('restaurantNotFound', \{ slug: homeMissingSlug \}\)/);
 assert.match(app, /searchParams\.set\('r', slug\)/, 'openRestaurant writes ?r=<slug>');
 // Order sync: push on checkout, queue marking, online reconcile oldest-first.
 assert.match(app, /syncState: 'queued', synced: false/);
 assert.match(app, /syncOrderById\(appended\.order\.id\)/);
 assert.match(app, /MenuPlatformClient\.pushOrder\(order, platformRefFor\(order\)\)/);
 assert.match(app, /MenuPlatformOrderSync\.reconcile\(log, \[\]\)\.queue/);
 assert.match(app, /addEventListener\('online', \(\) => \{\n {2}updateOnline\(\); renderOutbox\(\); reconcileOrderSync\(\)/);
 assert.match(app, /syncState: 'synced'/);
 assert.match(app, /t\('syncConsoleNote'\)/);
 assert.match(app, /t\('syncQueuedNote', \{ n: pending \}\)/);
 // Owner QA fixes.
 assert.doesNotMatch(app, /rail-glow|positionRailGlow/, 'the floating glow is gone');
 assert.match(app, /function showMyOrders\(\) \{\n {2}if \(homeMode\) \{ homeMode = false; renderAll\(\); \}/,
  'My orders tab exits home mode first');
 assert.match(app, /\$\('my-orders-btn'\)\.addEventListener\('click', showMyOrders\)/,
  'hero chip shows and scrolls instead of toggling');
 assert.match(app, /scrollToId\('my-orders'\)/);
 assert.match(app, /const LANG_LABELS = \{ en:'EN', ar:'العربية', fr:'FR', es:'ES' \}/,
  'short language labels');
 // Focal: rail crop and hero crop.
 assert.match(app, /objectPosition\(MenuPhotos\.focalOf\(tileItem\)\)/, 'rail photo focal');
 assert.match(app, /objectPosition\(MenuPhotos\.focalOf\(item, 'hero'\)\)/, 'hero focalHero');
});

test('i18n: every cuisine and round-12 guest string exists in all four languages', () => {
 for (const cuisine of discovery.CUISINES) {
  for (const lang of i18n.LOCALES) {
   assert.notEqual(i18n.t(lang, 'cuisine.' + cuisine), 'cuisine.' + cuisine,
    lang + ' cuisine.' + cuisine);
  }
 }
 const keys = ['cuisineFilter', 'allCuisines', 'savedRestaurants', 'saveRestaurant',
  'removeSavedRestaurant', 'savedAdded', 'savedRemoved', 'savedEmpty', 'savedEmptyHint',
  'discoveryView', 'viewList', 'viewMap', 'mapLabel', 'mapUnmapped', 'mapNoPins',
  'restaurantNotFound', 'syncLocalOnlyNote', 'syncQueuedNote', 'syncSyncedNote',
  'orderSynced', 'orderSyncPending', 'orderLocalOnly'];
 for (const key of keys) {
  for (const lang of i18n.LOCALES) {
   assert.notEqual(i18n.t(lang, key), key, lang + '.' + key);
  }
 }
 const counts = i18n.LOCALES.map((lang) => Object.keys(i18n.STRINGS[lang]).length);
 // Round 13 adds 88 keys (the account box, the read-only server menu, the
 // re-order flags and the console's platform panel) to every locale, and round
 // 28 adds 15 for the console's save state, the Items filter and the branches.
 assert.deepEqual(counts, [1474, 1474, 1474, 1474], 'same key set in every language');
});
