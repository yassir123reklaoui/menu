// Guest account-lite (round 13): the small amount of state a guest wants on
// every device — saved restaurants, dish favourites and the last order — and
// the merge that makes two devices agree without duplicates.
//
//   const merged = guestSync.merge(localState, remoteState);
//   merged.state -> the same shape both sides store
//   merged.counts -> what the merge added, so the console can say it
//
// Rules, stated once:
// - The state shape is fixed and versioned by the caller:
//   { savedRestaurants: string[], favourites: string[], lastOrder: object|null,
//     updatedAt: number }. Anything else is dropped, so a device cannot push
//   unknown fields into another device's storage.
// - Merge is a union, never a replacement: saved restaurants and favourites
//   keep the newest entries (capped), and the last order is the newer one by
//   its own `atMs` (a tie keeps the local copy, so the merge is stable when it
//   runs twice).
// - Ids are compared as trimmed strings. The same restaurant saved under its
//   slug on one device and its profile id on the other is the caller's job to
//   normalise (discovery.cardIds lists every id a card answers to); this module
//   never guesses that two different ids are one place.
// - A device-link code is six characters from an alphabet without look-alikes
//   (no O/0, I/1/L), normalised to upper case, and only its SHA-256 is stored
//   by the platform. `code()` needs a crypto source; without one it returns ''
//   and the caller must not mint a code.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const SAVED_CAP = 50;
 const FAVOURITES_CAP = 200;
 const MAX_LAST_LINES = 200;
 const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
 const CODE_LENGTH = 6;
 const text = (value) => (typeof value === 'string' ? value.trim() : '');

 function randomCode(length) {
  const size = Number.isInteger(length) && length >= 4 ? length : CODE_LENGTH;
  const cryptoObj = root.crypto || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') return '';
  const bytes = new Uint8Array(size);
  cryptoObj.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < size; i += 1) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
 }
 // normaliseCode('k7m 2qp') -> 'K7M2QP'; anything that is not 4-32 of the
 // alphabet returns '' (a typo is refused, never guessed at).
 function normaliseCode(value) {
  const raw = String(value === undefined || value === null ? '' : value)
   .toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (raw.length < 4 || raw.length > 32) return '';
  for (const character of raw) if (ALPHABET.indexOf(character) === -1) return '';
  return raw;
 }
 function cleanIds(value, cap) {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(value) ? value : []) {
   const id = text(entry);
   if (!id || seen.has(id)) continue;
   seen.add(id);
   out.push(id);
  }
  return out.slice(-cap);
 }
 function lastOrderAt(order) {
  if (!order || typeof order !== 'object') return null;
  for (const field of ['atMs', 'createdAtMs', 'createdAt']) {
   if (Number.isFinite(order[field])) return order[field];
  }
  return null;
 }
 function cleanOrder(order) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) return null;
  const atMs = lastOrderAt(order);
  if (atMs === null) return null;
  const lines = [];
  for (const line of Array.isArray(order.lines) ? order.lines : []) {
   if (!line || typeof line !== 'object') continue;
   const itemId = text(line.itemId);
   if (!itemId) continue;
   const qty = Number.isInteger(line.qty) && line.qty > 0 ? line.qty : 1;
   lines.push({
    itemId, qty,
    name: text(line.name).slice(0, 120),
    unitMinor: Number.isInteger(line.unitMinor) ? line.unitMinor : null,
    note: text(line.note).slice(0, 200),
   });
   if (lines.length >= MAX_LAST_LINES) break;
  }
  const clean = {
   id: text(order.id).slice(0, 80), atMs,
   totalMinor: Number.isInteger(order.totalMinor) ? order.totalMinor : null,
   currency: text(order.currency).slice(0, 3),
   table: text(order.table).slice(0, 12),
   restaurantId: text(order.restaurantId || order.slug).slice(0, 80),
   lines,
  };
  return clean;
 }
 // cleanState(value) -> the canonical shape. Unknown keys never survive, so a
 // stored or posted state cannot smuggle fields across devices.
 function cleanState(value) {
  const given = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const order = cleanOrder(given.lastOrder);
  return {
   savedRestaurants: cleanIds(given.savedRestaurants, SAVED_CAP),
   favourites: cleanIds(given.favourites, FAVOURITES_CAP),
   lastOrder: order,
   updatedAt: Number.isFinite(given.updatedAt) ? Math.round(given.updatedAt) : 0,
  };
 }
 // unionIds(local, remote, cap): local order first (the device the guest is
 // holding wins a display tie), then what only the other device knows, capped
 // to the newest entries.
 function unionIds(local, remote, cap) {
  const out = [];
  const seen = new Set();
  for (const id of cleanIds(local, cap).concat(cleanIds(remote, cap))) {
   if (seen.has(id)) continue;
   seen.add(id);
   out.push(id);
  }
  return out.slice(-cap);
 }
 function newerOrder(local, remote) {
  const left = cleanOrder(local);
  const right = cleanOrder(remote);
  if (!left) return right;
  if (!right) return left;
  const leftAt = lastOrderAt(left);
  const rightAt = lastOrderAt(right);
  return rightAt > leftAt ? right : left;
 }
 // merge(local, remote) -> {state, counts}. Pure and idempotent: merging the
 // result with either side again changes nothing.
 function merge(localState, remoteState) {
  const local = cleanState(localState);
  const remote = cleanState(remoteState);
  const savedRestaurants = unionIds(local.savedRestaurants, remote.savedRestaurants, SAVED_CAP);
  const favourites = unionIds(local.favourites, remote.favourites, FAVOURITES_CAP);
  const lastOrder = newerOrder(local.lastOrder, remote.lastOrder);
  // Which side the surviving order came from, decided by its own timestamp
  // rather than by object identity (every cleanOrder call returns a copy, so
  // identity would always claim "remote").
  const localAt = local.lastOrder ? lastOrderAt(local.lastOrder) : null;
  const remoteAt = remote.lastOrder ? lastOrderAt(remote.lastOrder) : null;
  const lastOrderFrom = lastOrder === null ? 'none'
   : (remoteAt !== null && (localAt === null || remoteAt > localAt)) ? 'remote' : 'local';
  const state = {
   savedRestaurants, favourites, lastOrder,
   updatedAt: Math.max(local.updatedAt, remote.updatedAt),
  };
  return {
   state,
   counts: {
    savedAdded: savedRestaurants.length - local.savedRestaurants.length,
    favouritesAdded: favourites.length - local.favourites.length,
    lastOrderFrom,
    savedTotal: savedRestaurants.length,
    favouritesTotal: favourites.length,
   },
  };
}
 // stateFromStorage({saved, favourites, lastOrder}) — the console and the guest
 // page keep these in three separate keys; this is the one place they become
 // the synced shape.
 function stateFromParts(parts) {
  const given = parts || {};
  return cleanState({
   savedRestaurants: given.savedRestaurants || given.saved,
   favourites: given.favourites,
   lastOrder: given.lastOrder,
   updatedAt: given.updatedAt,
  });
 }
 const api = {
  SAVED_CAP, FAVOURITES_CAP, ALPHABET, CODE_LENGTH,
  randomCode, normaliseCode, cleanState, cleanOrder, merge, unionIds, stateFromParts,
 };
 if (isNode) module.exports = api;
 root.MenuPlatformGuestSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
