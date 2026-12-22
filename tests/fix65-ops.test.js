// Fix-65 ops subset: bugs 3, 4, 15-21, 24, 25, 44, 45, 47-52, 54.
// Pure modules only (kitchen, orders, payments, customers, analytics,
// admin29, till, reservations, waitlist, tables, pin); the admin.js wiring
// each fix needs is listed in the handoff report, not asserted here.
const test = require('node:test');
const assert = require('node:assert/strict');

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => { storage.set(k, String(v)); },
  removeItem: (k) => { storage.delete(k); },
};

const kitchen = require('../js/kitchen.js');
const orders = require('../js/orders.js');
const payments = require('../js/payments.js');
const customers = require('../js/customers.js');
const analytics = require('../js/analytics.js');
const admin29 = require('../js/admin29.js');
const till = require('../js/till.js');
const reservations = require('../js/reservations.js');
const waitlist = require('../js/waitlist.js');
const tables = require('../js/tables.js');
const pin = require('../js/pin.js');

const NOW = Date.UTC(2026, 11, 22, 12, 0);
const order = (id, extra) => ({
  id, atMs: NOW - 600000, table: '4', totalMinor: 10000, currency: 'MAD',
  status: 'sent', lines: [{ itemId: 'tagine', name: 'Tagine', qty: 1, unitMinor: 10000, lineMinor: 10000 }],
  statusHistory: [{ status: 'new', atMs: NOW - 600000 }],
  ...(extra || {}),
});
const enabledIds = (actions) => actions.filter((a) => a.enabled).map((a) => a.id);

test('bug 3: board cards advance individually past Preparing', () => {
  const view = kitchen.boardView({
    nowMs: NOW,
    orders: [
      order('prep', { statusHistory: [{ status: 'new', atMs: NOW }, { status: 'preparing', atMs: NOW }] }),
      order('ready', { kitchenStatus: 'ready' }),
      order('served', { statusHistory: [{ status: 'new', atMs: NOW }, { status: 'preparing', atMs: NOW }, { status: 'ready', atMs: NOW }, { status: 'served', atMs: NOW }] }),
      order('queued', { status: 'queued', message: 'hi', statusHistory: [{ status: 'new', atMs: NOW }, { status: 'preparing', atMs: NOW }] }),
    ],
    outbox: [{ orderId: 'queued', message: 'hi' }],
  });
  const byId = {};
  for (const column of view.columns) for (const card of column.orders) byId[card.id] = card;
  assert.deepEqual(enabledIds(byId.prep.actions), ['move:ready', 'move:cancelled', 'undo', 'copy-tracking']);
  assert.deepEqual(enabledIds(byId.ready.actions), ['move:done', 'copy-tracking']);
  assert.ok(enabledIds(byId.served.actions).includes('undo'));
  assert.ok(enabledIds(byId.queued.actions).includes('send'));
  assert.ok(enabledIds(byId.queued.actions).includes('move:ready'));
  // Normalising twice loses nothing, and the gate agrees with the buttons.
  assert.equal(kitchen.normalise(kitchen.normalise(order('x', { kitchenStatus: 'ready' }))).status, 'ready');
  assert.equal(kitchen.canTransition(order('x', { kitchenStatus: 'preparing' }), 'ready'), true);
  assert.equal(kitchen.canTransition(order('x', { kitchenStatus: 'preparing' }), 'preparing'), false);
  assert.equal(kitchen.kitchenStatus(order('x', {
    statusHistory: [{ status: 'new', atMs: NOW }, { status: 'preparing', atMs: NOW }],
  })), 'preparing');
});

