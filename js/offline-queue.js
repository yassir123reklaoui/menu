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
// Round 19: a queued cart action carries the whole line it was made on — the
// line key, its chosen options and its note — so replaying it rebuilds the
// same line instead of a bare quantity. Two option sets of one dish are two
// decisions, not one folded edit.
//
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
  const key = typeof action.key === 'string' ? action.key.slice(0, 160) : '';
  const note = typeof action.note === 'string' ? action.note.slice(0, 140) : '';
  const choices = action.choices && typeof action.choices === 'object'
   && !Array.isArray(action.choices) ? { ...action.choices } : {};
  return { id: typeof action.id === 'string' && action.id ? action.id
     : kind + ':' + itemId + ':' + (key ? key.slice(-8) : '') + (action.atMs || 0),
   kind, itemId, base: action.base, desired: action.desired,
   key, note, choices,
   // The slot this action speaks about: the line when the cart made one, the
   // dish otherwise. Replay compares against the same slot.
   slot: key || itemId,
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
   && entry.itemId === incoming.itemId && entry.slot === incoming.slot);
  if (existing) {
   existing.desired = incoming.desired;
   existing.atMs = incoming.atMs || existing.atMs;
   if (incoming.note) existing.note = incoming.note;
   if (Object.keys(incoming.choices).length) existing.choices = incoming.choices;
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
    // Boolean has no third value, so a clash is temporal: the other device
    // re-decided after this action was queued (meta timestamp newer).
    const meta = state.favouriteMeta && state.favouriteMeta[action.itemId];
    const redecided = Number.isFinite(meta) && action.atMs && meta > action.atMs
     && now !== action.desired;
    if (redecided) { outcome = 'conflict'; winner = 'other-device'; }
    else if (now === action.desired) { outcome = 'already'; winner = 'same'; }
    else if (now === action.base) {
     if (action.desired) favourites.add(action.itemId);
     else favourites.delete(action.itemId);
     outcome = 'applied'; winner = 'this-device';
    } else { outcome = 'conflict'; winner = 'other-device'; }
    results.push({ action, outcome, winner,
     final: favourites.has(action.itemId) });
    continue;
   }
   const slot = action.slot || action.itemId;
   const now = Number.isInteger(cart[slot]) ? cart[slot]
    : (Number.isInteger(cart[action.itemId]) ? cart[action.itemId] : 0);
   let outcome; let winner; let final = now;
   if (now === action.desired) { outcome = 'already'; winner = 'same'; }
   else if (now === action.base) {
    final = action.desired; outcome = 'applied'; winner = 'this-device';
   } else if (action.desired > action.base && now > action.base) {
    final = now + (action.desired - action.base);
    outcome = 'merged'; winner = 'both';
   } else { outcome = 'conflict'; winner = 'other-device'; }
   if (final > 0) cart[slot] = final;
   else { delete cart[slot]; if (slot !== action.itemId) delete cart[action.itemId]; }
   results.push({ action, outcome, winner, final });
  }
  return { results, cart, favourites: [...favourites],
   conflicts: results.filter((row) => row.outcome === 'conflict') };
 }

 // favouriteConflicts(queue, favourites) -> the favourite decisions the guest
 // must settle themselves, because another device set a third value while this
 // one was offline. Round 18 announced the winner and moved on; round 19 keeps
 // the decision open until the guest picks a side.
 function favouriteConflicts(queue, favourites, favouriteMeta) {
  const held = new Set(Array.isArray(favourites) ? favourites : []);
  const out = [];
  for (const action of clean(queue)) {
   if (action.kind !== 'favourite') continue;
   const now = held.has(action.itemId);
   const meta = favouriteMeta && favouriteMeta[action.itemId];
   const redecided = Number.isFinite(meta) && action.atMs && meta > action.atMs
    && now !== action.desired;
   if (!redecided && now === action.desired) continue;
   if (!redecided && now === action.base) continue;
   out.push({ id: action.itemId, desired: action.desired, current: now,
    queuedAtMs: action.atMs });
  }
  return out;
 }

 const api = { MAX_QUEUE, clean, enqueue, resolve, favouriteConflicts };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuOfflineQueue = api;
})(typeof window !== 'undefined' ? window : globalThis);
