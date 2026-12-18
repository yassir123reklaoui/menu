// Platform layer (round 11 task 1): schema parity, geography, the API against
// the in-memory adapter, and the localStorage -> tables migration map.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

const schema = require('../platform/schema.js');
const geo = require('../platform/geo.js');
const auth = require('../platform/auth.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo, DEMO } = require('../platform/seed.js');
const migrate = require('../platform/migrate.js');

const sql = read('platform/schema.sql');

function tablesInSql() {
 const names = [];
 for (const match of sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(/g)) names.push(match[1]);
 return names;
}
function columnsInSql(table) {
 const start = sql.indexOf('CREATE TABLE IF NOT EXISTS ' + table + ' (');
 const end = sql.indexOf('\n);', start);
 const block = sql.slice(start, end);
 const columns = [];
 for (const line of block.split('\n').slice(1)) {
  const match = line.match(/^\s{2}([a-z_]+)\s+(TEXT|INTEGER|REAL|BOOLEAN)/);
  if (match) columns.push(match[1]);
 }
 return columns;
}

test('schema.sql and schema.js describe the same tables and columns', () => {
 const fromSql = tablesInSql().sort();
 const fromJs = schema.TABLES_LIST.slice().sort();
 assert.deepEqual(fromSql, fromJs, 'table sets match');
 for (const table of fromJs) {
  assert.deepEqual(columnsInSql(table).sort(), Object.keys(schema.TABLES[table].columns).sort(),
   table + ' columns match');
 }
});

test('schema.sql keeps the constraints the API relies on', () => {
 for (const fragment of [
  'email         TEXT NOT NULL UNIQUE',
  'CHECK (lat BETWEEN -90 AND 90)',
  'CHECK (lng BETWEEN -180 AND 180)',
  'CHECK (stars BETWEEN 1 AND 5)',
  'CHECK (party BETWEEN 1 AND 20)',
  'CHECK (qty > 0)',
  'CHECK (total_minor >= 0)',
  "CHECK (role IN ('owner', 'staff'))",
  "CHECK (status IN ('new', 'preparing', 'ready', 'done', 'cancelled'))",
  'CHECK (json_valid(name_json))',
  'ON DELETE CASCADE',
 ]) assert.ok(sql.includes(fragment), 'schema.sql has: ' + fragment);
 // Every money column is an integer.
 assert.equal((sql.match(/^\s+total_minor\s+INTEGER/gm) || []).length, 1, 'one total_minor column');
 assert.match(sql, /price_minor\s+INTEGER NOT NULL CHECK \(price_minor >= 0\)/);
});

test('the memory store refuses what the schema refuses', () => {
 const store = createMemoryStore();
 const missing = store.insert('restaurants', { id: 'r1', owner_id: 'nobody', slug: 'xx', name_json: { en: 'X' }, city: 'T', lat: 1, lng: 1, created_at: 1, updated_at: 1 });
 assert.equal(missing.ok, false, 'a restaurant without its owner is refused');
 assert.match(missing.errors[0], /owner/);
 const owner = store.insert('owners', { id: 'o1', name: 'O', email: 'a@b.c', password_hash: 'h', salt: 's', created_at: 1 });
 assert.ok(owner.ok);
 const badLat = store.insert('restaurants', { id: 'r2', owner_id: 'o1', slug: 'two', name_json: { en: 'X' }, city: 'T', lat: 91, lng: 1, created_at: 1, updated_at: 1 });
 assert.equal(badLat.ok, false);
 assert.match(badLat.errors[0], /between -90 and 90/);
 const okRow = store.insert('restaurants', { id: 'r3', owner_id: 'o1', slug: 'three', name_json: { en: 'X' }, city: 'T', lat: 35.5, lng: -5.3, created_at: 1, updated_at: 1 });
 assert.ok(okRow.ok);
 assert.equal(okRow.row.published, 1, 'defaults are filled in');
 const dupe = store.insert('restaurants', { id: 'r4', owner_id: 'o1', slug: 'three', name_json: { en: 'Y' }, city: 'T', lat: 35.5, lng: -5.3, created_at: 1, updated_at: 1 });
 assert.equal(dupe.ok, false, 'a slug is unique');
 assert.match(dupe.errors[0], /unique/);
 const money = store.insert('items', { id: 'i1', restaurant_id: 'r3', category_id: 'c1', name_json: { en: 'D' }, price_minor: -1 });
 assert.equal(money.ok, false, 'a negative price is refused');
 // Cascade: deleting the restaurant takes its items with it.
 store.insert('categories', { id: 'c1', restaurant_id: 'r3', name_json: { en: 'C' } });
 store.insert('items', { id: 'i2', restaurant_id: 'r3', category_id: 'c1', name_json: { en: 'D' }, price_minor: 100 });
 store.remove('restaurants', 'r3');
 assert.equal(store.all('items', { restaurant_id: 'r3' }).length, 0, 'items cascade');
});

test('haversine: Tétouan to Tangier is about 47 km, and the ordering is honest', () => {
 const tetouan = { lat: 35.5785, lng: -5.3684 };
 const tangier = { lat: 35.7595, lng: -5.8340 };
 const km = geo.haversineKm(tetouan, tangier);
 assert.ok(km > 44 && km < 50, 'distance ' + km.toFixed(1) + ' km');
 assert.equal(geo.haversineKm(tetouan, tetouan), 0);
 assert.equal(geo.haversineKm({ lat: 200, lng: 0 }, tangier), null, 'an impossible point has no distance');
 const list = [
  { id: 'far', lat: 33.5731, lng: -7.5898 },
  { id: 'near', lat: 35.58, lng: -5.37 },
  { id: 'mid', lat: 35.7595, lng: -5.834 },
  { id: 'nowhere' },
 ];
 const sorted = geo.sortByDistance(list, tetouan);
 assert.deepEqual(sorted.map((entry) => entry.id), ['near', 'mid', 'far', 'nowhere']);
 assert.equal(sorted[3].distanceKm, null, 'a restaurant with no point is last, not at 0 km');
 const near = geo.nearMe(list, { lat: 35.5785, lng: -5.3684, maxKm: 60 });
 assert.equal(near.ok, true);
 assert.deepEqual(near.restaurants.map((entry) => entry.id), ['near', 'mid', 'nowhere']);
 const denied = geo.nearMe(list, {});
 assert.equal(denied.ok, false);
 assert.equal(denied.reason, 'no-origin');
 assert.equal(denied.restaurants.length, list.length, 'the list is still there, just unsorted by distance');
});

test('city filter folds case and accents; search reads every language', () => {
 const list = [
  { slug: 'cafe-atlas', name: { en: 'Café Atlas', ar: 'مقهى الأطلس' }, city: 'Tétouan' },
  { slug: 'dar-zitoun', name: { en: 'Dar Zitoun' }, city: 'Tangier' },
 ];
 assert.equal(geo.filterCity(list, 'tetouan').length, 1);
 assert.equal(geo.filterCity(list, '  TÉTOUAN ').length, 1);
 assert.equal(geo.filterCity(list, '').length, 2);
 assert.equal(geo.search(list, 'atlas').length, 1);
 assert.equal(geo.search(list, 'الأطلس').length, 1, 'Arabic search works');
 assert.equal(geo.search(list, 'tang').length, 1, 'the city is searchable');
});

test('a seeded owner can sign in and read the demo restaurant end to end', async () => {
 const store = createMemoryStore();
 const seeded = await seedDemo(store);
 assert.ok(seeded.ok, JSON.stringify(seeded.errors));
 const api = createApi({ store, seeded: true });
 const health = await api.handle({ method: 'GET', path: '/api/health' });
 assert.equal(health.status, 200);
 assert.equal(health.body.ok, true);
 const signIn = await api.handle({ method: 'POST', path: '/api/sessions', body: { email: DEMO.email, password: DEMO.password } });
 assert.equal(signIn.status, 201);
 assert.ok(signIn.body.token);
 assert.equal(signIn.body.owner.email, DEMO.email);
 assert.equal(signIn.body.owner.password_hash, undefined, 'the hash never leaves the store');
 const wrong = await api.handle({ method: 'POST', path: '/api/sessions', body: { email: DEMO.email, password: 'nope' } });
 assert.equal(wrong.status, 401);
 const list = await api.handle({ method: 'GET', path: '/api/restaurants' });
 assert.equal(list.status, 200);
 assert.equal(list.body.count, 1);
 assert.equal(list.body.restaurants[0].slug, 'cafe-atlas');
 assert.equal(list.body.restaurants[0].city, 'Tétouan');
 const menu = await api.handle({ method: 'GET', path: '/api/restaurants/cafe-atlas' });
 assert.equal(menu.status, 200);
 assert.ok(menu.body.menu.categories.length >= 4);
 assert.ok(menu.body.menu.items.length >= 8);
 const tagine = menu.body.menu.items.find((item) => /tagine/i.test(item.name.en));
 assert.equal(tagine.priceMinor, 6500, 'money stays in integer minor units');
});

test('near-me and the city filter run in the API', async () => {
 const store = createMemoryStore();
 await seedDemo(store);
 const api = createApi({ store });
 const owner = await api.handle({ method: 'POST', path: '/api/sessions', body: { email: DEMO.email, password: DEMO.password } });
 const headers = { authorization: 'Bearer ' + owner.body.token };
 const second = await api.handle({
  method: 'POST', path: '/api/restaurants', headers,
  body: { name: { en: 'Riad Nomad', ar: 'رياض نوماد' }, city: 'Tangier', lat: 35.7595, lng: -5.8340 },
 });
 assert.equal(second.status, 201);
 const third = await api.handle({
  method: 'POST', path: '/api/restaurants', headers,
  body: { name: { en: 'Casa Grill' }, city: 'Casablanca', lat: 33.5731, lng: -7.5898 },
 });
 assert.equal(third.status, 201);
 const near = await api.handle({ method: 'GET', path: '/api/restaurants?lat=35.5785&lng=-5.3684' });
 assert.deepEqual(near.body.restaurants.map((entry) => entry.slug), ['cafe-atlas', 'riad-nomad', 'casa-grill']);
 assert.ok(near.body.restaurants[0].distanceKm < 1, 'the seed is at the origin');
 assert.ok(near.body.restaurants[1].distanceKm > 40, 'Tangier is a real drive away');
 const byCity = await api.handle({ method: 'GET', path: '/api/restaurants?city=tangier' });
 assert.equal(byCity.body.count, 1);
 assert.equal(byCity.body.restaurants[0].city, 'Tangier');
 const cities = await api.handle({ method: 'GET', path: '/api/restaurants' });
 assert.deepEqual(cities.body.cities, ['Casablanca', 'Tangier', 'Tétouan']);
 const within = await api.handle({ method: 'GET', path: '/api/restaurants?lat=35.5785&lng=-5.3684&maxKm=60' });
 assert.deepEqual(within.body.restaurants.map((entry) => entry.slug), ['cafe-atlas', 'riad-nomad']);
 const noOrigin = await api.handle({ method: 'GET', path: '/api/restaurants?sort=distance' });
 assert.equal(noOrigin.body.nearMe.ok, false, 'the API says it has no origin instead of pretending');
});

test('owner-only writes: no session 401, another owner 403, staff 403', async () => {
 const store = createMemoryStore();
 await seedDemo(store);
 const api = createApi({ store });
 const anon = await api.handle({ method: 'PATCH', path: '/api/restaurants/' + store.first('restaurants', {}).id, body: { city: 'X' } });
 assert.equal(anon.status, 401);
 const owner = await api.handle({ method: 'POST', path: '/api/sessions', body: { email: DEMO.email, password: DEMO.password } });
 const mine = { authorization: 'Bearer ' + owner.body.token };
 // A second owner, created directly, with a session of their own.
 const otherHash = await auth.createPassword('another-pass-2026', { iterations: 1000 });
 const other = store.insert('owners', { id: 'own_other', name: 'Other', email: 'other@test.local',
  password_hash: otherHash.record.passwordHash, salt: otherHash.record.salt, iterations: 1000, role: 'owner', created_at: 1 });
 assert.ok(other.ok);
 const otherSignIn = await api.handle({ method: 'POST', path: '/api/sessions', body: { email: 'other@test.local', password: 'another-pass-2026' } });
 const theirs = { authorization: 'Bearer ' + otherSignIn.body.token };
 const restaurant = store.first('restaurants', {});
 const refused = await api.handle({ method: 'PATCH', path: '/api/restaurants/' + restaurant.id, headers: theirs, body: { city: 'Tangier' } });
 assert.equal(refused.status, 403, 'another owner cannot edit this restaurant');
 const allowed = await api.handle({ method: 'PATCH', path: '/api/restaurants/' + restaurant.id, headers: mine, body: { city: 'Tétouan' } });
 assert.equal(allowed.status, 200);
 const staffHash = await auth.createPassword('staff-pass-2026', { iterations: 1000 });
 store.insert('owners', { id: 'own_staff', name: 'Staff', email: 'staff@test.local',
  password_hash: staffHash.record.passwordHash, salt: staffHash.record.salt, iterations: 1000, role: 'staff', created_at: 1 });
 const staffSignIn = await api.handle({ method: 'POST', path: '/api/sessions', body: { email: 'staff@test.local', password: 'staff-pass-2026' } });
 const staff = { authorization: 'Bearer ' + staffSignIn.body.token };
 const created = await api.handle({ method: 'POST', path: '/api/restaurants', headers: staff, body: { name: { en: 'Nope' }, city: 'X', lat: 1, lng: 1 } });
 assert.equal(created.status, 403, 'a staff account cannot open a restaurant');
 const orderForStaff = await api.handle({ method: 'GET', path: '/api/restaurants/' + restaurant.id + '/orders', headers: staff });
 assert.equal(orderForStaff.status, 403, 'a staff account of another owner reads nothing');
});

test('orders: a guest places one, the owner lists it, the status moves', async () => {
 const store = createMemoryStore();
 await seedDemo(store);
 const api = createApi({ store });
 const restaurant = store.first('restaurants', {});
 const items = store.all('items', { restaurant_id: restaurant.id });
 const tagine = items.find((item) => /tagine/i.test(item.name_json.en));
 const placed = await api.handle({
  method: 'POST', path: '/api/restaurants/' + restaurant.id + '/orders',
  body: { table: '4', mode: 'dine-in', guest: { name: 'Yassir', phone: '+212707240496' },
   lines: [{ itemId: tagine.id, qty: 2 }] },
 });
 assert.equal(placed.status, 201, JSON.stringify(placed.body));
 assert.equal(placed.body.order.money.totalMinor, 13000);
 assert.equal(placed.body.order.lines[0].lineMinor, 13000);
 assert.equal(placed.body.order.status, 'new');
 const noTable = await api.handle({
  method: 'POST', path: '/api/restaurants/' + restaurant.id + '/orders',
  body: { mode: 'dine-in', lines: [{ itemId: tagine.id, qty: 1 }] },
 });
 assert.equal(noTable.status, 400, 'a dine-in order needs a table');
 const owner = await api.handle({ method: 'POST', path: '/api/sessions', body: { email: DEMO.email, password: DEMO.password } });
 const headers = { authorization: 'Bearer ' + owner.body.token };
 const listed = await api.handle({ method: 'GET', path: '/api/restaurants/' + restaurant.id + '/orders', headers });
 assert.equal(listed.status, 200);
 assert.equal(listed.body.count, 1);
 const moved = await api.handle({ method: 'PATCH', path: '/api/orders/' + placed.body.order.id, headers, body: { status: 'preparing' } });
 assert.equal(moved.status, 200);
 const ready = await api.handle({ method: 'PATCH', path: '/api/orders/' + placed.body.order.id, headers, body: { status: 'ready' } });
 assert.equal(ready.status, 200);
 assert.equal(ready.body.order.status, 'ready');
 const badStatus = await api.handle({ method: 'PATCH', path: '/api/orders/' + placed.body.order.id, headers, body: { status: 'flying' } });
 assert.equal(badStatus.status, 400);
 const anonList = await api.handle({ method: 'GET', path: '/api/restaurants/' + restaurant.id + '/orders' });
 assert.equal(anonList.status, 401, 'the order book is not public');
});

test('bookings, service and feedback have a public write and an owner read', async () => {
 const store = createMemoryStore();
 await seedDemo(store);
 const api = createApi({ store });
 const restaurant = store.first('restaurants', {});
 const owner = await api.handle({ method: 'POST', path: '/api/sessions', body: { email: DEMO.email, password: DEMO.password } });
 const headers = { authorization: 'Bearer ' + owner.body.token };
 const nowMs = Date.now();
 const booking = await api.handle({ method: 'POST', path: '/api/restaurants/' + restaurant.id + '/bookings',
  body: { name: 'Sara', phone: '+212600000000', party: 3, atMs: nowMs + 86400000 } });
 assert.equal(booking.status, 201);
 const past = await api.handle({ method: 'POST', path: '/api/restaurants/' + restaurant.id + '/bookings',
  body: { name: 'Sara', phone: '+212600000000', party: 3, atMs: nowMs - 1000 } });
 assert.equal(past.status, 400, 'a booking in the past is refused');
 const service = await api.handle({ method: 'POST', path: '/api/restaurants/' + restaurant.id + '/service',
  body: { table: '4', kind: 'waiter' } });
 assert.equal(service.status, 201);
 const rating = await api.handle({ method: 'POST', path: '/api/restaurants/' + restaurant.id + '/feedback',
  body: { stars: 5, comment: 'Lovely' } });
 assert.equal(rating.status, 201);
 const ratings = await api.handle({ method: 'GET', path: '/api/restaurants/' + restaurant.id + '/feedback', headers });
 assert.equal(ratings.body.count, 1);
 assert.equal(ratings.body.average, 5);
 const requests = await api.handle({ method: 'GET', path: '/api/restaurants/' + restaurant.id + '/service', headers });
 assert.equal(requests.body.count, 1);
 assert.equal(requests.body.requests[0].kind, 'waiter');
});

test('migration map: localStorage keys land in the right tables, the rest stays', async () => {
 const menuDoc = {
  schemaVersion: 1,
  restaurant: { name: { en: 'Café Atlas', ar: 'مقهى الأطلس' }, currency: 'MAD', timezone: 'Africa/Casablanca',
   whatsapp: '+212 600-000000', hours: { mon: [['11:30', '15:00']] }, city: 'Tétouan', lat: 35.5785, lng: -5.3684 },
  categories: [{ id: 'mains', sort: 2, name: { en: 'Mains' } }],
  items: [{ id: 'tagine', categoryId: 'mains', name: { en: 'Chicken Tagine' }, desc: { en: 'Lemon, olives' },
   priceMinor: 6500, allergens: [], available: true, special: true, photoUrl: 'photos/dish-tagine.webp' }],
 };
 const dump = {
  'menu.v1.profiles': JSON.stringify({ schemaVersion: 1, value: { profiles: [{ id: 'p1', name: 'Café Atlas' }], activeId: 'p1' } }),
  'menu.v1.profile.p1': JSON.stringify({ schemaVersion: 1, value: menuDoc }),
  'menu.v1.orders': JSON.stringify({ schemaVersion: 1, value: { orders: [{
   id: 'o1', atMs: 1766000000000, table: '4', status: 'sent', currency: 'MAD', totalMinor: 6500,
   subtotalMinor: 6500, profileId: 'p1', lines: [{ itemId: 'tagine', name: 'Chicken Tagine', qty: 1, unitMinor: 6500, lineMinor: 6500 }],
   statusHistory: [{ status: 'new', atMs: 1766000000000 }, { status: 'ready', atMs: 1766000600000 }],
  }] } }),
  'menu.v1.bookings': JSON.stringify({ schemaVersion: 1, value: { bookings: [{
   id: 'b1', createdAtMs: 1766000000000, atMs: 1766100000000, party: 3, name: 'Sara', phone: '+212600000000', status: 'confirmed',
  }] } }),
  'menu.v1.serviceRequests': JSON.stringify({ schemaVersion: 1, value: { requests: [{
   id: 's1', table: '4', kind: 'bill', status: 'done', createdAtMs: 1766000000000,
  }] } }),
  'menu.v1.feedback': JSON.stringify({ schemaVersion: 1, value: [{ id: 'f1', orderId: 'o1', stars: 5, comment: 'Great', createdAtMs: 1766000000000 }] }),
  'menu.v1.pin': JSON.stringify({ schemaVersion: 1, value: { salt: 'x', hash: 'y' } }),
  'menu.v1.cart': JSON.stringify({ schemaVersion: 1, value: { lines: [] } }),
  'menu.v1.theme': JSON.stringify({ schemaVersion: 1, value: 'dark' }),
 };
 const planned = migrate.plan(dump, { nowMs: 1767000000000 });
 assert.equal(planned.counts.restaurants, 1);
 assert.equal(planned.counts.categories, 1);
 assert.equal(planned.counts.items, 1);
 assert.equal(planned.counts.orders, 1);
 assert.equal(planned.counts.order_lines, 1);
 assert.equal(planned.counts.bookings, 1);
 assert.equal(planned.counts.service_requests, 1);
 assert.equal(planned.counts.feedback, 1);
 assert.equal(planned.tables.orders[0].status, 'ready', 'the kitchen status comes from the history');
 assert.equal(planned.tables.orders[0].mode, 'dine-in', 'a table makes it dine-in');
 assert.equal(planned.tables.restaurants[0].whatsapp, '212600000000', 'the number is digits only');
 assert.equal(planned.tables.restaurants[0].published, 1, 'a restaurant with a point is discoverable');
 const skippedKeys = planned.skipped.map((entry) => entry.key);
 assert.ok(skippedKeys.includes('menu.v1.pin'), 'the PIN never travels');
 assert.ok(skippedKeys.includes('menu.v1.cart'), 'the cart stays on the device');
 assert.ok(skippedKeys.includes('menu.v1.theme'));
 // Apply it and read it back through the API.
 const store = createMemoryStore();
 const applied = await migrate.apply(store, planned, { email: 'migrated@test.local', password: 'migrated-pass-2026' });
 assert.ok(applied.ok, JSON.stringify(applied.errors));
 assert.equal(applied.counts.restaurants, 1);
 assert.equal(applied.counts.items, 1);
 const api = createApi({ store });
 const signIn = await api.handle({ method: 'POST', path: '/api/sessions', body: { email: 'migrated@test.local', password: 'migrated-pass-2026' } });
 assert.equal(signIn.status, 201);
 const list = await api.handle({ method: 'GET', path: '/api/restaurants' });
 assert.equal(list.body.count, 1);
 const slug = list.body.restaurants[0].slug;
 const menu = await api.handle({ method: 'GET', path: '/api/restaurants/' + slug });
 assert.equal(menu.body.menu.items[0].name.en, 'Chicken Tagine');
 assert.equal(menu.body.menu.items[0].priceMinor, 6500);
});

test('a restaurant with no map point migrates unpublished and says so', () => {
 const dump = {
  'menu.v1.profiles': JSON.stringify({ schemaVersion: 1, value: { profiles: [{ id: 'p9', name: 'Nowhere' }] } }),
  'menu.v1.profile.p9': JSON.stringify({ schemaVersion: 1, value: {
   schemaVersion: 1, restaurant: { name: { en: 'Nowhere Diner' } }, categories: [], items: [],
  } }),
 };
 const planned = migrate.plan(dump, { nowMs: 1 });
 assert.equal(planned.tables.restaurants[0].published, 0);
 assert.ok(planned.notes.some((note) => /no map point/.test(note)));
});

test('password hashing is salted and verify is constant-time-ish', async () => {
 const first = await auth.createPassword('correct horse battery', { iterations: 1000 });
 const second = await auth.createPassword('correct horse battery', { iterations: 1000 });
 assert.notEqual(first.record.salt, second.record.salt);
 assert.notEqual(first.record.passwordHash, second.record.passwordHash);
 assert.equal(await auth.verifyPassword('correct horse battery', first.record), true);
 assert.equal(await auth.verifyPassword('wrong horse battery', first.record), false);
 const short = await auth.createPassword('short', { iterations: 1000 });
 assert.equal(short.ok, false);
});
