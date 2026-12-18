// Stock: optional per-item counts that run out. Integer counts, decremented on
// the device that logs the order (there is no backend, so stock is per device —
// stated in the console). Pure: the caller owns the document and its storage.
(function (root) {
 const DEFAULT_LOW = 3;
 const MAX_QTY = 99;
 function tracked(item) { return !!item && Number.isInteger(item.stockQty); }
 function remaining(item) { return tracked(item) ? Math.max(0, item.stockQty) : null; }
 function isOut(item) { return tracked(item) && item.stockQty <= 0; }
 function threshold(restaurant) {
  const value = restaurant && restaurant.lowStockThreshold;
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_LOW;
 }
 function isLow(item, at) {
  if (!tracked(item) || item.stockQty <= 0) return false;
  const limit = Number.isInteger(at) && at >= 0 ? at : DEFAULT_LOW;
  return item.stockQty <= limit;
 }
 // The new items array after an order is logged. Tracked items lose the ordered
 // quantity, floored at zero; untracked items are untouched. Merged cart lines
 // are summed per item first, so two option sets of one dish count twice.
 function decrement(items, lines) {
  const wanted = new Map();
  for (const line of Array.isArray(lines) ? lines : []) {
   const qty = Number.isInteger(line && line.qty) && line.qty > 0 ? line.qty : 0;
   if (!qty || !line.itemId) continue;
   wanted.set(line.itemId, (wanted.get(line.itemId) || 0) + qty);
  }
  const changed = [];
  const next = (Array.isArray(items) ? items : []).map((item) => {
   if (!item || !tracked(item) || !wanted.has(item.id)) return item;
   const from = item.stockQty;
   const to = Math.max(0, from - wanted.get(item.id));
   if (to === from) return item;
   changed.push({ id: item.id, from, to });
   return { ...item, stockQty: to };
  });
  return { items: next, changed };
 }
 // A cart line asking for more than remains. Never silently trimmed: the guest
 // sees the line flagged and the checkout is blocked until it is reduced.
 function cartProblems(lines, itemsById) {
  // Aggregate per item first: two option lines of one dish draw on the same
  // stock, so checking each line alone would let their sum oversell.
  const totals = new Map();
  for (const line of Array.isArray(lines) ? lines : []) {
   if (!line || !line.itemId || !Number.isInteger(line.qty)) continue;
   totals.set(line.itemId, (totals.get(line.itemId) || 0) + line.qty);
  }
  const out = [];
  for (const line of Array.isArray(lines) ? lines : []) {
   const item = itemsById ? itemsById[line.itemId] : null;
   if (!item || !tracked(item)) continue;
   const left = remaining(item);
   const want = totals.get(line.itemId) || line.qty;
   if (want > left) out.push({ key: line.key, itemId: line.itemId, want, remaining: left });
  }
  return out;
 }
 // Items at or below the threshold, lowest first, for the console's warning.
 function lowItems(items, restaurant) {
  const limit = threshold(restaurant);
  return (Array.isArray(items) ? items : [])
   .filter((item) => tracked(item) && item.stockQty <= limit)
   .map((item) => ({ id: item.id, name: item.name, stockQty: item.stockQty }))
   .sort((a, b) => a.stockQty - b.stockQty || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
 }
 function problems(item, at) {
  const E = [];
  if (!item || typeof item !== 'object') return E;
  if (item.stockQty !== undefined && item.stockQty !== null && item.stockQty !== '') {
   if (!Number.isInteger(item.stockQty) || item.stockQty < 0) E.push(at + '.stockQty: must be a whole count, 0 or more');
  }
  return E;
 }
 function restaurantProblems(restaurant) {
  const E = [];
  const value = restaurant && restaurant.lowStockThreshold;
  if (value !== undefined && value !== null && (!Number.isInteger(value) || value < 0)) {
   E.push('restaurant.lowStockThreshold: must be a whole count, 0 or more');
  }
  return E;
 }
 const api = { DEFAULT_LOW, MAX_QTY, tracked, remaining, isOut, threshold, isLow, decrement, cartProblems, lowItems, problems, restaurantProblems };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuStock = api;
})(typeof window !== 'undefined' ? window : globalThis);
