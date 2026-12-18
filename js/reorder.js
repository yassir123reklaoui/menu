// Re-order (round 13): rebuild a cart from a past order at today's prices, and
// say exactly what changed line by line instead of quietly repricing.
//
//   const plan = MenuReorder.plan(order, itemsById, { nowMs, tz });
//   plan.cart          -> a cart ready for the drawer
//   plan.lines[]       -> one row per order line: { itemId, name, qty, status,
//                         wasUnitMinor, unitMinor, deltaMinor, flags[] }
//   plan.summary       -> counts + the money before and after
//
// Rules, stated once:
// - Every line is reported, including the ones that could not come back
//   (missing from the menu, unavailable now, sold out today). Nothing is
//   silently dropped.
// - A line whose unit price moved is `price-changed` and carries both prices
//   and the delta; the cart always uses today's price, because that is what
//   the guest will pay.
// - A required option group whose recorded choice no longer exists falls back
//   to today's default and the line is `options-changed`.
// - Quantity is clamped to the cart's per-line maximum; the line says so.
// - Pure: the clock and the timezone arrive as arguments, the cart module owns
//   the cart shape, and availability owns "can this be ordered now".
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const cartModule = isNode ? require('./cart.js') : root.MenuCart;
 const optionsModule = isNode ? require('./options.js') : root.MenuOptions;
 const availability = isNode ? require('./availability.js') : root.MenuAvailability;
 const MAX_QTY = 99;
 const text = (value) => (typeof value === 'string' ? value.trim() : '');

 function statusOf(flags) {
  if (flags.indexOf('missing') !== -1) return 'missing';
  if (flags.indexOf('unavailable') !== -1) return 'unavailable';
  if (flags.indexOf('options-changed') !== -1 && flags.indexOf('price-changed') !== -1) return 'changed';
  if (flags.indexOf('price-changed') !== -1) return 'price-changed';
  if (flags.indexOf('options-changed') !== -1) return 'options-changed';
  if (flags.indexOf('clamped') !== -1) return 'clamped';
  return 'ok';
 }
 function emptySummary() {
  return {
   lines: 0, restoredLines: 0, restoredQty: 0,
   ok: 0, priceChanged: 0, optionsChanged: 0, unavailable: 0, missing: 0, clamped: 0,
   totalWasMinor: 0, totalNowMinor: 0, deltaMinor: 0,
  };
 }
 // plan(order, itemsById, ctx) -> { cart, lines, summary, hasChanges }
 function plan(order, itemsById, ctx) {
  const given = ctx || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const tz = given.tz || 'UTC';
  const summary = emptySummary();
  const lines = [];
  let next = cartModule.createCart();
  const source = order && Array.isArray(order.lines) ? order.lines : [];
  for (const line of source) {
   summary.lines += 1;
   const itemId = text(line && line.itemId);
   const item = itemId && itemsById ? itemsById[itemId] : null;
   const recordedQty = Number.isInteger(line && line.qty) && line.qty > 0 ? line.qty : 1;
   const wasUnitMinor = Number.isInteger(line && line.unitMinor) ? line.unitMinor : null;
   if (!item) {
    summary.missing += 1;
    lines.push({
     itemId, name: text(line && line.name) || itemId, qty: recordedQty, status: 'missing',
     flags: ['missing'], wasUnitMinor, unitMinor: null, deltaMinor: null,
     choices: {}, note: text(line && line.note), message: 'not-on-menu',
    });
    continue;
   }
   const flags = [];
   const state = availability.status(item, nowMs, tz);
   if (!state || state.available === false) {
    summary.unavailable += 1;
    lines.push({
     itemId: item.id, name: text(line && line.name) || text(item.name && item.name.en) || item.id,
     qty: recordedQty, status: 'unavailable', flags: ['unavailable'],
     wasUnitMinor, unitMinor: null, deltaMinor: null,
     choices: {}, note: text(line && line.note), message: (state && state.reason) || 'unavailable',
    });
    continue;
   }
   // Options: keep a recorded choice that still exists, otherwise fall back to
   // today's default and say the line changed.
   const recorded = line && line.choices && typeof line.choices === 'object' ? line.choices : null;
   const choices = {};
   if (recorded) {
    for (const groupId of Object.keys(recorded)) {
     const group = optionsModule.findGroup(item, groupId);
     if (!group) { flags.push('options-changed'); continue; }
     const wanted = recorded[groupId];
     if (optionsModule.findChoice(item, groupId, wanted)) choices[groupId] = wanted;
     else flags.push('options-changed');
    }
   }
   const defaults = optionsModule.defaultChoices(item);
   for (const groupId of Object.keys(defaults)) {
    if (!choices[groupId]) {
     choices[groupId] = defaults[groupId];
     if (recorded && recorded[groupId] !== undefined && recorded[groupId] !== defaults[groupId]) {
      if (flags.indexOf('options-changed') === -1) flags.push('options-changed');
     }
    }
   }
   const unitMinor = optionsModule.unitPriceMinor(item, choices);
   if (wasUnitMinor !== null && wasUnitMinor !== unitMinor) flags.push('price-changed');
   const key = cartModule.lineKey(item.id, choices, line.note || '');
   const existing = next.lines.find((entry) => entry.key === key);
   const room = MAX_QTY - (existing ? existing.qty : 0);
   const qty = Math.min(recordedQty, Math.max(room, 0));
   if (qty < recordedQty) flags.push('clamped');
   if (qty > 0) next = cartModule.addLine(next, item.id, qty, { choices, note: line.note || '' });
   const status = statusOf(flags);
   if (status === 'ok') summary.ok += 1;
   if (status === 'price-changed' || status === 'changed') summary.priceChanged += 1;
   if (status === 'options-changed' || status === 'changed') summary.optionsChanged += 1;
   if (status === 'clamped') summary.clamped += 1;
   if (wasUnitMinor !== null) summary.totalWasMinor += wasUnitMinor * recordedQty;
   summary.totalNowMinor += unitMinor * qty;
   lines.push({
    itemId: item.id, name: text(line && line.name) || text(item.name && item.name.en) || item.id,
    qty, recordedQty, status, flags,
    wasUnitMinor, unitMinor,
    deltaMinor: wasUnitMinor === null ? null : unitMinor - wasUnitMinor,
    choices, note: text(line && line.note), message: status === 'ok' ? '' : status,
   });
  }
  summary.restoredLines = next.lines.length;
  summary.restoredQty = cartModule.cartCount(next);
  summary.deltaMinor = summary.totalNowMinor - summary.totalWasMinor;
  const hasChanges = summary.priceChanged + summary.optionsChanged + summary.unavailable +
   summary.missing + summary.clamped > 0;
  return { cart: next, lines, summary, hasChanges, totalNowMinor: summary.totalNowMinor };
}

const api = { plan, statusOf, MAX_QTY, emptySummary };
if (isNode) module.exports = api;
root.MenuReorder = api;
})(typeof window !== 'undefined' ? window : globalThis);
