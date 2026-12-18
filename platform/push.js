// Web push transport (round 16, task 2) — the real delivery half of
// platform/notify.js. notify.js builds the message; this module decides
// whether it may go out and, if so, actually sends it:
//
//   - preferences, per restaurant AND per guest, for ready / late / cancelled
//     (both must allow a kind; either side switching it off suppresses it);
//   - quiet hours: ready and cancelled wait, but a late-order escalation is
//     delivered anyway — that is the one message quiet hours must not eat.
//     Quiet hours never override an explicit preference opt-out;
//   - VAPID (RFC 8292): an ES256 JWT signed with the deployment's P-256 key
//     pair, which arrives via the environment — never from this repo, and
//     never written to a log;
//   - payload encryption (RFC 8291, `aes128gcm` content encoding per
//     RFC 8188) with WebCrypto, so the push service only ever sees ciphertext;
//   - a POST to the subscription endpoint through an injectable `fetch`;
//   - a retry queue (exponential backoff + jitter) for transient failures
//     and a delivery log that records outcomes without recording secrets:
//     log rows carry the endpoint's host only, never the full endpoint URL
//     (it is a capability), never keys, never the payload.
//
// Pure and injectable throughout: clock, fetch, crypto and the jitter random
// source are all parameters, so every behaviour here is testable offline and
// deterministically. Nothing is read from process.env or globals except as a
// fallback for crypto when the caller does not inject one.
(function (root) {
 const KINDS = ['ready', 'late', 'cancelled'];
 // notify.js speaks 'order-ready' etc.; accept both spellings everywhere.
 const KIND_ALIASES = {
  ready: 'ready', 'order-ready': 'ready',
  late: 'late', 'order-late': 'late',
  cancelled: 'cancelled', canceled: 'cancelled',
  'order-cancelled': 'cancelled', 'order-canceled': 'cancelled',
 };
 const DEFAULT_TTL_SECONDS = 4 * 60 * 60;
 const DEFAULT_MAX_ATTEMPTS = 5;
 const DEFAULT_BASE_MS = 1000;
 const DEFAULT_MAX_MS = 5 * 60 * 1000;
 const DEFAULT_JITTER_RATIO = 0.25;
 const RECORD_SIZE = 4096; // RFC 8188 rs; the push-service norm.
 const VAPID_MAX_EXP_SECONDS = 24 * 60 * 60; // RFC 8292 cap.
 const VAPID_DEFAULT_EXP_SECONDS = 12 * 60 * 60;

 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 const isObj = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

 function normalizeKind(kind) {
  const key = text(kind).toLowerCase();
  return KIND_ALIASES[key] || '';
 }

 // ------------------------------------------------------------- byte utils --
 const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
 function base64UrlEncode(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  let out = '';
  for (let i = 0; i < view.length; i += 3) {
   const a = view[i];
   const b = i + 1 < view.length ? view[i + 1] : 0;
   const c = i + 2 < view.length ? view[i + 2] : 0;
   out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
   out += i + 1 < view.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
   out += i + 2 < view.length ? B64[c & 63] : '=';
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
 }
 function base64UrlDecode(value) {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  const clean = text(value).replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!clean || /[^A-Za-z0-9+/]/.test(clean)) return new Uint8Array(0);
  const bytes = [];
  let buffer = 0, bits = 0;
  for (const ch of clean) {
   buffer = (buffer << 6) | B64.indexOf(ch);
   bits += 6;
   if (bits >= 8) { bits -= 8; bytes.push((buffer >> bits) & 255); }
  }
  return new Uint8Array(bytes);
 }
 function utf8Encode(value) {
  const str = String(value === undefined || value === null ? '' : value);
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
  const escaped = unescape(encodeURIComponent(str));
  const bytes = new Uint8Array(escaped.length);
  for (let i = 0; i < escaped.length; i += 1) bytes[i] = escaped.charCodeAt(i);
  return bytes;
 }
 function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
 }
 // Accepts a Crypto (with .subtle + .getRandomValues) or a bare SubtleCrypto.
 function resolveCrypto(given) {
  const candidate = given || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
  if (!candidate) return { subtle: null, getRandomValues: null };
  if (candidate.subtle) {
   return { subtle: candidate.subtle,
    getRandomValues: typeof candidate.getRandomValues === 'function'
     ? candidate.getRandomValues.bind(candidate) : null };
  }
  return { subtle: candidate, getRandomValues: null };
 }
 function randomBytes(crypto, length) {
  const bytes = new Uint8Array(length);
  if (!crypto.getRandomValues) throw new Error('push: crypto.getRandomValues unavailable and no salt injected');
  crypto.getRandomValues(bytes);
  return bytes;
 }

 // ------------------------------------------------------------ preferences --
 // A preference set may arrive in any of the shapes the product has used:
 //   { ready: false }                       short kind keys
 //   { 'order-ready': false }               notify.js kind keys
 //   { orderReady: false, orderLate: true } camelCase
 //   { kinds: { ready: false } }            nested
 //   { enabled: false } / { push: false }   master switch
 //   { quietHours: { start: '22:00', end: '07:00' } }
 // Anything unspecified defaults to allowed: opting out is explicit.
 function pickBool(source, keys) {
  for (const key of keys) {
   if (source && typeof source[key] === 'boolean') return source[key];
  }
  return undefined;
 }
 function normalizeQuietHours(input) {
  if (!isObj(input)) return null;
  const start = minutesOf(input.start !== undefined ? input.start
   : input.from !== undefined ? input.from : input.startMinutes);
  const end = minutesOf(input.end !== undefined ? input.end
   : input.to !== undefined ? input.to : input.endMinutes);
  if (start === null || end === null || start === end) return null;
  return { startMinutes: start, endMinutes: end,
   start: hhmm(start), end: hhmm(end) };
 }
 function minutesOf(value) {
  if (Number.isFinite(value)) {
   const minutes = Math.floor(value) % (24 * 60);
   return minutes < 0 ? minutes + 24 * 60 : minutes;
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(text(value));
  if (!match) return null;
  const hours = Number(match[1]), mins = Number(match[2]);
  if (hours > 23 || mins > 59) return null;
  return hours * 60 + mins;
 }
 function hhmm(minutes) {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
 }
 function normalizePreferences(input) {
  const given = isObj(input) ? input : {};
  const nested = isObj(given.kinds) ? given.kinds
   : isObj(given.push) ? given.push : {};
  const master = pickBool(given, ['enabled', 'pushEnabled'])
   !== undefined ? pickBool(given, ['enabled', 'pushEnabled'])
   : typeof given.push === 'boolean' ? given.push : undefined;
  const read = (kind, camel) => {
   if (master === false) return false;
   const value = pickBool(given, [kind, 'order-' + kind, camel]);
   if (value !== undefined) return value;
   const nestedValue = pickBool(nested, [kind, 'order-' + kind, camel]);
   return nestedValue === undefined ? true : nestedValue;
  };
  return {
   ready: read('ready', 'orderReady'),
   late: read('late', 'orderLate'),
   cancelled: read('cancelled', 'orderCancelled'),
   quietHours: normalizeQuietHours(given.quietHours || nested.quietHours),
  };
 }

 // ------------------------------------------------------------- quiet hours --
 // tzOffsetMinutes is minutes EAST of UTC (Casablanca +60, New York -240) —
 // the opposite sign of Date#getTimezoneOffset, chosen so the value reads
 // like the offset printed next to a timezone name.
 function localMinutes(nowMs, tzOffsetMinutes) {
  const offset = Number.isFinite(tzOffsetMinutes) ? tzOffsetMinutes : 0;
  const shifted = new Date((Number.isFinite(nowMs) ? nowMs : 0) + offset * 60000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
 }
 function inQuietHours(quietHours, nowMs, tzOffsetMinutes) {
  const window = normalizeQuietHours(quietHours);
  if (!window) return false;
  const minute = localMinutes(nowMs, tzOffsetMinutes);
  // A window may wrap midnight (22:00 -> 07:00) or sit inside one day.
  return window.startMinutes < window.endMinutes
   ? minute >= window.startMinutes && minute < window.endMinutes
   : minute >= window.startMinutes || minute < window.endMinutes;
 }

 // shouldDeliver({kind, restaurantPrefs, guestPrefs, quietHours, nowMs,
 //                tzOffsetMinutes})
 //   -> { deliver, allowed, kind, reason, quiet }
 // Both preference sets must allow the kind. Quiet hours (the explicit
 // argument wins, else the guest's, else the restaurant's) suppress ready
 // and cancelled; late is an escalation and goes out regardless of the
 // clock — but never against an explicit late opt-out.
 function shouldDeliver(input) {
  const given = input || {};
  const kind = normalizeKind(given.kind);
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  if (!kind) return { deliver: false, allowed: false, kind: '', reason: 'unknown-kind', quiet: false };
  const restaurant = normalizePreferences(given.restaurantPrefs);
  const guest = normalizePreferences(given.guestPrefs);
  const window = normalizeQuietHours(given.quietHours)
   || guest.quietHours || restaurant.quietHours;
  const quiet = window ? inQuietHours(window, nowMs, given.tzOffsetMinutes) : false;
  const verdict = (deliver, reason) => ({ deliver, allowed: deliver, kind, reason, quiet });
  if (!guest[kind]) return verdict(false, 'guest-preference-off');
  if (!restaurant[kind]) return verdict(false, 'restaurant-preference-off');
  if (quiet && kind !== 'late') return verdict(false, 'quiet-hours');
  if (quiet && kind === 'late') return verdict(true, 'late-escalation');
  return verdict(true, 'allowed');
 }

 // ----------------------------------------------------------------- backoff --
 // backoffMs(attempt, {baseMs, maxMs, factor, jitterRatio, jitterMs, random})
 // `attempt` is the number of failures so far: the wait before retry 1 is
 // baseMs, then baseMs*factor, capped at maxMs, plus jitter in
 // [0, jitterMs) or [0, delay*jitterRatio). No injected random -> no jitter,
 // so the default schedule is exact and tests stay deterministic; inject a
 // seeded random to make jitter deterministic too.
 function backoffMs(attempt, opts) {
  const given = opts || {};
  const baseMs = Number.isFinite(given.baseMs) && given.baseMs > 0 ? given.baseMs : DEFAULT_BASE_MS;
  const maxMs = Number.isFinite(given.maxMs) && given.maxMs > 0 ? given.maxMs : DEFAULT_MAX_MS;
  const factor = Number.isFinite(given.factor) && given.factor >= 1 ? given.factor : 2;
  const failures = Math.max(1, Math.floor(Number.isFinite(attempt) ? attempt : 1));
  const delay = Math.min(maxMs, Math.round(baseMs * Math.pow(factor, failures - 1)));
  if (typeof given.random !== 'function') return delay;
  const cap = Number.isFinite(given.jitterMs) && given.jitterMs >= 0
   ? given.jitterMs
   : delay * (Number.isFinite(given.jitterRatio) ? Math.max(0, given.jitterRatio) : DEFAULT_JITTER_RATIO);
  const roll = Math.min(0.999999, Math.max(0, Number(given.random()) || 0));
  return delay + Math.floor(roll * cap);
 }

 // ------------------------------------------------------------- retry queue --
 // Entries: {id, notification, subscription, options, attempt, createdAtMs,
 //           nextAttemptAtMs, lastError, status: 'pending'|'dead'}
 // `attempt` counts tries already made. Enqueueing an id that is already
 // pending updates that entry instead of duplicating the retry.
 function createRetryQueue(opts) {
  const given = opts || {};
  const now = typeof given.now === 'function' ? given.now : () => Date.now();
  const maxAttempts = Number.isFinite(given.maxAttempts) && given.maxAttempts > 0
   ? Math.floor(given.maxAttempts) : DEFAULT_MAX_ATTEMPTS;
  const entries = new Map();
  const idOf = (item) => text(item && (item.id || item.dedupeKey
   || (item.notification && item.notification.dedupeKey)));
  function enqueue(item, enqueueOpts) {
   const extra = enqueueOpts || {};
   const atMs = Number.isFinite(extra.nowMs) ? extra.nowMs : now();
   const attempt = Math.max(1, Math.floor(
    Number.isFinite(extra.attempt) ? extra.attempt
     : Number.isFinite(item && item.attempt) ? item.attempt : 1));
   const id = idOf(item) || ('retry-' + atMs + '-' + entries.size);
   const existing = entries.get(id);
   const entry = {
    id,
    notification: (item && item.notification) || (existing && existing.notification) || null,
    subscription: (item && item.subscription) || (existing && existing.subscription) || null,
    options: (item && item.options) || (existing && existing.options) || {},
    attempt,
    createdAtMs: existing ? existing.createdAtMs : atMs,
    lastError: text(extra.error || (item && item.lastError)) || (existing && existing.lastError) || '',
    status: attempt >= maxAttempts ? 'dead' : 'pending',
    nextAttemptAtMs: attempt >= maxAttempts ? null
     : atMs + backoffMs(attempt, { ...given, ...(extra.backoff || {}) }),
   };
   entries.set(id, entry);
   return entry;
  }
  function list() {
   return [...entries.values()].sort((a, b) =>
    (a.nextAttemptAtMs === null ? Infinity : a.nextAttemptAtMs)
    - (b.nextAttemptAtMs === null ? Infinity : b.nextAttemptAtMs));
  }
  function due(nowMs) {
   const atMs = Number.isFinite(nowMs) ? nowMs : now();
   return list().filter((entry) => entry.status === 'pending'
    && entry.nextAttemptAtMs !== null && entry.nextAttemptAtMs <= atMs);
  }
  function takeDue(nowMs) {
   const ready = due(nowMs);
   for (const entry of ready) entries.delete(entry.id);
   return ready;
  }
  return {
   enqueue, list, due, dueRetries: due, takeDue,
   peek: (id) => entries.get(text(id)) || null,
   remove: (id) => entries.delete(text(id)),
   dead: () => list().filter((entry) => entry.status === 'dead'),
   size: () => [...entries.values()].filter((e) => e.status === 'pending').length,
   clear: () => entries.clear(),
   maxAttempts,
  };
 }
 // dueRetries(queueOrEntries, nowMs): standalone form of queue.due().
 function dueRetries(queueOrEntries, nowMs) {
  if (queueOrEntries && typeof queueOrEntries.due === 'function') {
   return queueOrEntries.due(nowMs);
  }
  const atMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  return (Array.isArray(queueOrEntries) ? queueOrEntries : [])
   .filter((entry) => entry && entry.status !== 'dead'
    && Number.isFinite(entry.nextAttemptAtMs) && entry.nextAttemptAtMs <= atMs)
   .sort((a, b) => a.nextAttemptAtMs - b.nextAttemptAtMs);
 }

 // ------------------------------------------------------- round 17: ops ----
 // subscriptionSummary(subscriptions) -> what the owner sees: how many devices
 // are reachable, how many belong to a known guest, and when each was last
 // seen. Counts only; an endpoint never leaves the platform.
 function subscriptionSummary(subscriptions, opts) {
  const given = opts || {};
  const rows = Array.isArray(subscriptions) ? subscriptions : [];
  const byRestaurant = {};
  let guestScoped = 0; let anonymous = 0; let stale = 0;
  const staleAfterMs = Number.isFinite(given.staleAfterMs) ? given.staleAfterMs : 30 * 86400000;
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  for (const row of rows) {
   if (!row || typeof row !== 'object') continue;
   const restaurantId = text(row.restaurant_id || row.restaurantId) || 'unknown';
   const bucket = byRestaurant[restaurantId] || { restaurantId, total: 0, guestScoped: 0, anonymous: 0, lastSeenAtMs: null };
   byRestaurant[restaurantId] = bucket;
   bucket.total += 1;
   if (text(row.guest_profile_id || row.guestProfileId)) { bucket.guestScoped += 1; guestScoped += 1; }
   else { bucket.anonymous += 1; anonymous += 1; }
   const seen = Number.isFinite(row.last_seen_at) ? row.last_seen_at
    : Number.isFinite(row.updated_at) ? row.updated_at : null;
   if (seen !== null && (bucket.lastSeenAtMs === null || seen > bucket.lastSeenAtMs)) bucket.lastSeenAtMs = seen;
   if (seen !== null && nowMs - seen > staleAfterMs) stale += 1;
  }
  return { total: rows.length, guestScoped, anonymous, stale,
   byRestaurant: Object.values(byRestaurant).sort((a, b) => b.total - a.total) };
 }

 // sweepPlan(notifications, nowMs) -> the scheduled worker's whole job in one
 // answer: which rows are due for a retry, which are dead letters, and when
 // the next retry becomes due (so a worker can sleep instead of polling).
 function sweepPlan(notifications, nowMs) {
  const rows = Array.isArray(notifications) ? notifications : [];
  const atMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const due = [];
  const dead = [];
  let nextDueAtMs = null;
  for (const row of rows) {
   if (!row || typeof row !== 'object') continue;
   const status = text(row.status);
   if (status === 'dead') { dead.push(row); continue; }
   if (status !== 'failed' && status !== 'queued') continue;
   const next = Number.isFinite(row.next_attempt_at) ? row.next_attempt_at : null;
   if (status === 'queued' && next === null) continue;
   if (next === null) continue;
   if (next <= atMs) due.push(row);
   else if (nextDueAtMs === null || next < nextDueAtMs) nextDueAtMs = next;
  }
  return { nowMs: atMs, due, dead, dueCount: due.length, deadCount: dead.length,
   nextDueAtMs };
 }

 // requeuePatch(notification, nowMs) -> the row patch that puts a dead letter
 // back in the queue with a clean attempt budget, and the audit detail that
 // says who asked for it. One tap, one more honest try.
 function requeuePatch(notification, opts) {
  const given = opts || {};
  const row = notification || {};
  const atMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  return {
   patch: { status: 'queued', attempts: 0, next_attempt_at: atMs, last_error: '',
    requeued_at: atMs, requeued_by: text(given.actor) || 'owner', updated_at: atMs },
   detail: { previousStatus: text(row.status), previousAttempts: row.attempts || 0,
    previousError: text(row.last_error).slice(0, 200) },
  };
 }

 // deadLetterView(row) -> what the console list shows for one dead letter.
 function deadLetterView(row) {
  const payload = (row && row.payload_json) || {};
  return {
   id: text(row && row.id), orderId: text(row && row.order_id), kind: text(row && row.kind),
   channel: text(row && row.channel), attempts: row && row.attempts ? row.attempts : 0,
   lastError: text(row && row.last_error).slice(0, 300),
   title: text(payload.title), body: text(payload.body),
   createdAtMs: row && row.created_at ? row.created_at : null,
   requeuedAtMs: row && row.requeued_at ? row.requeued_at : null,
   canRequeue: text(row && row.status) === 'dead',
  };
 }

 // ------------------------------------------------------------ delivery log --
 function endpointHost(endpoint) {
  try { return new URL(text(endpoint)).host; } catch (error) { return ''; }
 }
 // One row per attempt/outcome. Host only — the full endpoint, the VAPID
 // private key, the subscription keys and the payload never enter the log.
 function deliveryLogRecord(input) {
  const given = input || {};
  const notification = given.notification || {};
  const subscription = given.subscription || {};
  return {
   atMs: Number.isFinite(given.atMs) ? given.atMs : Date.now(),
   status: text(given.status) || 'failed', // delivered|failed|suppressed|retry-scheduled
   kind: normalizeKind(given.kind || notification.kind),
   orderId: text(given.orderId || notification.orderId
    || (notification.push && notification.push.data && notification.push.data.orderId)),
   restaurantId: text(given.restaurantId || notification.restaurantId),
   dedupeKey: text(given.dedupeKey || notification.dedupeKey),
   endpointHost: endpointHost(given.endpoint || subscription.endpoint),
   attempt: Number.isFinite(given.attempt) ? Math.floor(given.attempt) : 1,
   statusCode: Number.isFinite(given.statusCode) ? given.statusCode : null,
   reason: text(given.reason),
   error: text(given.error).slice(0, 300),
   retryAtMs: Number.isFinite(given.retryAtMs) ? given.retryAtMs : null,
  };
 }
 function createDeliveryLog(opts) {
  const given = opts || {};
  const now = typeof given.now === 'function' ? given.now : () => Date.now();
  const maxEntries = Number.isFinite(given.maxEntries) && given.maxEntries > 0
   ? Math.floor(given.maxEntries) : 1000;
  const rows = [];
  function record(input) {
   const row = deliveryLogRecord({ atMs: now(), ...(input || {}) });
   rows.push(row);
   while (rows.length > maxEntries) rows.shift();
   return row;
  }
  return {
   record,
   entries: () => rows.slice(),
   list: () => rows.slice(),
   count: () => rows.length,
   forOrder: (orderId) => rows.filter((row) => row.orderId === text(orderId)),
   clear: () => { rows.length = 0; },
  };
 }

 // ------------------------------------------------------------------- VAPID --
 // Keys arrive from the environment as base64url: public = uncompressed
 // P-256 point (65 bytes, 0x04||x||y), private = 32-byte scalar. JWK objects
 // and raw bytes are accepted too. A bare scalar needs the public point to
 // build the JWK WebCrypto imports — that is why both halves travel together.
 function publicPointBytes(publicKey) {
  if (isObj(publicKey) && publicKey.x && publicKey.y) {
   return concatBytes([new Uint8Array([4]),
    base64UrlDecode(publicKey.x), base64UrlDecode(publicKey.y)]);
  }
  return base64UrlDecode(publicKey);
 }
 async function importVapidPrivateKey(subtle, publicKey, privateKey) {
  if (privateKey && typeof privateKey === 'object'
   && privateKey.type === 'private' && privateKey.algorithm) return privateKey;
  let jwk;
  if (isObj(privateKey) && privateKey.d) {
   jwk = { kty: 'EC', crv: 'P-256', x: privateKey.x, y: privateKey.y,
    d: privateKey.d, ext: true };
  } else {
   const point = publicPointBytes(publicKey);
   const scalar = base64UrlDecode(privateKey);
   if (point.length !== 65 || point[0] !== 4) {
    throw new Error('push: VAPID public key must be a 65-byte uncompressed P-256 point');
   }
   if (scalar.length !== 32) {
    throw new Error('push: VAPID private key must be a 32-byte P-256 scalar');
   }
   jwk = { kty: 'EC', crv: 'P-256',
    x: base64UrlEncode(point.slice(1, 33)),
    y: base64UrlEncode(point.slice(33, 65)),
    d: base64UrlEncode(scalar), ext: true };
  }
  return subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' },
   false, ['sign']);
 }
 // vapidAuthorization({publicKey, privateKey, subject, endpoint, nowMs,
 //                     expiresInSeconds, crypto})
 //   -> 'vapid t=<ES256 JWT>, k=<base64url public key>'   (RFC 8292)
 async function vapidAuthorization(input) {
  const given = input || {};
  const { subtle } = resolveCrypto(given.crypto);
  if (!subtle) throw new Error('push: WebCrypto subtle unavailable');
  const endpoint = text(given.endpoint);
  let audience;
  try { audience = new URL(endpoint).origin; } catch (error) {
   throw new Error('push: subscription endpoint is not a valid URL');
  }
  const subject = text(given.subject);
  if (!/^(mailto:|https:\/\/)/.test(subject)) {
   throw new Error('push: VAPID subject must be a mailto: or https: URL');
  }
  const point = publicPointBytes(given.publicKey);
  if (point.length !== 65 || point[0] !== 4) {
   throw new Error('push: VAPID public key must be a 65-byte uncompressed P-256 point');
  }
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const lifetime = Math.min(VAPID_MAX_EXP_SECONDS,
   Number.isFinite(given.expiresInSeconds) && given.expiresInSeconds > 0
    ? Math.floor(given.expiresInSeconds) : VAPID_DEFAULT_EXP_SECONDS);
  const header = base64UrlEncode(utf8Encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = base64UrlEncode(utf8Encode(JSON.stringify({
   aud: audience, exp: Math.floor(nowMs / 1000) + lifetime, sub: subject,
  })));
  const signingInput = header + '.' + claims;
  const key = await importVapidPrivateKey(subtle, given.publicKey, given.privateKey);
  const signature = await subtle.sign(
   { name: 'ECDSA', hash: 'SHA-256' }, key, utf8Encode(signingInput));
  return 'vapid t=' + signingInput + '.' + base64UrlEncode(new Uint8Array(signature))
   + ', k=' + base64UrlEncode(point);
 }

 // ------------------------------------------------- payload encryption 8291 --
 async function hmacSha256(subtle, keyBytes, data) {
  const key = await subtle.importKey('raw', keyBytes,
   { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await subtle.sign('HMAC', key, data));
 }
 // HKDF (RFC 5869) with a single expand block — every output here is <= 32
 // bytes, so one block is the whole expansion.
 async function hkdf(subtle, salt, ikm, info, length) {
  const prk = await hmacSha256(subtle, salt, ikm);
  const block = await hmacSha256(subtle, prk,
   concatBytes([info, new Uint8Array([1])]));
  return block.slice(0, length);
 }
 function payloadBytes(payload) {
  if (payload instanceof Uint8Array) return payload;
  if (payload instanceof ArrayBuffer) return new Uint8Array(payload);
  if (typeof payload === 'string') return utf8Encode(payload);
  return utf8Encode(JSON.stringify(payload === undefined ? {} : payload));
 }
 // encryptPayload({subscription, payload, crypto, salt, ephemeralKeyPair})
 //   -> { body, contentEncoding: 'aes128gcm', salt, serverPublicKey }
 // subscription is the browser PushSubscription JSON: {endpoint, keys:
 // {p256dh, auth}}. `salt`/`ephemeralKeyPair` are injectable for tests; in
 // production both are freshly random per message, as the RFC requires.
 async function encryptPayload(input) {
  const given = input || {};
  const crypto = resolveCrypto(given.crypto);
  if (!crypto.subtle) throw new Error('push: WebCrypto subtle unavailable');
  const subtle = crypto.subtle;
  const keys = (given.subscription && given.subscription.keys) || {};
  const uaPublic = base64UrlDecode(keys.p256dh);
  const authSecret = base64UrlDecode(keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) {
   throw new Error('push: subscription keys.p256dh must be a 65-byte uncompressed P-256 point');
  }
  if (authSecret.length < 16) {
   throw new Error('push: subscription keys.auth must be at least 16 bytes');
  }
  const pair = given.ephemeralKeyPair || await subtle.generateKey(
   { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const serverPublic = new Uint8Array(
   await subtle.exportKey('raw', pair.publicKey));
  const uaKey = await subtle.importKey('raw', uaPublic,
   { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await subtle.deriveBits(
   { name: 'ECDH', public: uaKey }, pair.privateKey, 256));
  // RFC 8291 §3.3: bind the ECDH secret to the auth secret and both keys.
  const keyInfo = concatBytes([
   utf8Encode('WebPush: info'), new Uint8Array([0]), uaPublic, serverPublic]);
  const ikm = await hkdf(subtle, authSecret, shared, keyInfo, 32);
  const salt = given.salt ? base64UrlDecode(given.salt) : randomBytes(crypto, 16);
  if (salt.length !== 16) throw new Error('push: salt must be 16 bytes');
  const cek = await hkdf(subtle, salt, ikm,
   concatBytes([utf8Encode('Content-Encoding: aes128gcm'), new Uint8Array([0])]), 16);
  const nonce = await hkdf(subtle, salt, ikm,
   concatBytes([utf8Encode('Content-Encoding: nonce'), new Uint8Array([0])]), 12);
  const aesKey = await subtle.importKey('raw', cek,
   { name: 'AES-GCM' }, false, ['encrypt']);
  // RFC 8188 records: rs bytes each including the 16-byte GCM tag; the
  // plaintext of a record ends with a delimiter (0x01 more follow, 0x02
  // final). The nonce is XORed with the record sequence number.
  const plain = payloadBytes(given.payload);
  const chunkSize = RECORD_SIZE - 16 - 1;
  const records = [];
  for (let offset = 0, seq = 0; ; offset += chunkSize, seq += 1) {
   const chunk = plain.slice(offset, offset + chunkSize);
   const isFinal = offset + chunkSize >= plain.length;
   const recordPlain = concatBytes([chunk, new Uint8Array([isFinal ? 2 : 1])]);
   const recordNonce = new Uint8Array(nonce);
   let remaining = seq;
   for (let i = recordNonce.length - 1; i >= 0 && remaining > 0; i -= 1) {
    recordNonce[i] ^= remaining & 255;
    remaining = Math.floor(remaining / 256);
   }
   records.push(new Uint8Array(await subtle.encrypt(
    { name: 'AES-GCM', iv: recordNonce, tagLength: 128 }, aesKey, recordPlain)));
   if (isFinal) break;
  }
  const header = new Uint8Array(16 + 4 + 1 + serverPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE, false);
  header[20] = serverPublic.length;
  header.set(serverPublic, 21);
  return {
   body: concatBytes([header, ...records]),
   contentEncoding: 'aes128gcm',
   salt: base64UrlEncode(salt),
   serverPublicKey: base64UrlEncode(serverPublic),
  };
 }

 // ---------------------------------------------------------------- transport --
 function envValue(env, names) {
  for (const name of names) {
   if (env && text(env[name])) return text(env[name]);
  }
  return '';
 }
 function pushPayloadOf(notification) {
  if (isObj(notification.push)) return notification.push;
  return {
   title: text(notification.title), body: text(notification.body),
   tag: text(notification.dedupeKey),
   data: { orderId: text(notification.orderId), kind: text(notification.kind) },
   url: text(notification.url),
  };
 }
 // createPushTransport({env, fetch, crypto, now, random, maxAttempts,
 //                      baseMs, maxMs, ttlSeconds, log, queue})
 // env carries the VAPID pair + subject (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
 // / VAPID_SUBJECT, WEB_PUSH_* aliases, or {publicKey, privateKey, subject}).
 // Without them the transport reports delivery:'none' — it never pretends.
 // deliver(notification, subscription, options?) resolves to
 //   {ok, delivery: 'sent'|'suppressed'|'failed'|'none', reason, statusCode,
 //    attempt, retryAtMs, gone}
 // and never throws for a delivery outcome.
 function createPushTransport(opts) {
  const given = opts || {};
  const env = given.env || {};
  const publicKey = envValue(env, ['VAPID_PUBLIC_KEY', 'WEB_PUSH_VAPID_PUBLIC_KEY', 'publicKey']);
  const privateKey = envValue(env, ['VAPID_PRIVATE_KEY', 'WEB_PUSH_VAPID_PRIVATE_KEY', 'privateKey']);
  const subject = envValue(env, ['VAPID_SUBJECT', 'WEB_PUSH_VAPID_SUBJECT', 'subject']);
  const fetchFn = typeof given.fetch === 'function' ? given.fetch
   : typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
    ? globalThis.fetch.bind(globalThis) : null;
  const now = typeof given.now === 'function' ? given.now
   : Number.isFinite(given.now) ? () => given.now : () => Date.now();
  const log = given.log && typeof given.log.record === 'function'
   ? given.log : createDeliveryLog({ now });
  const queue = given.queue && typeof given.queue.enqueue === 'function'
   ? given.queue : createRetryQueue({ now, random: given.random,
     baseMs: given.baseMs, maxMs: given.maxMs, maxAttempts: given.maxAttempts });
  const maxAttempts = queue.maxAttempts || DEFAULT_MAX_ATTEMPTS;
  const ttlSeconds = Number.isFinite(given.ttlSeconds) && given.ttlSeconds >= 0
   ? Math.floor(given.ttlSeconds) : DEFAULT_TTL_SECONDS;
  const configured = !!(publicKey && privateKey && subject && fetchFn);

  async function deliver(notification, subscription, options) {
   const note = notification || {};
   const sub = subscription || {};
   const extra = options || {};
   const attempt = Math.max(1, Math.floor(
    Number.isFinite(extra.attempt) ? extra.attempt : 1));
   const nowMs = Number.isFinite(extra.nowMs) ? extra.nowMs : now();
   const kind = normalizeKind(note.kind);
   const base = { notification: note, subscription: sub, attempt, atMs: nowMs };
   const finish = (result, logStatus) => {
    log.record({ ...base, status: logStatus, reason: result.reason,
     statusCode: result.statusCode, error: result.error,
     retryAtMs: result.retryAtMs });
    return result;
   };
   if (!configured) {
    return finish({ ok: false, delivery: 'none', reason: 'not-configured',
     statusCode: null, attempt, retryAtMs: null }, 'failed');
   }
   const verdict = shouldDeliver({
    kind: note.kind,
    restaurantPrefs: extra.restaurantPrefs || note.restaurantPrefs,
    guestPrefs: extra.guestPrefs || note.guestPrefs || sub.preferences || sub.prefs,
    quietHours: extra.quietHours || note.quietHours,
    nowMs,
    tzOffsetMinutes: Number.isFinite(extra.tzOffsetMinutes)
     ? extra.tzOffsetMinutes : note.tzOffsetMinutes,
   });
   if (!verdict.deliver) {
    return finish({ ok: true, delivery: 'suppressed', reason: verdict.reason,
     statusCode: null, attempt, retryAtMs: null }, 'suppressed');
   }
   const endpoint = text(sub.endpoint);
   let endpointUrl = null;
   try { endpointUrl = new URL(endpoint); } catch (error) { endpointUrl = null; }
   const keys = sub.keys || {};
   if (!endpointUrl || (endpointUrl.protocol !== 'https:'
     && endpointUrl.hostname !== 'localhost')
    || base64UrlDecode(keys.p256dh).length !== 65
    || base64UrlDecode(keys.auth).length < 16) {
    return finish({ ok: false, delivery: 'failed', reason: 'invalid-subscription',
     statusCode: null, attempt, retryAtMs: null }, 'failed');
   }
   let statusCode = null, failure = '';
   try {
    const encrypted = await encryptPayload({
     subscription: sub, payload: pushPayloadOf(note), crypto: given.crypto });
    const authorization = await vapidAuthorization({
     publicKey, privateKey, subject, endpoint, nowMs, crypto: given.crypto });
    const headers = {
     authorization,
     'content-encoding': 'aes128gcm',
     'content-type': 'application/octet-stream',
     ttl: String(ttlSeconds),
     urgency: kind === 'late' ? 'high' : 'normal',
    };
    const topic = text(note.push && note.push.tag).replace(/[^A-Za-z0-9_-]/g, '-');
    if (topic) headers.topic = topic.slice(0, 32);
    const response = await fetchFn(endpoint, {
     method: 'POST', headers, body: encrypted.body });
    statusCode = response && Number.isFinite(response.status) ? response.status : null;
    if (statusCode !== null && statusCode >= 200 && statusCode < 300) {
     return finish({ ok: true, delivery: 'sent', reason: verdict.reason,
      statusCode, attempt, retryAtMs: null }, 'delivered');
    }
    failure = 'push service responded ' + (statusCode === null ? 'without a status' : statusCode);
   } catch (error) {
    failure = String(error && error.message || error);
   }
   // 404/410: the subscription is gone for good — retrying cannot revive it.
   if (statusCode === 404 || statusCode === 410) {
    return finish({ ok: false, delivery: 'failed', reason: 'subscription-gone',
     statusCode, attempt, retryAtMs: null, gone: true, error: failure }, 'failed');
   }
   const retryable = statusCode === null || statusCode === 408
    || statusCode === 429 || statusCode >= 500;
   if (!retryable) {
    return finish({ ok: false, delivery: 'failed', reason: 'rejected',
     statusCode, attempt, retryAtMs: null, error: failure }, 'failed');
   }
   if (attempt >= maxAttempts) {
    queue.enqueue({ notification: note, subscription: sub, options: extra },
     { nowMs, attempt, error: failure });
    return finish({ ok: false, delivery: 'failed', reason: 'retries-exhausted',
     statusCode, attempt, retryAtMs: null, error: failure }, 'failed');
   }
   const entry = queue.enqueue(
    { notification: note, subscription: sub, options: extra },
    { nowMs, attempt, error: failure });
   return finish({ ok: false, delivery: 'failed', reason: 'retry-scheduled',
    statusCode, attempt, retryAtMs: entry.nextAttemptAtMs, error: failure },
   'failed');
  }

  // Drain whatever retries are due at nowMs (default: the injected clock).
  async function processRetries(nowMs) {
   const atMs = Number.isFinite(nowMs) ? nowMs : now();
   const results = [];
   for (const entry of queue.takeDue(atMs)) {
    results.push(await deliver(entry.notification, entry.subscription,
     { ...(entry.options || {}), attempt: entry.attempt + 1, nowMs: atMs }));
   }
   return results;
  }

  return { deliver, processRetries, runDueRetries: processRetries,
   queue, log, configured, kind: configured ? 'web-push' : 'none' };
 }

 const api = {
  subscriptionSummary, sweepPlan, requeuePatch, deadLetterView,
  KINDS, normalizeKind,
  normalizePreferences, normalizeQuietHours, inQuietHours, shouldDeliver,
  backoffMs, createRetryQueue, dueRetries,
  deliveryLogRecord, createDeliveryLog,
  vapidAuthorization, encryptPayload, createPushTransport,
  base64UrlEncode, base64UrlDecode, endpointHost,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformPush = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
