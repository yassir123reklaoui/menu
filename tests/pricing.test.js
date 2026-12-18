// Tax and service charge. The hand table: 10% code on 183.00, 20% VAT,
// 5% service. Discounted subtotal 164.70; tax 20% of 164.70 = 32.94;
// service 5% of 164.70 = 8.235 -> 8.24 half-up; total 205.88.
const test = require('node:test');
const assert = require('node:assert/strict');
const pricing = require('../js/pricing.js');
const offers = require('../js/offers.js');
const order = require('../js/order.js');

test('the hand table matches', () => {
  const offered = offers.evaluate(
    [{ id: 'w', code: 'SAVE10', kind: 'percent', value: 10, active: true }],
    { subtotalMinor: 18300, code: 'SAVE10', day: '2026-12-18' });
  const priced = pricing.price({
    subtotalMinor: 18300, discountMinor: offered.discountMinor,
    taxPercent: 20, servicePercent: 5, pricesIncludeTax: false,
  });
  assert.deepEqual(
    [priced.subtotalMinor, priced.discountMinor, priced.discountedMinor,
     priced.taxMinor, priced.serviceMinor, priced.totalMinor],
    [18300, 1830, 16470, 3294, 824, 20588]);
});

test('rounding is half-up per order, in minor units', () => {
  assert.equal(pricing.percentOf(16470, 5), 824); // 823.5 -> 824
  assert.equal(pricing.percentOf(10050, 10), 1005);
  assert.equal(pricing.percentOf(10049, 10), 1005); // 1004.9 -> 1005
  assert.equal(pricing.percentOf(10044, 10), 1004); // 1004.4 -> 1004
  assert.equal(pricing.percentOf(0, 20), 0);
  assert.equal(pricing.percentOf(10000, 0), 0);
});

test('discount applies before tax and service', () => {
  const withDiscount = pricing.price({
    subtotalMinor: 10000, discountMinor: 5000, taxPercent: 20, servicePercent: 10,
  });
  assert.equal(withDiscount.taxMinor, 1000); // 20% of 50.00, not of 100.00
  assert.equal(withDiscount.serviceMinor, 500);
  assert.equal(withDiscount.totalMinor, 6500);
  const floored = pricing.price({ subtotalMinor: 1000, discountMinor: 5000, taxPercent: 20 });
  assert.equal(floored.discountMinor, 1000);
  assert.equal(floored.totalMinor, 0);
});

test('prices include tax: tax is extracted, only service is added', () => {
  const priced = pricing.price({
    subtotalMinor: 18300, discountMinor: 1830,
    taxPercent: 20, servicePercent: 5, pricesIncludeTax: true,
  });
  // 164.70 gross at 20% VAT: net 137.25, tax inside 27.45.
  assert.equal(priced.taxMinor, 2745);
  assert.equal(priced.serviceMinor, 824);
  assert.equal(priced.totalMinor, 16470 + 824);
  const noService = pricing.price({
    subtotalMinor: 12000, discountMinor: 0, taxPercent: 20, pricesIncludeTax: true,
  });
  assert.equal(noService.taxMinor, 2000);
  assert.equal(noService.totalMinor, 12000, 'including tax never changes the total by itself');
  // Extraction always reconciles: net + tax = gross, even on odd amounts.
  for (const gross of [1, 99, 101, 12345, 99999]) {
    const p = pricing.price({ subtotalMinor: gross, taxPercent: 10, pricesIncludeTax: true });
    assert.ok(p.taxMinor >= 0 && p.taxMinor <= gross);
    assert.equal(p.totalMinor, gross);
  }
});

test('0% tax and service reproduce the old totals and message byte for byte', () => {
  const priced = pricing.price({ subtotalMinor: 18300, discountMinor: 1830, taxPercent: 0, servicePercent: 0 });
  assert.equal(priced.totalMinor, 16470);
  const base = {
    restaurant: { name: { en: 'Café Atlas' }, currency: 'MAD' },
    lines: [{ name: 'Chicken Tagine', qty: 1, priceMinor: 18300 }],
    table: '7', lang: 'en', timing: { asap: true },
  };
  const before = order.buildOrderMessage({
    ...base, totalMinor: 16470, subtotalMinor: 18300, discountMinor: 1830, code: 'SAVE10',
  });
  const after = order.buildOrderMessage({
    ...base, totalMinor: priced.totalMinor, subtotalMinor: 18300,
    discountMinor: priced.discountMinor, code: 'SAVE10',
    taxMinor: priced.taxMinor, taxPercent: 0, serviceMinor: priced.serviceMinor,
    servicePercent: 0, pricesIncludeTax: false,
  });
  assert.equal(after, before);
  const plain = order.buildOrderMessage({ ...base, totalMinor: 18300 });
  assert.ok(!/Subtotal|Discount|Tax|Service/.test(plain), plain);
});

test('settings default to no tax, and validation bounds the percents', () => {
  assert.deepEqual(pricing.settings({}), { taxPercent: 0, servicePercent: 0, pricesIncludeTax: false });
  assert.deepEqual(pricing.settings({ taxPercent: 20, servicePercent: 5, pricesIncludeTax: true }),
    { taxPercent: 20, servicePercent: 5, pricesIncludeTax: true });
  assert.match(pricing.problems({ taxPercent: 101 })[0], /taxPercent/);
  assert.match(pricing.problems({ servicePercent: 2.5 })[0], /servicePercent/);
  assert.match(pricing.problems({ pricesIncludeTax: 'yes' })[0], /pricesIncludeTax/);
  assert.deepEqual(pricing.problems({ taxPercent: 20, servicePercent: 0, pricesIncludeTax: false }), []);
});
