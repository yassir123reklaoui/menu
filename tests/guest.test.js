// Round 5: guest details, pickup/delivery and the delivery fee in the money
// order. The fee joins after tax and service, is not taxed, and is waived on
// the discounted subtotal.
const test = require('node:test');
const assert = require('node:assert/strict');
const guest = require('../js/guest.js');
const pricing = require('../js/pricing.js');
const order = require('../js/order.js');
const orders = require('../js/orders.js');
const ticket = require('../js/ticket.js');
const menu = require('../js/menu.js');

const storage = new Map();
globalThis.localStorage = {
 getItem: (k) => (storage.has(k) ? storage.get(k) : null),
 setItem: (k, v) => { storage.set(k, String(v)); },
 removeItem: (k) => { storage.delete(k); },
};
const restaurant = { name: { en: 'Café Atlas' }, currency: 'MAD', timezone: 'Africa/Casablanca', whatsapp: '212600000000' };

test('a phone is loose but not nonsense, and an empty phone never blocks an order', () => {
  for (const good of ['', '  ', '+212 707 240 496', '06 12 34 56 78', '0600-000-000', '(212) 600 000000']) {
   assert.equal(guest.phoneProblem(good), null, good);
  }
  assert.equal(guest.phoneProblem('abc'), 'phone-format');
  assert.equal(guest.phoneProblem('12'), 'phone-digits');
  assert.equal(guest.phoneProblem('1234567890123456'), 'phone-digits');
  const check = guest.check({ name: 'Yassir' }, { deliveryEnabled: false });
  assert.equal(check.ok, true, 'a name-only pickup order is valid');
  assert.equal(check.name, 'Yassir');
});

test('delivery needs an address and an owner who delivers', () => {
  const off = guest.check({ mode: 'delivery', address: 'Rue 12' }, { deliveryEnabled: false });
  assert.equal(off.ok, false);
  assert.deepEqual(off.problems, [{ field: 'mode', code: 'delivery-off' }]);
  const noAddress = guest.check({ mode: 'delivery' }, { deliveryEnabled: true, deliveryFeeMinor: 1500 });
  assert.equal(noAddress.ok, false);
  assert.deepEqual(noAddress.problems, [{ field: 'address', code: 'address-required' }]);
  const ok = guest.check({ mode: 'delivery', address: 'Rue 12, Tétouan' }, { deliveryEnabled: true, deliveryFeeMinor: 1500 });
  assert.equal(ok.ok, true);
  assert.equal(ok.mode, 'delivery');
});

test('the fee is judged on the discounted subtotal', () => {
  const shop = { deliveryEnabled: true, deliveryFeeMinor: 1500, deliveryFreeOverMinor: 15000 };
  assert.equal(guest.feeFor(shop, { mode: 'pickup', discountedMinor: 5000 }).feeMinor, 0);
  assert.equal(guest.feeFor(shop, { mode: 'delivery', discountedMinor: 5000 }).feeMinor, 1500);
  assert.equal(guest.feeFor(shop, { mode: 'delivery', discountedMinor: 15000 }).feeMinor, 0);
  assert.equal(guest.feeFor(shop, { mode: 'delivery', discountedMinor: 15000 }).waived, true);
  assert.equal(guest.feeFor(shop, { mode: 'delivery', discountedMinor: 14999 }).feeMinor, 1500);
  // Delivery off: never a fee, whatever the mode says.
  assert.equal(guest.feeFor({ deliveryEnabled: false, deliveryFeeMinor: 1500 }, { mode: 'delivery', discountedMinor: 100 }).feeMinor, 0);
});

test('the money order: subtotal -> discount -> tax -> service -> delivery -> total', () => {
  const priced = pricing.price({
   subtotalMinor: 18300, discountMinor: 1830, taxPercent: 20, servicePercent: 5, deliveryMinor: 1500,
  });
  assert.equal(priced.discountedMinor, 16470);
  assert.equal(priced.taxMinor, 3294, '20% of the discounted subtotal, not of the fee');
  assert.equal(priced.serviceMinor, 824, '5% of the discounted subtotal, not of the fee');
  assert.equal(priced.deliveryMinor, 1500);
  assert.equal(priced.totalMinor, 22088, '16470 + 3294 + 824 + 1500');
  const withIncluded = pricing.price({
   subtotalMinor: 18300, discountMinor: 1830, taxPercent: 20, pricesIncludeTax: true, servicePercent: 5, deliveryMinor: 1500,
  });
  assert.equal(withIncluded.totalMinor, 16470 + 824 + 1500, 'included tax is not added again');
});

