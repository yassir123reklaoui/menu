// Round 14 platform backend: staff invites + role enforcement + audit,
// menu versions/diff/rollback, order lifecycle + tracking, photo variants +
// storage, guest tombstone conflicts/share/export/delete — plus the
// round-13 defect fixes (self-assigned account role, any order transition,
// publish half-writing on a bad dish, rawBody dropped by the router).
const test = require('node:test');
const assert = require('node:assert/strict');

const { createMemoryStore } = require('../platform/memory-store.js');
const { createD1Store } = require('../platform/d1-store.js');
const { createFakeD1 } = require('./fixtures/fake-d1.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const guestSync = require('../platform/guest-sync.js');
const uploads = require('../platform/uploads.js');
const orderSync = require('../platform/order-sync.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };

async function harness() {
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const api = createApi({ store, now: () => now, local: true });
 const call = (method, path, body, headers, extra) =>
  api.handle({ method, path, body, headers: headers || {}, ...(extra || {}) });
 const signIn = async (credentials) => {
  const result = await call('POST', '/api/sessions', credentials || OWNER);
  assert.equal(result.status, 201, 'sign in ' + JSON.stringify(result.body));
  return { authorization: 'Bearer ' + result.body.token, body: result.body };
 };
 const restaurant = store.first('restaurants', {});
 return { store, api, call, signIn, restaurant, advance: (ms) => { now += ms; } };
}
function menuDoc(priceMinor) {
 return {
  restaurant: { name: { en: 'Café Atlas' }, city: 'Tétouan', country: 'MA',
   lat: 35.5785, lng: -5.3684, currency: 'MAD', timezone: 'Africa/Casablanca',
   whatsapp: '212600000000', cuisines: ['cafe'], slug: 'cafe-atlas', published: true },
  categories: [{ id: 'mains', name: { en: 'Mains' }, sort: 1 }],
  items: [
   { id: 'tagine', categoryId: 'mains', name: { en: 'Chicken Tagine' }, priceMinor: priceMinor || 6500, sort: 1 },
   { id: 'tea', categoryId: 'mains', name: { en: 'Mint Tea' }, priceMinor: 2000, sort: 2 },
  ],
 };
}
async function inviteAndAccept(call, ownerHeaders, restaurantId, email, role) {
 const invite = await call('POST', '/api/restaurants/' + restaurantId + '/staff/invites',
  { email, role }, ownerHeaders);
 assert.equal(invite.status, 201, JSON.stringify(invite.body));
 const accepted = await call('POST', '/api/staff/invites/accept',
  { token: invite.body.token, name: email.split('@')[0], password: 'staff-pass-123' });
 assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
 return { invite, accepted, headers: { authorization: 'Bearer ' + accepted.body.token } };
}

test('staff: invite, scoped accept, kitchen/manager/owner enforcement, revoke', async () => {
 const { store, call, signIn, restaurant } = await harness();
 const owner = await signIn();
 const rid = restaurant.id;

 // Only the owner creates/lists/revokes invites.
 const anon = await call('POST', '/api/restaurants/' + rid + '/staff/invites',
  { email: 'k@x.test', role: 'kitchen' });
 assert.equal(anon.status, 401);
 const badRole = await call('POST', '/api/restaurants/' + rid + '/staff/invites',
  { email: 'k@x.test', role: 'owner' }, owner);
 assert.equal(badRole.status, 400, 'owner is never an invite role');

 const kitchen = await inviteAndAccept(call, owner, rid, 'cook@x.test', 'kitchen');
 assert.equal(kitchen.accepted.body.scoped, true);
 assert.equal(kitchen.accepted.body.restaurantId, rid);
 assert.equal(kitchen.accepted.body.role, 'kitchen');
 assert.equal(kitchen.accepted.body.member.role, 'kitchen');
 const sessionRow = store.first('sessions', { owner_id: kitchen.accepted.body.owner.id });
 assert.equal(sessionRow.restaurant_id, rid, 'restaurant_id is on the session');
 assert.equal(sessionRow.role, 'kitchen', 'role is on the session');
 // The invite token itself is nowhere in the store.
 assert.equal(JSON.stringify(store.all('staff_invites')).indexOf(kitchen.invite.body.token), -1);
 // Accepting twice is refused.
 const twice = await call('POST', '/api/staff/invites/accept',
  { token: kitchen.invite.body.token, password: 'staff-pass-123' });
 assert.equal(twice.status, 409);
 assert.equal(twice.body.error.code, 'invite-used');

 const manager = await inviteAndAccept(call, owner, rid, 'mgr@x.test', 'manager');

 // Kitchen: queue + order status only.
 const menu = await call('GET', '/api/restaurants/cafe-atlas');
 const item = menu.body.menu.items[0];
 const order = await call('POST', '/api/restaurants/' + rid + '/orders',
  { id: 'ord-1', table: '2', lines: [{ itemId: item.id, qty: 1 }] });
 assert.equal(order.status, 201);
 assert.equal((await call('GET', '/api/restaurants/' + rid + '/orders', null, kitchen.headers)).status, 200);
 assert.equal((await call('PATCH', '/api/orders/ord-1', { status: 'preparing' }, kitchen.headers)).status, 200);
 for (const [method, path, body] of [
  ['PUT', '/api/restaurants/cafe-atlas/menu', menuDoc()],
  ['PATCH', '/api/items/' + item.id, { priceMinor: 1 }],
  ['DELETE', '/api/restaurants/' + rid, null],
  ['GET', '/api/restaurants/' + rid + '/staff', null],
  ['POST', '/api/restaurants/' + rid + '/staff/invites', { email: 'z@x.test', role: 'kitchen' }],
  ['GET', '/api/restaurants/' + rid + '/audit', null],
  ['GET', '/api/restaurants/' + rid + '/menu/versions', null],
  ['GET', '/api/restaurants/' + rid + '/photos/storage', null],
  ['GET', '/api/restaurants/' + rid + '/analytics', null],
 ]) {
  const refused = await call(method, path, body, kitchen.headers);
  assert.equal(refused.status, 403, 'kitchen refused: ' + method + ' ' + path);
 }

 // Manager: edits the menu, but cannot publish, delete or change staff.
 const edited = await call('PATCH', '/api/items/' + item.id, { priceMinor: 6600 }, manager.headers);
 assert.equal(edited.status, 200, 'manager edits a price');
 assert.equal(edited.body.item.priceMinor, 6600);
 for (const [method, path, body] of [
  ['PUT', '/api/restaurants/cafe-atlas/menu', menuDoc()],
  ['DELETE', '/api/restaurants/' + rid, null],
  ['GET', '/api/restaurants/' + rid + '/staff', null],
  ['POST', '/api/restaurants/' + rid + '/staff/invites', { email: 'z@x.test', role: 'kitchen' }],
  ['PATCH', '/api/restaurants/' + rid, { published: false }],
  ['POST', '/api/restaurants/' + rid + '/menu/rollback', { versionId: 'x' }],
 ]) {
  const refused = await call(method, path, body, manager.headers);
  assert.equal(refused.status, 403, 'manager refused: ' + method + ' ' + path);
 }
 assert.equal((await call('GET', '/api/restaurants/' + rid + '/orders', null, manager.headers)).status, 200);
 assert.equal((await call('GET', '/api/restaurants/' + rid + '/audit', null, manager.headers)).status, 200);

 // A revoked invite cannot be accepted; a revoked member loses the queue.
 const pending = await call('POST', '/api/restaurants/' + rid + '/staff/invites',
  { email: 'gone@x.test', role: 'kitchen' }, owner);
 const revoked = await call('DELETE',
  '/api/restaurants/' + rid + '/staff/invites/' + pending.body.invite.id, null, owner);
 assert.equal(revoked.status, 200);
 const acceptRevoked = await call('POST', '/api/staff/invites/accept',
  { token: pending.body.token, password: 'staff-pass-123' });
 assert.equal(acceptRevoked.status, 409);
 assert.equal(acceptRevoked.body.error.code, 'invite-revoked');

 const staff = await call('GET', '/api/restaurants/' + rid + '/staff', null, owner);
 assert.equal(staff.body.members.length, 2);
 assert.ok(staff.body.invites.length >= 3);
 const cookMember = staff.body.members.find((member) => member.email === 'cook@x.test');
 await call('DELETE', '/api/restaurants/' + rid + '/staff/members/' + cookMember.id, null, owner);
 assert.equal((await call('GET', '/api/restaurants/' + rid + '/orders', null, kitchen.headers)).status, 401,
  'revoking the member kills its scoped session');

 // Sign-in as the manager lands scoped (single membership, staff account).
 const mgrSignIn = await signIn({ email: 'mgr@x.test', password: 'staff-pass-123' });
 assert.equal(mgrSignIn.body.scoped, true);
 assert.equal(mgrSignIn.body.role, 'manager');
});

test('audit: every successful write, filterable, last 50, refused writes absent, no secrets', async () => {
 const { call, signIn, restaurant } = await harness();
 const owner = await signIn();
 const rid = restaurant.id;
 const kitchen = await inviteAndAccept(call, owner, rid, 'cook@x.test', 'kitchen');
 const menu = await call('GET', '/api/restaurants/cafe-atlas');
 const item = menu.body.menu.items[0];
 await call('POST', '/api/restaurants/' + rid + '/orders',
  { id: 'ord-a', table: '1', lines: [{ itemId: item.id, qty: 1 }], guest: { phone: '+212600000000' } });
 await call('PATCH', '/api/orders/ord-a', { status: 'preparing' }, kitchen.headers);
 // Refused writes: invalid transition + kitchen publish.
 await call('PATCH', '/api/orders/ord-a', { status: 'done' }, kitchen.headers);
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), kitchen.headers);

 const audit = await call('GET', '/api/restaurants/' + rid + '/audit', null, owner);
 assert.equal(audit.status, 200);
 assert.equal(audit.body.limit, 50);
 const actions = audit.body.audit.map((row) => row.action);
 assert.ok(actions.includes('staff.invite') && actions.includes('staff.accept'));
 assert.ok(actions.includes('order.create') && actions.includes('order.status'));
 assert.equal(actions.filter((action) => action === 'menu.publish').length, 0, 'refused publish not audited');
 assert.equal(actions.filter((action) => action === 'order.status').length, 1, 'refused transition not audited');
 const statusRow = audit.body.audit.find((row) => row.action === 'order.status');
 assert.equal(statusRow.actorEmail, 'cook@x.test');
 assert.equal(statusRow.targetId, 'ord-a');
 assert.ok(statusRow.atMs >= NOW);
 const serialized = JSON.stringify(audit.body);
 assert.equal(serialized.indexOf(kitchen.invite.body.token), -1, 'no invite token in audit');
 assert.equal(serialized.indexOf('staff-pass-123'), -1, 'no password in audit');
 assert.equal(serialized.indexOf('212600000000'), -1, 'no guest phone in audit');

 const filtered = await call('GET', '/api/restaurants/' + rid + '/audit?action=order.status', null, owner);
 assert.equal(filtered.body.count, 1);
 const byActor = await call('GET', '/api/restaurants/' + rid + '/audit?actor=cook@x.test', null, owner);
 assert.ok(byActor.body.audit.every((row) => row.actorEmail === 'cook@x.test'));
 const limited = await call('GET', '/api/restaurants/' + rid + '/audit?limit=2', null, owner);
 assert.equal(limited.body.count, 2, 'limit honoured');
});

