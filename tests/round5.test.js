// Round 5: the wiring — pages, version, migration, validation, and the strip
// agreeing with the guest badge under a closure.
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
const today = require('../js/today.js');
const closures = require('../js/closures.js');
const hours = require('../js/hours.js');

test('the guest page carries the round-5 surfaces and modules', () => {
  const guest = read('index.html');
  for (const id of ['closure-banner', 'diet-bar', 'diet-chips', 'guest-box', 'guest-name', 'guest-phone',
   'fulfilment-box', 'address-box', 'address', 'delivery-row', 'cart-delivery']) {
   assert.ok(guest.includes('id="' + id + '"'), 'index.html has #' + id);
  }
  for (const module of ['tags', 'closures', 'guest', 'stock', 'filters']) {
   assert.ok(guest.includes('js/' + module + '.js'), 'index.html loads js/' + module + '.js');
  }
});

test('the console carries the round-5 modules', () => {
  const admin = read('admin.html');
  for (const module of ['tags', 'closures', 'guest', 'stock', 'spreadsheet']) {
   assert.ok(admin.includes('js/' + module + '.js'), 'admin.html loads js/' + module + '.js');
  }
  const code = read('js/admin.js');
  assert.match(code, /Holiday closures and special hours/);
  assert.match(code, /Import from a spreadsheet/);
  assert.match(code, /Delivery fee/);
  assert.match(code, /Stock left/);
  assert.match(code, /Dietary tags/);
});

test('every module on disk is precached by the service worker', () => {
  const sw = read('sw.js');
  const modules = fs.readdirSync(path.join(root, 'js')).filter((name) => name.endsWith('.js'));
  for (const name of modules) assert.ok(sw.includes("'" + name.replace(/\.js$/, '') + "'"), 'sw.js precaches js/' + name);
  const shipped = JSON.parse(read('version.json')).version;
  assert.ok(sw.includes("VERSION = '" + shipped + "'"), 'sw.js carries the shipped version');
});

test('the version is the same everywhere', () => {
  const version = JSON.parse(read('version.json')).version;
  assert.equal(JSON.parse(read('package.json')).version, version);
  assert.ok(/^\d+\.\d+\.\d+$/.test(version), 'a semantic version: ' + version);
  assert.match(read('js/app.js'), new RegExp("const VERSION = '" + version.replace(/\./g, '\\.') + "'"));
});

test('closures, special hours, delivery and stock survive export and import', () => {
  const current = fresh('menu');
  current.resetToSeed();
  const doc = JSON.parse(current.exportJSON());
  doc.restaurant.closures = [{ id: 'eid', from: '2026-12-24', to: '2026-12-26', reason: { en: 'Annual break', ar: 'عطلة' } }];
  doc.restaurant.specialHours = { '2026-12-31': [['18:00', '02:00']] };
  doc.restaurant.deliveryEnabled = true;
  doc.restaurant.deliveryFeeMinor = 1500;
  doc.restaurant.deliveryFreeOverMinor = 15000;
  doc.items[0].stockQty = 3;
  doc.items[1].diet = ['vegan'];
  assert.equal(current.setMenu(doc).ok, true, JSON.stringify(current.setMenu(doc).errors));
  const exported = JSON.parse(current.exportJSON());
  assert.equal(exported.restaurant.closures[0].reason.ar, 'عطلة');
  assert.deepEqual(exported.restaurant.specialHours['2026-12-31'], [['18:00', '02:00']]);
  assert.equal(exported.restaurant.deliveryFeeMinor, 1500);
  assert.equal(exported.items[0].stockQty, 3);
  assert.deepEqual(exported.items[1].diet, ['vegan']);
  const imported = current.importJSON(JSON.stringify(exported));
  assert.equal(imported.ok, true);
  current.resetToSeed();
});

test('a document from round 4 migrates to the round-5 shape', () => {
  const current = fresh('menu');
  const old = JSON.parse(current.exportJSON());
  delete old.restaurant.closures;
  delete old.restaurant.specialHours;
  delete old.restaurant.deliveryEnabled;
  delete old.restaurant.deliveryFeeMinor;
  delete old.restaurant.deliveryFreeOverMinor;
  delete old.restaurant.lowStockThreshold;
  old.items.forEach((item) => { delete item.stockQty; delete item.diet; });
  const migrated = current.migrate(old);
  assert.deepEqual(migrated.restaurant.closures, []);
  assert.deepEqual(migrated.restaurant.specialHours, {});
  assert.equal(migrated.restaurant.deliveryEnabled, false);
  assert.equal(migrated.restaurant.deliveryFeeMinor, 0);
  assert.equal(migrated.restaurant.lowStockThreshold, 3);
  assert.equal(current.validateMenu(migrated).ok, true);
});

test('a broken closure or special hours block the whole document', () => {
  const current = fresh('menu');
  const doc = JSON.parse(current.exportJSON());
  doc.restaurant.closures = [{ id: 'a', from: '2026-12-26', to: '2026-12-24', reason: { en: 'x' } }];
  assert.equal(current.validateMenu(doc).ok, false);
  doc.restaurant.closures = [];
  doc.restaurant.specialHours = { '2026-12-31': [['25:00', '14:00']] };
  assert.equal(current.validateMenu(doc).ok, false);
});

test('the today strip and the guest badge agree under a closure', () => {
  const doc = JSON.parse(fresh('menu').exportJSON());
  doc.restaurant.hours = { mon: [], tue: [['11:30', '15:00']], wed: [['11:30', '15:00']], thu: [['11:30', '15:00']],
   fri: [['11:30', '15:00']], sat: [['11:30', '15:00']], sun: [['11:30', '15:00']] };
  doc.restaurant.closures = [{ id: 'x', from: '2026-12-24', to: '2026-12-26', reason: { en: 'Annual break' } }];
  const nowMs = hours.localToUtc('Africa/Casablanca', 2026, 12, 25, 12, 0);
  const guest = closures.status(doc.restaurant, nowMs, doc.restaurant.timezone);
  const { strip } = today.select({ menu: doc, orders: [], revisions: [], nowMs });
  assert.equal(guest.open, false);
  assert.equal(strip.open, false);
  assert.equal(strip.closedReason.en, 'Annual break');
  assert.equal(strip.reopensDayKey, guest.reopensDayKey);
});

test('stock at zero makes the item sold out for the guest and warns the owner', () => {
  const doc = JSON.parse(fresh('menu').exportJSON());
  doc.items[0].stockQty = 0;
  const nowMs = Date.UTC(2026, 11, 18, 12, 0);
  const { warnings } = today.select({ menu: doc, orders: [], revisions: [], nowMs, shareLength: 10 });
  assert.ok(warnings.some((warning) => warning.id === 'low-stock'), JSON.stringify(warnings));
  const availability = require('../js/availability.js');
  assert.equal(availability.status(doc.items[0], nowMs, doc.restaurant.timezone).reason, 'sold-out');
});

test('ROUND-5.md and the architecture describe what landed', () => {
  const round = read('ROUND-5.md');
  for (const task of ['Holiday closures', 'Guest details', 'Stock counts', 'spreadsheet', 'Dietary tags']) {
   assert.ok(round.includes(task), 'ROUND-5.md covers ' + task);
  }
  const architecture = read('ARCHITECTURE.md');
  for (const module of ['closures', 'guest', 'stock', 'spreadsheet', 'filters', 'tags']) {
   assert.ok(architecture.includes(module + '.js'), 'ARCHITECTURE.md names ' + module + '.js');
  }
  assert.match(architecture, /## Round 5 modules/);
});
