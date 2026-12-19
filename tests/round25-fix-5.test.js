// Round 25, defect 5 of the five Muse logged against round 23: phoneless orders stay strangers and a cancelled order is not spend
// Fails on the round-23 code, passes on the fix committed beside it.
const test = require('node:test');
const assert = require('node:assert/strict');
const tables = require('../js/tables.js');
const reservations = require('../js/reservations.js');
const payments = require('../js/payments.js');
const customers = require('../js/customers.js');

test('r25-fix-5: phoneless orders stay strangers and a cancelled order is not spend', () => {
  const rows = customers.record([
    { id: 'o1', atMs: 1000, guestName: 'Sara', totalMinor: 100 },
    { id: 'o2', atMs: 2000, guestName: 'Sara', totalMinor: 9999, status: 'cancelled' },
    { id: 'o3', atMs: 3000, guestName: 'Sara', totalMinor: 50 },
    { id: 'o4', atMs: 4000, guestPhone: '0707240496', guestName: 'Sara', totalMinor: 200 },
    { id: 'o5', atMs: 5000, guestPhone: '+212 707 240 496', guestName: 'Sara B', totalMinor: 300 },
  ]);
  const phoneless = rows.filter((row) => !row.key);
  assert.equal(phoneless.length, 2, 'two phoneless orders are two people, not one repeat customer');
  for (const row of phoneless) {
    assert.equal(row.orders, 1);
    assert.equal(row.repeat, false, 'a name is not an identity');
  }
  assert.deepEqual(phoneless.map((row) => row.spendMinor).sort((a, b) => a - b), [50, 100]);
  assert.equal(rows.some((row) => row.spendMinor >= 9999), false, 'a cancelled order is not spend');

  const phone = rows.find((row) => row.key);
  assert.equal(phone.orders, 2, 'two spellings of one phone are one customer');
  assert.equal(phone.spendMinor, 500);
  assert.equal(phone.repeat, true);
  assert.equal(customers.summary([
    { id: 'a', atMs: 1, guestName: 'X', totalMinor: 100 },
    { id: 'b', atMs: 2, guestName: 'X', totalMinor: 9999, status: 'cancelled' },
  ]).spendMinor, 100);
});