test('bug 4: cancelled orders leave New and every money total', () => {
  const cancelled = order('gone', { totalMinor: 500000, kitchenStatus: 'cancelled', guestName: 'A', guestPhone: '0707240496' });
  const historyCancelled = order('gone2', {
    totalMinor: 500000,
    statusHistory: [{ status: 'new', atMs: NOW }, { status: 'cancelled', atMs: NOW }],
  });
  const view = kitchen.boardView({ orders: [cancelled, historyCancelled, order('live')], nowMs: NOW });
  assert.equal(view.counts.new, 1);
  assert.equal(view.cancelledCount, 2);
  assert.equal(view.total, 1);
  assert.equal(orders.kitchenStatus(cancelled), 'cancelled');
  assert.equal(orders.summarize([cancelled, order('live', { atMs: NOW })], NOW, 'UTC').today.revenueMinor, 10000);
  assert.match(orders.toCSV([cancelled]), /,cancelled,/);
  assert.equal(customers.record([cancelled]).length, 0);
  const totals = payments.reconcile([
    { ...cancelled, payment: { status: 'paid', tender: 'cash', amountMinor: 500000 } },
    { ...order('live'), payment: null },
  ]);
  assert.equal(totals.cashMinor, 0);
  assert.equal(totals.unpaidMinor, 10000);
  assert.equal(admin29.kitchenStatus(historyCancelled), 'cancelled');
  assert.equal(admin29.boardColumns([cancelled, order('live')], {}, NOW).cancelled.length, 1);
});

test('bugs 15+44: staff actions are state-only and roles fail closed', () => {
  assert.equal(pin.canDo('staff', 'kitchen.advance'), true);
  assert.equal(pin.canDo('staff', 'booking.confirm'), true);
  for (const action of ['orders.export', 'orders.clear', 'orders.cap', 'orders.customers',
    'payments.record', 'payments.split', 'till.close', 'data.export']) {
    assert.equal(pin.canDo('staff', action), false, action);
    assert.equal(pin.canDo('owner', action), true, action);
  }
  assert.equal(pin.roleOf('garbage'), 'staff');
  assert.equal(pin.roleOf(null), 'staff');
  assert.equal(pin.canAccess(null, 'orders'), true, 'unknown role is staff, staff tab');
  assert.equal(pin.canAccess(null, 'settings'), false);
  assert.equal(pin.canAccess('owner', null), false);
  assert.deepEqual(pin.tabsFor('garbage'), pin.STAFF_TABS.slice());
  // Lock only on every fifth failure, escalating, capped at 15 minutes.
  assert.equal(pin.lockFor(4), 0);
  assert.equal(pin.lockFor(5), 30000);
  assert.equal(pin.lockFor(6), 0);
  assert.equal(pin.lockFor(9), 0);
  assert.equal(pin.lockFor(10), 60000);
  assert.equal(pin.lockFor(15), 300000);
  assert.equal(pin.lockFor(20), 900000);
  assert.equal(pin.lockFor(25), 900000);
  assert.equal(pin.lockNotice(90000).key, 'admin.pin.locked');
  assert.equal(pin.lockNotice(90000).seconds, 90);
});

test('bug 16: guest bookings merge into floor reservations idempotently', () => {
  const booking = { id: 'b1', atMs: NOW + 3600000, party: 3, name: 'Sara', phone: '0707', note: 'window', status: 'pending', createdAtMs: NOW };
  const first = reservations.mergeBookings([], [booking]);
  assert.equal(first.added, 1);
  assert.equal(first.reservations[0].state, 'requested');
  assert.equal(first.reservations[0].partySize, 3);
  assert.equal(first.reservations[0].sourceBookingId, 'b1');
  const again = reservations.mergeBookings(first.reservations, [{ ...booking, status: 'confirmed' }]);
  assert.equal(again.added, 0);
  assert.equal(again.reservations.length, 1);
  assert.equal(again.reservations[0].state, 'confirmed');
  // A seated floor booking is never downgraded by the booking log.
  const seated = again.reservations.map((r) => ({ ...r, state: 'seated', tableId: '1' }));
  const after = reservations.mergeBookings(seated, [{ ...booking, status: 'declined' }]);
  assert.equal(after.reservations[0].state, 'seated');
  assert.equal(after.reservations[0].tableId, '1');
  assert.equal(reservations.fromBooking({ id: 'x', atMs: null }), null);
});

