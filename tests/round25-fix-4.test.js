// Round 25, defect 4 of the five Muse logged against round 23: seating a reserved table is refused unless the caller means it
// Fails on the round-23 code, passes on the fix committed beside it.
const test = require('node:test');
const assert = require('node:assert/strict');
const tables = require('../js/tables.js');
const reservations = require('../js/reservations.js');
const payments = require('../js/payments.js');
const customers = require('../js/customers.js');

test('r25-fix-4: seating a reserved table is refused unless the caller means it', () => {
  const floor = tables.clean([{ label: '7', seats: 4, state: 'reserved', partySize: 2 }]);
  const refused = tables.seat(floor, floor[0].id, { partySize: 2 });
  assert.equal(refused.ok, false, 'a reserved table is not free');
  assert.equal(refused.reason, 'reserved');
  assert.equal(refused.tables[0].state, 'reserved', 'the reservation is untouched');

  const meant = tables.seat(floor, floor[0].id, { partySize: 2, override: true });
  assert.equal(meant.ok, true, 'the reservation being seated is the one deliberate override');
  assert.equal(meant.tables[0].state, 'seated');
  assert.equal(meant.tables[0].partySize, 2);
});
