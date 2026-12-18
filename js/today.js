// Today: the owner console's strip and health warnings as one pure selector.
// The strip's today numbers come from orders.summarize — the same function
// the Orders tab prints — so the two can never disagree. Revenue is the
// logged order total (after discount, including tax and service, queued
// orders included), matching the Orders tab and analytics.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const closures = isNode ? require('./closures.js') : root.MenuClosures;
 const stock = isNode ? require('./stock.js') : root.MenuStock;
 const offers = isNode ? require('./offers.js') : root.MenuOffers;
 const ordersModule = isNode ? require('./orders.js') : root.MenuOrders;
 const share = isNode ? require('./share.js') : root.MenuShare;
 const STORAGE_LIMIT_BYTES = 5 * 1024 * 1024;
 const STORAGE_WARN_RATIO = 0.8;
 // Fixed priority order; each warning fires at most once.
 const WARNING_ORDER = [
  'storage-nearly-full', 'share-too-long', 'no-whatsapp',
  'no-categories-with-items', 'low-stock', 'required-option-no-default',
 ];
 function topItemToday(orders, nowMs, tz) {
  const today = ordersModule.dayKey(nowMs, tz);
  const byId = new Map();
  for (const order of Array.isArray(orders) ? orders : []) {
   if (!order || ordersModule.dayKey(order.atMs, tz) !== today) continue;
   for (const line of Array.isArray(order.lines) ? order.lines : []) {
    const qty = Number.isInteger(line && line.qty) ? line.qty : 0;
    if (!qty) continue;
    const id = line.itemId || line.name || '?';
    const entry = byId.get(id) || { id, name: String(line.name || id), qty: 0, revenueMinor: 0 };
    entry.qty += qty;
    entry.revenueMinor += Number.isInteger(line.lineMinor) ? line.lineMinor : 0;
    byId.set(id, entry);
   }
  }
  const list = [...byId.values()].sort((a, b) =>
   b.qty - a.qty || b.revenueMinor - a.revenueMinor || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return list.length ? list[0] : null;
 }
 function runningOffers(menu, nowMs, tz) {
  const list = menu && menu.restaurant && Array.isArray(menu.restaurant.offers)
   ? menu.restaurant.offers : [];
  const day = offers.dayKey(nowMs, tz);
  // A minimum subtotal does not stop an offer running; it only gates a cart.
  return list.filter((offer) =>
   offers.status(offer, { subtotalMinor: Number.MAX_SAFE_INTEGER, day }) === 'ok').length;
 }
 function requiredWithoutDefault(menu) {
  const found = [];
  for (const item of menu && Array.isArray(menu.items) ? menu.items : []) {
   for (const group of Array.isArray(item.options) ? item.options : []) {
    if (!group || !group.required || !Array.isArray(group.choices) || !group.choices.length) continue;
    if (!group.choices.some((choice) => choice && choice.default)) {
     found.push({ itemId: item.id, groupId: group.id, item, group });
    }
   }
  }
  return found;
 }
 function select(input) {
  const given = input || {};
  const menu = given.menu || {};
  const restaurant = menu.restaurant || {};
  const tz = restaurant.timezone || 'UTC';
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const orders = Array.isArray(given.orders) ? given.orders : [];
  const revisions = Array.isArray(given.revisions) ? given.revisions : [];
  const summary = ordersModule.summarize(orders, nowMs, tz);
  // The same resolver the guest badge uses, closures included, so the strip
  // and the guest page cannot disagree about whether the restaurant is open.
  const state = closures.status(restaurant, nowMs, tz);
  const strip = {
   open: state.open,
   hasSchedule: state.hasSchedule,
   closesAtMs: state.closesAtMs,
   nextOpenMs: state.nextOpenMs,
   closedReason: state.closedReason || null,
   closure: state.closure || null,
   reopensDayKey: state.reopensDayKey || null,
   special: state.special === true,
   todayCount: summary.today.count,
   todayRevenueMinor: summary.today.revenueMinor,
   topItem: topItemToday(orders, nowMs, tz),
   queued: orders.filter((order) => order && order.status === 'queued').length,
   runningOffers: runningOffers(menu, nowMs, tz),
   lastRevisionAtMs: revisions.reduce(
    (top, rev) => (rev && Number.isFinite(rev.atMs) && rev.atMs > top ? rev.atMs : top), 0) || null,
  };
  const warnings = [];
  const storageBytes = Number.isFinite(given.storageBytes) ? given.storageBytes : null;
  const storageLimit = Number.isFinite(given.storageLimitBytes) && given.storageLimitBytes > 0
   ? given.storageLimitBytes : STORAGE_LIMIT_BYTES;
  if (storageBytes !== null && storageBytes >= storageLimit * STORAGE_WARN_RATIO) {
   warnings.push({ id: 'storage-nearly-full', bytes: storageBytes, limitBytes: storageLimit });
  }
  const shareLength = Number.isFinite(given.shareLength) ? given.shareLength : null;
  const shareLimit = Number.isFinite(given.shareLimit) && given.shareLimit > 0
   ? given.shareLimit : share.MAX_LINK;
  if (shareLength !== null && shareLength > shareLimit) {
   warnings.push({ id: 'share-too-long', length: shareLength, limit: shareLimit });
  }
  if (!String(restaurant.whatsapp || '').replace(/\D/g, '')) {
   warnings.push({ id: 'no-whatsapp' });
  }
  const categories = Array.isArray(menu.categories) ? menu.categories : [];
  const items = Array.isArray(menu.items) ? menu.items : [];
  if (!categories.some((category) => items.some((item) => item.categoryId === category.id))) {
   warnings.push({ id: 'no-categories-with-items' });
  }
  const low = stock.lowItems(items, restaurant);
  if (low.length) {
   warnings.push({
    id: 'low-stock', count: low.length, itemId: low[0].id, remaining: low[0].stockQty,
    threshold: stock.threshold(restaurant),
   });
  }
  const missingDefaults = requiredWithoutDefault(menu);
  if (missingDefaults.length) {
   warnings.push({
    id: 'required-option-no-default',
    count: missingDefaults.length,
    itemId: missingDefaults[0].itemId,
    groupId: missingDefaults[0].groupId,
   });
  }
  warnings.sort((a, b) => WARNING_ORDER.indexOf(a.id) - WARNING_ORDER.indexOf(b.id));
  return { strip, warnings };
 }
 const api = {
  STORAGE_LIMIT_BYTES, STORAGE_WARN_RATIO, WARNING_ORDER, select, topItemToday, runningOffers,
 };
 if (isNode) module.exports = api; root.MenuToday = api;
})(typeof window !== 'undefined' ? window : globalThis);
