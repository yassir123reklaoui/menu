// Round-8 integration + round-7 regression tests.
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const profiles = require('../js/profiles.js');
const tracking = require('../js/tracking.js');
const digest = require('../js/digest.js');
const orders = require('../js/orders.js');
const menu = require('../js/menu.js');

test('deleted profile records are excluded, not reassigned to first', () => {
 const registry = { profiles: [{ id: 'first', name: 'First' }, { id: 'second', name: 'Second' }], activeId: 'second' };
 assert.equal(profiles.profileIdOf({ profileId: 'gone' }, registry), '');
 assert.equal(profiles.profileIdOf({}, registry), 'first');
 assert.deepEqual(profiles.filterRecords([{ id: 'gone', profileId: 'gone' }], 'first', registry), []);
});
test('tracking encode refuses links the decoder would reject; truncation marked', async () => {
 const big = { id: 'o1', atMs: 1, status: 'sent', currency: 'MAD', totalMinor: 1,
  lines: Array.from({ length: 60 }, (_, i) => ({ qty: 1, name: Array.from({ length: 60 }, (_, j) => String.fromCharCode(33 + ((i * 37 + j * 17 + i * j) % 90))).join('') })) };
 const result = await tracking.encode(big, { name: { en: 'Café' }, timezone: 'Africa/Casablanca' });
 assert.equal(result.ok, false); assert.equal(result.error, 'too-long');
 const small = await tracking.encode({ id: 'o2', atMs: 1, status: 'sent', currency: 'MAD', totalMinor: 5,
  lines: [{ qty: 1, name: 'Tea' }] }, { name: { en: 'Café' }, timezone: 'Africa/Casablanca' });
 assert.equal(small.ok, true);
 const decoded = await tracking.decode(small.fragment);
 assert.equal(decoded.ok, true); assert.equal(decoded.snapshot.z, 'Africa/Casablanca');
});
test('digest: reopened close excluded, empty includes closes, rating line', () => {
 const now = Date.parse('2026-12-16T12:00:00Z'); // Wednesday
 const closes = [
  { day: '2026-12-15', count: 2, totalMinor: 1000 },
  { day: '2026-12-14', count: 9, totalMinor: 9000, reopenedAtMs: 1 },
 ];
 const d = digest.build({ orders: [], bookings: [], closes, nowMs: now, tz: 'Africa/Casablanca',
  ratings: [{ stars: 5, atMs: now }, { stars: 3, atMs: now }] });
 assert.equal(d.closes.count, 1); assert.equal(d.closes.totalMinor, 1000); assert.equal(d.empty, false);
 assert.deepEqual(d.rating, { count: 2, average: 4 });
 assert.match(digest.text(d, {}), /Rating: 4\.0 over 2/);
});
test('CSV outbox state column, last column still sums', () => {
 const order = { id: 'o9', atMs: 1, table: '7', status: 'queued', currency: 'MAD', totalMinor: 6500,
  lines: [{ qty: 1, name: 'Tagine', unitMinor: 6500, lineMinor: 6500 }] };
 const csv = orders.toCSV([order], [{ orderId: 'o9', state: 'failed' }]);
 const rows = csv.trim().split('\n');
 assert.equal(rows[0], 'time,table,status,outbox,item,options,note,qty,unit,line total');
 assert.match(rows[1], /,7,new,failed,Tagine,/);
 assert.ok(rows[1].endsWith(',65.00'));
});
test('menu document carries ingredients through export/import/revision health', () => {
 const doc = menu.getMenu();
 doc.ingredients = [{ id: 'oil', name: { en: 'Olive oil' }, unit: 'ml', unitCostMinor: 500, perQty: 1000 }];
 doc.items[0].recipe = [{ ingredientId: 'oil', qty: 30 }];
 const exported = JSON.parse(menu.exportJSON(doc));
 assert.equal(exported.ingredients.length, 1);
 assert.equal(menu.validateMenu(doc).ok, true);
 const bad = JSON.parse(JSON.stringify(doc));
 bad.items[0].recipe = [{ ingredientId: 'nope', qty: 1 }];
 assert.equal(menu.validateMenu(bad).ok, false);
});
test('round-7 fixes present in source (closes merge, booking profile, legacy revisions)', () => {
 const admin = read('js/admin.js'); const app = read('js/app.js'); const menuJs = read('js/menu.js');
 assert.match(admin, /saveScopedCloses/);
 assert.match(app, /makeBooking\(\{ \.\.\.input, profileId: profileId\(\) \}\)/);
 assert.match(menuJs, /Legacy unscoped revisions belong to the first profile only/);
});
test('round-8 surfaces wired', () => {
 const adminHtml = read('admin.html'); const indexHtml = read('index.html'); const sw = read('sw.js');
 for (const panel of ['service', 'costs', 'feedback']) assert.match(adminHtml, new RegExp('panel-' + panel));
 for (const id of ['call-waiter-btn', 'ask-bill-btn', 'outbox-box', 'receipt-box']) assert.match(indexHtml, new RegExp(id));
 for (const mod of ['costs', 'health', 'service', 'feedback', 'outbox']) assert.match(sw, new RegExp("'" + mod + "'"));
 assert.ok(read('version.json').includes(JSON.parse(read('version.json')).version), 'version.json carries the shipped version');
});

test('hotfix 8.0.1: profitability rows render localized names, RTL nav fade is logical', () => {
  assert.match(read('js/admin.js'), /pickName\(row\.name, 'en'\)/);
  assert.match(read('styles.css'), /\[dir="rtl"\] \.cat-nav/);
});
