// Round 4: the round-3 defects that were fixed, the tax hand table across
// every surface, QR version 40, and the page wiring.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => { storage.set(k, String(v)); },
  removeItem: (k) => { storage.delete(k); },
};
function fresh(name) {
  for (const module of ['menu', 'orders', 'store']) delete require.cache[require.resolve('../js/' + module + '.js')];
  return require('../js/' + name + '.js');
}
const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const offers = require('../js/offers.js');
const order = require('../js/order.js');
const pricing = require('../js/pricing.js');
const ticket = require('../js/ticket.js');
const analytics = require('../js/analytics.js');
const qr = require('../js/qr.js');
const share = require('../js/share.js');

test('round 3 fix: an automatic offer never prints "Discount ()"', () => {
  const priced = offers.evaluate(
    [{ id: 'a', code: '', kind: 'percent', value: 10, active: true, name: { en: 'Ten' } }],
    { subtotalMinor: 18300, code: '', day: '2026-12-18' });
  const message = order.buildOrderMessage({
    restaurant: { name: { en: 'Café Atlas' }, currency: 'MAD' },
    lines: [{ name: 'Tagine', qty: 1, priceMinor: 18300 }],
    table: '7', totalMinor: priced.totalMinor, subtotalMinor: 18300,
    discountMinor: priced.discountMinor, code: '', lang: 'en',
  });
  assert.match(message, /Discount: −/);
  assert.ok(!message.includes('Discount ()'), message);
});

test('round 3 fix: impossible offer dates are rejected', () => {
  assert.equal(offers.validDay('2026-02-31'), false);
  assert.equal(offers.validDay('2024-02-29'), true);
  assert.ok(offers.validate([{ id: 'x', kind: 'percent', value: 10, from: '2026-02-31', active: true }])
    .some((e) => /from/.test(e)));
});

test('round 3 fix: a nameless offer and string names survive import', () => {
  storage.clear();
  const current = fresh('menu');
  current.resetToSeed();
  const doc = JSON.parse(current.exportJSON());
  doc.restaurant.name = 'Café Atlas';
  doc.restaurant.offers = [{ id: 'x', code: 'SAVE10', kind: 'percent', value: 10, active: true }];
  delete doc.restaurant.hours;
  doc.items.forEach((item) => { delete item.available; });
  const result = current.importJSON(JSON.stringify(doc));
  assert.equal(result.ok, true, result.errors.join('; '));
  const stored = current.getMenu();
  assert.equal(stored.restaurant.offers[0].name.en, 'SAVE10');
  assert.equal(stored.restaurant.name.en, 'Café Atlas');
  assert.deepEqual(stored.restaurant.hours, {});
  assert.equal(stored.items[0].available, true, 'available immediately, not after a reload');
  current.resetToSeed();
});

test('round 3 fix: a menu from a newer schema is refused, not guessed at', () => {
  const current = fresh('menu');
  const doc = JSON.parse(current.exportJSON());
  doc.schemaVersion = 99;
  assert.equal(current.validateMenu(doc).ok, false);
  assert.equal(current.migrate(doc), null);
});

test('round 3 fix: the ticket model tolerates a broken timestamp', () => {
  const model = ticket.build(
    { atMs: NaN, lines: [], totalMinor: 0 },
    { restaurant: { name: { en: 'Café' } }, lang: 'en', tz: 'UTC' });
  assert.equal(model.when, '');
});

test('round 3 fix: analytics capped means at the retention cap', () => {
  const now = Date.now();
  const log = [{ atMs: now, totalMinor: 100, lines: [] }, { bad: true }];
  assert.equal(analytics.report(log, { days: 7, nowMs: now, tz: 'UTC', cap: 100 }).capped, false);
  assert.equal(analytics.report(log, { days: 7, nowMs: now, tz: 'UTC', cap: 1 }).capped, true);
});