test('menu versions: identical publish is one version, price change names the dish, rollback republishes', async () => {
 const { call, signIn, restaurant } = await harness();
 const owner = await signIn();
 const rid = restaurant.id;
 const first = await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 assert.equal(first.status, 200, JSON.stringify(first.body));
 assert.equal(first.body.published.versionCreated, true);
 assert.equal(first.body.version.versionNo, 1);
 assert.ok(first.body.version.snapshot.items.length === 2, 'snapshot stored');

 const again = await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 assert.equal(again.body.published.unchanged, true);
 assert.equal(again.body.published.versionCreated, false);
 let versions = await call('GET', '/api/restaurants/' + rid + '/menu/versions', null, owner);
 assert.equal(versions.body.count, 1, 'publishing twice creates one version');

 const changed = await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(7000), owner);
 assert.equal(changed.body.version.versionNo, 2);
 assert.equal(changed.body.version.summary.counts.changed, 1);
 assert.deepEqual(changed.body.version.summary.changedDishNames, ['Chicken Tagine']);
 const priceLine = changed.body.version.summary.lines.find((line) => line.name === 'Chicken Tagine');
 assert.equal(priceLine.beforePriceMinor, 6500);
 assert.equal(priceLine.afterPriceMinor, 7000);

 // Diff: working copy (one price back, one dish dropped) vs published.
 const working = menuDoc(6500);
 working.items = working.items.slice(0, 1);
 const diff = await call('POST', '/api/restaurants/' + rid + '/menu/diff', working, owner);
 assert.equal(diff.status, 200, JSON.stringify(diff.body));
 assert.equal(diff.body.diff.counts.changed, 1);
 assert.equal(diff.body.diff.counts.removed, 1);
 assert.deepEqual(diff.body.diff.removedDishNames, ['Mint Tea']);
 const dish = diff.body.diff.dishes.find((entry) => entry.name === 'Chicken Tagine');
 assert.deepEqual(dish.changes.priceMinor, { from: 7000, to: 6500 });

 // Rollback to v1 publishes a NEW version and restores the guest price.
 const v1 = versions.body.versions[0];
 const rolled = await call('POST',
  '/api/restaurants/' + rid + '/menu/versions/' + v1.id + '/rollback', {}, owner);
 assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
 assert.equal(rolled.body.version.versionNo, 3);
 assert.equal(rolled.body.version.source, 'rollback');
 assert.equal(rolled.body.version.rolledBackFrom, v1.id);
 const guest = await call('GET', '/api/restaurants/cafe-atlas');
 assert.equal(guest.body.menu.items.find((item) => item.id.endsWith(':tagine')).priceMinor, 6500);
 versions = await call('GET', '/api/restaurants/' + rid + '/menu/versions', null, owner);
 assert.equal(versions.body.count, 3);
 assert.equal(versions.body.versions[0].current, true);
 // Immutability: v2 still carries its own snapshot price.
 const v2 = versions.body.versions.find((version) => version.versionNo === 2);
 assert.equal(v2.snapshot.items.find((item) => item.id.endsWith(':tagine')).priceMinor, 7000);
});

