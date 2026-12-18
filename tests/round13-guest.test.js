// Round 13 guest: server discovery merge, re-order with changed lines flagged,
// the guest account-lite sync, and the funnel's own arithmetic.
const test = require('node:test');
const assert = require('node:assert/strict');

const discovery = require('../js/discovery.js');
const reorder = require('../js/reorder.js');
const guestAccount = require('../js/guest-account.js');
const guestSync = require('../platform/guest-sync.js');
const funnel = require('../platform/funnel.js');
const cart = require('../js/cart.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);

function storageStub(initial) {
 const memory = new Map(Object.entries(initial || {}));
 return {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
  raw: memory,
 };
}
function localDoc(slug, name, priceMinor) {
 return {
  restaurant: { id: 'p-' + slug, slug, name: { en: name }, city: 'Tétouan', lat: 35.5, lng: -5.3, currency: 'MAD' },
  categories: [{ id: 'c1', name: { en: 'Mains' }, sort: 1 }],
  items: [{ id: 'tagine', categoryId: 'c1', name: { en: 'Tagine' }, priceMinor, available: true }],
 };
}
function serverRow(slug, name, extra) {
 return {
  id: 'rst_' + slug, slug, name: { en: name }, city: 'Tétouan', country: 'MA',
  lat: 35.6, lng: -5.4, currency: 'MAD', timezone: 'Africa/Casablanca',
  cuisines: ['cafe'], published: true, ...(extra || {}),
 };
}
function serverMenu(priceMinor) {
 return {
  categories: [{ id: 'rst_atlas:c1', name: { en: 'Mains' }, sort: 1 }],
  items: [{
   id: 'rst_atlas:tagine', categoryId: 'rst_atlas:c1', name: { en: 'Tagine' },
   priceMinor, available: true, photo: '', focal: null, alt: {}, allergens: [],
  }],
 };
}

test('a server restaurant with no local document becomes a read-only card', () => {
 const card = discovery.serverCard(serverRow('atlas', 'Café Atlas'), serverMenu(2200), { lang: 'en', nowMs: NOW });
 assert.equal(card.slug, 'atlas');
 assert.equal(card.platformId, 'rst_atlas');
 assert.equal(card.readOnly, true);
 assert.equal(card.source, 'server');
 assert.equal(card.name, 'Café Atlas');
 assert.equal(card.priceFromMinor, 2200);
 assert.equal(card.dishCount, 1);
 assert.equal(card.id, 'server:atlas');
 assert.ok(card.heroName, 'the hero dish comes from the server menu');
 assert.deepEqual(card.cuisines, ['cafe']);
});

test('merging server and local cards dedupes by slug and keeps the local document in charge', () => {
 const local = discovery.cardFrom({ profileId: 'p-atlas', doc: localDoc('atlas', 'Atlas (this device)', 1800), lang: 'en', nowMs: NOW });
 const other = discovery.cardFrom({ profileId: 'p-nour', doc: localDoc('nour', 'Nour', 900), lang: 'en', nowMs: NOW });
 const merged = discovery.mergeCards(
  [local, other],
  [
   discovery.serverCard(serverRow('atlas', 'Atlas (server)', { distanceKm: 1.2 }), serverMenu(2200), { lang: 'en', nowMs: NOW }),
   discovery.serverCard(serverRow('new-place', 'New Place'), serverMenu(1500), { lang: 'en', nowMs: NOW }),
  ]);
 assert.equal(merged.length, 3, 'two local cards plus one server-only card');
 const atlas = merged.find((card) => card.slug === 'atlas');
 assert.equal(atlas.name, 'Atlas (this device)', 'the local document wins the content');
 assert.equal(atlas.source, 'both');
 assert.equal(atlas.platformId, 'rst_atlas', 'the platform id is attached');
 assert.equal(atlas.readOnly, false, 'a restaurant with a local document is not read-only');
 assert.equal(atlas.distanceKm, 1.2, 'a server distance fills a missing local one');
 assert.deepEqual(atlas.cuisines, ['cafe'], 'cuisines merge in from the server');
 const serverOnly = merged.find((card) => card.slug === 'new-place');
 assert.equal(serverOnly.readOnly, true);
 assert.equal(merged.filter((card) => card.slug === 'atlas').length, 1, 'exactly one card per slug');
});

test('a saved server restaurant answers to its slug, so saving works before opening it', () => {
 const card = discovery.serverCard(serverRow('atlas', 'Atlas'), serverMenu(2200), { lang: 'en', nowMs: NOW });
 const saved = discovery.toggleSaved([], card.slug);
 assert.equal(discovery.isSaved(saved, card), true);
 const view = discovery.view({ cards: [card], savedOnly: true, savedIds: saved });
 assert.equal(view.shown, 1, 'the saved filter keeps a server card');
});

test('the read-only server menu still lists every dish with its price and allergens', () => {
 const menu = {
  categories: [{ id: 'rst_atlas:c1', name: { en: 'Mains' }, sort: 1 }],
  items: [
   { id: 'rst_atlas:tagine', categoryId: 'rst_atlas:c1', name: { en: 'Tagine' }, priceMinor: 2200, available: true, allergens: ['gluten'], photo: '/api/photos/rst_atlas/items/tagine.webp' },
   { id: 'rst_atlas:harira', categoryId: 'rst_atlas:c1', name: { en: 'Harira' }, priceMinor: 900, available: false, allergens: [] },
  ],
 };
 const card = discovery.serverCard(serverRow('atlas', 'Atlas'), menu, { lang: 'en', nowMs: NOW });
 assert.equal(card.menu.items.length, 2);
 assert.equal(card.menu.items[0].photo, '/api/photos/rst_atlas/items/tagine.webp', 'a platform-served photo survives');
 assert.equal(card.dishCount, 1, 'only available dishes count toward the card');
});

test('re-order rebuilds at today\'s prices and flags every changed line', () => {
 const items = {
  tagine: { id: 'tagine', name: { en: 'Tagine' }, priceMinor: 2200, available: true },
  harira: { id: 'harira', name: { en: 'Harira' }, priceMinor: 900, available: true },
  sold: { id: 'sold', name: { en: 'Sold' }, priceMinor: 700, available: false },
  mint: { id: 'mint', name: { en: 'Mint tea' }, priceMinor: 500, available: true },
 };
 const order = {
  id: 'o-1', atMs: NOW - 86400000, currency: 'MAD',
  lines: [
   { itemId: 'tagine', name: 'Tagine', qty: 2, unitMinor: 2000, choices: {}, note: '' },
   { itemId: 'harira', name: 'Harira', qty: 1, unitMinor: 900, choices: {}, note: '' },
   { itemId: 'gone', name: 'Gone', qty: 1, unitMinor: 500, choices: {}, note: '' },
   { itemId: 'sold', name: 'Sold', qty: 1, unitMinor: 700, choices: {}, note: '' },
  ],
 };
 const plan = reorder.plan(order, items, { nowMs: NOW, tz: 'Africa/Casablanca' });
 const byId = (id) => plan.lines.find((line) => line.itemId === id);
 assert.equal(plan.lines.length, 4, 'every order line is reported');
 assert.equal(byId('tagine').status, 'price-changed');
 assert.equal(byId('tagine').wasUnitMinor, 2000);
 assert.equal(byId('tagine').unitMinor, 2200);
 assert.equal(byId('tagine').deltaMinor, 200);
 assert.equal(byId('harira').status, 'ok');
 assert.equal(byId('gone').status, 'missing');
 assert.equal(byId('sold').status, 'unavailable');
 assert.equal(plan.summary.priceChanged, 1);
 assert.equal(plan.summary.missing, 1);
 assert.equal(plan.summary.unavailable, 1);
 assert.equal(plan.summary.ok, 1);
 assert.equal(plan.hasChanges, true);
 // The cart is today's prices: 2 × 2200 + 1 × 900.
 assert.equal(cart.cartCount(plan.cart), 3);
 assert.equal(cart.cartTotalMinor(plan.cart, items), 2 * 2200 + 900);
 // Only the lines that come back are compared: a missing dish and an
 // unavailable one never reach the cart, so neither adds "before" money.
 assert.equal(plan.summary.totalWasMinor, 2 * 2000 + 900);
 assert.equal(plan.summary.totalNowMinor, 2 * 2200 + 900);
});

test('re-order flags an option that no longer exists and falls back to the default', () => {
 const items = {
  tagine: {
   id: 'tagine', name: { en: 'Tagine' }, priceMinor: 2000, available: true,
   options: [{ id: 'size', name: { en: 'Size' }, required: true, choices: [
    { id: 'regular', name: { en: 'Regular' }, priceDeltaMinor: 0, default: true },
    { id: 'large', name: { en: 'Large' }, priceDeltaMinor: 500 },
   ] }],
  },
 };
 const order = { id: 'o-2', atMs: NOW, lines: [
  { itemId: 'tagine', qty: 1, unitMinor: 2500, choices: { size: 'family' }, note: '' },
 ] };
 const plan = reorder.plan(order, items, { nowMs: NOW, tz: 'Africa/Casablanca' });
 assert.equal(plan.lines[0].status, 'changed', 'the option fell back and the price moved with it');
 assert.deepEqual(plan.lines[0].flags.sort(), ['options-changed', 'price-changed']);
 assert.deepEqual(plan.lines[0].choices, { size: 'regular' });
 assert.equal(plan.lines[0].unitMinor, 2000, 'the default price applies');
 assert.equal(plan.summary.optionsChanged, 1);
});

test('re-order clamps a line over the cart maximum and says so', () => {
 const items = { tagine: { id: 'tagine', name: { en: 'Tagine' }, priceMinor: 1000, available: true } };
 const order = { id: 'o-3', atMs: NOW, lines: [{ itemId: 'tagine', qty: 150, unitMinor: 1000, choices: {} }] };
 const plan = reorder.plan(order, items, { nowMs: NOW, tz: 'UTC' });
 assert.equal(plan.lines[0].status, 'clamped');
 assert.equal(plan.lines[0].qty, 99);
 assert.equal(plan.summary.clamped, 1);
});

test('guest account-lite: a code links two devices and the merge never duplicates', async () => {
 const deviceA = storageStub({
  savedRestaurants: JSON.stringify({ schemaVersion: 1, value: ['atlas'] }),
  favourites: JSON.stringify({ schemaVersion: 1, value: ['tagine'] }),
 });
 const deviceB = storageStub({
  savedRestaurants: JSON.stringify({ schemaVersion: 1, value: ['atlas', 'nour'] }),
  favourites: JSON.stringify({ schemaVersion: 1, value: ['harira'] }),
 });
 // The platform is a fake here: it keeps one merged state per code, exactly
 // like /api/guest/sync does.
 const profiles = new Map();
 const client = {
  async guestSync(input) {
   const code = guestSync.normaliseCode(input.code) || guestSync.randomCode();
   const existing = profiles.get(code) || null;
   const merged = guestSync.merge(input.state, existing);
   profiles.set(code, merged.state);
   return { ok: true, status: existing ? 200 : 201, payload: { code, state: merged.state, counts: merged.counts, created: !existing } };
  },
 };
 const accountA = guestAccount.create({ storage: deviceA, client });
 const first = await accountA.sync();
 assert.equal(first.ok, true);
 assert.equal(first.created, true);
 assert.match(first.code, /^[A-Z0-9]{6}$/);
 assert.deepEqual(first.state.savedRestaurants, ['atlas']);

 const accountB = guestAccount.create({ storage: deviceB, client });
 const linked = await accountB.link(first.code);
 assert.equal(linked.ok, true);
 assert.deepEqual(linked.state.savedRestaurants, ['atlas', 'nour'], 'the union, in one list');
 // The union is this device's order first, then what only the other device
 // knows; the set is what matters and both devices converge on it.
 assert.deepEqual(linked.state.favourites.slice().sort(), ['harira', 'tagine']);
 // Device B now holds the merged list in its own storage.
 const stored = JSON.parse(deviceB.getItem('savedRestaurants'));
 assert.deepEqual(stored.value, ['atlas', 'nour']);

 // A third device with nothing gets the same list from the code alone.
 const deviceC = storageStub({});
 const accountC = guestAccount.create({ storage: deviceC, client });
 const pulled = await accountC.link(first.code);
 assert.deepEqual(pulled.state.savedRestaurants, ['atlas', 'nour']);
 assert.deepEqual(pulled.state.favourites.slice().sort(), ['harira', 'tagine']);
 assert.equal(accountC.code(), first.code, 'the code is kept for next time');
});

test('guest account-lite keeps the newest order and can be re-ordered on another device', async () => {
 const storage = storageStub({});
 const client = { async guestSync(input) { return { ok: true, status: 201, payload: { code: 'ABC234', state: input.state, created: true } }; } };
 const account = guestAccount.create({ storage, client });
 account.remember({ id: 'old', atMs: NOW - 5000, totalMinor: 100, lines: [{ itemId: 'tagine', qty: 1 }] });
 account.remember({ id: 'new', atMs: NOW - 1000, totalMinor: 200, lines: [{ itemId: 'harira', qty: 2 }] });
 const state = account.state();
 assert.equal(state.lastOrder.id, 'new', 'the newest order is the one kept');
 assert.equal(state.lastOrder.lines[0].itemId, 'harira');
 await account.sync();
 assert.equal(account.code(), 'ABC234');

 // A merge from the platform keeps the newer order even when the local copy is older.
 const merged = guestSync.merge(
  { lastOrder: { id: 'newer', atMs: NOW, lines: [] } },
  { lastOrder: { id: 'older', atMs: NOW - 90000, lines: [] } });
 assert.equal(merged.state.lastOrder.id, 'newer');
 assert.equal(merged.counts.lastOrderFrom, 'local');
});

test('guest account-lite survives no client and no storage', async () => {
 const account = guestAccount.create({ storage: null, client: null });
 const result = await account.sync();
 assert.equal(result.ok, false);
 assert.equal(result.reason, 'no-client');
 assert.deepEqual(result.state.savedRestaurants, []);
 assert.equal(account.code(), '');
});

test('the funnel states device and API counts apart, and rates are null when there is nothing to divide', () => {
 const model = funnel.build({ events: [], days: 7, nowMs: NOW, tz: 'Africa/Casablanca' });
 assert.deepEqual(model.totals.views, { device: 0, api: 0, total: 0 });
 assert.equal(model.conversion.viewToOpen, null);
 assert.equal(model.repeat.repeatRate, null);
 assert.equal(model.eventCount, 0);

 const events = [
  { id: 'a', type: 'discovery-view', atMs: NOW, source: 'device', deviceId: 'd1', cuisine: 'cafe', daypart: 'lunch' },
  { id: 'b', type: 'menu-open', atMs: NOW, source: 'device', deviceId: 'd1', cuisine: 'cafe', daypart: 'lunch' },
  { id: 'c', type: 'order', atMs: NOW, source: 'api', deviceId: 'd1', phoneHash: 'h1', daypart: 'lunch' },
  { id: 'd', type: 'order', atMs: NOW, source: 'api', deviceId: 'd1', phoneHash: 'h1', daypart: 'dinner' },
  { id: 'e', type: 'order', atMs: NOW, source: 'api', deviceId: 'd2', phoneHash: 'h2', daypart: 'dinner' },
  { id: 'f', type: 'discovery-view', atMs: NOW - 400 * 86400000, source: 'api', deviceId: 'd3' },
  { id: 'g', type: 'nonsense', atMs: NOW, source: 'api', deviceId: 'd3' },
 ];
 const built = funnel.build({ events, days: 7, nowMs: NOW, tz: 'Africa/Casablanca' });
 assert.deepEqual(built.totals.views, { device: 1, api: 0, total: 1 }, 'the 400-day-old view is outside the window');
 assert.deepEqual(built.totals.orders, { device: 0, api: 3, total: 3 });
 assert.equal(built.conversion.viewToOpen, 100);
 assert.equal(built.conversion.openToOrder, 300);
 assert.equal(built.repeat.guests, 2);
 assert.equal(built.repeat.repeatGuests, 1, 'only h1 ordered twice');
 assert.equal(built.repeat.repeatRate, 50);
 assert.equal(built.byDaypart.find((cut) => cut.name === 'lunch').orders.total, 1);
 assert.equal(built.byDaypart.find((cut) => cut.name === 'dinner').orders.total, 2);
 assert.equal(built.devices, 2, 'devices that produced a row inside the window');
});

test('the funnel never takes a raw phone: the hash input is the only phone-derived value', () => {
 assert.equal(funnel.phoneHashInput('+212 707 240 496', 'rst_1'), 'menu.guest:rst_1:212707240496');
 assert.equal(funnel.phoneHashInput('', 'rst_1'), '');
 assert.equal(funnel.phoneHashInput('abc', 'rst_1'), '');
 const events = funnel.eventsFromOrders([{ id: 'o1', atMs: NOW, phone: '+212707240496' }], { source: 'device' });
 assert.equal(events[0].phoneHash, '', 'an order event carries no phone unless the caller hashed it');
 assert.equal(JSON.stringify(events).indexOf('212707240496'), -1);
});
