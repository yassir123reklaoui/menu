// Round 5: holiday closures, special hours, and the order slots that must
// respect both. All times are wall-clock in the restaurant timezone.
const test = require('node:test');
const assert = require('node:assert/strict');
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
const at = (y, m, d, hh, mm) => hours.localToUtc(TZ, y, m, d, hh, mm);
const local = (ms) => {
  const p = hours.localParts(TZ, ms);
  return p.dayKey + ' ' + hours.formatMinutes(p.minutes);
};
function restaurant(extra) {
  return { timezone: TZ, hours: WEEK, closures: [], specialHours: {}, ...(extra || {}) };
}

test('the acceptance closure: 24–26 December closes the restaurant and reopens on the 27th', () => {
  const r = restaurant({ closures: [{ id: 'x', from: '2026-12-24', to: '2026-12-26', reason: { en: 'Annual break' } }] });
  const state = closures.status(r, at(2026, 12, 25, 12, 0), TZ);
  assert.equal(state.open, false);
  assert.equal(state.closedReason.en, 'Annual break');
  assert.equal(state.reopensDayKey, '2026-12-27');
  assert.equal(local(state.nextOpenMs), 'sun 11:30', 'the first opening after the closure');
  const slots = closures.slots(r, at(2026, 12, 25, 12, 0), TZ, { stepMinutes: 30, days: 7, leadMinutes: 0, limit: 3 });
  assert.deepEqual(slots.map((slot) => local(slot.atMs)), ['sun 11:30', 'sun 12:00', 'sun 12:30']);
});

test('the closure is inclusive on both ends and the day before is open', () => {
  const r = restaurant({ closures: [{ id: 'x', from: '2026-12-24', to: '2026-12-26', reason: { en: 'Break' } }] });
  assert.equal(closures.status(r, at(2026, 12, 23, 12, 0), TZ).open, true);
  assert.equal(closures.status(r, at(2026, 12, 24, 12, 0), TZ).open, false);
  assert.equal(closures.status(r, at(2026, 12, 26, 12, 0), TZ).open, false);
  assert.equal(closures.status(r, at(2026, 12, 27, 12, 0), TZ).open, true);
});

test('a closure spanning a month boundary closes every day inside it', () => {
  const r = restaurant({ closures: [{ id: 'x', from: '2026-01-30', to: '2026-02-02', reason: { en: 'Break' } }] });
  for (const day of ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02']) {
    const [y, m, d] = day.split('-').map(Number);
    assert.equal(closures.status(r, at(y, m, d, 12, 0), TZ).open, false, day);
  }
  // 2026-02-03 is a Tuesday, so the restaurant opens at 11:30.
  const after = closures.status(r, at(2026, 2, 3, 9, 0), TZ);
  assert.equal(after.open, false);
  assert.equal(after.reopensDayKey, '2026-02-03');
  assert.equal(local(after.nextOpenMs), 'tue 11:30');
});

test('special hours open a normally closed day for exactly those hours', () => {
  const r = restaurant({ specialHours: { '2026-12-21': [['10:00', '14:00']] } }); // a Monday
  assert.equal(closures.status(r, at(2026, 12, 21, 9, 59), TZ).open, false);
  assert.equal(closures.status(r, at(2026, 12, 21, 10, 0), TZ).open, true);
  assert.equal(closures.status(r, at(2026, 12, 21, 13, 59), TZ).open, true);
  assert.equal(closures.status(r, at(2026, 12, 21, 14, 0), TZ).open, false);
  const slots = closures.slots(r, at(2026, 12, 21, 9, 0), TZ, { stepMinutes: 30, days: 1, leadMinutes: 0, limit: 20 });
  assert.deepEqual(slots.map((slot) => hours.formatMinutes(hours.localParts(TZ, slot.atMs).minutes)),
   ['10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30']);
  // The Tuesday after is back to the weekly hours.
  assert.equal(closures.status(r, at(2026, 12, 22, 12, 0), TZ).open, true);
});

test('special hours replace the week for that day, and an empty list closes it', () => {
  const r = restaurant({ specialHours: { '2026-12-22': [] } }); // a Tuesday, normally open
  assert.equal(closures.status(r, at(2026, 12, 22, 12, 0), TZ).open, false);
  assert.equal(closures.status(r, at(2026, 12, 22, 19, 0), TZ).open, false);
  assert.equal(closures.slots(r, at(2026, 12, 22, 9, 0), TZ, { stepMinutes: 30, days: 1, leadMinutes: 0, limit: 5 }).length, 0);
});

test('special hours past midnight run into the next morning', () => {
  const r = restaurant({ specialHours: { '2026-12-21': [['22:00', '02:00']] } });
  assert.equal(closures.status(r, at(2026, 12, 21, 23, 0), TZ).open, true);
  assert.equal(closures.status(r, at(2026, 12, 22, 1, 0), TZ).open, true, 'the tail belongs to the special hours');
  assert.equal(closures.status(r, at(2026, 12, 22, 2, 0), TZ).open, false);
  const slots = closures.slots(r, at(2026, 12, 21, 23, 0), TZ, { stepMinutes: 30, days: 2, leadMinutes: 0, limit: 6 });
  assert.deepEqual(slots.map((slot) => local(slot.atMs)),
   ['mon 23:00', 'mon 23:30', 'tue 00:00', 'tue 00:30', 'tue 01:00', 'tue 01:30']);
});

