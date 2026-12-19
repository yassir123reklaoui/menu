// Round 25, defect 2 of the five Muse logged against round 23: a mixed-tender split keeps its tender through a save and reload
// Fails on the round-23 code, passes on the fix committed beside it.
const test = require('node:test');
const assert = require('node:assert/strict');
const tables = require('../js/tables.js');
const reservations = require('../js/reservations.js');
const payments = require('../js/payments.js');
const customers = require('../js/customers.js');

function splitBill() {
  let value = payments.setShares({}, [
    { id: 's1', label: 'A', amountMinor: 500 },
    { id: 's2', label: 'B', amountMinor: 500 },
  ]);
  value = payments.payShare(value, 's1', 'cash');
  return payments.payShare(value, 's2', 'card');
}


test('r25-fix-2: a mixed-tender split keeps its tender through a save and reload', () => {
  const paid = splitBill();
  assert.equal(paid.tender, 'mixed');
  const reloaded = payments.clean(JSON.parse(JSON.stringify(paid)));
  assert.equal(reloaded.tender, 'mixed', 'clean() keeps a tender it was given');
  assert.equal(reloaded.status, 'paid');
  assert.equal(reloaded.amountMinor, 1000);
  // A per-share tender is still only cash or card: 'mixed' is a bill-level fact.
  assert.deepEqual(reloaded.shares.map((share) => share.tender), ['cash', 'card']);
  assert.equal(payments.clean({ tender: 'bitcoin' }).tender, '', 'an unknown tender is still refused');
});
