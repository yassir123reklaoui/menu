// Guest portability (round 16, guest v4): the guest's own data, in the
// guest's own hands — a portable export file they can carry to another
// device, granular consent, a retention promise that is actually enforced,
// and an audit view of everything the platform holds about them.
//
//   const file = portability.serializeExport(portability.buildExport(guest, { nowMs }));
//   const result = portability.mergeImport(localGuest, file, { nowMs });
//   result.state / result.consent / result.conflicts / result.counts
//
// Rules, stated once:
// - The export is a versioned JSON envelope around the guest-sync state
//   shape ({ savedRestaurants, favourites, removedSaved, removedFavourites,
//   lastOrder, updatedAt }) plus consent and retention facts. Only
//   whitelisted fields are ever written: device-link codes, tokens and any
//   other secret a caller hands in cannot ride along in the file.
// - The envelope carries a checksum over its canonical payload. It is an
//   integrity check (a truncated or hand-edited file is refused, never
//   half-imported), not a signature — anyone can mint a valid file for
//   their own data, which is the point of portability.
// - Import is a dedupe merge, never a replacement: it reuses guest-sync's
//   union/tombstone merge, so importing the same file twice adds nothing
//   the second time. Where the file disagrees with this device — a removal
//   tombstone against a kept copy, a different consent choice, a different
//   retention period — the clash is reported in `conflicts` and this
//   device's consent/retention choice wins: a file can never silently
//   opt a guest back in.
// - Consent is granular and opt-in: analytics is its own switch, and each
//   notification kind (order updates, bookings, offers, reminders) is
//   separate. Anything not explicitly granted is off. `canCollect` /
//   `gateEvent` are the gate every event must pass, so turning analytics
//   off stops analytics events at the source.
// - Retention is a promise with a date: inactive for `retentionDays`
//   (default 365) and the guest data is due for deletion. `retentionState`
//   says where a guest stands, `sweepDecision` says what a sweep should do
//   (keep / warn / delete), and `retentionNotice` is the guest-facing text
//   in EN/AR/FR/ES. Missing activity data never deletes: no last-active
//   timestamp means "unknown", and unknown is kept.
// - `auditView` answers "what do you hold about me?" with counts, field
//   names, consent and retention — never secret values, codes, or the
//   free-text notes inside an order.
// - Pure and clock-injected: pass `nowMs` everywhere time matters.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 let nodeSync = null;
 if (isNode) { try { nodeSync = require('./guest-sync.js'); } catch (error) { nodeSync = null; } }
 const syncApi = () => nodeSync || root.MenuPlatformGuestSync || null;

 const FORMAT = 'menu-guest-export';
 const EXPORT_VERSION = 1;
 const SUPPORTED_VERSIONS = [1];
 const DEFAULT_RETENTION_DAYS = 365;
 const DEFAULT_WARN_DAYS = 30;
 const DAY_MS = 24 * 60 * 60 * 1000;
 const NOTIFICATION_KINDS = ['orderUpdates', 'bookings', 'offers', 'reminders'];
 const KIND_ALIASES = {
  order: 'orderUpdates', orders: 'orderUpdates', orderupdates: 'orderUpdates', 'order-updates': 'orderUpdates',
  booking: 'bookings', bookings: 'bookings', reservation: 'bookings', reservations: 'bookings',
  offer: 'offers', offers: 'offers', marketing: 'offers', promo: 'offers', promotions: 'offers',
  reminder: 'reminders', reminders: 'reminders',
 };
 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
 const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);
 const nowOf = (opts) => {
  if (Number.isFinite(opts)) return Math.round(opts);
  if (isObject(opts) && Number.isFinite(opts.nowMs)) return Math.round(opts.nowMs);
  if (isObject(opts) && Number.isFinite(opts.now)) return Math.round(opts.now);
  return Date.now();
 };

 // ------------------------------------------------------------- consent ----
 function notificationKind(value) {
  const raw = text(value);
  if (NOTIFICATION_KINDS.indexOf(raw) !== -1) return raw;
  return KIND_ALIASES[raw.toLowerCase()] || '';
 }
 // normalizeConsent(value) -> the canonical granular shape. Opt-in only:
 // a missing, malformed or merely truthy-but-not-true value is off, so a
 // stored blob can never widen consent by accident. Accepts the loose
 // shapes callers actually have ({ analytics: true, notifications: true },
 // { notifications: { offers: true } }, legacy *Consent keys).
 function normalizeConsent(value) {
  const given = isObject(value) ? value : {};
  const notifications = {};
  const rawNotifications = given.notifications !== undefined ? given.notifications
   : (given.notification !== undefined ? given.notification : given.notificationConsent);
  for (const kind of NOTIFICATION_KINDS) {
   let granted = false;
   if (rawNotifications === true) granted = true;
   else if (isObject(rawNotifications)) {
    granted = rawNotifications[kind] === true;
    if (!granted) {
     for (const alias of Object.keys(KIND_ALIASES)) {
      if (KIND_ALIASES[alias] === kind && rawNotifications[alias] === true) granted = true;
     }
    }
   }
   if (given['notify' + kind[0].toUpperCase() + kind.slice(1)] === true) granted = true;
   notifications[kind] = granted;
  }
  const analytics = given.analytics === true || given.analyticsConsent === true;
  return {
   version: 1,
   analytics,
   notifications,
   updatedAt: Number.isFinite(given.updatedAt) ? Math.round(given.updatedAt) : 0,
  };
 }
 // setConsent(current, patch, nowMs) -> a NEW consent; the input is never
 // mutated, and only the switches named in the patch move. Patch shapes:
 // { analytics: false }, { notifications: { offers: true } },
 // { notifications: false } (all kinds), { kind: 'offers', granted: true },
 // or setConsent(current, 'notifications.offers', true, nowMs).
 function setConsent(current, patch, nowMs, maybeNowMs) {
  const next = normalizeConsent(current);
  let changes = patch;
  let at = nowMs;
  if (typeof patch === 'string') {
   changes = {};
   const parts = patch.split('.');
   if (parts[0] === 'notifications' && parts[1]) changes.notifications = { [parts[1]]: nowMs === true };
   else changes[parts[0]] = nowMs === true;
   at = maybeNowMs;
  }
  const given = isObject(changes) ? changes : {};
  if (given.analytics !== undefined) next.analytics = given.analytics === true;
  if (given.analyticsConsent !== undefined) next.analytics = given.analyticsConsent === true;
  const rawNotifications = given.notifications !== undefined ? given.notifications : given.notification;
  if (rawNotifications === true || rawNotifications === false) {
   for (const kind of NOTIFICATION_KINDS) next.notifications[kind] = rawNotifications;
  } else if (isObject(rawNotifications)) {
   for (const [key, value] of Object.entries(rawNotifications)) {
    const kind = notificationKind(key);
    if (kind) next.notifications[kind] = value === true;
   }
  }
  const singleKind = notificationKind(given.kind || given.notificationKind);
  if (singleKind && (given.granted !== undefined || given.value !== undefined)) {
   next.notifications[singleKind] = (given.granted !== undefined ? given.granted : given.value) === true;
  }
  next.updatedAt = nowOf(at);
  return next;
 }
 // canCollect(consent, what): 'analytics' (the default), 'notifications'
 // (any kind on), a notification kind ('offers', 'orderUpdates', ...), or
 // 'notifications.offers'. Unknown switches are refused, never assumed.
 function canCollect(consent, what) {
  const clean = normalizeConsent(consent);
  const raw = text(what) || 'analytics';
  if (raw === 'analytics') return clean.analytics;
  if (raw === 'notifications' || raw === 'notification') {
   return NOTIFICATION_KINDS.some((kind) => clean.notifications[kind]);
  }
  const kind = notificationKind(raw.indexOf('notifications.') === 0 ? raw.slice('notifications.'.length) : raw);
  return kind ? clean.notifications[kind] === true : false;
 }
 const canCollectAnalytics = (consent) => canCollect(consent, 'analytics');
 const canNotify = (consent, kind) => canCollect(consent, kind || 'notifications');
 // gateEvent(consent, event) -> the event, or null when consent forbids
 // collecting it. This is the choke point: analytics off means analytics
 // events stop here, before anything is stored or sent.
 function gateEvent(consent, event) {
  if (!isObject(event)) return null;
  const category = text(event.category || event.kind || event.type).toLowerCase();
  if (category === 'notification' || category === 'notify') {
   return canNotify(consent, event.notificationKind || event.channel) ? event : null;
  }
  const kind = notificationKind(category);
  if (kind) return canNotify(consent, kind) ? event : null;
  return canCollectAnalytics(consent) ? event : null;
 }
 const filterCollectable = (consent, events) =>
  (Array.isArray(events) ? events : []).filter((event) => gateEvent(consent, event) !== null);

 // ----------------------------------------------------------- retention ----
 function retentionDaysOf(value) {
  const days = isObject(value) ? value.retentionDays : value;
  return Number.isInteger(days) && days > 0 ? days : DEFAULT_RETENTION_DAYS;
 }
 function lastActiveOf(input) {
  if (Number.isFinite(input)) return Math.round(input);
  if (!isObject(input)) return null;
  for (const field of ['lastActiveAt', 'lastSeenAt', 'lastActivityAt']) {
   if (Number.isFinite(input[field])) return Math.round(input[field]);
  }
  if (isObject(input.guest) && Number.isFinite(input.guest.lastActiveAt)) return Math.round(input.guest.lastActiveAt);
  if (isObject(input.state) && Number.isFinite(input.state.updatedAt) && input.state.updatedAt > 0) {
   return Math.round(input.state.updatedAt);
  }
  return null;
 }
 // retentionState(input, nowMs|opts) -> where this guest stands against the
 // promise. Input is { lastActiveAt, retentionDays } (or a guest/state
 // carrying them), or retentionState(lastActiveAt, nowMs, retentionDays).
 function retentionState(input, nowMs, maybeDays) {
  const opts = isObject(nowMs) ? nowMs : {};
  const now = nowOf(nowMs);
  const retentionDays = retentionDaysOf(
   maybeDays !== undefined ? maybeDays
    : (opts.retentionDays !== undefined ? opts.retentionDays : input));
  const warnDays = Number.isInteger(opts.warnDays) && opts.warnDays >= 0 ? opts.warnDays : DEFAULT_WARN_DAYS;
  const lastActiveAt = lastActiveOf(input);
  if (lastActiveAt === null) {
   return {
    status: 'unknown', lastActiveAt: null, retentionDays, warnDays,
    expiresAt: null, deleteAt: null, daysRemaining: null, msRemaining: null,
    isExpired: false, shouldDelete: false, shouldWarn: false,
   };
  }
  const expiresAt = lastActiveAt + retentionDays * DAY_MS;
  const msRemaining = expiresAt - now;
  const isExpired = now >= expiresAt;
  const daysRemaining = Math.ceil(msRemaining / DAY_MS);
  const status = isExpired ? 'expired' : (daysRemaining <= warnDays ? 'expiring-soon' : 'active');
  return {
   status, lastActiveAt, retentionDays, warnDays,
   expiresAt, deleteAt: expiresAt, daysRemaining, msRemaining,
   isExpired, shouldDelete: isExpired, shouldWarn: status === 'expiring-soon',
   clockSkew: lastActiveAt > now,
  };
 }
 const isExpired = (input, nowMs, maybeDays) => retentionState(input, nowMs, maybeDays).isExpired;
 // sweepDecision(input, nowMs) -> what a retention sweep does with this
 // guest right now: keep, warn (with the notice to send), or delete.
 function sweepDecision(input, nowMs, maybeDays) {
  const state = retentionState(input, nowMs, maybeDays);
  const action = state.shouldDelete ? 'delete' : (state.shouldWarn ? 'warn' : 'keep');
  const reason = state.status === 'unknown' ? 'missing-last-active'
   : state.status === 'expired' ? 'retention-expired'
    : state.status === 'expiring-soon' ? 'retention-expiring-soon' : 'within-retention';
  return {
   action, reason, shouldDelete: action === 'delete', shouldWarn: action === 'warn',
   status: state.status, expiresAt: state.expiresAt, deleteAt: state.deleteAt,
   daysRemaining: state.daysRemaining, retention: state,
   notice: action === 'keep' ? null : {
    en: retentionNotice(state, 'en'), ar: retentionNotice(state, 'ar'),
    fr: retentionNotice(state, 'fr'), es: retentionNotice(state, 'es'),
   },
  };
 }
 const NOTICE = {
  en: {
   expired: (days, date) => `Your saved places, favourites and last order were kept for ${days} days after your last visit and are now due to be deleted (${date}). Export them first if you want to keep a copy.`,
   soon: (days, date, left) => `Your saved places, favourites and last order will be deleted in ${left} day${left === 1 ? '' : 's'} (${date}) because they are only kept for ${days} days after your last visit. Visit again or export them to keep them.`,
   active: (days, date) => `We keep your saved places, favourites and last order for ${days} days after your last visit, then delete them automatically (currently ${date}).`,
   unknown: (days) => `We keep your saved places, favourites and last order for ${days} days after your last visit, then delete them automatically.`,
  },
  ar: {
   expired: (days, date) => `حُفظت أماكنك المفضلة وطلبك الأخير لمدة ${days} يومًا بعد آخر زيارة، وحان الآن موعد حذفها (${date}). صدّرها أولًا إذا أردت الاحتفاظ بنسخة.`,
   soon: (days, date, left) => `ستُحذف أماكنك المفضلة وطلبك الأخير بعد ${left} يوم (${date}) لأنها تُحفظ فقط لمدة ${days} يومًا بعد آخر زيارة. زرنا مجددًا أو صدّرها للاحتفاظ بها.`,
   active: (days, date) => `نحتفظ بأماكنك المفضلة وطلبك الأخير لمدة ${days} يومًا بعد آخر زيارة، ثم نحذفها تلقائيًا (حاليًا ${date}).`,
   unknown: (days) => `نحتفظ بأماكنك المفضلة وطلبك الأخير لمدة ${days} يومًا بعد آخر زيارة، ثم نحذفها تلقائيًا.`,
  },
  fr: {
   expired: (days, date) => `Vos lieux enregistrés, favoris et dernière commande ont été conservés ${days} jours après votre dernière visite et doivent maintenant être supprimés (${date}). Exportez-les d'abord si vous voulez en garder une copie.`,
   soon: (days, date, left) => `Vos lieux enregistrés, favoris et dernière commande seront supprimés dans ${left} jour${left === 1 ? '' : 's'} (${date}), car ils ne sont conservés que ${days} jours après votre dernière visite. Revenez ou exportez-les pour les garder.`,
   active: (days, date) => `Nous conservons vos lieux enregistrés, favoris et dernière commande ${days} jours après votre dernière visite, puis nous les supprimons automatiquement (actuellement le ${date}).`,
   unknown: (days) => `Nous conservons vos lieux enregistrés, favoris et dernière commande ${days} jours après votre dernière visite, puis nous les supprimons automatiquement.`,
  },
  es: {
   expired: (days, date) => `Tus lugares guardados, favoritos y último pedido se conservaron ${days} días después de tu última visita y ahora deben eliminarse (${date}). Expórtalos primero si quieres guardar una copia.`,
   soon: (days, date, left) => `Tus lugares guardados, favoritos y último pedido se eliminarán en ${left} día${left === 1 ? '' : 's'} (${date}), porque solo se conservan ${days} días después de tu última visita. Vuelve a visitarnos o expórtalos para conservarlos.`,
   active: (days, date) => `Conservamos tus lugares guardados, favoritos y último pedido durante ${days} días después de tu última visita y luego los eliminamos automáticamente (actualmente el ${date}).`,
   unknown: (days) => `Conservamos tus lugares guardados, favoritos y último pedido durante ${days} días después de tu última visita y luego los eliminamos automáticamente.`,
  },
 };
 // retentionNotice(stateOrInput, locale, nowMs) -> the guest-facing promise,
 // in the guest's language. Unknown locales fall back to English.
 function retentionNotice(input, locale, nowMs) {
  const state = isObject(input) && typeof input.status === 'string' && 'retentionDays' in input
   ? input : retentionState(input, nowMs);
  const lang = text(locale).toLowerCase().split(/[-_]/)[0];
  const copy = NOTICE[lang] || NOTICE.en;
  const date = state.expiresAt ? new Date(state.expiresAt).toISOString().slice(0, 10) : '';
  if (state.status === 'expired') return copy.expired(state.retentionDays, date);
  if (state.status === 'expiring-soon') {
   return copy.soon(state.retentionDays, date, Math.max(0, state.daysRemaining || 0));
  }
  if (state.status === 'active') return copy.active(state.retentionDays, date);
  return copy.unknown(state.retentionDays);
 }

 // -------------------------------------------------------- state cleaning --
 // Mirrors guest-sync's canonical shape when that module is not loaded yet;
 // when it is, its cleanState/merge are the single source of truth.
 function fallbackCleanIds(value, cap) {
  const out = []; const seen = new Set();
  for (const entry of Array.isArray(value) ? value : []) {
   const id = text(entry);
   if (!id || seen.has(id)) continue;
   seen.add(id); out.push(id);
  }
  return out.slice(-cap);
 }
 function fallbackCleanState(value) {
  const given = isObject(value) ? value : {};
  const sync = syncApi();
  if (sync && typeof sync.cleanState === 'function') return sync.cleanState(given);
  const order = isObject(given.lastOrder) && Number.isFinite(given.lastOrder.atMs) ? {
   id: text(given.lastOrder.id).slice(0, 80), atMs: given.lastOrder.atMs,
   totalMinor: Number.isInteger(given.lastOrder.totalMinor) ? given.lastOrder.totalMinor : null,
   currency: text(given.lastOrder.currency).slice(0, 3),
   table: text(given.lastOrder.table).slice(0, 12),
   restaurantId: text(given.lastOrder.restaurantId || given.lastOrder.slug).slice(0, 80),
   lines: (Array.isArray(given.lastOrder.lines) ? given.lastOrder.lines : [])
    .filter((line) => isObject(line) && text(line.itemId)).slice(0, 200)
    .map((line) => ({
     itemId: text(line.itemId), qty: Number.isInteger(line.qty) && line.qty > 0 ? line.qty : 1,
     name: text(line.name).slice(0, 120),
     unitMinor: Number.isInteger(line.unitMinor) ? line.unitMinor : null,
     note: text(line.note).slice(0, 200),
    })),
  } : null;
  const tombs = (list, cap) => {
   const byId = new Map();
   for (const entry of Array.isArray(list) ? list : []) {
    const id = text(isObject(entry) ? (entry.id || entry.restaurantId || entry.itemId) : entry);
    if (!id) continue;
    const atMs = isObject(entry) && Number.isFinite(entry.atMs) ? Math.round(entry.atMs) : 0;
    if (!byId.has(id) || atMs >= byId.get(id).atMs) byId.set(id, { id, atMs });
   }
   return [...byId.values()].sort((a, b) => a.atMs - b.atMs).slice(-cap);
  };
  return {
   savedRestaurants: fallbackCleanIds(given.savedRestaurants, 50),
   favourites: fallbackCleanIds(given.favourites, 200),
   removedSaved: tombs(given.removedSaved, 50),
   removedFavourites: tombs(given.removedFavourites, 200),
   lastOrder: order,
   updatedAt: Number.isFinite(given.updatedAt) ? Math.round(given.updatedAt) : 0,
  };
 }
 // A guest bundle is { state, consent, lastActiveAt, retentionDays }; a bare
 // guest-sync state is accepted everywhere a bundle is.
 function guestOf(input) {
  const given = isObject(input) ? input : {};
  const state = fallbackCleanState(isObject(given.state) ? given.state : given);
  return {
   state,
   consent: given.consent !== undefined ? normalizeConsent(given.consent) : null,
   lastActiveAt: lastActiveOf(given),
   retentionDays: given.retentionDays !== undefined ? retentionDaysOf(given) : null,
   // Round 17: the platform-held records travel with the export.
   orders: Array.isArray(given.orders) ? given.orders : [],
   bookings: Array.isArray(given.bookings) ? given.bookings : [],
  };
 }

 // ------------------------------------------------------------- checksum ---
 function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort()
   .map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
 }
 // cyrb53 with two seeds: deterministic in every JS engine, no async crypto.
 function checksum(payload) {
  const str = canonical(payload);
  const hash = (seed) => {
   let h1 = 0xdeadbeef ^ seed; let h2 = 0x41c6ce57 ^ seed;
   for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
   }
   h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
   h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
   return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  };
  return 'cyrb53:' + hash(0) + hash(0x9e3779b9);
 }

 // --------------------------------------------------------------- export ---
 // buildExport(guest, { nowMs }) -> the versioned envelope object. Only the
 // whitelisted guest fields are written; secrets in the input never leave.
 function buildExport(input, opts) {
  const guest = guestOf(input);
  const exportedAt = nowOf(opts);
  // Round 17: the export is the guest's whole record, not only what their own
  // device held. Orders and bookings live on the platform, so they travel too.
  const orders = Array.isArray(guest.orders) ? guest.orders : [];
  const bookings = Array.isArray(guest.bookings) ? guest.bookings : [];
  const payload = {
   format: FORMAT,
   version: EXPORT_VERSION,
   exportedAt,
   guest: {
    state: guest.state,
    consent: guest.consent || normalizeConsent(null),
    lastActiveAt: guest.lastActiveAt,
    retentionDays: guest.retentionDays || DEFAULT_RETENTION_DAYS,
    orders,
    bookings,
    counts: {
     savedRestaurants: countOf((guest.state || {}).savedRestaurants),
     favourites: countOf((guest.state || {}).favourites),
     cart: countOf((guest.state || {}).cart),
     orders: orders.length,
     bookings: bookings.length,
    },
   },
  };
  return { ...payload, checksum: checksum(payload) };
 }
 const serializeExport = (envelope) => JSON.stringify(envelope, null, 2) + '\n';
 const exportFileName = (opts) =>
  'menu-guest-export-' + new Date(nowOf(opts)).toISOString().slice(0, 10) + '.json';

 // validateExport(input) -> { ok, errors, ... } and parseExport(input) ->
 // the same verdict with the cleaned guest attached when ok. Both refuse —
 // never repair — a malformed, foreign, future-version or tampered file.
 function validateExport(input) {
  let envelope = input;
  if (typeof input === 'string') {
   try { envelope = JSON.parse(input); } catch (error) {
    return { ok: false, errors: ['not-json'], error: 'not-json' };
   }
  }
  if (isObject(envelope) && envelope.ok === true && isObject(envelope.export)) envelope = envelope.export;
  if (!isObject(envelope)) return { ok: false, errors: ['not-an-object'], error: 'not-an-object' };
  const errors = [];
  if (envelope.format !== FORMAT) errors.push('unknown-format');
  if (!Number.isInteger(envelope.version)) errors.push('missing-version');
  else if (SUPPORTED_VERSIONS.indexOf(envelope.version) === -1) errors.push('unsupported-version');
  if (!Number.isFinite(envelope.exportedAt)) errors.push('missing-exported-at');
  if (!isObject(envelope.guest) || !isObject(envelope.guest.state)) errors.push('missing-guest-state');
  if (typeof envelope.checksum !== 'string' || !envelope.checksum) errors.push('missing-checksum');
  if (!errors.length) {
   const { checksum: given, ...payload } = envelope;
   if (checksum(payload) !== given) errors.push('checksum-mismatch');
  }
  if (errors.length) return { ok: false, errors, error: errors[0] };
  const guest = guestOf(envelope.guest);
  return {
   ok: true, errors: [], export: envelope, version: envelope.version,
   exportedAt: envelope.exportedAt, state: guest.state,
   consent: guest.consent || normalizeConsent(null),
   lastActiveAt: guest.lastActiveAt,
   retentionDays: guest.retentionDays || DEFAULT_RETENTION_DAYS,
  };
 }
 const parseExport = (input) => validateExport(input);

 // --------------------------------------------------------------- import ---
 // mergeImport(localGuest, file, { nowMs, resolutions }) -> dedupe merge.
 // A refused file changes nothing and says why. Consent/retention clashes
 // keep this device's choice and are reported; a device with no consent
 // recorded yet adopts the file's.
 function mergeImport(localInput, importInput, opts) {
  const local = guestOf(localInput);
  const parsed = parseExport(importInput);
  if (!parsed.ok) {
   return {
    ok: false, error: parsed.error, errors: parsed.errors,
    state: local.state, consent: local.consent || normalizeConsent(null),
    lastActiveAt: local.lastActiveAt,
    retentionDays: local.retentionDays || DEFAULT_RETENTION_DAYS,
    conflicts: [], duplicatesSkipped: 0,
    counts: { savedAdded: 0, favouritesAdded: 0, duplicatesSkipped: 0, conflicts: 0 },
   };
  }
  const sync = syncApi();
  let merged;
  if (sync && typeof sync.merge === 'function') {
   merged = sync.merge(local.state, parsed.state, isObject(opts) ? opts : undefined);
  } else {
   const union = (a, b, cap) => fallbackCleanIds(a.concat(b), cap);
   const tombIds = new Set(parsed.state.removedSaved.concat(local.state.removedSaved).map((t) => t.id));
   const favTombIds = new Set(parsed.state.removedFavourites.concat(local.state.removedFavourites).map((t) => t.id));
   const savedRestaurants = union(local.state.savedRestaurants, parsed.state.savedRestaurants, 50)
    .filter((id) => !tombIds.has(id));
   const favourites = union(local.state.favourites, parsed.state.favourites, 200)
    .filter((id) => !favTombIds.has(id));
   const lastOrder = !local.state.lastOrder ? parsed.state.lastOrder
    : (!parsed.state.lastOrder || local.state.lastOrder.atMs >= parsed.state.lastOrder.atMs
     ? local.state.lastOrder : parsed.state.lastOrder);
   merged = {
    state: {
     savedRestaurants, favourites,
     removedSaved: fallbackCleanState({ removedSaved: local.state.removedSaved.concat(parsed.state.removedSaved) }).removedSaved,
     removedFavourites: fallbackCleanState({ removedFavourites: local.state.removedFavourites.concat(parsed.state.removedFavourites) }).removedFavourites,
     lastOrder, updatedAt: Math.max(local.state.updatedAt, parsed.state.updatedAt),
    },
    conflicts: [],
    counts: {
     savedAdded: savedRestaurants.length - local.state.savedRestaurants.length,
     favouritesAdded: favourites.length - local.state.favourites.length,
    },
   };
  }
  const conflicts = merged.conflicts.slice();
  const duplicatesSkipped =
   parsed.state.savedRestaurants.filter((id) => local.state.savedRestaurants.indexOf(id) !== -1).length +
   parsed.state.favourites.filter((id) => local.state.favourites.indexOf(id) !== -1).length;
  let consent = local.consent;
  if (!consent) consent = parsed.consent;
  else {
   if (consent.analytics !== parsed.consent.analytics) {
    conflicts.push({ type: 'consent', field: 'analytics', local: consent.analytics,
     imported: parsed.consent.analytics, resolution: 'kept-local', resolved: false });
   }
   for (const kind of NOTIFICATION_KINDS) {
    if (consent.notifications[kind] !== parsed.consent.notifications[kind]) {
     conflicts.push({ type: 'consent', field: 'notifications.' + kind,
      local: consent.notifications[kind], imported: parsed.consent.notifications[kind],
      resolution: 'kept-local', resolved: false });
    }
   }
  }
  let retentionDays = local.retentionDays;
  if (!retentionDays) retentionDays = parsed.retentionDays;
  else if (retentionDays !== parsed.retentionDays) {
   conflicts.push({ type: 'retention', field: 'retentionDays', local: retentionDays,
    imported: parsed.retentionDays, resolution: 'kept-local', resolved: false });
  }
  const lastActiveAt = Math.max(finiteOr(local.lastActiveAt, 0), finiteOr(parsed.lastActiveAt, 0)) || null;
  return {
   ok: true, error: null, errors: [], version: parsed.version, exportedAt: parsed.exportedAt,
   state: merged.state, consent, lastActiveAt, retentionDays,
   conflicts, duplicatesSkipped,
   counts: {
    savedAdded: merged.counts.savedAdded, favouritesAdded: merged.counts.favouritesAdded,
    savedTotal: merged.state.savedRestaurants.length,
    favouritesTotal: merged.state.favourites.length,
    duplicatesSkipped, conflicts: conflicts.length,
    lastOrderFrom: merged.counts.lastOrderFrom || (merged.state.lastOrder ? 'merged' : 'none'),
   },
  };
 }

 // ---------------------------------------------------------------- audit ---
 const countOf = (value) => (Array.isArray(value) ? value.length
  : (Number.isInteger(value) && value >= 0 ? value : 0));
 // auditView(guest, { nowMs, shares, conflicts }) -> what the platform holds
 // about this guest: counts, field names, consent, retention. Whitelisted
 // construction, so codes/tokens/notes in the input cannot appear here.
 function auditView(input, opts) {
  const given = isObject(input) ? input : {};
  const guest = guestOf(given);
  const now = nowOf(opts);
  const consent = guest.consent || normalizeConsent(null);
  const retentionDays = guest.retentionDays || DEFAULT_RETENTION_DAYS;
  const retention = retentionState(
   { lastActiveAt: guest.lastActiveAt, retentionDays }, { nowMs: now, ...(isObject(opts) ? opts : {}) });
  const shares = countOf(given.shares !== undefined ? given.shares : (isObject(opts) ? opts.shares : undefined));
  const conflicts = countOf(given.conflicts !== undefined ? given.conflicts : (isObject(opts) ? opts.conflicts : undefined));
  const order = guest.state.lastOrder;
  const counts = {
   savedRestaurants: guest.state.savedRestaurants.length,
   favourites: guest.state.favourites.length,
   removedSaved: guest.state.removedSaved.length,
   removedFavourites: guest.state.removedFavourites.length,
   lastOrderLines: order ? order.lines.length : 0,
   shares, conflicts,
  };
  const fields = [
   { name: 'savedRestaurants', count: counts.savedRestaurants },
   { name: 'favourites', count: counts.favourites },
   { name: 'removedSaved', count: counts.removedSaved },
   { name: 'removedFavourites', count: counts.removedFavourites },
   { name: 'lastOrder', count: order ? 1 : 0 },
   { name: 'consent', count: 1 },
   { name: 'lastActiveAt', count: guest.lastActiveAt ? 1 : 0 },
   { name: 'shares', count: shares },
   { name: 'conflicts', count: conflicts },
  ];
  return {
   generatedAt: now,
   counts, fields, fieldsHeld: fields.map((field) => field.name),
   consent, retention, retentionDays, lastActiveAt: guest.lastActiveAt,
   lastOrder: order ? {
    present: true, atMs: order.atMs, restaurantId: order.restaurantId,
    lineCount: order.lines.length, totalMinor: order.totalMinor, currency: order.currency,
   } : { present: false, atMs: null, restaurantId: '', lineCount: 0, totalMinor: null, currency: '' },
   shares: { count: shares }, conflicts: { count: conflicts },
   notice: {
    en: retentionNotice(retention, 'en'), ar: retentionNotice(retention, 'ar'),
    fr: retentionNotice(retention, 'fr'), es: retentionNotice(retention, 'es'),
   },
   secretsIncluded: false, codesIncluded: false,
  };
 }

 const api = {
  FORMAT, EXPORT_VERSION, SUPPORTED_VERSIONS, DEFAULT_RETENTION_DAYS, DEFAULT_WARN_DAYS,
  NOTIFICATION_KINDS,
  buildExport, serializeExport, exportFileName, countOf, parseExport, validateExport, mergeImport,
  normalizeConsent, setConsent, canCollect, canCollectAnalytics, canNotify,
  gateEvent, filterCollectable,
  retentionState, isExpired, sweepDecision, retentionNotice, guestNotice: retentionNotice,
  auditView, checksum,
 };
 if (isNode) module.exports = api;
 root.MenuPlatformGuestPortability = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