test('orders lifecycle: strict chain, cancel window, idempotent, tracking history', async () => {
 const { call, signIn, restaurant, advance } = await harness();
 const owner = await signIn();
 const menu = await call('GET', '/api/restaurants/cafe-atlas');
 const item = menu.body.menu.items[0];
 await call('POST', '/api/restaurants/' + restaurant.id + '/orders',
  { id: 'ord-life', table: '3', lines: [{ itemId: item.id, qty: 1 }], guest: { name: 'Sara', phone: '+2126' } });

 assert.equal(orderSync.canTransition('new', 'ready'), false);
 assert.equal(orderSync.canTransition('ready', 'preparing'), false);
 const skip = await call('PATCH', '/api/orders/ord-life', { status: 'ready' }, owner);
 assert.equal(skip.status, 409, 'new -> ready skips preparing');
 assert.equal(skip.body.error.code, 'invalid-transition');
 assert.deepEqual(skip.body.error.allowed, ['preparing', 'cancelled']);

 for (const status of ['preparing', 'ready']) {
  advance(60000);
  const moved = await call('PATCH', '/api/orders/ord-life', { status }, owner);
  assert.equal(moved.status, 200);
 }
 const backwards = await call('PATCH', '/api/orders/ord-life', { status: 'preparing' }, owner);
 assert.equal(backwards.status, 409, 'ready -> preparing refused');
 const cancelReady = await call('PATCH', '/api/orders/ord-life', { status: 'cancelled' }, owner);
 assert.equal(cancelReady.status, 409, 'cancel from ready refused');
 const same = await call('PATCH', '/api/orders/ord-life', { status: 'ready' }, owner);
 assert.equal(same.status, 200);
 assert.equal(same.body.idempotent, true);
 advance(60000);
 await call('PATCH', '/api/orders/ord-life', { status: 'done' }, owner);
 assert.equal((await call('PATCH', '/api/orders/ord-life', { status: 'cancelled' }, owner)).status, 409);

 const tracking = await call('GET', '/api/orders/ord-life');
 assert.equal(tracking.status, 200);
 assert.equal(tracking.body.status, 'done');
 assert.deepEqual(tracking.body.history.map((entry) => entry.status),
  ['new', 'preparing', 'ready', 'done'], 'four stamped transitions, no idempotent duplicate');
 assert.ok(tracking.body.history[3].atMs > tracking.body.history[0].atMs);
 assert.equal(tracking.body.lastUpdated, tracking.body.history[3].atMs);
 assert.equal(JSON.stringify(tracking.body).indexOf('Sara'), -1, 'tracking carries no guest name');
 assert.equal((await call('GET', '/api/orders/nope')).status, 404);

 // Cancel is allowed from new and preparing.
 for (const [id, via] of [['ord-c1', null], ['ord-c2', 'preparing']]) {
  await call('POST', '/api/restaurants/' + restaurant.id + '/orders',
   { id, table: '3', lines: [{ itemId: item.id, qty: 1 }] });
  if (via) await call('PATCH', '/api/orders/' + id, { status: via }, owner);
  assert.equal((await call('PATCH', '/api/orders/' + id, { status: 'cancelled' }, owner)).status, 200);
 }
});