test('a closure closes the whole calendar day, including the previous night\'s tail', () => {
  // Friday 18:00–02:00, Saturday closed for a holiday: at 01:00 Saturday the
  // restaurant is closed, because the closure owns the whole day.
  const r = { timezone: TZ, hours: { fri: [['18:00', '02:00']] }, closures: [{ id: 'x', from: '2026-12-19', to: '2026-12-19', reason: { en: 'Holiday' } }], specialHours: {} };
  assert.equal(closures.status(r, at(2026, 12, 18, 23, 0), TZ).open, true);
  assert.equal(closures.status(r, at(2026, 12, 19, 1, 0), TZ).open, false);
});

test('a closure overlapping a clock-change day is closed all day and slots skip it', () => {
  // 2026-03-22 is a 23-hour day in Africa/Casablanca (00:00 -> 01:00 local).
  const r = restaurant({ closures: [{ id: 'x', from: '2026-03-22', to: '2026-03-22', reason: { en: 'Holiday' } }] });
  assert.equal(closures.status(r, at(2026, 3, 22, 0, 30), TZ).open, false);
  assert.equal(closures.status(r, at(2026, 3, 22, 20, 0), TZ).open, false);
  const slots = closures.slots(r, at(2026, 3, 21, 20, 0), TZ, { stepMinutes: 30, days: 3, leadMinutes: 0, limit: 200 });
  const inside = slots.filter((slot) => hours.localParts(TZ, slot.atMs).dayKey === '2026-03-22');
  assert.equal(inside.length, 0, 'no slot lands inside the closure');
});

test('slots never repeat an instant, even across a clock change', () => {
  const allDay = {};
  for (const day of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) allDay[day] = [['00:00', '24:00']];
  const r = { timezone: TZ, hours: allDay, closures: [], specialHours: {} };
  const slots = closures.slots(r, at(2026, 3, 21, 20, 0), TZ, { stepMinutes: 60, days: 3, leadMinutes: 0, limit: 200 });
  const seen = new Set();
  for (const slot of slots) {
   assert.equal(seen.has(slot.atMs), false, 'duplicate instant ' + new Date(slot.atMs).toISOString());
   seen.add(slot.atMs);
  }
  for (let i = 1; i < slots.length; i += 1) assert.ok(slots[i].atMs > slots[i - 1].atMs, 'ascending');
});

test('a past-midnight window still offers its tail while it runs', () => {
  const r = { timezone: TZ, hours: { fri: [['18:00', '02:00']], sat: [['11:30', '16:00']] }, closures: [], specialHours: {} };
  const state = closures.status(r, at(2026, 12, 19, 1, 0), TZ);
  assert.equal(state.open, true);
  const slots = closures.slots(r, at(2026, 12, 19, 1, 0), TZ, { stepMinutes: 30, days: 2, leadMinutes: 0, limit: 3 });
  assert.deepEqual(slots.map((slot) => local(slot.atMs)), ['sat 01:00', 'sat 01:30', 'sat 11:30']);
});

test('a restaurant with no hours at all is always open, but a closure still closes it', () => {
  const open = { timezone: TZ, hours: {}, closures: [], specialHours: {} };
  assert.equal(closures.status(open, at(2026, 12, 25, 3, 0), TZ).open, true);
  assert.equal(closures.status(open, at(2026, 12, 25, 3, 0), TZ).hasSchedule, false);
  const closed = { ...open, closures: [{ id: 'x', from: '2026-12-25', to: '2026-12-25', reason: { en: 'Eid' } }] };
  assert.equal(closures.status(closed, at(2026, 12, 25, 3, 0), TZ).open, false);
});

test('closures and special hours are validated', () => {
  const good = restaurant({
   closures: [{ id: 'a', from: '2026-12-24', to: '2026-12-26', reason: { en: 'Break', ar: 'عطلة' } }],
   specialHours: { '2026-12-31': [['18:00', '02:00']] },
  });
  assert.deepEqual(closures.problems(good), []);
  const bad = restaurant({
   closures: [
    { id: 'a', from: '2026-02-31', to: '2026-03-02', reason: { en: 'x' } },
    { id: 'a', from: '2026-12-10', to: '2026-12-01', reason: { en: 'x' } },
    { id: 'b', from: '2026-12-20', to: '2026-12-24', reason: { en: 'x' } },
    { id: 'c', from: '2026-12-23', to: '2026-12-25', reason: { en: 'x' } },
   ],
   specialHours: { '2026-12-31': [['18:00', '18:00']], 'tomorrow': [['10:00', '11:00']] },
  });
  const messages = closures.problems(bad).join('\n');
  assert.match(messages, /from: must be a date/);
  assert.match(messages, /"from" is after "to"/);
  assert.match(messages, /duplicate closure id/);
  assert.match(messages, /overlaps/);
  assert.match(messages, /starts and ends at the same time/);
  assert.match(messages, /key must be a date/);
});

test('dayKey and rangesOn report the resolved day', () => {
  const r = restaurant({ closures: [{ id: 'x', from: '2026-12-25', to: '2026-12-25', reason: { en: 'Eid' } }] });
  assert.equal(closures.dayKey(at(2026, 12, 25, 12, 0), TZ), '2026-12-25');
  const day = closures.rangesOn(r, { year: 2026, month: 12, day: 25 });
  assert.equal(day.closed, true);
  assert.equal(day.closure.id, 'x');
  const monday = closures.rangesOn(restaurant(), { year: 2026, month: 12, day: 21 });
  assert.equal(monday.closed, true, 'Monday is closed in the week');
  assert.equal(monday.closure, null);
});
