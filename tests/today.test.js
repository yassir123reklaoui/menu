// The today strip and health warnings selector.
const test = require('node:test');
const assert = require('node:assert/strict');
const today = require('../js/today.js');
const orders = require('../js/orders.js');
const hours = require('../js/hours.js');
const menuModule = require('../js/menu.js');

const TZ = 'Africa/Casablanca';
const NOW = hours.localToUtc(TZ, 2026, 12, 18, 12, 0); // Friday noon
function healthyMenu() {
  const doc = JSON.parse(menuModule.exportJSON());
  doc.restaurant.whatsapp = '212600000000';
  return doc;
}
function order(atMs, totalMinor, lines, status) {
  return { id: 'o' + atMs, atMs, totalMinor, lines: lines || [], status: status || 'sent' };
}

test('no data: strip is quiet, only the real warnings fire', () => {
  const { strip, warnings } = today.select({
    menu: healthyMenu(), orders: [], revisions: [], nowMs: NOW, storageBytes: 1000, shareLength: 500,
  });
  assert.equal(strip.todayCount, 0);
  assert.equal(strip.todayRevenueMinor, 0);
  assert.equal(strip.topItem, null);
  assert.equal(strip.queued, 0);
  assert.equal(strip.lastRevisionAtMs, null);
  assert.deepEqual(warnings, [], 'the seed menu with a WhatsApp number is healthy');
});

test('one day of orders: strip numbers equal the Orders tab for today', () => {
  const log = [
    order(hours.localToUtc(TZ, 2026, 12, 18, 9, 0), 8000,
      [{ itemId: 'tagine', name: 'Tagine', qty: 1, lineMinor: 8000 }]),
    order(hours.localToUtc(TZ, 2026, 12, 18, 11, 0), 4500,
      [{ itemId: 'tea', name: 'Tea', qty: 3, lineMinor: 4500 }], 'queued'),
    order(hours.localToUtc(TZ, 2026, 12, 17, 20, 0), 9999,
      [{ itemId: 'tagine', name: 'Tagine', qty: 9, lineMinor: 9999 }]),
  ];
  const { strip } = today.select({
    menu: healthyMenu(), orders: log,
    revisions: [{ atMs: NOW - 3600000 }, { atMs: NOW - 7200000 }],
    nowMs: NOW, storageBytes: 1000, shareLength: 500,
  });
  const summary = orders.summarize(log, NOW, TZ);
  assert.equal(strip.todayCount, summary.today.count);
  assert.equal(strip.todayRevenueMinor, summary.today.revenueMinor);
  assert.equal(strip.todayCount, 2);
  assert.equal(strip.topItem.id, 'tea');
  assert.equal(strip.topItem.qty, 3);
  assert.equal(strip.queued, 1);
  assert.equal(strip.lastRevisionAtMs, NOW - 3600000);
});

test('open/closed and running offers come from hours and offers', () => {
  const doc = healthyMenu();
  doc.restaurant.offers = [
    { id: 'a', code: '', kind: 'percent', value: 10, active: true },
    { id: 'b', code: 'OLD', kind: 'percent', value: 10, active: true, to: '2026-01-01' },
    { id: 'c', code: 'BIG', kind: 'percent', value: 10, active: true, minSubtotalMinor: 999999 },
    { id: 'd', code: '', kind: 'percent', value: 10, active: false },
  ];
  const { strip } = today.select({ menu: doc, orders: [], revisions: [], nowMs: NOW });
  assert.equal(strip.runningOffers, 2, 'automatic and coded, minimum does not stop an offer running');
  assert.equal(typeof strip.open, 'boolean');
});

test('each warning fires exactly once, in fixed priority order', () => {
  const doc = healthyMenu();
  doc.restaurant.whatsapp = '';
  doc.categories = [{ id: 'empty', sort: 1, name: { en: 'Empty' } }];
  doc.items = [{
    id: 'x', categoryId: 'other', available: true, priceMinor: 100, stockQty: 1,
    name: { en: 'X' }, allergens: [],
    options: [
      { id: 'a', required: true, name: { en: 'A' }, choices: [{ id: '1' }, { id: '2' }] },
      { id: 'b', required: true, name: { en: 'B' }, choices: [{ id: '1' }, { id: '2' }] },
    ],
  }];
  const { warnings } = today.select({
    menu: doc, orders: [], revisions: [], nowMs: NOW,
    storageBytes: today.STORAGE_LIMIT_BYTES, shareLength: 9000,
  });
  assert.deepEqual(warnings.map((w) => w.id), today.WARNING_ORDER, 'every warning fires, once each, in order');
  const storage = warnings[0];
  assert.equal(storage.bytes, today.STORAGE_LIMIT_BYTES);
  assert.equal(warnings[1].length, 9000);
  const noDefault = warnings.find((w) => w.id === 'required-option-no-default');
  assert.equal(noDefault.count, 2, 'two groups, one aggregated warning');
});

test('storage warning carries the measured size and respects the threshold', () => {
  const base = { menu: healthyMenu(), orders: [], revisions: [], nowMs: NOW, shareLength: 10 };
  const under = today.select({ ...base, storageBytes: Math.floor(today.STORAGE_LIMIT_BYTES * 0.79) });
  assert.ok(!under.warnings.some((w) => w.id === 'storage-nearly-full'));
  const over = today.select({ ...base, storageBytes: Math.floor(today.STORAGE_LIMIT_BYTES * 0.8) });
  const warning = over.warnings.find((w) => w.id === 'storage-nearly-full');
  assert.ok(warning);
  assert.equal(warning.limitBytes, today.STORAGE_LIMIT_BYTES);
});
