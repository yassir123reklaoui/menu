// Round 25, task 2: the waitlist at the door, measured against real tables.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const waitlist = require('../js/waitlist.js');
const tables = require('../js/tables.js');
const i18n = require('../js/i18n.js');

const floor = () => tables.clean([{ label: '1', seats: 4 }, { label: '2', seats: 2, state: 'seated', partySize: 2 },
 { label: '3', seats: 6, state: 'reserved' }]);

test('round25 waitlist: parties queue in order, and a booked party goes first', () => {
  let list = waitlist.add([], { name: 'Sara', partySize: 3, atMs: 1000 }).list;
  list = waitlist.add(list, { name: 'Omar', partySize: 2, atMs: 2000 }).list;
  list = waitlist.add(list, { name: 'Lina', partySize: 4, atMs: 3000, priority: true }).list;
  assert.deepEqual(waitlist.queue(list).map((row) => row.name), ['Lina', 'Sara', 'Omar']);
  assert.equal(waitlist.add(list, { name: '  ', partySize: 2 }).reason, 'no-name');
  assert.equal(waitlist.clean([{ id: 'x', name: 'A', partySize: 2, state: 'waiting' }]).length, 0, 'no time, no party');
});

test('round25 waitlist: the quote is arithmetic on free tables, never a promise', () => {
  const free = waitlist.quote([], tables, floor(), { partySize: 3, turnMinutes: 45 });
  assert.equal(free.ok, true);
  assert.equal(free.waitMinutes, 0, 'table 1 seats three and is free');
  assert.deepEqual(free.freeTables, ['1']);
  let list = waitlist.add([], { name: 'A', partySize: 3, atMs: 1000 }).list;
  list = waitlist.add(list, { name: 'B', partySize: 3, atMs: 2000 }).list;
  const none = waitlist.quote(list, tables, tables.clean([{ label: '9', seats: 4, state: 'seated', partySize: 2 }]),
   { partySize: 3, turnMinutes: 30 });
  assert.equal(none.waitMinutes, 60, 'two parties ahead, one fitting table, 30 minutes a turn');
  assert.equal(none.ahead, 2);
  const huge = waitlist.quote([], tables, floor(), { partySize: 12 });
  assert.equal(huge.fits, false, 'no table fits twelve, and the quote says so');
});

test('round25 waitlist: only legal moves, and seating needs a table', () => {
  let list = waitlist.add([], { name: 'Sara', partySize: 2, atMs: 1000 }).list;
  const id = list[0].id;
  assert.equal(waitlist.move(list, id, 'seated').reason, 'no-table');
  const called = waitlist.move(list, id, 'called', { atMs: 2000 });
  assert.equal(called.ok, true);
  assert.equal(called.list[0].calledAtMs, 2000);
  const seated = waitlist.move(called.list, id, 'seated', { tableId: '2', atMs: 3000 });
  assert.equal(seated.ok, true);
  assert.equal(seated.list[0].seatedAtMs, 3000);
  assert.equal(waitlist.move(seated.list, id, 'called').reason, 'illegal', 'a seated party does not go back to called');
  assert.equal(waitlist.move(list, 'nope', 'called').reason, 'missing');
});

test('round25 waitlist: the day adds up, including the wait still standing', () => {
  let list = waitlist.add([], { name: 'Sara', partySize: 2, atMs: 0 }).list;
  list = waitlist.add(list, { name: 'Omar', partySize: 4, atMs: 30 * 60000 }).list;
  list = waitlist.move(list, list[0].id, 'seated', { tableId: '1', atMs: 15 * 60000 }).list;
  list = waitlist.move(list, list[1].id, 'no-show', { atMs: 60 * 60000 }).list;
  const stats = waitlist.stats(list, 90 * 60000);
  assert.equal(stats.seated, 1);
  assert.equal(stats.noShow, 1);
  assert.equal(stats.averageWaitMinutes, 15, 'fifteen minutes from the door to the table');
  assert.equal(stats.waiting, 0);
});

test('round25 waitlist: the door is in the console, in four languages', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'admin.js'), 'utf8');
  assert.match(src, /MenuWaitlist\.add\(/);
  assert.match(src, /MenuWaitlist\.quote\(/);
  const keys = Object.keys(i18n.STRINGS.en).filter((k) => k.startsWith('admin.r25.wait'));
  assert.ok(keys.length >= 8, 'the waitlist has its strings, found ' + keys.length);
  for (const key of keys) {
    const en = i18n.STRINGS.en[key];
    const ph = (en.match(/\{\w+\}/g) || []).sort().join(',');
    for (const lang of ['ar', 'fr', 'es']) {
      const value = i18n.STRINGS[lang][key];
      assert.equal(typeof value, 'string', lang + ' has ' + key);
      assert.equal((value.match(/\{\w+\}/g) || []).sort().join(','), ph, lang + ' keeps the placeholders in ' + key);
    }
  }
});
