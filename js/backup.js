// Backup: one file for the whole device, and a restore that validates every
// section before it writes anything.
//
// File shape (format 'menu-device-backup', schemaVersion 1):
//   { format, schemaVersion, appVersion, createdAtMs,
//     manifest: { sections: [{ key, schemaVersion, count }], counts },
//     data: { profiles, documents, revisions, orders, bookings, closes,
//             service, feedback, outbox },
//     checksum }
// The checksum covers everything except itself, over a canonical JSON
// (object keys sorted), so flipping one character anywhere in the file is
// detected. It is a corruption check, not a signature.
//
// Restore rules:
// - Nothing is written until the whole file has been read: the checksum, the
//   format, the schema version and every section's type and count must pass.
//   A corrupt, partial or newer file is refused whole with problems listed.
// - A profile id that already exists on this device is renamed (p1 -> p1-r2)
//   and every record, document and revision naming it is remapped, so a
//   restore can never merge two cafés into one.
// - The plan is data: { writes: {section: value} } the caller applies. There
//   is no partial write path because there is no write inside this module.
// - A menu-only JSON document still restores through menu.importJSON; detect()
//   tells the caller which file it is looking at.
// Pure: no storage, no DOM, no clock (createdAtMs/nowMs arrive as arguments).
(function (root) {
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const hasText = (value) => typeof value === 'string' && value.trim() !== '';
 const FORMAT = 'menu-device-backup';
 const SCHEMA_VERSION = 1;
 const SECTIONS = Object.freeze(['profiles', 'documents', 'revisions', 'orders', 'bookings', 'closes', 'service', 'feedback', 'outbox']);
 const ARRAY_SECTIONS = Object.freeze(['documents', 'orders', 'bookings', 'closes', 'service', 'feedback', 'outbox']);
 // Canonical JSON: object keys sorted, so the same data always hashes the
 // same, whatever order the browser wrote the keys in.
 function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value === undefined ? null : value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
 }
 // FNV-1a 32-bit, hex. Cheap, deterministic and enough to catch a damaged or
 // hand-edited file; deliberately not cryptographic.
 function checksum(value) {
  const text = typeof value === 'string' ? value : canonical(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
   h ^= text.charCodeAt(i);
   h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('00000000' + h.toString(16)).slice(-8);
 }
 function countOf(section) {
  if (Array.isArray(section)) return section.length;
  if (object(section)) return Array.isArray(section.profiles) ? section.profiles.length : Object.keys(section).length;
  return 0;
 }
 function sectionTypeOk(key, value) {
  if (key === 'profiles') return object(value) && Array.isArray(value.profiles);
  if (key === 'revisions') return object(value);
  if (ARRAY_SECTIONS.indexOf(key) !== -1) return Array.isArray(value);
  return false;
 }
 // build(input, {nowMs, appVersion}) -> the file object.
 function build(input, opts) {
  const given = object(input) || {};
  const when = opts || {};
  const data = {};
  for (const key of SECTIONS) {
   if (key === 'profiles') {
    const registry = object(given.profiles) || { activeId: '', profiles: [] };
    data.profiles = { activeId: String(registry.activeId || ''), profiles: list(registry.profiles).map((profile) => ({ ...profile })) };
   } else if (key === 'revisions') {
    const revisions = object(given.revisions) || {};
    data.revisions = {};
    for (const id of Object.keys(revisions)) data.revisions[id] = list(revisions[id]).map((entry) => ({ ...entry }));
   } else {
    data[key] = list(given[key]).map((entry) => (object(entry) ? { ...entry } : entry));
   }
  }
  const sections = SECTIONS.map((key) => ({
   key, schemaVersion: SCHEMA_VERSION, count: countOf(data[key]),
  }));
  const body = {
   format: FORMAT,
   schemaVersion: SCHEMA_VERSION,
   appVersion: hasText(when.appVersion) ? when.appVersion : '',
   createdAtMs: Number.isFinite(when.nowMs) ? when.nowMs : Date.now(),
   manifest: { sections, counts: Object.fromEntries(sections.map((section) => [section.key, section.count])) },
   data,
  };
  return { ...body, checksum: checksum(body) };
 }
 // detect(file) -> 'backup' | 'menu' | 'unknown'. A menu document is what the
 // Import / export tab has always accepted, and it keeps working unchanged.
 function detect(file) {
  const value = object(file);
  if (!value) return 'unknown';
  if (value.format === FORMAT) return 'backup';
  if (object(value.restaurant) && Array.isArray(value.items)) return 'menu';
  if (object(value.menu) && object(value.menu.restaurant)) return 'menu';
  return 'unknown';
 }

 // Deep record validation (bug 5): a checksum only proves the file was not
 // damaged; it does not prove the records inside make sense. Duplicate or
 // missing profiles/documents, documents for unknown profiles, and garbage
 // records are refused whole, before any write is planned.
 function recordProblems(data) {
  const problems = [];
  const registry = object(data.profiles) || {};
  const profiles = list(registry.profiles);
  const profileIds = new Set(), profileNames = new Set();
  profiles.forEach((profile, i) => {
   const at = 'profiles[' + i + ']';
   if (!object(profile)) { problems.push('record:' + at); return; }
   if (!hasText(profile.id)) problems.push('record:' + at + '.id');
   else if (profileIds.has(profile.id)) problems.push('duplicate-profile:' + profile.id);
   else profileIds.add(profile.id);
   if (!hasText(profile.name)) problems.push('record:' + at + '.name');
   else {
    const key = profile.name.trim().toLowerCase();
    if (profileNames.has(key)) problems.push('duplicate-profile-name:' + profile.name.trim());
    profileNames.add(key);
   }
   if (profile.createdAtMs !== undefined && !Number.isFinite(profile.createdAtMs)) {
    problems.push('record:' + at + '.createdAtMs');
   }
  });
  if (profiles.length) {
   if (!hasText(registry.activeId) || !profileIds.has(registry.activeId)) {
    problems.push('record:profiles.activeId');
   }
  } else if (registry.activeId) problems.push('record:profiles.activeId');
  const docIds = new Set();
  list(data.documents).forEach((entry, i) => {
   const at = 'documents[' + i + ']';
   if (!object(entry) || !hasText(entry.profileId)) { problems.push('record:' + at + '.profileId'); return; }
   if (!profileIds.has(entry.profileId)) problems.push('unknown-profile:' + at + ':' + entry.profileId);
   if (docIds.has(entry.profileId)) problems.push('duplicate-document:' + entry.profileId);
   docIds.add(entry.profileId);
   const doc = object(entry.doc);
   if (!doc || !object(doc.restaurant) || !Array.isArray(doc.items) ||
    (doc.categories !== undefined && !Array.isArray(doc.categories))) {
    problems.push('record:' + at + '.doc');
   } else if (doc.schemaVersion !== undefined &&
    (!Number.isInteger(doc.schemaVersion) || doc.schemaVersion < 1 || doc.schemaVersion > SCHEMA_VERSION)) {
    problems.push('record:' + at + '.doc.schemaVersion');
   }
  });
  for (const id of profileIds) {
   if (!docIds.has(id)) problems.push('missing-document:' + id);
  }
  const revisions = object(data.revisions) || {};
  for (const id of Object.keys(revisions)) {
   if (!profileIds.has(id)) problems.push('unknown-profile:revisions:' + id);
   if (!Array.isArray(revisions[id])) { problems.push('record:revisions.' + id); continue; }
   const seen = new Set();
   revisions[id].forEach((entry, i) => {
    const at = 'revisions.' + id + '[' + i + ']';
    if (!object(entry) || !hasText(entry.id)) { problems.push('record:' + at + '.id'); return; }
    if (seen.has(entry.id)) problems.push('duplicate-revision:' + id + ':' + entry.id);
    seen.add(entry.id);
    if (entry.atMs !== undefined && !Number.isFinite(entry.atMs)) problems.push('record:' + at + '.atMs');
    if (entry.doc !== undefined && !object(entry.doc)) problems.push('record:' + at + '.doc');
   });
  }
  const identityOf = (section, entry) => {
   if (section === 'closes') {
    const day = entry.day || entry.dayKey || entry.date;
    return hasText(day) ? (entry.profileId || '') + ':' + day : null;
   }
   if (hasText(entry.id)) return entry.id;
   if (hasText(entry.orderId)) return 'order:' + entry.orderId;
   return null;
  };
  for (const section of ['orders', 'bookings', 'closes', 'service', 'feedback', 'outbox']) {
   const seen = new Set();
   list(data[section]).forEach((entry, i) => {
    const at = section + '[' + i + ']';
    if (!object(entry)) { problems.push('record:' + at); return; }
    if (entry.profileId !== undefined && entry.profileId !== null && entry.profileId !== '' &&
     !profileIds.has(entry.profileId)) {
     problems.push('unknown-profile:' + at + ':' + entry.profileId);
    }
    const identity = identityOf(section, entry);
    if (!identity) problems.push('record:' + at + '.id');
    else if (seen.has(identity)) problems.push('duplicate-record:' + section + ':' + identity);
    else seen.add(identity);
    if (section === 'orders') {
     if (!Number.isSafeInteger(entry.totalMinor)) problems.push('record:' + at + '.totalMinor');
     if (!Array.isArray(entry.lines)) problems.push('record:' + at + '.lines');
     if (entry.atMs !== undefined && !Number.isFinite(entry.atMs)) problems.push('record:' + at + '.atMs');
    }
   });
  }
  return problems;
 }
 // inspect(file) -> { ok, problems, counts, appVersion, createdAtMs }
 // Problems are codes: not-object, format, schema-missing, schema-newer,
 // checksum, manifest, section-missing, section-type, section-count.
 function inspect(file) {
  const value = object(file);
  if (!value) return { ok: false, problems: ['not-object'], counts: {} };
  const problems = [];
  if (value.format !== FORMAT) problems.push('format');
  if (!Number.isInteger(value.schemaVersion)) problems.push('schema-missing');
  else if (value.schemaVersion > SCHEMA_VERSION) problems.push('schema-newer');
  else if (value.schemaVersion < SCHEMA_VERSION) problems.push('schema-unsupported');
  if (!object(value.data)) problems.push('section-missing');
  if (!object(value.manifest) || !Array.isArray(value.manifest.sections)) problems.push('manifest');
  if (problems.length) return { ok: false, problems, counts: {} };
  const body = { ...value };
  delete body.checksum;
  if (checksum(body) !== value.checksum) problems.push('checksum');
  for (const key of Object.keys(value.data)) {
   if (SECTIONS.indexOf(key) === -1) problems.push('unknown-section:' + key);
  }
  const declared = new Map();
  for (const section of value.manifest.sections) {
   const key = section && section.key;
   if (SECTIONS.indexOf(key) === -1) { problems.push('unknown-section:' + key); continue; }
   if (declared.has(key)) problems.push('manifest-duplicate:' + key);
   if (section.schemaVersion !== undefined && section.schemaVersion !== SCHEMA_VERSION) {
    problems.push('section-schema:' + key);
   }
   declared.set(key, section);
  }
  for (const key of SECTIONS) {
   const section = value.data[key];
   if (section === undefined) { problems.push('section-missing:' + key); continue; }
   if (!sectionTypeOk(key, section)) { problems.push('section-type:' + key); continue; }
   const entry = declared.get(key);
   if (!object(entry) || !Number.isInteger(entry.count)) { problems.push('manifest:' + key); continue; }
   if (entry.count !== countOf(section)) problems.push('section-count:' + key);
  }
  problems.push(...recordProblems(value.data));
  return {
   ok: problems.length === 0, problems,
   counts: Object.fromEntries(SECTIONS.map((key) => [key, countOf(value.data[key])])),
   appVersion: typeof value.appVersion === 'string' ? value.appVersion : '',
   createdAtMs: Number.isFinite(value.createdAtMs) ? value.createdAtMs : null,
  };
 }
 function remapId(id, renames) { return renames.has(id) ? renames.get(id) : id; }
 function remapRecord(record, renames) {
  if (!object(record) || !hasText(record.profileId)) return record;
  return { ...record, profileId: remapId(record.profileId, renames) };
 }
 // plan(file, {existingProfileIds, nowMs}) -> { ok, problems, counts, writes,
 //   renames, preview }
 // The restore preview and the restore itself are the same computation: if
 // ok is false there are no writes at all.
 function plan(file, opts) {
  const given = opts || {};
  const checked = inspect(file);
  if (!checked.ok) return { ok: false, problems: checked.problems, counts: checked.counts, writes: null, deletes: [], renames: {}, preview: null };
  const data = file.data;
  const existing = new Set(list(given.existingProfileIds).filter(hasText));
  const renames = new Map();
  for (const profile of list(data.profiles.profiles)) {
   if (!object(profile) || !hasText(profile.id)) continue;
   let id = profile.id, suffix = 2;
   while (existing.has(id)) { id = profile.id + '-r' + suffix; suffix += 1; }
   if (id !== profile.id) { renames.set(profile.id, id); existing.add(id); }
  }
  const profiles = {
   activeId: remapId(String(data.profiles.activeId || ''), renames),
   profiles: data.profiles.profiles.map((profile) => (object(profile) && hasText(profile.id)
    ? { ...profile, id: remapId(profile.id, renames) } : profile)),
  };
  const writes = {
   profiles,
   documents: list(data.documents).map((entry) => (object(entry) && hasText(entry.profileId)
    ? { ...entry, profileId: remapId(entry.profileId, renames) } : entry)),
   revisions: {},
   orders: list(data.orders).map((entry) => remapRecord(entry, renames)),
   bookings: list(data.bookings).map((entry) => remapRecord(entry, renames)),
   closes: list(data.closes).map((entry) => remapRecord(entry, renames)),
   service: list(data.service).map((entry) => remapRecord(entry, renames)),
   feedback: list(data.feedback).map((entry) => remapRecord(entry, renames)),
   outbox: list(data.outbox).map((entry) => remapRecord(entry, renames)),
  };
  for (const id of Object.keys(data.revisions)) {
   writes.revisions[remapId(id, renames)] = list(data.revisions[id]).map((entry) => ({ ...entry }));
  }
  // Replace-all means the old device's documents/revisions go too, not
  // just get shadowed by a new registry (bug 6). The caller may name the
  // document/revision keys it holds; by default every existing profile
  // that is not in the restored set is deleted.
  const restoredIds = new Set(profiles.profiles.map((profile) => profile.id));
  const deleteFrom = (givenIds) => [...new Set(list(givenIds).filter(hasText))]
   .filter((id) => !restoredIds.has(id));
  const deletes = [
   ...deleteFrom(given.existingDocumentProfileIds || given.existingProfileIds)
    .map((profileId) => ({ section: 'documents', profileId })),
   ...deleteFrom(given.existingRevisionProfileIds || given.existingProfileIds)
    .map((profileId) => ({ section: 'revisions', profileId })),
  ];
  const preview = {
   counts: checked.counts,
   deletes,
   profiles: profiles.profiles.map((profile) => ({ id: profile.id, name: profile.name })),
   renamed: [...renames.entries()].map(([from, to]) => ({ from, to })),
   appVersion: checked.appVersion,
   createdAtMs: checked.createdAtMs,
  };
  return { ok: true, problems: [], counts: checked.counts, writes, deletes, renames: Object.fromEntries(renames), preview };
 }
 // apply(planResult, writer) -> { ok, written } | { ok:false }
 // writer.write(section, value) persists one section. A refused plan writes
 // nothing; a writer that throws leaves the caller to report it, but the
 // sections written so far are named in `written` so the UI can say what
 // happened.
 function apply(planResult, writer) {
  if (!planResult || !planResult.ok || !planResult.writes) return { ok: false, written: [] };
  const written = [], deleted = [];
  // Documents and revisions land before the registry that points at them,
  // so a failed restore never leaves the registry naming a missing menu.
  const order = ['documents', 'revisions', 'orders', 'bookings', 'closes',
   'service', 'feedback', 'outbox', 'profiles'];
  const keys = order.filter((key) => key in planResult.writes)
   .concat(Object.keys(planResult.writes).filter((key) => order.indexOf(key) === -1));
  for (const key of keys) {
   let result;
   try { result = writer.write(key, planResult.writes[key]); } catch (e) {
    return { ok: false, written, deleted, failed: key, error: 'write-failed' };
   }
   if (result === false) return { ok: false, written, deleted, failed: key, error: 'write-failed' };
   written.push(key);
  }
  for (const entry of list(planResult.deletes)) {
   if (!writer || typeof writer.remove !== 'function') {
    return { ok: false, written, deleted, failed: entry.section, error: 'delete-unsupported' };
   }
   let result;
   try { result = writer.remove(entry.section, entry); } catch (e) {
    return { ok: false, written, deleted, failed: entry.section, error: 'delete-failed' };
   }
   if (result === false) {
    return { ok: false, written, deleted, failed: entry.section, error: 'delete-failed' };
   }
   deleted.push(entry);
  }
  return { ok: true, written, deleted };
 }
 function toJSON(file) { return JSON.stringify(file); }
 function parse(text) {
  try { return { ok: true, value: JSON.parse(text) }; } catch (e) { return { ok: false, error: 'json' }; }
 }
 const api = {
  FORMAT, SCHEMA_VERSION, SECTIONS, canonical, checksum, countOf, build, detect,
  inspect, plan, apply, toJSON, parse,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuBackup = api;
})(typeof window !== 'undefined' ? window : globalThis);
