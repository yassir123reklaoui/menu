// Round 14 guest: live order tracking, kitchen poll merge, guest account v2
// (conflicts, sharing, export, delete), photo variants and the map markup.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const clientModule = require('../js/platform-client.js');
const tracking = require('../js/tracking.js');
const discovery = require('../js/discovery.js');
const guestAccount = require('../js/guest-account.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function storageStub(initial) {
 const memory = new Map(Object.entries(initial || {}));
 return {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
  raw: memory,
 };
}
function fakeClient(routes, calls) {
 return clientModule.createClient({
  storage: storageStub({ 'menu.v1.platformUrl': 'https://api.example.test' }),
  location: { protocol: 'https:' },
  fetch: async (url, options) => {
   const route = new URL(url).pathname;
   if (calls) calls.push({ route, method: (options && options.method) || 'GET',
    body: options && options.body ? JSON.parse(options.body) : null });
   const answer = routes[route];
   if (!answer) return { ok: false, status: 404, json: async () => ({ error: { code: 'not-found', message: 'no' } }) };
   if (answer.throw) throw new Error('network down');
   return { ok: answer.status < 300, status: answer.status, json: async () => answer.body };
  },
 });
}

test('order status reads the platform by id and normalises done/history/updated', async () => {
 const calls = [];
 const client = fakeClient({
  '/api/orders/o-1': { status: 200, body: { order: {
   id: 'o-1', status: 'done', createdAt: NOW - 3600000, updatedAt: NOW,
   money: { totalMinor: 4400, currency: 'MAD' },
   lines: [{ itemId: 'tagine', name: 'Tagine', qty: 2, unitMinor: 2200 }],
   statusHistory: [
    { status: 'new', atMs: NOW - 3600000 }, { status: 'preparing', atMs: NOW - 2400000 },
    { status: 'ready', atMs: NOW - 600000 }, { status: 'done', atMs: NOW },
   ],
  } } },
 }, calls);
 const result = await client.orderStatus('o-1');
 assert.equal(result.ok, true);
 assert.equal(result.currentStatus, 'served', 'platform done reads as served');
 assert.equal(result.history.length, 4);
 assert.equal(result.lastUpdatedMs, NOW);
 assert.equal(calls[0].route, '/api/orders/o-1');

 const snap = tracking.fromPlatform(result.payload, { n: 'Atlas', z: 'Africa/Casablanca' });
 assert.equal(snap.i, 'o-1');
 assert.equal(snap.m, 4400);
 assert.deepEqual(snap.h.map((entry) => entry[0]), ['new', 'preparing', 'ready', 'served']);
 assert.equal(tracking.currentStatus(snap), 'served');
 assert.equal(tracking.lastUpdatedMs(snap), NOW);
 assert.equal(tracking.timeline(snap).filter((step) => step.reached).length, 4);
});

test('order status falls back to /status, and unreachable is stated not hidden', async () => {
 const client = fakeClient({
  '/api/orders/o-2/status': { status: 200, body: { status: 'preparing', updatedAt: NOW,
   history: [['new', NOW - 1000], ['preparing', NOW]] } },
  '/api/orders/o-3': { throw: true },
 });
 const viaStatus = await client.orderStatus('o-2');
 assert.equal(viaStatus.ok, true);
 assert.equal(viaStatus.currentStatus, 'preparing');
 assert.equal(viaStatus.history.length, 2);

 const down = await client.orderStatus('o-3');
 assert.equal(down.ok, false);
 assert.equal(down.unreachable, true);

 const unconfigured = clientModule.createClient({ storage: storageStub({}), location: { protocol: 'https:' },
  fetch: async () => { throw new Error('must not fetch'); } });
 const skipped = await unconfigured.orderStatus('o-1');
 assert.equal(skipped.ok, false);
 assert.equal(skipped.skipped, true);
 assert.equal(skipped.unreachable, true, 'the page can say unreachable + local fallback');
});

test('tracking folds a sparse/cancelled platform answer over the local snapshot', () => {
 const local = tracking.fromLocalOrder(
  { id: 'o-9', atMs: NOW - 1000, totalMinor: 900, currency: 'MAD', table: '4',
   lines: [{ qty: 1, name: 'Harira', unitMinor: 900, lineMinor: 900 }],
   statusHistory: [{ status: 'new', atMs: NOW - 1000 }] },
  { name: { en: 'Atlas' }, timezone: 'Africa/Casablanca' });
 assert.equal(local.source, 'device');
 const cancelled = tracking.fromPlatform(
  { status: 'cancelled', updatedAt: NOW, history: [['new', NOW - 1000], ['cancelled', NOW]] }, local);
 assert.equal(cancelled.cancelled, true);
 assert.equal(tracking.currentStatus(cancelled), 'cancelled');
 assert.equal(cancelled.m, 900, 'local total survives a sparse answer');
 assert.deepEqual(cancelled.l, [[1, 'Harira']], 'local lines survive');
 assert.equal(cancelled.n, 'Atlas');
 assert.equal(tracking.timeline(cancelled).some((step) => step.current), false);
});

