const test = require('node:test');
const assert = require('node:assert/strict');

const { formatMoney } = require('../js/money.js');
const cart = require('../js/cart.js');
const order = require('../js/order.js');
const i18n = require('../js/i18n.js');

test('money formats minor units and rejects floats', () => {
  assert.match(formatMoney(6500, 'MAD', 'en'), /65/);
  assert.throws(() => formatMoney(65.5, 'MAD', 'en'));
});

test('cart adds, sets quantity, totals in minor units', () => {
  let c = cart.createCart();
  c = cart.addLine(c, 'tagine');
  c = cart.addLine(c, 'tagine');
  c = cart.addLine(c, 'mint-tea', 3);
  const items = { tagine: { priceMinor: 6500 }, 'mint-tea': { priceMinor: 1500 } };
  assert.equal(cart.cartCount(c), 5);
  assert.equal(cart.cartTotalMinor(c, items), 2 * 6500 + 3 * 1500);
  c = cart.setQty(c, 'tagine', 0);
  assert.equal(cart.cartCount(c), 3);
  assert.throws(() => cart.cartTotalMinor(c, {}));
});

test('order message includes table, lines and total; url encodes', () => {
  const msg = order.buildOrderMessage({
    restaurant: { name: 'Café Atlas', currency: 'MAD' },
    lines: [{ name: 'Chicken Tagine', qty: 2, priceMinor: 6500 }],
    table: '7',
    totalMinor: 13000,
    lang: 'en',
  });
  assert.match(msg, /Table: 7/);
  assert.match(msg, /2 × Chicken Tagine/);
  assert.match(msg, /Total:/);
  const url = order.whatsappUrl('+212 600-000-000', msg);
  assert.ok(url.startsWith('https://wa.me/212600000000?text='));
  assert.equal(order.whatsappUrl('', msg), null);
});

test('i18n picks localized names with fallback and RTL for Arabic', () => {
  assert.equal(i18n.pickName({ en: 'Tea', ar: 'أتاي' }, 'ar'), 'أتاي');
  assert.equal(i18n.pickName({ en: 'Tea' }, 'fr'), 'Tea');
  assert.equal(i18n.pickName(null, 'en'), '');
  assert.equal(i18n.dirFor('ar'), 'rtl');
  assert.equal(i18n.dirFor('fr'), 'ltr');
});