test('photos: three variant keys, item photo_variants, storage report, unused cleanup', async () => {
 const { call, signIn, restaurant } = await harness();
 const owner = await signIn();
 const rid = restaurant.id;
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 const menu = await call('GET', '/api/restaurants/cafe-atlas');
 const tagine = menu.body.menu.items.find((item) => item.id.endsWith(':tagine'));
 const tea = menu.body.menu.items.find((item) => item.id.endsWith(':tea'));
 const bytes = Buffer.from('RIFFxxxxWEBPVP8 ' + 'x'.repeat(48));
 const dataUrl = 'data:image/webp;base64,' + bytes.toString('base64');

 const uploaded = await call('POST', '/api/restaurants/' + rid + '/photos',
  { itemId: tagine.id, contentType: 'image/webp', dataUrl }, owner);
 assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
 // Round 15: variant keys carry the content hash (`<id>-<variant>-<hash>.webp`)
 // so the immutable cache header is honest. A WebP cannot be decoded by the
 // resizer, so these variants are stored as supplied and say so.
 for (const name of ['thumb320', 'card640', 'hero1280']) {
  assert.match(uploaded.body.variants[name].key, new RegExp('-' + name + '-[0-9a-f]{12}\\.webp$'), name + ' key');
  assert.equal(uploaded.body.variants[name].resized, false, name + ' says it is a copy');
  assert.equal(uploaded.body.variants[name].codec, 'copy');
  assert.ok(uploaded.body.variants[name].url.indexOf('/api/photos/') !== -1, name + ' stable URL');
  const served = await call('GET', uploaded.body.variants[name].url);
  assert.equal(served.status, 200, name + ' served');
  assert.equal(Buffer.from(served.body).length, bytes.length);
 }
 assert.equal(uploaded.body.item.photo, uploaded.body.variants.card640.url, 'card is the default photo');
 assert.equal(uploaded.body.item.photoVariant, 'card640');
 assert.ok(uploaded.body.item.photoVariants.hero1280.url, 'variants on the item');

 // Console variant choice through item patch.
 const picked = await call('PATCH', '/api/items/' + tagine.id, { photoVariant: 'hero1280' }, owner);
 assert.equal(picked.status, 200);
 assert.equal(picked.body.item.photo, uploaded.body.variants.hero1280.url);
 assert.equal(picked.body.item.photoVariant, 'hero1280');
 assert.equal((await call('PATCH', '/api/items/' + tea.id, { photoVariant: 'hero1280' }, owner)).status, 400,
  'a variant the item does not have is refused');

 await call('POST', '/api/restaurants/' + rid + '/photos',
  { itemId: tea.id, contentType: 'image/webp', dataUrl }, owner);
 let storage = await call('GET', '/api/restaurants/' + rid + '/photos/storage', null, owner);
 assert.equal(storage.body.objectCount, 6);
 assert.equal(storage.body.totalBytes, bytes.length * 6);
 assert.equal(storage.body.unusedCount, 0);

 // Deleting a dish leaves its three objects unused; cleanup names exactly them.
 assert.equal((await call('DELETE', '/api/items/' + tea.id, null, owner)).status, 200);
 storage = await call('GET', '/api/restaurants/' + rid + '/photos/storage', null, owner);
 assert.equal(storage.body.unusedCount, 3);
 const unusedKeys = storage.body.unused.map((object) => object.key).sort();
 assert.ok(unusedKeys.every((key) => key.indexOf('tea-') !== -1));
 // Naming a used key deletes nothing of it.
 const usedKey = uploaded.body.variants.card640.key;
 const partial = await call('POST', '/api/restaurants/' + rid + '/photos/cleanup',
  { keys: [usedKey, unusedKeys[0]] }, owner);
 assert.deepEqual(partial.body.deletedKeys, [unusedKeys[0]], 'exactly the unused named key');
 assert.deepEqual(partial.body.skipped, [usedKey]);
 const rest = await call('POST', '/api/restaurants/' + rid + '/photos/cleanup', {}, owner);
 assert.equal(rest.body.deletedKeys.length, 2);
 storage = await call('GET', '/api/restaurants/' + rid + '/photos/storage', null, owner);
 assert.equal(storage.body.objectCount, 3);
 assert.equal(storage.body.totalBytes, bytes.length * 3, 'storage figure drops to match');
 assert.equal(storage.body.unusedCount, 0);
 assert.equal((await call('GET', uploaded.body.variants.thumb320.url)).status, 200, 'used variant survives');
});