test('bugs 17+54: till parses by currency exponent and refuses empty/negative/unsafe counts', () => {
  assert.deepEqual(till.parseAmountMinor('200', 'JPY'), { ok: true, minor: 200, exponent: 0 });
  assert.equal(till.parseAmountMinor('200', 'KWD').minor, 200000);
  assert.equal(till.parseAmountMinor('200', 'MAD').minor, 20000);
  assert.equal(till.parseAmountMinor('1.234', 'KWD').minor, 1234);
  assert.equal(till.parseAmountMinor('', 'MAD').ok, false);
  assert.equal(till.parseAmountMinor('-5', 'MAD').ok, false);
  assert.equal(till.parseAmountMinor('1.234', 'MAD').reason, 'too-many-decimals');
  assert.equal(till.parseAmountMinor('99999999999999999999', 'MAD').ok, false);
  const session = till.open({ floatMinor: 20000, atMs: NOW });
  assert.equal(till.close(session, { countedMinor: '' }).reason, 'no-count');
  assert.equal(till.close(session, { countedMinor: null }).reason, 'no-count');
  assert.equal(till.close(session, { countedMinor: -100 }).reason, 'bad-count');
  assert.equal(till.close(session, { countedMinor: 1e21 }).reason, 'bad-count');
  assert.equal(till.close(session, { countedMinor: 20000 }).ok, true);
  assert.equal(till.open({ floatMinor: '', atMs: NOW }), null);
  assert.equal(till.open({ floatMinor: 1e21, atMs: NOW }), null);
  assert.equal(till.move(session, 'in', 1e21).reason, 'bad-amount');
  assert.equal(till.clean({ openedAtMs: null, floatMinor: 0 }), null);
});

test('bug 18: bulk advance dedupes and reports what actually moved', () => {
  const rows = [order('a'), order('b', { kitchenStatus: 'served' })];
  const plan = admin29.bulkAdvance(rows, ['a', 'a', 'b', 'missing']);
  assert.equal(plan.moves.length, 1);
  assert.deepEqual(plan.duplicates, ['a']);
  assert.deepEqual(plan.skipped, ['b', 'missing']);
  const partial = admin29.summarizeBulk(plan, [{ id: 'a', ok: false, error: 'stale' }]);
  assert.equal(partial.ok, false);
  assert.equal(partial.movedCount, 0);
  assert.equal(partial.failedCount, 1);
  assert.equal(admin29.summarizeBulk(plan, []).failedCount, 1, 'no outcome is not a move');
  assert.equal(admin29.summarizeBulk(plan, [{ id: 'a', ok: true }]).ok, true);
});

test('bug 19: seating is atomic for reservations and the waitlist', () => {
  const floor = tables.clean([
    { label: '1', seats: 4, state: 'seated', partySize: 2 },
    { label: '2', seats: 2 },
  ]);
  const rows = reservations.clean([{
    id: 'r1', atMs: NOW, partySize: 2, name: 'Sara', state: 'confirmed', tableId: '1',
  }]);
  assert.equal(reservations.assignTable(tables, floor, rows, 'r1', '1').reason, 'taken');
  const refused = reservations.seatReservation(tables, floor, rows, 'r1');
  assert.equal(refused.ok, false);
  assert.equal(refused.reservations[0].state, 'confirmed');
  assert.equal(tables.byId(refused.tables, '1').partySize, 2);
  const okRows = reservations.clean([{
    id: 'r2', atMs: NOW, partySize: 2, name: 'Omar', state: 'confirmed', tableId: '2',
  }]);
  const seated = reservations.seatReservation(tables, floor, okRows, 'r2', { atMs: NOW });
  assert.equal(seated.ok, true);
  assert.equal(seated.reservations[0].state, 'seated');
  assert.equal(tables.byId(seated.tables, '2').state, 'seated');
  assert.equal(reservations.transition(rows, 'r1', 'seated',
    { tablesModule: tables, tables: floor }).reason, 'taken');

  let list = waitlist.add([], { name: 'Lina', partySize: 2, atMs: NOW }).list;
  const id = list[0].id;
  const waitRefused = waitlist.seatParty(tables, floor, list, id, '1');
  assert.equal(waitRefused.ok, false);
  assert.equal(waitRefused.list[0].state, 'waiting');
  const waitSeated = waitlist.seatParty(tables, floor, list, id, '2', { atMs: NOW });
  assert.equal(waitSeated.ok, true);
  assert.equal(waitSeated.list[0].state, 'seated');
  assert.equal(tables.byId(waitSeated.tables, '2').state, 'seated');
});

