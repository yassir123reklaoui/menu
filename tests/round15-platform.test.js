// Round 15: real image resizing + CDN headers, staff invite email and session
// hardening, menu version scheduling with approval, order notifications and
// kitchen SLA, guest account v3 — plus the round-14 defects this round fixed.
//
// Every acceptance criterion from the round-15 brief has a test here, named
// after the criterion, so "verified" means a run, not a claim.
const test = require('node:test');
const assert = require('node:assert/strict');

const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const image = require('../platform/image.js');
const uploads = require('../platform/uploads.js');
const mail = require('../platform/mail.js');
const throttle = require('../platform/throttle.js');
const notify = require('../platform/notify.js');
const sla = require('../platform/sla.js');
const auth = require('../platform/auth.js');
const fixtures = require('./fixtures/images.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const MINUTE = 60 * 1000;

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
async function harness(opts) {
 let now = NOW;
 const store = createMemoryStore({ now: () => now });
 await seedDemo(store, { nowMs: NOW });
 const sent = [];
 const mailer = mail.createMailer({ now: () => now,
  send: async (message) => { sent.push(message); return { id: 'msg-' + sent.length }; } });
 const delivered = [];
 const notifier = notify.createNotifier({ now: () => now,
  deliver: async (notification) => { delivered.push(notification); return { delivery: 'sent', id: 'push-' + delivered.length }; } });
 const api = createApi({ store, now: () => now, local: true, mailer, notifier, ...(opts || {}) });
 const call = (method, path, body, headers) => api.handle({ method, path, body, headers: headers || {} });
 const signIn = async (credentials) => {
  const result = await call('POST', '/api/sessions', credentials || OWNER);
  assert.equal(result.status, 201, 'sign in ' + JSON.stringify(result.body));
  return { authorization: 'Bearer ' + result.body.token, body: result.body };
 };
 return { store, api, call, signIn, sent, delivered, restaurant: store.first('restaurants', {}),
  advance: (ms) => { now += ms; }, now: () => now };
}

// ---------------------------------------------------------------- task 1 ----
test('task 1: the codec decodes what a phone and the console actually produce', async () => {
 const jpeg = new Uint8Array(Buffer.from(fixtures.photo720x540, 'base64'));
 const png = new Uint8Array(Buffer.from(fixtures.png32x24, 'base64'));
 assert.deepEqual(image.describe(jpeg), { format: 'jpeg', contentType: 'image/jpeg', width: 720, height: 540 });
 assert.deepEqual(image.describe(png), { format: 'png', contentType: 'image/png', width: 32, height: 24 });
 const decoded = await image.decode(jpeg);
 assert.equal(decoded.error, undefined);
 assert.equal(decoded.width, 720);
 assert.equal(decoded.data.length, 720 * 540 * 4);
 // A pixel from the top-left corner is the dark warm gradient the fixture
 // was drawn with: the decode is not merely the right size, it is the image.
 assert.ok(decoded.data[0] < 160 && decoded.data[1] < 140, 'corner pixel is dark');
 // A format the codec cannot read says so instead of guessing.
 const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
 const refused = await image.decode(webp);
 assert.equal(refused.error, 'unsupported-format');
});

test('task 1: one upload produces three genuinely different variant sizes', async () => {
 const bytes = new Uint8Array(Buffer.from(fixtures.photo720x540, 'base64'));
 const memory = uploads.createMemoryUploads({ baseUrl: '/api/photos' });
 const stored = await memory.putVariants({ prefix: 'rst/items', id: 'tagine',
  contentType: 'image/jpeg', data: bytes });
 assert.equal(stored.ok, true);
 assert.equal(stored.resized, true);
 assert.equal(stored.codec, 'jpeg');
 const thumb = stored.variants.thumb320;
 const card = stored.variants.card640;
 const hero = stored.variants.hero1280;
 assert.deepEqual([thumb.width, card.width, hero.width], [320, 640, 720]);
 assert.ok(thumb.byteLength < card.byteLength && card.byteLength < hero.byteLength,
  'the three variants are three different byte sizes');
 assert.ok(thumb.byteLength < bytes.length / 2, 'the thumb is a real downscale');
 for (const variant of [thumb, card, hero]) {
  assert.equal(variant.resized, true);
  assert.equal(variant.contentType, 'image/jpeg');
  const served = await memory.get(variant.key);
  const described = image.describe(new Uint8Array(served.data));
  assert.equal(described.width, variant.width, 'the stored bytes are the width the URL promises');
  assert.equal(described.contentType, variant.contentType);
 }
 // Keys carry the content hash, which is what makes the immutable header safe.
 assert.match(card.key, /-card640-[0-9a-f]{12}\.jpg$/);
});

test('task 1: a format the resizer cannot read is stored as supplied and says so', async () => {
 const memory = uploads.createMemoryUploads({ baseUrl: '/api/photos' });
 const webp = new Uint8Array(Buffer.from('RIFFxxxxWEBPVP8 ' + 'x'.repeat(40)));
 const stored = await memory.putVariants({ prefix: 'r/items', id: 'x', contentType: 'image/webp', data: webp });
 assert.equal(stored.ok, true);
 assert.equal(stored.resized, false);
 assert.equal(stored.codec, 'copy');
 assert.match(stored.resizeNote, /stored as supplied/);
 for (const variant of Object.values(stored.variants)) assert.equal(variant.resized, false);
});

test('task 1: CDN headers, immutable caching and a 304, with the dimensions attached', async () => {
 const { call, signIn, restaurant } = await harness();
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 const menu = await call('GET', '/api/restaurants/cafe-atlas');
 const tagine = menu.body.menu.items.find((item) => item.id.endsWith(':tagine'));
 const uploaded = await call('POST', '/api/restaurants/' + restaurant.id + '/photos',
  { itemId: tagine.id, contentType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,' + fixtures.photo720x540 }, owner);
 assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body).slice(0, 200));
 assert.equal(uploaded.body.resized, true);
 assert.equal(uploaded.body.variants.card640.width, 640);
 const url = uploaded.body.variants.card640.url;
 const served = await call('GET', url);
 assert.equal(served.status, 200);
 assert.equal(served.headers['cache-control'], 'public, max-age=31536000, immutable');
 assert.equal(served.headers['content-type'], 'image/jpeg');
 assert.equal(served.headers['x-content-type-options'], 'nosniff');
 assert.equal(served.headers['x-image-width'], '640');
 assert.equal(served.headers['x-image-height'], '480');
 assert.ok(Number(served.headers['content-length']) > 1000, 'content-length is the real length');
 const etag = served.headers.etag;
 assert.match(etag, /^"[0-9a-f]{12}"$/);
 const cached = await call('GET', url, null, { 'if-none-match': etag });
 assert.equal(cached.status, 304, 'a matching ETag is a 304, not the bytes again');
 // A second upload of the same bytes reuses the key; different bytes get a new
 // one, so no cache ever serves the old photo under an immutable URL.
 const again = await call('POST', '/api/restaurants/' + restaurant.id + '/photos',
  { itemId: tagine.id, contentType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,' + fixtures.photo720x540 }, owner);
 assert.equal(again.body.variants.card640.key, uploaded.body.variants.card640.key);
 const other = await call('POST', '/api/restaurants/' + restaurant.id + '/photos',
  { itemId: tagine.id, contentType: 'image/png', dataUrl: 'data:image/png;base64,' + fixtures.png32x24 }, owner);
 assert.notEqual(other.body.variants.card640.key, uploaded.body.variants.card640.key,
  'different bytes are a different key');
});

// ---------------------------------------------------------------- task 2 ----
test('task 2: a session row holds the hash, never the token, and a stolen row cannot be replayed', async () => {
 const { store, call, signIn } = await harness();
 const owner = await signIn();
 const rows = store.all('sessions');
 assert.equal(rows.length, 1);
 assert.equal(rows[0].token, undefined, 'no plaintext token column');
 assert.equal(rows[0].token_hash, await auth.hashToken(owner.body.token));
 // Replaying the row as a bearer value fails: the API hashes what it is given.
 const replay = await call('GET', '/api/sessions/me', null, { authorization: 'Bearer ' + rows[0].token_hash });
 assert.equal(replay.status, 401);
 // The real token works, rotation kills it, the new one works.
 assert.equal((await call('GET', '/api/sessions/me', null, owner)).status, 200);
 const refreshed = await call('POST', '/api/sessions/refresh', {}, owner);
 assert.equal(refreshed.status, 200);
 assert.notEqual(refreshed.body.token, owner.body.token);
 assert.equal((await call('GET', '/api/sessions/me', null, owner)).status, 401, 'the old token is dead');
 assert.equal((await call('GET', '/api/sessions/me', null,
  { authorization: 'Bearer ' + refreshed.body.token })).status, 200);
});

test('task 2: the 6th bad sign-in is throttled, and a success clears the count', async () => {
 const { call } = await harness();
 const bad = [];
 for (let i = 0; i < 6; i += 1) {
  const attempt = await call('POST', '/api/sessions', { email: OWNER.email, password: 'wrong-' + i });
  bad.push(attempt.status);
 }
 assert.deepEqual(bad.slice(0, 5), [401, 401, 401, 401, 401]);
 assert.equal(bad[5], 429, 'the sixth bad sign-in is refused');
 const blocked = await call('POST', '/api/sessions', { email: OWNER.email, password: 'wrong-again' });
 assert.equal(blocked.status, 429);
 assert.ok(blocked.body.error.retryAfterSeconds > 0);
 assert.equal(blocked.body.error.code, 'rate-limited');
 // A different account is not punished for it.
 assert.equal((await call('POST', '/api/sessions',
  { email: 'someone-else@x.test', password: 'whatever1' })).status, 401);
});

test('task 2: a success clears the failure count for that account', async () => {
 const { call } = await harness();
 for (let i = 0; i < 3; i += 1) await call('POST', '/api/sessions', { email: OWNER.email, password: 'nope' + i });
 assert.equal((await call('POST', '/api/sessions', OWNER)).status, 201);
 const after = [];
 for (let i = 0; i < 5; i += 1) {
  after.push((await call('POST', '/api/sessions', { email: OWNER.email, password: 'nope' + i })).status);
 }
 assert.deepEqual(after, [401, 401, 401, 401, 401], 'the window started over after the success');
});

test('task 2: the invite goes out by email through the seam, and the token stays out of the response', async () => {
 const { call, signIn, restaurant, sent } = await harness();
 const owner = await signIn();
 const invited = await call('POST', '/api/restaurants/' + restaurant.id + '/staff/invites',
  { email: 'cook@x.test', role: 'kitchen' }, owner);
 assert.equal(invited.status, 201, JSON.stringify(invited.body));
 assert.equal(sent.length, 1, 'exactly one message');
 const message = sent[0];
 assert.equal(message.to, 'cook@x.test');
 assert.equal(message.kind, 'staff-invite');
 assert.match(message.subject, /Café Atlas/);
 assert.match(message.text, /kitchen/);
 assert.match(message.text, /\/admin\.html#invite=/);
 assert.equal(invited.body.delivery, 'sent');
 assert.equal(invited.body.token, undefined, 'no token in the response when mail is configured');
 assert.equal(invited.body.emailed, true);
 // The invitee can still accept, from the link the email carried.
 const token = message.text.match(/#invite=([A-Za-z0-9]+)/)[1];
 const accepted = await call('POST', '/api/staff/invites/accept',
  { token, name: 'Cook', password: 'staff-pass-123' });
 assert.equal(accepted.status, 201);
 // No provider configured: the local/dev shape still hands the token over.
 const local = await harness({ mailer: mail.createMailer({}) });
 const localOwner = await local.signIn();
 const localInvite = await local.call('POST', '/api/restaurants/' + local.restaurant.id + '/staff/invites',
  { email: 'cook2@x.test', role: 'manager' }, localOwner);
 assert.ok(localInvite.body.token, 'without a provider the token is returned');
 assert.equal(localInvite.body.delivery, 'none');
});

test('task 2: a reset email goes out, and neither flow leaks a secret into the audit trail', async () => {
 const { call, signIn, sent, store } = await harness();
 await signIn();
 const requested = await call('POST', '/api/password-reset/request', { email: OWNER.email });
 assert.equal(requested.status, 200);
 assert.equal(requested.body.delivery, 'sent');
 const reset = sent.find((message) => message.kind === 'password-reset');
 assert.ok(reset, 'a reset message was sent');
 assert.match(reset.text, /#reset=/);
 assert.match(reset.text, /expires in 30 minutes/);
 assert.ok(requested.body.resetToken, 'the local shape still echoes the token for tests');
 const actions = store.all('audit_log').map((row) => row.action);
 assert.ok(actions.indexOf('password-reset.request') !== -1, 'the request is audited');
 assert.ok(actions.indexOf('session.create') !== -1);
 const blob = JSON.stringify(store.all('audit_log'));
 assert.ok(blob.indexOf(requested.body.resetToken) === -1, 'no reset token in the audit trail');
 assert.ok(blob.indexOf('atlas-demo-2026') === -1, 'no password in the audit trail');
 // A throttled attempt is audited too: an attack is a fact the owner can see.
 for (let i = 0; i < 5; i += 1) await call('POST', '/api/password-reset/request', { email: OWNER.email });
 const sixth = await call('POST', '/api/password-reset/request', { email: OWNER.email });
 assert.equal(sixth.status, 429);
 assert.ok(store.all('audit_log').some((row) => row.action === 'auth.throttled'));
});

// With a mail provider configured the invite token only travels in the email,
// which is the point of the round-15 change; the tests read it from there.
function inviteTokenOf(sent, inviteResponse) {
 if (inviteResponse.body.token) return inviteResponse.body.token;
 const message = sent[sent.length - 1];
 const match = message && message.text.match(/#invite=([A-Za-z0-9]+)/);
 assert.ok(match, 'the invite email carries the link');
 return match[1];
}

// ---------------------------------------------------------------- task 3 ----
test('task 3: a future version is not live early, needs approval, and publishes once', async () => {
 const { call, signIn, restaurant, store, advance, sent } = await harness();
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(6500), owner);
 // The manager prepares tomorrow's menu as a draft: a version, not a publish.
 const invited = await call('POST', '/api/restaurants/' + restaurant.id + '/staff/invites',
  { email: 'mgr@x.test', role: 'manager' }, owner);
 const accepted = await call('POST', '/api/staff/invites/accept',
  { token: inviteTokenOf(sent, invited), name: 'Manager', password: 'manager-pass-1' });
 const manager = { authorization: 'Bearer ' + accepted.body.token };
 const draft = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/versions', menuDoc(7200), manager);
 assert.equal(draft.status, 201, JSON.stringify(draft.body).slice(0, 200));
 assert.equal(draft.body.applied, false);
 const live = await call('GET', '/api/restaurants/cafe-atlas');
 assert.equal(live.body.menu.items.find((item) => item.id.endsWith(':tagine')).priceMinor, 6500,
  'the draft is not live');
 // The manager schedules it; that is a proposal, not a publish.
 const scheduled = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/schedules',
  { versionId: draft.body.version.id, scheduledFor: NOW + 60 * MINUTE, note: 'new prices' }, manager);
 assert.equal(scheduled.status, 201, JSON.stringify(scheduled.body).slice(0, 300));
 assert.equal(scheduled.body.schedule.status, 'proposed');
 assert.equal(scheduled.body.requiresApproval, true);
 assert.equal(scheduled.body.diff.counts.priceChanged, 1, 'the approval view shows the price change');
 const id = scheduled.body.schedule.id;
 // The approval view is the diff the owner reads before saying yes.
 const view = await call('GET', '/api/restaurants/' + restaurant.id + '/menu/schedules/' + id + '/diff', null, owner);
 assert.equal(view.status, 200);
 assert.equal(view.body.approvalView, true);
 assert.equal(view.body.diff.counts.priceChanged, 1);
 // Not approved yet: a run publishes nothing, even after the time passes.
 advance(61 * MINUTE);
 const early = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/schedules/run', {}, manager);
 assert.equal(early.status, 200);
 assert.equal(early.body.count, 0, 'an unapproved schedule never publishes');
 assert.equal((await call('GET', '/api/restaurants/cafe-atlas')).body.menu.items
  .find((item) => item.id.endsWith(':tagine')).priceMinor, 6500);
 // The owner approves; the run publishes it exactly once.
 const approved = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/schedules/' + id + '/approve', {}, owner);
 assert.equal(approved.status, 200);
 assert.equal(approved.body.schedule.status, 'approved');
 const run = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/schedules/run', {}, manager);
 assert.equal(run.body.count, 1);
 assert.equal((await call('GET', '/api/restaurants/cafe-atlas')).body.menu.items
  .find((item) => item.id.endsWith(':tagine')).priceMinor, 7200, 'now it is live');
 const again = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/schedules/run', {}, manager);
 assert.equal(again.body.count, 0, 'a second run publishes nothing');
 assert.equal(again.body.skipped.length, 0, 'and finds nothing left to skip');
 const versions = store.all('menu_versions', { restaurant_id: restaurant.id });
 assert.equal(versions.filter((row) => row.source === 'publish').length, 2, 'one publish per change');
 assert.ok(store.all('audit_log').some((row) => row.action === 'menu.schedule.publish'));
 assert.ok(store.all('audit_log').some((row) => row.action === 'menu.schedule.propose'));
 assert.ok(store.all('audit_log').some((row) => row.action === 'menu.schedule.approve'));
});

test('task 3: only the owner approves, and a manager cannot approve their own proposal', async () => {
 const { call, signIn, restaurant, sent } = await harness();
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(6500), owner);
 const invited = await call('POST', '/api/restaurants/' + restaurant.id + '/staff/invites',
  { email: 'mgr2@x.test', role: 'manager' }, owner);
 const accepted = await call('POST', '/api/staff/invites/accept',
  { token: inviteTokenOf(sent, invited), name: 'Manager', password: 'manager-pass-2' });
 const manager = { authorization: 'Bearer ' + accepted.body.token };
 const draft = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/versions', menuDoc(8000), manager);
 const scheduled = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/schedules',
  { versionId: draft.body.version.id, scheduledFor: NOW + 30 * MINUTE }, manager);
 const denied = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/schedules/' +
  scheduled.body.schedule.id + '/approve', {}, manager);
 assert.equal(denied.status, 403, 'a manager cannot approve');
 // The owner's own schedule needs no second signature.
 const own = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/schedules',
  { versionId: draft.body.version.id, scheduledFor: NOW + 30 * MINUTE }, owner);
 assert.equal(own.body.schedule.status, 'approved');
 assert.equal(own.body.requiresApproval, false);
});

// ---------------------------------------------------------------- task 4 ----
test('task 4: a ready order produces exactly one notification record, with a WhatsApp link and a push shape', async () => {
 const { call, signIn, restaurant, store, delivered } = await harness();
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 const order = await call('POST', '/api/restaurants/cafe-atlas/orders',
  { id: 'ntf-1', table: '4', guest: { name: 'Sara', phone: '+212600111222' },
   lines: [{ itemId: restaurant.id + ':tagine', qty: 1 }] });
 assert.equal(order.status, 201);
 assert.equal((await call('PATCH', '/api/orders/ntf-1', { status: 'preparing' }, owner)).status, 200);
 const ready = await call('PATCH', '/api/orders/ntf-1', { status: 'ready' }, owner);
 assert.equal(ready.status, 200);
 assert.equal(ready.body.notification.kind, 'order-ready');
 assert.equal(ready.body.notification.channel, 'whatsapp');
 assert.match(ready.body.notification.deepLink, /^https:\/\/wa\.me\/212600111222\?text=/);
 assert.equal(delivered.length, 1);
 assert.equal(delivered[0].push.data.orderId, 'ntf-1');
 assert.equal(delivered[0].push.tag, 'order-ready:ntf-1');
 assert.ok(delivered[0].push.title && delivered[0].push.body, 'a push needs a title and a body');
 // A second tap on Ready is an idempotent no-op and does not buzz again.
 const twice = await call('PATCH', '/api/orders/ntf-1', { status: 'ready' }, owner);
 assert.equal(twice.status, 200);
 assert.equal(twice.body.unchanged, true);
 assert.equal(delivered.length, 1);
 const rows = store.all('notifications', { order_id: 'ntf-1' });
 assert.equal(rows.length, 1, 'one notification row for one ready order');
 assert.equal(rows[0].dedupe_key, 'ntf-1:order-ready');
 assert.equal(rows[0].status, 'sent');
 const listed = await call('GET', '/api/restaurants/' + restaurant.id + '/notifications', null, owner);
 assert.equal(listed.body.count, 1);
 assert.equal(listed.body.notifications[0].kind, 'order-ready');
});

test('task 4: a late order is flagged once, escalated in the audit trail, and shown by the SLA read', async () => {
 const { call, signIn, restaurant, store, advance } = await harness();
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 const set = await call('PATCH', '/api/restaurants/' + restaurant.id, { prepSlaMinutes: 10 }, owner);
 assert.equal(set.status, 200);
 assert.equal(set.body.restaurant.prepSlaMinutes, 10);
 const order = await call('POST', '/api/restaurants/cafe-atlas/orders',
  { id: 'late-1', table: '7', lines: [{ itemId: restaurant.id + ':tagine', qty: 1 }] });
 assert.equal(order.status, 201);
 assert.equal(order.body.order.slaMinutes, 10, 'the order carries the promise it was placed under');
 // On time.
 let slaRead = await call('GET', '/api/restaurants/' + restaurant.id + '/sla', null, owner);
 assert.equal(slaRead.body.summary.late, 0);
 assert.equal(slaRead.body.orders[0].sla.state, 'waiting');
 assert.equal((await call('POST', '/api/restaurants/' + restaurant.id + '/sla/check', {}, owner)).body.count, 0);
 // Eleven minutes later it is late, and the escalation writes one audit row.
 advance(11 * MINUTE);
 slaRead = await call('GET', '/api/restaurants/' + restaurant.id + '/sla', null, owner);
 assert.equal(slaRead.body.summary.late, 1);
 assert.equal(slaRead.body.late[0].id, 'late-1');
 assert.equal(slaRead.body.late[0].sla.lateByMinutes, 1);
 const check = await call('POST', '/api/restaurants/' + restaurant.id + '/sla/check', {}, owner);
 assert.equal(check.body.count, 1);
 assert.equal(check.body.escalated[0].lateByMinutes, 1);
 const audit = store.all('audit_log').filter((row) => row.action === 'order.sla.late');
 assert.equal(audit.length, 1, 'one escalation note per late order');
 assert.equal(audit[0].detail_json.minutes, 10);
 assert.equal(audit[0].detail_json.lateByMinutes, 1);
 // A second pass is silent: the order is already flagged.
 assert.equal((await call('POST', '/api/restaurants/' + restaurant.id + '/sla/check', {}, owner)).body.count, 0);
 assert.equal(store.all('notifications', { order_id: 'late-1' }).length, 1, 'the owner was told once');
 // Marking it ready stops the clock; it is no longer late. (The chain is
 // new -> preparing -> ready, so a late order is picked up first.)
 assert.equal((await call('PATCH', '/api/orders/late-1', { status: 'preparing' }, owner)).status, 200);
 const ready = await call('PATCH', '/api/orders/late-1', { status: 'ready' }, owner);
 assert.equal(ready.status, 200);
 assert.ok(ready.body.order.readyAt >= NOW + 11 * MINUTE);
 const after = await call('GET', '/api/restaurants/' + restaurant.id + '/sla', null, owner);
 assert.equal(after.body.summary.late, 0, 'a finished order is never late');
});

test('task 4: the pure SLA model and notification copy', () => {
 const model = sla.of({ id: 'o', status: 'preparing', created_at: NOW }, { nowMs: NOW + 8 * MINUTE, minutes: 10 });
 assert.equal(model.elapsedMinutes, 8);
 assert.equal(model.remainingMinutes, 2);
 assert.equal(model.late, false);
 assert.equal(model.warn, true, 'the last quarter warns');
 const late = sla.of({ id: 'o', status: 'new', created_at: NOW }, { nowMs: NOW + 12 * MINUTE, minutes: 10 });
 assert.equal(late.late, true);
 assert.equal(late.lateByMinutes, 2);
 assert.equal(sla.of({ id: 'o', status: 'done', created_at: NOW }, { nowMs: NOW + 60 * MINUTE, minutes: 10 }).late, false);
 for (const lang of ['en', 'ar', 'fr', 'es']) {
  const message = notify.build({ kind: 'order-ready', lang,
   order: { id: 'ord-42', table: '4', guestPhone: '212600111222' },
   restaurant: { id: 'r', name: { en: 'Café Atlas' } } });
  assert.ok(message.title.length > 0, lang + ' title');
  assert.ok(message.body.length > 0, lang + ' body');
  assert.ok(message.deepLink.indexOf('https://wa.me/212600111222?text=') === 0, lang + ' deep link');
  assert.equal(message.dedupeKey, 'ord-42:order-ready');
 }
 assert.equal(notify.build({ kind: 'order-ready', order: { id: 'x', table: '1' },
  restaurant: { name: { en: 'A' } } }).channel, 'push', 'no phone means a push, not a broken link');
 assert.equal(throttle.check('sign-in', 'k', { nowMs: NOW, row: { count: 5, window_start: NOW, blocked_until: 0 } }).allowed, false);
 assert.equal(throttle.check('sign-in', 'k', { nowMs: NOW + 16 * MINUTE,
  row: { count: 5, window_start: NOW, blocked_until: 0 } }).allowed, true, 'the window expires');
});

// ---------------------------------------------------------------- task 5 ----
test('task 5: rotating the code kills the old one, and the profile survives', async () => {
 const { call } = await harness();
 const created = await call('POST', '/api/guest/sync',
  { state: { savedRestaurants: ['cafe-atlas'], favourites: ['tagine'], updatedAt: 1 } });
 const code = created.body.code;
 const share = await call('POST', '/api/guest/share', { code });
 const rotated = await call('POST', '/api/guest/code/rotate', { code });
 assert.equal(rotated.status, 200);
 assert.notEqual(rotated.body.code, code);
 assert.equal(rotated.body.previousCodeInvalid, true);
 assert.equal((await call('GET', '/api/guest/' + code)).status, 404, 'the old code is gone');
 const fresh = await call('GET', '/api/guest/' + rotated.body.code);
 assert.equal(fresh.status, 200);
 assert.deepEqual(fresh.body.state.savedRestaurants, ['cafe-atlas'], 'the profile came with it');
 assert.deepEqual(fresh.body.state.favourites, ['tagine']);
 // A shared link is a separate token and keeps working: rotation changes the
 // key to the profile, not the links the guest already handed out.
 assert.equal((await call('GET', '/api/guest/share/' + share.body.shareId)).status, 200);
});

test('task 5: export carries the shared lists and the conflict history', async () => {
 const { call } = await harness();
 const created = await call('POST', '/api/guest/sync',
  { state: { savedRestaurants: ['a', 'b'], favourites: ['x'], updatedAt: 1 } });
 const code = created.body.code;
 const shared = await call('POST', '/api/guest/share', { code });
 assert.equal(shared.status, 201);
 // The other device removed "b"; this one still has it: a conflict, recorded.
 const conflicted = await call('POST', '/api/guest/sync',
  { code, state: { savedRestaurants: ['a', 'b'], removedSaved: [{ id: 'b', atMs: 5 }], updatedAt: 2 } });
 assert.equal(conflicted.body.conflicts.length, 1);
 const exported = await call('GET', '/api/guest/' + code + '/export');
 assert.equal(exported.status, 200);
 const data = exported.body.export;
 assert.deepEqual(data.state.savedRestaurants, ['a'], 'the removal won');
 assert.equal(data.sharedLists.length, 1, 'the shared list is in the export');
 assert.deepEqual(data.sharedLists[0].savedRestaurants, ['a', 'b']);
 assert.equal(data.sharedListCount, 1);
 assert.deepEqual(data.sharedRestaurants.sort(), ['a', 'b'], 'the shared entries are named');
 assert.equal(data.conflictCount, 1, 'the conflict history is in the export');
 assert.equal(data.conflicts[0].itemId, 'b');
 assert.equal(data.conflicts[0].resolved, false);
 const history = await call('GET', '/api/guest/' + code + '/conflicts');
 assert.equal(history.status, 200);
 assert.equal(history.body.count, 1);
 assert.equal(history.body.unresolved, 1);
 assert.match(history.body.conflicts[0].summary, /Saved place b/);
});

test('task 5: deleting a profile cascades its shares and its conflict history', async () => {
 const { call, store } = await harness();
 const created = await call('POST', '/api/guest/sync',
  { state: { savedRestaurants: ['a', 'b'], updatedAt: 1 } });
 const code = created.body.code;
 await call('POST', '/api/guest/share', { code });
 await call('POST', '/api/guest/sync', { code, state: { savedRestaurants: ['a'], removedSaved: [{ id: 'b', atMs: 5 }] } });
 assert.ok(store.count('guest_shares') > 0);
 assert.ok(store.count('guest_conflicts') > 0);
 const refused = await call('DELETE', '/api/guest/' + code, {});
 assert.equal(refused.status, 400, 'delete needs an explicit confirmation');
 const deleted = await call('DELETE', '/api/guest/' + code, { confirm: true });
 assert.equal(deleted.status, 200);
 assert.equal(deleted.body.removedShares, 1);
 assert.equal(deleted.body.removedConflicts, 1);
 assert.equal(store.count('guest_shares'), 0);
 assert.equal(store.count('guest_conflicts'), 0);
 assert.equal((await call('GET', '/api/guest/' + code)).status, 404);
});

// ------------------------------------------------- round-14 defect fixes ----
test('review fix: a guest cannot talk a line below the dish price', async () => {
 const { call, signIn, restaurant } = await harness();
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(6500), owner);
 const item = restaurant.id + ':tagine';
 const free = await call('POST', '/api/restaurants/cafe-atlas/orders',
  { id: 'cheap-1', table: '2', lines: [{ itemId: item, qty: 2, unitMinor: 0 }] });
 assert.equal(free.status, 400);
 assert.equal(free.body.error.code, 'price-mismatch');
 assert.equal(free.body.error.priceMinor, 6500);
 assert.equal((await call('POST', '/api/restaurants/cafe-atlas/orders',
  { id: 'cheap-2', table: '2', lines: [{ itemId: item, qty: 1, unitMinor: 1 }] })).status, 400);
 // An option delta (which only adds) is still accepted, and the total is the
 // arithmetic of the lines, not a claim.
 const withOptions = await call('POST', '/api/restaurants/cafe-atlas/orders',
  { id: 'ok-1', table: '2', lines: [{ itemId: item, qty: 1, unitMinor: 7500 }] });
 assert.equal(withOptions.status, 201);
 assert.equal(withOptions.body.order.money.totalMinor, 7500);
});

