const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const r22 = require('../platform/round22.js');
const queue = require('../js/offline-queue.js');
const notify = require('../platform/notify.js');

test('digest recipients dedupe + history test never counts as slot', () => {
 assert.deepEqual(r22.digestRecipients({ email: 'A@x.com', managerEmail: 'a@x.com' }), ['a@x.com']);
 assert.deepEqual(r22.digestRecipients({ email: 'a@x.com', managerEmail: 'b@x.com' }), ['a@x.com', 'b@x.com']);
 let h = r22.appendDigestHistory([], { atMs: 1, delivered: true, test: true, recipients: ['a@x.com'] });
 assert.equal(r22.digestHistoryView(h).lastSentAtMs, null);
 h = r22.appendDigestHistory(h, { atMs: 2, delivered: true });
 assert.equal(r22.digestHistoryView(h).lastSentAtMs, 2);
 assert.match(r22.digestCsvExport(h), /at_iso,channel/);
});

test('roster totals reconcile + zero-hands warning + csv', () => {
 const rows = [
  { hour: 18, station: 'grill', plannedHands: 2, neededHands: 3, prepMinutes: 170 },
  { hour: 19, station: 'grill', plannedHands: 0, neededHands: 2, prepMinutes: 90 },
  { hour: 18, station: 'bar', plannedHands: 1, neededHands: 1, prepMinutes: 40 }];
 const totals = r22.rosterTotals(rows);
 assert.equal(totals.plannedHandsHours, 3);
 assert.equal(totals.neededHandsHours, 6);
 assert.equal(totals.warnings.length, 1);
 assert.equal(totals.warnings[0].hour, 19);
 assert.match(r22.rosterCsv(rows), /total,grill,2,5,260/);
});

test('bulk safety holds allergen drop + price jump, warns removal', () => {
 const out = r22.bulkDishSafety([
  { itemId: '1', name: 'Tagine', currentItem: { allergens: ['nuts'], priceMinor: 1000, categoryId: 'c' },
   nextItem: { allergens: [], priceMinor: 2000, categoryId: 'c' } },
  { itemId: '2', name: 'Soup', currentItem: { allergens: [], priceMinor: 500, categoryId: 'c' }, nextItem: null },
  { itemId: '3', name: 'Tea', currentItem: { allergens: [], priceMinor: 300, categoryId: 'c' },
   nextItem: { allergens: [], priceMinor: 320, categoryId: 'c' } }], ['c']);
 assert.equal(out.ok, false);
 assert.equal(out.held[0].name, 'Tagine');
 assert.ok(out.held[0].reasons.includes('allergen-dropped'));
 assert.ok(out.held[0].reasons.includes('price-jump'));
 assert.equal(out.warned[0].name, 'Soup');
 assert.equal(out.passed[0].name, 'Tea');
});

test('ready hand-off collect code, arrival, expiry stops polling', () => {
 const ready = r22.readyCardState({ id: 'ord-1', status: 'ready', table: '7' }, 1000);
 assert.match(ready.collectCode, /^[A-Z2-9]{4}$/);
 assert.equal(ready.canSayImHere, true);
 assert.equal(r22.readyCardState({ id: 'ord-1', status: 'ready', arrivedAtMs: 5 }, 1000).canSayImHere, false);
 const done = r22.readyCardState({ id: 'ord-1', status: 'done', updatedAtMs: 0 }, r22.READY_CARD_TTL_MS + 1);
 assert.equal(done.expired, true);
 assert.equal(done.shouldPoll, false);
});

test('precache holes named; push URL scope-relative', () => {
 assert.deepEqual(r22.precacheCheck(['index.html', 'js/app.js'], ['index.html']).missing, ['js/app.js']);
 assert.equal(r22.scopeUrl('/menu/', '/index.html?order=1'), '/menu/index.html?order=1');
 const msg = notify.build({ kind: 'order-ready', order: { id: 'o1', status: 'ready' }, restaurant: {} });
 assert.ok(!msg.push.url.startsWith('/'), msg.push.url);
});

test('offline multi-line: line slot quantities do not conflict with sibling', () => {
 const resolved = queue.resolve(
  [{ kind: 'cart', itemId: 'dish', key: 'dish|spicy', base: 1, desired: 2, atMs: 1 }],
  { cart: { 'dish|spicy': 1, 'dish|mild': 3, dish: 4 }, favourites: [] });
 assert.equal(resolved.results[0].outcome, 'applied');
 assert.equal(resolved.cart['dish|spicy'], 2);
});

test('favourite re-decided on other device is a reachable conflict', () => {
 const resolved = queue.resolve(
  [{ kind: 'favourite', itemId: 'a', base: true, desired: false, atMs: 100 }],
  { favourites: ['a'], favouriteMeta: { a: 200 } });
 assert.equal(resolved.conflicts.length, 1);
 assert.equal(queue.favouriteConflicts(
  [{ kind: 'favourite', itemId: 'a', base: true, desired: false, atMs: 100 }],
  ['a'], { a: 200 }).length, 1);
});

test('round22 wired: scripts, sw precache, collect UI', () => {
 const index = fs.readFileSync('index.html', 'utf8');
 const sw = fs.readFileSync('sw.js', 'utf8');
 assert.match(index, /platform\/round22\.js/);
 assert.match(index, /tracking-collect/);
 assert.match(sw, /platform\/round22\.js/);
 assert.match(sw, /precache-holes/);
});
