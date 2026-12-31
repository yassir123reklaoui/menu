// Round 15, owner QA on the Orders board: a "Preparing" card showed a solid,
// enabled-looking "Ready" button that did nothing when tapped, because the
// cooking state machine refused the move on a queued (unsent) order while the
// button still carried the primary style.
//
// The fix has two halves, both tested here: the state machine no longer couples
// delivery to cooking, and the board's view model decides every action's
// enabled state, label and reason, so no control can look enabled and do
// nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

global.window = global;
require('../js/hours.js');
require('../js/status.js');
const status = require('../js/status.js');
const kitchen = require('../js/kitchen.js');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);

function order(overrides) {
 return {
  id: 'ord-1', atMs: NOW - 6 * 60000, table: '4', totalMinor: 6500, currency: 'MAD',
  lines: [{ qty: 1, name: 'Chicken Tagine' }], status: 'queued',
  statusHistory: [{ status: 'new', atMs: NOW - 6 * 60000 }, { status: 'preparing', atMs: NOW - 5 * 60000 }],
  ...(overrides || {}),
 };
}

test('state machine: a queued (unsent) order reaches Ready, because cooking is not delivery', () => {
 const queued = order();
 assert.equal(queued.status, 'queued', 'the WhatsApp message is still unsent');
 assert.deepEqual(status.canMove(queued, 'ready'), { ok: true });
 const moved = status.move(queued, 'ready', { atMs: NOW });
 assert.ok(moved, 'the move produces a new order');
 assert.equal(status.current(moved), 'ready');
 assert.equal(status.current(queued), 'preparing', 'the input is untouched');
 // The rest of the chain is unchanged.
 assert.deepEqual(status.canMove(moved, 'served'), { ok: true });
 assert.deepEqual(status.canMove(queued, 'served'), { ok: false, reason: 'skip' });
 assert.deepEqual(status.canMove(queued, 'new', { undo: true }), { ok: true });
 assert.deepEqual(status.canMove(queued, 'new'), { ok: false, reason: 'backwards' });
});

test('view model: the Ready button on a queued Preparing card is enabled and labelled', () => {
 const actions = kitchen.actionsFor(order(), { platformReadable: false,
  outboxEntry: { orderId: 'ord-1', message: 'Order for table 4' } });
 const ready = actions.find((action) => action.id === 'move:ready');
 assert.ok(ready, 'a Ready action exists');
 assert.equal(ready.enabled, true, 'and it is not blocked by the unsent message');
 assert.equal(ready.label, 'Ready');
 assert.equal(ready.emphasis, 'primary');
 const send = actions.find((action) => action.id === 'send');
 assert.ok(send, 'the unsent message has its own action');
 assert.equal(send.enabled, true);
 assert.equal(send.label, 'Send now');
 // Nothing on the card is enabled without something to do.
 for (const action of actions) {
  if (action.kind === 'note' || action.kind === 'error') continue;
  assert.ok(action.label.length > 0, 'every action has a label');
  if (!action.enabled) assert.ok(action.reason.length > 0, action.id + ' explains why it is blocked');
 }
});

test('view model: a blocked control carries the reason and the way out', () => {
 // No stored message: Send now cannot work, and says so instead of failing.
 const withoutMessage = kitchen.actionsFor(order(), { platformReadable: false, outboxEntry: null });
 const send = withoutMessage.find((action) => action.id === 'send');
 assert.equal(send.enabled, false);
 assert.match(send.reason, /No message is stored/);
 // An order with no id has no tracking link to copy.
 const noId = kitchen.boardView({ orders: [order({ id: '' })], nowMs: NOW, platformReadable: false });
 assert.equal(noId.total, 0, 'a row without an id is not a card');
 // A platform order has no Undo, and the card says why rather than hiding it.
 const remote = kitchen.actionsFor(order({ remote: true, id: 'ord-9' }),
  { platformReadable: true, outboxEntry: null });
 const undo = remote.find((action) => action.id === 'undo');
 assert.ok(undo, 'Undo is explained, not silently absent');
 assert.equal(undo.enabled, false);
 assert.match(undo.reason, /device-only/);
 assert.equal(remote.some((action) => action.enabled && action.kind === 'undo'), false);
});