test('review fix: an order at an unpublished restaurant is refused', async () => {
 const { call, signIn, restaurant } = await harness();
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(), owner);
 await call('PATCH', '/api/restaurants/' + restaurant.id, { published: false }, owner);
 const refused = await call('POST', '/api/restaurants/cafe-atlas/orders',
  { id: 'closed-1', table: '2', lines: [{ itemId: restaurant.id + ':tagine', qty: 1 }] });
 assert.equal(refused.status, 409);
 assert.equal(refused.body.error.code, 'not-published');
});

test('review fix: the publish history says when the live menu has moved on', async () => {
 const { call, signIn, restaurant } = await harness();
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(6500), owner);
 const before = await call('GET', '/api/restaurants/' + restaurant.id + '/menu/versions?includeSnapshot=false', null, owner);
 assert.equal(before.body.liveMatches, true);
 assert.equal(before.body.versions[0].liveMatches, true);
 // A direct edit moves the live menu away from the version.
 const item = (await call('GET', '/api/restaurants/cafe-atlas')).body.menu.items
  .find((entry) => entry.id.endsWith(':tagine'));
 await call('PATCH', '/api/items/' + item.id, { priceMinor: 9000 }, owner);
 const after = await call('GET', '/api/restaurants/' + restaurant.id + '/menu/versions?includeSnapshot=false', null, owner);
 assert.equal(after.body.liveMatches, false);
 assert.equal(after.body.liveDiverged, true);
 assert.equal(after.body.versions[0].liveMatches, false);
});

