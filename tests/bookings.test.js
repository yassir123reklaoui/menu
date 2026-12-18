// Round 6: table bookings — slots through the closures resolver, validation,
// the WhatsApp request text and the local booking log.
const test = require('node:test');
const assert = require('node:assert/strict');

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => { storage.set(k, String(v)); },
  removeItem: (k) => { storage.delete(k); },
};
function freshBookings() {
  for (const m of ['bookings', 'store']) delete require.cache[require.resolve('../js/' + m + '.js')];
  return require('../js/bookings.js');
}
const bookings = freshBookings();
const closures = require('../js/closures.js');
const hours = require('../js/hours.js');

const TZ = 'Africa/Casablanca';
const WEEK = {
  mon: [],
  tue: [['11:30', '15:00'], ['18:00', '02:00']],
  wed: [['11:30', '15:00'], ['18:00', '02:00']],
  thu: [['11:30', '15:00'], ['18:00', '02:00']],
  fri: [['11:30', '15:00'], ['18:00', '02:00']],
  sat: [['11:30', '16:00'], ['18:00', '02:00']],
  sun: [['11:30', '16:00'], ['18:00', '02:00']],
};
const at = (y, m, d, hh, mm) => hours.localToUtc(TZ, y, m, d, hh || 0, mm || 0);
const stamp = (ms) => closures.dayKey(ms, TZ) + ' ' +
  hours.formatMinutes(hours.localParts(TZ, ms).minutes);
const stamps = (result) => result.slots.map((slot) => stamp(slot.atMs));
function restaurant(extra) {
  return { timezone: TZ, hours: WEEK, closures: [], specialHours: {}, ...(extra || {}) };
}
// Friday 18 Dec 2026, 09:00 local: the whole weekend is still bookable.
const NOW = at(2026, 12, 18, 9, 0);

test('special hours replace the week: only the special slots are offered', () => {
  // Sunday has no past-midnight range here, so Monday has no tail either.
  const r = restaurant({
    hours: { sun: [['11:30', '16:00']], mon: [['11:30', '15:00'], ['18:00', '23:00']] },
    specialHours: { '2026-12-21': [['10:00', '14:00']] },
  });
  const result = bookings.slotsFor(r, '2026-12-21', NOW, TZ);
  assert.equal(result.closed, false);
  assert.equal(result.special, true);
  assert.deepEqual(stamps(result), [
    '2026-12-21 10:00', '2026-12-21 10:30', '2026-12-21 11:00', '2026-12-21 11:30',
    '2026-12-21 12:00', '2026-12-21 12:30', '2026-12-21 13:00', '2026-12-21 13:30',
  ], 'last slot is the last step before the 14:00 close');
  const emptied = restaurant({ specialHours: { '2026-12-22': [] } });
  const closedDay = bookings.slotsFor(emptied, '2026-12-22', NOW, TZ);
  assert.equal(closedDay.closed, true, 'an empty special-hours list closes the date');
  assert.deepEqual(closedDay.slots, []);
});

test('a closure day offers nothing and carries the closure reason', () => {
  const reason = { en: 'Annual break', ar: 'عطلة' };
  const r = restaurant({ closures: [{ id: 'x', from: '2026-12-24', to: '2026-12-26', reason }] });
  const result = bookings.slotsFor(r, '2026-12-25', NOW, TZ);
  assert.deepEqual(result.slots, []);
  assert.equal(result.closed, true);
  assert.deepEqual(result.reason, reason);
  assert.equal(bookings.slotsFor(r, '2026-12-23', NOW, TZ).closed, false, 'the day before is open');
});

test('past-midnight ranges: evening on their date, tail in the next date\'s early hours', () => {
  const r = restaurant();
  const friday = stamps(bookings.slotsFor(r, '2026-12-18', NOW, TZ));
  assert.ok(friday.includes('2026-12-18 23:30'));
  assert.ok(friday.every((s) => s.startsWith('2026-12-18')), 'no slot spills into Saturday');
  const saturday = stamps(bookings.slotsFor(r, '2026-12-19', NOW, TZ));
  assert.deepEqual(saturday.slice(0, 5), [
    '2026-12-19 00:00', '2026-12-19 00:30', '2026-12-19 01:00',
    '2026-12-19 01:30', '2026-12-19 11:30',
  ], 'Friday\'s tail first, then Saturday lunch; 02:00 itself is closing, not a slot');
  // A closure on Saturday kills Friday night's tail: the closure owns the day.
  const closed = restaurant({ closures: [{ id: 'x', from: '2026-12-19', to: '2026-12-19', reason: 'Holiday' }] });
  assert.deepEqual(bookings.slotsFor(closed, '2026-12-19', NOW, TZ).slots, []);
});

