// Reverify-A regression tests: bugs 3, 4, 15, 18, 21 from the independent
// re-verification of v29 (main 16e56ad), where each was still failing.
//
// Behavioural only: pure modules are called for real, and the console is
// booted in jsdom (when jsdom is installed — the repo itself has no
// dependencies, so those tests skip cleanly without it) and driven with
// real clicks against seeded storage. No source-text assertions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const kitchen = require('../js/kitchen.js');
const close = require('../js/close.js');
const pin = require('../js/pin.js');
const admin29 = require('../js/admin29.js');
const delivery = require('../js/delivery.js');

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0); // 2026-12-22T12:00Z
const order = (id, extra) => ({
  id, atMs: NOW, status: 'sent', totalMinor: 10000, currency: 'MAD',
  lines: [{ itemId: 'tea', name: 'Tea', qty: 1, unitMinor: 10000, lineMinor: 10000 }],
  statusHistory: [{ status: 'new', atMs: NOW }],
  ...(extra || {}),
});

// ---- Bug 3: kitchen moves rejected (gate.ok read off a boolean) ----------

test('bug 3: canTransition answers a boolean the board buttons agree with', () => {
  assert.equal(kitchen.canTransition(order('a'), 'preparing'), true);
  assert.equal(kitchen.canTransition(order('a', { kitchenStatus: 'preparing' }), 'ready'), true);
  assert.equal(kitchen.canTransition(order('a', { kitchenStatus: 'ready' }), 'done'), true);
  assert.equal(kitchen.canTransition(order('a', { kitchenStatus: 'ready' }), 'preparing'), false);
  assert.equal(kitchen.canTransition(order('a', { kitchenStatus: 'served' }), 'done'), false);
  // Every enabled move button on a card is a transition the gate accepts.
  const view = kitchen.boardView({
    orders: [order('a'), order('b', { kitchenStatus: 'preparing' }),
      order('c', { kitchenStatus: 'ready' })],
    nowMs: NOW,
  });
  for (const column of view.columns) {
    for (const card of column.orders) {
      for (const action of card.actions.filter((a) => a.kind === 'transition' && a.enabled)) {
        assert.equal(kitchen.canTransition(card, action.to), true,
          card.id + ' -> ' + action.to);
      }
    }
  }
});

// ---- Bug 4: day-close counts cancelled orders ----------------------------

test('bug 4: buildClose/closeDay exclude cancelled orders from count and money', () => {
  const rows = [
    order('live', { totalMinor: 10000 }),
    order('gone-kitchen', { totalMinor: 500000, kitchenStatus: 'cancelled' }),
    order('gone-status', { totalMinor: 400000, status: 'void' }),
    order('gone-history', {
      totalMinor: 300000,
      statusHistory: [{ status: 'new', atMs: NOW }, { status: 'cancelled', atMs: NOW }],
    }),
    order('gone-flag', { totalMinor: 200000, cancelled: true }),
    order('gone-platform', { totalMinor: 100000, platformStatus: 'refunded' }),
  ];
  const built = close.buildClose(rows, { day: '2026-12-22', tz: 'UTC', closedAtMs: NOW });
  assert.equal(built.count, 1);
  assert.equal(built.totalMinor, 10000);
  assert.deepEqual(built.orderIds, ['live']);
  assert.equal(built.perHour.reduce((n, h) => n + h, 0), 1);
  assert.equal(built.topItems[0].qty, 1, 'cancelled lines are not top items either');

  const closed = close.closeDay([], rows, { day: '2026-12-22', tz: 'UTC', closedAtMs: NOW });
  assert.equal(closed.ok, true);
  assert.equal(closed.close.count, 1);
  assert.equal(closed.close.totalMinor, 10000);

  // Daypart buckets sum back to the close, so they exclude void orders too.
  const withParts = close.buildClose(rows, {
    day: '2026-12-22', tz: 'UTC', closedAtMs: NOW,
    dayparts: [{ id: 'lunch', name: { en: 'Lunch' }, from: '11:00', to: '15:00' }],
  });
  assert.equal(withParts.byDaypart.reduce((n, b) => n + b.count, 0), 1);
  assert.equal(withParts.byDaypart.reduce((n, b) => n + b.totalMinor, 0), 10000);
});