test('pickup with no guest details is byte-identical to the round-2 message', () => {
  const base = {
   restaurant, lines: [{ name: 'Chicken Tagine', qty: 1, priceMinor: 6500 }], table: '7', totalMinor: 6500, lang: 'en',
  };
  const plain = order.buildOrderMessage(base);
  const pickup = order.buildOrderMessage({
   ...base,
   guest: { name: '', phone: '' },
   fulfilment: { mode: 'pickup', address: '', feeMinor: 0, deliveryEnabled: false },
  });
  assert.equal(pickup, plain);
  assert.ok(!/Delivery|Guest|Phone/.test(pickup));
});

test('a delivery order carries the guest, the address and the fee in message, log, CSV and ticket', () => {
  const priced = pricing.price({ subtotalMinor: 6500, discountMinor: 0, deliveryMinor: 1500 });
  const message = order.buildOrderMessage({
   restaurant, lines: [{ name: 'Chicken Tagine', qty: 1, priceMinor: 6500 }], table: '7',
   totalMinor: priced.totalMinor, subtotalMinor: 6500, deliveryMinor: 1500, lang: 'en',
   guest: { name: 'Yassir', phone: '+212 707 240 496' },
   fulfilment: { mode: 'delivery', address: 'Rue 12, Tétouan', feeMinor: 1500, deliveryEnabled: true },
  });
  assert.match(message, /Guest: Yassir/);
  assert.match(message, /Phone: \+212 707 240 496/);
  assert.match(message, /Delivery to: Rue 12, Tétouan/);
  assert.match(message, /Subtotal: .*65\.00/);
  assert.match(message, /Delivery fee: \+.*15\.00/);
  assert.match(message, /Total: .*80\.00/);
  const record = orders.makeOrder({
   atMs: Date.UTC(2026, 11, 18, 12, 0), table: '7', currency: 'MAD', totalMinor: priced.totalMinor,
   subtotalMinor: 6500, deliveryMinor: 1500, mode: 'delivery', guestName: 'Yassir',
   guestPhone: '+212 707 240 496', address: 'Rue 12, Tétouan',
   lines: [{ itemId: 'tagine', name: 'Chicken Tagine', qty: 1, unitMinor: 6500, lineMinor: 6500 }],
  });
  assert.equal(record.deliveryMinor, 1500);
  assert.equal(record.mode, 'delivery');
  const csv = orders.toCSV([record]);
  assert.match(csv, /Guest,Yassir \/ \+212 707 240 496/);
  assert.match(csv, /Delivery to,"Rue 12, Tétouan"/);
  const lastColumn = csv.trim().split('\n').slice(1).map((row) => row.split(',').pop()).filter(Boolean).map(Number);
  assert.equal(lastColumn.reduce((a, b) => a + b, 0), 80, 'the CSV last column still sums to the total');
  const text = ticket.text(ticket.build(record, { restaurant, lang: 'en', tz: 'Africa/Casablanca' }));
  assert.match(text, /Guest: Yassir/);
  assert.match(text, /Delivery to: Rue 12, Tétouan/);
  assert.match(text, /Delivery fee: \+.*15\.00/);
  assert.match(text, /Total: .*80\.00/);
});

test('delivery settings are validated and exported', () => {
  const doc = JSON.parse(menu.exportJSON());
  assert.equal(menu.validateMenu(doc).ok, true, 'the seed is valid');
  doc.restaurant.deliveryEnabled = 'yes';
  assert.equal(menu.validateMenu(doc).ok, false);
  doc.restaurant.deliveryEnabled = true;
  doc.restaurant.deliveryFeeMinor = -1;
  assert.ok(menu.validateMenu(doc).errors.some((e) => /deliveryFeeMinor/.test(e)));
  doc.restaurant.deliveryFeeMinor = 1500;
  doc.restaurant.deliveryFreeOverMinor = 15000;
  assert.equal(menu.validateMenu(doc).ok, true);
  assert.equal(menu.setMenu(doc).ok, true);
  const exported = JSON.parse(menu.exportJSON());
  assert.equal(exported.restaurant.deliveryFeeMinor, 1500);
  assert.equal(exported.restaurant.deliveryFreeOverMinor, 15000);
  menu.resetToSeed();
});
