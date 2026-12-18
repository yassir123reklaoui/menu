// Dish-level version history (round 19, task 4): what happened to ONE dish
// across the menu's versions, and which scheduled dish roll-forwards are due.
//
// The version snapshots are the source of truth: every publish writes the
// whole document, so a dish's story is "in which versions did this dish
// appear, and what changed between them" — price, availability, name, photo,
// prep time or station. Nothing is inferred from the diff summaries.
//
// Pure: versions and schedule rows go in, rows come out.
(function (root) {
 'use strict';
 const TRACKED = ['priceMinor', 'available', 'prepMinutes', 'station', 'categoryId', 'photo', 'desc'];
 const FIELD_LABEL = { priceMinor: 'price', available: 'availability',
  prepMinutes: 'prep time', station: 'station', categoryId: 'category',
  photo: 'photo', name: 'name', desc: 'description' };

 function finite(value) { return Number.isFinite(value) ? value : null; }
 function list(value) { return Array.isArray(value) ? value : []; }
 function text(value) { return typeof value === 'string' ? value : ''; }

 // A dish's id in a snapshot may be the platform id (`rst_1:tagine`) or the
 // local id (`tagine`); compare on the part after the last colon.
 function localId(value) {
  const raw = text(value);
  return raw.indexOf(':') === -1 ? raw : raw.slice(raw.lastIndexOf(':') + 1);
 }
 function dishIn(snapshot, itemId) {
  const wanted = localId(itemId);
  for (const item of list(snapshot && snapshot.items)) {
   if (!item || !item.id) continue;
   if (item.id === itemId || localId(item.id) === wanted) return item;
  }
  return null;
 }
 function nameOf(item) {
  const name = item && item.name;
  if (typeof name === 'string') return name;
  if (name && typeof name === 'object') {
   return name.en || Object.values(name).find((value) => typeof value === 'string') || '';
  }
  return '';
}
 function fieldsChanged(before, after) {
  if (!before || !after) return [];
  const out = [];
  for (const field of TRACKED) {
   const a = before[field] === undefined ? null : before[field];
   const b = after[field] === undefined ? null : after[field];
   if (JSON.stringify(a) !== JSON.stringify(b)) out.push(field);
  }
  if (nameOf(before) !== nameOf(after)) out.push('name');
  return out;
}

 // timeline(versions, itemId, opts) -> oldest first
 // versions: [{id, versionNo, createdAtMs|created_at, source, snapshot}]
 //   snapshot: {items: [...]} (either a document or a row's snapshot_json)
 // Each row: {versionId, versionNo, atMs, source, change, name, priceMinor,
 //   available, changedFields, live}
 // change: 'added' | 'changed' | 'removed' | 'same'
 function timeline(versions, itemId, opts) {
  const given = opts || {};
  const rows = list(versions).map((version) => ({
   id: text(version.id),
   versionNo: finite(version.versionNo) !== null ? version.versionNo
    : (finite(version.version_no) !== null ? version.version_no : 0),
   atMs: finite(version.createdAtMs) !== null ? version.createdAtMs
    : (finite(version.created_at) !== null ? version.created_at : 0),
   source: text(version.source),
   snapshot: version.snapshot || version.snapshot_json || {},
  })).sort((a, b) => a.versionNo - b.versionNo || a.atMs - b.atMs);
  const out = [];
  let previous = null;
  for (const version of rows) {
   const dish = dishIn(version.snapshot, itemId);
   let change;
   if (dish && !previous) change = 'added';
   else if (!dish && previous) change = 'removed';
   else if (dish && previous) change = fieldsChanged(previous, dish).length ? 'changed' : 'same';
   else change = 'same';
   if (!dish && !previous) continue;
   const changedFields = dish && previous ? fieldsChanged(previous, dish) : [];
   out.push({ versionId: version.id, versionNo: version.versionNo, atMs: version.atMs,
    source: version.source, change, name: nameOf(dish),
    priceMinor: dish ? (finite(dish.priceMinor) || 0) : null,
    available: dish ? dish.available !== false : false,
    prepMinutes: dish ? (finite(dish.prepMinutes) || 0) : null,
    changedFields, changedLabels: changedFields.map((field) => FIELD_LABEL[field] || field),
    live: !!given.liveId && version.id === given.liveId });
   if (dish) previous = dish;
   else previous = null;
  }
  return out;
}

 // schedulePlan(rows, nowMs) -> {due, pending, cancelled, nextAtMs}
 // A row is due when it is still scheduled and its time has come; one that was
 // cancelled or already ran is never due again.
 function schedulePlan(rows, nowMs) {
  const now = finite(nowMs) !== null ? nowMs : Date.now();
  const due = []; const pending = [];
  for (const row of list(rows)) {
   if (!row || !row.id) continue;
   const status = text(row.status) || 'scheduled';
   if (status !== 'scheduled') continue;
   const at = finite(row.scheduled_for) !== null ? row.scheduled_for
    : (finite(row.atMs) !== null ? row.atMs : null);
   if (at === null) continue;
   if (at <= now) due.push(row); else pending.push(row);
  }
  due.sort((a, b) => (a.scheduled_for || 0) - (b.scheduled_for || 0));
  pending.sort((a, b) => (a.scheduled_for || 0) - (b.scheduled_for || 0));
  return { due, pending, nextAtMs: pending.length ? pending[0].scheduled_for : null };
}

 // selection(input) -> a clean, de-duplicated list of dish ids (max 60), so
 // "roll these five dishes forward as one version" is one decision, not five.
 function selection(input) {
  const seen = new Set(); const out = [];
  for (const raw of list(input)) {
   const id = text(raw).trim();
   if (!id || seen.has(id)) continue;
   seen.add(id); out.push(id);
   if (out.length >= 60) break;
  }
  return out;
}

 const api = { TRACKED, FIELD_LABEL, localId, dishIn, fieldsChanged, timeline,
  schedulePlan, selection };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuDishHistory = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