test('bug 4: compare() live figures exclude cancelled and match the close', () => {
  const rows = [
    order('live', { totalMinor: 10000 }),
    order('gone', { totalMinor: 500000, kitchenStatus: 'cancelled' }),
  ];
  const closed = close.closeDay([], rows, { day: '2026-12-22', tz: 'UTC', closedAtMs: NOW });
  const compared = close.compare(closed.closes, rows, { days: 7, nowMs: NOW, tz: 'UTC' });
  const today = compared.find((row) => row.day === '2026-12-22');
  assert.equal(today.liveCount, 1);
  assert.equal(today.liveTotalMinor, 10000);
  assert.equal(today.matches, true);
});

// ---- Bug 15: staff sees guest phone, Close day / Add driver enabled ------

test('bug 15: guest phone, day close and driver management are owner-only', () => {
  for (const action of ['orders.guestPhone', 'day.close', 'delivery.drivers']) {
    assert.equal(pin.canDo('staff', action), false, 'staff ' + action);
    assert.equal(pin.canDo('owner', action), true, 'owner ' + action);
    assert.equal(pin.canDo('garbage', action), false, 'unknown role fails closed: ' + action);
  }
  // Staff keep the state-advancing work the role exists for.
  assert.equal(pin.canDo('staff', 'kitchen.advance'), true);
  assert.equal(pin.canDo('staff', 'kitchen.undo'), true);
});

// ---- Bug 18: bulk advance double-click has no in-flight guard ------------

test('bug 18: the in-flight guard refuses a second concurrent bulk run', async () => {
  const guard = admin29.createInFlightGuard();
  let runs = 0;
  const slow = async () => {
    runs += 1;
    await new Promise((resolve) => setTimeout(resolve, 25));
    return runs;
  };
  const [first, second] = await Promise.all([guard.run(slow), guard.run(slow)]);
  assert.deepEqual(first, { ok: true, value: 1 });
  assert.deepEqual(second, { ok: false, reason: 'in-flight' });
  assert.equal(runs, 1, 'the work ran once, not once per click');
  assert.equal(guard.busy(), false);
  // After the run finishes the next bulk advance is allowed again.
  assert.deepEqual(await guard.run(slow), { ok: true, value: 2 });

  // Manual acquire/release (the console path) and release on throw.
  assert.equal(guard.tryAcquire(), true);
  assert.equal(guard.busy(), true);
  assert.equal(guard.tryAcquire(), false);
  guard.release();
  assert.equal(guard.tryAcquire(), true);
  guard.release();
  await assert.rejects(guard.run(async () => { throw new Error('boom'); }), /boom/);
  assert.equal(guard.busy(), false, 'a failed run does not wedge the guard');
});

// ---- Bug 21: delivery undo rewind is planned but never applied -----------

test('bug 21: syncDelivery applies the rewind an Undo plans', () => {
  const ready = order('d', {
    kitchenStatus: 'ready', mode: 'delivery', address: 'Rue 1',
    delivery: { state: 'ready', driverId: 'drv1', history: [{ state: 'ready', atMs: NOW }] },
  });
  const back = kitchen.syncDelivery(ready, 'preparing', NOW + 1000);
  assert.equal(back.ok, true);
  assert.equal(back.delivery.state, 'preparing', 'delivery rewound with the kitchen');
  assert.equal(back.delivery.driverId, 'drv1', 'driver assignment survives the rewind');
  assert.deepEqual(back.delivery.history[back.delivery.history.length - 1],
    { state: 'preparing', atMs: NOW + 1000 });
  assert.equal(ready.delivery.state, 'ready', 'input delivery is not mutated');

  const preparing = order('d2', { kitchenStatus: 'preparing', delivery: { state: 'preparing' } });
  assert.equal(kitchen.syncDelivery(preparing, 'new', NOW).delivery.state, 'placed');

  // Forward and cancel still land; a parcel with the driver never rewinds.
  const placed = order('d3', { delivery: { state: 'placed' } });
  assert.equal(kitchen.syncDelivery(placed, 'ready', NOW).delivery.state, 'ready');
  assert.equal(kitchen.syncDelivery(placed, 'cancelled', NOW).delivery.state, 'cancelled');
  const pickedUp = order('d4', { kitchenStatus: 'ready', delivery: { state: 'picked-up' } });
  const blocked = kitchen.syncDelivery(pickedUp, 'preparing', NOW);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.delivery.state, 'picked-up');
  const delivered = order('d5', { delivery: { state: 'delivered' } });
  assert.equal(kitchen.syncDelivery(delivered, 'preparing', NOW).ok, false);
});