test('past slots and slots inside the lead time are never offered', () => {
  const r = restaurant({ hours: { fri: [['11:30', '15:00']] } });
  const atEleven = at(2026, 12, 18, 11, 0);
  assert.equal(stamps(bookings.slotsFor(r, '2026-12-18', atEleven, TZ))[0],
    '2026-12-18 12:00', 'default 60-minute lead, boundary inclusive');
  assert.equal(stamps(bookings.slotsFor(r, '2026-12-18', atEleven, TZ, { leadMinutes: 0 }))[0],
    '2026-12-18 11:30');
  const late = bookings.slotsFor(r, '2026-12-18', at(2026, 12, 18, 14, 45), TZ, { leadMinutes: 0 });
  assert.deepEqual(late.slots, [], 'the last slot of the day has passed');
  assert.equal(late.closed, false, 'an open day with no slots left is not "closed"');
  const step = bookings.slotsFor(r, '2026-12-18', NOW, TZ, { stepMinutes: 15 });
  assert.deepEqual(stamps(step).slice(0, 3),
    ['2026-12-18 11:30', '2026-12-18 11:45', '2026-12-18 12:00']);
});

test('no schedule at all offers the documented 11:00-22:00 default day', () => {
  const open = { timezone: TZ, hours: {}, closures: [], specialHours: {} };
  const result = bookings.slotsFor(open, '2026-12-19', NOW, TZ);
  assert.equal(result.closed, false);
  assert.equal(result.slots.length, 22);
  assert.equal(stamps(result)[0], '2026-12-19 11:00');
  assert.equal(stamps(result)[21], '2026-12-19 21:30');
  const closed = { ...open, closures: [{ id: 'x', from: '2026-12-19', to: '2026-12-19', reason: 'Eid' }] };
  assert.equal(bookings.slotsFor(closed, '2026-12-19', NOW, TZ).closed, true,
    'a closure still closes an always-open restaurant');
  const emptied = { ...open, specialHours: { '2026-12-19': [] } };
  assert.equal(bookings.slotsFor(emptied, '2026-12-19', NOW, TZ).closed, true,
    'an explicit empty special-hours list still closes its date');
  const dayOff = bookings.slotsFor(restaurant({
    hours: { sun: [['11:30', '16:00']], mon: [] },
  }), '2026-12-21', NOW, TZ);
  assert.equal(dayOff.closed, true, 'a weekly day off in a scheduled week gets no default');
});

function validInput(extra) {
  const slot = bookings.slotsFor(restaurant(), '2026-12-19', NOW, TZ).slots
    .find((s) => stamp(s.atMs) === '2026-12-19 19:00');
  return {
    date: '2026-12-19', atMs: slot.atMs, party: 4,
    name: '  Sara   Benali ', phone: '+212 600 000 001', note: 'Window seat', ...(extra || {}),
  };
}
const codes = (result) => result.problems.map((p) => p.field + ':' + p.code);

test('validation accepts an offered slot and cleans the guest fields', () => {
  const result = bookings.validate(validInput(), restaurant(), NOW, TZ);
  assert.equal(result.ok, true);
  assert.deepEqual(result.problems, []);
  assert.equal(result.value.name, 'Sara Benali');
  assert.equal(result.value.party, 4);
});

