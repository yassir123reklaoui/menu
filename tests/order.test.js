const test = require('node:test');
const assert = require('node:assert/strict');
const order = require('../js/order.js');
const i18n = require('../js/i18n.js');

const restaurant = { name: { en: 'Café Atlas', ar: 'مقهى الأطلس' }, currency: 'MAD' };

test('order message carries table, options, note and total', () => {
  const msg = order.buildOrderMessage({
    restaurant,
    lines: [
      { name: 'Chicken Tagine', qty: 2, priceMinor: 8000, optionsLabel: 'Large, Hot' },
      { name: 'Mint Tea', qty: 1, priceMinor: 1500, note: 'no sugar' },
    ],
    table: '7',
    totalMinor: 17500,
    lang: 'en',
  });
  assert.match(msg, /Table: 7/);
  assert.match(msg, /2 × Chicken Tagine \(Large, Hot\) — .*160\.00/);
  assert.match(msg, /↳ no sugar/);
  assert.match(msg, /Total: .*175\.00/);
});

test('Arabic order message uses Arabic labels and the localized restaurant name', () => {
  const msg = order.buildOrderMessage({
    restaurant,
    lines: [{ name: 'طاجين الدجاج', qty: 1, priceMinor: 8000, optionsLabel: 'كبير' }],
    table: '3',
    totalMinor: 8000,
    lang: 'ar',
    timing: { asap: true },
  });
  assert.match(msg, /مقهى الأطلس/);
  assert.match(msg, /طاولة: 3/);
  assert.match(msg, /وقت الاستلام: في أقرب وقت/);
  assert.match(msg, /المجموع: .*80\.00/);
  assert.ok(!/Table|Total|Pickup/.test(msg), 'no English labels left: ' + msg);
});

test('scheduled order time goes into the message', () => {
  const msg = order.buildOrderMessage({
    restaurant,
    lines: [{ name: 'Harira', qty: 1, priceMinor: 2500 }],
    table: '2',
    totalMinor: 2500,
    lang: 'fr',
    timing: { atMs: 0, label: 'vendredi 19:30' },
  });
  assert.match(msg, /Heure de retrait: vendredi 19:30/);
});

test('whatsapp url strips punctuation and encodes the message', () => {
  const url = order.whatsappUrl('+212 (6) 61-23-45-67', 'a b\nc');
  assert.equal(url, 'https://wa.me/212661234567?text=a%20b%0Ac');
  assert.equal(order.whatsappUrl(null, 'x'), null);
  assert.equal(order.whatsappUrl('   ', 'x'), null);
});

test('every locale renders a complete order message', () => {
  for (const lang of i18n.LOCALES) {
    const msg = order.buildOrderMessage({
      restaurant, lines: [{ name: 'X', qty: 1, priceMinor: 100 }],
      table: '1', totalMinor: 100, lang, timing: { asap: true },
    });
    assert.ok(msg.includes('1 × X'), lang);
    assert.ok(!msg.includes('undefined'), lang + ' must not leak undefined');
  }
});