test('review fix: rolling back to the version already live is a no-op', async () => {
 const { call, signIn, restaurant, store } = await harness();
 const owner = await signIn();
 await call('PUT', '/api/restaurants/cafe-atlas/menu', menuDoc(6500), owner);
 const versions = await call('GET', '/api/restaurants/' + restaurant.id + '/menu/versions?includeSnapshot=false', null, owner);
 const current = versions.body.versions[0];
 const countBefore = store.all('menu_versions').length;
 const rolled = await call('POST', '/api/restaurants/' + restaurant.id + '/menu/versions/' + current.id + '/rollback', {}, owner);
 assert.equal(rolled.status, 200);
 assert.equal(rolled.body.unchanged, true);
 assert.equal(rolled.body.alreadyLive, true);
 assert.equal(store.all('menu_versions').length, countBefore, 'no redundant version');
});

test('round-15 version and module boundaries', () => {
 const api = require('../platform/api.js');
 assert.equal(api.VERSION, require('../version.json').version, 'the platform client reports the shipped version');
 // The seams are separate modules with no storage and no clock of their own.
 for (const module of [image, uploads, mail, throttle, notify, sla]) assert.equal(typeof module, 'object');
 assert.equal(typeof image.resizeTo, 'function');
 assert.equal(typeof mail.createMailer, 'function');
 assert.equal(typeof notify.createNotifier, 'function');
 assert.equal(typeof sla.of, 'function');
});

