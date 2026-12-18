// Round 16, task 4: kitchen operations — per-dish prep times, parallel
// station estimates, the guest queue quote, station tickets, and capacity
// pausing. Pure module, injected clock, hand-computed expectations.
const test = require('node:test');
const assert = require('node:assert/strict');
const kitchen = require('../platform/kitchen-ops.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const MIN = 60000;

const MENU = {
 restaurant: { name: { en: 'Café Atlas' }, defaultPrepMinutes: 12 },
 categories: [
  { id: 'mains', name: { en: 'Mains' }, prepMinutes: 18, station: 'grill' },
  { id: 'salads', name: { en: 'Salads' }, prepMinutes: 8 },
  { id: 'desserts', name: { en: 'Desserts' }, prepMinutes: 6 },
  { id: 'drinks', name: { en: 'Drinks' }, prepMinutes: 4 },
  { id: 'specials', name: { en: 'Specials' } },
 ],
 items: [
  { id: 'tagine', categoryId: 'mains', name: { en: 'Chicken Tagine' }, prepMinutes: 25 },
  { id: 'brochette', categoryId: 'mains', name: { en: 'Brochettes' } },
  { id: 'salad', categoryId: 'salads', name: { en: 'Moroccan Salad' } },
  { id: 'tiramisu', categoryId: 'desserts', name: { en: 'Tiramisu' } },
  { id: 'tea', categoryId: 'drinks', name: { en: 'Mint Tea' } },
  { id: 'mystery', categoryId: 'specials', name: { en: 'Chef Surprise' } },
 ],
};
const line = (itemId, qty) => ({ itemId, qty: qty || 1 });

test('prep minutes: item beats category beats restaurant default, all clamped', () => {
 assert.equal(kitchen.prepMinutesFor(MENU.items[0], { menu: MENU }), 25, 'item value wins');
 assert.equal(kitchen.prepMinutesFor(MENU.items[1], { menu: MENU }), 18, 'category fallback');
 assert.equal(kitchen.prepMinutesFor(MENU.items[5], { menu: MENU }), 12, 'restaurant default');
 assert.equal(kitchen.prepMinutesFor({ prepMinutes: 9999 }, { menu: MENU }), 240, 'clamped high');
 assert.equal(kitchen.prepMinutesFor({ prepMinutes: 0.4 }, { menu: MENU }), 1, 'clamped low');
 assert.equal(kitchen.prepMinutesFor({ prepMinutes: 'soon' }, { menu: MENU }), 12,
  'an invalid item value falls through, never quotes nonsense');
 assert.equal(kitchen.prepMinutesFor({}, {}), kitchen.DEFAULT_PREP_MINUTES, 'last-resort default');
 assert.equal(kitchen.prepDetail(MENU.items[1], { menu: MENU }).source, 'category');
});

test('three slow dishes quote longer than one fast dish — but not the naive sum', () => {
 const slow = kitchen.estimateOrder([line('tagine'), line('tagine'), line('tagine')], { menu: MENU, nowMs: NOW });
 const fast = kitchen.estimateOrder([line('tea')], { menu: MENU, nowMs: NOW });
 assert.equal(fast.minutes, 4);
 assert.ok(slow.minutes > fast.minutes, 'three 25-minute dishes out-quote one 4-minute tea');
 assert.equal(slow.naiveSumMinutes, 75);
 // Two grill slots: jobs 25/25/25 pack as 50 + 25, so the makespan is 50.
 assert.equal(slow.minutes, 50);
 assert.ok(slow.minutes < slow.naiveSumMinutes, 'parallel slots beat serial addition');
});

test('stations run in parallel: grill + cold is the slowest station, not both', () => {
 const mixed = kitchen.estimateOrder([line('tagine'), line('salad')], { menu: MENU, nowMs: NOW });
 assert.equal(mixed.stations.grill.minutes, 25);
 assert.equal(mixed.stations.cold.minutes, 8);
 assert.equal(mixed.minutes, 25, 'makespan, not 25 + 8');
 assert.equal(mixed.workMinutes, 33, 'capacity still charges all the work');
});

test('quantity scales sublinearly: three of a dish share the pan', () => {
 const one = kitchen.estimateOrder([line('tagine', 1)], { menu: MENU });
 const three = kitchen.estimateOrder([line('tagine', 3)], { menu: MENU });
 assert.equal(one.minutes, 25);
 assert.equal(three.minutes, 50, '25 * (1 + 0.5 * 2), not 75');
 assert.ok(three.minutes < 3 * one.minutes);
 const many = kitchen.estimateOrder([line('tagine', 9)], { menu: MENU });
 assert.ok(many.minutes > three.minutes, 'still monotonic in quantity');
});

test('queue quote: orders ahead on your stations delay you, other stations do not', () => {
 const ahead = [
  { id: 'a', status: 'preparing', atMs: NOW - 5 * MIN, lines: [line('tagine')] }, // 20 grill left
  { id: 'b', status: 'new', atMs: NOW, lines: [line('brochette')] }, // 18 grill queued
  { id: 'c', status: 'ready', atMs: NOW - 30 * MIN, lines: [line('tagine')] }, // done, ignored
 ];
 const grillQuote = kitchen.queueEstimate({ lines: [line('brochette')], activeOrders: ahead, menu: MENU, nowMs: NOW });
 assert.equal(grillQuote.ordersAhead, 2, 'the ready order is not ahead of anyone');
 assert.equal(grillQuote.waitMinutes, 38, '20 remaining + 18 queued on the grill');
 assert.equal(grillQuote.ownMinutes, 18);
 assert.equal(grillQuote.minutes, 56);
 assert.equal(grillQuote.readyAtMs, NOW + 56 * MIN);
 const saladQuote = kitchen.queueEstimate({ lines: [line('salad')], activeOrders: ahead, menu: MENU, nowMs: NOW });
 assert.equal(saladQuote.waitMinutes, 0, 'a full grill does not delay a salad');
 assert.equal(saladQuote.minutes, 8);
 const empty = kitchen.queueEstimate([line('tea')], [], { menu: MENU, nowMs: NOW });
 assert.equal(empty.minutes, 4, 'empty kitchen quotes just the dish');
});

test('station routing: explicit, inferred, and honest fallback', () => {
 assert.equal(kitchen.stationFor(MENU.items[0], { menu: MENU }), 'grill', 'category station');
 assert.equal(kitchen.stationFor(MENU.items[2], { menu: MENU }), 'cold', 'salads infer cold');
 assert.equal(kitchen.stationFor(MENU.items[3], { menu: MENU }), 'pastry', 'desserts infer pastry');
 assert.equal(kitchen.stationFor(MENU.items[4], { menu: MENU }), 'bar', 'drinks infer bar');
 assert.equal(kitchen.stationFor(MENU.items[5], { menu: MENU }), 'other', 'unknown goes to other, not the grill');
 assert.equal(kitchen.stationFor({ name: 'Soup', station: 'cold' }, { menu: MENU }), 'cold',
  'an explicit station beats keyword inference');
 assert.equal(kitchen.stationFor({ name: 'X', station: 'dessert' }, {}), 'pastry', 'synonyms normalize');
});

test('each station gets its own ticket with only its own lines', () => {
 const order = { id: 'ord-7', table: '4', lines: [line('tagine', 2), line('salad'), line('tiramisu'), line('tea'), line('mystery')] };
 const tickets = kitchen.stationTickets(order, { menu: MENU, nowMs: NOW });
 assert.deepEqual(tickets.map((t) => t.station), ['grill', 'cold', 'pastry', 'bar', 'other']);
 for (const ticket of tickets) {
  assert.equal(ticket.orderId, 'ord-7');
  assert.equal(ticket.ticketId, 'ord-7:' + ticket.station);
  assert.equal(ticket.lines.length, 1, ticket.station + ' ticket carries one line');
  assert.ok(ticket.lines.every((l) => l.station === ticket.station));
 }
 const grill = tickets[0];
 assert.equal(grill.lines[0].name, 'Chicken Tagine');
 assert.equal(grill.qty, 2);
 assert.equal(grill.minutes, 38, 'ceil(25 * 1.5) for two tagines');
 assert.deepEqual(kitchen.stationTickets([], { menu: MENU }), [], 'no lines, no tickets');
});

test('a full kitchen refuses with a reason and an expected reopen time', () => {
 const active = [0, 1, 2].map((i) => ({
  id: 'o' + i, status: 'preparing', atMs: NOW - i * MIN, lines: [line('tagine')],
 }));
 const state = kitchen.capacityState(active, { menu: MENU, nowMs: NOW, maxActiveOrders: 3, maxQueuePrepMinutes: 1000 });
 assert.equal(state.paused, true);
 assert.equal(state.accepting, false);
 assert.equal(state.state, 'paused');
 assert.match(state.reason, /Kitchen is full: 3 orders/);
 assert.match(state.reason, /expected to reopen in about \d+ minutes/);
 // Oldest order (placed 2 min ago, 25-min dish) finishes first, in 23 min.
 assert.equal(state.reopenAtMs, NOW + 23 * MIN);
 assert.equal(state.expectedReopenAtMs, state.reopenAtMs);
 assert.equal(state.retryAfterMinutes, 23);

 const decision = kitchen.admitOrder({ lines: [line('tea')], activeOrders: active, menu: MENU, nowMs: NOW, maxActiveOrders: 3, maxQueuePrepMinutes: 1000 });
 assert.equal(decision.admitted, false);
 assert.equal(decision.ok, false);
 assert.match(decision.reason, /paused/);
 assert.equal(decision.reopenAtMs, NOW + 23 * MIN);
});

test('prep-minute capacity pauses too, and a fitting order is admitted with its quote', () => {
 const active = [{ id: 'a', status: 'new', atMs: NOW, lines: [line('tagine', 3)] }]; // 50 work-minutes
 const state = kitchen.capacityState(active, { menu: MENU, nowMs: NOW, maxActiveOrders: 99, maxQueuePrepMinutes: 40 });
 assert.equal(state.paused, true);
 assert.equal(state.queuedPrepMinutes, 50);
 assert.match(state.reason, /prep-minutes are already queued/);
 assert.ok(state.reopenAtMs > NOW, 'reopen is in the future');

 // Not paused yet, but this candidate itself would push the queue over.
 const tight = kitchen.admitOrder({ lines: [line('tagine')], activeOrders: active, menu: MENU, nowMs: NOW, maxActiveOrders: 99, maxQueuePrepMinutes: 60 });
 assert.equal(tight.admitted, false, '50 queued + 25 more exceeds the 60 cap');
 assert.match(tight.reason, /cannot take this order yet/);
 assert.ok(tight.retryAfterMinutes >= 1);

 const open = kitchen.admitOrder({ lines: [line('tea')], activeOrders: [], menu: MENU, nowMs: NOW });
 assert.equal(open.admitted, true);
 assert.equal(open.reason, null);
 assert.equal(open.reopenAtMs, null);
 assert.equal(open.queue.minutes, 4, 'admitted orders carry the guest quote');
 assert.equal(open.capacity.state, 'open');
});

test('finished orders never count against capacity; uncapped means uncapped', () => {
 const done = Array.from({ length: 20 }, (_, i) => ({
  id: 'd' + i, status: 'served', atMs: NOW - 60 * MIN, lines: [line('tagine')],
 }));
 const state = kitchen.capacityState(done, { menu: MENU, nowMs: NOW, maxActiveOrders: 2, maxQueuePrepMinutes: 10 });
 assert.equal(state.activeOrders, 0);
 assert.equal(state.paused, false);
 const busy = Array.from({ length: 30 }, (_, i) => ({
  id: 'b' + i, status: 'new', atMs: NOW, lines: [line('tagine')],
 }));
 const uncapped = kitchen.capacityState(busy, { menu: MENU, nowMs: NOW, maxActiveOrders: null, maxQueuePrepMinutes: null });
 assert.equal(uncapped.paused, false);
 assert.equal(uncapped.maxActiveOrders, null);
});

test('module is pure UMD: global export, no input mutation', () => {
 assert.equal(globalThis.MenuPlatformKitchenOps, kitchen);
 const order = { id: 'x', status: 'new', atMs: NOW, lines: [line('tagine', 2), line('salad')] };
 const snapshot = JSON.stringify(order);
 kitchen.estimateOrder(order, { menu: MENU, nowMs: NOW });
 kitchen.queueEstimate({ lines: order.lines, activeOrders: [order], menu: MENU, nowMs: NOW });
 kitchen.stationTickets(order, { menu: MENU, nowMs: NOW });
 kitchen.admitOrder({ lines: [line('tea')], activeOrders: [order], menu: MENU, nowMs: NOW });
 assert.equal(JSON.stringify(order), snapshot);
 for (const fn of ['prepMinutesFor', 'estimateOrder', 'queueEstimate', 'stationFor',
  'stationTickets', 'capacityState', 'admitOrder']) {
  assert.equal(typeof kitchen[fn], 'function', fn + ' is exported');
 }
});
