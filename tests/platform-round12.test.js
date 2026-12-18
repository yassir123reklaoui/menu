// Platform round 12: password reset, session refresh, idempotent order
// create, upload adapters, order-sync reconciliation, and the D1 store
// exercised through a fake D1 driver running the same contract assertions
// as the memory store.
const test = require('node:test');
const assert = require('node:assert/strict');

const schema = require('../platform/schema.js');
const auth = require('../platform/auth.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createD1Store } = require('../platform/d1-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo, DEMO } = require('../platform/seed.js');
const uploads = require('../platform/uploads.js');
const orderSync = require('../platform/order-sync.js');

// ---------------------------------------------------------------- fake D1 --
// Interprets exactly the SQL shapes platform/d1-store.js emits:
//   INSERT INTO t (cols) VALUES (?, ...)
//   SELECT * FROM t [WHERE col = ? [AND col = ? ...]]
//   SELECT COUNT(*) AS n FROM t
//   UPDATE t SET col = ?, ... WHERE pk = ?
//   DELETE FROM t WHERE pk = ?
// and simulates the DDL around them: column defaults, NOT NULL, primary and
// unique keys, foreign keys, ON DELETE CASCADE (recursive). Every statement
// is recorded so a test can prove no other SQL shape slipped in.
function createFakeD1() {
 const tables = new Map(Object.keys(schema.TABLES).map((name) => [name, []]));
 const statements = [];
 const primaryOf = (table) => schema.TABLES[table].primary;

 function checkRow(table, row, skipId) {
  const def = schema.TABLES[table];
  for (const [name, spec] of Object.entries(def.columns)) {
   if (spec.required && (row[name] === undefined || row[name] === null)) {
    throw new Error('NOT NULL constraint failed: ' + table + '.' + name);
   }
  }
  const keySets = [[def.primary], ...(def.unique || [])];
  for (const keySet of keySets) {
   const clash = tables.get(table).some((other) => other[def.primary] !== skipId &&
    keySet.every((column) => other[column] === row[column]));
   if (clash) throw new Error('UNIQUE constraint failed: ' + table + '.' + keySet.join(', '));
  }
  for (const fk of def.foreign || []) {
   const value = row[fk.column];
   if (value === undefined || value === null) continue;
   if (!tables.get(fk.table).some((parent) => parent[primaryOf(fk.table)] === value)) {
    throw new Error('FOREIGN KEY constraint failed: ' + table + '.' + fk.column);
   }
  }
 }
 function cascade(table, id) {
  for (const child of Object.keys(schema.TABLES)) {
   for (const fk of schema.TABLES[child].foreign || []) {
    if (fk.table !== table) continue;
    const doomed = tables.get(child).filter((row) => row[fk.column] === id);
    tables.set(child, tables.get(child).filter((row) => row[fk.column] !== id));
    for (const row of doomed) cascade(child, row[primaryOf(child)]);
   }
  }
 }
 function execute(sql, values) {
  statements.push(sql);
  let match = sql.match(/^INSERT INTO (\w+) \(([\w, ]+)\) VALUES \(([\?, ]+)\)$/);
  if (match) {
   const [, table, columnList] = match;
   const columns = columnList.split(',').map((name) => name.trim());
   const given = {};
   columns.forEach((column, index) => { given[column] = values[index]; });
   const row = schema.withDefaults(table, given); // SQL DEFAULTs
   for (const column of Object.keys(schema.TABLES[table].columns)) {
    if (row[column] === undefined) row[column] = null;
    if (schema.TABLES[table].columns[column].type === 'json' && typeof row[column] === 'object') {
     row[column] = JSON.stringify(row[column]); // stored as TEXT, like D1
    }
   }
   checkRow(table, row);
   tables.get(table).push(row);
   return { meta: { changes: 1 } };
  }
  match = sql.match(/^SELECT COUNT\(\*\) AS n FROM (\w+)$/);
  if (match) return { first: { n: tables.get(match[1]).length } };
  match = sql.match(/^SELECT \* FROM (\w+)(?: WHERE (.+))?$/);
  if (match) {
   const [, table, where] = match;
   const columns = where ? where.split(' AND ').map((part) => part.replace(/ = \?$/, '')) : [];
   const rows = tables.get(table)
    .filter((row) => columns.every((column, index) => row[column] === values[index]))
    .map((row) => ({ ...row }));
   return { results: rows, first: rows.length ? rows[0] : null };
  }
  match = sql.match(/^UPDATE (\w+) SET (.+) WHERE (\w+) = \?$/);
  if (match) {
   const [, table, setList, pk] = match;
   const columns = setList.split(',').map((part) => part.trim().replace(/ = \?$/, ''));
   const id = values[values.length - 1];
   const row = tables.get(table).find((candidate) => candidate[pk] === id);
   if (!row) return { meta: { changes: 0 } };
   const next = { ...row };
   columns.forEach((column, index) => { next[column] = values[index]; });
   checkRow(table, next, id);
   Object.assign(row, next);
   return { meta: { changes: 1 } };
  }
  match = sql.match(/^DELETE FROM (\w+) WHERE (\w+) = \?$/);
  if (match) {
   const [, table, pk] = match;
   const before = tables.get(table).length;
   tables.set(table, tables.get(table).filter((row) => row[pk] !== values[0]));
   const changes = before - tables.get(table).length;
   if (changes) cascade(table, values[0]);
   return { meta: { changes } };
  }
  throw new Error('fake D1 does not understand: ' + sql);
 }
 return {
  statements,
  prepare(sql) {
   let values = [];
   const statement = {
    bind(...bound) { values = bound; return statement; },
    async run() { return execute(sql, values); },
    async first() { return execute(sql, values).first || null; },
    async all() { return { results: execute(sql, values).results || [] }; },
   };
   return statement;
  },
 };
}

