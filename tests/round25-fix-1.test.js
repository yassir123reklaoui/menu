// Round 25, defect 1 of the five Muse logged against round 23: unpaying a split bill un-records every share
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


test('r25-fix-1: unpaying a split bill un-records every share', () => {
  const paid = splitBill();
  assert.equal(paid.status, 'paid');
  assert.equal(payments.reconcile([{ totalMinor: 1000, payment: paid }]).paidMinor, 1000);

  const undone = payments.unpay(paid);
  assert.equal(undone.status, 'unpaid');
  assert.equal(undone.shares.filter((share) => share.paid).length, 0, 'no share stays paid');
  assert.deepEqual(undone.shares.map((share) => share.tender), ['', ''], 'no share keeps a tender');

  const totals = payments.reconcile([{ totalMinor: 1000, payment: undone }]);
  assert.equal(totals.cashMinor, 0, 'the cash the owner un-recorded is not in the close');
  assert.equal(totals.cardMinor, 0, 'the card the owner un-recorded is not in the close');
  assert.equal(totals.paidMinor, 0);
  assert.equal(totals.paidCount, 0);
  assert.equal(totals.unpaidMinor, 1000, 'the bill is owed again');
  assert.equal(totals.unpaidCount, 1);
});
