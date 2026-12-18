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
 function newId(registry, nowMs) {
  const taken = new Set(list(registry && registry.profiles).map((entry) => entry && entry.id));
  let n = taken.size + 1;
  while (taken.has('p' + n)) n += 1;
  // The timestamp keeps ids unique even after a profile was deleted and the
  // count came back down to a value an old id already used.
  return 'p' + n + '-' + Math.max(0, Math.floor(nowMs || 0)).toString(36).slice(-4);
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
   profiles.push(profile(entry.id, entry.name, entry.createdAtMs));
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
  const taken = new Set(reg.profiles.map((entry) => entry.name));
  let label = base, n = 2;
  while (taken.has(label)) { label = base + ' (' + n + ')'; n += 1; }
  return create(reg, label, nowMs);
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
const docKey = (id) => 'profile.' + String(id || 'p1');
const revisionsKey = (id) => 'revisions.' + String(id || 'p1');
const api = {
 MAX_PROFILES, NAME_MAX, VERSION, cleanName, normalize, active, find, create, rename, remove,
 setActive, duplicate, profileIdOf, filterRecords, withProfile, docKey, revisionsKey,
};
if (isNode) module.exports = api; root.MenuProfiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