// ---------------------------------------------------------- store contract --
// The same assertions for both adapters; every call is awaited, which is how
// api.js uses the interface.
async function storeContract(store, label) {
 const owner = await store.insert('owners', {
  id: 'own_1', name: 'O', email: 'o@test.local', password_hash: 'h', salt: 's', created_at: 1,
 });
 assert.equal(owner.ok, true, label + ': owner insert');
 const restaurant = await store.insert('restaurants', {
  id: 'rst_1', owner_id: 'own_1', slug: 'one', name_json: { en: 'One' }, city: 'Tétouan',
  lat: 35.5, lng: -5.3, created_at: 1, updated_at: 1,
 });
 assert.equal(restaurant.ok, true, label + ': restaurant insert');
 assert.deepEqual(restaurant.row.cuisines_json, [], label + ': cuisines default [] on insert');
 assert.equal(restaurant.row.published, 1, label + ': published default');

 const dupeId = await store.insert('owners', {
  id: 'own_1', name: 'O2', email: 'o2@test.local', password_hash: 'h', salt: 's', created_at: 1,
 });
 assert.equal(dupeId.ok, false, label + ': duplicate primary key refused');
 const dupeSlug = await store.insert('restaurants', {
  id: 'rst_2', owner_id: 'own_1', slug: 'one', name_json: { en: 'Two' }, city: 'X',
  lat: 1, lng: 1, created_at: 1, updated_at: 1,
 });
 assert.equal(dupeSlug.ok, false, label + ': duplicate slug refused');
 const orphan = await store.insert('categories', { id: 'cat_x', restaurant_id: 'nope', name_json: { en: 'X' } });
 assert.equal(orphan.ok, false, label + ': foreign key refused');

 await store.insert('categories', { id: 'cat_1', restaurant_id: 'rst_1', name_json: { en: 'Mains' }, sort: 1 });
 await store.insert('items', {
  id: 'itm_1', restaurant_id: 'rst_1', category_id: 'cat_1',
  name_json: { en: 'Tagine' }, price_minor: 6500, focal_x: 0.25, focal_y: 0.75,
 });
 await store.insert('orders', {
  id: 'ord_1', restaurant_id: 'rst_1', total_minor: 6500, created_at: 2, updated_at: 2,
 });
 await store.insert('sessions', { id: 'ses_1', owner_id: 'own_1', token: 'tok', created_at: 1, expires_at: 99 });
 await store.insert('password_resets', {
  id: 'rstok_1', owner_id: 'own_1', token_hash: 'abc', created_at: 1, expires_at: 99, used_at: null,
 });

 const got = await store.get('items', 'itm_1');
 assert.equal(got.price_minor, 6500, label + ': get');
 assert.equal(got.focal_x, 0.25, label + ': focal round-trips');
 assert.equal(await store.get('items', 'missing'), null, label + ': get missing is null');
 got.price_minor = 1;
 assert.equal((await store.get('items', 'itm_1')).price_minor, 6500,
  label + ': get returns a copy, mutation does not leak');

 assert.equal((await store.all('items', { restaurant_id: 'rst_1' })).length, 1, label + ': all where');
 assert.equal((await store.all('items', { price_minor: (value) => value > 1000 })).length, 1,
  label + ': function predicate applied');
 assert.equal((await store.first('restaurants', { slug: 'one' })).id, 'rst_1', label + ': first');
 assert.equal(await store.first('restaurants', { slug: 'nope' }), null, label + ': first missing');
 assert.equal(await store.count('items'), 1, label + ': count');
 assert.equal(await store.count('feedback'), 0, label + ': count empty');

 const updated = await store.update('items', 'itm_1', { price_minor: 7000 });
 assert.equal(updated.ok, true, label + ': update');
 assert.equal(updated.row.price_minor, 7000, label + ': update returns the row');
 const missingUpdate = await store.update('items', 'missing', { price_minor: 1 });
 assert.equal(missingUpdate.ok, false, label + ': update of a missing row is refused');

 const removed = await store.remove('restaurants', 'rst_1');
 assert.equal(removed.ok, true, label + ': remove');
 assert.equal(await store.count('items'), 0, label + ': items cascade');
 assert.equal(await store.count('categories'), 0, label + ': categories cascade');
 assert.equal(await store.count('orders'), 0, label + ': orders cascade');
 assert.equal((await store.remove('restaurants', 'rst_1')).ok, false, label + ': remove twice refused');

 // Grandchild cascade: owner -> restaurant -> item, plus session + reset.
 await store.insert('restaurants', {
  id: 'rst_9', owner_id: 'own_1', slug: 'nine', name_json: { en: 'Nine' }, city: 'X',
  lat: 1, lng: 1, created_at: 1, updated_at: 1,
 });
 await store.insert('categories', { id: 'cat_9', restaurant_id: 'rst_9', name_json: { en: 'C' } });
 await store.insert('items', {
  id: 'itm_9', restaurant_id: 'rst_9', category_id: 'cat_9', name_json: { en: 'D' }, price_minor: 100,
 });
 await store.remove('owners', 'own_1');
 assert.equal(await store.count('restaurants'), 0, label + ': owner cascade restaurants');
 assert.equal(await store.count('items'), 0, label + ': owner cascade grandchildren');
 assert.equal(await store.count('sessions'), 0, label + ': owner cascade sessions');
 assert.equal(await store.count('password_resets'), 0, label + ': owner cascade password_resets');
}