test('bugs 20+24+54: split payments cannot declare paid without collecting', () => {
  // Zero share is dropped; paying what remains is the only way to paid.
  let value = payments.setShares({}, [
    { id: 's1', amountMinor: 0 }, { id: 's2', amountMinor: 10000 },
  ], { totalMinor: 10000 });
  assert.equal(value.shares.length, 1);
  assert.equal(value.status, 'unpaid');
  value = payments.payShare(value, 's2', 'cash');
  assert.equal(value.status, 'paid');
  assert.equal(value.amountMinor, 10000);
  // Duplicate share ids collapse to one collectable share.
  const dup = payments.setShares({}, [
    { id: 's1', amountMinor: 5000 }, { id: 's1', amountMinor: 5000 },
  ]);
  assert.equal(dup.shares.length, 1);
  assert.equal(payments.payShare(dup, 's1', 'cash').amountMinor, 5000);
  // Unknown share changes nothing.
  const before = payments.setShares({}, payments.makeShares(10000, 2));
  const unknown = payments.payShare(before, 'nope', 'cash');
  assert.equal(unknown.ok, false);
  assert.equal(unknown.amountMinor, 0);
  assert.equal(unknown.shares.every((s) => !s.paid), true);
  // Replacing shares on a paid bill re-derives it.
  const paid = payments.record({}, { tender: 'cash', amountMinor: 10000 });
  const resplit = payments.setShares(paid, payments.makeShares(10000, 2), { totalMinor: 10000 });
  assert.equal(resplit.status, 'unpaid');
  assert.equal(resplit.amountMinor, 0);
  // Shares that do not sum to the bill are refused.
  assert.equal(payments.setShares({}, payments.makeShares(9000, 2),
    { totalMinor: 10000 }).reason, 'shares-total');
  // Zero/unsafe collection against a real bill is refused.
  assert.equal(payments.record({}, { amountMinor: 0, totalMinor: 10000 }).ok, false);
  assert.equal(payments.record({}, { amountMinor: 1e21, totalMinor: 10000 }).ok, false);
  assert.equal(payments.clean({ status: 'paid', amountMinor: 1e21 }).amountMinor, 0);
  // Reconcile: amount 0 paid record leaves the bill owed, not full cash.
  const totals = payments.reconcile([
    { ...order('a'), payment: { status: 'paid', tender: 'cash', amountMinor: 0 } },
  ]);
  assert.equal(totals.cashMinor, 0);
  assert.equal(totals.unpaidMinor, 10000);
  // Split UI model.
  const shares = payments.makeShares(10001, 3);
  assert.equal(shares.reduce((n, s) => n + s.amountMinor, 0), 10001);
  const state = payments.splitState(payments.payShare(
    payments.setShares({}, shares), 'share-1', 'card'), 10001);
  assert.equal(state.collectedMinor, shares[0].amountMinor);
  assert.equal(state.outstandingMinor, 10001 - shares[0].amountMinor);
  assert.equal(state.shares[0].canPay, false);
  assert.equal(state.shares[1].canPay, true);
});

