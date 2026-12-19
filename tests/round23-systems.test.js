// Round 23: tables as objects, reservations as a workflow, payments as records
// and customers as an aggregation. Each module is pure; the console persists.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const tables = require('../js/tables.js');
const reservations = require('../js/reservations.js');
const payments = require('../js/payments.js');
const customers = require('../js/customers.js');
const i18n = require('../js/i18n.js');

test('round23: the label list migrates to tables with seats and a state', () => {
 const list = tables.migrate('1, 2, A3');
 assert.equal(list.length, 3);
 assert.equal(list[0].label, '1');
 assert.equal(list[0].seats, 4, 'a migrated table seats four');
 assert.equal(list[0].state, 'free');
 assert.equal(tables.stats(list).seats, 12);
});

test('round23: a party is seated, refused when too big, and the table clears', () => {
 const list = tables.migrate('1,2');
 const tooBig = tables.seat(list, tables.byId(list, '1').id, { partySize: 9 });
 assert.equal(tooBig.ok, false);
 assert.equal(tooBig.reason, 'too-small');
 const seated = tables.seat(list, tables.byId(list, '1').id, { partySize: 3 });
 assert.equal(seated.ok, true);
 assert.equal(tables.stats(seated.tables).counts.seated, 1);
 assert.equal(tables.stats(seated.tables).guests, 3);
 const again = tables.seat(seated.tables, tables.byId(list, '1').id, { partySize: 2 });
 assert.equal(again.ok, false, 'a seated table cannot be seated twice');
 const cleared = tables.free(seated.tables, tables.byId(list, '1').id);
 assert.equal(tables.stats(cleared).counts.free, 2);
});

test('round23: a table carries its own QR link', () => {
 assert.equal(tables.qrLink('https://x.test/menu/index.html', { label: 'A3' }), 'https://x.test/menu/index.html?table=A3');
});

test('round23: a reservation only moves along legal edges', () => {
 const floor = tables.migrate('1');
 const list = reservations.clean([{ id: 'r1', atMs: 1000, partySize: 2, name: 'Sara', state: 'requested' }]);
 assert.equal(reservations.transition(list, 'r1', 'seated').ok, false, 'requested cannot jump to seated');
 const confirmed = reservations.transition(list, 'r1', 'confirmed');
 assert.equal(confirmed.ok, true);
 assert.equal(reservations.transition(confirmed.reservations, 'r1', 'declined').ok, false, 'a confirmed booking is not declined');
 // Round 25 fix 3: seating needs a table, so the booking takes one first.
 assert.equal(reservations.transition(confirmed.reservations, 'r1', 'seated').reason, 'no-table');
 const assigned = reservations.assignTable(tables, floor, confirmed.reservations, 'r1', tables.byId(floor, '1').id);
 assert.equal(assigned.ok, true);
 assert.equal(reservations.transition(assigned.reservations, 'r1', 'seated').ok, true);
});

test('round23: availability counts capacity, and assignment checks seats and clashes', () => {
 const list = tables.migrate('1,2,3');
 const at = Date.UTC(2026, 11, 20, 19, 0);
 const held = reservations.clean([{ id: 'r1', atMs: at, partySize: 2, name: 'A', state: 'confirmed', tableId: tables.byId(list, '1').id }]);
 const slots = reservations.availability({ tablesModule: tables, tables: list, reservations: held, fromMs: at, toMs: at + 2 * 3600000, partySize: 4 });
 assert.ok(slots.length >= 1);
 assert.ok(!slots[0].tables.includes(tables.byId(list, '1').id), 'a confirmed booking holds its table');
 const big = reservations.clean([{ id: 'r2', atMs: at, partySize: 9, name: 'B', state: 'confirmed' }]);
 const tooSmall = reservations.assignTable(tables, list, big, 'r2', tables.byId(list, '1').id);
 assert.equal(tooSmall.ok, false);
 assert.equal(tooSmall.reason, 'too-small');
 const clash = reservations.assignTable(tables, list, held.concat(reservations.clean([{ id: 'r3', atMs: at, partySize: 2, name: 'C', state: 'confirmed' }])), 'r3', tables.byId(list, '1').id);
 assert.equal(clash.ok, false);
 assert.equal(clash.reason, 'clash');
});

test('round23: a payment records the tender and the amount, and can be undone', () => {
 const paid = payments.record({}, { tender: 'card', amountMinor: 6500, atMs: 5 });
 assert.equal(paid.status, 'paid');
 assert.equal(paid.tender, 'card');
 assert.equal(paid.amountMinor, 6500);
 assert.equal(payments.unpay(paid).status, 'unpaid');
});

test('round23: a split bill is paid share by share and only closes when all are paid', () => {
 let value = payments.setShares({}, [{ id: 's1', amountMinor: 3000 }, { id: 's2', amountMinor: 3500 }]);
 value = payments.payShare(value, 's1', 'card');
 assert.equal(value.status, 'unpaid', 'one share paid is not a paid bill');
 assert.equal(value.amountMinor, 3000);
 value = payments.payShare(value, 's2', 'card');
 assert.equal(value.status, 'paid');
 assert.equal(value.amountMinor, 6500);
 assert.equal(value.tender, 'card');
});