test('store contract: memory store', async () => {
 await storeContract(createMemoryStore(), 'memory');
});

test('store contract: D1 store over the fake driver', async () => {
 const fake = createFakeD1();
 await storeContract(createD1Store(fake), 'd1');
 assert.ok(fake.statements.length > 20, 'the driver really ran SQL');
 for (const sql of fake.statements) {
  assert.match(sql, /^(INSERT INTO|SELECT|UPDATE|DELETE FROM) /, 'only emitted shapes: ' + sql);
 }
});

// ------------------------------------------------------------------- auth --
test('auth: reset token record shape, hashing, expiry and single-use', async () => {
 const { token, record } = await auth.createResetToken('own_1', { nowMs: 1000, ttlMs: 5000, token: 'secret-token' });
 assert.deepEqual(Object.keys(record).sort(),
  ['createdAt', 'expiresAt', 'id', 'ownerId', 'tokenHash', 'usedAt']);
 assert.equal(record.ownerId, 'own_1');
 assert.equal(record.createdAt, 1000);
 assert.equal(record.expiresAt, 6000);
 assert.equal(record.usedAt, null);
 assert.notEqual(record.tokenHash, token, 'only the hash is stored');
 assert.equal(record.tokenHash, await auth.hashToken('secret-token'));
 assert.deepEqual(auth.resetRecordFromRow(auth.resetTokenRow(record)), record, 'row round-trip');

 assert.deepEqual(await auth.verifyResetToken(token, record, 2000), { ok: true });
 assert.deepEqual(await auth.verifyResetToken('wrong', record, 2000), { ok: false, reason: 'mismatch' });
 assert.deepEqual(await auth.verifyResetToken(token, record, 6000), { ok: false, reason: 'expired' });
 const used = auth.markResetUsed(record, 3000);
 assert.equal(used.usedAt, 3000);
 assert.equal(record.usedAt, null, 'markResetUsed copies');
 assert.deepEqual(await auth.verifyResetToken(token, used, 3500), { ok: false, reason: 'used' });
 assert.deepEqual(await auth.verifyResetToken(token, null, 2000), { ok: false, reason: 'missing' });
});