test('bug 21: kitchen/delivery divergence is planned and gated', () => {
  const deliveryOrder = (state, extra) => order('d', {
    mode: 'delivery', address: 'Rue 1',
    delivery: { state, driverId: 'drv1', driverName: 'Yassine' }, ...(extra || {}),
  });
  assert.deepEqual(kitchen.deliveryPlan(deliveryOrder('ready'), 'preparing'),
    { ok: true, action: 'rewind', state: 'ready', target: 'preparing', path: ['preparing'] });
  assert.equal(kitchen.deliveryPlan(deliveryOrder('ready'), 'cancelled').action, 'cancel');
  assert.equal(kitchen.deliveryPlan(deliveryOrder('picked-up'), 'cancelled').ok, false);
  assert.equal(kitchen.deliveryPlan(deliveryOrder('on-the-way'), 'preparing').reason, 'already-picked-up');
  assert.equal(kitchen.deliveryPlan(deliveryOrder('delivered'), 'cancelled').ok, false);
  assert.equal(kitchen.deliveryActions(deliveryOrder('delivered')).canAssignDriver, false);
  assert.equal(kitchen.deliveryActions(deliveryOrder('cancelled')).canAdvance, false);
  assert.equal(kitchen.deliveryActions(deliveryOrder('ready', { kitchenStatus: 'cancelled' })).canAdvance, false);
  const reassign = kitchen.deliveryActions(deliveryOrder('ready'));
  assert.equal(reassign.canReassignDriver, true);
  assert.equal(reassign.canAssignDriver, false);
  assert.equal(kitchen.deliveryActions(order('x', {
    delivery: { state: 'ready', driverId: '' },
  })).canAssignDriver, true);
  // The card carries the delivery address, not just a table label.
  const card = kitchen.boardView({ orders: [deliveryOrder('ready', { kitchenStatus: 'ready' })], nowMs: NOW })
    .columns.find((c) => c.status === 'ready').orders[0];
  assert.equal(card.address, 'Rue 1');
  assert.equal(card.deliveryActions.canAdvance, true);
});

test('bug 25: analytics and the admin report share one population', () => {
  const rows = [
    order('ok', { totalMinor: 1000, lines: [{ itemId: 'a', name: 'A', qty: 1, unitMinor: 1000, lineMinor: 1000 }] }),
    order('cancelled', { totalMinor: 9000, kitchenStatus: 'cancelled' }),
    order('void', { totalMinor: 5000, status: 'void' }),
    order('negative', { totalMinor: -500 }),
    order('ok', { totalMinor: 1000 }),
    order('negline', {
      totalMinor: 2000,
      lines: [{ itemId: 'b', name: 'B', qty: -3, unitMinor: 100, lineMinor: -300 },
        { itemId: 'c', name: 'C', qty: 2, unitMinor: 1000, lineMinor: 2000 }],
    }),
  ];
  const report = analytics.report(rows, { days: 7, nowMs: NOW, tz: 'UTC' });
  assert.equal(report.total.count, 2);
  assert.equal(report.total.revenueMinor, 3000);
  assert.equal(report.byDay.reduce((n, d) => n + d.count, 0), 2);
  assert.equal(report.perHour.reduce((n, h) => n + h, 0), 2);
  assert.equal(report.topItems.some((item) => item.name === 'B'), false);
  const adminReport = admin29.report(rows, {
    ok: { status: 'unpaid', shares: [{ id: 's1', amountMinor: 1000, paid: true, tender: 'card' }] },
    negline: { status: 'paid', tender: 'cash', amountMinor: 0 },
  }, { days: 7, nowMs: NOW, tz: 'UTC' });
  assert.equal(adminReport.count, 2);
  assert.equal(adminReport.revenueMinor, 3000);
  assert.equal(adminReport.cancelled, 2);
  assert.equal(adminReport.paymentMix.card.amountMinor, 1000, 'partial split share counted');
  assert.equal(adminReport.paymentMix.cash.amountMinor, 0, 'zero paid record collects nothing');
  assert.equal(adminReport.paymentMix.unpaid.amountMinor, 2000);
});

