// Tracking: one order's progress in a URL fragment, so a guest can watch the
// kitchen without a backend — honestly, as a snapshot taken on the device that
// took the order. The payload is a small fixed snapshot (not the whole log),
// base64url in the fragment like the shared menu, and a tampered payload is
// refused whole.
//
// Round 14: the same page can also read the platform's live status by
// order id. fromPlatform() folds that answer into the snapshot shape, so
// one renderer draws both, and says plainly which source it drew.
//
// Shape of the snapshot (short keys keep the link small):
//   {v:1, i:id, t:placedAtMs, b:table, c:currency, m:totalMinor, s:deliveryState,
//    h:[[status, atMs], ...], l:[[qty, name], ...], n:restaurantName}
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const share = isNode ? require('./share.js') : root.MenuShare;
 const statusModule = isNode ? require('./status.js') : root.MenuStatus;
 const PREFIX = 't=', VERSION = 1, MAX_LINK = 1800, MAX_LINES = 40;
 const STATUSES = (statusModule && statusModule.STATUSES) || ['new', 'preparing', 'ready', 'served'];
 const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
 const list = (value) => (Array.isArray(value) ? value : []);
 const text = (value, max) => String(value === undefined || value === null ? '' : value).slice(0, max);
 function pickName(name, lang) {
  if (!name) return '';
  if (typeof name === 'string') return name;
  return name[lang] || name.en || Object.values(name).find((value) => value) || '';
 }
 // The snapshot of one logged order. Missing money or lines are recorded as
 // zero/empty rather than guessed, so the tracking page never invents a figure.
 function snapshot(order, restaurant) {
  const o = order || {}, r = restaurant || {};
  const history = list(o.statusHistory)
   .filter((entry) => entry && STATUSES.indexOf(entry.status) !== -1 && Number.isFinite(entry.atMs))
   .map((entry) => [entry.status, entry.atMs]);
  return {
   v: VERSION,
   i: text(o.id, 40),
   t: Number.isFinite(o.atMs) ? o.atMs : 0,
   b: text(o.table, 12),
   c: text(o.currency || r.currency || 'MAD', 3),
   m: Number.isInteger(o.totalMinor) ? o.totalMinor : 0,
   s: o.status === 'queued' ? 'queued' : 'sent',
   h: history.length ? history : [['new', Number.isFinite(o.atMs) ? o.atMs : 0]],
   x: list(o.lines).length > MAX_LINES ? 1 : 0,
   l: list(o.lines).slice(0, MAX_LINES).map((line) => [
    Number.isInteger(line && line.qty) ? line.qty : 0, text(line && line.name, 60),
   ]),
   n: text(pickName(r.name, 'en'), 60),
   z: text(r.timezone || '', 60),
  };
 }
 function validSnapshot(value) {
  if (!isObject(value)) return false;
  if (value.v !== VERSION) return false;
  if (!Number.isFinite(value.t) || value.t <= 0) return false;
  if (typeof value.c !== 'string' || !value.c) return false;
  if (!Number.isInteger(value.m) || value.m < 0) return false;
  if (value.s !== 'sent' && value.s !== 'queued') return false;
  if (!Array.isArray(value.h) || !value.h.length) return false;
  if (!value.h.every((entry) => Array.isArray(entry) && entry.length === 2 &&
   STATUSES.indexOf(entry[0]) !== -1 && Number.isFinite(entry[1]))) return false;
  if (!Array.isArray(value.l) || !value.l.every((line) => Array.isArray(line) && line.length === 2 &&
   Number.isInteger(line[0]) && line[0] >= 0 && typeof line[1] === 'string')) return false;
  if (typeof value.n !== 'string') return false;
  return true;
 }
 // {ok, fragment, length} — the fragment is what goes after '#t='. Same
 // checksummed envelope as a share link, so one changed character is refused
 // before anything is shown.
 async function encode(order, restaurant) {
  const payload = JSON.stringify(snapshot(order, restaurant));
  const packed = await share.packText(payload);
  const length = packed.fragment.length + PREFIX.length;
  if (length > MAX_LINK) return { ok: false, error: 'too-long', length, payloadBytes: payload.length };
  return { ok: true, fragment: packed.fragment, length, payloadBytes: payload.length };
 }
 // {ok, snapshot} or {ok:false, error: 'format'|'version'|'too-long'}. The
 // optional validate() lets the caller refuse a snapshot that decodes but
 // makes no sense for this restaurant (a different currency, say).
 async function decode(fragment, validate) {
  const raw = String(fragment === undefined || fragment === null ? '' : fragment).trim();
  if (raw.length > MAX_LINK) return { ok: false, error: 'too-long' };
  const unpacked = await share.unpackText(raw);
  if (!unpacked.ok) return { ok: false, error: unpacked.error === 'checksum' ? 'tampered' : 'format' };
  try {
   const parsed = JSON.parse(unpacked.text);
   if (!validSnapshot(parsed)) return { ok: false, error: 'format' };
   if (typeof validate === 'function' && !validate(parsed)) return { ok: false, error: 'invalid' };
   return { ok: true, snapshot: parsed };
  } catch (e) { return { ok: false, error: 'format' }; }
 }
 function link(base, fragment) {
  return String(base || '').replace(/#.*$/, '') + '#' + PREFIX + fragment;
 }
 function readHash(hash) {
  const value = String(hash || '').replace(/^#/, '');
  return value.slice(0, PREFIX.length) === PREFIX ? value.slice(PREFIX.length) : '';
 }
 // The four steps with the time each one was reached (null when not reached),
 // the current one marked, so the page can draw the same timeline the board
 // shows. A status reached twice keeps its FIRST time: the guest wants to know
 // when the kitchen got there.
 function timeline(snap) {
  const history = list(snap && snap.h);
  return STATUSES.map((status, index) => {
   const hit = history.find((entry) => entry[0] === status);
   return {
    status, index,
    atMs: hit ? hit[1] : null,
    reached: !!hit,
    current: snap && snap.cancelled ? false
     : snap && snap.currentStatus ? snap.currentStatus === status
     : snap && snap.h && snap.h.length ? snap.h[snap.h.length - 1][0] === status : index === 0,
   };
  });
 }
 function currentStatus(snap) {
  if (snap && snap.currentStatus) return snap.currentStatus;
  const history = list(snap && snap.h);
  return history.length ? history[history.length - 1][0] : 'new';
}
// Total minutes from placed to the step reached, or null. Used for the
// "ready in N min" line under the timeline.
function elapsedMinutes(snap, status, nowMs) {
  const history = list(snap && snap.h);
  const hit = history.find((entry) => entry[0] === status);
  const from = snap && Number.isFinite(snap.t) ? snap.t : null;
  if (from === null) return null;
  const to = hit ? hit[1] : (Number.isFinite(nowMs) ? nowMs : null);
  if (to === null || to < from) return null;
  return Math.floor((to - from) / 60000);
}

 // ---- round 14: live platform status -------------------------------------
 const PLATFORM_STATUSES = ['new', 'preparing', 'ready', 'done', 'served', 'cancelled'];
 function normalizeStatus(value) {
  const status = String(value === undefined || value === null ? '' : value).trim().toLowerCase();
  if (status === 'done' || status === 'complete' || status === 'completed') return 'served';
  if (status === 'canceled') return 'cancelled';
  return PLATFORM_STATUSES.indexOf(status) !== -1 ? status : '';
 }
 function timeMs(value) {
  if (Number.isFinite(value) && value > 0) return Math.round(value);
  if (typeof value === 'string' && value.trim()) {
   const numeric = Number(value);
   if (Number.isFinite(numeric) && numeric > 0) return Math.round(numeric);
   const parsed = Date.parse(value);
   if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
 }
 // [{status, atMs}] from any of the platform's history spellings, sorted.
 function cleanHistory(order) {
  const given = isObject(order) ? order : {};
  const raw = Array.isArray(given.statusHistory) ? given.statusHistory
   : Array.isArray(given.history) ? given.history
   : Array.isArray(given.timeline) ? given.timeline
   : Array.isArray(given.events) ? given.events : null;
  const out = []; const seen = new Set();
  const push = (status, at) => {
   const clean = normalizeStatus(status); const atMs = timeMs(at);
   if (!clean || atMs === null || seen.has(clean + '@' + atMs)) return;
   seen.add(clean + '@' + atMs); out.push({ status: clean, atMs });
  };
  if (raw) for (const entry of raw) {
   if (Array.isArray(entry)) push(entry[0], entry[1]);
   else if (isObject(entry)) push(entry.status || entry.state || entry.to,
    entry.atMs !== undefined ? entry.atMs : entry.at !== undefined ? entry.at
     : entry.updatedAt !== undefined ? entry.updatedAt : entry.createdAt);
  }
  const stamps = given.statusTimestamps || given.timestamps || given.statusAt;
  if (isObject(stamps)) for (const key of Object.keys(stamps)) push(key, stamps[key]);
  for (const status of PLATFORM_STATUSES) {
   push(status, given[status + 'AtMs'] !== undefined ? given[status + 'AtMs'] : given[status + 'At']);
  }
  out.sort((a, b) => a.atMs - b.atMs);
  if (!out.length) {
   const current = normalizeStatus(given.kitchenStatus || given.currentStatus || given.status);
   const atMs = timeMs(given.updatedAtMs !== undefined ? given.updatedAtMs
    : given.updatedAt !== undefined ? given.updatedAt
    : given.createdAt !== undefined ? given.createdAt : given.atMs);
   if (current && atMs !== null) out.push({ status: current, atMs });
  }
  return out;
 }
 function lastUpdatedMs(snapOrOrder) {
  const given = isObject(snapOrOrder) ? snapOrOrder : {};
  const direct = timeMs(given.updatedAtMs !== undefined ? given.updatedAtMs
   : given.lastUpdatedMs !== undefined ? given.lastUpdatedMs
   : given.updatedAt !== undefined ? given.updatedAt : given.u);
  const history = Array.isArray(given.h)
   ? given.h.map((entry) => ({ status: normalizeStatus(entry && entry[0]), atMs: timeMs(entry && entry[1]) }))
     .filter((entry) => entry.status && entry.atMs !== null)
   : cleanHistory(given);
  const last = history.length ? Math.max(...history.map((entry) => entry.atMs)) : null;
  if (direct !== null && last !== null) return Math.max(direct, last);
  return direct !== null ? direct : last;
 }
 // fromPlatform(payload, fallbackSnapshot?) -> snapshot + live fields.
 // The platform wins on status/history/total when it states them; the
 // fallback (the link snapshot or the device log row) fills the rest, so a
 // sparse status answer never blanks the guest's lines or restaurant name.
 // `lang` is the page's language: the restaurant's own name is written in it
// (Arabic reads the Arabic name, not the English one), defaulting to English
// for callers that only need the shape.
function fromPlatform(payload, fallback, lang) {
  const given = isObject(payload) ? payload : {};
  const order = isObject(given.order) ? given.order : given;
  const base = isObject(fallback) ? fallback : {};
  const history = cleanHistory(order);
  const current = normalizeStatus(order.kitchenStatus || order.currentStatus || order.status) ||
   (history.length ? history[history.length - 1].status : '') ||
   normalizeStatus(base.currentStatus) || currentStatus(base);
  const money = isObject(order.money) ? order.money : {};
  const lines = list(order.lines).filter((line) => isObject(line))
   .map((line) => [Number.isInteger(line.qty) ? line.qty : 0, text(line.name, 60)]);
  const placed = timeMs(order.createdAtMs !== undefined ? order.createdAtMs
   : order.createdAt !== undefined ? order.createdAt : order.atMs) || base.t || 0;
  const total = Number.isInteger(order.totalMinor) ? order.totalMinor
   : Number.isInteger(money.totalMinor) ? money.totalMinor
   : Number.isInteger(base.m) ? base.m : 0;
  const snap = {
   v: VERSION,
   i: text(order.id || order.orderId || given.orderId || base.i, 80),
   t: placed,
   b: text(order.table || base.b, 12),
   c: text(order.currency || money.currency || base.c || 'MAD', 3),
   m: total,
   s: 'sent',
   h: history.length ? history.filter((entry) => STATUSES.indexOf(entry.status) !== -1)
     .map((entry) => [entry.status, entry.atMs])
    : list(base.h),
   x: base.x || 0,
   l: lines.length ? lines.slice(0, MAX_LINES) : list(base.l),
   n: text(pickName(order.restaurantName || (isObject(order.restaurant) ? order.restaurant.name : ''),
     lang || 'en') || base.n, 60),
   z: text(order.timezone || (isObject(order.restaurant) ? order.restaurant.timezone : '') || base.z || '', 60),
   currentStatus: current,
   cancelled: current === 'cancelled',
   updatedAtMs: lastUpdatedMs(order) || lastUpdatedMs(base),
   source: 'platform',
  };
  if (!snap.h.length && placed) snap.h = [['new', placed]];
  snap.lastUpdatedMs = snap.updatedAtMs;
  return snap;
 }
 // The device-log row as a snapshot, for the local fallback beside a live
 // read that could not answer.
 function fromLocalOrder(order, restaurant) {
  const snap = snapshot(order, restaurant);
  const history = cleanHistory(order);
  snap.currentStatus = normalizeStatus(order && order.kitchenStatus) ||
   (history.length ? history[history.length - 1].status : currentStatus(snap));
  snap.cancelled = snap.currentStatus === 'cancelled';
  snap.updatedAtMs = lastUpdatedMs(order) || lastUpdatedMs(snap);
  snap.lastUpdatedMs = snap.updatedAtMs;
  snap.source = 'device';
  return snap;
 }
const api = {
 PREFIX, VERSION, MAX_LINK, MAX_LINES, STATUSES, snapshot, validSnapshot, encode, decode, link,
 readHash, timeline, currentStatus, elapsedMinutes,
 PLATFORM_STATUSES, normalizeStatus, cleanHistory, lastUpdatedMs, fromPlatform, fromLocalOrder,
};
if (isNode) module.exports = api; root.MenuTracking = api;
})(typeof window !== 'undefined' ? window : globalThis);
