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
//
// Round 14 (account v2): a sync may answer with conflicts[] — a saved place
// or favourite removed on one device and kept on another. The conflict is
// surfaced, never silently resolved: this device's membership stands until
// the guest picks keep-mine or keep-the-list. Plus a read-only share link
// for the saved list, opening/saving a shared list, exporting everything
// the platform holds for the code, and deleting it (confirmed, plain).
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const guestSync = isNode ? require('../platform/guest-sync.js') : root.MenuPlatformGuestSync;

 const SAVED_KEY = 'savedRestaurants';
 const FAVOURITES_KEY = 'favourites';
 const LAST_ORDER_KEY = 'lastOrder';
 const CODE_KEY = 'guestCode';
 const CODE_SCHEMA = 1;
 const STATE_SCHEMA = 1;
 const CONFLICTS_KEY = 'guestConflicts';

 // ---- round 14: conflicts, sharing, my data (pure helpers) ---------------
 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 function conflictField(value) {
  const raw = text(value).toLowerCase();
  if (raw.indexOf('favour') !== -1 || raw.indexOf('favor') !== -1 || raw === 'dish' || raw === 'item') return 'favourites';
  return 'savedRestaurants';
 }
 // One conflict in one shape, whatever the platform called its parts:
 // {id, field, local, remote, name}. local/remote are membership booleans
 // when stated; null means "not stated" and the states decide.
 function cleanConflict(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const id = text(entry.id || entry.value || entry.slug || entry.restaurantId || entry.itemId || entry.key);
  if (!id) return null;
  const bool = (value) => (typeof value === 'boolean' ? value : null);
  return {
   id,
   field: conflictField(entry.field || entry.type || entry.kind || entry.list),
   type: conflictField(entry.field || entry.type || entry.kind || entry.list),
   name: text(entry.name || entry.label),
   local: bool(entry.local !== undefined ? entry.local : entry.mine),
   remote: bool(entry.remote !== undefined ? entry.remote
    : entry.list !== undefined && typeof entry.list === 'boolean' ? entry.list : entry.theirs),
   removedAtMs: Number.isFinite(entry.removedAtMs) ? entry.removedAtMs : null,
   keptAtMs: Number.isFinite(entry.keptAtMs) ? entry.keptAtMs : null,
  };
 }
 function cleanConflicts(value) {
  const out = []; const seen = new Set();
  for (const entry of Array.isArray(value) ? value : []) {
   const clean = cleanConflict(entry);
   if (!clean || seen.has(clean.field + ':' + clean.id)) continue;
   seen.add(clean.field + ':' + clean.id); out.push(clean);
  }
  return out;
 }
 function withMembership(state, field, id, member) {
  const clean = guestSync.cleanState(state);
  const list = clean[field].slice();
  const at = list.indexOf(id);
  if (member && at === -1) list.push(id);
  if (!member && at !== -1) list.splice(at, 1);
  return guestSync.cleanState({ ...clean, [field]: list });
 }
 // The state to show while conflicts are open: this device's membership
 // stands for every conflicted id, so a removal is not resurrected (and a
 // keep is not deleted) before the guest chooses.
 function holdConflicts(localState, mergedState, conflicts) {
  let next = guestSync.cleanState(mergedState);
  const local = guestSync.cleanState(localState);
  for (const conflict of cleanConflicts(conflicts)) {
   const mine = conflict.local !== null ? conflict.local : local[conflict.field].indexOf(conflict.id) !== -1;
   next = withMembership(next, conflict.field, conflict.id, mine);
  }
  return next;
 }
 // resolveConflicts(state, conflicts, choice | {field:id: choice}, remoteState)
 // keep-mine leaves membership as this device has it; keep-list takes the
 // other list's membership (the conflict's remote flag, else remoteState).
 function resolveConflicts(state, conflicts, choice, remoteState) {
  let next = guestSync.cleanState(state);
  const remote = remoteState ? guestSync.cleanState(remoteState) : null;
  const resolutions = [];
  for (const conflict of cleanConflicts(conflicts)) {
   const picked = choice && typeof choice === 'object'
    ? (choice[conflict.field + ':' + conflict.id] || choice[conflict.id]) : choice;
   const keepList = picked === 'list' || picked === 'keep-list' || picked === 'theirs' || picked === 'remote';
   if (keepList) {
    const member = conflict.remote !== null ? conflict.remote
     : remote ? remote[conflict.field].indexOf(conflict.id) !== -1 : true;
    next = withMembership(next, conflict.field, conflict.id, member);
   }
   resolutions.push({ id: conflict.id, field: conflict.field, choice: keepList ? 'list' : 'mine' });
  }
  return { state: next, resolutions };
 }
 // A shared list may name restaurants by slug string or by small objects.
 function cleanSharedList(value) {
  const raw = Array.isArray(value) ? value
   : value && Array.isArray(value.savedRestaurants) ? value.savedRestaurants
   : value && Array.isArray(value.saved) ? value.saved
   : value && Array.isArray(value.restaurants) ? value.restaurants : [];
  const out = [];
  for (const entry of raw) {
   const id = typeof entry === 'string' ? text(entry)
    : entry && typeof entry === 'object' ? text(entry.slug || entry.id || entry.restaurantId) : '';
   if (id && out.indexOf(id) === -1) out.push(id);
  }
  return out.slice(0, guestSync.SAVED_CAP);
 }
 // A share id out of a pasted link (?shared=, ?share=, #shared=) or bare id.
 function shareIdFrom(value) {
  const raw = text(value);
  if (!raw) return '';
  const match = raw.match(/[?&#](?:shared|share|list)=([^&#\s]+)/i) ||
   raw.match(/\/guest\/share\/([^/?#\s]+)/i);
  if (match) { try { return decodeURIComponent(match[1]).trim(); } catch (e) { return match[1].trim(); } }
  return /^[A-Za-z0-9_-]{3,80}$/.test(raw) ? raw : '';
 }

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
  // Round 15: a rotated device-link code replaces the stored one. The profile
  // and the saved lists do not move; only the key to them changes, and the old
  // key stops working at the platform on the same call.
  function adoptCode(value) {
   const next = setCode(value);
   return { ok: !!next, code: next };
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
  // Open conflicts + the remote state they came with, versioned like every
  // other stored value so the choice survives a reload.
  function conflicts() {
   const stored = read(CONFLICTS_KEY, null);
   if (!stored || typeof stored !== 'object') return { conflicts: [], remoteState: null, atMs: 0 };
   return {
    conflicts: cleanConflicts(stored.conflicts),
    remoteState: stored.remoteState ? guestSync.cleanState(stored.remoteState) : null,
    atMs: Number.isFinite(stored.atMs) ? stored.atMs : 0,
   };
  }
  function setConflicts(list, remoteState) {
   const clean = cleanConflicts(list);
   if (!clean.length) { write(CONFLICTS_KEY, null); return clean; }
   write(CONFLICTS_KEY, { conflicts: clean, remoteState: remoteState || null, atMs: clock() });
   return clean;
  }
  // sync(): push this device's state, merge the answer, apply it locally. A
  // first sync with no code creates one (the platform mints it) and stores it,
  // which is what makes the code a device link the guest can type elsewhere.
  async function sync(opts) {
   if (!client || typeof client.guestSync !== 'function') {
    return { ok: false, skipped: true, reason: 'no-client', state: state(), code: code(),
     conflicts: conflicts().conflicts };
   }
   const local = state();
   const resolutions = opts && Array.isArray(opts.resolutions) ? opts.resolutions : null;
   const result = await client.guestSync({ code: code(), state: local, resolutions });
   if (!result || !result.ok) {
    return { ok: false, reason: (result && (result.code || result.reason || result.error)) || 'sync-failed',
     status: (result && result.status) || 0, state: local, code: code(),
     conflicts: conflicts().conflicts };
   }
   const payload = result.payload || result;
   const merged = guestSync.merge(local, payload.state);
   const found = cleanConflicts(payload.conflicts || result.conflicts);
   // A conflict the guest just resolved is not re-opened by the same answer.
   const resolvedKeys = new Set((resolutions || []).map((entry) => entry.field + ':' + entry.id));
   const open = found.filter((conflict) => !resolvedKeys.has(conflict.field + ':' + conflict.id));
   const held = open.length ? holdConflicts(local, merged.state, open) : merged.state;
   const applied = applyState(held);
   if (payload.code) setCode(payload.code);
   setConflicts(open, payload.state ? guestSync.cleanState(payload.state) : null);
   return {
    ok: true, created: payload.created === true, code: payload.code || code(),
    state: applied, counts: merged.counts, updatedAt: clock(), conflicts: open,
   };
  }
  // resolveConflict(conflictOrId, 'mine'|'list'): apply the guest's choice
  // here first, then tell the platform, so the choice stands even offline.
  async function resolveConflict(target, choice) {
   const stored = conflicts();
   const wanted = typeof target === 'string'
    ? stored.conflicts.filter((conflict) => conflict.id === target)
    : cleanConflicts([target]);
   if (!wanted.length) return { ok: false, reason: 'no-conflict', state: state(), conflicts: stored.conflicts };
   const resolved = resolveConflicts(state(), wanted, choice, stored.remoteState);
   applyState(resolved.state);
   const remaining = stored.conflicts.filter((conflict) =>
    !wanted.some((entry) => entry.field === conflict.field && entry.id === conflict.id));
   setConflicts(remaining, stored.remoteState);
   const synced = await sync({ resolutions: resolved.resolutions });
   return { ok: true, choice: resolved.resolutions[0] && resolved.resolutions[0].choice,
    state: state(), conflicts: conflicts().conflicts, synced: synced.ok === true,
    syncReason: synced.ok ? null : synced.reason };
  }
  async function resolveAllConflicts(choice) {
   const stored = conflicts();
   if (!stored.conflicts.length) return { ok: true, state: state(), conflicts: [] };
   const resolved = resolveConflicts(state(), stored.conflicts, choice, stored.remoteState);
   applyState(resolved.state);
   setConflicts([], null);
   const synced = await sync({ resolutions: resolved.resolutions });
   return { ok: true, state: state(), conflicts: conflicts().conflicts, synced: synced.ok === true };
  }
  // ---- round 14: share / open / save-all ----------------------------------
  async function ensureCode() {
   if (code()) return { ok: true, code: code() };
   const synced = await sync();
   return synced.ok && code() ? { ok: true, code: code() }
    : { ok: false, reason: synced.reason || 'no-code', code: '' };
  }
  async function share() {
   if (!client || typeof client.guestShare !== 'function') {
    return { ok: false, skipped: true, reason: 'no-client', shareId: '', url: '' };
   }
   const ready = await ensureCode();
   if (!ready.ok) return { ok: false, reason: ready.reason, shareId: '', url: '' };
   const result = await client.guestShare(ready.code);
   if (!result || !result.ok) {
    return { ok: false, reason: (result && (result.code || result.reason || result.error)) || 'share-failed',
     status: (result && result.status) || 0, shareId: '', url: '' };
   }
   const payload = result.payload || result;
   const shareId = text(result.shareId || payload.shareId || payload.id);
   return { ok: !!shareId, shareId, url: text(result.url || payload.url || payload.link),
    savedRestaurants: state().savedRestaurants.slice() };
  }
  async function openShared(value) {
   const shareId = shareIdFrom(value);
   if (!shareId) return { ok: false, reason: 'invalid-share', shareId: '', savedRestaurants: [] };
   if (!client || typeof client.guestShared !== 'function') {
    return { ok: false, skipped: true, reason: 'no-client', shareId, savedRestaurants: [] };
   }
   const result = await client.guestShared(shareId);
   if (!result || !result.ok) {
    return { ok: false, reason: (result && (result.code || result.reason || result.error)) || 'share-failed',
     status: (result && result.status) || 0, shareId, savedRestaurants: [] };
   }
   const payload = result.payload || result;
   return { ok: true, shareId: text(result.shareId || payload.shareId) || shareId,
    savedRestaurants: cleanSharedList(result.savedRestaurants || payload) };
  }
  // Save the whole shared list in one tap: union, capped, never a duplicate.
  function saveShared(list) {
   const incoming = cleanSharedList(list);
   const current = state();
   const merged = guestSync.merge(current, { savedRestaurants: incoming });
   const applied = applyState(merged.state, { favourites: false, lastOrder: false });
   return { ok: true, savedRestaurants: applied.savedRestaurants,
    added: applied.savedRestaurants.length - current.savedRestaurants.length };
  }
  // ---- round 14: export + delete -------------------------------------------
  async function exportData() {
   const local = state();
   const fallback = { code: code(), state: local, exportedAtMs: clock(), source: 'device' };
   if (!code() || !client || typeof client.guestExport !== 'function') {
    return { ok: true, data: fallback, json: JSON.stringify(fallback, null, 2), source: 'device' };
   }
   const result = await client.guestExport(code());
   if (!result || !result.ok) {
    return { ok: true, data: fallback, json: JSON.stringify(fallback, null, 2), source: 'device',
     platformReason: (result && (result.code || result.reason || result.error)) || 'export-failed' };
   }
   const payload = result.payload || result;
   const data = result.data && typeof result.data === 'object' ? result.data
    : payload.export && typeof payload.export === 'object' ? payload.export : payload;
   return { ok: true, data, json: JSON.stringify(data, null, 2), source: 'platform' };
  }
  // Delete everything the platform holds for this code, then the local copy
  // of the synced lists and the code itself. Only on an explicit confirm;
  // a failed platform delete clears nothing.
  async function deleteData(opts) {
   const confirm = opts && typeof opts === 'object' ? opts.confirm === true : opts === true;
   if (!confirm) return { ok: false, reason: 'confirm-required', code: code() };
   const currentCode = code();
   if (currentCode && client && typeof client.guestDelete === 'function') {
    const result = await client.guestDelete(currentCode, { confirm: true });
    if (!result || !result.ok) {
     return { ok: false, reason: (result && (result.code || result.reason || result.error)) || 'delete-failed',
      status: (result && result.status) || 0, code: currentCode };
    }
   } else if (currentCode && client && typeof client.guestDelete !== 'function') {
    return { ok: false, skipped: true, reason: 'no-client', code: currentCode };
   }
   applyState({ savedRestaurants: [], favourites: [], lastOrder: null });
   setConflicts([], null);
   setCode('');
   return { ok: true, deleted: true, code: '', state: state() };
  }
  // link(code): adopt another device's code, then sync so its list lands here.
  async function link(value) {
   const clean = guestSync.normaliseCode(value);
   if (!clean) return { ok: false, reason: 'invalid-code', state: state(), code: code() };
   setCode(clean);
   return await sync();
  }
  return { state, applyState, code, setCode, adoptCode, sync, link, remember, save, favourites, newestOrder,
   conflicts, resolveConflict, resolveAllConflicts, share, openShared, saveShared,
   exportData, deleteData, deleteAccount: deleteData, keys: {
   SAVED_KEY, FAVOURITES_KEY, LAST_ORDER_KEY, CODE_KEY, CONFLICTS_KEY,
  } };
 }

 const api = { create, SAVED_KEY, FAVOURITES_KEY, LAST_ORDER_KEY, CODE_KEY, CONFLICTS_KEY, CODE_SCHEMA,
  MAX_SAVED: guestSync.SAVED_CAP,
  cleanConflict, cleanConflicts, holdConflicts, resolveConflicts, cleanSharedList, shareIdFrom };
 if (isNode) module.exports = api;
 root.MenuGuestAccount = api;
})(typeof window !== 'undefined' ? window : globalThis);
