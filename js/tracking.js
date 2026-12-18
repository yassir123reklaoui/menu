// Tracking: one order's progress in a URL fragment, so a guest can watch the
// kitchen without a backend — honestly, as a snapshot taken on the device that
// took the order. The payload is a small fixed snapshot (not the whole log),
// base64url in the fragment like the shared menu, and a tampered payload is
// refused whole.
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
    current: snap && snap.h && snap.h.length ? snap.h[snap.h.length - 1][0] === status : index === 0,
   };
  });
 }
 function currentStatus(snap) {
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
const api = {
 PREFIX, VERSION, MAX_LINK, MAX_LINES, STATUSES, snapshot, validSnapshot, encode, decode, link,
 readHash, timeline, currentStatus, elapsedMinutes,
};
if (isNode) module.exports = api; root.MenuTracking = api;
})(typeof window !== 'undefined' ? window : globalThis);
