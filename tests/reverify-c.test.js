// Reverify subset C: bugs 48, 52, 54, 56, 72. Behavioral probes of the
// original failures (null delivery timestamps, duplicate/huge-fee drivers
// and zones, 1e21 delivery fee, 1e15 stock + negative history, phone
// booking with no date), not source regexes.
const test = require('node:test');
const assert = require('node:assert/strict');

const storage = new Map();
globalThis.localStorage = {
 getItem: (k) => (storage.has(k) ? storage.get(k) : null),
 setItem: (k, v) => { storage.set(k, String(v)); },
 removeItem: (k) => { storage.delete(k); },
};

const delivery = require('../js/delivery.js');
const guest = require('../js/guest.js');
const admin29 = require('../js/admin29.js');
const bookings = require('../js/bookings.js');
const hours = require('../js/hours.js');
const i18n = require('../js/i18n.js');

test('48: delivery null timestamps are "now", never the epoch', () => {
 const before = Date.now();
 for (const bad of [null, undefined, '', false, 0, -5, NaN, 'soon']) {
  const created = delivery.create({ atMs: bad });
  assert.ok(created.history[0].atMs >= before, 'create ' + String(bad));
  const moved = delivery.transition({ state: 'placed', history: [] }, 'preparing', bad);
  assert.equal(moved.ok, true);
  assert.ok(moved.delivery.history[0].atMs >= before, 'transition ' + String(bad));
  const rewound = delivery.rewind({ state: 'ready', history: [] }, 'preparing', bad);
  assert.equal(rewound.ok, true);
  assert.ok(rewound.delivery.history[0].atMs >= before, 'rewind ' + String(bad));
 }
 // A real timestamp is still kept exactly.
 assert.equal(delivery.create({ atMs: 123456 }).history[0].atMs, 123456);
 assert.equal(delivery.transition({ state: 'ready' }, 'picked-up', 5).delivery.history[0].atMs, 5);
});

test('52: duplicate drivers collapse, add refuses a repeat, delete removes', () => {
 const cleaned = delivery.cleanDrivers([
  { id: 'd1', name: 'Sara' },
  { id: 'd1', name: 'Sara again' },
  { id: 'd2', name: ' sara ' },
  { id: 'd3', name: 'Sara', phone: '0612345678' },
  { id: 'd4', name: 'Omar' },
 ]);
 assert.deepEqual(cleaned.map((d) => d.id), ['d1', 'd3', 'd4'],
  'same id and same name+phone dedupe; same name with a phone is a second person');

 let result = delivery.addDriver([], 'Sara', 'd1');
 assert.equal(result.ok, true);
 result = delivery.addDriver(result.drivers, ' sara ', 'd2');
 assert.equal(result.ok, false);
 assert.equal(result.reason, 'duplicate');
 assert.equal(result.drivers.length, 1, 'the repeat was not added');
 result = delivery.addDriver(result.drivers, 'Omar', 'd1');
 assert.equal(result.ok, true);
 assert.notEqual(result.driver.id, 'd1', 'a taken id is not reused');

 const removed = delivery.removeDriver(result.drivers, 'd1');
 assert.equal(removed.ok, true);
 assert.deepEqual(removed.drivers.map((d) => d.name), ['Omar']);
 assert.equal(delivery.removeDriver(removed.drivers, 'd1').ok, false, 'deleting twice is stated');

 // The delete/duplicate controls the card renders are translated.
 for (const lang of i18n.LOCALES) {
  assert.notEqual(i18n.t(lang, 'r24.deleteDriver'), 'r24.deleteDriver', lang);
  assert.notEqual(i18n.t(lang, 'r24.driverExists'), 'r24.driverExists', lang);
 }
});

test('52: a zone with a huge fee is refused, never quoted', () => {
 const huge = [{ id: 'z', maxKm: 10, feeMinor: 1e21, perKmMinor: 1e21 }];
 assert.deepEqual(delivery.cleanZones(huge), []);
 const quoted = delivery.quote(huge, 5, 10000);
 assert.equal(quoted.ok, false);
 assert.equal(quoted.feeMinor, undefined);
 // Base and per-km each within the ceiling can still sum past it.
 const summed = delivery.quote(
  [{ id: 'z', maxKm: 100, feeMinor: delivery.MAX_MINOR, perKmMinor: delivery.MAX_MINOR }], 50, 10000);
 assert.equal(summed.ok, false);
 assert.equal(summed.reason, 'fee-too-large');
 // A normal zone still quotes exactly as before.
 assert.equal(delivery.quote(
  [{ id: 'a', maxKm: 3, feeMinor: 1000, perKmMinor: 200, minOrderMinor: 4000 }], 2, 10000).feeMinor, 1200);
 assert.equal(delivery.create({ feeMinor: 1e21 }).feeMinor, 0);
});