test('bug 21: delivery.rewind is a pre-pickup backward edge only', () => {
  assert.equal(delivery.rewind({ state: 'ready' }, 'placed', NOW).delivery.state, 'placed');
  assert.equal(delivery.rewind({ state: 'preparing' }, 'placed', NOW).ok, true);
  assert.equal(delivery.rewind({ state: 'ready' }, 'ready', NOW).ok, false, 'no same-state rewind');
  assert.equal(delivery.rewind({ state: 'placed' }, 'ready', NOW).ok, false, 'rewind never advances');
  assert.equal(delivery.rewind({ state: 'picked-up' }, 'ready', NOW).ok, false);
  assert.equal(delivery.rewind({ state: 'on-the-way' }, 'preparing', NOW).ok, false);
  assert.equal(delivery.rewind({ state: 'delivered' }, 'ready', NOW).ok, false);
  assert.equal(delivery.rewind({ state: 'cancelled' }, 'placed', NOW).ok, false);
  // The forward transition table is unchanged: backwards stays illegal there.
  assert.equal(delivery.transition({ state: 'ready' }, 'preparing', NOW).ok, false);
});

// ---- Console behaviour in jsdom (skipped when jsdom is not installed) ----

let JSDOM = null, VirtualConsole = null;
try { ({ JSDOM, VirtualConsole } = require('jsdom')); } catch (e) { JSDOM = null; }
const domTest = JSDOM ? test : (name, fn) => test(name, { skip: 'jsdom not installed' }, fn);

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Boot admin.html with seeded storage, evaluating the page's own scripts in
// document order — the same code the owner console runs.
function bootAdmin(seed) {
  const html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => {
    // The table-labelling MutationObserver fires once during window.close()
    // teardown, after document.body is gone. That is harness noise, not a
    // console error; everything else still surfaces.
    const text = String((error && (error.stack || error.message)) || '')
      + String(error && error.detail && error.detail.stack || '');
    if (/r21LabelTables/.test(text)) return;
    console.error(error);
  });
  const dom = new JSDOM(html, {
    virtualConsole,
    url: 'http://localhost/admin.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      const wrap = (value) => JSON.stringify({ schemaVersion: 1, value });
      window.localStorage.setItem('menu.v1.orders', wrap({ orders: seed.orders || [] }));
      if (seed.pinRecord) window.localStorage.setItem('menu.v1.pin', wrap(seed.pinRecord));
      window.fetch = () => Promise.reject(new Error('offline in test'));
      // Browsers ship these; jsdom's window does not.
      window.TextEncoder = require('node:util').TextEncoder;
      window.TextDecoder = require('node:util').TextDecoder;
      window.matchMedia = window.matchMedia || (() => ({
        matches: false, addEventListener() {}, removeEventListener() {},
      }));
      window.scrollTo = () => {};
      window.print = () => {};
      window.confirm = () => true;
      window.URL.createObjectURL = () => 'blob:test';
      window.URL.revokeObjectURL = () => {};
    },
  });
  const { window } = dom;
  const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  for (const src of srcs) {
    window.eval(fs.readFileSync(path.join(ROOT, src), 'utf8'));
  }
  const storedOrders = () => {
    const raw = JSON.parse(window.localStorage.getItem('menu.v1.orders'));
    return (raw.value || raw).orders;
  };
  const buttons = (label) => [...window.document.querySelectorAll('#panel-orders button')]
    .filter((b) => b.textContent.trim() === label);
  return { window, document: window.document, storedOrders, buttons, close: () => window.close() };
}

const PHONE = '0707240496';
const seededOrder = (extra) => order('o1', {
  atMs: Date.now(), guestName: 'Amina', guestPhone: PHONE,
  statusHistory: [{ status: 'new', atMs: Date.now() }],
  ...(extra || {}),
});

domTest('bug 3 (console): an individual kitchen move actually advances the order', async () => {
  const app = bootAdmin({ orders: [seededOrder()] });
  try {
    await sleep(10);
    const preparing = app.buttons('Preparing').find((b) => !b.disabled);
    assert.ok(preparing, 'Preparing button is offered enabled');
    preparing.click();
    await sleep(10);
    let stored = app.storedOrders().find((o) => o.id === 'o1');
    assert.equal(stored.kitchenStatus, 'preparing');
    assert.equal(stored.statusHistory[stored.statusHistory.length - 1].status, 'preparing');

    const ready = app.buttons('Ready').find((b) => !b.disabled);
    assert.ok(ready, 'Ready button is offered after Preparing');
    ready.click();
    await sleep(10);
    stored = app.storedOrders().find((o) => o.id === 'o1');
    assert.equal(stored.kitchenStatus, 'ready', 'second individual move also lands');
  } finally { app.close(); }
});

