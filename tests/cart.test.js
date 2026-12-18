const test = require('node:test');
const assert = require('node:assert/strict');
const cart = require('../js/cart.js');
const options = require('../js/options.js');

const tagine = {
  id: 'tagine', priceMinor: 6500,
  options: [
    { id: 'size', required: true, choices: [
      { id: 'normal', priceDeltaMinor: 0 },
      { id: 'large', priceDeltaMinor: 1500 },
    ] },
    { id: 'spice', required: false, choices: [
      { id: 'mild', priceDeltaMinor: 0 },
      { id: 'hot', priceDeltaMinor: 0 },
    ] },
  ],
};
const items = { tagine };

test('option deltas are integer minor units', () => {
  assert.equal(options.deltaMinor(tagine, {}), 0);
  assert.equal(options.deltaMinor(tagine, { size: 'large' }), 1500);
  assert.equal(options.deltaMinor(tagine, { size: 'large', spice: 'hot' }), 1500);
  assert.equal(options.unitPriceMinor(tagine, { size: 'large' }), 8000);
});

test('unknown choices are dropped, required groups are reported', () => {
  assert.deepEqual(options.normalizeChoices(tagine, { size: 'gigantic', spice: 'hot' }), { spice: 'hot' });
  assert.deepEqual(options.missingGroups(tagine, {}), ['size']);
  assert.deepEqual(options.missingGroups(tagine, { size: 'normal' }), []);
  assert.deepEqual(options.defaultChoices(tagine), { size: 'normal' });
});

test('same item with two option sets stays two lines with correct totals', () => {
  let c = cart.createCart();
  c = cart.addLine(c, 'tagine', 1, { choices: { size: 'normal' } });
  c = cart.addLine(c, 'tagine', 2, { choices: { size: 'large' } });
  assert.equal(c.lines.length, 2);
  assert.equal(cart.cartCount(c), 3);
  assert.equal(cart.cartTotalMinor(c, items), 6500 + 2 * 8000);
});

test('identical option sets merge into one line, different notes do not', () => {
  let c = cart.createCart();
  c = cart.addLine(c, 'tagine', 1, { choices: { size: 'large' } });
  c = cart.addLine(c, 'tagine', 1, { choices: { size: 'large' } });
  assert.equal(c.lines.length, 1);
  assert.equal(c.lines[0].qty, 2);
  c = cart.addLine(c, 'tagine', 1, { choices: { size: 'large' }, note: 'no olives' });
  assert.equal(c.lines.length, 2);
  assert.equal(c.lines[1].note, 'no olives');
});

test('line keys ignore option order', () => {
  assert.equal(
    cart.lineKey('tagine', { size: 'large', spice: 'hot' }, ''),
    cart.lineKey('tagine', { spice: 'hot', size: 'large' }, '')
  );
  assert.notEqual(
    cart.lineKey('tagine', { size: 'large' }, ''),
    cart.lineKey('tagine', { size: 'normal' }, '')
  );
});

test('setLineQty and removeLine work per line', () => {
  let c = cart.createCart();
  c = cart.addLine(c, 'tagine', 1, { choices: { size: 'normal' } });
  c = cart.addLine(c, 'tagine', 1, { choices: { size: 'large' } });
  const largeKey = c.lines[1].key;
  c = cart.setLineQty(c, largeKey, 4);
  assert.equal(c.lines[1].qty, 4);
  assert.equal(c.lines[0].qty, 1);
  c = cart.removeLine(c, largeKey);
  assert.equal(c.lines.length, 1);
  assert.equal(cart.cartTotalMinor(c, items), 6500);
});

test('line totals include the option delta', () => {
  const line = { itemId: 'tagine', qty: 2, choices: { size: 'large' } };
  assert.equal(cart.lineTotalMinor(line, tagine), 16000);
});

test('addLine rejects a non-positive quantity', () => {
  assert.throws(() => cart.addLine(cart.createCart(), 'tagine', 0));
  assert.throws(() => cart.addLine(cart.createCart(), 'tagine', 1.5));
});
