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
 // Resolved lazily in the browser: delivery.js loads after kitchen.js there.
 const deliveryModule = isNode ? require('./delivery.js') : null;
 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 const COLUMNS = ['new', 'preparing', 'ready', 'served'];
 const VOID = ['cancelled', 'canceled', 'void', 'refunded'];
 const TRANSITIONS = {
  new: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['done'],
  served: [],
  done: [],
  cancelled: [],
 };
 // One vocabulary for "where is this order in the kitchen", wherever the
 // caller recorded it: an explicit kitchen/platform status wins, then the
 // last status-history entry, then a kitchen word in `status` itself (a
 // platform row), and only then the history module's default. Cancelled is
 // a real state here, not a fall-through to 'new' (bug 4), and 'done' is
 // the wire word for served.
 function kitchenWord(value) {
  const word = text(value).toLowerCase();
  if (word === 'done') return 'served';
  if (COLUMNS.indexOf(word) !== -1) return word;
  if (VOID.indexOf(word) !== -1) return 'cancelled';
  return '';
 }
 function historyOf(order) {
  const given = order && typeof order === 'object' ? order : {};
  if (Array.isArray(given.statusHistory)) return given.statusHistory;
  if (given.raw && Array.isArray(given.raw.statusHistory)) return given.raw.statusHistory;
  return [];
 }
 function kitchenStatus(order) {
  const given = order && typeof order === 'object' ? order : {};
  if (given.cancelled === true) return 'cancelled';
  const explicit = kitchenWord(given.kitchenStatus) || kitchenWord(given.platformStatus);
  if (explicit) return explicit;
  if (VOID.indexOf(text(given.status).toLowerCase()) !== -1) return 'cancelled';
  const hist = historyOf(given);
  for (let i = hist.length - 1; i >= 0; i -= 1) {
   const word = kitchenWord(hist[i] && hist[i].status);
   if (word) return word;
  }
  // A normalised row carries its kitchen state in `status`; a raw order
  // carries the WhatsApp delivery state there ('sent' | 'queued'), which
  // kitchenWord rejects, so the two axes never clash.
  const own = kitchenWord(given.status);
  if (own) return own;
  return status && status.current ? status.current(given.raw || given) : 'new';
 }
 function isVoid(order) { return kitchenStatus(order) === 'cancelled'; }
 function canTransition(order, to) {
  const from = kitchenStatus(order);
  const target = to === 'served' ? 'done' : text(to).toLowerCase();
  return (TRANSITIONS[from] || []).indexOf(target) !== -1;
 }
 // A merged order row (device log + platform), as the board receives it.
 // Normalising is idempotent (bug 3): boardView normalises, then actionsFor
 // normalises the row again, and the second pass must not lose the kitchen
 // state, the history (Undo reads it) or the delivery axis.
 function normalise(order) {
  const given = order || {};
  const raw = given.raw && typeof given.raw === 'object' ? given.raw : given;
  const deliveryStatus = text(given.deliveryStatus)
   || (['sent', 'queued'].indexOf(text(given.status)) !== -1 ? text(given.status) : text(raw.status));
  const state = kitchenStatus(given);
  return {
   id: text(given.id) || text(raw.id),
   status: state,
   kitchenStatus: state,
   deliveryStatus,
   remote: given.remote === true || raw.remote === true,
   atMs: Number.isFinite(given.atMs) ? given.atMs : (Number.isFinite(raw.atMs) ? raw.atMs : null),
   table: text(given.table) || text(raw.table),
   mode: text(given.mode) || text(raw.mode),
   address: text(given.address) || text(raw.address),
   guestName: text(given.guestName) || text(raw.guestName),
   guestPhone: text(given.guestPhone) || text(raw.guestPhone),
   delivery: given.delivery && typeof given.delivery === 'object' ? given.delivery
    : (raw.delivery && typeof raw.delivery === 'object' ? raw.delivery : undefined),
   totalMinor: Number.isSafeInteger(given.totalMinor) ? given.totalMinor
    : (Number.isSafeInteger(raw.totalMinor) ? raw.totalMinor : null),
   currency: text(given.currency) || text(raw.currency),
   lines: Array.isArray(given.lines) ? given.lines : (Array.isArray(raw.lines) ? raw.lines : []),
   statusHistory: historyOf(given),
   raw,
  };
 }
 function previousStatus(order) {
  const list = historyOf(order).map((entry) => kitchenWord(entry && entry.status)).filter(Boolean);
  if (list.length < 2) return null;
  return list[list.length - 2];
 }
 // Delivery is a second axis, but it is not an independent one (bug 21):
 // undoing or cancelling the kitchen side must say what happens to the
 // delivery side, and a parcel already with the driver cannot be rewound
 // or cancelled from the board. This returns the plan; syncDelivery below
 // executes it through js/delivery.js (whose rewind is the legal backward
 // edge, pre-pickup only).
 const DELIVERY_FOR_KITCHEN = { new: 'placed', preparing: 'preparing', ready: 'ready',
  served: 'ready', done: 'ready', cancelled: 'cancelled' };
 const DELIVERY_PATH = ['placed', 'preparing', 'ready', 'picked-up', 'on-the-way', 'delivered'];
 function deliveryOf(order) {
  const given = order && typeof order === 'object' ? order : {};
  if (given.delivery && typeof given.delivery === 'object') return given.delivery;
  if (given.raw && given.raw.delivery && typeof given.raw.delivery === 'object') return given.raw.delivery;
  return null;
 }
 function deliveryPlan(order, kitchenTo) {
  const delivery = deliveryOf(order);
  if (!delivery) return { ok: true, action: 'none', state: '', target: '' };
  const state = text(delivery.state) || 'placed';
  const target = DELIVERY_FOR_KITCHEN[text(kitchenTo).toLowerCase()] || '';
  if (!target) return { ok: false, action: 'blocked', state, target, reason: 'unknown-target' };
  if (state === target) return { ok: true, action: 'keep', state, target };
  if (state === 'delivered' || state === 'cancelled') {
   return { ok: false, action: 'blocked', state, target, reason: 'delivery-' + state };
  }
  const withDriver = DELIVERY_PATH.indexOf(state) >= DELIVERY_PATH.indexOf('picked-up');
  if (withDriver) {
   // The food has left: the kitchen cannot cancel or rewind underneath it.
   return { ok: false, action: 'blocked', state, target, reason: 'already-picked-up' };
  }
  if (target === 'cancelled') return { ok: true, action: 'cancel', state, target };
  const from = DELIVERY_PATH.indexOf(state), to = DELIVERY_PATH.indexOf(target);
  if (from === -1 || to === -1) return { ok: false, action: 'blocked', state, target, reason: 'unknown-state' };
  return { ok: true, action: to > from ? 'advance' : 'rewind', state, target,
   path: to > from ? DELIVERY_PATH.slice(from + 1, to + 1) : [target] };
 }
 // Execute deliveryPlan against the delivery axis (bug 21). Planning a
 // 'rewind' is not applying it: an Undo from ready to preparing must move
 // the delivery state back too, or the two axes diverge on the card.
 // syncDelivery(order, kitchenTo, nowMs) -> {ok, delivery} | {ok:false, reason, delivery}
 function syncDelivery(order, kitchenTo, nowMs) {
  const delivery = deliveryOf(order);
  if (!delivery) return { ok: true, delivery: order ? order.delivery : undefined };
  const plan = deliveryPlan(order, kitchenTo);
  if (!plan.ok) return { ok: false, reason: plan.reason, delivery };
  const mod = deliveryModule || root.MenuDelivery;
  if (!mod) return { ok: false, reason: 'no-delivery-module', delivery };
  const at = Number.isFinite(nowMs) ? nowMs : Date.now();
  if (plan.action === 'cancel') {
   const moved = mod.transition(delivery, 'cancelled', at);
   return moved.ok ? { ok: true, delivery: moved.delivery }
    : { ok: false, reason: moved.reason, delivery };
  }
  if (plan.action === 'advance') {
   let current = delivery;
   for (const next of plan.path || []) {
    const moved = mod.transition(current, next, at);
    if (!moved.ok) return { ok: false, reason: moved.reason, delivery };
    current = moved.delivery;
   }
   return { ok: true, delivery: current };
  }
  if (plan.action === 'rewind') {
   const moved = mod.rewind(delivery, plan.target, at);
   return moved.ok ? { ok: true, delivery: moved.delivery }
    : { ok: false, reason: moved.reason, delivery };
  }
  // keep/none: delivery already matches the kitchen target.
  return { ok: true, delivery };
 }
 // Which delivery controls a card may offer (bug 21): no driver assignment
 // on a delivered/cancelled order, reassignment while it is still out, and
 // no Advance once the kitchen side is cancelled.
 function deliveryActions(order) {
  const delivery = deliveryOf(order);
  if (!delivery) return { hasDelivery: false, state: '', canAdvance: false,
   canAssignDriver: false, canReassignDriver: false, reason: 'no-delivery' };
  const state = text(delivery.state) || 'placed';
  const voidOrder = isVoid(order);
  const closed = state === 'delivered' || state === 'cancelled' || voidOrder;
  return {
   hasDelivery: true,
   state,
   canAdvance: !closed && ['ready', 'picked-up', 'on-the-way'].indexOf(state) !== -1,
   canAssignDriver: !closed && !text(delivery.driverId),
   canReassignDriver: !closed && !!text(delivery.driverId),
   reason: closed ? (voidOrder ? 'order-cancelled' : 'delivery-' + state) : '',
  };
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
  //    A cancelled order is never sent.
  if (row.deliveryStatus === 'queued' && !row.remote && row.status !== 'cancelled') {
   const entry = given.outboxEntry || null;
   const hasMessage = !!(entry && (entry.message || entry.text)) || !!text(row.raw && row.raw.message);
   if (hasMessage) open('send', 'send', 'Send now', 'plain');
   else blocked('send', 'send', 'Send now', 'No message is stored for this order, so there is nothing to send.');
  }
  // 3. Undo stays a device-only courtesy: the platform chain never goes back,
  //    so a platform order says that instead of offering a dead button. A
  //    cancelled order has no undo: cancelling is terminal on the board.
  if (row.status !== 'cancelled') {
   if (row.remote) {
    if (given.platformReadable !== false) {
     actions.push({ id: 'undo', kind: 'note', label: 'Undo', enabled: false, emphasis: 'plain',
      reason: 'Undo is device-only: a platform order moves forward only.' });
    }
   } else {
    const back = previousStatus(row);
    if (back && back !== row.status) open('undo', 'undo', 'Undo', 'plain', { to: back === 'served' ? 'done' : back });
   }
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
  const word = kitchenWord(value) || text(value);
  return word === 'served' ? 'Served' : capitalise(word || 'new');
 }
 // boardView({orders, platformReadable, outbox, nowMs, errors})
 //   -> {columns, cancelled, counts, total, cancelledCount}
 // Cancelled orders are not New orders (bug 4): they leave the columns and
 // are reported separately, so counts.new is only work still to cook.
 function boardView(input) {
  const given = input || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const outbox = Array.isArray(given.outbox) ? given.outbox : [];
  const errors = given.errors && typeof given.errors === 'object' ? given.errors : {};
  const seen = new Set();
  const rows = (Array.isArray(given.orders) ? given.orders : [])
   .map(normalise)
   .filter((row) => {
    if (!row.id || seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
   })
   .sort((a, b) => (a.atMs || 0) - (b.atMs || 0) || (a.id < b.id ? -1 : 1));
  const columns = COLUMNS.map((name) => ({ status: name, label: statusLabel(name), orders: [] }));
  const cancelled = [];
  for (const row of rows) {
   const outboxEntry = outbox.find((entry) => entry && entry.orderId === row.id) || null;
   const actions = actionsFor(row, { platformReadable: given.platformReadable,
    outboxEntry, nowMs, error: errors[row.id] });
   const card = {
    ...row, statusLabel: statusLabel(row.status),
    ageMinutes: row.atMs === null ? 0 : Math.max(0, Math.floor((nowMs - row.atMs) / 60000)),
    unsent: row.deliveryStatus === 'queued' && row.status !== 'cancelled',
    actions,
    deliveryActions: deliveryActions(row),
    notes: actions.filter((action) => action.kind === 'note' || (action.kind === 'error' && action.reason))
     .map((action) => action.reason),
    error: text(errors[row.id]),
   };
   if (row.status === 'cancelled') cancelled.push(card);
   else columns[COLUMNS.indexOf(row.status)].orders.push(card);
  }
  const counts = {};
  for (const column of columns) counts[column.status] = column.orders.length;
  const total = columns.reduce((n, column) => n + column.orders.length, 0);
  return { columns, cancelled, counts, total, cancelledCount: cancelled.length };
 }
 // hasEnabledAction(order, ctx) — used by the tests to prove no card offers a
 // control that cannot do anything.
 function enabledActions(order, ctx) {
  return actionsFor(order, ctx).filter((action) => action.enabled);
 }
 const api = { COLUMNS, TRANSITIONS, VOID, kitchenStatus, isVoid, canTransition,
  normalise, actionsFor, boardView, enabledActions, statusLabel,
  deliveryPlan, deliveryActions, syncDelivery };
 if (isNode) module.exports = api;
 root.MenuKitchen = api;
})(typeof window !== 'undefined' ? window : globalThis);