test('bug 45: order persistence rejects garbage and duplicate ids', () => {
  storage.clear();
  const line = { name: 'Tagine', qty: 1, unitMinor: 1000, lineMinor: 1000 };
  assert.equal(orders.validOrder({ id: 'x', atMs: NOW, totalMinor: 1000, lines: [line] }), true);
  assert.equal(orders.validOrder({ id: 'x', atMs: NOW, totalMinor: -1, lines: [line] }), false);
  assert.equal(orders.validOrder({ id: 'x', atMs: NOW, totalMinor: 1e21, lines: [line] }), false);
  assert.equal(orders.validOrder({ id: 'x', atMs: NOW, totalMinor: 1000, lines: [{ ...line, qty: -1 }] }), false);
  assert.equal(orders.validOrder({ id: '', atMs: NOW, totalMinor: 1000, lines: [line] }), false);
  const first = orders.append({ id: 'dup', atMs: NOW, totalMinor: 1000, lines: [line] });
  const second = orders.append({ id: 'dup', atMs: NOW, totalMinor: 2000, lines: [line] });
  assert.equal(second.duplicate, true);
  assert.equal(orders.loadLog().orders.filter((o) => o.id === 'dup').length, 1);
  assert.equal(first.order.totalMinor, 1000);
  const refused = orders.append({ id: 'bad', atMs: NOW, totalMinor: -5, lines: [line] });
  assert.equal(refused.order, null);
  assert.equal(orders.loadLog().orders.some((o) => o.id === 'bad'), false);
  orders.update('dup', (o) => ({ ...o, totalMinor: 3000 }));
  assert.equal(orders.loadLog().orders.find((o) => o.id === 'dup').totalMinor, 3000);
});

test('bug 47: waitlist quote respects the queue and duplicate ids are refused', () => {
  let list = waitlist.add([], { name: 'A', partySize: 2, atMs: NOW }).list;
  const floor = tables.clean([{ label: '1', seats: 4 }]);
  const quote = waitlist.quote(list, tables, floor, { partySize: 2, turnMinutes: 45 });
  assert.equal(quote.ahead, 1);
  assert.equal(quote.waitMinutes, 45, 'the free table belongs to the party ahead');
  assert.deepEqual(quote.freeTables, []);
  list = waitlist.move(list, list[0].id, 'called', { atMs: NOW }).list;
  const calledQuote = waitlist.quote(list, tables, floor, { partySize: 2, turnMinutes: 45 });
  assert.equal(calledQuote.ahead, 1, 'called parties still count');
  assert.equal(calledQuote.called, 1);
  assert.equal(waitlist.add(list, { id: list[0].id, name: 'B', partySize: 2 }).reason, 'duplicate-id');
  assert.equal(waitlist.quote([], tables, floor, { partySize: 2 }).waitMinutes, 0);
});

test('bug 48: null timestamps never become the epoch', () => {
  assert.equal(payments.clean({ status: 'paid', amountMinor: 100, atMs: null }).atMs, null);
  assert.equal(reservations.clean([{ id: 'r', atMs: null, state: 'requested' }]).length, 0);
  assert.equal(reservations.clean([{ id: 'r', atMs: NOW, createdAtMs: null, state: 'requested' }])[0].createdAtMs, NOW);
  assert.equal(waitlist.clean([{ id: 'w', name: 'A', state: 'called', addedAtMs: NOW, calledAtMs: null }])[0].calledAtMs, null);
  assert.equal(waitlist.clean([{ id: 'w', name: 'A', state: 'waiting', addedAtMs: null }]).length, 0);
  assert.equal(tables.clean([{ label: '1', state: 'seated', partySize: 2, sinceMs: null }])[0].sinceMs, null);
  assert.equal(customers.record([order('x', { atMs: null, guestName: 'A' })]).length, 0);
  assert.equal(till.clean({ openedAtMs: NOW, floatMinor: 0, closedAtMs: null }).closedAtMs, null);
});

