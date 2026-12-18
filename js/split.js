// Split: divide one logged order between 2-12 people, exactly, in integer
// minor units. Two modes:
//   equal  - the total by head count; the remainder goes to the first people
//            (100.00 by 3 -> 33.34, 33.33, 33.33), never lost or invented.
//   lines  - each guest picks the lines they had; whatever the order carries
//            beyond its lines (tax, service, delivery, a discount) is shared
//            equally by the people who took part, with the same deterministic
//            remainder rule.
// "Extras" are a RESIDUAL (totalMinor - sum of lineMinor), so the shares
// always add up to the total the guest was charged, whatever tax or discount
// shape the order record has.
//
// This module only does arithmetic and text: no payment is taken, no claim is
// made that anyone paid, and the summary says the split stays on the device.
// Minor units are the currency's smallest unit; formatting is the caller's
// (money.formatMoney knows the exponent: 0 for JPY, 2 for MAD, 3 for KWD).
//
// Sharing (round 10): a split can be saved with its order (versioned store
// key 'splits', one record per order per menu profile — the feedback.js
// scoping: profileId absent for a single-menu shop), reopened later to copy
// the summary again or print it, and carried in a checksummed '#s=' link in
// the same envelope as the tracking link. Saving never claims anyone paid.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const store = isNode ? require('./store.js') : root.MenuStore;
 // share.js loads AFTER split.js on both pages, so its global is read at
 // call time, never at load time; in Node the require is safe either way.
 const shareNode = isNode ? require('./share.js') : null;
 const shareModule = () => shareNode || root.MenuShare || null;
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const PEOPLE_MIN = 2, PEOPLE_MAX = 12;
 const KEY = 'splits', MARKER = 'splitsSeen', CAP = 200, MAX_BYTES = 256 * 1024;
 const VERSION = 1, PREFIX = 's=', MAX_LINK = 1800;
 const refuse = (reason, extra) => ({ ok: false, reason, ...(extra || {}) });
 function peopleCount(value) {
  return Number.isInteger(value) && value >= PEOPLE_MIN && value <= PEOPLE_MAX ? value : null;
 }
 // Hand out `amount` (may be negative) over `people` shares: base for
 // everyone, then one minor unit each to the first |remainder| people, in
 // person order, carrying the sign. The sum is exactly `amount`.
 function spread(amount, people) {
  const base = amount < 0 ? -Math.floor(-amount / people) : Math.floor(amount / people);
  const remainder = amount - base * people;
  const step = remainder < 0 ? -1 : 1;
  const shares = [];
  for (let i = 0; i < people; i += 1) shares.push(base + (i < Math.abs(remainder) ? step : 0));
  return shares;
 }
 // equalShares(totalMinor, people) -> { ok, mode, people, totalMinor,
 //   shares: [{ person, minor }] } or { ok:false, reason }
 // Reasons: total-invalid, people-range.
 function equalShares(totalMinor, people) {
  if (!Number.isInteger(totalMinor) || totalMinor < 0) return refuse('total-invalid');
  const n = peopleCount(people);
  if (n === null) return refuse('people-range');
  const parts = spread(totalMinor, n);
  return {
   ok: true, mode: 'equal', people: n, totalMinor,
   shares: parts.map((minor, index) => ({ person: index + 1, minor })),
  };
 }
 // The order's lines and the residual the total carries beyond them.
 function orderParts(order) {
  const o = object(order) || {};
  const lines = list(o.lines).map((line, index) => {
   const qty = Number.isInteger(line && line.qty) ? line.qty : 0;
   const unitMinor = Number.isInteger(line && line.unitMinor) ? line.unitMinor : 0;
   const lineMinor = Number.isInteger(line && line.lineMinor) ? line.lineMinor : unitMinor * qty;
   return { index, name: String((line && line.name) || ''), qty, lineMinor };
  });
  const totalMinor = Number.isInteger(o.totalMinor) ? o.totalMinor : 0;
  const linesTotal = lines.reduce((sum, line) => sum + line.lineMinor, 0);
  return { lines, totalMinor, extrasMinor: totalMinor - linesTotal, currency: o.currency || '' };
 }
 // lineShares(order, { assignments, people? }) -> { ok, mode:'lines', people,
 //   totalMinor, extrasMinor, shares:[{person, minor, lines:[index]}],
 //   unassigned? }
 // assignments is { lineIndex: person } or [{ lineIndex, person }]. Every line
 // must belong to somebody: an unassigned line is a refusal, never silently
 // dropped. People are numbered 1..people (people defaults to the highest
 // number assigned).
 function lineShares(order, opts) {
  const given = opts || {};
  const parts = orderParts(order);
  if (parts.totalMinor < 0) return refuse('total-invalid');
  const map = new Map();
  if (Array.isArray(given.assignments)) {
   for (const entry of given.assignments) {
    if (object(entry)) map.set(Number(entry.lineIndex), Number(entry.person));
   }
  } else if (object(given.assignments)) {
   for (const key of Object.keys(given.assignments)) map.set(Number(key), Number(given.assignments[key]));
  }
  const unassigned = [];
  const byPerson = new Map();
  for (const line of parts.lines) {
   const person = map.get(line.index);
   if (!Number.isInteger(person) || person < 1) { unassigned.push(line.index); continue; }
   if (!byPerson.has(person)) byPerson.set(person, { person, minor: 0, lines: [] });
   const entry = byPerson.get(person);
   entry.minor += line.lineMinor;
   entry.lines.push(line.index);
  }
  if (unassigned.length) return refuse('lines-unassigned', { unassigned });
  const people = peopleCount(given.people) || (byPerson.size ? Math.max(...byPerson.keys()) : 0);
  if (peopleCount(people) === null) return refuse('people-range');
  for (const person of byPerson.keys()) {
   if (person > people) return refuse('people-range');
  }
  const shares = [];
  for (let person = 1; person <= people; person += 1) {
   const entry = byPerson.get(person) || { person, minor: 0, lines: [] };
   shares.push({ person, minor: entry.minor, lines: entry.lines });
  }
  const extras = spread(parts.extrasMinor, people);
  shares.forEach((share, index) => { share.minor += extras[index]; });
  // A discount (negative extras) must never bill a person below zero: the
  // deficit moves to the largest remaining shares, sum unchanged.
  for (const share of shares) {
   if (share.minor >= 0) continue;
   let deficit = -share.minor; share.minor = 0;
   const donors = shares.filter((s) => s !== share && s.minor > 0).sort((x, y) => y.minor - x.minor);
   for (const donor of donors) {
    const take = Math.min(donor.minor, deficit); donor.minor -= take; deficit -= take;
    if (!deficit) break;
   }
  }
  return {
   ok: true, mode: 'lines', people, totalMinor: parts.totalMinor,
   extrasMinor: parts.extrasMinor, shares,
  };
 }
 // splitOrder(order, { mode, people, assignments }) -> equal over the order's
 // total, or line shares. Anything else is refused with a reason.
 function splitOrder(order, opts) {
  const given = opts || {};
  const parts = orderParts(order);
  if (given.mode === 'lines') return lineShares(order, given);
  return equalShares(parts.totalMinor, given.people);
 }
 // The arithmetic check the UI runs before showing anything: shares sum to
 // the total and every share is a whole minor unit.
 function reconcile(result, totalMinor) {
  if (!result || !result.ok) return { ok: false, reason: 'not-split' };
  const expected = Number.isInteger(totalMinor) ? totalMinor : result.totalMinor;
  const sum = result.shares.reduce((acc, share) => acc + share.minor, 0);
  const whole = result.shares.every((share) => Number.isInteger(share.minor));
  return { ok: sum === expected && whole, sum, expected, difference: sum - expected };
 }
 // The copyable summary. labels { title, person, total, note, lines, extras }
 // and format(minor) come from the caller so the text is localized and uses
 // the currency's own exponent.
 function summary(result, opts) {
  const given = opts || {};
  const labels = given.labels || {};
  const format = typeof given.format === 'function' ? given.format : (minor) => String(minor);
  if (!result || !result.ok) return '';
  const lines = [labels.title || 'Split the bill'];
  for (const share of result.shares) {
   const label = (labels.person || 'Person {n}').replace('{n}', String(share.person));
   const picked = result.mode === 'lines' && share.lines && share.lines.length
    ? ' (' + (labels.lines || 'lines {list}').replace('{list}', share.lines.map((i) => i + 1).join(', ')) + ')' : '';
   lines.push(label + ': ' + format(share.minor) + picked);
  }
  lines.push((labels.total || 'Total') + ': ' + format(result.totalMinor));
  if (result.mode === 'lines' && result.extrasMinor) {
   lines.push((labels.extras || 'Shared extras') + ': ' + format(result.extrasMinor));
  }
  if (labels.note) lines.push(labels.note);
  return lines.join('\n');
 }
 // ---- saved splits -------------------------------------------------------
 // A saved split: { v:1, orderId, profileId?, mode, people, totalMinor,
 // extrasMinor, currency, shares:[{person, minor, lines?}], assignments?
 // (lines mode: {lineIndex: person}, so the editor reopens as it was left),
 // table?, orderAtMs?, savedAtMs }. One per order per profile.
 const profileOf = (record) => (record && typeof record.profileId === 'string'
  ? record.profileId : '');
 // Normalize a split result into storable shares, or null when it cannot be
 // trusted: wrong mode/people, a person missing or doubled, non-integer
 // money, shares that do not sum to the total, a line given to two people.
 function normalizeResult(result) {
  const r = object(result);
  if (!r || r.ok !== true) return null;
  if (r.mode !== 'equal' && r.mode !== 'lines') return null;
  const people = peopleCount(r.people);
  if (people === null || !Number.isInteger(r.totalMinor) || r.totalMinor < 0) return null;
  if (!Array.isArray(r.shares) || r.shares.length !== people) return null;
  const seenPeople = new Set(), seenLines = new Set(), shares = [];
  let sum = 0;
  for (const share of r.shares) {
   if (!object(share) || !Number.isInteger(share.person) ||
    share.person < 1 || share.person > people || seenPeople.has(share.person)) return null;
   if (!Number.isInteger(share.minor)) return null;
   seenPeople.add(share.person); sum += share.minor;
   if (r.mode === 'lines') {
    if (!Array.isArray(share.lines)) return null;
    for (const index of share.lines) {
     if (!Number.isInteger(index) || index < 0 || seenLines.has(index)) return null;
     seenLines.add(index);
    }
    shares.push({ person: share.person, minor: share.minor, lines: share.lines.slice() });
   } else {
    shares.push({ person: share.person, minor: share.minor });
   }
  }
  if (sum !== r.totalMinor) return null;
  shares.sort((a, b) => a.person - b.person);
  const extrasMinor = r.mode === 'lines' && Number.isInteger(r.extrasMinor) ? r.extrasMinor : 0;
  return { mode: r.mode, people, totalMinor: r.totalMinor, extrasMinor, shares };
 }
 function cloneSplit(record) {
  if (!object(record)) return record;
  const copy = { ...record, shares: list(record.shares).map((share) => ({
   ...share, ...(Array.isArray(share && share.lines) ? { lines: share.lines.slice() } : {}),
  })) };
  if (object(record.assignments)) copy.assignments = { ...record.assignments };
  return copy;
 }
 // makeSavedSplit(order, result, opts?) -> record | null. opts:
 // { orderId, profileId, currency, table, orderAtMs, savedAtMs } override the
 // order's own fields; profileId defaults to the order's. A result whose
 // total no longer matches the order is stale and refused (null), never
 // saved against the wrong bill.
 function makeSavedSplit(order, result, opts) {
  const o = object(order) || {}, given = opts || {};
  const normalized = normalizeResult(result);
  if (!normalized) return null;
  if (Number.isInteger(o.totalMinor) && o.totalMinor !== normalized.totalMinor) return null;
  const orderId = typeof given.orderId === 'string' && given.orderId.trim()
   ? given.orderId.trim()
   : (typeof o.id === 'string' ? o.id.trim() : '');
  if (!orderId || orderId.length > 80) return null;
  const profileId = given.profileId !== undefined ? given.profileId : o.profileId;
  const currency = String(given.currency || o.currency || 'MAD').trim().slice(0, 8) || 'MAD';
  const table = String(given.table !== undefined ? given.table : (o.table || '')).slice(0, 12);
  const orderAtMs = Number.isFinite(given.orderAtMs) ? given.orderAtMs
   : (Number.isFinite(o.atMs) ? o.atMs : null);
  const record = {
   v: VERSION, orderId,
   ...(typeof profileId === 'string' && profileId ? { profileId } : {}),
   mode: normalized.mode, people: normalized.people,
   totalMinor: normalized.totalMinor, extrasMinor: normalized.extrasMinor,
   currency, shares: normalized.shares,
  };
  if (normalized.mode === 'lines') {
   record.assignments = {};
   for (const share of normalized.shares) {
    for (const index of share.lines) record.assignments[index] = share.person;
   }
  }
  if (table) record.table = table;
  if (orderAtMs !== null) record.orderAtMs = orderAtMs;
  record.savedAtMs = Number.isFinite(given.savedAtMs) ? given.savedAtMs : Date.now();
  return record;
 }
 function validSavedSplit(record) {
  const r = object(record);
  if (!r || r.v !== VERSION) return false;
  if (typeof r.orderId !== 'string' || !r.orderId.trim() || r.orderId.length > 80) return false;
  if (r.profileId !== undefined && typeof r.profileId !== 'string') return false;
  if (typeof r.currency !== 'string' || !r.currency || r.currency.length > 8) return false;
  if (!Number.isInteger(r.extrasMinor)) return false;
  if (!Number.isFinite(r.savedAtMs) || r.savedAtMs < 0) return false;
  if (r.table !== undefined && typeof r.table !== 'string') return false;
  if (r.orderAtMs !== undefined && !Number.isFinite(r.orderAtMs)) return false;
  if (r.restaurantName !== undefined && typeof r.restaurantName !== 'string') return false;
  if (r.assignments !== undefined) {
   if (!object(r.assignments)) return false;
   for (const [index, person] of Object.entries(r.assignments)) {
    if (!Number.isInteger(Number(index)) || Number(index) < 0 ||
     !Number.isInteger(person) || person < 1 || person > PEOPLE_MAX) return false;
   }
  }
  return normalizeResult({ ok: true, ...r }) !== null;
 }
 // Pure list surgery, feedback-shaped: keyed by order AND profile, so two
 // cafés on one device never overwrite each other's split. A re-save moves
 // the record to the end (newest last, which is what prune keeps).
 function upsertSplit(splits, record) {
  const entries = list(splits).slice();
  if (!validSavedSplit(record)) return entries;
  const clean = cloneSplit(record);
  const kept = entries.filter((entry) => !(entry && entry.orderId === clean.orderId &&
   profileOf(entry) === profileOf(clean)));
  kept.push(clean);
  return kept;
 }
 // findSplit(list, orderId, profileId?) -> copy | null. profileId undefined
 // matches any profile (newest wins); '' matches only no-profile records.
 function findSplit(splits, orderId, profileId) {
  const entries = list(splits);
  for (let i = entries.length - 1; i >= 0; i -= 1) {
   const entry = entries[i];
   if (!entry || entry.orderId !== orderId || !validSavedSplit(entry)) continue;
   if (profileId !== undefined && profileOf(entry) !== profileId) continue;
   return cloneSplit(entry);
  }
  return null;
 }
 // removeSplit(list, orderId, profileId?) -> new list. Deleting is exact:
 // profileId undefined means the no-profile record only, so one café's
 // delete can never take another café's split with it.
 function removeSplit(splits, orderId, profileId) {
  const scope = profileId === undefined ? '' : profileId;
  return list(splits).filter((entry) => !(entry && entry.orderId === orderId &&
   profileOf(entry) === scope));
 }
 function pruneSplits(splits, max) {
  const n = Number.isInteger(max) && max > 0 ? max : CAP;
  return list(splits).slice(-n);
 }
 // Storage, shaped like close.js: versioned envelope via store.js, corrupt
 // or oversized data discarded whole with a notice the UI can show once.
 function loadSplits() {
  try {
   const seen = store.load(MARKER, null); const raw = store.load(KEY, null);
   if (raw === null || raw === undefined) return { splits: [], notice: seen ? 'discarded' : null };
   const entries = Array.isArray(raw) ? raw : raw.splits;
   if (!Array.isArray(entries) || !entries.every(validSavedSplit) ||
    JSON.stringify(entries).length > MAX_BYTES) {
    store.remove(KEY); return { splits: [], notice: 'discarded' };
   }
   return { splits: pruneSplits(entries), notice: null };
  } catch (e) { return { splits: [], notice: 'discarded' }; }
 }
 function saveSplits(splits) {
  try {
   store.save(MARKER, 1);
   return store.save(KEY, { splits: pruneSplits(list(splits).filter(validSavedSplit)) });
  } catch (e) { return false; }
 }
 function ackNotice() {
  try { store.remove(MARKER); } catch (e) { /* never throws */ }
 }
 // saveSplit(order, result, opts?) -> { ok:true, split, splits, persisted,
 // notice } | { ok:false, reason } — reasons: the result's own refusal,
 // 'order-required', 'total-mismatch', 'invalid'. Nothing is written on a
 // refusal.
 function saveSplit(order, result, opts) {
  const record = makeSavedSplit(order, result, opts);
  if (!record) {
   const o = object(order) || {}, given = opts || {};
   let reason = 'invalid';
   if (!result || result.ok !== true) reason = (result && result.reason) || 'not-split';
   else if (!(typeof given.orderId === 'string' && given.orderId.trim()) &&
    !(typeof o.id === 'string' && o.id.trim())) reason = 'order-required';
   else if (Number.isInteger(o.totalMinor) && result.totalMinor !== o.totalMinor) {
    reason = 'total-mismatch';
   }
   return { ok: false, reason };
  }
  const loaded = loadSplits();
  const splits = pruneSplits(upsertSplit(loaded.splits, record));
  return {
   ok: true, split: cloneSplit(record), splits,
   persisted: saveSplits(splits), notice: loaded.notice,
  };
 }
 // loadSplit(orderId, profileId?) -> the saved split for a reopened logged
 // order, or null. listSplits(profileId?) -> { splits, notice }, newest
 // first, filtered to one profile when given ('' = no-profile records).
 function loadSplit(orderId, profileId) {
  return findSplit(loadSplits().splits, orderId, profileId);
 }
 function listSplits(profileId) {
  const loaded = loadSplits();
  const entries = profileId === undefined ? loaded.splits
   : loaded.splits.filter((entry) => profileOf(entry) === profileId);
  return { splits: entries.slice().reverse().map(cloneSplit), notice: loaded.notice };
 }
 // deleteSplit(orderId, profileId?) -> { ok, removed, splits, notice }.
 // Exact scope like removeSplit: undefined deletes the no-profile record.
 function deleteSplit(orderId, profileId) {
  const loaded = loadSplits();
  const next = removeSplit(loaded.splits, orderId, profileId);
  const removed = loaded.splits.length - next.length;
  if (removed) saveSplits(next);
  return {
   ok: removed > 0, ...(removed ? {} : { reason: 'not-found' }),
   removed, splits: next, notice: loaded.notice,
  };
 }
 // The result a saved split stands for, regenerated for copy/print without
 // the order: resultFromSaved(record) -> { ok:true, mode, people,
 // totalMinor, extrasMinor, shares } | { ok:false, reason:'invalid' }.
 function resultFromSaved(record) {
  if (!validSavedSplit(record)) return { ok: false, reason: 'invalid' };
  const normalized = normalizeResult({ ok: true, ...record });
  return { ok: true, ...normalized };
 }
 // Copy-again: the same summary text, regenerated from the saved record
 // with whatever labels/format the caller has now ('' when invalid).
 function summaryForSaved(record, opts) {
  return summary(resultFromSaved(record), opts);
 }
 // ---- checksummed link ----------------------------------------------------
 // '#s=' + the share envelope (FNV-1a checksum, deflated when smaller), the
 // tracking-link pattern: one changed character is refused whole, and an
 // unchecksummed legacy-style payload is refused too — split links are new,
 // so there is no legacy shape to honour. profileId never travels.
 function pickName(name) {
  if (!name) return '';
  if (typeof name === 'string') return name;
  return name.en || Object.values(name).find((value) => value) || '';
 }
 function snapshotSplit(record, opts) {
  const given = opts || {};
  const restaurantName = String(given.restaurantName ||
   pickName(given.restaurant && given.restaurant.name) ||
   record.restaurantName || '').slice(0, 60);
  return {
   v: VERSION, i: record.orderId, c: record.currency, m: record.totalMinor,
   d: record.mode === 'lines' ? 'l' : 'e', p: record.people, x: record.extrasMinor,
   s: record.shares.map((share) => (record.mode === 'lines'
    ? [share.person, share.minor, share.lines.slice()]
    : [share.person, share.minor])),
   b: record.table || '', t: record.orderAtMs || 0, a: record.savedAtMs,
   n: restaurantName,
  };
 }
 // encode(saved, opts?{restaurant|restaurantName}) -> { ok, fragment,
 // length } | { ok:false, error:'invalid'|'too-long'|'unavailable' }
 async function encode(record, opts) {
  if (!validSavedSplit(record)) return { ok: false, error: 'invalid' };
  const share = shareModule();
  if (!share) return { ok: false, error: 'unavailable' };
  const packed = await share.packText(JSON.stringify(snapshotSplit(record, opts)));
  const length = packed.fragment.length + PREFIX.length;
  if (length > MAX_LINK) return { ok: false, error: 'too-long', length };
  return { ok: true, fragment: packed.fragment, length };
 }
 function recordFromSnapshot(snap) {
  const s = object(snap);
  if (!s || s.v !== VERSION || !Array.isArray(s.s)) return null;
  const mode = s.d === 'l' ? 'lines' : (s.d === 'e' ? 'equal' : null);
  if (!mode) return null;
  const shares = [];
  for (const entry of s.s) {
   if (!Array.isArray(entry) || entry.length < 2) return null;
   shares.push(mode === 'lines'
    ? { person: entry[0], minor: entry[1], lines: entry[2] }
    : { person: entry[0], minor: entry[1] });
  }
  const record = {
   v: VERSION, orderId: s.i, mode, people: s.p, totalMinor: s.m,
   extrasMinor: s.x, currency: s.c, shares,
   ...(typeof s.b === 'string' && s.b ? { table: s.b.slice(0, 12) } : {}),
   ...(Number.isFinite(s.t) && s.t > 0 ? { orderAtMs: s.t } : {}),
   savedAtMs: Number.isFinite(s.a) && s.a >= 0 ? s.a : 0,
   ...(typeof s.n === 'string' && s.n ? { restaurantName: s.n.slice(0, 60) } : {}),
  };
  if (mode === 'lines' && validSavedSplit(record)) {
   record.assignments = {};
   for (const share of shares) {
    for (const index of share.lines) record.assignments[index] = share.person;
   }
  }
  return validSavedSplit(record) ? record : null;
 }
 // decode(fragment, validate?) -> { ok:true, split } | { ok:false, error:
 // 'tampered'|'format'|'too-long'|'invalid'|'unavailable' }. The decoded
 // record is a saved split (minus profileId), ready for summaryForSaved
 // and the print receipt.
 async function decode(fragment, validate) {
  const raw = String(fragment === undefined || fragment === null ? '' : fragment).trim();
  if (raw.length > MAX_LINK) return { ok: false, error: 'too-long' };
  const share = shareModule();
  if (!share) return { ok: false, error: 'unavailable' };
  const unpacked = await share.unpackText(raw);
  if (!unpacked.ok) return { ok: false, error: unpacked.error === 'checksum' ? 'tampered' : 'format' };
  if (unpacked.legacy) return { ok: false, error: 'format' };
  try {
   const record = recordFromSnapshot(JSON.parse(unpacked.text));
   if (!record) return { ok: false, error: 'format' };
   if (typeof validate === 'function' && !validate(record)) return { ok: false, error: 'invalid' };
   return { ok: true, split: record };
  } catch (e) { return { ok: false, error: 'format' }; }
 }
 function link(base, fragment) {
  return String(base || '').replace(/#.*$/, '') + '#' + PREFIX + fragment;
 }
 function readHash(hash) {
  const value = String(hash || '').replace(/^#/, '');
  return value.slice(0, PREFIX.length) === PREFIX ? value.slice(PREFIX.length) : '';
 }
 const api = {
  PEOPLE_MIN, PEOPLE_MAX, peopleCount, spread, equalShares, orderParts,
  lineShares, splitOrder, reconcile, summary,
  KEY, MARKER, CAP, MAX_BYTES, VERSION, PREFIX, MAX_LINK,
  makeSavedSplit, validSavedSplit, upsertSplit, findSplit, removeSplit,
  pruneSplits, loadSplits, saveSplits, ackNotice, saveSplit, loadSplit,
  listSplits, deleteSplit, resultFromSaved, summaryForSaved,
  snapshotSplit, encode, decode, link, readHash,
 };
 if (isNode) module.exports = api; root.MenuSplit = api;
})(typeof window !== 'undefined' ? window : globalThis);