test('kitchen poll merge: by id, no duplicates, local-only kept, fresher history wins', () => {
 const local = [
  { id: 'a', atMs: NOW - 3000, totalMinor: 100, status: 'sent', message: 'keep me',
   profileId: 'p1', lines: [{ name: 'Tagine', qty: 1, unitMinor: 100, lineMinor: 100 }],
   statusHistory: [{ status: 'new', atMs: NOW - 3000 }] },
  { id: 'local-only', atMs: NOW - 2000, totalMinor: 50, status: 'queued', lines: [],
   statusHistory: [{ status: 'new', atMs: NOW - 2000 }] },
  { id: 'a', atMs: NOW - 3000, totalMinor: 100, status: 'sent', lines: [] },
 ];
 const remote = [
  { id: 'a', status: 'ready', createdAt: NOW - 3000, updatedAt: NOW - 500,
   statusHistory: [{ status: 'new', atMs: NOW - 3000 }, { status: 'preparing', atMs: NOW - 1500 },
    { status: 'ready', atMs: NOW - 500 }],
   lines: [{ name: 'Tagine', qty: 1, unitMinor: 100 }], money: { totalMinor: 100, currency: 'MAD' } },
  { id: 'a', status: 'preparing', createdAt: NOW - 3000, updatedAt: NOW - 1500,
   statusHistory: [{ status: 'new', atMs: NOW - 3000 }] },
  { id: 'remote-only', status: 'new', createdAt: NOW - 1000, updatedAt: NOW - 1000,
   lines: [{ name: 'Mint tea', qty: 2, unitMinor: 500 }], money: { totalMinor: 1000, currency: 'MAD' } },
 ];
 const merged = clientModule.mergeOrders(local, remote);
 assert.deepEqual(merged.orders.map((order) => order.id), ['a', 'local-only', 'remote-only']);
 assert.equal(merged.keptLocal, 1);
 assert.equal(merged.added, 1);
 const a = merged.orders[0];
 assert.equal(a.message, 'keep me', 'local-only fields survive the poll');
 assert.equal(a.profileId, 'p1');
 assert.equal(a.kitchenStatus, 'ready');
 assert.equal(a.status, 'sent', 'delivery status is not overwritten by kitchen status');
 assert.equal(a.statusHistory.length, 3);
 assert.equal(a.platformUpdatedAtMs, NOW - 500);
 const joined = merged.orders[2];
 assert.equal(joined.atMs, NOW - 1000);
 assert.equal(joined.totalMinor, 1000);
 assert.equal(joined.lines[0].lineMinor, 1000);
 // Idempotent: merging the result with the same poll changes nothing.
 const again = clientModule.mergeOrders(merged.orders, remote);
 assert.deepEqual(again.orders.map((order) => order.id), ['a', 'local-only', 'remote-only']);
 assert.equal(local.length, 3, 'inputs untouched');
});

test('guest sync conflict is held, not resurrected, until keep-mine / keep-list', async () => {
 const storage = storageStub({
  savedRestaurants: JSON.stringify({ schemaVersion: 1, value: ['nour'] }),
  guestCode: JSON.stringify({ schemaVersion: 1, value: 'ABC234' }),
 });
 const calls = [];
 const client = {
  async guestSync(input) {
   calls.push(input);
   if (input.resolutions && input.resolutions.length) {
    return { ok: true, payload: { code: 'ABC234', state: input.state, conflicts: [] } };
   }
   return { ok: true, payload: { code: 'ABC234',
    state: { savedRestaurants: ['nour', 'atlas'], favourites: [], lastOrder: null },
    conflicts: [{ id: 'atlas', field: 'savedRestaurants', remote: true }] } };
  },
 };
 const account = guestAccount.create({ storage, client });
 const synced = await account.sync();
 assert.equal(synced.ok, true);
 assert.equal(synced.conflicts.length, 1);
 assert.deepEqual(synced.state.savedRestaurants, ['nour'],
  'a removal on this device is not undone before the guest chooses');
 assert.equal(account.conflicts().conflicts.length, 1, 'conflict persists for the UI');

 const keptMine = await account.resolveConflict(synced.conflicts[0], 'mine');
 assert.equal(keptMine.ok, true);
 assert.deepEqual(account.state().savedRestaurants, ['nour']);
 assert.equal(account.conflicts().conflicts.length, 0);
 assert.deepEqual(calls[calls.length - 1].resolutions,
  [{ id: 'atlas', field: 'savedRestaurants', choice: 'mine' }]);

 // Same conflict, keep-the-list restores it.
 const storage2 = storageStub({
  savedRestaurants: JSON.stringify({ schemaVersion: 1, value: ['nour'] }),
  guestCode: JSON.stringify({ schemaVersion: 1, value: 'ABC234' }),
 });
 const account2 = guestAccount.create({ storage: storage2, client });
 const synced2 = await account2.sync();
 await account2.resolveConflict(synced2.conflicts[0], 'list');
 assert.deepEqual(account2.state().savedRestaurants.slice().sort(), ['atlas', 'nour']);
});