test('validation rejects party, name, phone and note problems by field', () => {
  const r = restaurant();
  for (const party of [0, 21, 2.5, '4', undefined]) {
    assert.deepEqual(codes(bookings.validate(validInput({ party }), r, NOW, TZ)),
      ['party:party-range'], 'party ' + party);
  }
  assert.deepEqual(codes(bookings.validate(validInput({ name: '   ' }), r, NOW, TZ)),
    ['name:name-required']);
  assert.deepEqual(codes(bookings.validate(validInput({ name: 'x'.repeat(41) }), r, NOW, TZ)),
    ['name:name-too-long']);
  assert.deepEqual(codes(bookings.validate(validInput({ phone: '' }), r, NOW, TZ)),
    ['phone:phone-required'], 'a booking needs a phone, unlike a name-only order');
  assert.deepEqual(codes(bookings.validate(validInput({ phone: 'call me' }), r, NOW, TZ)),
    ['phone:phone-format']);
  assert.deepEqual(codes(bookings.validate(validInput({ phone: '123' }), r, NOW, TZ)),
    ['phone:phone-digits']);
  assert.deepEqual(codes(bookings.validate(validInput({ note: 'x'.repeat(201) }), r, NOW, TZ)),
    ['note:note-too-long']);
});

test('validation bounds the date to today..+90 days and the slot to the offer', () => {
  const r = restaurant();
  assert.deepEqual(codes(bookings.validate(validInput({ date: '2026-02-31' }), r, NOW, TZ)),
    ['date:date-invalid']);
  assert.deepEqual(codes(bookings.validate(validInput({ date: '2026-12-17' }), r, NOW, TZ)),
    ['date:date-range'], 'yesterday');
  assert.deepEqual(codes(bookings.validate(validInput({ date: '2027-03-19' }), r, NOW, TZ)),
    ['date:date-range'], '91 days ahead');
  const lastDay = bookings.slotsFor(r, '2027-03-18', NOW, TZ).slots[0];
  assert.equal(bookings.validate(
    validInput({ date: '2027-03-18', atMs: lastDay.atMs }), r, NOW, TZ).ok, true,
  'exactly 90 days ahead is allowed');
  const offGrid = validInput();
  offGrid.atMs += 15 * 60000;
  assert.deepEqual(codes(bookings.validate(offGrid, r, NOW, TZ)), ['slot:slot-unavailable']);
  const closed = restaurant({ closures: [{ id: 'x', from: '2026-12-19', to: '2026-12-19', reason: 'Eid' }] });
  assert.deepEqual(codes(bookings.validate(validInput(), closed, NOW, TZ)),
    ['slot:slot-unavailable'], 'a closure date has no offered slot to match');
  const tooSoon = bookings.slotsFor(r, '2026-12-18', NOW, TZ, { leadMinutes: 0 }).slots[0];
  assert.deepEqual(codes(bookings.validate(
    validInput({ date: '2026-12-18', atMs: tooSoon.atMs }), r, at(2026, 12, 18, 11, 0), TZ)),
  ['slot:slot-unavailable'], 'inside the default lead time');
});

test('makeBooking builds a pending record with cleaned fields', () => {
  const record = bookings.makeBooking({ ...validInput(), createdAtMs: NOW });
  assert.equal(record.status, 'pending');
  assert.equal(record.createdAtMs, NOW);
  assert.match(record.id, /^b/);
  assert.equal(record.name, 'Sara Benali');
  assert.equal(record.date, '2026-12-19');
  assert.equal(bookings.validBooking(record), true);
});

test('message carries date, time, party, name, phone and note in restaurant time', () => {
  const booking = bookings.makeBooking(validInput());
  const r = { timezone: TZ, name: { en: 'Café Atlas', fr: 'Café Atlas FR' } };
  const text = bookings.message(booking, r, 'en');
  assert.match(text, /Café Atlas/);
  assert.match(text, /Table booking request/);
  assert.match(text, /Date: Sat, Dec 19, 2026/);
  assert.match(text, /Time: 19:00/, 'restaurant timezone, not UTC');
  assert.match(text, /Party: 4/);
  assert.match(text, /Name: Sara Benali/);
  assert.match(text, /Phone: \+212 600 000 001/);
  assert.match(text, /Note: Window seat/);
  const noNote = bookings.message({ ...booking, note: '' }, r, 'en');
  assert.doesNotMatch(noNote, /Note:/);
});

test('message uses the translator and passed-in name, with English fallback', () => {
  const booking = bookings.makeBooking(validInput());
  const table = { 'booking.title': 'Réservation', 'booking.party': 'Personnes' };
  const t = (key) => table[key] || key; // like i18n.t: missing keys echo back
  const text = bookings.message(booking, { timezone: TZ }, 'fr', t,
    { restaurantName: 'Café Atlas FR' });
  assert.match(text, /Café Atlas FR/);
  assert.match(text, /Réservation/);
  assert.match(text, /Personnes: 4/);
  assert.match(text, /Name: Sara Benali/, 'untranslated labels fall back to English');
});