test('round23: the close reconciles cash, card and what is still owed', () => {
 const rows = [
  { totalMinor: 6500, payment: { status: 'paid', tender: 'cash', amountMinor: 6500 } },
  { totalMinor: 7000, payment: { status: 'paid', tender: 'card', amountMinor: 7000 } },
  { totalMinor: 4000, payment: { status: 'unpaid' } },
  { totalMinor: 6000, payment: { status: 'unpaid', shares: [{ id: 'a', amountMinor: 3000, paid: true, tender: 'cash' }, { id: 'b', amountMinor: 3000, paid: false }] } },
 ];
 const totals = payments.reconcile(rows);
 assert.equal(totals.cashMinor, 9500);
 assert.equal(totals.cardMinor, 7000);
 assert.equal(totals.unpaidMinor, 7000);
 assert.equal(totals.paidCount, 2);
 assert.equal(totals.unpaidCount, 2);
 assert.equal(totals.splitCount, 1);
});

test('round23: customers are one record per phone, whatever the format', () => {
 assert.equal(customers.phoneKey('0707240496'), customers.phoneKey('+212 707 240 496'));
 const rows = customers.record([
  { atMs: 1, guestName: 'Sara', guestPhone: '0707240496', totalMinor: 6500, lines: [{ name: 'Tagine', qty: 2 }, { name: 'Tea', qty: 1 }] },
  { atMs: 2, guestName: 'Sara', guestPhone: '+212707240496', totalMinor: 4000, lines: [{ name: 'Tagine', qty: 1 }] },
  { atMs: 3, guestName: 'Omar', guestPhone: '0611223344', totalMinor: 3000, lines: [{ name: 'Msemen', qty: 1 }] },
 ]);
 assert.equal(rows.length, 2);
 const sara = rows.find((row) => row.name === 'Sara');
 assert.equal(sara.orders, 2);
 assert.equal(sara.spendMinor, 10500);
 assert.equal(sara.repeat, true);
 assert.equal(sara.favourites[0].name, 'Tagine');
 assert.equal(sara.favourites[0].qty, 3);
 assert.equal(customers.summary([{ atMs: 1, guestName: 'A', guestPhone: '0600000000', totalMinor: 100 }]).customers, 1);
});

test('round23: every new string exists in four languages with the same placeholders', () => {
 const keys = Object.keys(i18n.STRINGS.en).filter((key) => key.startsWith('admin.r23.'));
 assert.ok(keys.length >= 40, 'the round-23 keys are present, found ' + keys.length);
 for (const key of keys) {
  const en = i18n.STRINGS.en[key];
  for (const lang of ['ar', 'fr', 'es']) {
   const value = i18n.STRINGS[lang][key];
   assert.equal(typeof value, 'string', lang + ' has ' + key);
   const ph = (en.match(/\{\w+\}/g) || []).sort().join(',');
   const other = (value.match(/\{\w+\}/g) || []).sort().join(',');
   assert.equal(other, ph, lang + ' ' + key + ' keeps the placeholders');
  }
  assert.match(i18n.STRINGS.ar[key], /[\u0600-\u06FF]/, 'Arabic for ' + key);
 }
 // The console labels written as English source text are translated too.
 for (const source of ['No tables yet. Add the first one.', 'No open reservations.',
  'Sign in to the platform to read the audit trail and the staff list.']) {
  for (const lang of ['ar', 'fr', 'es']) {
   assert.equal(typeof i18n.SOURCE_TEXT[lang][source], 'string', lang + ' translates ' + source);
  }
 }
});

test('round23: the console wires the four systems into their panels', () => {
 const admin = read('js/admin.js');
 const html = read('admin.html');
 assert.match(admin, /function renderFloor\(/);
 assert.match(admin, /function renderStaff\(/);
 assert.match(admin, /function paymentControls\(/);
 assert.match(admin, /function renderCustomers\(/);
 assert.match(admin, /MenuTables\.migrate\(doc\.restaurant\.tables \|\| \[\]\)/, 'the old label list migrates');
 assert.match(admin, /MenuPayments\.reconcile\(rows\)/, 'the close reads the recorded payments');
 assert.ok(html.includes('data-panel="floor"') && html.includes('id="panel-floor"'));
 assert.ok(html.includes('data-panel="staff"') && html.includes('id="panel-staff"'));
 for (const script of ['js/tables.js', 'js/reservations.js', 'js/payments.js', 'js/customers.js']) {
  assert.ok(html.includes(script), 'the console loads ' + script);
  assert.ok(read('sw.js').includes("'" + script.replace('js/', '').replace('.js', '') + "'"), 'the shell precaches ' + script);
 }
});