test('guest: tombstone conflict is not resurrected, keep-list resolves, share/save-all/export/delete', async () => {
 const { call } = await harness();
 // Pure merge first.
 const merged = guestSync.merge(
  { savedRestaurants: ['atlas', 'nour'], favourites: ['tagine'] },
  { savedRestaurants: [], removedSaved: [{ id: 'atlas', atMs: NOW }],
    removedFavourites: [{ id: 'tagine', atMs: NOW }] });
 assert.deepEqual(merged.state.savedRestaurants, ['nour'], 'removal wins over the kept copy');
 assert.deepEqual(merged.state.favourites, []);
 assert.equal(merged.conflicts.length, 2);
 assert.equal(merged.conflicts[0].resolution, 'removed');
 const kept = guestSync.merge(
  { savedRestaurants: ['atlas'] },
  { removedSaved: [{ id: 'atlas', atMs: NOW }] },
  { resolutions: [{ type: 'saved', id: 'atlas', choice: 'keep-list' }] });
 assert.deepEqual(kept.state.savedRestaurants, ['atlas'], 'keep-list restores');
 assert.deepEqual(kept.state.removedSaved, [], 'and drops the tombstone');

 // Through the API: device A saves, device A removes, device B still holds it.
 const first = await call('POST', '/api/guest/sync',
  { state: { savedRestaurants: ['cafe-atlas', 'cafe-nour'], favourites: ['tagine'] } });
 assert.equal(first.status, 201);
 const code = first.body.code;
 const removed = await call('POST', '/api/guest/sync', { code, state: {
  savedRestaurants: ['cafe-nour'], favourites: [],
  removedSaved: [{ id: 'cafe-atlas', atMs: NOW + 1000 }],
  removedFavourites: [{ id: 'tagine', atMs: NOW + 1000 }],
 } });
 assert.deepEqual(removed.body.state.savedRestaurants, ['cafe-nour']);
 const stale = await call('POST', '/api/guest/sync', { code, state: {
  savedRestaurants: ['cafe-atlas', 'cafe-nour'], favourites: ['tagine'],
 } });
 assert.deepEqual(stale.body.state.savedRestaurants, ['cafe-nour'],
  'device B does not resurrect the removal');
 assert.deepEqual(stale.body.state.favourites, []);
 assert.equal(stale.body.conflicts.length, 2, 'the conflict is surfaced');
 const resolved = await call('POST', '/api/guest/sync', { code,
  state: { savedRestaurants: ['cafe-atlas', 'cafe-nour'] },
  resolutions: [{ type: 'saved', id: 'cafe-atlas', choice: 'keep-list' }] });
 assert.deepEqual(resolved.body.state.savedRestaurants.sort(), ['cafe-atlas', 'cafe-nour'],
  'keep-list brings it back on purpose');

 // Shared read-only list + save-all into a fresh profile.
 const share = await call('POST', '/api/guest/share', { code });
 assert.equal(share.status, 201, JSON.stringify(share.body));
 assert.equal(share.body.readOnly, true);
 const read = await call('GET', '/api/guest/share/' + share.body.shareId);
 assert.equal(read.status, 200);
 assert.deepEqual(read.body.savedRestaurants.sort(), ['cafe-atlas', 'cafe-nour']);
 const savedAll = await call('POST', '/api/guest/share/' + share.body.shareId + '/save-all', {});
 assert.equal(savedAll.status, 201);
 assert.ok(savedAll.body.code, 'a fresh code for the recipient');
 assert.deepEqual(savedAll.body.state.savedRestaurants.sort(), ['cafe-atlas', 'cafe-nour']);
 assert.equal((await call('GET', '/api/guest/share/deadbeef')).status, 404);

 // Export everything, then confirmed delete; the code stops working.
 const exported = await call('GET', '/api/guest/' + code + '/export');
 assert.equal(exported.status, 200);
 assert.ok(exported.body.export.state.savedRestaurants.length === 2);
 assert.equal(exported.body.export.sharedLists.length, 1);
 const unconfirmed = await call('DELETE', '/api/guest/' + code, {});
 assert.equal(unconfirmed.status, 400);
 assert.equal(unconfirmed.body.error.code, 'confirmation-required');
 assert.equal((await call('GET', '/api/guest/' + code)).status, 200, 'still there without confirmation');
 const deleted = await call('DELETE', '/api/guest/' + code, { confirm: true });
 assert.equal(deleted.status, 200);
 assert.equal((await call('GET', '/api/guest/' + code)).status, 404, 'code stops working');
 assert.equal((await call('GET', '/api/guest/share/' + share.body.shareId)).status, 404,
  'its shared lists go too');
});

