// Round 13 platform: registration and sessions, menu publish, the photo route
// and its serving, funnel events, guest account-lite sync — plus the round-12
// review fixes (order money, zero price, empty city chips, CORS) and the same
// routes over the D1 adapter contract.
const test = require('node:test');
const assert = require('node:assert/strict');

const { createMemoryStore } = require('../platform/memory-store.js');
const { createD1Store } = require('../platform/d1-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const uploads = require('../platform/uploads.js');
const funnel = require('../platform/funnel.js');
const guestSync = require('../platform/guest-sync.js');
const platformClient = require('../js/platform-client.js');
const { createFakeD1 } = require('./fixtures/fake-d1.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };

async function harness(opts) {
 const given = opts || {};
 const store = given.store || createMemoryStore({ now: () => NOW });
 await seedDemo(store, { nowMs: NOW });
 const api = createApi({ store, now: () => NOW, local: true, uploads: given.uploads });
 const call = async (method, path, body, headers) => api.handle({ method, path, body, headers: headers || {} });
 return { store, api, call };
}
async function signIn(call, credentials) {
 const result = await call('POST', '/api/sessions', credentials || OWNER);
 assert.equal(result.status, 201, 'sign in');
 return { authorization: 'Bearer ' + result.body.token };
}
function doc() {
 const data = require('../js/data.js');
 return {
  restaurant: {
   name: data.RESTAURANT.name, city: 'Tétouan', country: 'MA', lat: 35.57, lng: -5.37,
   currency: 'MAD', timezone: 'Africa/Casablanca', whatsapp: '212600000000',
   hours: data.RESTAURANT.hours, cuisines: ['cafe', 'moroccan'],
   slug: 'atlas-pub', published: true,
  },
  categories: data.CATEGORIES.map((category) => ({ ...category })),
  items: data.ITEMS.map((item) => ({ ...item })),
 };
}

test('registration creates an owner and a session, and refuses a taken email', async () => {
 const { store, call } = await harness();
 const created = await call('POST', '/api/owners', {
  name: 'Yassir', email: 'Yassir@Example.test', password: 'longenough1',
 });
 assert.equal(created.status, 201);
 assert.equal(created.body.registered, true);
 assert.equal(created.body.owner.email, 'yassir@example.test', 'email is normalised');
 assert.ok(created.body.token && created.body.token.length >= 32, 'a session token comes back');
 const stored = store.first('owners', { email: 'yassir@example.test' });
 assert.ok(stored.password_hash && stored.password_hash.length === 64, 'password is hashed, not stored');
 assert.notEqual(stored.password_hash, 'longenough1');
 const list = await call('GET', '/api/restaurants/' + 'nope', null, { authorization: 'Bearer ' + created.body.token });
 assert.equal(list.status, 404, 'the new session authenticates (404 is the slug, not auth)');
 const dupe = await call('POST', '/api/owners', { name: 'Y', email: 'yassir@example.test', password: 'longenough1' });
 assert.equal(dupe.status, 409);
 assert.equal(dupe.body.error.code, 'email-taken');
 const short = await call('POST', '/api/owners', { name: 'Y', email: 'a@b.test', password: 'short' });
 assert.equal(short.status, 400, 'a short password is refused');
 const badEmail = await call('POST', '/api/owners', { name: 'Y', email: 'not-an-address', password: 'longenough1' });
 assert.equal(badEmail.status, 400, 'an address that is not one is refused');
});

test('menu publish creates once, republishes idempotently, updates a price and removes a dish', async () => {
 const { call } = await harness();
 const headers = await signIn(call);
 const document = doc();
 const first = await call('PUT', '/api/restaurants/atlas-pub/menu', document, headers);
 assert.equal(first.status, 200);
 assert.equal(first.body.published.restaurant, 'created');
 assert.equal(first.body.published.items.created, document.items.length);
 const itemCount = first.body.menu.items.length;

 const second = await call('PUT', '/api/restaurants/atlas-pub/menu', document, headers);
 assert.equal(second.status, 200);
 assert.equal(second.body.published.restaurant, 'updated');
 assert.equal(second.body.published.items.created, 0, 'a republish creates nothing');
 assert.equal(second.body.published.items.updated, itemCount, 'every row is the same row');
 assert.equal(second.body.menu.items.length, itemCount, 'no duplicate items');
 assert.deepEqual(second.body.menu, first.body.menu, 'the published menu is byte-identical');

 // A price edit republishes and the public read shows the new price.
 const edited = doc();
 edited.items[0].priceMinor = 4321;
 const priced = await call('PUT', '/api/restaurants/atlas-pub/menu', edited, headers);
 assert.equal(priced.status, 200);
 const published = await call('GET', '/api/restaurants/atlas-pub');
 const localId = edited.items[0].id;
 const remote = published.body.menu.items.find((item) => item.id.endsWith(':' + localId));
 assert.equal(remote.priceMinor, 4321, 'the guest menu carries the new price');

 // Removing a dish from the document removes it from the server menu.
 const shortened = doc();
 shortened.items = shortened.items.slice(1);
 const removed = await call('PUT', '/api/restaurants/atlas-pub/menu', shortened, headers);
 assert.equal(removed.body.published.items.removed, 1);
 assert.equal(removed.body.menu.items.length, itemCount - 1);
});

test('publish refuses another owner\'s slug and a staff account', async () => {
 const { call } = await harness();
 const ownerHeaders = await signIn(call);
 await call('PUT', '/api/restaurants/atlas-pub/menu', doc(), ownerHeaders);
 const other = await call('POST', '/api/owners', { name: 'Other', email: 'other@x.test', password: 'longenough1' });
 const otherHeaders = { authorization: 'Bearer ' + other.body.token };
 const stolen = await call('PUT', '/api/restaurants/atlas-pub/menu', doc(), otherHeaders);
 assert.equal(stolen.status, 403, 'another owner cannot republish this slug');
 const staff = await call('POST', '/api/owners', { name: 'Staff', email: 'staff@x.test', password: 'longenough1', role: 'staff' });
 const staffHeaders = { authorization: 'Bearer ' + staff.body.token };
 const refused = await call('PUT', '/api/restaurants/staff-menu/menu', doc(), staffHeaders);
 assert.equal(refused.status, 200, 'round 14: register ignores a self-assigned staff role; staff come from invites');
 const anonymous = await call('PUT', '/api/restaurants/atlas-pub/menu', doc());
 assert.equal(anonymous.status, 401, 'no session, no publish');
});

test('the guest discovery list shows a published restaurant once, with real cuisine and city data', async () => {
 const { call } = await harness();
 const headers = await signIn(call);
 await call('PUT', '/api/restaurants/atlas-pub/menu', doc(), headers);
 const list = await call('GET', '/api/restaurants');
 const card = list.body.restaurants.find((row) => row.slug === 'atlas-pub');
 assert.ok(card, 'the published restaurant is listed');
 assert.deepEqual(card.cuisines, ['cafe', 'moroccan']);
 assert.deepEqual(list.body.cities, ['Tétouan'], 'one chip per city, however many restaurants');
 assert.ok(list.body.cuisines.indexOf('cafe') !== -1);
 // Published twice, listed once.
 assert.equal(list.body.restaurants.filter((row) => row.slug === 'atlas-pub').length, 1);
});

test('photo upload: data URL and raw body, cap named, type refused, GET serves the bytes', async () => {
 const { store, call } = await harness();
 const headers = await signIn(call);
 await call('PUT', '/api/restaurants/atlas-pub/menu', doc(), headers);
 const published = await call('GET', '/api/restaurants/atlas-pub');
 const item = published.body.menu.items[0];
 const bytes = Buffer.from('RIFFxxxxWEBPVP8 ' + 'x'.repeat(64));
 const dataUrl = 'data:image/webp;base64,' + bytes.toString('base64');

 const uploaded = await call('POST', '/api/restaurants/atlas-pub/photos', {
  itemId: item.id, contentType: 'image/webp', dataUrl,
 }, headers);
 assert.equal(uploaded.status, 201);
 assert.match(uploaded.body.photo.url, /^\/api\/photos\/.+\/items\/.+\.webp$/);
 assert.equal(uploaded.body.photo.byteLength, bytes.length);
 assert.equal(uploaded.body.item.photo, uploaded.body.photo.url, 'the URL is written back to the item');

 const served = await call('GET', uploaded.body.photo.url);
 assert.equal(served.status, 200);
 assert.equal(served.binary, true);
 assert.equal(served.headers['content-type'], 'image/webp');
 assert.match(served.headers['cache-control'], /immutable/);
 assert.equal(Buffer.from(served.body).length, bytes.length, 'the served body is the uploaded bytes');

 // A re-upload of the same item writes the same key in place: no orphan.
 const again = await call('POST', '/api/restaurants/atlas-pub/photos', {
  itemId: item.id, contentType: 'image/webp', dataUrl,
 }, headers);
 assert.equal(again.body.sameKey, true);
 assert.equal(again.body.removedKey, null);

 // 2 MB is refused with the cap named, and nothing is written.
 const big = 'data:image/webp;base64,' + Buffer.alloc(2000000, 1).toString('base64');
 const tooBig = await call('POST', '/api/restaurants/atlas-pub/photos', {
  itemId: item.id, contentType: 'image/webp', dataUrl: big,
 }, headers);
 assert.equal(tooBig.status, 413);
 assert.equal(tooBig.body.error.code, 'too-large');
 assert.equal(tooBig.body.error.maxBytes, uploads.MAX_BYTES);
 assert.match(tooBig.body.error.message, /2000000 bytes; the cap is 1000000 bytes/);

 const gif = await call('POST', '/api/restaurants/atlas-pub/photos', {
  itemId: item.id, contentType: 'image/gif', dataUrl: 'data:image/gif;base64,' + bytes.toString('base64'),
 }, headers);
 assert.equal(gif.status, 415);
 assert.equal(gif.body.error.code, 'bad-type');

 // A raw body (no JSON) is the same route, with the type in the header.
 const raw = await call('POST', '/api/restaurants/atlas-pub/photos?itemId=' + encodeURIComponent(item.id), null,
  { ...headers, 'content-type': 'image/png' });
 assert.equal(raw.status, 400, 'an empty raw body is refused as empty, not mis-parsed');
 // Round 17: a container this build cannot read is refused (its metadata
 // cannot be stripped, so it must not be stored), with an owner message.
 const corrupt = Buffer.from('89504e470d0a1a0a' + 'y'.repeat(32), 'hex');
 const corruptRaw = await call('POST', '/api/restaurants/atlas-pub/photos?itemId=' + encodeURIComponent(item.id),
  corrupt, { ...headers, 'content-type': 'image/png' });
 assert.equal(corruptRaw.status, 415, 'an unreadable PNG is refused, never stored');
 assert.equal(corruptRaw.body.error.code, 'metadata');
 assert.match(corruptRaw.body.error.message, /could not be read/);
 // A real (tiny) PNG through the raw-body path is still accepted.
 const realPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
 const rawOk = await call('POST', '/api/restaurants/atlas-pub/photos?itemId=' + encodeURIComponent(item.id),
  realPng, { ...headers, 'content-type': 'image/png' });
 assert.equal(rawOk.status, 201, 'raw image bytes upload');
 assert.match(rawOk.body.photo.url, /\.png$/);

 // An item of another restaurant is not addressable through this route.
 const wrong = await call('POST', '/api/restaurants/atlas-pub/photos', {
  itemId: 'nope', contentType: 'image/webp', dataUrl,
 }, headers);
 assert.equal(wrong.status, 400);

 // Replacing a photo whose URL points at another key removes that object and
 // says which key went.
 const other = published.body.menu.items[1];
 const otherUpload = await call('POST', '/api/restaurants/atlas-pub/photos', {
  itemId: other.id, contentType: 'image/webp', dataUrl,
 }, headers);
 await call('PATCH', '/api/items/' + item.id, { photo: otherUpload.body.photo.url }, headers);
 const replaced = await call('POST', '/api/restaurants/atlas-pub/photos', {
  itemId: item.id, contentType: 'image/webp', dataUrl,
 }, headers);
 assert.equal(replaced.body.removedKey, otherUpload.body.photo.key, 'the orphaned key is named');
 const gone = await call('GET', otherUpload.body.photo.url);
 assert.equal(gone.status, 404, 'the orphaned object is gone');
 assert.ok(store.get('items', item.id).photo, 'the item still has its photo');
});

test('the upload route is owner-only', async () => {
 const { call } = await harness();
 const headers = await signIn(call);
 await call('PUT', '/api/restaurants/atlas-pub/menu', doc(), headers);
 const published = await call('GET', '/api/restaurants/atlas-pub');
 const item = published.body.menu.items[0];
 const dataUrl = 'data:image/webp;base64,' + Buffer.from('RIFFxxxxWEBPVP8 ').toString('base64');
 const anonymous = await call('POST', '/api/restaurants/atlas-pub/photos', { itemId: item.id, contentType: 'image/webp', dataUrl });
 assert.equal(anonymous.status, 401);
});

test('funnel events: the phone is hashed, ids are idempotent, and the funnel counts device and API apart', async () => {
 const { store, call } = await harness();
 const headers = await signIn(call);
 await call('PUT', '/api/restaurants/atlas-pub/menu', doc(), headers);
 const phone = '+212 707 240 496';
 const view = await call('POST', '/api/restaurants/atlas-pub/events', {
  id: 'evt-1', type: 'discovery-view', deviceId: 'dev-aaaa', cuisine: 'cafe', phone,
 });
 assert.equal(view.status, 201);
 assert.equal(view.body.event.source, 'api');
 assert.equal(view.body.event.phoneHash.length, 64);
 const replay = await call('POST', '/api/restaurants/atlas-pub/events', {
  id: 'evt-1', type: 'discovery-view', deviceId: 'dev-aaaa',
 });
 assert.equal(replay.status, 200);
 assert.equal(replay.body.duplicate, true, 'a retried event writes nothing');
 assert.equal(store.all('events').length, 1);

 await call('POST', '/api/restaurants/atlas-pub/events', { type: 'menu-open', deviceId: 'dev-aaaa', cuisine: 'cafe' });
 await call('POST', '/api/restaurants/atlas-pub/events', { type: 'menu-open', deviceId: 'dev-bbbb', source: 'device' });
 const badType = await call('POST', '/api/restaurants/atlas-pub/events', { type: 'click', deviceId: 'dev-aaaa' });
 assert.equal(badType.status, 400);

 // Two orders by the same phone: one repeat guest.
 const published = await call('GET', '/api/restaurants/atlas-pub');
 const item = published.body.menu.items[0];
 for (const id of ['o-1', 'o-2']) {
  const order = await call('POST', '/api/restaurants/atlas-pub/orders', {
   id, table: '2', lines: [{ itemId: item.id, qty: 1 }], guest: { phone },
  });
  assert.equal(order.status, 201);
 }
 const analytics = await call('GET', '/api/restaurants/atlas-pub/analytics?days=7', null, headers);
 assert.equal(analytics.status, 200);
 const model = analytics.body.analytics;
 assert.deepEqual(model.totals.views, { device: 0, api: 1, total: 1 });
 assert.deepEqual(model.totals.opens, { device: 1, api: 1, total: 2 }, 'device and API opens are stated apart');
 assert.deepEqual(model.totals.orders, { device: 0, api: 2, total: 2 });
 assert.equal(model.repeat.guests, 1);
 assert.equal(model.repeat.repeatGuests, 1, 'two orders by one phone hash is a repeat guest');
 assert.equal(model.repeat.repeatOrders, 2);
 const cafe = model.byCuisine.find((cut) => cut.name === 'cafe');
 assert.ok(cafe, 'the cuisine cut is present');
 assert.equal(cafe.views.total, 1);
 assert.equal(model.byCuisine.find((cut) => cut.name === 'none').orders.total, 2, 'orders carry no cuisine tag');
 assert.equal(model.hasRawPhone, false);

 // Nothing in the database carries the raw phone in an event row.
 const rows = JSON.stringify(store.all('events'));
 assert.equal(rows.indexOf('707240496'), -1, 'no raw phone in analytics records');
 assert.equal(rows.indexOf('+212'), -1);
});

test('analytics is owner-only and the funnel window is honoured', async () => {
 const { call } = await harness();
 const headers = await signIn(call);
 await call('PUT', '/api/restaurants/atlas-pub/menu', doc(), headers);
 await call('POST', '/api/restaurants/atlas-pub/events', { type: 'discovery-view', deviceId: 'dev-aaaa' });
 const anonymous = await call('GET', '/api/restaurants/atlas-pub/analytics');
 assert.equal(anonymous.status, 401);
 const other = await call('POST', '/api/owners', { name: 'O', email: 'o2@x.test', password: 'longenough1' });
 const refused = await call('GET', '/api/restaurants/atlas-pub/analytics', null,
  { authorization: 'Bearer ' + other.body.token });
 assert.equal(refused.status, 403);
 // An event 30 days old is outside a 7-day window and inside a 30-day one.
 await call('POST', '/api/restaurants/atlas-pub/events', {
  type: 'discovery-view', deviceId: 'dev-aaaa', atMs: NOW - 20 * 24 * 60 * 60 * 1000,
 });
 const week = await call('GET', '/api/restaurants/atlas-pub/analytics?days=7', null, headers);
 const month = await call('GET', '/api/restaurants/atlas-pub/analytics?days=30', null, headers);
 assert.equal(week.body.analytics.totals.views.total, 1);
 assert.equal(month.body.analytics.totals.views.total, 2);
});

test('guest account-lite: a code links two devices, merges without duplicates, keeps the newest order', async () => {
 const { store, call } = await harness();
 const first = await call('POST', '/api/guest/sync', {
  state: {
   savedRestaurants: ['atlas-pub'], favourites: ['tagine'],
   lastOrder: { id: 'o-1', atMs: NOW - 5000, totalMinor: 2200, lines: [{ itemId: 'tagine', qty: 1 }] },
  },
 });
 assert.equal(first.status, 201);
 assert.equal(first.body.created, true);
 const code = first.body.code;
 assert.match(code, /^[A-Z0-9]{6}$/);
 assert.equal(guestSync.normaliseCode(code), code, 'the code is in the normal form');
 assert.equal(JSON.stringify(store.all('guest_profiles')).indexOf(code), -1, 'only the code hash is stored');

 const second = await call('POST', '/api/guest/sync', {
  code: code.toLowerCase(),
  state: {
   savedRestaurants: ['atlas-pub', 'cafe-nour'], favourites: ['tagine', 'harira'],
   lastOrder: { id: 'o-2', atMs: NOW - 1000, totalMinor: 900, lines: [{ itemId: 'harira', qty: 2 }] },
  },
 });
 assert.equal(second.status, 200);
 assert.equal(second.body.created, false);
 assert.deepEqual(second.body.state.savedRestaurants, ['atlas-pub', 'cafe-nour'], 'union, no duplicate');
 assert.deepEqual(second.body.state.favourites, ['tagine', 'harira']);
 assert.equal(second.body.state.lastOrder.id, 'o-2', 'the newer order wins');
 assert.equal(second.body.counts.savedTotal, 2);
 assert.equal(second.body.counts.favouritesTotal, 2);

 const read = await call('GET', '/api/guest/' + code);
 assert.deepEqual(read.body.state.savedRestaurants, ['atlas-pub', 'cafe-nour']);
 assert.deepEqual(read.body.state.favourites, ['tagine', 'harira']);

 const unknown = await call('POST', '/api/guest/sync', { code: 'ZZZZZZ', state: {} });
 assert.equal(unknown.status, 404);
 assert.equal(unknown.body.error.code, 'unknown-code');
 const malformed = await call('POST', '/api/guest/sync', { code: 'ab', state: {} });
 assert.equal(malformed.status, 400);

 // A third device that knows nothing gets the same list back.
 const third = await call('POST', '/api/guest/sync', { code, state: {} });
 assert.deepEqual(third.body.state.savedRestaurants, ['atlas-pub', 'cafe-nour']);
 assert.equal(third.body.state.lastOrder.id, 'o-2');
});

test('round-12 review fixes: order money, zero price, empty city chips, CORS preflight', async () => {
 const { call } = await harness();
 const headers = await signIn(call);
 await call('PUT', '/api/restaurants/atlas-pub/menu', doc(), headers);
 const published = await call('GET', '/api/restaurants/atlas-pub');
 const item = published.body.menu.items[0];

 // 1. A total that does not match the lines is refused (round 12 stored it).
 const inflated = await call('POST', '/api/restaurants/atlas-pub/orders', {
  id: 'cheap', table: '2', lines: [{ itemId: item.id, qty: 1 }], totalMinor: 1,
 });
 assert.equal(inflated.status, 400);
 assert.equal(inflated.body.error.code, 'total-mismatch');
 assert.equal(inflated.body.error.expectedMinor, item.priceMinor);
 const honest = await call('POST', '/api/restaurants/atlas-pub/orders', {
  id: 'honest', table: '2', lines: [{ itemId: item.id, qty: 1 }], totalMinor: item.priceMinor,
 });
 assert.equal(honest.status, 201, 'a correct total is still accepted');

 // 2. A zero price cannot be patched in.
 const zero = await call('PATCH', '/api/items/' + item.id, { priceMinor: 0 }, headers);
 assert.equal(zero.status, 400);

 // 3. An unpublished restaurant leaves no city chip behind.
 const all = await call('GET', '/api/restaurants');
 for (const row of all.body.restaurants) {
  await call('PATCH', '/api/restaurants/' + row.id, { published: false }, headers);
 }
 const hidden = await call('GET', '/api/restaurants');
 assert.equal(hidden.body.count, 0);
 assert.deepEqual(hidden.body.cities, [], 'no empty city chip');
 for (const row of all.body.restaurants) {
  await call('PATCH', '/api/restaurants/' + row.id, { published: true }, headers);
 }

 // 4. CORS: a preflight is answered, and every answer carries the headers.
 const preflight = await call('OPTIONS', '/api/restaurants', null, { origin: 'https://console.example' });
 assert.equal(preflight.status, 204);
 const listed = await call('GET', '/api/restaurants');
 assert.equal(listed.headers['access-control-allow-origin'], '*');
 assert.match(listed.headers['access-control-allow-headers'], /authorization/);
});

test('the platform client signs in, refreshes on a 401, publishes and uploads through the API', async () => {
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const api = createApi({ store, now: () => now, local: true });
 // A fake fetch that drives the real API in-process, with the same request
 // shapes the Worker hands it.
 const calls = [];
 const fakeFetch = async (url, options) => {
  const parsed = new URL(url, 'https://platform.test');
  const method = options.method || 'GET';
  let body = null;
  if (options.body !== undefined && typeof options.body === 'string') body = JSON.parse(options.body);
  const headers = {};
  for (const [key, value] of Object.entries(options.headers || {})) headers[key.toLowerCase()] = value;
  calls.push({ method, path: parsed.pathname + parsed.search, headers });
  const result = await api.handle({ method, path: parsed.pathname + parsed.search, body, headers });
  return {
   ok: result.status >= 200 && result.status < 300,
   status: result.status,
   json: async () => result.body,
  };
 };
 const memory = new Map();
 const storage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
 };
 const client = platformClient.createClient({
  // Same fake clock as the API: signedIn() compares expiresAt to the client
  // clock, so the real Date.now() made this fail once NOW aged past the TTL.
  fetch: fakeFetch, storage, root: {}, location: { protocol: 'https:' }, now: () => now,
 });
 storage.setItem(platformClient.CONFIG_KEY, JSON.stringify({ schemaVersion: 1, value: 'https://platform.test' }));

 const created = await client.register({ name: 'Owner', email: 'owner2@x.test', password: 'longenough1' });
 assert.equal(created.ok, true);
 assert.equal(client.signedIn(), true);
 const stored = JSON.parse(storage.getItem(platformClient.SESSION_KEY));
 assert.equal(stored.schemaVersion, platformClient.SESSION_SCHEMA, 'the session is stored versioned');
 assert.equal(stored.value.token, created.session.token);

 const published = await client.publishMenu('atlas-pub', doc());
 assert.equal(published.ok, true);
 assert.equal(published.published.items.created, doc().items.length);

 // Let the session expire: the next signed-in call gets a 401, refreshes once
 // inside the grace window and succeeds with the rotated token.
 const before = client.session().token;
 now = NOW + 8 * 24 * 60 * 60 * 1000;
 const analytics = await client.analytics('atlas-pub');
 assert.equal(analytics.ok, true, 'the 401 was refreshed and the call retried');
 assert.notEqual(client.session().token, before, 'the rotated token replaced the old one');
 assert.ok(calls.some((entry) => entry.path === '/api/sessions/refresh'), 'a refresh was attempted');
 const retried = calls.filter((entry) => entry.path.indexOf('/analytics') !== -1);
 assert.equal(retried.length, 2, 'the analytics call went out twice: 401, then the retry');
 assert.equal(retried[1].headers.authorization, 'Bearer ' + client.session().token);

 // A session the server no longer accepts is dropped, not retried forever.
 for (const session of store.all('sessions')) store.remove('sessions', session.id);
 const dead = await client.analytics('atlas-pub');
 assert.equal(dead.ok, false);
 assert.equal(dead.signedOut, true);
 assert.equal(client.session(), null, 'a dead session is cleared');

 const signedOut = await client.signOut();
 assert.equal(signedOut.signedOut, true);
});

test('the platform client uploads a photo and reads the served URL', async () => {
 const { api } = await harness();
 const fakeFetch = async (url, options) => {
  const parsed = new URL(url, 'https://platform.test');
  const method = options.method || 'GET';
  const body = options.body !== undefined ? JSON.parse(options.body) : null;
  const headers = {};
  for (const [key, value] of Object.entries(options.headers || {})) headers[key.toLowerCase()] = value;
  const result = await api.handle({ method, path: parsed.pathname + parsed.search, body, headers });
  return { ok: result.status >= 200 && result.status < 300, status: result.status, json: async () => result.body };
 };
 const memory = new Map();
 const storage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
 };
 storage.setItem(platformClient.CONFIG_KEY, JSON.stringify({ schemaVersion: 1, value: 'https://platform.test' }));
 const client = platformClient.createClient({ fetch: fakeFetch, storage, root: {}, location: { protocol: 'https:' } });
 await client.register({ name: 'O', email: 'p@x.test', password: 'longenough1' });
 await client.publishMenu('atlas-pub', doc());
 const menu = await client.serverMenu('atlas-pub');
 const item = menu.menu.items[0];
 const dataUrl = 'data:image/webp;base64,' + Buffer.from('RIFFxxxxWEBPVP8 ').toString('base64');
 const uploaded = await client.uploadPhoto('atlas-pub', { itemId: item.id, contentType: 'image/webp', dataUrl });
 assert.equal(uploaded.ok, true);
 assert.match(uploaded.payload.photo.url, /^\/api\/photos\//);
 const served = await api.handle({ method: 'GET', path: uploaded.payload.photo.url, body: null, headers: {} });
 assert.equal(served.status, 200);
});

test('the same routes hold over the D1 adapter contract', async () => {
 const store = createD1Store(createFakeD1());
 const api = createApi({ store, now: () => NOW, local: true });
 const call = (method, path, body, headers) => api.handle({ method, path, body, headers: headers || {} });
 const created = await call('POST', '/api/owners', { name: 'D1', email: 'd1@x.test', password: 'longenough1' });
 assert.equal(created.status, 201);
 const headers = { authorization: 'Bearer ' + created.body.token };
 const published = await call('PUT', '/api/restaurants/atlas-d1/menu', { ...doc(), restaurant: { ...doc().restaurant, slug: 'atlas-d1' } }, headers);
 assert.equal(published.status, 200, 'publish over D1');
 assert.equal(published.body.published.items.created, doc().items.length);
 const republished = await call('PUT', '/api/restaurants/atlas-d1/menu', { ...doc(), restaurant: { ...doc().restaurant, slug: 'atlas-d1' } }, headers);
 assert.equal(republished.body.published.items.created, 0, 'idempotent over D1');
 const menu = await call('GET', '/api/restaurants/atlas-d1');
 const item = menu.body.menu.items[0];
 const uploaded = await call('POST', '/api/restaurants/' + published.body.restaurant.id + '/photos', {
  itemId: item.id, contentType: 'image/webp',
  dataUrl: 'data:image/webp;base64,' + Buffer.from('RIFFxxxxWEBPVP8 ').toString('base64'),
 }, headers);
 assert.equal(uploaded.status, 201, 'upload over D1');
 const event = await call('POST', '/api/restaurants/atlas-d1/events', { type: 'discovery-view', deviceId: 'dev-d1' });
 assert.equal(event.status, 201, 'events over D1');
 const guest = await call('POST', '/api/guest/sync', { state: { savedRestaurants: ['atlas-d1'] } });
 assert.equal(guest.status, 201, 'guest sync over D1');
 const read = await call('GET', '/api/guest/' + guest.body.code);
 assert.deepEqual(read.body.state.savedRestaurants, ['atlas-d1'], 'guest state round-trips over D1');
});

test('the schema mirrors stay in step: every JS table has a CREATE TABLE in schema.sql', () => {
 const fs = require('node:fs');
 const path = require('node:path');
 const sql = fs.readFileSync(path.join(__dirname, '..', 'platform', 'schema.sql'), 'utf8');
 const schema = require('../platform/schema.js');
 for (const table of Object.keys(schema.TABLES)) {
  assert.match(sql, new RegExp('CREATE TABLE IF NOT EXISTS ' + table + ' \\('), 'schema.sql has ' + table);
 }
 assert.match(sql, /CREATE TABLE IF NOT EXISTS events/);
 assert.match(sql, /CREATE TABLE IF NOT EXISTS guest_profiles/);
 // The analytics table has no phone column, by construction.
 const events = schema.TABLES.events.columns;
 assert.equal(Object.keys(events).indexOf('phone'), -1);
 assert.ok(events.phone_hash);
});