test('auth: session refresh extends, rotates, and refuses the expired', () => {
 const session = auth.sessionRecord('own_1', { nowMs: 1000, ttlMs: 10000 });
 const extended = auth.refreshSession(session, { nowMs: 5000, ttlMs: 10000 });
 assert.equal(extended.ok, true);
 assert.equal(extended.session.token, session.token, 'extend keeps the token');
 assert.equal(extended.session.expiresAt, 15000);
 assert.equal(extended.rotated, false);
 const rotated = auth.refreshSession(session, { nowMs: 5000, rotate: true, token: 'fresh' });
 assert.equal(rotated.session.token, 'fresh');
 assert.equal(rotated.rotated, true);
 assert.ok(rotated.session.expiresAt > session.expiresAt, 'rotation also extends');
 const row = auth.sessionRow(session);
 assert.equal(auth.refreshSession(row, { nowMs: 5000 }).ok, true, 'snake_case rows accepted');
 assert.deepEqual(auth.refreshSession(session, { nowMs: 11000 }), { ok: false, reason: 'expired' });
 assert.deepEqual(auth.refreshSession(null, {}), { ok: false, reason: 'missing' });
});

// -------------------------------------------------------------- reset flow --
async function seededApi(opts) {
 const store = createMemoryStore();
 await seedDemo(store);
 return { store, api: createApi({ store, ...(opts || {}) }) };
}
const signIn = (api, password) => api.handle({
 method: 'POST', path: '/api/sessions', body: { email: DEMO.email, password: password || DEMO.password },
});

test('password reset: local shape returns the token, confirm is single-use and kills sessions', async () => {
 const { store, api } = await seededApi({ local: true });
 const before = await signIn(api);
 assert.equal(before.status, 201);
 const requested = await api.handle({
  method: 'POST', path: '/api/password-reset/request', body: { email: DEMO.email },
 });
 assert.equal(requested.status, 200);
 assert.ok(requested.body.resetToken, 'local shape hands the token back');
 assert.match(requested.body.note, /no email is sent/i);
 const stored = await store.all('password_resets');
 assert.equal(stored.length, 1);
 assert.notEqual(stored[0].token_hash, requested.body.resetToken, 'hash at rest');

 const short = await api.handle({
  method: 'POST', path: '/api/password-reset/confirm',
  body: { token: requested.body.resetToken, password: 'short' },
 });
 assert.equal(short.status, 400, 'a short password is refused');
 const confirmed = await api.handle({
  method: 'POST', path: '/api/password-reset/confirm',
  body: { token: requested.body.resetToken, password: 'brand-new-pass-2026' },
 });
 assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
 assert.equal(confirmed.body.reset, true);
 const replay = await api.handle({
  method: 'POST', path: '/api/password-reset/confirm',
  body: { token: requested.body.resetToken, password: 'another-pass-2026' },
 });
 assert.equal(replay.status, 400, 'single-use: the same token cannot confirm twice');
 assert.equal(replay.body.error.code, 'invalid-reset-token');

 const oldSession = await api.handle({
  method: 'GET', path: '/api/restaurants/' + store.first('restaurants', {}).id + '/orders',
  headers: { authorization: 'Bearer ' + before.body.token },
 });
 assert.equal(oldSession.status, 401, 'sessions are invalidated by a reset');
 assert.equal((await signIn(api)).status, 401, 'the old password is dead');
 assert.equal((await signIn(api, 'brand-new-pass-2026')).status, 201, 'the new password works');
});

