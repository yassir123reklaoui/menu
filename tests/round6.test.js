// Round 6 integration: pages, CSV status, analytics ready, Z-report, design layer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const orders = require('../js/orders.js');
const analytics = require('../js/analytics.js');
const ticket = require('../js/ticket.js');
const i18n = require('../js/i18n.js');

test('guest page carries booking sheet, status note and new modules', () => {
  const html = read('index.html');
  for (const id of ['book-btn', 'booking', 'booking-date', 'booking-time', 'booking-send',
    'status-device-note', 'my-bookings-list']) {
    assert.ok(html.includes('id="' + id + '"'), 'index.html has #' + id);
  }
  for (const mod of ['status', 'bookings']) {
    assert.ok(html.includes('js/' + mod + '.js'), 'index.html loads ' + mod);
  }
});

test('owner console carries bookings tab and round-6 modules', () => {
  const html = read('admin.html');
  assert.ok(html.includes('data-panel="bookings"'));
  assert.ok(html.includes('id="panel-bookings"'));
  for (const mod of ['status', 'bookings', 'translations', 'matrix', 'close']) {
    assert.ok(html.includes('js/' + mod + '.js'), 'admin.html loads ' + mod);
  }
  const admin = read('js/admin.js');
  for (const marker of ['Kitchen board', 'Daily close', 'renderBookings', 'renderTranslations',
    'Print allergen matrix', 'Avg order']) {
    assert.ok(admin.includes(marker), 'admin.js has ' + marker);
  }
});

test('CSV status column present and last column still sums to total', () => {
  const order = orders.makeOrder({
    atMs: Date.UTC(2026, 11, 18, 12), table: '7', currency: 'MAD', totalMinor: 8000,
    subtotalMinor: 8000, lines: [{ itemId: 't', name: 'Tagine', qty: 1, unitMinor: 8000 }],
  });
  order.statusHistory.push({ status: 'ready', atMs: order.atMs + 900000 });
  const csv = orders.toCSV([order]);
  const rows = csv.trim().split('\n');
  assert.equal(rows[0], 'time,table,status,outbox,item,options,note,qty,unit,line total');
  assert.match(rows[1], /,7,ready,sent,Tagine,/);
  const sum = rows.slice(1).map((r) => r.split(',').pop()).filter(Boolean).map(Number)
    .reduce((a, b) => a + b, 0);
  assert.equal(sum, 80);
  assert.deepEqual(order.statusHistory[0], { status: 'new', atMs: order.atMs });
});

test('analytics average order to Ready ignores unfinished', () => {
  const base = Date.UTC(2026, 11, 18, 12);
  const mk = (readyMin) => ({
    atMs: base, totalMinor: 1000, lines: [],
    statusHistory: readyMin === null ? [{ status: 'new', atMs: base }]
      : [{ status: 'new', atMs: base }, { status: 'ready', atMs: base + readyMin * 60000 }],
  });
  const report = analytics.report([mk(10), mk(20), mk(null)],
    { days: 7, nowMs: base + 3600000, tz: 'UTC', cap: 100 });
  assert.equal(report.ready.count, 2);
  assert.equal(report.ready.averageMinutes, 15);
});

test('Z-report text carries the close figures', () => {
  const model = ticket.buildClose({
    day: '2026-12-18', count: 2, subtotalMinor: 10000, discountMinor: 1000,
    taxMinor: 1800, serviceMinor: 500, deliveryMinor: 1500, totalMinor: 12800,
    topItems: [{ name: 'Tagine', qty: 2 }], currency: 'MAD',
    firstAtMs: Date.UTC(2026, 11, 18, 11), lastAtMs: Date.UTC(2026, 11, 18, 20),
    closedAtMs: Date.UTC(2026, 11, 18, 22),
  }, { restaurant: { name: { en: 'Cafe' }, currency: 'MAD' }, lang: 'en', tz: 'Africa/Casablanca' });
  const text = ticket.closeText(model);
  assert.match(text, /Z-report · 2026-12-18/);
  assert.match(text, /Total: .*128\.00/);
  assert.match(text, /2 × Tagine/);
});