// ------------------------------------------------------------- migrations ---
test('migrations: a pre-round-15 session row is hashed in place and keeps working', async () => {
 const migrations = require('../platform/migrations.js');
 const { createMemoryStore } = require('../platform/memory-store.js');
 const store = createMemoryStore();
 // A round-14 row: the plaintext token is the stored credential.
 await store.insert('owners', { id: 'own_1', name: 'Owner', email: 'o@x.test',
  password_hash: 'h', salt: 's', iterations: 60000, role: 'owner', created_at: 1 });
 const token = 'the-round-14-token';
 await store.insert('sessions', { id: 'ses_1', owner_id: 'own_1', token_hash: await auth.hashToken(token),
  created_at: 1, expires_at: 2 });
 // The legacy shape cannot be inserted through the schema any more, which is
 // exactly why the pass reads raw rows.
 const legacy = [{ id: 'ses_2', owner_id: 'own_1', token: 'legacy-token', created_at: 1, expires_at: 2 }];
 const result = await migrations.run(store, { rawSessions: async () => legacy });
 assert.equal(result.count, 7, 'round 16 added v3, round 17 v4-v6, round 19 v7, round 20 v8');
 assert.equal(result.results[0].migrated, 1);
 const rows = store.all('sessions');
 assert.equal(rows.length, 2, 'the legacy row is replaced, not duplicated');
 const migrated = rows.find((row) => row.id === 'ses_2');
 assert.equal(migrated.token, undefined, 'the plaintext token is gone');
 assert.equal(migrated.token_hash, await auth.hashToken('legacy-token'));
 // And the device that holds that token still signs in with it.
 const found = await store.first('sessions', { token_hash: await auth.hashToken('legacy-token') });
 assert.ok(found, 'the migrated session still resolves');
 const plan = await migrations.plan(store);
 assert.equal(plan.to, 8);
 assert.equal(plan.count, 7);
});
