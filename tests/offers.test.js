// Round 3: promo codes and automatic offers, integer minor units.
const test = require('node:test');
const assert = require('node:assert/strict');
const offers = require('../js/offers.js');

const percent = (value, extra) => Object.assign({ id: 'p', kind: 'percent', value, active: true }, extra || {});
const fixed = (value, extra) => Object.assign({ id: 'f', kind: 'fixed', value, active: true }, extra || {});
const DAY = '2026-12-18';

test('10% off 183.00 is 18.30 off, total 164.70', () => {
  const result = offers.evaluate([percent(10, { code: 'TEN' })], { subtotalMinor: 18300, code: 'ten', day: DAY });
  assert.equal(result.discountMinor, 1830);
  assert.equal(result.totalMinor, 16470);
  assert.equal(result.codeStatus, 'ok');
});

test('percent rounds half-up to the minor unit', () => {
  assert.equal(offers.discount(percent(10), 1005), 101); // 100.5 -> 101
  assert.equal(offers.discount(percent(10), 1015), 102); // 101.5 -> 102
  assert.equal(offers.discount(percent(10), 1004), 100); // 100.4 -> 100
  assert.equal(offers.discount(percent(33), 1000), 330);
});

test('a fixed amount larger than the subtotal floors the total at zero', () => {
  assert.equal(offers.discount(fixed(5000), 3000), 3000);
  const result = offers.evaluate([fixed(5000, { code: 'BIG' })], { subtotalMinor: 3000, code: 'BIG', day: DAY });
  assert.equal(result.discountMinor, 3000);
  assert.equal(result.totalMinor, 0);
  assert.equal(offers.discount(percent(100), 9900), 9900);
});

test('the validity window is inclusive and refused with a reason outside it', () => {
  const offer = percent(10, { code: 'X', from: '2026-12-01', to: '2026-12-31' });
  assert.equal(offers.evaluate([offer], { subtotalMinor: 1000, code: 'X', day: '2026-12-01' }).codeStatus, 'ok');
  assert.equal(offers.evaluate([offer], { subtotalMinor: 1000, code: 'X', day: '2026-12-31' }).codeStatus, 'ok');
  assert.equal(offers.evaluate([offer], { subtotalMinor: 1000, code: 'X', day: '2026-11-30' }).codeStatus, 'not-started');
  assert.equal(offers.evaluate([offer], { subtotalMinor: 1000, code: 'X', day: '2027-01-01' }).codeStatus, 'expired');
  const expired = offers.evaluate([offer], { subtotalMinor: 1000, code: 'X', day: '2027-01-01' });
  assert.equal(expired.discountMinor, 0, 'an expired code discounts nothing');
});

test('a minimum subtotal is enforced, and dropping under it removes the discount', () => {
  const offer = percent(20, { code: 'MIN', minSubtotalMinor: 10000 });
  assert.equal(offers.evaluate([offer], { subtotalMinor: 9999, code: 'MIN', day: DAY }).codeStatus, 'below-minimum');
  assert.equal(offers.evaluate([offer], { subtotalMinor: 10000, code: 'MIN', day: DAY }).discountMinor, 2000);
  assert.equal(offers.evaluate([offer], { subtotalMinor: 0, code: 'MIN', day: DAY }).codeStatus, 'below-minimum');
});

test('unknown, inactive and wrong codes are refused, never ignored', () => {
  assert.equal(offers.evaluate([percent(10, { code: 'A' })], { subtotalMinor: 1000, code: 'B', day: DAY }).codeStatus, 'unknown-code');
  assert.equal(offers.evaluate([percent(10, { code: 'A', active: false })], { subtotalMinor: 1000, code: 'A', day: DAY }).codeStatus, 'inactive');
  assert.equal(offers.evaluate([percent(10, { code: 'A' })], { subtotalMinor: 1000, code: '', day: DAY }).codeStatus, null);
  assert.equal(offers.evaluate([percent(10, { code: 'A' })], { subtotalMinor: 1000, day: DAY }).codeStatus, null);
});

test('automatic offers apply without a code, and the best valid one wins', () => {
  const list = [percent(5, { id: 'a' }), fixed(1000, { id: 'b' })];
  const result = offers.evaluate(list, { subtotalMinor: 10000, day: DAY });
  assert.equal(result.discountMinor, 1000);
  assert.equal(result.offer.id, 'b');
  assert.equal(result.totalMinor, 9000);
  assert.equal(result.codeStatus, null);
});

test('a valid code competes with an automatic offer, one discount only', () => {
  const list = [percent(5, { id: 'auto' }), percent(20, { id: 'code', code: 'SAVE20' })];
  const result = offers.evaluate(list, { subtotalMinor: 10000, code: 'save20', day: DAY });
  assert.equal(result.discountMinor, 2000, 'the better of the two, never both');
  assert.equal(result.offer.id, 'code');
  const worse = offers.evaluate([percent(30, { id: 'auto' }), percent(5, { id: 'code', code: 'SAVE5' })], { subtotalMinor: 10000, code: 'SAVE5', day: DAY });
  assert.equal(worse.discountMinor, 3000, 'the automatic offer still applies when it is better');
  assert.equal(worse.offer.id, 'auto');
});

test('a refused code leaves an automatic offer in place', () => {
  const list = [percent(10, { id: 'auto' }), percent(50, { id: 'code', code: 'OLD', to: '2020-01-01' })];
  const result = offers.evaluate(list, { subtotalMinor: 10000, code: 'OLD', day: DAY });
  assert.equal(result.codeStatus, 'expired');
  assert.equal(result.discountMinor, 1000);
  assert.equal(result.offer.id, 'auto');
});

test('offer validation names every problem', () => {
  const problems = offers.validate([
    { id: 'a', kind: 'percent', value: 0 },
    { id: 'a', kind: 'nope', value: 1.5, from: '2026-13-01', active: 'yes' },
    { id: 'b', kind: 'fixed', value: 500, from: '2026-12-31', to: '2026-01-01' },
    { id: 'c', kind: 'fixed', value: 500, code: 'dup' },
    { id: 'd', kind: 'fixed', value: 500, code: 'DUP' },
  ]).join('\n');
  assert.match(problems, /percent must be 1\.\.100/);
  assert.match(problems, /kind: must be "percent" or "fixed"/);
  assert.match(problems, /value: must be an integer/);
  assert.match(problems, /from: must be a date/);
  assert.match(problems, /"from" is after "to"/);
  assert.match(problems, /active: must be true or false/);
  assert.match(problems, /duplicate offer id/);
  assert.match(problems, /duplicate code "DUP"/);
  assert.deepEqual(offers.validate(undefined), []);
  assert.deepEqual(offers.validate([percent(10)]), []);
});