test('round-13 defects: register cannot self-assign a role, publish validates before writing, rawBody uploads', async () => {
 const { store, call, signIn, restaurant } = await harness();
 const owner = await signIn();
 // Registering with role:'staff' (or manager/kitchen) yields an owner
 // account; staff access only ever comes from an invite.
 for (const role of ['staff', 'manager', 'kitchen']) {
  const created = await call('POST', '/api/owners',
   { name: 'S', email: role + '@x.test', password: 'longenough1', role });
  assert.equal(created.status, 201);
  assert.equal(created.body.owner.role, 'owner', role + ' is not self-assigned');
  assert.equal(store.first('owners', { email: role + '@x.test' }).role, 'owner');
 }
 // A publish with one bad dish writes nothing at all.
 const before = await call('GET', '/api/restaurants/cafe-atlas');
 const bad = menuDoc();
 bad.restaurant.name = { en: 'Renamed' };
 bad.items.push({ id: 'bad', categoryId: 'nope', name: { en: 'Bad' }, priceMinor: 100 });
 const refused = await call('PUT', '/api/restaurants/cafe-atlas/menu', bad, owner);
 assert.equal(refused.status, 400);
 const after = await call('GET', '/api/restaurants/cafe-atlas');
 assert.deepEqual(after.body.restaurant.name, before.body.restaurant.name, 'restaurant not half-renamed');
 assert.deepEqual(after.body.menu, before.body.menu, 'menu untouched');
 const audit = await call('GET', '/api/restaurants/' + restaurant.id + '/audit?action=menu.publish', null, owner);
 assert.equal(audit.body.count, 0, 'refused publish left no audit row');

 // Raw upload bytes arriving as rawBody (the Worker/dev-server shape).
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 const menu = await call('GET', '/api/restaurants/cafe-atlas');
 const item = menu.body.menu.items[0];
 const raw = await call('POST', '/api/restaurants/cafe-atlas/photos?itemId=' + encodeURIComponent(item.id),
  null, { ...owner, 'content-type': 'image/png' },
  { rawBody: Buffer.from('89504e470d0a1a0a' + 'y'.repeat(32), 'hex') });
 assert.equal(raw.status, 201, 'rawBody reaches the upload handler');
 assert.match(raw.body.variants.thumb320.key, /-thumb320-[0-9a-f]{12}\.png$/);

 // Uploads adapter: variants are stable keys, refusal writes nothing.
 const memory = uploads.createMemoryUploads({ baseUrl: '/api/photos' });
 const refusedUpload = await memory.putVariants(
  { prefix: 'r/items', id: 'x', contentType: 'image/gif', data: new Uint8Array([1]) });
 assert.equal(refusedUpload.ok, false);
 assert.deepEqual(memory.list(), []);
});

