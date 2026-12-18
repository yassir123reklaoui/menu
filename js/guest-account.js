// Guest account-lite (round 13): the guest's saved restaurants, dish
// favourites and last order, on every device, with a device-link code when
// there is no account.
//
//   const account = MenuGuestAccount.create({ storage, client });
//   account.state()            -> { savedRestaurants, favourites, lastOrder, updatedAt }
//   await account.sync()       -> { ok, code, state, counts } (merged, applied)
//   account.remember(order)    -> keeps the newest order in the synced state
//   account.link(code)         -> adopts a code another device shows
//
// Rules, stated once:
// - The three lists stay in the storage keys they already had
//   (`menu.v1.savedRestaurants`, `menu.v1.favourites`) plus one new
//   `menu.v1.lastOrder`; this module reads and writes them through the
//   injected storage, so the guest page and the tests share one implementation
//   and no other module has to know about sync.
// - The code lives in `menu.v1.guestCode`. A sync with no code creates one on
//   the platform and stores it; a sync with a code merges into that profile.
// - The merge itself is platform/guest-sync.js (pure, shared with the API), so
//   "merge without duplicates" is one rule in one place.
// - Nothing here touches the network except through the injected client, and
//   every failure is returned, never thrown: an offline guest keeps working.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const guestSync = isNode ? require('../platform/guest-sync.js') : root.MenuPlatformGuestSync;

 const SAVED_KEY = 'savedRestaurants';
 const FAVOURITES_KEY = 'favourites';
 const LAST_ORDER_KEY = 'lastOrder';
 const CODE_KEY = 'guestCode';
 const CODE_SCHEMA = 1;
 const STATE_SCHEMA = 1;

 function create(deps) {
  const given = deps || {};
  const storage = given.storage || null;
  const client = given.client || null;
  const clock = typeof given.now === 'function' ? given.now : () => Date.now();
  const MAX_SAVED = guestSync.SAVED_CAP;

  function read(key, fallback) {
   try {
    const raw = storage ? storage.getItem(key) : null;
    if (raw === null || raw === undefined || raw === '') return fallback;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'schemaVersion' in parsed) {
     return parsed.value === undefined ? fallback : parsed.value;
    }
    return parsed;
   } catch (e) { return fallback; }
  }
  // Written in MenuStore's own envelope ({schemaVersion, value}), so the guest
  // page's MenuStore.load and this module read the same bytes back.
  function write(key, value) {
   try {
    if (!storage) return false;
    if (value === null || value === undefined) { storage.removeItem(key); return true; }
    storage.setItem(key, JSON.stringify({ schemaVersion: STATE_SCHEMA, value }));
    return true;
   } catch (e) { return false; }
  }
  // The newest order the guest has placed on this device, in the synced shape.
  function newestOrder(orders) {
   let best = null;
   for (const order of Array.isArray(orders) ? orders : []) {
    if (!order || typeof order !== 'object') continue;
    const atMs = Number.isFinite(order.atMs) ? order.atMs
     : (Number.isFinite(order.createdAtMs) ? order.createdAtMs : null);
    if (atMs === null) continue;
    if (!best || atMs > best.atMs) best = { ...order, atMs };
   }
   return best;
  }
  function state() {
   return guestSync.cleanState({
    savedRestaurants: read(SAVED_KEY, []),
    favourites: read(FAVOURITES_KEY, []),
    lastOrder: read(LAST_ORDER_KEY, null),
    updatedAt: Number.isFinite(given.updatedAt) ? given.updatedAt : 0,
   });
  }
  function applyState(next, opts) {
   const clean = guestSync.cleanState(next);
   const options = opts || {};
   if (options.saved !== false) write(SAVED_KEY, clean.savedRestaurants);
   if (options.favourites !== false) write(FAVOURITES_KEY, clean.favourites);
   if (clean.lastOrder) write(LAST_ORDER_KEY, clean.lastOrder);
   else if (options.lastOrder !== false) write(LAST_ORDER_KEY, null);
   return clean;
  }
  function code() {
   const raw = read(CODE_KEY, '');
   const value = raw && typeof raw === 'object' ? raw.code : raw;
   return guestSync.normaliseCode(value);
  }
  // The code is stored as one envelope, not through write() (which would wrap
  // it a second time and make code() read an object).
  function setCode(value) {
   const clean = guestSync.normaliseCode(value);
   try {
    if (!storage) return clean;
    if (!clean) { storage.removeItem(CODE_KEY); return ''; }
    storage.setItem(CODE_KEY, JSON.stringify({ schemaVersion: CODE_SCHEMA, value: clean }));
   } catch (e) { /* a full quota must not lose the in-memory code */ }
   return clean;
  }
  function remember(order) {
   const current = state();
   const candidate = guestSync.cleanOrder(order);
   if (!candidate) return current;
   const merged = guestSync.merge(current, { lastOrder: candidate });
   return applyState(merged.state, { saved: false, favourites: false });
  }
  function save(savedRestaurants) {
   const current = state();
   return applyState({ ...current, savedRestaurants }, { favourites: false, lastOrder: false });
  }
  function favourites(list) {
   const current = state();
   return applyState({ ...current, favourites: list }, { saved: false, lastOrder: false });
  }
  // sync(): push this device's state, merge the answer, apply it locally. A
  // first sync with no code creates one (the platform mints it) and stores it,
  // which is what makes the code a device link the guest can type elsewhere.
  async function sync() {
   if (!client || typeof client.guestSync !== 'function') {
    return { ok: false, skipped: true, reason: 'no-client', state: state(), code: code() };
   }
   const local = state();
   const result = await client.guestSync({ code: code(), state: local });
   if (!result || !result.ok) {
    return { ok: false, reason: (result && (result.code || result.reason || result.error)) || 'sync-failed',
     status: (result && result.status) || 0, state: local, code: code() };
   }
   const payload = result.payload || {};
   const merged = guestSync.merge(local, payload.state);
   const applied = applyState(merged.state);
   if (payload.code) setCode(payload.code);
   return {
    ok: true, created: payload.created === true, code: payload.code || code(),
    state: applied, counts: merged.counts, updatedAt: clock(),
   };
  }
  // link(code): adopt another device's code, then sync so its list lands here.
  async function link(value) {
   const clean = guestSync.normaliseCode(value);
   if (!clean) return { ok: false, reason: 'invalid-code', state: state(), code: code() };
   setCode(clean);
   return await sync();
  }
  return { state, applyState, code, setCode, sync, link, remember, save, favourites, newestOrder, keys: {
   SAVED_KEY, FAVOURITES_KEY, LAST_ORDER_KEY, CODE_KEY,
  } };
 }

 const api = { create, SAVED_KEY, FAVOURITES_KEY, LAST_ORDER_KEY, CODE_KEY, CODE_SCHEMA, MAX_SAVED: guestSync.SAVED_CAP };
 if (isNode) module.exports = api;
 root.MenuGuestAccount = api;
})(typeof window !== 'undefined' ? window : globalThis);
