// Profiles: several named menus on one device (one owner, two cafés, one
// phone). Pure: the registry is a plain object the caller stores, the menu
// documents live in menu.js under one storage key per profile.
//
// Shape: { v: 1, profiles: [{ id, name, createdAtMs }], activeId }
// Records (orders, bookings, closes) carry `profileId`; a record without one
// was logged before profiles existed and belongs to the first profile.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const MAX_PROFILES = 6, NAME_MAX = 40, VERSION = 1;
 const cleanName = (text, fallback) => {
  const name = Array.from(String(text === undefined || text === null ? '' : text)
   .replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim())
   .slice(0, NAME_MAX).join('');
  return name || (fallback === undefined ? 'Menu' : fallback);
 };
 const pad = (n) => String(n).padStart(2, '0');
 const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
 const list = (value) => (Array.isArray(value) ? value : []);
 function profile(id, name, atMs) {
  return { id, name: cleanName(name), createdAtMs: Number.isFinite(atMs) ? atMs : 0 };
 }
 let idCounter = 0;
 function newId(registry, nowMs) {
  const taken = new Set(list(registry && registry.profiles).map((entry) => entry && entry.id));
  let n = taken.size + 1;
  while (taken.has('p' + n)) n += 1;
  // Timestamp + a process counter + randomness: delete-then-create inside
  // the same millisecond must not resurrect the deleted profile's id and
  // inherit its document/revisions keys (bug 58).
  let id;
  do {
   idCounter += 1;
   id = 'p' + n + '-' + Math.max(0, Math.floor(nowMs || 0)).toString(36).slice(-4)
    + idCounter.toString(36) + Math.random().toString(36).slice(2, 6);
  } while (taken.has(id));
  return id;
 }
 const nameKey = (name) => cleanName(name, '').toLowerCase();
 function nameTaken(registry, name, exceptId) {
  const key = nameKey(name);
  return !!key && list(registry && registry.profiles)
   .some((entry) => entry && entry.id !== exceptId && nameKey(entry.name) === key);
 }
 // A unique label that still fits NAME_MAX: the suffix is never truncated
 // away, so two 40-char names cannot collapse into one (bug 58).
 function uniqueName(registry, base) {
  const taken = new Set(list(registry && registry.profiles).map((entry) => nameKey(entry.name)));
  const clean = cleanName(base, 'Menu');
  if (!taken.has(nameKey(clean))) return clean;
  for (let n = 2; ; n += 1) {
   const suffix = ' (' + n + ')';
   const label = Array.from(clean).slice(0, NAME_MAX - suffix.length).join('').trimEnd() + suffix;
   if (!taken.has(nameKey(label))) return label;
  }
 }
 // A registry that is missing, corrupt or points at a profile that is gone is
 // rebuilt around the profiles it can still trust; with none, one profile is
 // created for the document already on the device.
 function normalize(registry, opts) {
  const given = opts || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : 0;
  const source = isObject(registry) ? registry : {};
  const seen = new Set();
  const profiles = [];
  for (const entry of list(source.profiles)) {
   if (!isObject(entry) || typeof entry.id !== 'string' || !entry.id.trim()) continue;
   if (seen.has(entry.id)) continue;
   seen.add(entry.id);
   const entryProfile = profile(entry.id, entry.name, entry.createdAtMs);
   entryProfile.name = uniqueName({ profiles }, entryProfile.name);
   profiles.push(entryProfile);
  }
  if (!profiles.length) {
   profiles.push(profile('p1', cleanName(given.name, 'My menu'), nowMs));
  }
  let activeId = typeof source.activeId === 'string' && seen.has(source.activeId)
   ? source.activeId : profiles[0].id;
  return { v: VERSION, profiles, activeId };
}
function active(registry) {
  const reg = normalize(registry);
  return reg.profiles.find((entry) => entry.id === reg.activeId) || reg.profiles[0];
}
function find(registry, id) {
  return normalize(registry).profiles.find((entry) => entry.id === id) || null;
}
// {ok, registry, profile, reason}: full, duplicate-name, name-required.
function create(registry, name, nowMs) {
  const reg = normalize(registry, { nowMs });
  const clean = cleanName(name, '');
  if (!clean) return { ok: false, reason: 'name-required', registry: reg };
  if (nameTaken(reg, clean)) return { ok: false, reason: 'duplicate-name', registry: reg };
  if (reg.profiles.length >= MAX_PROFILES) return { ok: false, reason: 'too-many', registry: reg };
  const profileEntry = profile(newId(reg, nowMs), clean, nowMs);
  return {
   ok: true,
   registry: { ...reg, profiles: reg.profiles.concat(profileEntry), activeId: profileEntry.id },
   profile: profileEntry,
  };
}
function rename(registry, id, name) {
  const reg = normalize(registry);
  const clean = cleanName(name, '');
  if (!clean) return { ok: false, reason: 'name-required', registry: reg };
  if (!find(reg, id)) return { ok: false, reason: 'unknown', registry: reg };
  if (nameTaken(reg, clean, id)) return { ok: false, reason: 'duplicate-name', registry: reg };
  return {
   ok: true,
   registry: { ...reg, profiles: reg.profiles.map((entry) => (entry.id === id ? { ...entry, name: clean } : entry)) },
  };
}
// Removing the active profile falls back to the first remaining one; the last
// profile is never removed (there would be no menu left to show).
function remove(registry, id) {
  const reg = normalize(registry);
  if (reg.profiles.length <= 1) return { ok: false, reason: 'last-profile', registry: reg };
  if (!find(reg, id)) return { ok: false, reason: 'unknown', registry: reg };
  const profiles = reg.profiles.filter((entry) => entry.id !== id);
  const activeId = reg.activeId === id ? profiles[0].id : reg.activeId;
  return { ok: true, registry: { ...reg, profiles, activeId }, fallbackId: activeId };
}
function setActive(registry, id) {
  const reg = normalize(registry);
  if (!find(reg, id)) return { ok: false, reason: 'unknown', registry: reg };
  return { ok: true, registry: { ...reg, activeId: id } };
}
// A duplicate is a new profile entry; copying the document is the caller's job
// (it owns the documents). The name is made unique so two identical labels
// cannot appear in the switcher.
function duplicate(registry, sourceId, name, nowMs) {
  const reg = normalize(registry, { nowMs });
  const source = find(reg, sourceId) || active(reg);
  const base = cleanName(name || (source.name + ' 2'), source.name + ' 2');
  return create(reg, uniqueName(reg, base), nowMs);
}
// Which profile a record belongs to: its own, or the first profile for a record
// written before profiles existed.
function profileIdOf(record, registry) {
  const reg = normalize(registry);
  const id = record && typeof record.profileId === 'string' ? record.profileId : '';
  if (!id) return reg.profiles[0].id; // pre-profile legacy record
  return find(reg, id) ? id : ''; // deleted profile: belongs to nobody, never inherited
}
function filterRecords(records, profileId, registry) {
  const reg = normalize(registry);
  const wanted = find(reg, profileId) ? profileId : reg.activeId;
  return list(records).filter((record) => record && profileIdOf(record, reg) === wanted);
}
function withProfile(record, profileId) {
  const copy = { ...(record || {}) };
  if (typeof profileId === 'string' && profileId) copy.profileId = profileId;
  else delete copy.profileId;
  return copy;
}
// Scoped async/state guard (bugs 26, 34): any panel state that belongs to
// one profile/account (staff & audit lists, stock history, purchase
// overrides, bulk selection) captures a scope key when it starts loading
// and may only land if that key is still current when it finishes. A
// profile/account switch invalidates every in-flight load at once.
function scopeKey() {
 return Array.prototype.map.call(arguments, (part) => String(part == null ? '' : part)).join('|');
}
function createScopedState(initial) {
 let key = '', generation = 0, value = initial;
 return {
  begin(nextKey) { key = String(nextKey || ''); generation += 1; value = initial; return generation; },
  isCurrent(token, nextKey) {
   return token === generation && (nextKey === undefined || String(nextKey || '') === key);
  },
  finish(token, nextValue) {
   if (token !== generation) return false;
   value = nextValue; return true;
  },
  invalidate() { generation += 1; key = ''; value = initial; },
  get value() { return value; },
  get key() { return key; },
  get generation() { return generation; },
 };
}
// A selection is only meaningful inside the profile it was made in: the
// same seed dish ids exist in every cafe (bug 34).
function scopedSelection(profileId, ids) {
 return { profileId: String(profileId || ''), ids: new Set(list(ids).map(String)) };
}
function selectionFor(selection, profileId) {
 if (!selection || selection.profileId !== String(profileId || '')) return new Set();
 return new Set(selection.ids);
}
const docKey = (id) => 'profile.' + String(id || 'p1');
const revisionsKey = (id) => 'revisions.' + String(id || 'p1');
const api = {
 MAX_PROFILES, NAME_MAX, VERSION, cleanName, normalize, active, find, create, rename, remove,
 setActive, duplicate, profileIdOf, filterRecords, withProfile, docKey, revisionsKey,
 nameTaken, uniqueName, scopeKey, createScopedState, scopedSelection, selectionFor,
};
if (isNode) module.exports = api; root.MenuProfiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
