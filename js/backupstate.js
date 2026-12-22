// Backup state: when was this device last exported, what has changed since,
// and what would a restore change before anything is written (round 10,
// task 5). backup.js builds and plans the file; this module is the memory
// around it.
//
// The marker is one versioned record under the store key 'backupExport'
// (store.js wraps it with its own schemaVersion; the record carries one
// too so a future shape can migrate):
//   { schemaVersion: 1, exportedAtMs, counts: { orders, revisions, ... } }
// It is deliberately NOT part of the backup file: exporting device A and
// restoring on device B must not make B believe it was exported.
//
// Reminder rule, stated once: unsaved = current count - marker count,
// floored at 0, for orders and revisions. The reminder shows when either
// is above zero, or when there has never been an export and the device
// already holds orders or revisions. Exporting writes a fresh marker, so
// the counts match and the reminder clears. Counts that go DOWN (pruning,
// a restore) never invent unsaved work.
//
// Restore diff, stated once: per section, records are matched by identity
// (id, else orderId, else profileId; closes by profile+day, revisions by
// profile+revision id, documents by profile). added = incoming identities
// not on this device, replaced = identities present on both sides (the
// file's copy overwrites this device's), removed = identities only here
// (a replace-all restore drops them). Anonymous records fall back to plain
// counts. The diff is computed from the plan's writes when there is a plan,
// so renamed profiles diff under their new ids.
// Pure apart from the injected store: no DOM, no clock of its own.
(function (root) {
 const KEY = 'backupExport';
 const SCHEMA_VERSION = 1;
 const SECTIONS = Object.freeze(['profiles', 'documents', 'revisions', 'orders',
  'bookings', 'closes', 'service', 'feedback', 'outbox']);
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const hasText = (value) => typeof value === 'string' && value.trim() !== '';
 const count = (value) => (Number.isInteger(value) && value > 0 ? value : 0);
 // One section as a flat list of records, whatever shape it arrived in:
 // a bare array, a log wrapper ({ orders: [...] }), the profiles registry,
 // or the revisions map ({ profileId: [revision, ...] }).
 function recordsOf(section, value) {
  if (Array.isArray(value)) return value;
  const given = object(value);
  if (!given) return [];
  if (section === 'profiles') return list(given.profiles);
  if (section === 'revisions') {
   const out = [];
   for (const profileId of Object.keys(given)) {
    for (const revision of list(given[profileId])) {
     out.push(object(revision) ? { ...revision, profileId } : revision);
    }
   }
   return out;
  }
  for (const key of [section, 'requests', 'entries', 'items']) {
   if (Array.isArray(given[key])) return given[key];
  }
  return [];
 }
 // countsOf(device) -> { profiles, documents, revisions, orders, bookings,
 //   closes, service, feedback, outbox, total }
 // Accepts a device object in backup.js shape, or bare numbers for the two
 // reminder counts ({ orders: 12, revisions: 3 }).
 function countsOf(device) {
  const given = object(device) || {};
  const counts = {};
  let total = 0;
  for (const section of SECTIONS) {
   counts[section] = Number.isInteger(given[section])
    ? count(given[section]) : recordsOf(section, given[section]).length;
   total += counts[section];
  }
  counts.total = total;
  return counts;
 }
 // Record identities for the reminder. Counts alone go blind once the
 // order log hits its cap: new orders prune old ones, the count never
 // moves, and the reminder never re-shows (bug 59). Identities (bounded)
 // make "new since export" exact even when the count is pinned.
 function identitiesOf(section, value) {
  const ids = [];
  for (const record of recordsOf(section, value)) {
   const id = identityOf(section, record);
   if (id && ids.indexOf(id) === -1) ids.push(id);
  }
  return ids.slice(-2000);
 }
 function markerFor(device, nowMs) {
  const given = object(device) || {};
  return {
   schemaVersion: SCHEMA_VERSION,
   exportedAtMs: Number.isFinite(nowMs) ? nowMs : Date.now(),
   counts: countsOf(device),
   orderIds: identitiesOf('orders', given.orders),
   revisionIds: identitiesOf('revisions', given.revisions),
  };
 }
 // A marker this version cannot read is no marker: the reminder then says
 // "never exported", which is the safe direction to be wrong in.
 function normalizeMarker(raw) {
  const given = object(raw);
  if (!given) return null;
  if (given.schemaVersion !== undefined && given.schemaVersion !== SCHEMA_VERSION) return null;
  if (!Number.isFinite(given.exportedAtMs)) return null;
  const counts = object(given.counts) ? countsOf(given.counts) : countsOf({});
  const ids = (value) => (Array.isArray(value) ? value.filter(hasText).slice(-2000) : null);
  return {
   schemaVersion: SCHEMA_VERSION, exportedAtMs: given.exportedAtMs, counts,
   orderIds: ids(given.orderIds), revisionIds: ids(given.revisionIds),
  };
 }
 // reminder(deviceOrCounts, marker) -> { show, neverExported, unsavedOrders,
 //   unsavedRevisions, unsavedTotal, counts, exportedAtMs }
 function reminder(device, marker) {
  const counts = countsOf(device);
  const known = normalizeMarker(marker);
  if (!known) {
   const unsavedOrders = counts.orders, unsavedRevisions = counts.revisions;
   return {
    show: unsavedOrders + unsavedRevisions > 0, neverExported: true,
    unsavedOrders, unsavedRevisions,
    unsavedTotal: unsavedOrders + unsavedRevisions,
    counts, exportedAtMs: null,
   };
  }
  const given = object(device) || {};
  const fresh = (section, markerIds, markerCount, currentCount) => {
   if (Array.isArray(markerIds)) {
    const knownIds = new Set(markerIds);
    return identitiesOf(section, given[section]).filter((id) => !knownIds.has(id)).length;
   }
   return Math.max(0, currentCount - markerCount);
  };
  const unsavedOrders = fresh('orders', known.orderIds, known.counts.orders, counts.orders);
  const unsavedRevisions = fresh('revisions', known.revisionIds, known.counts.revisions, counts.revisions);
  return {
    show: unsavedOrders + unsavedRevisions > 0, neverExported: false,
    unsavedOrders, unsavedRevisions,
    unsavedTotal: unsavedOrders + unsavedRevisions,
    counts, exportedAtMs: known.exportedAtMs,
  };
 }
 function storeOf(store) {
  if (store && typeof store.load === 'function' && typeof store.save === 'function') return store;
  return root.MenuStore || null;
 }
 function loadMarker(store) {
  const backend = storeOf(store);
  if (!backend) return null;
  return normalizeMarker(backend.load(KEY, null));
 }
 // recordExport(store, device, nowMs) -> the marker written. Exporting is
 // what clears the reminder, so this is called only after the file has
 // actually been handed to the owner (download started).
 function recordExport(store, device, nowMs) {
  const marker = markerFor(device, nowMs);
  const backend = storeOf(store);
  if (backend) backend.save(KEY, marker);
  return marker;
 }
 function clearMarker(store) {
  const backend = storeOf(store);
  if (backend && typeof backend.remove === 'function') backend.remove(KEY);
 }
 function identityOf(section, record) {
  if (!object(record)) return null;
  if (section === 'documents') return hasText(record.profileId) ? 'profile:' + record.profileId : null;
  if (section === 'revisions') {
   return hasText(record.id) ? 'rev:' + (record.profileId || '') + ':' + record.id : null;
  }
  if (section === 'closes') {
   const day = record.day || record.dayKey || record.date;
   return hasText(day) ? 'close:' + (record.profileId || '') + ':' + day : null;
  }
  if (section === 'feedback') {
   return hasText(record.orderId)
    ? 'feedback:' + (record.profileId || '') + ':' + record.orderId : null;
  }
  if (hasText(record.id)) return 'id:' + record.id;
  if (hasText(record.orderId)) return 'order:' + record.orderId;
  return null;
 }
 function sectionDiff(section, currentValue, incomingValue) {
  const current = recordsOf(section, currentValue);
  const incoming = recordsOf(section, incomingValue);
  const currentIds = current.map((record) => identityOf(section, record));
  const incomingIds = incoming.map((record) => identityOf(section, record));
  const named = currentIds.every(Boolean) && incomingIds.every(Boolean) &&
   (current.length > 0 || incoming.length > 0);
  let added, replaced, removed;
  if (named) {
   const here = new Set(currentIds), there = new Set(incomingIds);
   added = [...there].filter((id) => !here.has(id)).length;
   replaced = [...there].filter((id) => here.has(id)).length;
   removed = [...here].filter((id) => !there.has(id)).length;
  } else {
   added = Math.max(0, incoming.length - current.length);
   replaced = Math.min(current.length, incoming.length);
   removed = Math.max(0, current.length - incoming.length);
  }
  return {
   key: section, current: current.length, incoming: incoming.length,
   added, replaced, removed,
   net: incoming.length - current.length,
   changed: added + replaced + removed > 0 &&
    JSON.stringify(current) !== JSON.stringify(incoming),
  };
 }
 // diff(currentDevice, incoming) -> { sections, totals }
 // `incoming` is a plan's writes, a backup file's data, or the file itself.
 function diff(currentDevice, incoming) {
  const current = object(currentDevice) || {};
  const given = object(incoming) || {};
  const next = object(given.data) && given.format ? given.data : given;
  const sections = SECTIONS.map((section) => sectionDiff(section, current[section], next[section]));
  const totals = { current: 0, incoming: 0, added: 0, replaced: 0, removed: 0 };
  for (const section of sections) {
   totals.current += section.current;
   totals.incoming += section.incoming;
   totals.added += section.added;
   totals.replaced += section.replaced;
   totals.removed += section.removed;
  }
  return { sections, totals };
 }
 const api = {
  KEY, SCHEMA_VERSION, SECTIONS, recordsOf, countsOf, sectionCounts: countsOf,
  markerFor, normalizeMarker, reminder, loadMarker, recordExport, clearMarker,
  identityOf, identitiesOf, sectionDiff, diff, restoreDiff: diff,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuBackupState = api;
})(typeof window !== 'undefined' ? window : globalThis);