test('share link, open shared list and save-all round-trip through the client shapes', async () => {
 const calls = [];
 const client = fakeClient({
  '/api/guest/share': { status: 201, body: { shareId: 'shr_1', url: 'https://menu.example.test/?shared=shr_1' } },
  '/api/guest/share/shr_1': { status: 200, body: { shareId: 'shr_1',
   savedRestaurants: ['atlas', { slug: 'nour' }, 'atlas'] } },
 }, calls);
 const shared = await client.guestShare('ABC234');
 assert.equal(shared.shareId, 'shr_1');
 assert.match(shared.url, /shared=shr_1/);
 assert.deepEqual(calls[0].body, { code: 'ABC234' });
 const opened = await client.guestShared('shr_1');
 assert.deepEqual(opened.savedRestaurants, ['atlas', { slug: 'nour' }, 'atlas']);

 const storage = storageStub({
  savedRestaurants: JSON.stringify({ schemaVersion: 1, value: ['atlas'] }),
  guestCode: JSON.stringify({ schemaVersion: 1, value: 'ABC234' }),
 });
 const account = guestAccount.create({ storage, client });
 const mine = await account.share();
 assert.equal(mine.ok, true);
 assert.equal(mine.shareId, 'shr_1');
 const theirs = await account.openShared('https://menu.example.test/?shared=shr_1&lang=ar');
 assert.equal(theirs.ok, true);
 assert.deepEqual(theirs.savedRestaurants, ['atlas', 'nour'], 'deduped, objects flattened');
 const saved = account.saveShared(theirs.savedRestaurants);
 assert.equal(saved.added, 1, 'only the new one is added');
 assert.deepEqual(saved.savedRestaurants, ['atlas', 'nour']);
 assert.equal(guestAccount.shareIdFrom('shr_1'), 'shr_1');
 assert.equal(guestAccount.shareIdFrom('not a link!!'), '');
});

test('export downloads platform data, falls back to device; delete needs confirm and clears', async () => {
 const calls = [];
 const client = fakeClient({
  '/api/guest/ABC234/export': { status: 200, body: { code: 'ABC234',
   state: { savedRestaurants: ['atlas'], favourites: ['tagine'], lastOrder: null } } },
  '/api/guest/ABC234': { status: 200, body: { deleted: true } },
 }, calls);
 const storage = storageStub({
  savedRestaurants: JSON.stringify({ schemaVersion: 1, value: ['atlas'] }),
  favourites: JSON.stringify({ schemaVersion: 1, value: ['tagine'] }),
  guestCode: JSON.stringify({ schemaVersion: 1, value: 'ABC234' }),
 });
 const account = guestAccount.create({ storage, client });
 const exported = await account.exportData();
 assert.equal(exported.source, 'platform');
 assert.deepEqual(JSON.parse(exported.json).state.savedRestaurants, ['atlas']);

 const refused = await account.deleteData({});
 assert.equal(refused.ok, false);
 assert.equal(refused.reason, 'confirm-required');
 assert.equal(account.code(), 'ABC234', 'nothing cleared without confirm');

 const deleted = await account.deleteData({ confirm: true });
 assert.equal(deleted.ok, true);
 assert.equal(account.code(), '', 'the code stops working here');
 assert.deepEqual(account.state().savedRestaurants, []);
 assert.deepEqual(account.state().favourites, []);
 const deleteCall = calls.find((call) => call.method === 'DELETE');
 assert.deepEqual(deleteCall.body, { confirm: true });

 const offline = guestAccount.create({ storage: storageStub({
  savedRestaurants: JSON.stringify({ schemaVersion: 1, value: ['nour'] }) }), client: null });
 const localExport = await offline.exportData();
 assert.equal(localExport.source, 'device');
 assert.deepEqual(JSON.parse(localExport.json).state.savedRestaurants, ['nour']);
});