test('the tax hand table matches in message, log, CSV, ticket and analytics', () => {
  storage.clear();
  const log = fresh('orders');
  const offered = offers.evaluate(
    [{ id: 'w', code: 'SAVE10', kind: 'percent', value: 10, active: true }],
    { subtotalMinor: 18300, code: 'SAVE10', day: '2026-12-18' });
  const priced = pricing.price({
    subtotalMinor: 18300, discountMinor: offered.discountMinor,
    taxPercent: 20, servicePercent: 5, pricesIncludeTax: false,
  });
  assert.equal(priced.totalMinor, 20588);
  const message = order.buildOrderMessage({
    restaurant: { name: { en: 'Café Atlas' }, currency: 'MAD' },
    lines: [{ name: 'Chicken Tagine', qty: 1, priceMinor: 18300 }],
    table: '7', totalMinor: priced.totalMinor, subtotalMinor: 18300,
    discountMinor: priced.discountMinor, code: 'SAVE10',
    taxMinor: priced.taxMinor, taxPercent: 20,
    serviceMinor: priced.serviceMinor, servicePercent: 5, lang: 'en',
  });
  assert.match(message, /Subtotal: .*183\.00/);
  assert.match(message, /Discount \(SAVE10\): −.*18\.30/);
  assert.match(message, /Tax \(20%\): \+.*32\.94/);
  assert.match(message, /Service \(5%\): \+.*8\.24/);
  assert.match(message, /Total: .*205\.88/);
  const appended = log.append({
    table: '7', currency: 'MAD', totalMinor: priced.totalMinor, subtotalMinor: 18300,
    discountMinor: priced.discountMinor, code: 'SAVE10',
    taxMinor: priced.taxMinor, taxPercent: 20,
    serviceMinor: priced.serviceMinor, servicePercent: 5, pricesIncludeTax: false,
    atMs: Date.UTC(2026, 11, 18, 12, 0),
    lines: [{ itemId: 'tagine', name: 'Chicken Tagine', optionsLabel: '', note: '', qty: 1, unitMinor: 18300, choices: { size: 'large' } }],
  });
  assert.equal(appended.order.taxMinor, 3294);
  assert.equal(appended.order.serviceMinor, 824);
  assert.deepEqual(appended.order.lines[0].choices, { size: 'large' });
  const rows = log.toCSV(appended.orders).trim().split('\n');
  const lastColumn = rows.slice(1).map((row) => row.split(',').pop()).filter(Boolean).map(Number);
  assert.equal(Math.round(lastColumn.reduce((a, b) => a + b, 0) * 100), 20588,
    'CSV last column adds up to the total: ' + rows.join(' | '));
  const model = ticket.build(appended.order, {
    restaurant: { name: { en: 'Café Atlas' }, currency: 'MAD' }, lang: 'en', tz: 'Africa/Casablanca',
  });
  const text = ticket.text(model);
  assert.match(text, /Tax \(20%\): \+.*32\.94/);
  assert.match(text, /Service \(5%\): \+.*8\.24/);
  assert.match(text, /Total: .*205\.88/);
  const report = analytics.report(appended.orders, {
    days: 7, nowMs: Date.UTC(2026, 11, 18, 13, 0), tz: 'Africa/Casablanca', cap: 100,
  });
  assert.equal(report.total.revenueMinor, 20588, 'analytics revenue is the guest-owed total');
});

test('included tax in the CSV is information, not double-counted', () => {
  const log = fresh('orders');
  const csv = log.toCSV([{
    atMs: Date.UTC(2026, 11, 18), table: '1', currency: 'MAD', totalMinor: 12000,
    discountMinor: 0, taxMinor: 2000, taxPercent: 20, pricesIncludeTax: true, serviceMinor: 0,
    lines: [{ name: 'Tagine', optionsLabel: '', note: '', qty: 1, unitMinor: 12000, lineMinor: 12000 }],
  }]);
  assert.match(csv, /Tax \(20%\) included in prices/);
  const rows = csv.trim().split('\n').slice(1);
  const sum = rows.map((row) => row.split(',').pop()).filter(Boolean).map(Number)
    .reduce((a, b) => a + b, 0);
  assert.equal(sum, 120);
});

