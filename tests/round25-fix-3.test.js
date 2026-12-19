// Round 25, defect 3 of the five Muse logged against round 23: a closed booking takes no table and a table-less booking is not seated
// Fails on the round-23 code, passes on the fix committed beside it.
const test = require('node:test');
const assert = require('node:assert/strict');
const tables = require('../js/tables.js');
const reservations = require('../js/reservations.js');
const payments = require('../js/payments.js');
const customers = require('../js/customers.js');

test('r25-fix-3: a closed booking takes no table and a table-less booking is not seated', () => {
  const floor = tables.clean([{ label: '1', seats: 4 }, { label: '2', seats: 2 }]);
  const list = reservations.clean([
    { id: 'r1', atMs: 1000, partySize: 2, name: 'A', state: 'declined' },
    { id: 'r2', atMs: 1000, partySize: 2, name: 'B', state: 'cancelled' },
    { id: 'r3', atMs: 1000, partySize: 2, name: 'C', state: 'confirmed' },
  ]);
  for (const id of ['r1', 'r2']) {
    const refused = reservations.assignTable(tables, floor, list, id, floor[0].id);
    assert.equal(refused.ok, false, id + ' is closed: no table');
    assert.equal(refused.reason, 'closed');
  }
  const noTable = reservations.transition(list, 'r3', 'seated');
  assert.equal(noTable.ok, false, 'a confirmed booking with no table cannot be seated');
  assert.equal(noTable.reason, 'no-table');
  const assigned = reservations.assignTable(tables, floor, list, 'r3', floor[0].id);
  assert.equal(assigned.ok, true);
  const seated = reservations.transition(assigned.reservations, 'r3', 'seated');
  assert.equal(seated.ok, true, 'with a table, seating is legal');
  assert.equal(seated.reservations.find((row) => row.id === 'r3').tableId, floor[0].id);
});