test('delete restaurant is owner-only and the audit trail survives it', async () => {
 const { store, call, signIn, restaurant } = await harness();
 const owner = await signIn();
 const manager = await inviteAndAccept(call, owner, restaurant.id, 'mgr@x.test', 'manager');
 assert.equal((await call('DELETE', '/api/restaurants/' + restaurant.id, null, manager.headers)).status, 403);
 const deleted = await call('DELETE', '/api/restaurants/' + restaurant.id, null, owner);
 assert.equal(deleted.status, 200);
 assert.equal((await call('GET', '/api/restaurants/cafe-atlas')).status, 404);
 const rows = store.all('audit_log', { restaurant_id: restaurant.id });
 assert.ok(rows.some((row) => row.action === 'restaurant.delete'), 'audit survives the restaurant');
 assert.equal(store.all('staff_memberships', { restaurant_id: restaurant.id }).length, 0,
  'memberships cascade');
});

test('the round-14 routes hold over the D1 adapter contract', async () => {
 const store = createD1Store(createFakeD1());
 const api = createApi({ store, now: () => NOW, local: true });
 const call = (method, path, body, headers) => api.handle({ method, path, body, headers: headers || {} });
 const created = await call('POST', '/api/owners', { name: 'D1', email: 'd1@x.test', password: 'longenough1' });
 assert.equal(created.status, 201);
 const owner = { authorization: 'Bearer ' + created.body.token };
 const published = await call('PUT', '/api/restaurants/d1-place/menu',
  { ...menuDoc(), restaurant: { ...menuDoc().restaurant, slug: 'd1-place' } }, owner);
 assert.equal(published.status, 200, JSON.stringify(published.body));
 assert.equal(published.body.version.versionNo, 1, 'version row over D1');
 const rid = published.body.restaurant.id;
 const kitchen = await inviteAndAccept(call, owner, rid, 'cook@d1.test', 'kitchen');
 const menu = await call('GET', '/api/restaurants/d1-place');
 const item = menu.body.menu.items[0];
 await call('POST', '/api/restaurants/' + rid + '/orders',
  { id: 'd1-ord', table: '1', lines: [{ itemId: item.id, qty: 1 }] });
 assert.equal((await call('PATCH', '/api/orders/d1-ord', { status: 'preparing' }, kitchen.headers)).status, 200);
 const tracking = await call('GET', '/api/orders/d1-ord');
 assert.deepEqual(tracking.body.history.map((entry) => entry.status), ['new', 'preparing']);
 const audit = await call('GET', '/api/restaurants/' + rid + '/audit', null, owner);
 assert.ok(audit.body.count >= 4, 'audit rows over D1');
 const guest = await call('POST', '/api/guest/sync', { state: { savedRestaurants: ['d1-place'] } });
 const share = await call('POST', '/api/guest/share', { code: guest.body.code });
 assert.equal(share.status, 201, 'share over D1');
 assert.deepEqual((await call('GET', '/api/guest/share/' + share.body.shareId)).body.savedRestaurants, ['d1-place']);
});