test('password reset: production shape never echoes a token; unknown email looks the same', async () => {
 const { store, api } = await seededApi({ env: 'production' });
 const known = await api.handle({
  method: 'POST', path: '/api/password-reset/request', body: { email: DEMO.email },
 });
 assert.equal(known.status, 200);
 assert.equal(known.body.resetToken, undefined, 'no token in production shape');
 assert.match(known.body.note, /no email is sent/i);
 assert.equal((await store.all('password_resets')).length, 1, 'the reset row still exists');
 const unknown = await api.handle({
  method: 'POST', path: '/api/password-reset/request', body: { email: 'nobody@test.local' },
 });
 assert.equal(unknown.status, 200);
 assert.deepEqual(unknown.body, known.body, 'no account oracle');
});

test('password reset: expiry, and a new request supersedes the old token', async () => {
 let nowMs = 1000000;
 const store = createMemoryStore();
 await seedDemo(store, { nowMs });
 const api = createApi({ store, local: true, now: () => nowMs });
 const first = await api.handle({
  method: 'POST', path: '/api/password-reset/request', body: { email: DEMO.email },
 });
 const second = await api.handle({
  method: 'POST', path: '/api/password-reset/request', body: { email: DEMO.email },
 });
 const superseded = await api.handle({
  method: 'POST', path: '/api/password-reset/confirm',
  body: { token: first.body.resetToken, password: 'brand-new-pass-2026' },
 });
 assert.equal(superseded.status, 400, 'the superseded token is dead');
 nowMs += auth.RESET_TTL_MS + 1;
 const expired = await api.handle({
  method: 'POST', path: '/api/password-reset/confirm',
  body: { token: second.body.resetToken, password: 'brand-new-pass-2026' },
 });
 assert.equal(expired.status, 400, 'an expired token is refused');
 const garbage = await api.handle({
  method: 'POST', path: '/api/password-reset/confirm',
  body: { token: 'not-a-token', password: 'brand-new-pass-2026' },
 });
 assert.equal(garbage.status, 400);
 assert.equal(garbage.body.error.code, expired.body.error.code, 'one generic error');
});

// ----------------------------------------------------------- session refresh --
test('sessions/refresh rotates by default and can only extend', async () => {
 const { store, api } = await seededApi();
 const signed = await signIn(api);
 const headers = { authorization: 'Bearer ' + signed.body.token };
 const extended = await api.handle({
  method: 'POST', path: '/api/sessions/refresh', headers, body: { rotate: false },
 });
 assert.equal(extended.status, 200);
 assert.equal(extended.body.token, signed.body.token, 'extend keeps the token');
 assert.equal(extended.body.rotated, false);
 assert.ok(extended.body.expiresAt >= signed.body.expiresAt);
 const rotated = await api.handle({ method: 'POST', path: '/api/sessions/refresh', headers, body: {} });
 assert.equal(rotated.status, 200);
 assert.notEqual(rotated.body.token, signed.body.token, 'rotation mints a new token');
 assert.equal(rotated.body.rotated, true);
 const stale = await api.handle({ method: 'POST', path: '/api/sessions/refresh', headers, body: {} });
 assert.equal(stale.status, 401, 'the rotated-away token is dead');
 const fresh = await api.handle({
  method: 'POST', path: '/api/sessions/refresh',
  headers: { authorization: 'Bearer ' + rotated.body.token }, body: {},
 });
 assert.equal(fresh.status, 200, 'the new token works');
 assert.equal(store.count('sessions'), 1, 'refresh reuses the session row');
 const anon = await api.handle({ method: 'POST', path: '/api/sessions/refresh', body: {} });
 assert.equal(anon.status, 401);
});