test('bug 49: tables clamp party size and keep duplicate/long labels', () => {
  const rows = tables.clean([
    { label: 'Terrace AAAAAAAAAA1', seats: 2, state: 'seated', partySize: 99 },
    { label: 'Terrace AAAAAAAAAA2', seats: 2 },
    { label: '1' }, { label: '1' },
  ]);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].partySize, 2);
  assert.notEqual(rows[0].id, rows[1].id);
  assert.deepEqual(rows.slice(2).map((r) => r.id), ['1', '1-2']);
  const set = tables.setState(tables.migrate('1'), '1', 'seated', { partySize: 999 });
  assert.equal(set[0].partySize, 4);
  assert.equal(tables.addTable(rows, '').ok, false);
  assert.equal(tables.addTable(rows, '1').ok, true);
});

test('bug 50: reservations dedupe ids and a negative window cannot double-assign', () => {
  const rows = reservations.clean([
    { id: 'r1', atMs: NOW, partySize: 2, name: 'A', state: 'confirmed', tableId: '1' },
    { id: 'r1', atMs: NOW, partySize: 2, name: 'A copy', state: 'confirmed', tableId: '1' },
    { id: 'r2', atMs: NOW, partySize: 2, name: 'B', state: 'confirmed' },
  ]);
  assert.equal(rows.length, 2);
  const floor = tables.clean([{ label: '1', seats: 4 }]);
  const clash = reservations.assignTable(tables, floor, rows, 'r2', '1', { windowMinutes: -90 });
  assert.equal(clash.ok, false);
  assert.equal(clash.reason, 'clash');
  const moved = reservations.transition(rows, 'r1', 'cancelled');
  assert.equal(moved.reservations.filter((r) => r.state === 'cancelled').length, 1);
});

test('bug 51: customers merge by full phone identity, not suffix or fragment', () => {
  assert.equal(customers.phoneKey('0707240496'), customers.phoneKey('+212 707 240 496'));
  assert.notEqual(customers.phoneKey('+212707240496'), customers.phoneKey('+336707240496'));
  assert.equal(customers.phoneKey('123'), '');
  const rows = customers.record([
    order('a', { guestName: 'Sara', guestPhone: '+212707240496' }),
    order('b', { guestName: 'Marie', guestPhone: '+336707240496' }),
    order('c', { guestName: 'Fragment', guestPhone: '123' }),
    order('d', { guestName: 'Fragment', guestPhone: '123' }),
  ]);
  assert.equal(rows.length, 4);
  assert.equal(rows.filter((r) => r.repeat).length, 0);
  const repeat = customers.record([
    order('a', { guestPhone: '0707240496' }),
    order('b', { guestPhone: '00212707240496' }),
  ]);
  assert.equal(repeat.length, 1);
  assert.equal(repeat[0].repeat, true);
});

test('bug 52 (pure half): branch coordinates are range-checked, driver gating is state-aware', () => {
  const branch = admin29.cleanBranch({ id: 'b', name: 'B', lat: 999, lng: -999 });
  assert.equal(branch.lat, null);
  assert.equal(branch.lng, null);
  assert.equal(admin29.cleanBranch({ id: 'b', name: 'B', lat: null, lng: '' }).lat, null);
  assert.equal(admin29.cleanBranch({ id: 'b', name: 'B', lat: 35.57, lng: -5.37 }).lat, 35.57);
  // Driver duplicate-id / fee / lat validation lives in js/delivery.js,
  // owned by the concurrent delivery worker; the card gating is here.
  assert.equal(kitchen.deliveryActions(order('x', {
    delivery: { state: 'delivered', driverId: '' },
  })).canAssignDriver, false);
});
