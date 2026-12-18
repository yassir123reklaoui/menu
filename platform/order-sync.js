// Client order sync, pure half (round 12): reconcile the guest's local order
// log with the orders the API already has, and plan what still has to be
// pushed. No storage, no network, no clock — the guest wiring (parent's half)
// feeds both lists in and executes the queue plan.
//
// An order's identity is its client order id: `id`, `clientOrderId` or
// `client_order_id`, whichever the entry carries. The API create is
// idempotent on that id, so pushing a queued order twice is safe.
//
//   reconcile(localLog, apiOrders) -> {
//     orders,     // merged, deduped by id, newest first; the API copy wins
//                 // for status/server fields, local-only fields survive
//     queue,      // push plan, oldest first: [{action:'push', id, order}]
//                 // plus {action:'assign-id', order} for id-less entries
//     onlyLocal, onlyApi, duplicates, conflicts, counts,
//   }
//   planQueue(localLog, apiOrders) -> just the queue.
//
// Both inputs may be arrays or {orders: [...]} envelopes. Entries already
// marked synced (synced:true or syncState:'synced') are not queued again.
(function (root) {
 // Round 14 lifecycle, mirrored by the API: a strict chain, cancel only
 // from new/preparing, same-status is an idempotent no-op.
 const ORDER_TRANSITIONS = {
  new: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['done'],
  done: [],
  cancelled: [],
 };
 function canTransition(from, to) {
  if (from === to) return ORDER_TRANSITIONS[from] !== undefined;
  return (ORDER_TRANSITIONS[from] || []).indexOf(to) !== -1;
 }
 function nextStatuses(from) { return (ORDER_TRANSITIONS[from] || []).slice(); }
 function orderIdOf(order) {
  if (!order || typeof order !== 'object') return '';
  const id = order.id || order.clientOrderId || order.client_order_id || '';
  return typeof id === 'string' ? id.trim() : String(id || '');
 }
 function asList(input) {
  if (Array.isArray(input)) return input.filter((entry) => entry && typeof entry === 'object');
  if (input && Array.isArray(input.orders)) return asList(input.orders);
  return [];
 }
 function timeOf(order) {
  const value = order.createdAt !== undefined ? order.createdAt
   : (order.atMs !== undefined ? order.atMs : order.created_at);
  return Number.isFinite(value) ? value : 0;
 }
 function isSynced(order) {
  return order.synced === true || order.syncState === 'synced';
 }
 // First occurrence wins within one list; later copies are duplicates.
 function indexById(list) {
  const byId = new Map();
  const duplicates = [];
  const unidentified = [];
  for (const order of list) {
   const id = orderIdOf(order);
   if (!id) { unidentified.push(order); continue; }
   if (byId.has(id)) { if (!duplicates.includes(id)) duplicates.push(id); continue; }
   byId.set(id, order);
  }
  return { byId, duplicates, unidentified };
 }

 function reconcile(localLog, apiOrders) {
  const local = indexById(asList(localLog));
  const api = indexById(asList(apiOrders));
  const onlyLocal = [];
  const onlyApi = [];
  const conflicts = [];
  const orders = [];
  const queue = [];

  for (const [id, localOrder] of local.byId) {
   const apiOrder = api.byId.get(id);
   if (!apiOrder) {
    onlyLocal.push(id);
    orders.push({ ...localOrder, id });
    if (!isSynced(localOrder)) queue.push({ action: 'push', id, order: localOrder });
    continue;
   }
   if (localOrder.status && apiOrder.status && localOrder.status !== apiOrder.status) {
    conflicts.push({ id, localStatus: localOrder.status, apiStatus: apiOrder.status });
   }
   // API wins shared fields (status, totals, timestamps); local-only fields
   // (lines as the guest saw them, notes) are kept underneath.
   orders.push({ ...localOrder, ...apiOrder, id });
  }
  for (const [id, apiOrder] of api.byId) {
   if (local.byId.has(id)) continue;
   onlyApi.push(id);
   orders.push({ ...apiOrder, id });
  }
  for (const order of local.unidentified) {
   orders.push({ ...order });
   // No id means no idempotency key: the caller must mint one before push.
   if (!isSynced(order)) queue.push({ action: 'assign-id', id: '', order });
  }

  orders.sort((a, b) => timeOf(b) - timeOf(a));
  // Push oldest first so the kitchen sees orders in the order they were made;
  // assign-id entries keep their relative place by the same clock.
  queue.sort((a, b) => timeOf(a.order) - timeOf(b.order));

  const duplicates = [...new Set([...local.duplicates, ...api.duplicates])];
  return {
   orders,
   queue,
   onlyLocal,
   onlyApi,
   duplicates,
   conflicts,
   counts: {
    local: local.byId.size, api: api.byId.size, merged: orders.length,
    queued: queue.filter((entry) => entry.action === 'push').length,
    unidentified: local.unidentified.length,
   },
  };
 }
 function planQueue(localLog, apiOrders) {
  return reconcile(localLog, apiOrders).queue;
 }
 // dedupe(list) -> the list with later same-id copies dropped, order kept.
 function dedupe(list) {
  const seen = new Set();
  return asList(list).filter((order) => {
   const id = orderIdOf(order);
   if (!id) return true;
   if (seen.has(id)) return false;
   seen.add(id);
   return true;
  });
 }

 const api = { ORDER_TRANSITIONS, canTransition, nextStatuses, orderIdOf, reconcile, planQueue, dedupe };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformOrderSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
