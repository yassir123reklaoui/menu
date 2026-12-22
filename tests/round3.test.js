// Round 3: the round-2 defects that were fixed, the wiring between pages and
// modules, and the size of the JavaScript (reported, no longer capped).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const storage = new Map();
let refuse = false;
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => {
    if (refuse && String(v).length > 500) { const error = new Error('QuotaExceededError'); error.name = 'QuotaExceededError'; throw error; }
    storage.set(k, String(v));
  },
  removeItem: (k) => { storage.delete(k); },
};

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
function fresh(name) {
  for (const module of ['menu', 'orders', 'store']) delete require.cache[require.resolve('../js/' + module + '.js')];
  return require('../js/' + name + '.js');
}

const orders = require('../js/orders.js');
const hours = require('../js/hours.js');
const menu = require('../js/menu.js');
const order = require('../js/order.js');
const offers = require('../js/offers.js');

test('round 2 fix: "yesterday" is the previous calendar day, not 24 hours earlier', () => {
  // 2026-03-22 is a 23-hour day in Africa/Casablanca (00:00 -> 01:00 local).
  const tz = 'Africa/Casablanca';
  const now = hours.localToUtc(tz, 2026, 3, 23, 0, 30);
  assert.equal(orders.dayKey(now, tz), '2026-03-23');
  const log = [{ atMs: hours.localToUtc(tz, 2026, 3, 22, 20, 0), totalMinor: 4000 }];
  const summary = orders.summarize(log, now, tz);
  assert.deepEqual(summary.today, { count: 0, revenueMinor: 0 });
  assert.deepEqual(summary.yesterday, { count: 1, revenueMinor: 4000 }, 'the 22nd is yesterday, and its order is counted');
});

test('round 2 fix: a save the browser refused is reported, not called success', () => {
  storage.clear();
  refuse = false;
  let current = fresh('menu');
  current.resetToSeed();
  const before = current.exportJSON();
  refuse = true;
  const doc = JSON.parse(before);
  doc.restaurant.name.en = 'A'.repeat(4000);
  const result = current.setMenu(doc);
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /storage is full/);
  refuse = false;
  const reloaded = fresh('menu');
  assert.equal(reloaded.exportJSON(), before, 'storage still holds the previous menu');
  reloaded.resetToSeed();
});

test('offers are part of the menu document: validated, exported, imported', () => {
  storage.clear();
  const current = fresh('menu');
  current.resetToSeed();
  const doc = JSON.parse(current.exportJSON());
  doc.restaurant.offers = [{ id: 'x', code: 'SAVE10', kind: 'percent', value: 10, minSubtotalMinor: 0, active: true,
    name: { en: 'Ten off', ar: 'خصم', fr: 'Dix', es: 'Diez' } }];
  assert.equal(current.setMenu(doc).ok, true);
  assert.equal(JSON.parse(current.exportJSON()).restaurant.offers.length, 1);
  const broken = JSON.parse(current.exportJSON());
  broken.restaurant.offers[0].value = 140;
  assert.equal(current.validateMenu(broken).ok, false);
  assert.ok(current.validateMenu(broken).errors.some((e) => /percent must be 1\.\.100/.test(e)));
  const imported = current.importJSON(JSON.stringify(doc));
  assert.equal(imported.ok, true);
  assert.equal(current.getMenu().restaurant.offers[0].code, 'SAVE10');
  current.resetToSeed();
});