// -------------------------------------------------------- idempotent orders --
test('order create is idempotent by client order id', async () => {
 const { store, api } = await seededApi();
 const restaurant = store.first('restaurants', {});
 const item = store.all('items', { restaurant_id: restaurant.id })[0];
 const body = {
  id: 'guest-order-1', table: '4', mode: 'dine-in', lines: [{ itemId: item.id, qty: 1 }],
 };
 const first = await api.handle({ method: 'POST', path: '/api/restaurants/' + restaurant.id + '/orders', body });
 assert.equal(first.status, 201, JSON.stringify(first.body));
 assert.equal(first.body.order.id, 'guest-order-1');
 const again = await api.handle({ method: 'POST', path: '/api/restaurants/' + restaurant.id + '/orders', body });
 assert.equal(again.status, 200, 'a replay is answered, not recreated');
 assert.equal(again.body.duplicate, true);
 assert.equal(again.body.order.id, 'guest-order-1');
 assert.equal(store.count('orders'), 1, 'same id twice = one row');
 assert.equal(store.count('order_lines'), 1, 'lines are not duplicated either');

 const alias = await api.handle({
  method: 'POST', path: '/api/restaurants/' + restaurant.id + '/orders',
  body: { clientOrderId: 'guest-order-1', table: '9', lines: [{ itemId: item.id, qty: 5 }] },
 });
 assert.equal(alias.status, 200, 'clientOrderId names the same order');
 assert.equal(alias.body.order.lines[0].qty, 1, 'the stored order wins over a drifted replay');
 assert.equal(store.count('orders'), 1);

 const badId = await api.handle({
  method: 'POST', path: '/api/restaurants/' + restaurant.id + '/orders',
  body: { id: '../escape', table: '4', lines: [{ itemId: item.id, qty: 1 }] },
 });
 assert.equal(badId.status, 400, 'a malformed client id is refused');

 const owner = await signIn(api);
 const other = await api.handle({
  method: 'POST', path: '/api/restaurants',
  headers: { authorization: 'Bearer ' + owner.body.token },
  body: { name: { en: 'Other Place' }, city: 'Tangier', lat: 35.75, lng: -5.83 },
 });
 const conflict = await api.handle({
  method: 'POST', path: '/api/restaurants/' + other.body.restaurant.id + '/orders',
  body: { id: 'guest-order-1', table: '1', lines: [{ itemId: item.id, qty: 1 }] },
 });
 assert.equal(conflict.status, 409, 'an id owned by another restaurant conflicts');

 const anonymous = await api.handle({
  method: 'POST', path: '/api/restaurants/' + restaurant.id + '/orders',
  body: { table: '4', lines: [{ itemId: item.id, qty: 1 }] },
 });
 assert.equal(anonymous.status, 201, 'no client id still works');
 assert.notEqual(anonymous.body.order.id, 'guest-order-1');
});

// ----------------------------------------------------------------- cuisines --
test('cuisines_json: create, view and patch; focal columns already exist', async () => {
 assert.ok(schema.TABLES.items.columns.focal_x, 'items.focal_x exists');
 assert.ok(schema.TABLES.items.columns.focal_y, 'items.focal_y exists');
 assert.equal(schema.TABLES.items.columns.focal_hero, undefined,
  'no focal_hero: focal_x/focal_y already carry the hero crop point');
 const { api } = await seededApi();
 const owner = await signIn(api);
 const headers = { authorization: 'Bearer ' + owner.body.token };
 const created = await api.handle({
  method: 'POST', path: '/api/restaurants', headers,
  body: {
   name: { en: 'Dar Zitoun' }, city: 'Tangier', lat: 35.75, lng: -5.83,
   cuisines: ['Moroccan', ' moroccan ', 'Grill', ''],
  },
 });
 assert.equal(created.status, 201, JSON.stringify(created.body));
 assert.deepEqual(created.body.restaurant.cuisines, ['Moroccan', 'Grill'], 'trimmed and deduped');
 const patched = await api.handle({
  method: 'PATCH', path: '/api/restaurants/' + created.body.restaurant.id, headers,
  body: { cuisines: ['Seafood'] },
 });
 assert.deepEqual(patched.body.restaurant.cuisines, ['Seafood']);
 const bad = await api.handle({
  method: 'PATCH', path: '/api/restaurants/' + created.body.restaurant.id, headers,
  body: { cuisines: 'Seafood' },
 });
 assert.equal(bad.status, 400);
 const seeded = await api.handle({ method: 'GET', path: '/api/restaurants/cafe-atlas' });
 assert.deepEqual(seeded.body.restaurant.cuisines, [], 'seeded rows default to no cuisines');
});