test('54: a 1e21 restaurant delivery fee is not charged and is flagged', () => {
 const shop = { deliveryEnabled: true, deliveryFeeMinor: 1e21, deliveryFreeOverMinor: 1e21 };
 assert.deepEqual(guest.settings(shop), { enabled: true, feeMinor: 0, freeOverMinor: 0 });
 assert.equal(guest.feeFor(shop, { mode: 'delivery', discountedMinor: 5000 }).feeMinor, 0);
 assert.equal(guest.problems(shop).length, 2, 'both unsafe amounts are validation problems');
 // At the ceiling is still a (safe) fee; past it is not.
 assert.equal(guest.settings({ deliveryFeeMinor: guest.MAX_MINOR }).feeMinor, guest.MAX_MINOR);
 assert.equal(guest.settings({ deliveryFeeMinor: guest.MAX_MINOR + 1 }).feeMinor, 0);
 // The ordinary fee path is unchanged.
 assert.equal(guest.feeFor(
  { deliveryEnabled: true, deliveryFeeMinor: 1500, deliveryFreeOverMinor: 15000 },
  { mode: 'delivery', discountedMinor: 5000 }).feeMinor, 1500);
});

test('56: adjustStock refuses 1e15 and history never goes negative', () => {
 const items = [{ id: 'a', name: { en: 'A' }, stockQty: 2 }];
 for (const change of [{ set: 1e15 }, { delta: 1e15 }, { set: -5 },
  { set: admin29.MAX_STOCK + 1 }, { delta: admin29.MAX_STOCK }]) {
  const out = admin29.adjustStock(items, 'a', change, { atMs: 1000 });
  assert.equal(out.ok, false, JSON.stringify(change));
  assert.equal(out.entry, null);
  assert.equal(out.items[0].stockQty, 2, 'stock unchanged on refusal');
 }
 const ok = admin29.adjustStock(items, 'a', { set: admin29.MAX_STOCK }, { atMs: 1000 });
 assert.equal(ok.ok, true);
 assert.equal(ok.items[0].stockQty, admin29.MAX_STOCK);
 // Removing more than remains still floors at sold out, entry included.
 const floored = admin29.adjustStock(items, 'a', { delta: -5 }, { atMs: 1000 });
 assert.deepEqual([floored.entry.from, floored.entry.to, floored.entry.delta], [2, 0, -2]);
 // A corrupt negative stored count is not recorded as the "from".
 const corrupt = admin29.adjustStock([{ id: 'a', stockQty: -5 }], 'a', { delta: 1 }, { atMs: 1000 });
 assert.deepEqual([corrupt.entry.from, corrupt.entry.to], [0, 1]);

 const history = admin29.cleanHistory([
  { atMs: 1000, itemId: 'a', from: 2, to: -5, delta: -7 },
  { atMs: 1000, itemId: 'a', from: -5, to: 0, delta: 5 },
  { atMs: 1000, itemId: 'a', from: 0, to: 1e15, delta: 1e15 },
  { atMs: null, itemId: 'a', from: 0, to: 3, delta: 3 },
  { atMs: 1000, itemId: 'a', from: null, to: 4, delta: 4 },
 ], 100);
 assert.deepEqual(history.map((e) => e.to), [4], 'only the possible movement survives');
 const pushed = admin29.pushHistory([], { atMs: 1000, itemId: 'a', from: 0, to: -5, delta: -5 }, 100);
 assert.deepEqual(pushed, [], 'pushing a negative entry does not store it');
});

test('72: a phone booking with no date field lands confirmed in the log', () => {
 storage.clear();
 const tz = 'Africa/Casablanca';
 const atMs = hours.localToUtc(tz, 2026, 12, 24, 19, 30);
 // The exact payload shape the admin form sent when it always failed:
 // name/phone/party/atMs/note/profileId and no date.
 const result = bookings.append({
  name: 'Sara', phone: '0612345678', party: 2, atMs, note: '', profileId: 'main', tz,
 });
 assert.equal(result.ok, true);
 assert.equal(result.booking.date, '2026-12-24');
 const confirmed = bookings.setStatus(result.booking.id, 'confirmed');
 assert.equal(confirmed.status, 'confirmed');
 const log = bookings.loadLog();
 assert.equal(log.bookings.length, 1);
 assert.equal(log.bookings[0].date, '2026-12-24');
 assert.equal(log.bookings[0].status, 'confirmed');
 // And with the date the form now sends explicitly, same outcome.
 const explicit = bookings.append({
  name: 'Omar', phone: '0612345679', party: 4, atMs, date: '2026-12-24', tz, profileId: 'main',
 });
 assert.equal(explicit.ok, true);
 assert.equal(bookings.loadLog().bookings.length, 2);
});
