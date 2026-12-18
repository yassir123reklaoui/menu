const test = require('node:test');
const assert = require('node:assert/strict');
const hours = require('../js/hours.js');

// A fixed-offset zone keeps these expectations independent of the tz database
// version shipped with node. Africa/Casablanca is checked separately, without
// hardcoding its offset.
const TZ = 'Asia/Tokyo'; // UTC+9, no DST

test('parseTime accepts HH:MM and rejects junk', () => {
  assert.equal(hours.parseTime('18:00'), 1080);
  assert.equal(hours.parseTime('2:05'), 125);
  assert.equal(hours.parseTime('9am'), null);
  assert.equal(hours.parseTime('24:30'), null);
  assert.equal(hours.formatMinutes(1500), '01:00');
});

test('a normal range is open between its bounds only', () => {
  const h = { mon: [['11:30', '15:00']] };
  assert.equal(hours.isOpenAt(h, 'mon', 11 * 60 + 29).open, false);
  assert.equal(hours.isOpenAt(h, 'mon', 11 * 60 + 30).open, true);
  assert.equal(hours.isOpenAt(h, 'mon', 14 * 60 + 59).open, true);
  assert.equal(hours.isOpenAt(h, 'mon', 15 * 60).open, false);
});

test('a past-midnight range is open at 01:00 and closed at 03:00', () => {
  const h = { mon: [['18:00', '02:00']] };
  assert.equal(hours.isOpenAt(h, 'mon', 18 * 60).open, true);
  assert.equal(hours.isOpenAt(h, 'mon', 23 * 60 + 59).open, true);
  assert.equal(hours.isOpenAt(h, 'tue', 60).open, true, '01:00 next day is still open');
  assert.equal(hours.isOpenAt(h, 'tue', 60).closesAtMinute, 120);
  assert.equal(hours.isOpenAt(h, 'tue', 3 * 60).open, false);
});

test('split shifts close between services', () => {
  const h = { mon: [['11:30', '15:00'], ['18:00', '02:00']] };
  assert.equal(hours.isOpenAt(h, 'mon', 16 * 60).open, false);
  assert.equal(hours.isOpenAt(h, 'mon', 19 * 60).open, true);
});

test('a closed day reports the next opening time', () => {
  const h = { mon: [], tue: [['11:30', '15:00']] };
  const now = Date.parse('2026-12-21T00:00:00Z'); // Monday 09:00 in Tokyo
  assert.equal(hours.localParts(TZ, now).dayKey, 'mon');
  const state = hours.status(h, now, TZ);
  assert.equal(state.open, false);
  assert.equal(state.nextOpenMs, Date.parse('2026-12-22T02:30:00Z')); // Tuesday 11:30 local
});

test('open past midnight, expressed in the restaurant timezone', () => {
  const h = { thu: [['18:00', '02:00']] };
  const now = Date.parse('2026-12-17T14:00:00Z'); // Thursday 23:00 in Tokyo
  const local = hours.localParts(TZ, now);
  assert.equal(local.dayKey, 'thu');
  assert.equal(local.minutes, 23 * 60);
  const state = hours.status(h, now, TZ);
  assert.equal(state.open, true);
  assert.equal(state.closesAtMs, Date.parse('2026-12-17T17:00:00Z')); // Friday 02:00 local
});

test('the previous evening shift covers the small hours of the next day', () => {
  const h = { wed: [['18:00', '02:00']] };
  const now = Date.parse('2026-12-16T16:00:00Z'); // Thursday 01:00 in Tokyo
  const local = hours.localParts(TZ, now);
  assert.equal(local.dayKey, 'thu');
  assert.equal(local.minutes, 60);
  const state = hours.status(h, now, TZ);
  assert.equal(state.open, true);
  assert.equal(state.closesAtMs, Date.parse('2026-12-16T17:00:00Z')); // Thursday 02:00 local
});

test('a timezone changes the answer for the same instant', () => {
  const h = { fri: [['11:30', '15:00']] };
  const now = Date.parse('2026-12-18T12:00:00Z');
  assert.equal(hours.status(h, now, 'UTC').open, true);   // Friday 12:00 UTC
  assert.equal(hours.status(h, now, TZ).open, false);     // Friday 20:00 Tokyo
  assert.equal(hours.status(h, now, 'Africa/Cairo').open, true); // Friday 13:00 Cairo
});

test('Africa/Casablanca is handled from the tz database, not a hardcoded offset', () => {
  const now = Date.parse('2026-12-18T11:00:00Z');
  const tz = 'Africa/Casablanca';
  const local = hours.localParts(tz, now);
  const offset = hours.offsetMinutes(tz, now);
  // Whatever the current rule is, the local wall clock must follow it.
  const expectedMinutes = ((now / 60000 + offset) % 1440 + 1440) % 1440;
  assert.equal(local.minutes, expectedMinutes);
  // 11:00-15:00 local is open at that instant only if the local hour is inside it.
  const h = { [local.dayKey]: [['11:00', '15:00']] };
  assert.equal(hours.status(h, now, tz).open, expectedMinutes >= 660 && expectedMinutes < 900);
});

test('no schedule at all means always open', () => {
  const state = hours.status({}, Date.parse('2026-12-18T03:00:00Z'), TZ);
  assert.equal(state.open, true);
  assert.equal(state.hasSchedule, false);
});

test('slots stay inside opening hours and respect the lead time', () => {
  const h = { fri: [['11:30', '15:00']], sat: [['18:00', '02:00']] };
  const now = Date.parse('2026-12-18T02:00:00Z'); // Friday 11:00 local
  const list = hours.slots(h, now, TZ, { stepMinutes: 30, days: 2, leadMinutes: 45 });
  assert.ok(list.length > 0);
  for (const slot of list) {
    const local = hours.localParts(TZ, slot.atMs);
    assert.equal(hours.isOpenAt(h, local.dayKey, local.minutes).open, true, 'slot inside opening hours');
    assert.ok(slot.atMs >= now + 45 * 60000, 'slot respects the lead time');
  }
  assert.equal(hours.formatTime(TZ, list[0].atMs, 'en'), '12:00');
  assert.ok(list.some((s) => hours.localParts(TZ, s.atMs).dayKey === 'sat'), 'next day included');
});

test('a schedule with no range yields no slots', () => {
  assert.deepEqual(hours.slots({}, Date.now(), TZ, {}), []);
});

test('localized time formatting keeps Latin digits in Arabic', () => {
  const ms = Date.parse('2026-12-18T10:30:00Z'); // 19:30 in Tokyo
  assert.equal(hours.formatTime(TZ, ms, 'en'), '19:30');
  assert.equal(hours.formatTime(TZ, ms, 'ar'), '19:30');
  assert.ok(!/[\u0660-\u0669]/.test(hours.formatDayTime(TZ, ms, 'ar')));
});