// ------------------------------------------------------------------ uploads --
test('uploads: memory adapter, stable URL, cap and type refusals write nothing', async () => {
 const store = uploads.createMemoryUploads({ baseUrl: 'https://photos.example.com/' });
 const okPut = await store.put({
  prefix: 'rst_1/items', id: 'tagine', contentType: 'image/webp', data: new Uint8Array(1200),
 });
 assert.equal(okPut.ok, true);
 assert.equal(okPut.key, 'rst_1/items/tagine.webp');
 assert.equal(okPut.url, 'https://photos.example.com/rst_1/items/tagine.webp', 'stable baseUrl + key');
 assert.equal(await store.has('rst_1/items/tagine.webp'), true);

 const twoMb = await store.put({
  prefix: 'rst_1/items', id: 'huge', contentType: 'image/jpeg', data: new Uint8Array(2000000),
 });
 assert.equal(twoMb.ok, false, '2 MB is refused');
 assert.equal(twoMb.code, 'too-large');
 assert.match(twoMb.message, /1000000/, 'the refusal names the cap');
 assert.equal(twoMb.maxBytes, uploads.MAX_BYTES);
 assert.deepEqual(store.list(), ['rst_1/items/tagine.webp'], 'nothing was written');

 const wrongType = await store.put({ contentType: 'image/gif', data: new Uint8Array(10) });
 assert.equal(wrongType.ok, false);
 assert.equal(wrongType.code, 'bad-type');
 assert.deepEqual(store.list(), ['rst_1/items/tagine.webp'], 'wrong type writes nothing');
 assert.equal((await store.put({ contentType: 'image/png', data: new Uint8Array(0) })).code, 'empty');

 const atCap = await store.put({ id: 'cap', contentType: 'image/png', data: new Uint8Array(uploads.MAX_BYTES) });
 assert.equal(atCap.ok, true, 'exactly at the cap is allowed');
 const overCap = await store.put({
  id: 'over', contentType: 'image/png', data: new Uint8Array(uploads.MAX_BYTES + 1),
 });
 assert.equal(overCap.ok, false, 'one byte over is refused');
 const alias = await store.put({ id: 'alias', contentType: 'image/jpg', data: new Uint8Array(3) });
 assert.equal(alias.ok, true);
 assert.equal(alias.contentType, 'image/jpeg');
 assert.match(alias.key, /\.jpg$/);
});

test('uploads: R2 adapter validates before bucket.put and sets content type', async () => {
 const calls = [];
 const bucket = { async put(key, data, opts) { calls.push({ key, data, opts }); } };
 const store = uploads.createR2Uploads({ bucket, baseUrl: 'https://cdn.example.com/photos' });
 const refused = await store.put({ contentType: 'image/png', data: new Uint8Array(2000000) });
 assert.equal(refused.ok, false);
 assert.equal(calls.length, 0, 'an oversized upload never reaches the bucket');
 const refusedType = await store.put({ contentType: 'application/pdf', data: new Uint8Array(10) });
 assert.equal(refusedType.ok, false);
 assert.equal(calls.length, 0, 'a wrong type never reaches the bucket');
 const put = await store.put({
  prefix: 'rst_1', id: 'hero', contentType: 'image/jpeg', data: new Uint8Array(42),
 });
 assert.equal(put.ok, true);
 assert.equal(calls.length, 1);
 assert.equal(calls[0].key, 'rst_1/hero.jpg');
 assert.equal(calls[0].opts.httpMetadata.contentType, 'image/jpeg');
 assert.equal(put.url, 'https://cdn.example.com/photos/rst_1/hero.jpg');
 assert.equal(uploads.createUploads({ UPLOADS: bucket }).kind, 'r2');
 assert.equal(uploads.createUploads({}).kind, 'memory');
 assert.throws(() => uploads.createR2Uploads({}), /bucket/);
});