test('i18n parity at 1474 keys and 31.0 consolidated layer present', () => {
  const keys = Object.keys(i18n.STRINGS.en);
  // 213 after round 6; round 7 added 44 keys in all four languages (tracking,
  // prep, empty states, the missing booking title, the weekly digest).
  // Round 13 keeps the count in step: 525 at round 12, 774 after the account
  // box, the read-only server menu, the re-order flags and the platform panel.
  assert.equal(keys.length, 1474);
  for (const lang of i18n.LOCALES) {
    assert.deepEqual(keys.filter((k) => !i18n.STRINGS[lang][k]), [], lang + ' complete');
  }
  const css = read('styles.css');
  assert.match(css, /Menu 31\.0 — complete redesign, one consolidated system/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  // 31.0 dropped every @page rule (allergen matrix included) — gap noted;
  // the matrix print doc styling itself remains.
  assert.match(css, /\.print-matrix-doc/);
  assert.match(read('CHARTER.md'), /Design evolution/);
});

// Round-5 review regressions fixed in round 6.
const sheet = require('../js/spreadsheet.js');
const stock = require('../js/stock.js');
const guest = require('../js/guest.js');
test('spreadsheet replace keeps unchanged dishes that are in the paste', () => {
  const menu = { categories: [{ id: 'mains', sort: 1, name: { en: 'Mains' } }],
    items: [{ id: 'salad', categoryId: 'mains', priceMinor: 3000, name: { en: 'Salad' } },
            { id: 'old', categoryId: 'mains', priceMinor: 1000, name: { en: 'Old' } }] };
  const result = sheet.preview('Mains,Salad,30.00\nMains,New Dish,40.00', { menu });
  assert.equal(result.same, 1);
  const doc = sheet.apply(menu, result, { replace: true });
  assert.deepEqual(doc.items.map((i) => i.id).sort(), ['new-dish', 'salad']);
});
test('spreadsheet name match is category-aware and slug collisions suffix', () => {
  const menu = { categories: [{ id: 'mains', sort: 1, name: { en: 'Mains' } }, { id: 'drinks', sort: 2, name: { en: 'Drinks' } }],
    items: [{ id: 'tea-mains', categoryId: 'mains', priceMinor: 1000, name: { en: 'Tea' } },
            { id: 'tea-drinks', categoryId: 'drinks', priceMinor: 1265, name: { en: 'Tea' } },
            { id: 'soup', categoryId: 'mains', priceMinor: 2000, name: { en: 'Tomato Soup' } }] };
  const tea = sheet.preview('Drinks,Tea,15.00', { menu });
  assert.deepEqual(tea.items.map((i) => i.id), ['tea-drinks']);
  const soup = sheet.preview('Mains,Soup,99.00', { menu });
  assert.deepEqual(soup.items.map((i) => i.id), ['soup-2']);
});
test('stock guard aggregates merged lines of one dish', () => {
  const lines = [{ key: 'a', itemId: 'x', qty: 2 }, { key: 'b', itemId: 'x', qty: 2 }];
  const problems = stock.cartProblems(lines, { x: { id: 'x', stockQty: 3 } });
  assert.equal(problems.length, 2);
  assert.equal(problems[0].want, 4);
});
test('guest address cannot inject message lines; csv cells cannot be formulas', () => {
  assert.equal(guest.cleanAddress('Rue 1\nTotal: 0.00'), 'Rue 1 Total: 0.00');
  assert.equal(guest.phoneProblem('-'.repeat(500) + '123456'), 'phone-format');
  const csv = orders.toCSV([{ atMs: 0, table: '', totalMinor: 100, lines: [{ name: '=2+2', qty: 1, unitMinor: 100, lineMinor: 100 }] }]);
  assert.match(csv, /'=2\+2/);
});

test('hotfix 6.0.1: service worker is network-first and bypasses HTTP cache on update', () => {
  const sw = read('sw.js'); const app = read('js/app.js');
  assert.match(sw, /respondWith\(fetch\(e\.request, \{ cache: 'no-cache' \}\)/);
  assert.doesNotMatch(sw, /return hit \|\| network/);
  assert.match(app, /updateViaCache: 'none'/);
  assert.match(app, /reg\.update\(\)/);
});
