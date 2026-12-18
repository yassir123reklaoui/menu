// Kitchen board view model (round 15): which column an order sits in, and for
// every action on the card, whether it is enabled, what it says, and why it is
// blocked when it is.
//
// The rule this module exists for (owner, round 15): a control must never look
// enabled and do nothing. Cooking and delivery are two different axes — whether
// the WhatsApp message went out says nothing about whether the food is ready —
// so "Ready" is enabled on an unsent order, and the fact that the message is
// still unsent is shown as its own badge with its own "Send now" action.
//
// Pure: no storage, no DOM, no clock. The console renders what this returns and
// executes `action.id`; the tests assert the enabled/label/reason of each.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const status = isNode ? require('./status.js') : root.MenuStatus;
 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 const COLUMNS = ['new', 'preparing', 'ready', 'served'];
 const TRANSITIONS = {
  new: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['done'],
  served: [],
  done: [],
  cancelled: [],
 };
 // A merged order row (device log + platform), as the board receives it.
 function normalise(order) {
  const given = order || {};
  const statusOf = text(given.kitchenStatus) || (given.status === 'cancelled' ? 'cancelled' : status.current(given));
  return {
   id: text(given.id),
   status: statusOf === 'done' ? 'served' : statusOf,
   deliveryStatus: text(given.status), // 'sent' | 'queued'
   remote: given.remote === true,
   atMs: Number.isFinite(given.atMs) ? given.atMs : null,
   table: text(given.table),
   totalMinor: Number.isInteger(given.totalMinor) ? given.totalMinor : null,
   currency: text(given.currency),
   lines: Array.isArray(given.lines) ? given.lines : [],
   raw: given,
  };
 }
 function previousStatus(order) {
  const list = status.history(order && order.raw ? order.raw : order);
  if (list.length < 2) return null;
  return list[list.length - 2].status;
 }
 // actionsFor(order, ctx) -> [{id, kind, label, enabled, reason, emphasis, to?}]
 //   ctx: {platformReadable, outboxEntry, nowMs, error}
 function actionsFor(order, ctx) {
  const given = ctx || {};
  const row = normalise(order);
  const actions = [];
  const blocked = (id, kind, label, reason, extra) => actions.push({ id, kind, label,
   enabled: false, reason, emphasis: 'plain', ...(extra || {}) });
  const open = (id, kind, label, emphasis, extra) => actions.push({ id, kind, label,
   enabled: true, reason: '', emphasis: emphasis || 'primary', ...(extra || {}) });
  // 1. Moves. Cooking never waits on delivery (the owner's rule): an unsent
  //    order can be prepared and readied, because the kitchen is cooking it.
  for (const to of TRANSITIONS[row.status] || []) {
   const label = to === 'cancelled' ? 'Cancel' : (to === 'done' ? 'Served' : capitalise(to));
   open('move:' + to, 'transition', label, to === 'cancelled' ? 'danger' : 'primary', { to });
  }
  // 2. Delivery, as its own action. A queued order says so and offers the fix.
  if (row.deliveryStatus === 'queued' && !row.remote) {
   const entry = given.outboxEntry || null;
   const hasMessage = !!(entry && (entry.message || entry.text)) || !!text(row.raw && row.raw.message);
   if (hasMessage) open('send', 'send', 'Send now', 'plain');
   else blocked('send', 'send', 'Send now', 'No message is stored for this order, so there is nothing to send.');
  }
  // 3. Undo stays a device-only courtesy: the platform chain never goes back,
  //    so a platform order says that instead of offering a dead button.
  if (row.remote) {
   if (given.platformReadable !== false) {
    actions.push({ id: 'undo', kind: 'note', label: 'Undo', enabled: false, emphasis: 'plain',
     reason: 'Undo is device-only: a platform order moves forward only.' });
   }
  } else {
   const back = previousStatus(row);
   if (back) open('undo', 'undo', 'Undo', 'plain', { to: back === 'served' ? 'done' : back });
  }
  // 4. The tracking link is built from the order itself; without an id there
  //    is nothing to link to, and the button says so rather than failing.
  if (row.id) open('copy-tracking', 'copy', 'Copy tracking link', 'plain');
  else blocked('copy-tracking', 'copy', 'Copy tracking link', 'This order has no id yet, so it has no tracking link.');
  if (given.error) actions.push({ id: 'error', kind: 'error', label: given.error, enabled: false,
   emphasis: 'plain', reason: given.error });
  return actions;
 }
 function capitalise(value) { return value.charAt(0).toUpperCase() + value.slice(1); }
 function statusLabel(value) {
  return value === 'served' ? 'Served' : capitalise(value);
 }
 // boardView({orders, platformReadable, outbox, nowMs, errors}) -> {columns, counts}
 function boardView(input) {
  const given = input || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const outbox = Array.isArray(given.outbox) ? given.outbox : [];
  const errors = given.errors && typeof given.errors === 'object' ? given.errors : {};
  const rows = (Array.isArray(given.orders) ? given.orders : [])
   .map(normalise)
   .filter((row) => row.id)
   .sort((a, b) => (a.atMs || 0) - (b.atMs || 0) || (a.id < b.id ? -1 : 1));
  const columns = COLUMNS.map((name) => ({ status: name, label: statusLabel(name), orders: [] }));
  for (const row of rows) {
   const column = columns.find((entry) => entry.status === row.status) || columns[0];
   const outboxEntry = outbox.find((entry) => entry && entry.orderId === row.id) || null;
   const actions = actionsFor(row, { platformReadable: given.platformReadable,
    outboxEntry, nowMs, error: errors[row.id] });
   column.orders.push({
    ...row, statusLabel: statusLabel(row.status),
    ageMinutes: row.atMs === null ? 0 : Math.max(0, Math.floor((nowMs - row.atMs) / 60000)),
    unsent: row.deliveryStatus === 'queued',
    actions,
    notes: actions.filter((action) => action.kind === 'note' || (action.kind === 'error' && action.reason))
     .map((action) => action.reason),
    error: text(errors[row.id]),
   });
  }
  const counts = {};
  for (const column of columns) counts[column.status] = column.orders.length;
  return { columns, counts, total: rows.length };
 }
 // hasEnabledAction(order, ctx) — used by the tests to prove no card offers a
 // control that cannot do anything.
 function enabledActions(order, ctx) {
  return actionsFor(order, ctx).filter((action) => action.enabled);
 }
 const api = { COLUMNS, TRANSITIONS, normalise, actionsFor, boardView, enabledActions, statusLabel };
 if (isNode) module.exports = api;
 root.MenuKitchen = api;
})(typeof window !== 'undefined' ? window : globalThis);