// --------------------------------------------------------------- order-sync --
test('order-sync: reconcile dedupes by id, API wins, queue is oldest-first', () => {
 const local = [
  { id: 'o2', status: 'sent', createdAt: 200, lines: [{ name: 'Tea' }] },
  { id: 'o1', status: 'sent', createdAt: 100 },
  { id: 'o1', status: 'sent', createdAt: 100 },
  { id: 'o3', status: 'new', createdAt: 300 },
  { status: 'new', createdAt: 50 },
  { id: 'o4', status: 'done', createdAt: 400, synced: true },
 ];
 const apiOrders = { orders: [
  { id: 'o2', status: 'ready', createdAt: 200, totalMinor: 500 },
  { id: 'o9', status: 'new', createdAt: 900 },
 ] };
 const result = orderSync.reconcile(local, apiOrders);
 assert.deepEqual(result.orders.map((order) => order.id), ['o9', 'o4', 'o3', 'o2', 'o1', undefined],
  'merged newest first, deduped');
 const o2 = result.orders.find((order) => order.id === 'o2');
 assert.equal(o2.status, 'ready', 'the API status wins');
 assert.equal(o2.totalMinor, 500);
 assert.deepEqual(o2.lines, [{ name: 'Tea' }], 'local-only fields survive');
 assert.deepEqual(result.onlyLocal, ['o1', 'o3', 'o4']);
 assert.deepEqual(result.onlyApi, ['o9']);
 assert.deepEqual(result.duplicates, ['o1']);
 assert.deepEqual(result.conflicts, [{ id: 'o2', localStatus: 'sent', apiStatus: 'ready' }]);
 assert.deepEqual(result.queue.map((entry) => entry.action + ':' + entry.id),
  ['assign-id:', 'push:o1', 'push:o3'],
  'oldest first; synced o4 and known o2 are not queued');
 assert.equal(result.counts.queued, 2);
 assert.equal(result.counts.unidentified, 1);
 assert.deepEqual(orderSync.planQueue(local, apiOrders), result.queue);
 assert.deepEqual(orderSync.dedupe(local).map((order) => order.id),
  ['o2', 'o1', 'o3', undefined, 'o4']);
 assert.deepEqual(orderSync.reconcile([], []).orders, []);
 assert.equal(orderSync.orderIdOf({ clientOrderId: 'x1' }), 'x1');
});

// ------------------------------------------------------- API over fake D1 --
test('the whole API runs over the D1 store (seed, sign-in, orders, reset)', async () => {
 const store = createD1Store(createFakeD1());
 const seeded = await seedDemo(store);
 assert.equal(seeded.ok, true, JSON.stringify(seeded.errors));
 const api = createApi({ store, local: true });
 const signed = await signIn(api);
 assert.equal(signed.status, 201, JSON.stringify(signed.body));
 const list = await api.handle({ method: 'GET', path: '/api/restaurants' });
 assert.equal(list.body.count, 1);
 assert.deepEqual(list.body.restaurants[0].cuisines, []);
 const menu = await api.handle({ method: 'GET', path: '/api/restaurants/cafe-atlas' });
 const item = menu.body.menu.items[0];
 const restaurantId = list.body.restaurants[0].id;
 const placed = await api.handle({
  method: 'POST', path: '/api/restaurants/' + restaurantId + '/orders',
  body: { id: 'd1-order-1', table: '2', lines: [{ itemId: item.id, qty: 1 }] },
 });
 assert.equal(placed.status, 201, JSON.stringify(placed.body));
 const replay = await api.handle({
  method: 'POST', path: '/api/restaurants/' + restaurantId + '/orders',
  body: { id: 'd1-order-1', table: '2', lines: [{ itemId: item.id, qty: 1 }] },
 });
 assert.equal(replay.body.duplicate, true);
 assert.equal(await store.count('orders'), 1);
 const listed = await api.handle({
  method: 'GET', path: '/api/restaurants/' + restaurantId + '/orders',
  headers: { authorization: 'Bearer ' + signed.body.token },
 });
 assert.equal(listed.status, 200, JSON.stringify(listed.body));
 assert.equal(listed.body.count, 1);
 assert.equal(listed.body.orders[0].id, 'd1-order-1', 'orderView awaited, not a promise');
 const requested = await api.handle({
  method: 'POST', path: '/api/password-reset/request', body: { email: DEMO.email },
 });
 const confirmed = await api.handle({
  method: 'POST', path: '/api/password-reset/confirm',
  body: { token: requested.body.resetToken, password: 'd1-new-pass-2026' },
 });
 assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
 assert.equal((await signIn(api, 'd1-new-pass-2026')).status, 201);
});
