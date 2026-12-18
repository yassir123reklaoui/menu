// Round 16, task 2: real web-push transport — VAPID ES256, RFC 8291
// aes128gcm encryption, per-restaurant/per-guest preferences, quiet hours
// with late escalation, retry queue and delivery log.
//
// The decryption helper below is written from the receiver side of
// RFC 8291/8188 independently of platform/push.js, so the round-trip test
// checks the wire format a browser would see, not just that the module can
// undo its own work. All keys are generated in-test; no secret lives here.
const test = require('node:test');
const assert = require('node:assert/strict');

const push = require('../platform/push.js');
const notify = require('../platform/notify.js');

const subtle = crypto.subtle;
const NOW = Date.UTC(2026, 11, 18, 12, 0, 0); // midday UTC

// ------------------------------------------------------------ test helpers --
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const unb64url = (value) => new Uint8Array(Buffer.from(value, 'base64url'));

async function makeVapidKeys() {
 const pair = await subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
 const publicRaw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
 const jwk = await subtle.exportKey('jwk', pair.privateKey);
 return { pair, publicKey: b64url(publicRaw), privateKey: jwk.d, publicRaw };
}

// A browser subscription plus the private half a browser would keep.
async function makeSubscription(endpoint) {
 const pair = await subtle.generateKey(
  { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
 const publicRaw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
 const auth = crypto.getRandomValues(new Uint8Array(16));
 return {
  subscription: {
   endpoint: endpoint || 'https://push.example.test/send/secret-token-123',
   keys: { p256dh: b64url(publicRaw), auth: b64url(auth) },
  },
  privateKey: pair.privateKey, publicRaw, auth,
 };
}

async function hmac(keyBytes, data) {
 const key = await subtle.importKey('raw', keyBytes,
  { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
 return new Uint8Array(await subtle.sign('HMAC', key, data));
}
async function hkdf(salt, ikm, info, length) {
 const prk = await hmac(salt, ikm);
 const block = await hmac(prk, Buffer.concat([Buffer.from(info), Buffer.from([1])]));
 return block.slice(0, length);
}

// Receiver side of RFC 8291 §3.4 + RFC 8188: parse the aes128gcm header,
// redo the ECDH/HKDF key schedule with the subscription's private key, and
// decrypt each record (nonce XOR sequence), stripping delimiter + padding.
async function decryptPush(body, receiver) {
 const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
 const salt = bytes.slice(0, 16);
 const recordSize = new DataView(bytes.buffer, bytes.byteOffset).getUint32(16, false);
 const idLength = bytes[20];
 const serverPublic = bytes.slice(21, 21 + idLength);
 assert.equal(idLength, 65, 'keyid is the uncompressed server point');
 assert.equal(serverPublic[0], 4);
 const serverKey = await subtle.importKey('raw', serverPublic,
  { name: 'ECDH', namedCurve: 'P-256' }, false, []);
 const shared = new Uint8Array(await subtle.deriveBits(
  { name: 'ECDH', public: serverKey }, receiver.privateKey, 256));
 const keyInfo = Buffer.concat([
  Buffer.from('WebPush: info'), Buffer.from([0]),
  Buffer.from(receiver.publicRaw), Buffer.from(serverPublic)]);
 const ikm = await hkdf(receiver.auth, shared, keyInfo, 32);
 const cek = await hkdf(salt, ikm,
  Buffer.concat([Buffer.from('Content-Encoding: aes128gcm'), Buffer.from([0])]), 16);
 const nonce = await hkdf(salt, ikm,
  Buffer.concat([Buffer.from('Content-Encoding: nonce'), Buffer.from([0])]), 12);
 const aesKey = await subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
 const chunks = [];
 let offset = 21 + idLength;
 for (let seq = 0; offset < bytes.length; seq += 1) {
  const record = bytes.slice(offset, offset + recordSize);
  offset += record.length;
  const recordNonce = new Uint8Array(nonce);
  recordNonce[recordNonce.length - 1] ^= seq & 255;
  const plain = new Uint8Array(await subtle.decrypt(
   { name: 'AES-GCM', iv: recordNonce, tagLength: 128 }, aesKey, record));
  // Delimiter is the last non-zero byte: 0x01 = more records, 0x02 = final.
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end -= 1;
  assert.ok(plain[end] === 1 || plain[end] === 2, 'record delimiter present');
  assert.equal(plain[end] === 2, offset >= bytes.length, 'only the last record is final');
  chunks.push(plain.slice(0, end));
 }
 return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

function notification(kind) {
 return notify.build({
  kind: kind || 'order-ready',
  order: { id: 'ord-abc123', table: '7', status: 'ready' },
  restaurant: { id: 'rest-1', name: { en: 'Café Atlas' }, whatsapp: '212600000000' },
  lang: 'en', lateByMinutes: 9, slaMinutes: 20,
 });
}

// -------------------------------------------------------------- preferences --
test('preferences: every shape normalizes, unspecified kinds stay allowed', () => {
 assert.deepEqual(push.normalizePreferences(),
  { ready: true, late: true, cancelled: true, quietHours: null });
 assert.equal(push.normalizePreferences({ ready: false }).ready, false);
 assert.equal(push.normalizePreferences({ 'order-late': false }).late, false);
 assert.equal(push.normalizePreferences({ orderCancelled: false }).cancelled, false);
 assert.equal(push.normalizePreferences({ kinds: { ready: false } }).ready, false);
 const masterOff = push.normalizePreferences({ enabled: false });
 assert.deepEqual([masterOff.ready, masterOff.late, masterOff.cancelled],
  [false, false, false]);
 assert.deepEqual(
  push.normalizePreferences({ quietHours: { start: '22:00', end: '07:00' } }).quietHours,
  { startMinutes: 1320, endMinutes: 420, start: '22:00', end: '07:00' });
});

test('shouldDeliver: guest ready-off is suppressed even when the restaurant allows it', () => {
 const verdict = push.shouldDeliver({ kind: 'order-ready', nowMs: NOW,
  restaurantPrefs: { ready: true }, guestPrefs: { ready: false } });
 assert.equal(verdict.deliver, false);
 assert.equal(verdict.reason, 'guest-preference-off');
 const restaurantOff = push.shouldDeliver({ kind: 'late', nowMs: NOW,
  restaurantPrefs: { late: false }, guestPrefs: {} });
 assert.equal(restaurantOff.deliver, false);
 assert.equal(restaurantOff.reason, 'restaurant-preference-off');
 assert.equal(push.shouldDeliver({ kind: 'cancelled', nowMs: NOW }).deliver, true);
 assert.equal(push.shouldDeliver({ kind: 'order-late', nowMs: NOW }).kind, 'late');
 assert.equal(push.shouldDeliver({ kind: 'promo', nowMs: NOW }).deliver, false);
});

test('quiet hours: ready/cancelled wait, late escalation is delivered', () => {
 const quietHours = { start: '22:00', end: '07:00' };
 const at = (hourUtc) => Date.UTC(2026, 11, 18, hourUtc, 30, 0);
 for (const kind of ['ready', 'cancelled']) {
  const verdict = push.shouldDeliver({ kind, quietHours, nowMs: at(23) });
  assert.equal(verdict.deliver, false, kind + ' suppressed at 23:30');
  assert.equal(verdict.reason, 'quiet-hours');
  assert.equal(verdict.quiet, true);
 }
 const late = push.shouldDeliver({ kind: 'order-late', quietHours, nowMs: at(2) });
 assert.equal(late.deliver, true, 'late escalation crosses quiet hours');
 assert.equal(late.reason, 'late-escalation');
 // ...but never against an explicit late opt-out.
 const optedOut = push.shouldDeliver({ kind: 'late', quietHours, nowMs: at(2),
  guestPrefs: { late: false } });
 assert.equal(optedOut.deliver, false);
 assert.equal(optedOut.reason, 'guest-preference-off');
 // Outside the window everything flows; the window wraps midnight.
 assert.equal(push.shouldDeliver({ kind: 'ready', quietHours, nowMs: at(12) }).deliver, true);
 assert.equal(push.inQuietHours(quietHours, at(6)), true);
 assert.equal(push.inQuietHours(quietHours, at(7)), false, 'end is exclusive');
 // tzOffsetMinutes is east of UTC: 21:30 UTC is 22:30 at +60.
 assert.equal(push.inQuietHours(quietHours, Date.UTC(2026, 11, 18, 21, 30), 60), true);
 assert.equal(push.inQuietHours(quietHours, Date.UTC(2026, 11, 18, 21, 30), 0), false);
 // Quiet hours may also ride on the guest preferences.
 const viaGuest = push.shouldDeliver({ kind: 'ready', nowMs: at(23),
  guestPrefs: { quietHours } });
 assert.equal(viaGuest.deliver, false);
});

// ------------------------------------------------------------------ backoff --
test('backoff: exponential, capped, jitter deterministic when random is injected', () => {
 assert.equal(push.backoffMs(1), 1000);
 assert.equal(push.backoffMs(2), 2000);
 assert.equal(push.backoffMs(3), 4000);
 assert.equal(push.backoffMs(20), 5 * 60 * 1000, 'capped at maxMs');
 const half = () => 0.5;
 assert.equal(push.backoffMs(1, { random: half }), 1000 + 125);
 assert.equal(push.backoffMs(1, { random: half }), push.backoffMs(1, { random: half }),
  'same injected random, same delay');
 assert.equal(push.backoffMs(2, { baseMs: 500, factor: 3, jitterMs: 100, random: half }),
  1500 + 50);
});

test('retry queue: dedupes by id, due order, dead after max attempts', () => {
 let now = NOW;
 const queue = push.createRetryQueue({ now: () => now, maxAttempts: 3 });
 const first = queue.enqueue({ id: 'a', notification: notification() }, { attempt: 1 });
 assert.equal(first.nextAttemptAtMs, NOW + 1000);
 queue.enqueue({ id: 'a', notification: notification() }, { attempt: 1 });
 assert.equal(queue.size(), 1, 'same id updates instead of duplicating');
 queue.enqueue({ id: 'b' }, { attempt: 2 });
 assert.deepEqual(push.dueRetries(queue, NOW + 999).map((e) => e.id), []);
 assert.deepEqual(push.dueRetries(queue, NOW + 1000).map((e) => e.id), ['a']);
 now = NOW + 2000;
 assert.deepEqual(queue.due().map((e) => e.id), ['a', 'b'], 'oldest due first');
 const dead = queue.enqueue({ id: 'c' }, { attempt: 3 });
 assert.equal(dead.status, 'dead');
 assert.equal(dead.nextAttemptAtMs, null);
 assert.deepEqual(queue.dead().map((e) => e.id), ['c']);
 assert.equal(queue.takeDue().length, 2);
 assert.equal(queue.size(), 0);
});

// ------------------------------------------------------------- delivery log --
test('delivery log: records outcomes, host only, never the endpoint secret', () => {
 let now = NOW;
 const log = push.createDeliveryLog({ now: () => now, maxEntries: 2 });
 const note = notification();
 const row = log.record({ notification: note, status: 'delivered', attempt: 1,
  statusCode: 201, endpoint: 'https://push.example.test/send/secret-token-123' });
 assert.equal(row.endpointHost, 'push.example.test');
 assert.equal(row.kind, 'ready');
 assert.equal(row.orderId, 'ord-abc123');
 assert.ok(!JSON.stringify(row).includes('secret-token-123'));
 now += 1000;
 log.record({ notification: note, status: 'failed', attempt: 2, error: 'boom' });
 log.record({ notification: note, status: 'delivered', attempt: 3 });
 assert.equal(log.count(), 2, 'oldest rows fall off at the cap');
 assert.equal(log.forOrder('ord-abc123').length, 2);
});

// -------------------------------------------------------------------- VAPID --
test('VAPID: ES256 JWT verifies against the generated P-256 keypair', async () => {
 const keys = await makeVapidKeys();
 const header = await push.vapidAuthorization({
  publicKey: keys.publicKey, privateKey: keys.privateKey,
  subject: 'mailto:owner@cafe-atlas.test',
  endpoint: 'https://push.example.test/send/secret-token-123',
  nowMs: NOW,
 });
 const match = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/.exec(header);
 assert.ok(match, 'RFC 8292 authorization shape: ' + header);
 assert.equal(match[2], keys.publicKey, 'k= carries the public key');
 const [head, claims, signature] = match[1].split('.');
 assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url').toString()),
  { typ: 'JWT', alg: 'ES256' });
 const payload = JSON.parse(Buffer.from(claims, 'base64url').toString());
 assert.equal(payload.aud, 'https://push.example.test', 'aud is the endpoint origin');
 assert.equal(payload.sub, 'mailto:owner@cafe-atlas.test');
 assert.equal(payload.exp, Math.floor(NOW / 1000) + 12 * 60 * 60);
 const verified = await subtle.verify(
  { name: 'ECDSA', hash: 'SHA-256' }, keys.pair.publicKey,
  unb64url(signature), Buffer.from(head + '.' + claims));
 assert.equal(verified, true, 'signature verifies with the public key');
 await assert.rejects(push.vapidAuthorization({
  publicKey: keys.publicKey, privateKey: keys.privateKey,
  subject: 'not-a-url', endpoint: 'https://push.example.test/x', nowMs: NOW,
 }), /subject/);
});

// --------------------------------------------------------------- encryption --
test('aes128gcm: payload decrypts round-trip on the receiver side', async () => {
 const receiver = await makeSubscription();
 const note = notification();
 const encrypted = await push.encryptPayload({
  subscription: receiver.subscription, payload: note.push });
 assert.equal(encrypted.contentEncoding, 'aes128gcm');
 const plain = await decryptPush(encrypted.body, receiver);
 assert.deepEqual(JSON.parse(plain.toString()), note.push);
 // The ciphertext is not the plaintext wearing a hat.
 assert.ok(!Buffer.from(encrypted.body).includes(Buffer.from('Order ready')));
});

test('aes128gcm: multi-record payloads and string payloads round-trip', async () => {
 const receiver = await makeSubscription();
 const long = 'x'.repeat(9000); // forces three 4096-byte records
 const encrypted = await push.encryptPayload({
  subscription: receiver.subscription, payload: long });
 assert.ok(encrypted.body.length > 4096);
 assert.equal((await decryptPush(encrypted.body, receiver)).toString(), long);
 await assert.rejects(push.encryptPayload({
  subscription: { endpoint: 'https://push.example.test/x', keys: {} },
  payload: 'hi',
 }), /p256dh/);
});

// ---------------------------------------------------------------- transport --
async function makeTransport(fetchImpl, extra) {
 const keys = await makeVapidKeys();
 let now = NOW;
 const transport = push.createPushTransport({
  env: { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey,
   VAPID_SUBJECT: 'mailto:owner@cafe-atlas.test' },
  fetch: fetchImpl, now: () => now, random: () => 0.5, ...(extra || {}),
 });
 return { transport, keys, advance: (ms) => { now += ms; }, now: () => now };
}

test('transport: POSTs encrypted payload with VAPID auth to the endpoint', async () => {
 const receiver = await makeSubscription();
 const calls = [];
 const { transport } = await makeTransport(async (url, init) => {
  calls.push({ url, init });
  return { status: 201 };
 });
 const result = await transport.deliver(notification(), receiver.subscription);
 assert.deepEqual(
  { ok: result.ok, delivery: result.delivery, statusCode: result.statusCode },
  { ok: true, delivery: 'sent', statusCode: 201 });
 assert.equal(calls.length, 1);
 assert.equal(calls[0].url, receiver.subscription.endpoint);
 assert.equal(calls[0].init.method, 'POST');
 assert.equal(calls[0].init.headers['content-encoding'], 'aes128gcm');
 assert.match(calls[0].init.headers.authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
 assert.equal(calls[0].init.headers.urgency, 'normal');
 const plain = JSON.parse((await decryptPush(calls[0].init.body, receiver)).toString());
 assert.equal(plain.title, 'Order ready');
 const rows = transport.log.entries();
 assert.equal(rows.length, 1);
 assert.equal(rows[0].status, 'delivered');
 assert.ok(!JSON.stringify(rows).includes('secret-token-123'));
});

test('transport: failed push is retried with backoff and logged, then lands', async () => {
 const receiver = await makeSubscription();
 let calls = 0;
 const { transport, advance } = await makeTransport(async () => {
  calls += 1;
  return { status: calls === 1 ? 500 : 201 };
 });
 const note = notification('order-late');
 const first = await transport.deliver(note, receiver.subscription);
 assert.equal(first.ok, false);
 assert.equal(first.delivery, 'failed');
 assert.equal(first.reason, 'retry-scheduled');
 // attempt 1 -> 1000ms + jitter floor(0.5 * 250) with the injected random.
 assert.equal(first.retryAtMs, NOW + 1125);
 assert.equal(transport.queue.size(), 1);
 let rows = transport.log.entries();
 assert.equal(rows.length, 1);
 assert.equal(rows[0].status, 'failed');
 assert.equal(rows[0].statusCode, 500);
 assert.equal(rows[0].retryAtMs, NOW + 1125);
 // Not due yet: draining early sends nothing.
 assert.deepEqual(await transport.processRetries(NOW + 1000), []);
 assert.equal(calls, 1);
 advance(1125);
 const retried = await transport.processRetries();
 assert.equal(calls, 2);
 assert.equal(retried[0].delivery, 'sent');
 assert.equal(retried[0].attempt, 2);
 assert.equal(transport.queue.size(), 0);
 rows = transport.log.entries();
 assert.deepEqual(rows.map((row) => row.status), ['failed', 'delivered']);
 assert.deepEqual(rows.map((row) => row.attempt), [1, 2]);
});

test('transport: network failure retries; exhaustion dead-letters', async () => {
 const receiver = await makeSubscription();
 const { transport, advance } = await makeTransport(
  async () => { throw new Error('socket reset'); }, { maxAttempts: 2 });
 const first = await transport.deliver(notification(), receiver.subscription);
 assert.equal(first.reason, 'retry-scheduled');
 assert.equal(first.statusCode, null);
 advance(60 * 1000);
 const [second] = await transport.processRetries();
 assert.equal(second.reason, 'retries-exhausted');
 assert.equal(transport.queue.size(), 0);
 assert.equal(transport.queue.dead().length, 1);
 assert.deepEqual(transport.log.entries().map((row) => row.reason),
  ['retry-scheduled', 'retries-exhausted']);
});

test('transport: guest ready-off suppressed without touching the network', async () => {
 const receiver = await makeSubscription();
 let calls = 0;
 const { transport } = await makeTransport(async () => { calls += 1; return { status: 201 }; });
 const result = await transport.deliver(notification(), receiver.subscription,
  { guestPrefs: { ready: false }, restaurantPrefs: { ready: true } });
 assert.equal(result.delivery, 'suppressed');
 assert.equal(result.reason, 'guest-preference-off');
 assert.equal(calls, 0);
 assert.equal(transport.log.entries()[0].status, 'suppressed');
});

test('transport: late escalation is delivered inside quiet hours, ready is not', async () => {
 const receiver = await makeSubscription();
 const calls = [];
 const { transport } = await makeTransport(async (url, init) => {
  calls.push(init);
  return { status: 201 };
 });
 const quiet = { quietHours: { start: '22:00', end: '07:00' },
  nowMs: Date.UTC(2026, 11, 18, 23, 30) };
 const ready = await transport.deliver(notification(), receiver.subscription, quiet);
 assert.equal(ready.delivery, 'suppressed');
 assert.equal(ready.reason, 'quiet-hours');
 const late = await transport.deliver(
  notification('order-late'), receiver.subscription, quiet);
 assert.equal(late.delivery, 'sent');
 assert.equal(late.reason, 'late-escalation');
 assert.equal(calls.length, 1, 'only the late push left the building');
 assert.equal(calls[0].headers.urgency, 'high');
});

test('transport: 410 means gone (no retry), unconfigured means honest none', async () => {
 const receiver = await makeSubscription();
 const { transport } = await makeTransport(async () => ({ status: 410 }));
 const gone = await transport.deliver(notification(), receiver.subscription);
 assert.equal(gone.reason, 'subscription-gone');
 assert.equal(gone.gone, true);
 assert.equal(transport.queue.size(), 0);

 let calls = 0;
 const bare = push.createPushTransport({
  env: {}, fetch: async () => { calls += 1; return { status: 201 }; },
  now: () => NOW });
 assert.equal(bare.configured, false);
 const none = await bare.deliver(notification(), receiver.subscription);
 assert.deepEqual({ ok: none.ok, delivery: none.delivery, reason: none.reason },
  { ok: false, delivery: 'none', reason: 'not-configured' });
 assert.equal(calls, 0);
 assert.equal(bare.log.entries()[0].reason, 'not-configured');
});

test('UMD: module also lands on the global like notify.js', () => {
 assert.equal(globalThis.MenuPlatformPush, push);
 for (const name of ['normalizePreferences', 'shouldDeliver', 'createRetryQueue',
  'dueRetries', 'backoffMs', 'createDeliveryLog', 'deliveryLogRecord',
  'vapidAuthorization', 'encryptPayload', 'createPushTransport']) {
  assert.equal(typeof push[name], 'function', name + ' exported');
 }
});
