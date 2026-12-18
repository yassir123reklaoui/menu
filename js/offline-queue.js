// Offline-first guest actions (round 18, task 2): cart and favourite changes
// made while offline are queued with the value the guest saw (base) and the
// value they chose (desired), replayed in the order they happened when the
// connection returns, and resolved honestly when the same dish was edited on
// another device meanwhile. No silent last-write-wins: every clash is
// reported with which side won and why.
//
// Resolution per action, against the current (post-sync) value:
//   current == desired  -> already there (the other device made the same
//                          change, or a replay already landed): 'already'
//   current == base     -> nobody else touched it: apply desired ('applied')
//   otherwise           -> the other device changed it to a third value:
//                          the synced value wins, the queued change is NOT
//                          applied, and the guest is told ('conflict',
//                          winner: 'other-device').
// Cart quantities are the one additive case: if both devices only added,
// the adds combine (base 1, queued 3, current 2 -> 4) and that is reported
// as 'merged', never silently. A queued removal (desired 0) against a
// changed quantity is a conflict, not a merge — removing is a decision.
(function (root) {
 'use strict';
 const MAX_QUEUE = 200;

 function cleanAction(action) {
  if (!action || typeof action !== 'object') return null;
  const kind = action.kind === 'cart' || action.kind === 'favourite'
   ? action.kind : null;
  const itemId = typeof action.itemId === 'string' && action.itemId
   ? action.itemId : null;
  if (!kind || !itemId) return null;
  if (kind === 'cart') {
   if (!Number.isInteger(action.desired) || action.desired < 0) return null;
   if (!Number.isInteger(action.base) || action.base < 0) return null;
  } else if (typeof action.desired !== 'boolean'
   || typeof action.base !== 'boolean') return null;
  return { id: typeof action.id === 'string' && action.id ? action.id
     : kind + ':' + itemId + ':' + (action.atMs || 0),
   kind, itemId, base: action.base, desired: action.desired,
   atMs: Number.isFinite(action.atMs) ? action.atMs : 0,
   seq: Number.isInteger(action.seq) ? action.seq : 0 };
 }
 function clean(queue) {
  const seen = new Set(); const out = [];
  for (const entry of Array.isArray(queue) ? queue : []) {
   const action = cleanAction(entry);
   if (!action || seen.has(action.id)) continue;
   seen.add(action.id); out.push(action);
  }
  return out.sort((a, b) => a.seq - b.seq || a.atMs - b.atMs).slice(-MAX_QUEUE);
 }
 // enqueue(queue, action) -> the new queue. A second offline edit of the
 // same dish folds into the first queued action (base stays what the guest
 // first saw, desired becomes the latest choice), so replay stays one
 // decision per dish and the conflict check compares against the true base.
 function enqueue(queue, action) {
  const next = clean(queue);
  const incoming = cleanAction(action);
  if (!incoming) return next;
  const existing = next.find((entry) => entry.kind === incoming.kind
   && entry.itemId === incoming.itemId);
  if (existing) {
   existing.desired = incoming.desired;
   existing.atMs = incoming.atMs || existing.atMs;
   if (existing.desired === existing.base) {
    return next.filter((entry) => entry !== existing);
   }
   return next;
  }
  incoming.seq = next.length ? Math.max(...next.map((entry) => entry.seq)) + 1 : 1;
  if (incoming.desired === incoming.base) return next;
  return clean(next.concat(incoming));
 }

 // resolve(queue, current) -> { results, cart, favourites }
 // current: { cart: {itemId: qty}, favourites: [itemId] } — the state after
 // reconnect sync (what the other device / platform now holds).
 // results: one row per queued action, in replay order:
 //   { action, outcome: 'applied'|'merged'|'already'|'conflict',
 //     winner: 'this-device'|'other-device'|'both'|'same', final }
 function resolve(queue, current) {
  const state = current || {};
  const cart = { ...(state.cart || {}) };
  const favourites = new Set(Array.isArray(state.favourites)
   ? state.favourites : []);
  const results = [];
  for (const action of clean(queue)) {
   if (action.kind === 'favourite') {
    const now = favourites.has(action.itemId);
    let outcome; let winner;
    if (now === action.desired) { outcome = 'already'; winner = 'same'; }
    else if (now === action.base) {
     if (action.desired) favourites.add(action.itemId);
     else favourites.delete(action.itemId);
     outcome = 'applied'; winner = 'this-device';
    } else { outcome = 'conflict'; winner = 'other-device'; }
    results.push({ action, outcome, winner,
     final: favourites.has(action.itemId) });
    continue;
   }
   const now = Number.isInteger(cart[action.itemId]) ? cart[action.itemId] : 0;
   let outcome; let winner; let final = now;
   if (now === action.desired) { outcome = 'already'; winner = 'same'; }
   else if (now === action.base) {
    final = action.desired; outcome = 'applied'; winner = 'this-device';
   } else if (action.desired > action.base && now > action.base) {
    final = now + (action.desired - action.base);
    outcome = 'merged'; winner = 'both';
   } else { outcome = 'conflict'; winner = 'other-device'; }
   if (final > 0) cart[action.itemId] = final;
   else delete cart[action.itemId];
   results.push({ action, outcome, winner, final });
  }
  return { results, cart, favourites: [...favourites],
   conflicts: results.filter((row) => row.outcome === 'conflict') };
 }

 const api = { MAX_QUEUE, clean, enqueue, resolve };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuOfflineQueue = api;
})(typeof window !== 'undefined' ? window : globalThis);