test('a discounted order carries subtotal, discount and code into message, log and CSV', () => {
  storage.clear();
  const log = fresh('orders');
  const priced = offers.evaluate([{ id: 'w', code: 'SAVE10', kind: 'percent', value: 10, active: true }],
    { subtotalMinor: 18300, code: 'SAVE10', day: '2026-12-18' });
  assert.equal(priced.totalMinor, 16470);
  const message = order.buildOrderMessage({
    restaurant: { name: 'Café Atlas', currency: 'MAD' },
    lines: [{ name: 'Chicken Tagine', qty: 1, priceMinor: 18300 }],
    table: '7', totalMinor: priced.totalMinor, subtotalMinor: 18300, discountMinor: priced.discountMinor, code: 'SAVE10', lang: 'en',
  });
  assert.match(message, /Subtotal: .*183\.00/);
  assert.match(message, /Discount \(SAVE10\): .*18\.30/);
  assert.match(message, /Total: .*164\.70/);
  const appended = log.append({ table: '7', currency: 'MAD', totalMinor: priced.totalMinor, subtotalMinor: 18300,
    discountMinor: priced.discountMinor, code: 'SAVE10', atMs: 1700000000000,
    lines: [{ itemId: 'tagine', name: 'Chicken Tagine', optionsLabel: '', note: '', qty: 1, unitMinor: 18300 }] });
  assert.equal(appended.order.subtotalMinor, 18300);
  assert.equal(appended.order.discountMinor, 1830);
  assert.equal(appended.order.code, 'SAVE10');
  const rows = log.toCSV(appended.orders).trim().split('\n');
  assert.equal(rows[0], 'time,table,status,outbox,item,options,note,qty,unit,line total');
  assert.match(rows[rows.length - 1], /Discount \(SAVE10\)/);
  assert.match(rows[rows.length - 1], /-18\.30$/);
});

test('the guest page carries search, offers, ticket and share, and loads their modules', () => {
  const html = read('index.html');
  for (const id of ['search-bar', 'search-input', 'cat-nav', 'offer-code', 'offer-apply', 'ticket-sheet', 'share-banner', 'share-save']) {
    assert.ok(html.includes('id="' + id + '"'), 'index.html has #' + id);
  }
  for (const module of ['search', 'offers', 'ticket', 'share']) {
    assert.ok(html.includes('js/' + module + '.js'), 'index.html loads js/' + module + '.js');
  }
});

test('the owner console carries the offers, analytics and share panels', () => {
  const html = read('admin.html');
  for (const panel of ['offers', 'analytics', 'share']) {
    assert.ok(html.includes('data-panel="' + panel + '"'), 'admin.html has the ' + panel + ' tab');
    assert.ok(html.includes('id="panel-' + panel + '"'), 'admin.html has the ' + panel + ' panel');
  }
  for (const module of ['offers', 'analytics', 'ticket', 'share']) {
    assert.ok(html.includes('js/' + module + '.js'), 'admin.html loads js/' + module + '.js');
  }
});

test('the service worker precaches every module that exists', () => {
  const source = read('sw.js');
  const listed = (source.match(/\.concat\(\[([^\]]+)\]/) || [])[1] || '';
  const names = listed.split(',').map((part) => part.trim().replace(/^'|'$/g, '')).filter(Boolean);
  const files = fs.readdirSync(path.join(root, 'js')).filter((f) => f.endsWith('.js')).map((f) => f.replace(/\.js$/, ''));
  for (const file of files) assert.ok(names.includes(file), 'sw.js precaches js/' + file + '.js');
  for (const name of names) assert.ok(files.includes(name), 'sw.js lists a module that exists: ' + name);
});

test('the JavaScript total is reported, and the 120 KB cap is gone', () => {
  let total = fs.statSync(path.join(root, 'sw.js')).size;
  for (const file of fs.readdirSync(path.join(root, 'js'))) {
    if (file.endsWith('.js')) total += fs.statSync(path.join(root, 'js', file)).size;
  }
  // Owner cancelled the 120 KB budget in round 3; round 4 crossed 200 KB
  // with five more modules, so the runaway guard moved with it.
  assert.ok(total < 2050000, 'a sanity ceiling only, the owner cancelled the 120 KB budget (v29.2.0 bug-79 strings): ' + total);
  assert.ok(total > 100000, 'the five round-3 modules are in the count: ' + total);
});
