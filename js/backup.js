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
  if (!object(value.data)) problems.push('section-missing');
  if (!object(value.manifest) || !Array.isArray(value.manifest.sections)) problems.push('manifest');
  if (problems.length) return { ok: false, problems, counts: {} };
  const body = { ...value };
  delete body.checksum;
  if (checksum(body) !== value.checksum) problems.push('checksum');
  const declared = new Map(value.manifest.sections.map((section) => [section && section.key, section]));
  for (const key of SECTIONS) {
   const section = value.data[key];
   if (section === undefined) { problems.push('section-missing:' + key); continue; }
   if (!sectionTypeOk(key, section)) { problems.push('section-type:' + key); continue; }
   const entry = declared.get(key);
   if (!object(entry) || !Number.isInteger(entry.count)) { problems.push('manifest:' + key); continue; }
   if (entry.count !== countOf(section)) problems.push('section-count:' + key);
  }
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
  if (!checked.ok) return { ok: false, problems: checked.problems, counts: checked.counts, writes: null, renames: {}, preview: null };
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
  const preview = {
   counts: checked.counts,
   profiles: profiles.profiles.map((profile) => ({ id: profile.id, name: profile.name })),
   renamed: [...renames.entries()].map(([from, to]) => ({ from, to })),
   appVersion: checked.appVersion,
   createdAtMs: checked.createdAtMs,
  };
  return { ok: true, problems: [], counts: checked.counts, writes, renames: Object.fromEntries(renames), preview };
 }
 // apply(planResult, writer) -> { ok, written } | { ok:false }
 // writer.write(section, value) persists one section. A refused plan writes
 // nothing; a writer that throws leaves the caller to report it, but the
 // sections written so far are named in `written` so the UI can say what
 // happened.
 function apply(planResult, writer) {
  if (!planResult || !planResult.ok || !planResult.writes) return { ok: false, written: [] };
  const written = [];
  for (const key of Object.keys(planResult.writes)) {
   writer.write(key, planResult.writes[key]);
   written.push(key);
  }
  return { ok: true, written };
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