test('photos: client-resized variants are stored as supplied, fake image bytes refused', async () => {
 const { store, call, signIn, restaurant } = await harness();
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 const webp = (pad) => Buffer.from('RIFFxxxxWEBPVP8 ' + 'x'.repeat(pad));
 const dataUrl = (bytes) => 'data:image/webp;base64,' + bytes.toString('base64');
 // The console canvas supplies three real sizes; each key holds its own
 // bytes and records resized:true with the real width.
 const uploaded = await call('POST', '/api/restaurants/' + restaurant.id + '/photos', {
  itemId: 'tagine', contentType: 'image/webp', dataUrl: dataUrl(webp(64)),
  variants: {
   thumb320: { dataUrl: dataUrl(webp(8)), width: 320, contentType: 'image/webp' },
   card640: { dataUrl: dataUrl(webp(64)), width: 640, contentType: 'image/webp' },
   hero1280: { dataUrl: dataUrl(webp(256)), width: 1280, contentType: 'image/webp' },
  },
 }, owner);
 assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
 const variants = uploaded.body.photo.variants;
 assert.equal(variants.thumb320.resized, true);
 assert.equal(variants.thumb320.width, 320);
 assert.ok(variants.thumb320.byteLength < variants.card640.byteLength);
 assert.ok(variants.card640.byteLength < variants.hero1280.byteLength);
 const rows = store.all('photo_objects', { restaurant_id: restaurant.id });
 assert.equal(rows.filter((row) => row.resized === 1).length, 3, 'resized recorded honestly');
 // A script labelled as a photo is refused and writes nothing new.
 const before = rows.length;
 const fake = await call('POST', '/api/restaurants/' + restaurant.id + '/photos', {
  itemId: 'tagine', contentType: 'image/webp',
  dataUrl: 'data:image/webp;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64'),
 }, owner);
 assert.equal(fake.status, 415, 'bytes must match the declared type');
 assert.equal(store.all('photo_objects', { restaurant_id: restaurant.id }).length, before);
 // Variants alone (no main dataUrl) upload from the card bytes.
 const variantsOnly = await call('POST', '/api/restaurants/' + restaurant.id + '/photos', {
  itemId: 'tea',
  variants: { card640: { dataUrl: dataUrl(webp(32)), width: 640, contentType: 'image/webp' } },
 }, owner);
 assert.equal(variantsOnly.status, 201, JSON.stringify(variantsOnly.body));
 assert.equal(variantsOnly.body.photo.variants.card640.resized, true);
 assert.equal(variantsOnly.body.photo.variants.thumb320.resized, false,
  'an unsupplied variant is an honest copy');
});