test('photo variants: card loads 640, hero 1280, thumb 320, single photo falls back', () => {
 const item = { photo: 'orig.jpg',
  photoVariants: { thumb: 't320.jpg', card640: 'c640.jpg', hero1280: { url: 'h1280.jpg' } } };
 assert.equal(discovery.photoFor(item, 'thumb'), 't320.jpg');
 assert.equal(discovery.photoFor(item, 'card'), 'c640.jpg');
 assert.equal(discovery.photoFor(item, 'hero'), 'h1280.jpg');
 assert.equal(discovery.photoSrcset(item), 't320.jpg 320w, c640.jpg 640w, h1280.jpg 1280w');
 assert.equal(discovery.photoFor({ variants: { card: 'only-card.jpg' } }, 'hero'), 'only-card.jpg');
 assert.equal(discovery.photoFor({ photoUrl: 'single.jpg' }, 'card'), 'single.jpg');
 assert.equal(discovery.photoFor({}, 'card'), '');

 const card = discovery.cardFrom({ profileId: 'p1', lang: 'en', nowMs: NOW, doc: {
  restaurant: { slug: 'atlas', name: { en: 'Atlas' }, city: 'Tétouan' },
  categories: [],
  items: [{ id: 'tagine', name: { en: 'Tagine' }, priceMinor: 2200, available: true, special: true,
   photo: 'orig.jpg', photoVariants: { thumb: 't.jpg', card: 'c.jpg', hero: 'h.jpg' } }],
 } });
 assert.equal(card.photo, 'c.jpg', 'guest card uses the card variant');
 assert.equal(card.thumbPhoto, 't.jpg');
 assert.equal(card.heroPhoto, 'h.jpg');

 const server = discovery.serverCard(
  { id: 'rst_atlas', slug: 'atlas', name: { en: 'Atlas' }, city: 'Tétouan', currency: 'MAD' },
  { categories: [], items: [{ id: 'rst_atlas:tagine', categoryId: 'c1', name: { en: 'Tagine' },
   priceMinor: 2200, available: true, photo: 'orig.jpg',
   photoVariants: { thumb: 'st.jpg', card: 'sc.jpg', hero: 'sh.jpg' } }] },
  { lang: 'en', nowMs: NOW });
 assert.equal(server.photo, 'sc.jpg');
 assert.equal(server.heroPhoto, 'sh.jpg');
 assert.equal(server.menu.items[0].photoVariants.card, 'sc.jpg', 'server item variants preserved');
});

test('map pins carry labels and the guest markup is semantic and accessible', () => {
 const cards = [
  { id: 'a', slug: 'atlas', name: 'Atlas', city: 'Tétouan', lat: 35.57, lng: -5.36, open: true, distanceKm: 1.2 },
  { id: 'b', slug: 'nour', name: 'Nour', city: 'Tétouan', lat: 35.6, lng: -5.3, open: false, distanceKm: null },
  { id: 'c', slug: 'far', name: 'No Point', city: 'Fnideq', lat: null, lng: null, open: true },
 ];
 const model = discovery.mapPins(cards, { lat: 35.58, lng: -5.35 });
 assert.equal(model.pins.length, 2);
 assert.equal(model.unmapped.length, 1);
 assert.equal(model.pins[0].label, 'Atlas');
 assert.equal(model.pins[0].slug, 'atlas');
 assert.ok(model.origin && model.bounds.west < model.bounds.east);

 const app = read('js/app.js');
 for (const marker of ['map-figure', 'map-legend', 'map-compass', 'map-pin-label',
  'map-pin-list', 'map-origin-label', "svg.setAttribute('dir', 'ltr')", 'is-reduced-motion',
  'trackingUnreachableLocal', 'refreshOrderStatuses', 'mergeOrders', 'openTrackingOrder',
  'accountKeepMine', 'accountKeepList', 'sharedListSaveAll', 'accountExportDownload',
  'accountDeleteNote', "photoOf(item, 'hero')", "photoOf(card, 'card')", "photoOf(tileItem, 'thumb')"]) {
  assert.ok(app.includes(marker), 'app.js has ' + marker);
 }
 const html = read('index.html');
 for (const id of ['tracking-current', 'tracking-updated', 'tracking-source', 'tracking-refresh',
  'my-orders-refresh', 'account-conflicts', 'account-share-btn', 'account-share-input',
  'account-export-download', 'account-export-copy', 'account-delete-confirm',
  'shared-list-box', 'shared-list-save-all']) {
  assert.ok(html.includes('id="' + id + '"'), 'index.html has #' + id);
 }
});