function storedInput(i) {
  return {
    id: 'b' + i, createdAtMs: NOW + i, date: '2026-12-19',
    atMs: at(2026, 12, 19, 19, 0) + i * 30 * 60000, party: 2,
    name: 'Guest ' + i, phone: '+212 600 000 00' + i, note: '',
  };
}

test('the log appends, prunes to the stored cap, and updates status', () => {
  storage.clear();
  const b = freshBookings();
  assert.deepEqual(b.loadLog(), { bookings: [], notice: null }, 'first run: no notice');
  assert.equal(b.setCap(3), 3);
  assert.equal(b.cap(), 3);
  for (let i = 1; i <= 5; i += 1) assert.equal(b.append(storedInput(i)).ok, true);
  const log = b.loadLog();
  assert.deepEqual(log.bookings.map((x) => x.id), ['b3', 'b4', 'b5'], 'oldest pruned first');
  assert.deepEqual(b.prune([1, 2, 3, 4], 2), [3, 4]);
  const updated = b.setStatus('b4', 'confirmed');
  assert.equal(updated.status, 'confirmed');
  assert.equal(b.loadLog().bookings.find((x) => x.id === 'b4').status, 'confirmed',
    'the change is persisted');
  assert.equal(b.setStatus('b4', 'maybe'), null);
  assert.equal(b.setStatus('nope', 'declined'), null);
  const refused = b.append({ ...storedInput(9), phone: '' });
  assert.equal(refused.ok, false, 'an unreadable record is refused, not saved');
  assert.equal(b.loadLog().bookings.length, 3, 'the log is not poisoned');
});

test('a corrupt, oversized or hand-deleted log is discarded with notice', () => {
  storage.clear();
  const b = freshBookings();
  b.append(storedInput(1));
  storage.delete('menu.v1.bookings'); // deleted by hand, marker remains
  assert.equal(b.loadLog().notice, 'discarded');
  assert.deepEqual(b.loadLog().bookings, []);
  storage.set('menu.v1.bookings', '{not json');
  assert.equal(b.loadLog().notice, 'discarded');
  storage.set('menu.v1.bookings',
    JSON.stringify({ schemaVersion: 1, value: { bookings: [{ nope: 1 }] } }));
  assert.equal(b.loadLog().notice, 'discarded');
  const big = { ...storedInput(2), status: 'pending', extra: 'y'.repeat(600000) };
  storage.set('menu.v1.bookings',
    JSON.stringify({ schemaVersion: 1, value: { bookings: [big] } }));
  assert.equal(b.loadLog().notice, 'discarded', 'oversized log discarded whole');
  b.append(storedInput(3));
  assert.equal(b.loadLog().notice, null, 'the log recovers after a discard');
  assert.equal(b.loadLog().bookings.length, 1);
});

test('upcoming groups today (earlier kept) and later days, sorted by slot', () => {
  const noon = at(2026, 12, 18, 12, 0);
  const mk = (id, ms, status) => ({
    id, createdAtMs: NOW, date: closures.dayKey(ms, TZ), atMs: ms,
    party: 2, name: id, phone: '+212600000001', note: '', status: status || 'pending',
  });
  const list = [
    mk('tomorrow', at(2026, 12, 19, 19, 0)),
    mk('yesterday', at(2026, 12, 17, 19, 0)),
    mk('tonight', at(2026, 12, 18, 19, 0)),
    mk('declined-tomorrow', at(2026, 12, 19, 12, 0), 'declined'),
    mk('earlier-today', at(2026, 12, 18, 11, 30)),
    mk('tail', at(2026, 12, 19, 0, 30)),
    { id: 'broken' },
  ];
  const grouped = bookings.upcoming(list, noon, TZ);
  assert.deepEqual(grouped.today.map((x) => x.id), ['earlier-today', 'tonight']);
  assert.deepEqual(grouped.upcoming.map((x) => x.id),
    ['tail', 'declined-tomorrow', 'tomorrow'],
    'past days dropped, declined kept with status, sorted by slot');
  assert.equal(list[0].id, 'tomorrow', 'the input array is not reordered');
});
