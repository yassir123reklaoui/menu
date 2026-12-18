// Favourites and "order again": per-device favourite item ids, and rebuilding
// a cart from a logged order without pretending nothing changed. Pure: the
// caller owns storage and the confirm step.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const cart = isNode ? require('./cart.js') : root.MenuCart;
 const options = isNode ? require('./options.js') : root.MenuOptions;
 const availability = isNode ? require('./availability.js') : root.MenuAvailability;
 const MAX_FAVOURITES = 200;
 const MAX_QTY = 99;
 function clean(list) {
  const seen = new Set(); const out = [];
  for (const id of Array.isArray(list) ? list : []) {
   if (typeof id !== 'string' || !id || seen.has(id)) continue;
   seen.add(id); out.push(id);
   if (out.length >= MAX_FAVOURITES) break;
  }
  return out;
 }
 function has(list, itemId) { return clean(list).indexOf(itemId) !== -1; }
 function toggle(list, itemId) {
  const current = clean(list);
  if (current.indexOf(itemId) !== -1) return current.filter((id) => id !== itemId);
  return clean(current.concat(itemId));
 }
 // Rebuild a cart from a logged order against today's menu. Nothing is
 // silently dropped or repriced: every difference lands in the report.
 // Lines merge on item + options + note (cart.lineKey); quantities clamp to
 // MAX_QTY per merged line. A required group whose recorded choice is gone
 // falls back to its default and counts as a removed option; orders logged
 // before choices were recorded count their required groups the same way,
 // because the guest's actual choice is unknown.
 function rebuild(order, itemsById, ctx) {
  const given = ctx || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const tz = given.tz || 'UTC';
  const report = {
   restoredLines: 0, restoredQty: 0, missing: 0, unavailable: 0,
   optionsRemoved: 0, priceChanged: 0, clamped: 0,
  };
  let next = cart.createCart();
  const lines = order && Array.isArray(order.lines) ? order.lines : [];
  for (const line of lines) {
   const item = line && itemsById ? itemsById[line.itemId] : null;
   if (!item) { report.missing += 1; continue; }
   if (!availability.status(item, nowMs, tz).available) { report.unavailable += 1; continue; }
   const recorded = line.choices && typeof line.choices === 'object' ? line.choices : null;
   const choices = {};
   let removed = 0;
   for (const group of options.groupsFor(item)) {
    const wanted = recorded ? recorded[group.id] : undefined;
    if (wanted !== undefined && wanted !== null && wanted !== '') {
     if (options.findChoice(item, group.id, wanted)) choices[group.id] = wanted;
     else removed += 1;
    } else if (group.required && Array.isArray(group.choices) && group.choices.length) {
     // No recorded choice for a required group (old log, or the group is
     // new): the default stands in, and the guest is told.
     removed += 1;
    }
   }
   if (recorded) {
    for (const groupId of Object.keys(recorded)) {
     if (!options.findGroup(item, groupId)) removed += 1;
    }
   }
   const defaults = options.defaultChoices(item);
   for (const groupId of Object.keys(defaults)) {
    if (!choices[groupId]) choices[groupId] = defaults[groupId];
   }
   report.optionsRemoved += removed;
   const unitMinor = options.unitPriceMinor(item, choices);
   if (Number.isInteger(line.unitMinor) && line.unitMinor !== unitMinor) report.priceChanged += 1;
   const wantedQty = Number.isInteger(line.qty) && line.qty > 0 ? line.qty : 1;
   const key = cart.lineKey(item.id, choices, line.note || '');
   const existing = next.lines.find((l) => l.key === key);
   const room = MAX_QTY - (existing ? existing.qty : 0);
   const qty = Math.min(wantedQty, Math.max(room, 0));
   if (qty < wantedQty) report.clamped += 1;
   if (qty > 0) next = cart.addLine(next, item.id, qty, { choices, note: line.note || '' });
  }
  report.restoredLines = next.lines.length;
  report.restoredQty = cart.cartCount(next);
  return { cart: next, report };
 }
 const api = { MAX_FAVOURITES, MAX_QTY, clean, has, toggle, rebuild };
 if (isNode) module.exports = api; root.MenuFavourites = api;
})(typeof window !== 'undefined' ? window : globalThis);