test('view model: columns, counts, unsent badge and the age of every card', () => {
 const view = kitchen.boardView({
  orders: [
   order({ id: 'a', statusHistory: [{ status: 'new', atMs: NOW - 60000 }] }),
   order({ id: 'b' }),
   order({ id: 'c', status: 'sent', statusHistory: [{ status: 'new', atMs: NOW }, { status: 'preparing', atMs: NOW }, { status: 'ready', atMs: NOW }] }),
  ],
  outbox: [{ orderId: 'a', message: 'm' }], nowMs: NOW, platformReadable: false,
 });
 assert.deepEqual(view.counts, { new: 1, preparing: 1, ready: 1, served: 0 });
 assert.equal(view.total, 3);
 const preparing = view.columns.find((column) => column.status === 'preparing').orders[0];
 assert.equal(preparing.unsent, true);
 assert.equal(preparing.ageMinutes, 6);
 assert.equal(preparing.statusLabel, 'Preparing');
 const sentCard = view.columns.find((column) => column.status === 'ready').orders[0];
 assert.equal(sentCard.unsent, false, 'a sent order carries no unsent badge');
});

test('view model: a failed action leaves its reason on the card', () => {
 const view = kitchen.boardView({ orders: [order()], nowMs: NOW, platformReadable: true,
  errors: { 'ord-1': 'The platform refused the move: order already ready.' } });
 const card = view.columns.find((column) => column.status === 'preparing').orders[0];
 assert.equal(card.error, 'The platform refused the move: order already ready.');
 assert.ok(card.actions.some((action) => action.kind === 'error'), 'the failure is an action row too');
});

test('the console renders from the view model, not from its own rules', () => {
 const admin = read('js/admin.js');
 assert.match(admin, /MenuKitchen\.boardView/);
 assert.match(admin, /disabled: !action\.enabled/);
 assert.match(admin, /'aria-disabled': action\.enabled \? 'false' : 'true'/);
 assert.match(admin, /action\.kind === 'send'/);
 assert.match(admin, /boardErrors\[order\.id\] = /);
 // The old ad-hoc rule is gone: no queued-order block left in the board.
 assert.equal(/queuedBlock/.test(admin), false, 'the queued block is removed');
 assert.equal(/Queued order: send it before marking Ready/.test(admin), false);
 // The misleading sentence on the board is gone too.
 assert.equal(/A queued \(unsent\) order cannot be marked Ready/.test(admin), false);
});

test('a disabled control never looks like a primary action (CSS contract)', () => {
 const css = read('styles.css');
 assert.match(css, /\.btn\[disabled\], \.btn\[aria-disabled="true"\] \{/);
 // 31.0: one disabled rule covers primary too (it follows .btn.primary, so
 // cream/muted wins; --surface-2 is a var(--cream) alias). Hover still
 // recolours a disabled primary via .btn.primary:hover — gap noted.
 assert.match(css, /\.btn\[disabled\], \.btn\[aria-disabled="true"\] \{[^}]*background:var\(--cream\);color:var\(--muted\)/);
 assert.match(css, /--surface-2:var\(--cream\)/);
 assert.match(css, /cursor:not-allowed/);
 assert.match(css, /\.action-note\{color:var\(--muted\)/);
 assert.match(css, /\.error,\.action-error,[^}]*color:var\(--danger\)/);
});

test('the board script is loaded by the console page', () => {
 const html = read('admin.html');
 assert.match(html, /<script src="js\/kitchen\.js(?:\?v=[^"]+)?"><\/script>/);
 assert.ok(html.indexOf('js/kitchen.js') > html.indexOf('js/status.js'), 'after status.js');
});
