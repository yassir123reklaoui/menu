// Round 7: the order tracking link — a snapshot of one order in a fragment,
// checksummed like a share link, with the timeline the guest reads.
const test = require('node:test');
const assert = require('node:assert/strict');
const tracking = require('../js/tracking.js');
const hours = require('../js/hours.js');

const TZ = 'Africa/Casablanca';
const T0 = hours.localToUtc(TZ, 2026, 12, 18, 12, 30);
const RESTAURANT = { name: { en: 'Café Atlas', ar: 'مقهى الأطلس' }, currency: 'MAD' };
const order = (extra) => ({
  id: 'o1', atMs: T0, table: '7', currency: 'MAD', totalMinor: 12350, status: 'sent',
  statusHistory: [{ status: 'new', atMs: T0 }, { status: 'preparing', atMs: T0 + 4 * 60000 },
   { status: 'ready', atMs: T0 + 11 * 60000 }],
  lines: [{ qty: 2, name: 'Tagine' }, { qty: 1, name: 'Mint Tea' }],
  ...extra,
});

test('a snapshot keeps the figures the guest needs and nothing else', () => {
  const snap = tracking.snapshot(order(), RESTAURANT);
  assert.equal(snap.v, tracking.VERSION);
  assert.equal(snap.m, 12350);
  assert.equal(snap.b, '7');
  assert.equal(snap.c, 'MAD');
  assert.equal(snap.n, 'Café Atlas');
  assert.deepEqual(snap.l, [[2, 'Tagine'], [1, 'Mint Tea']]);
  assert.equal(snap.h.length, 3);
  assert.equal(snap.i, 'o1');
  assert.equal(tracking.validSnapshot(snap), true);
});

test('round trip: encode then decode returns the same snapshot', async () => {
  const encoded = await tracking.encode(order(), RESTAURANT);
  assert.equal(encoded.ok, true);
  assert.match(encoded.fragment, /^[ZJ][A-Za-z0-9_-]+$/);
  assert.ok(encoded.length < tracking.MAX_LINK);
  const decoded = await tracking.decode(encoded.fragment);
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.snapshot, tracking.snapshot(order(), RESTAURANT));
});

test('one changed character is refused, not half-read', async () => {
  const encoded = await tracking.encode(order(), RESTAURANT);
  const middle = Math.floor(encoded.fragment.length / 2);
  const swapped = encoded.fragment.slice(0, middle) +
   (encoded.fragment[middle] === 'A' ? 'B' : 'A') + encoded.fragment.slice(middle + 1);
  const decoded = await tracking.decode(swapped);
  assert.equal(decoded.ok, false);
  assert.equal(decoded.error, 'tampered');
});

test('a link that is not a tracking payload is refused with a reason', async () => {
  assert.equal((await tracking.decode('')).ok, false);
  assert.equal((await tracking.decode('hello')).ok, false);
  assert.equal((await tracking.decode('J***')).ok, false);
  const long = await tracking.decode('J' + 'A'.repeat(tracking.MAX_LINK));
  assert.equal(long.error, 'too-long');
  const notASnapshot = await require('../js/share.js').packText('{"nope":1}');
  assert.equal((await tracking.decode(notASnapshot.fragment)).ok, false, 'valid envelope, wrong payload');
});

test('a snapshot for another currency can be refused by the caller', async () => {
  const encoded = await tracking.encode(order(), RESTAURANT);
  const strict = await tracking.decode(encoded.fragment, (snap) => snap.c === 'EUR');
  assert.equal(strict.ok, false);
  assert.equal(strict.error, 'invalid');
});

test('the timeline marks reached steps and the current one', () => {
  const steps = tracking.timeline(tracking.snapshot(order(), RESTAURANT));
  assert.deepEqual(steps.map((step) => step.status), ['new', 'preparing', 'ready', 'served']);
  assert.deepEqual(steps.map((step) => step.reached), [true, true, true, false]);
  assert.deepEqual(steps.map((step) => step.current), [false, false, true, false]);
  assert.equal(steps[2].atMs, T0 + 11 * 60000);
  assert.equal(steps[3].atMs, null);
});

test('an order with no history reads as New at its placed time', () => {
  const snap = tracking.snapshot(order({ statusHistory: [] }), RESTAURANT);
  assert.deepEqual(snap.h, [['new', T0]]);
  const steps = tracking.timeline(snap);
  assert.equal(steps[0].current, true);
  assert.equal(tracking.currentStatus(snap), 'new');
});

test('elapsed minutes count to the reached step, or to now', () => {
  const snap = tracking.snapshot(order(), RESTAURANT);
  assert.equal(tracking.elapsedMinutes(snap, 'ready', T0 + 30 * 60000), 11);
  assert.equal(tracking.elapsedMinutes(snap, 'served', T0 + 30 * 60000), 30);
  assert.equal(tracking.elapsedMinutes(snap, 'served', null), null);
});

test('the link builder and hash reader agree with the share link shape', async () => {
  const encoded = await tracking.encode(order(), RESTAURANT);
  const link = tracking.link('https://example.test/menu/index.html#m=old', encoded.fragment);
  assert.equal(link, 'https://example.test/menu/index.html#t=' + encoded.fragment);
  assert.equal(tracking.readHash(new URL(link).hash), encoded.fragment);
  assert.equal(tracking.readHash('#m=abc'), '', 'a menu link is not a tracking link');
  assert.equal(tracking.readHash(''), '');
});

test('a queued order says so in the snapshot', () => {
  const snap = tracking.snapshot(order({ status: 'queued' }), RESTAURANT);
  assert.equal(snap.s, 'queued');
  assert.equal(tracking.snapshot(order(), RESTAURANT).s, 'sent');
});
