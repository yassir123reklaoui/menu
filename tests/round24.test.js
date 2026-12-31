const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Delivery = require('../js/delivery.js');
const Loyalty = require('../js/loyalty.js');
const Branches = require('../js/branches.js');
const Import = require('../js/menu-import.js');
const i18n = require('../js/i18n.js');

test('delivery quote: zone fee, per-km, free threshold, refusals', () => {
 const zones = [{ id: 'a', maxKm: 3, feeMinor: 1000, perKmMinor: 200, minOrderMinor: 4000, freeAboveMinor: 20000 },
  { id: 'b', maxKm: 10, feeMinor: 2000, perKmMinor: 300, minOrderMinor: 6000 }];
 assert.equal(Delivery.quote(zones, 2, 10000).feeMinor, 1200);
 assert.equal(Delivery.quote(zones, 2, 25000).feeMinor, 0);
 assert.equal(Delivery.quote(zones, 12, 10000).reason, 'outside-zones');
 assert.equal(Delivery.quote(zones, 2, 1000).reason, 'below-minimum');
 assert.ok(Delivery.haversineKm({ lat: 35.58, lng: -5.36 }, { lat: 35.61, lng: -5.28 }) > 5);
});
test('delivery driver assignment respects capacity; states are legal-only', () => {
 const drivers = [{ id: 'd1', name: 'Omar', capacity: 1 }, { id: 'd2', name: 'Sara', capacity: 2 }];
 const busy = [{ driverId: 'd1', state: 'on-the-way' }, { driverId: 'd2', state: 'ready' }];
 assert.equal(Delivery.assignDriver(drivers, busy).driver.id, 'd2');
 assert.equal(Delivery.assignDriver(drivers, [...busy, { driverId: 'd2', state: 'ready' }]).ok, false);
 assert.equal(Delivery.transition({ state: 'placed' }, 'delivered').ok, false);
 assert.equal(Delivery.transition({ state: 'ready' }, 'picked-up', 5).delivery.history[0].atMs, 5);
});
test('loyalty earn is idempotent, tiers multiply, redeem is capped', () => {
 let r = Loyalty.earn([], { id: 'o1', totalMinor: 10000 }, null, 1000);
 assert.equal(r.points, 100);
 assert.equal(Loyalty.earn(r.ledger, { id: 'o1', totalMinor: 10000 }).ok, false);
 const q = Loyalty.redeemQuote(r.ledger, 10000, null, 2000);
 assert.equal(q.points, 100); assert.equal(q.discountMinor, 1000);
 const spent = Loyalty.redeem(r.ledger, 100, 10000, null, 3000);
 assert.equal(Loyalty.balance(spent.ledger, 4000).points, 0);
 assert.equal(Loyalty.tierFor(1600).id, 'gold');
 assert.equal(Loyalty.redeemQuote([], 10000).reason, 'below-minimum');
});
test('branches: per-branch menu overrides never mutate base; picker sorts', () => {
 const items = [{ id: 'a', priceMinor: 5000 }, { id: 'b', priceMinor: 3000 }];
 const branch = { id: 'x', name: 'X', overrides: { a: { priceMinor: 5500 }, b: { available: false } } };
 const menu = Branches.menuFor(branch, items);
 assert.equal(menu.length, 1); assert.equal(menu[0].priceMinor, 5500);
 assert.equal(items[0].priceMinor, 5000);
 const picked = Branches.picker([
  { id: 'far', name: 'Far', lat: 36, lng: -5 }, { id: 'near', name: 'Near', lat: 35.59, lng: -5.36 },
  { id: 'off', name: 'Off', active: false }], { lat: 35.5889, lng: -5.3626 }, null);
 assert.deepEqual(picked.map((b) => b.id), ['near', 'far']);
});
test('menu import: parse headings/csv, preview dedupe, apply + rollback', () => {
 const parsed = Import.parse('# Pizza\nMargherita 65\nDiavola,75,Pizza\nMargherita 70\nMystery dish');
 assert.equal(parsed.items.length, 4);
 assert.equal(parsed.warnings.length, 1);
 const existing = [{ id: 'm', name: { en: 'Margherita' }, priceMinor: 6000 }];
 const prev = Import.preview(parsed, existing);
 assert.equal(prev.counts['price-change'], 1);
 assert.equal(prev.counts['duplicate-in-file'], 1);
 assert.equal(prev.counts.add, 2);
 const applied = Import.apply(prev.rows, existing);
 assert.equal(applied.items.find((i) => i.id === 'm').priceMinor, 6500);
 assert.equal(applied.rollback[0].priceMinor, 6000);
 assert.equal(applied.added, 1); // Diavola only; no-price dish skipped
});
test('round24 i18n exact in four languages; 31.0 CSS both themes', () => {
 for (const lang of i18n.LOCALES)
  for (const key of Object.keys(i18n.STRINGS.en).filter((k) => k.startsWith('r24.')))
   assert.notEqual(i18n.t(lang, key), key, lang + '.' + key);
 const css = fs.readFileSync(__dirname + '/../styles.css', 'utf8');
 assert.match(css, /Menu 31\.0 — complete redesign, one consolidated system/);
 assert.match(css, /--bg:#F7F3EA; --card:#FFFFFF/);
 assert.match(css, /html\[data-theme="dark"\]\{\s*--bg:#0D1712; --card:#16241C/);
 assert.match(css, /\.rail-photo,\.rail-icon\{width:26px;height:26px;border-radius:50%/);
 assert.match(css, /\.r24-side\{position:fixed;z-index:95/);
});