domTest('bug 15 (console): staff sees no guest phone; Close day and Add driver disabled', async () => {
  const record = pin.createRecord('1234', { salt: 'test-salt', nowMs: NOW }).record;
  const app = bootAdmin({ orders: [seededOrder()], pinRecord: record });
  try {
    await sleep(10);
    const staffBtn = [...app.document.querySelectorAll('button')]
      .find((b) => b.textContent.trim() === 'Continue as staff');
    assert.ok(staffBtn, 'lock screen offers Continue as staff');
    staffBtn.click();
    await sleep(10);
    const panel = app.document.getElementById('panel-orders');
    assert.ok(panel.textContent.includes('Amina'), 'staff still see the guest name');
    assert.equal(panel.textContent.includes(PHONE), false, 'guest phone hidden from staff');
    const closeDay = app.buttons('Close the day');
    assert.equal(closeDay.length, 1);
    assert.equal(closeDay[0].disabled, true, 'Close the day disabled for staff');
    const addDriver = app.buttons('Add driver');
    assert.equal(addDriver.length, 1);
    assert.equal(addDriver[0].disabled, true, 'Add driver disabled for staff');
    assert.equal(app.document.getElementById('r24-driver-name').disabled, true);
    // Clicking anyway (a forced dispatch) changes nothing.
    addDriver[0].click();
    closeDay[0].click();
    await sleep(10);
    assert.equal(app.window.localStorage.getItem('menu.v1.deliveryDrivers'), null);
    assert.equal(app.window.localStorage.getItem('menu.v1.closes'), null);
  } finally { app.close(); }
});

domTest('bug 15 (console): owner still sees the phone and enabled owner controls', async () => {
  const app = bootAdmin({ orders: [seededOrder()] });
  try {
    await sleep(10);
    const panel = app.document.getElementById('panel-orders');
    assert.ok(panel.textContent.includes(PHONE), 'owner sees the guest phone');
    assert.equal(app.buttons('Close the day')[0].disabled, false);
    assert.equal(app.buttons('Add driver')[0].disabled, false);
    assert.equal(app.document.getElementById('r24-driver-name').disabled, false);
  } finally { app.close(); }
});

domTest('bug 18 (console): bulk double-click moves the order once, buttons disable in flight', async () => {
  const app = bootAdmin({ orders: [seededOrder()] });
  try {
    await sleep(10);
    const columnBulk = app.document.querySelector('.r29-col-bulk');
    assert.ok(columnBulk, 'column bulk button rendered');
    assert.equal(columnBulk.disabled, false);
    columnBulk.click();
    // Synchronously after the first click the run is in flight: every bulk
    // button on the re-rendered board is disabled, so the second click of a
    // double-click cannot start another run.
    const during = [...app.document.querySelectorAll('.r29-board-bulk, .r29-col-bulk')];
    assert.ok(during.length > 0 && during.every((b) => b.disabled),
      'bulk buttons disabled while the run is in flight');
    columnBulk.click();
    await sleep(20);
    const stored = app.storedOrders().find((o) => o.id === 'o1');
    assert.equal(stored.kitchenStatus, 'preparing', 'advanced exactly one step');
    assert.equal(stored.statusHistory.filter((e) => e.status === 'preparing').length, 1,
      'one preparing entry, not one per click');
    const after = app.document.querySelector('.r29-col-bulk');
    assert.equal(after.disabled, false, 'bulk re-enabled once the run finishes');
  } finally { app.close(); }
});

domTest('bug 21 (console): Undo rewinds the delivery state with the kitchen state', async () => {
  const at = Date.now();
  const app = bootAdmin({
    orders: [seededOrder({
      kitchenStatus: 'ready', mode: 'delivery', address: 'Rue 1',
      statusHistory: [
        { status: 'new', atMs: at }, { status: 'preparing', atMs: at },
        { status: 'ready', atMs: at },
      ],
      delivery: {
        state: 'ready', driverId: 'drv1', driverName: 'Yassine',
        history: [{ state: 'placed', atMs: at }, { state: 'ready', atMs: at }],
      },
    })],
  });
  try {
    await sleep(10);
    const undo = app.buttons('Undo').find((b) => !b.disabled);
    assert.ok(undo, 'Undo offered on the ready card');
    undo.click();
    await sleep(10);
    const stored = app.storedOrders().find((o) => o.id === 'o1');
    assert.equal(stored.kitchenStatus, 'preparing');
    assert.equal(stored.delivery.state, 'preparing',
      'delivery state rewound instead of staying ready');
    assert.equal(stored.delivery.history[stored.delivery.history.length - 1].state, 'preparing');
  } finally { app.close(); }
});