test('QR reaches version 40 and the share panel can use it', async () => {
  assert.equal(qr.MAX_VERSION, 40);
  assert.equal(qr.dataCapacityBytes(40, 'L'), 2953);
  assert.equal(qr.chooseVersion(2953, 'L'), 40);
  assert.throws(() => qr.encode('x'.repeat(2954), { ecLevel: 'L' }), /data too long/);
  // A 2-item menu share link fits a QR code and encodes at a high version.
  const current = fresh('menu');
  const doc = JSON.parse(current.exportJSON());
  doc.items = doc.items.slice(0, 2);
  doc.categories = doc.categories.slice(0, 1);
  const encoded = await share.encode(doc);
  const link = share.link('https://menu.example.com/index.html', encoded.fragment);
  const code = qr.encode(link, { ecLevel: 'L' });
  assert.ok(code.version > 10, 'share QR uses the new versions: v' + code.version);
  assert.equal(code.size, 17 + 4 * code.version);
});

test('availability, tax and sold-out are validated, exported and revisioned', () => {
  storage.clear();
  const current = fresh('menu');
  current.resetToSeed();
  const doc = JSON.parse(current.exportJSON());
  doc.restaurant.taxPercent = 20;
  doc.restaurant.servicePercent = 5;
  doc.restaurant.pricesIncludeTax = true;
  doc.items[0].availableFrom = '07:00';
  doc.items[0].availableTo = '11:30';
  doc.items[1].soldOutOn = '2026-12-18';
  assert.equal(current.setMenu(doc).ok, true);
  const exported = JSON.parse(current.exportJSON());
  assert.equal(exported.restaurant.taxPercent, 20);
  assert.equal(exported.items[0].availableTo, '11:30');
  assert.equal(exported.items[1].soldOutOn, '2026-12-18');
  const revisions = current.listRevisions();
  assert.ok(revisions.some((rev) => /Sold out today/.test(rev.summary)), JSON.stringify(revisions));
  const broken = JSON.parse(current.exportJSON());
  broken.restaurant.taxPercent = 140;
  assert.equal(current.validateMenu(broken).ok, false);
  broken.restaurant.taxPercent = 20;
  broken.items[0].availableFrom = '7am';
  assert.equal(current.validateMenu(broken).ok, false);
  current.resetToSeed();
});

test('the pages carry the round-4 surfaces and modules', () => {
  const guest = read('index.html');
  for (const id of ['tax-row', 'service-row', 'tax-note', 'sheet-fav', 'reorder-box', 'reorder-confirm']) {
    assert.ok(guest.includes('id="' + id + '"'), 'index.html has #' + id);
  }
  for (const module of ['availability', 'pricing', 'favourites']) {
    assert.ok(guest.includes('js/' + module + '.js'), 'index.html loads js/' + module + '.js');
  }
  const admin = read('admin.html');
  for (const id of ['today-strip', 'health-warnings', 'panel-print', 'print-sheet']) {
    assert.ok(admin.includes('id="' + id + '"'), 'admin.html has #' + id);
  }
  assert.ok(admin.includes('data-panel="print"'));
  for (const module of ['availability', 'pricing', 'today', 'print']) {
    assert.ok(admin.includes('js/' + module + '.js'), 'admin.html loads js/' + module + '.js');
  }
  const css = read('styles.css');
  // 31.0 dropped the @page menu-sheet-a3 / 80mm ticket sizing (gap noted);
  // print-mode switching and the sheet docs remain.
  assert.match(css, /body\.print-mode \.print-sheet/);
  assert.match(css, /\.print-sheet-doc/);
  assert.match(css, /\.ticket\{/);
});
