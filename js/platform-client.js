// Platform client: the app's thin wire to the platform API.
//
// Configuration, in order: localStorage `menu.v1.platformUrl` (a plain string
// or the MenuStore {schemaVersion, value} wrapper), then
// `window.MENU_PLATFORM_URL`. No configuration — or a file:// page, where a
// relative API can never answer — means every call is a no-op that reports
// itself skipped: the order stays queued in the local log and nothing is
// fetched. The base is the API origin/root; a trailing `/api` is tolerated.
//
// Round 12: pushOrder() posts the order under its OWN id, so the API's
// idempotent create makes a retried push safe, and listOrders() reads the
// owner's orders with a session.
//
// Round 13 adds the account seam: register/sign-in/sign-out, a versioned
// stored session (`menu.v1.platformSession`), a transparent refresh on a 401
// (one retry with the rotated token, then the session is dropped), password
// reset request/confirm, menu publish, photo upload, funnel events, the
// analytics read and the guest account-lite sync. Everything here returns
// {ok:false, ...} instead of throwing, so a caller can keep working offline.
//
// Round 14 adds the guest-facing reads: one order's live status by id, the
// pure kitchen-poll merge (by id, local-only rows kept), and guest account
// v2 (share / export / delete, sync conflicts passed through untouched).
//
// fetch is injected (createClient({fetch, storage, root, location})) so the
// unit tests drive it with a fake; the default instance reads the globals.
(function (root) {
 const CONFIG_KEY = 'menu.v1.platformUrl';
 const SESSION_KEY = 'menu.v1.platformSession';
 const SESSION_SCHEMA = 1;
 const text = (value) => (typeof value === 'string' ? value.trim() : '');

 // A stored config may be the raw string or MenuStore's wrapped JSON.
 function unwrap(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '"') {
   try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === 'string') return parsed.trim();
    if (parsed && typeof parsed === 'object') return text(parsed.value);
   } catch (e) { /* not JSON: fall through to the raw text */ }
  }
  return trimmed;
 }
 // Normalise to a base with no trailing slash and no trailing /api, or '' when
 // the value cannot name an API (only http(s) absolutes and same-origin
 // absolute paths are accepted).
 function cleanBase(value) {
  let base = unwrap(typeof value === 'string' ? value : '');
  if (!base) return '';
  base = base.replace(/\/+$/, '').replace(/\/api$/, '').replace(/\/+$/, '');
  if (/^https?:\/\/[^/\s]+/i.test(base)) return base;
  if (/^\/(?!\/)[^\s]*$/.test(base)) return base === '/' ? '' : base;
  return '';
 }
 function orderIdOf(order) {
  if (!order || typeof order !== 'object') return '';
  return text(order.id || order.clientOrderId || order.client_order_id);
 }
 // The API body for a local order record. The id is the order's own; a table
 // order is dine-in whatever the local pickup flag says; delivery stays
 // delivery. Line item ids pass through `mapItemId` when a refresh has
 // taught us the platform's ids.
 function orderBody(order, mapItemId) {
  const given = order || {};
  const mode = given.mode === 'delivery' ? 'delivery'
   : (text(given.table) ? 'dine-in' : 'pickup');
  const lines = (Array.isArray(given.lines) ? given.lines : []).map((line) => ({
   itemId: mapItemId ? mapItemId(text(line && line.itemId)) : text(line && line.itemId),
   name: text(line && line.name),
   qty: line && line.qty,
   unitMinor: line && line.unitMinor,
  }));
  const body = {
   id: orderIdOf(given),
   table: text(given.table),
   mode,
   lines,
   guest: {
    name: text(given.guestName || (given.guest && given.guest.name)),
    phone: text(given.guestPhone || (given.guest && given.guest.phone)),
   },
   currency: text(given.currency),
   note: text(given.note),
  };
  for (const field of ['subtotalMinor', 'discountMinor', 'taxMinor', 'serviceMinor',
   'deliveryMinor', 'totalMinor']) {
   if (Number.isInteger(given[field])) body[field] = given[field];
  }
  return body;
 }
 // The session envelope is versioned like every other stored value: a future
 // shape is ignored rather than guessed at.
 function cleanSession(value) {
  const given = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  if (!given) return null;
  const token = text(given.token);
  if (!token) return null;
  return {
   token,
   expiresAt: Number.isFinite(given.expiresAt) ? given.expiresAt : 0,
   owner: given.owner && typeof given.owner === 'object'
    ? { id: text(given.owner.id), name: text(given.owner.name), email: text(given.owner.email), role: text(given.owner.role) }
    : null,
   atMs: Number.isFinite(given.atMs) ? given.atMs : 0,
  };
 }

 // ---- round 14: order status + kitchen poll merge (pure) -----------------
 // Platform kitchen statuses differ from the device log's last word:
 // `done` is the platform's `served`, and `cancelled` has no device twin.
 // Normalising here means every caller speaks one vocabulary.
 const KITCHEN_STATUSES = ['new', 'preparing', 'ready', 'served', 'cancelled'];
 function normalizeKitchenStatus(value) {
  const status = text(value).toLowerCase();
  if (status === 'done' || status === 'complete' || status === 'completed') return 'served';
  if (status === 'canceled') return 'cancelled';
  return KITCHEN_STATUSES.indexOf(status) !== -1 ? status : '';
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
 // History arrives as [{status, atMs|at|updatedAt}], [[status, ms], ...], a
 // {status: ms} map, or not at all (then the current status + updatedAt is
 // the one honest entry). Sorted, deduped by status+time, junk dropped.
 function cleanStatusHistory(order) {
  const given = order && typeof order === 'object' ? order : {};
  const raw = Array.isArray(given.statusHistory) ? given.statusHistory
   : Array.isArray(given.history) ? given.history
   : Array.isArray(given.timeline) ? given.timeline
   : Array.isArray(given.events) ? given.events : null;
  const out = [];
  const seen = new Set();
  const push = (status, at) => {
   const clean = normalizeKitchenStatus(status);
   const atMs = timeMs(at);
   if (!clean || atMs === null) return;
   const key = clean + '@' + atMs;
   if (seen.has(key)) return;
   seen.add(key); out.push({ status: clean, atMs });
  };
  if (raw) {
   for (const entry of raw) {
    if (Array.isArray(entry)) push(entry[0], entry[1]);
    else if (entry && typeof entry === 'object') {
     push(entry.status || entry.state || entry.to,
      entry.atMs !== undefined ? entry.atMs : entry.at !== undefined ? entry.at
       : entry.updatedAt !== undefined ? entry.updatedAt : entry.createdAt);
    }
   }
  }
  const stamps = given.statusTimestamps || given.timestamps || given.statusAt;
  if (stamps && typeof stamps === 'object' && !Array.isArray(stamps)) {
   for (const key of Object.keys(stamps)) push(key, stamps[key]);
  }
  for (const status of ['new', 'preparing', 'ready', 'done', 'served', 'cancelled']) {
   push(status, given[status + 'AtMs'] !== undefined ? given[status + 'AtMs'] : given[status + 'At']);
  }
  out.sort((a, b) => a.atMs - b.atMs);
  if (!out.length) {
   const current = normalizeKitchenStatus(given.kitchenStatus || given.status);
   const atMs = timeMs(given.updatedAtMs !== undefined ? given.updatedAtMs
    : given.updatedAt !== undefined ? given.updatedAt : given.createdAt);
   if (current && atMs !== null) out.push({ status: current, atMs });
  }
  return out;
 }
 function orderUpdatedMs(order) {
  const given = order && typeof order === 'object' ? order : {};
  const direct = timeMs(given.updatedAtMs !== undefined ? given.updatedAtMs
   : given.platformUpdatedAtMs !== undefined ? given.platformUpdatedAtMs
   : given.updatedAt !== undefined ? given.updatedAt : given.lastUpdatedAt);
  const history = cleanStatusHistory(given);
  const last = history.length ? history[history.length - 1].atMs : null;
  if (direct !== null && last !== null) return Math.max(direct, last);
  return direct !== null ? direct : last;
 }
 // One platform order (or a {order} / {status,...} payload) in the shape the
 // guest pages draw: current status, full history, last-updated instant.
 function normalizeOrderStatus(payload, fallbackId) {
  const given = payload && typeof payload === 'object' ? payload : {};
  const order = given.order && typeof given.order === 'object' ? given.order : given;
  const history = cleanStatusHistory(order);
  const current = normalizeKitchenStatus(order.kitchenStatus || order.status) ||
   (history.length ? history[history.length - 1].status : '');
  const updatedAtMs = orderUpdatedMs(order);
  return {
   id: text(order.id || order.orderId || given.orderId || fallbackId),
   status: current, currentStatus: current, kitchenStatus: current,
   history, statusHistory: history,
   updatedAtMs, lastUpdatedMs: updatedAtMs, lastUpdatedAt: updatedAtMs,
   createdAtMs: timeMs(order.createdAtMs !== undefined ? order.createdAtMs
    : order.createdAt !== undefined ? order.createdAt : order.atMs),
   order,
  };
 }
 function remoteLine(line) {
  const given = line && typeof line === 'object' ? line : {};
  const qty = Number.isInteger(given.qty) && given.qty > 0 ? given.qty : 1;
  const unitMinor = Number.isInteger(given.unitMinor) ? given.unitMinor : 0;
  return {
   ...given, itemId: text(given.itemId), name: text(given.name), qty, unitMinor,
   lineMinor: Number.isInteger(given.lineMinor) ? given.lineMinor : unitMinor * qty,
  };
 }
 // A platform row in device-log shape, so a poll result can sit beside local
 // rows without the view knowing two shapes. Delivery `status` stays
 // sent/queued; the kitchen word lives in statusHistory/kitchenStatus.
 function orderFromPlatform(row) {
  const given = row && typeof row === 'object' ? row : {};
  const normalized = normalizeOrderStatus(given);
  const money = given.money && typeof given.money === 'object' ? given.money : {};
  const lines = (Array.isArray(given.lines) ? given.lines : []).map(remoteLine);
  const totalMinor = Number.isInteger(given.totalMinor) ? given.totalMinor
   : Number.isInteger(money.totalMinor) ? money.totalMinor
   : lines.reduce((sum, line) => sum + line.lineMinor, 0);
  return {
   ...given,
   id: normalized.id,
   atMs: normalized.createdAtMs || normalized.updatedAtMs || 0,
   table: text(given.table),
   status: given.status === 'queued' || given.status === 'sent' ? given.status : 'sent',
   kitchenStatus: normalized.currentStatus,
   statusHistory: normalized.history,
   currency: text(given.currency || money.currency) || 'MAD',
   totalMinor, lines,
   guestName: text(given.guestName || (given.guest && given.guest.name)),
   guestPhone: text(given.guestPhone || (given.guest && given.guest.phone)),
   platformUpdatedAtMs: normalized.updatedAtMs,
   updatedAtMs: normalized.updatedAtMs,
   source: 'platform', synced: true, syncState: 'synced',
  };
 }
 // mergeOrders(local, remote) — the kitchen poll merge. By id, exactly once:
 // a row both sides know keeps every local-only field (message, profile,
 // choices) and takes the fresher kitchen history; a local-only row is
 // never dropped; a remote-only row joins in device shape; duplicates on
 // either side collapse (the fresher copy wins). Pure: inputs untouched.
 function mergeOrders(localOrders, remoteOrders) {
  const locals = Array.isArray(localOrders) ? localOrders : [];
  const remotes = Array.isArray(remoteOrders) ? remoteOrders : [];
  const remoteById = new Map();
  for (const row of remotes) {
   const id = orderIdOf(row) || text(row && row.orderId);
   if (!id) continue;
   const prior = remoteById.get(id);
   if (!prior || (orderUpdatedMs(row) || 0) >= (orderUpdatedMs(prior) || 0)) remoteById.set(id, row);
  }
  const out = [];
  const placed = new Set();
  let added = 0, updated = 0, keptLocal = 0;
  for (const local of locals) {
   const id = orderIdOf(local);
   if (!id) { out.push(local); continue; }
   if (placed.has(id)) continue;
   placed.add(id);
   const remote = remoteById.get(id);
   if (!remote) { keptLocal += 1; out.push(local); continue; }
   remoteById.delete(id);
   const remoteOrder = orderFromPlatform(remote);
   const localHistory = cleanStatusHistory(local);
   const localLast = localHistory.length ? localHistory[localHistory.length - 1].atMs : 0;
   const remoteLast = remoteOrder.statusHistory.length
    ? remoteOrder.statusHistory[remoteOrder.statusHistory.length - 1].atMs : 0;
   const history = remoteLast >= localLast ? remoteOrder.statusHistory : localHistory;
   const current = history.length ? history[history.length - 1].status
    : normalizeKitchenStatus(local.kitchenStatus) || remoteOrder.kitchenStatus;
   const merged = {
    ...remoteOrder, ...local,
    id,
    status: local.status === 'queued' || local.status === 'sent' ? local.status : remoteOrder.status,
    kitchenStatus: current,
    statusHistory: history,
    lines: Array.isArray(local.lines) && local.lines.length ? local.lines : remoteOrder.lines,
    totalMinor: Number.isInteger(local.totalMinor) ? local.totalMinor : remoteOrder.totalMinor,
    platformUpdatedAtMs: remoteOrder.platformUpdatedAtMs,
    updatedAtMs: Math.max(local.updatedAtMs || 0, remoteOrder.updatedAtMs || 0) || null,
    synced: true, syncState: 'synced',
   };
   if (JSON.stringify(merged.statusHistory) !== JSON.stringify(local.statusHistory || []) ||
    merged.kitchenStatus !== normalizeKitchenStatus(local.kitchenStatus)) updated += 1;
   out.push(merged);
  }
  for (const remote of remoteById.values()) {
   const id = orderIdOf(remote) || text(remote && remote.orderId);
   if (!id || placed.has(id)) continue;
   placed.add(id); added += 1;
   out.push(orderFromPlatform(remote));
  }
  return { orders: out, added, updated, keptLocal, total: out.length };
 }

 function createClient(deps) {
  const given = deps || {};
  const fetchFn = typeof given.fetch === 'function' ? given.fetch
   : (typeof root.fetch === 'function' ? root.fetch.bind(root) : null);
  const storage = given.storage !== undefined ? given.storage
   : (() => { try { return root.localStorage || null; } catch (e) { return null; } })();
  const globalRoot = given.root || root;
  const locationLike = given.location || root.location || null;
  const clock = typeof given.now === 'function' ? given.now : () => Date.now();
  // slug/ref -> { id, slug, itemIds: { localId: platformId } } from refresh().
  const resolved = new Map();
  let base = readBase();

  function readBase() {
   let stored = '';
   try { stored = storage ? storage.getItem(CONFIG_KEY) : ''; } catch (e) { stored = ''; }
   return cleanBase(stored) || cleanBase(globalRoot && globalRoot.MENU_PLATFORM_URL);
  }
  function protocol() {
   return locationLike && typeof locationLike.protocol === 'string' ? locationLike.protocol : '';
  }
  // A config written after this client was built (the console's "Platform URL"
  // field) is honoured on the next call, not only after an explicit refresh().
  function syncBase() {
   const next = readBase();
   if (next) base = next;
   return base;
  }
  // Why a call would be skipped, or '' when it may go out.
  function skipReason() {
   syncBase();
   if (protocol() === 'file:') return 'file-protocol';
   if (!base) return 'unconfigured';
   if (!fetchFn) return 'no-fetch';
   return '';
  }
  function configured() { return !skipReason(); }
  function baseUrl() { return base; }
  function config() {
   return { baseUrl: base, configured: configured(), reason: skipReason() || null, key: CONFIG_KEY, sessionKey: SESSION_KEY };
  }
  // ---- session storage ---------------------------------------------------
  function readSessionRaw() {
   try { return storage ? storage.getItem(SESSION_KEY) : ''; } catch (e) { return ''; }
  }
  function session() {
   const raw = readSessionRaw();
   if (!raw) return null;
   try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.schemaVersion !== SESSION_SCHEMA) return null;
    return cleanSession(parsed.value);
   } catch (e) { return null; }
  }
  function setSession(value) {
   const clean = cleanSession(value);
   try {
    if (!storage) return null;
    if (!clean) { storage.removeItem(SESSION_KEY); return null; }
    storage.setItem(SESSION_KEY, JSON.stringify({ schemaVersion: SESSION_SCHEMA, value: clean }));
   } catch (e) { /* a full quota must not break sign-in state in memory */ }
   return clean;
  }
  function clearSession() {
   try { if (storage) storage.removeItem(SESSION_KEY); } catch (e) { /* nothing to clear */ }
   return null;
  }
  function signedIn() {
   const current = session();
   if (!current) return false;
   return !current.expiresAt || current.expiresAt > clock();
  }
  // ---- one request -------------------------------------------------------
  async function rawRequest(path, options) {
   const opts = options || {};
   const headers = { 'content-type': 'application/json', ...(opts.headers || {}) };
   if (opts.token) headers.authorization = 'Bearer ' + opts.token;
   let response;
   try {
    response = await fetchFn(base + path, {
     method: opts.method || 'GET',
     headers,
     body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
   } catch (error) {
    return { ok: false, status: 0, reason: 'network', queued: true,
     error: String((error && error.message) || error || 'network') };
   }
   let payload = null;
   try { payload = response && typeof response.json === 'function' ? await response.json() : null; }
   catch (e) { payload = null; }
   const status = response && Number.isInteger(response.status) ? response.status : 0;
   const ok = response ? (typeof response.ok === 'boolean' ? response.ok : status >= 200 && status < 300) : false;
   if (!ok) {
    const detail = payload && (payload.error || payload);
    return { ok: false, status, queued: true,
     code: detail && typeof detail === 'object' ? text(detail.code) : '',
     error: detail && typeof detail === 'object' ? text(detail.message) : text(detail),
     payload: payload || null };
   }
   return { ok: true, status, payload: payload || {} };
  }
  // A signed-in call: a 401 is retried once with a rotated token, and a second
  // 401 drops the stored session so the console can ask for the password again.
  async function authRequest(path, options) {
   const opts = options || {};
   const current = session();
   if (!current) return { ok: false, status: 401, code: 'no-session', error: 'Sign in first.', signedOut: true };
   let result = await rawRequest(path, { ...opts, token: current.token });
   if (result.status !== 401) return result;
   const refreshed = await refreshSession();
   if (!refreshed.ok) { clearSession(); return { ...result, signedOut: true }; }
   result = await rawRequest(path, { ...opts, token: refreshed.token });
   if (result.status === 401) { clearSession(); return { ...result, signedOut: true }; }
   return result;
  }
  function request(path, options) {
   const opts = options || {};
   const reason = skipReason();
   if (reason) return Promise.resolve({ ok: false, skipped: true, queued: true, reason, status: 0 });
   if (opts.auth) return authRequest(path, opts);
   return rawRequest(path, opts);
  }
  // Owner-side reads (audit/staff, bug 26): the stored session goes through
  // authRequest so a 401 refreshes once; an explicit foreign/legacy token
  // (the console's round-12 platformToken fallback) goes raw with that token.
  function authed(path, opts) {
   const given = opts || {};
   const current = session();
   if (given.token && (!current || given.token !== current.token)) {
    return rawRequest(path, { headers: { authorization: 'Bearer ' + given.token } });
   }
   return authRequest(path, {});
  }
  function skipped(reason) {
   return { ok: false, skipped: true, queued: true, reason, status: 0 };
  }
  // refresh() re-reads the configuration (the owner may have just set the
  // URL). refresh(ref) also fetches the public restaurant + menu for a slug
  // or id and caches the platform id and the item-id mapping pushOrder
  // needs. Unconfigured/file: it only re-reads and reports.
  async function refresh(ref) {
   base = readBase();
   const reason = skipReason();
   if (reason) return { ok: false, skipped: true, reason, ...config() };
   const wanted = text(ref);
   if (!wanted) return { ok: true, ...config() };
   const result = await rawRequest('/api/restaurants/' + encodeURIComponent(wanted));
   if (!result.ok) return { ...result, ...config() };
   const restaurant = result.payload.restaurant || {};
   const items = (result.payload.menu && result.payload.menu.items) || [];
   const itemIds = {};
   for (const item of items) {
    const id = text(item && item.id);
    if (!id) continue;
    itemIds[id] = id;
    const local = id.indexOf(':') === -1 ? id : id.slice(id.lastIndexOf(':') + 1);
    if (local && !itemIds[local]) itemIds[local] = id;
   }
   const entry = { id: text(restaurant.id) || wanted, slug: text(restaurant.slug), itemIds };
   resolved.set(wanted, entry);
   if (entry.id) resolved.set(entry.id, entry);
   if (entry.slug) resolved.set(entry.slug, entry);
   return { ok: true, restaurant, menu: result.payload.menu || null, ...config() };
  }
  async function pushOrder(order, restaurantId) {
   const reason = skipReason();
   if (reason) return skipped(reason);
   const ref = text(restaurantId) || text(order && (order.platformRestaurantId || order.restaurantId));
   if (!ref) return { ok: false, skipped: true, queued: true, reason: 'no-restaurant', status: 0 };
   if (!orderIdOf(order)) return { ok: false, skipped: true, queued: true, reason: 'no-order-id', status: 0 };
   const attempt = (target, entry) => rawRequest(
    '/api/restaurants/' + encodeURIComponent(target) + '/orders',
    { method: 'POST', body: orderBody(order, entry
      ? (itemId) => entry.itemIds[itemId] || itemId : null) });
   const known = resolved.get(ref);
   let result = await attempt(known ? known.id : ref, known);
   const needsResolve = !result.ok && (result.status === 404 ||
    (result.status === 400 && /unknown item/i.test(result.error || '')));
   if (needsResolve) {
    const refreshed = await refresh(ref);
    const entry = resolved.get(ref);
    if (refreshed.ok && entry && (entry.id !== ref || !known)) {
     result = await attempt(entry.id, entry);
    }
   }
   if (!result.ok) return result;
   return { ok: true, status: result.status, order: result.payload.order || null,
    duplicate: result.payload.duplicate === true,
    idempotent: result.payload.idempotent === true, synced: true };
  }
  // Owner-side read (the API requires a session): opts { token, sinceMs }.
  // Round 23: the audit trail and the staff list the platform already keeps.
  async function audit(restaurantId, opts) {
   const reason = skipReason();
   if (reason) return { ...skipped(reason), rows: [] };
   const ref = text(restaurantId);
   if (!ref) return { ok: false, skipped: true, reason: 'no-restaurant', status: 0, rows: [] };
   const given = opts || {};
   const params = [];
   if (given.action) params.push('action=' + encodeURIComponent(given.action));
   if (given.actor) params.push('actor=' + encodeURIComponent(given.actor));
   params.push('limit=' + Math.round(Number(given.limit) || 50));
   const result = await authed('/api/restaurants/' + encodeURIComponent(ref) + '/audit?' + params.join('&'), given);
   if (!result || !result.ok) return { ok: false, status: (result && result.status) || 0, reason: (result && result.reason) || 'network', rows: [] };
   const body = result.payload || {};
   return { ok: true, rows: Array.isArray(body.audit) ? body.audit : (Array.isArray(body.rows) ? body.rows : []) };
  }
  async function staff(restaurantId, opts) {
   const reason = skipReason();
   if (reason) return { ...skipped(reason), members: [], invites: [] };
   const ref = text(restaurantId);
   if (!ref) return { ok: false, skipped: true, reason: 'no-restaurant', status: 0, members: [], invites: [] };
   const result = await authed('/api/restaurants/' + encodeURIComponent(ref) + '/staff', opts);
   if (!result || !result.ok) return { ok: false, status: (result && result.status) || 0, reason: (result && result.reason) || 'network', members: [], invites: [] };
   const body = result.payload || {};
   return { ok: true, members: Array.isArray(body.members) ? body.members : [], invites: Array.isArray(body.invites) ? body.invites : [] };
  }
  async function listOrders(restaurantId, opts) {
   const reason = skipReason();
   if (reason) return { ...skipped(reason), orders: [] };
   const ref = text(restaurantId);
   if (!ref) return { ok: false, skipped: true, reason: 'no-restaurant', status: 0, orders: [] };
   const givenOpts = opts || {};
   const entry = resolved.get(ref);
   const query = Number.isFinite(givenOpts.sinceMs) ? '?sinceMs=' + Math.round(givenOpts.sinceMs) : '';
   // The kitchen poll must survive token expiry like every other signed-in
   // call (round-13 seam: listOrders used a raw request, so a 401 never
   // refreshed and the board silently went stale). An explicit foreign
   // token still goes raw; the stored session goes through authRequest.
   const current = session();
   const path = '/api/restaurants/' + encodeURIComponent(entry ? entry.id : ref) + '/orders' + query;
   const result = current && (!givenOpts.token || givenOpts.token === current.token)
    ? await authRequest(path, {})
    : await rawRequest(path, { headers: givenOpts.token ? { authorization: 'Bearer ' + givenOpts.token } : {} });
   if (!result.ok) return { ...result, orders: [] };
   return { ok: true, status: result.status,
    orders: Array.isArray(result.payload.orders) ? result.payload.orders : [],
    count: Number.isInteger(result.payload.count) ? result.payload.count : undefined };
  }
  // ---- round 13: accounts ------------------------------------------------
  function adopt(payload) {
   const stored = setSession({
    token: payload && payload.token, expiresAt: payload && payload.expiresAt,
    owner: payload && payload.owner, atMs: clock(),
   });
   return stored;
  }
  async function register(account) {
   const body = account || {};
   const result = await request('/api/owners', { method: 'POST', body: {
    name: text(body.name), email: text(body.email), password: typeof body.password === 'string' ? body.password : '',
   } });
   if (!result.ok) return result;
   adopt(result.payload);
   return { ok: true, status: result.status, owner: result.payload.owner, session: session() };
  }
  async function signIn(credentials) {
   const body = credentials || {};
   const result = await request('/api/sessions', { method: 'POST', body: {
    email: text(body.email), password: typeof body.password === 'string' ? body.password : '',
   } });
   if (!result.ok) return result;
   adopt(result.payload);
   return { ok: true, status: result.status, owner: result.payload.owner, session: session() };
  }
  async function signOut() {
   const current = session();
   if (!current) return { ok: true, signedOut: true, status: 0 };
   const result = await request('/api/sessions', { method: 'DELETE', auth: true });
   clearSession();
   return { ok: result.ok, status: result.status, signedOut: true, error: result.error || '' };
  }
  async function refreshSession() {
   const current = session();
   if (!current) return { ok: false, status: 401, code: 'no-session', error: 'Sign in first.' };
   const reason = skipReason();
   if (reason) return { ...skipped(reason) };
   const result = await rawRequest('/api/sessions/refresh', { method: 'POST', body: {}, token: current.token });
   if (!result.ok) return result;
   const stored = adopt({
    token: result.payload.token, expiresAt: result.payload.expiresAt,
    owner: result.payload.owner || current.owner,
   });
   return { ok: true, status: result.status, rotated: result.payload.rotated === true,
    token: stored && stored.token, session: stored };
  }
  async function requestReset(email) {
   return await request('/api/password-reset/request', { method: 'POST', body: { email: text(email) } });
  }
  async function confirmReset(input) {
   const body = input || {};
   return await request('/api/password-reset/confirm', { method: 'POST', body: {
    token: text(body.token), password: typeof body.password === 'string' ? body.password : '',
   } });
  }
  // ---- round 13: menu publish, photos, events, analytics ------------------
  async function publishMenu(slug, document) {
   const ref = text(slug);
   if (!ref) return { ok: false, skipped: true, reason: 'no-slug', status: 0 };
   const doc = document || {};
   const result = await request('/api/restaurants/' + encodeURIComponent(ref) + '/menu', {
    method: 'PUT', auth: true,
    body: { restaurant: doc.restaurant || {}, categories: doc.categories || [], items: doc.items || [] },
   });
   if (!result.ok) return result;
   const restaurant = result.payload.restaurant || {};
   if (restaurant.id) {
    const entry = resolved.get(ref) || { id: restaurant.id, slug: restaurant.slug, itemIds: {} };
    const itemIds = { ...entry.itemIds };
    for (const item of (result.payload.menu && result.payload.menu.items) || []) {
     const id = text(item && item.id);
     if (!id) continue;
     itemIds[id] = id;
     const local = id.indexOf(':') === -1 ? id : id.slice(id.lastIndexOf(':') + 1);
     if (local && !itemIds[local]) itemIds[local] = id;
    }
    const next = { id: restaurant.id, slug: restaurant.slug || ref, itemIds };
    resolved.set(ref, next); resolved.set(next.id, next);
    if (next.slug) resolved.set(next.slug, next);
   }
   return { ok: true, status: result.status, restaurant, menu: result.payload.menu || null,
    published: result.payload.published || null };
  }
  async function uploadPhoto(ref, input) {
   const wanted = text(ref);
   const body = input || {};
   if (!wanted) return { ok: false, skipped: true, reason: 'no-restaurant', status: 0 };
   return await request('/api/restaurants/' + encodeURIComponent(wanted) + '/photos', {
    method: 'POST', auth: true,
    body: { itemId: text(body.itemId), categoryId: text(body.categoryId),
     contentType: text(body.contentType), dataUrl: text(body.dataUrl),
     // Client-resized variants pass through untouched; the API validates
     // each one and records its real width/bytes.
     variants: body.variants && typeof body.variants === 'object' ? body.variants : undefined,
     // Round 17: category tiles carry a focal point and alt text too.
     focal: body.focal && typeof body.focal === 'object' ? body.focal : undefined,
     alt: body.alt && typeof body.alt === 'object' ? body.alt : undefined },
   });
  }
  async function postEvent(ref, event) {
   const wanted = text(ref);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-restaurant', status: 0 };
   const givenEvent = event || {};
   return await request('/api/restaurants/' + encodeURIComponent(wanted) + '/events', {
    method: 'POST',
    body: {
     id: text(givenEvent.id), type: text(givenEvent.type), deviceId: text(givenEvent.deviceId),
     atMs: Number.isFinite(givenEvent.atMs) ? givenEvent.atMs : undefined,
     source: text(givenEvent.source) || 'device',
     cuisine: text(givenEvent.cuisine), daypart: text(givenEvent.daypart),
     orderId: text(givenEvent.orderId), phoneHash: text(givenEvent.phoneHash),
    },
   });
  }
  async function analytics(ref, opts) {
   const wanted = text(ref);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-restaurant', status: 0 };
   const days = opts && (opts.days === 30 || opts.days === 90) ? opts.days : 7;
   return await request('/api/restaurants/' + encodeURIComponent(wanted) + '/analytics?days=' + days,
    { auth: true });
  }
  // ---- round 13: public discovery reads -----------------------------------
  async function serverRestaurants(query) {
   const params = [];
   const givenQuery = query || {};
   for (const key of ['city', 'q']) if (text(givenQuery[key])) params.push(key + '=' + encodeURIComponent(text(givenQuery[key])));
   if (Number.isFinite(givenQuery.lat) && Number.isFinite(givenQuery.lng)) {
    params.push('lat=' + givenQuery.lat + '&lng=' + givenQuery.lng);
    if (Number.isFinite(givenQuery.maxKm)) params.push('maxKm=' + givenQuery.maxKm);
   }
   const result = await request('/api/restaurants' + (params.length ? '?' + params.join('&') : ''));
   if (!result.ok) return { ...result, restaurants: [] };
   return {
    ok: true, status: result.status,
    restaurants: Array.isArray(result.payload.restaurants) ? result.payload.restaurants : [],
    cities: Array.isArray(result.payload.cities) ? result.payload.cities : [],
    cuisines: Array.isArray(result.payload.cuisines) ? result.payload.cuisines : [],
   };
  }
  async function serverMenu(slug) {
   const wanted = text(slug);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-slug', status: 0 };
   const result = await request('/api/restaurants/' + encodeURIComponent(wanted));
   if (!result.ok) return result;
   return { ok: true, status: result.status, restaurant: result.payload.restaurant || null, menu: result.payload.menu || null };
  }
  // ---- round 14: one order's live status ----------------------------------
  // GET /api/orders/:id is the tracking read; a platform that only exposes
  // /api/orders/:id/status answers the retry. Anything else (unconfigured,
  // offline, 404 twice) comes back unreachable so the page can say so and
  // fall back to the device snapshot instead of pretending.
  async function orderStatus(orderId) {
   const wanted = text(orderId);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-order-id', status: 0, unreachable: true };
   let result = await request('/api/orders/' + encodeURIComponent(wanted));
   if (!result.ok && result.status === 404) {
    const retry = await request('/api/orders/' + encodeURIComponent(wanted) + '/status');
    if (retry.ok || retry.status !== 404) result = retry;
   }
   if (!result.ok) {
    return { ...result, unreachable: result.skipped === true || result.status === 0 || result.status >= 500,
     notFound: result.status === 404 };
   }
   const normalized = normalizeOrderStatus(result.payload, wanted);
   return { ok: true, status: result.status, source: 'platform', unreachable: false,
    order: normalized.order, orderId: normalized.id || wanted,
    currentStatus: normalized.currentStatus, kitchenStatus: normalized.currentStatus,
    history: normalized.history, statusHistory: normalized.history,
    updatedAtMs: normalized.updatedAtMs, lastUpdatedMs: normalized.lastUpdatedMs,
    payload: result.payload };
  }
  // ---- round 13/14: guest account -----------------------------------------
  async function guestSync(input) {
   const body = input || {};
   const payload = { code: text(body.code), state: body.state || {} };
   // Conflict resolutions ride along when the guest chose keep-mine /
   // keep-the-list; an older platform simply ignores the extra field.
   const resolutions = body.resolutions || body.conflictResolutions;
   if (Array.isArray(resolutions) && resolutions.length) payload.resolutions = resolutions;
   const result = await request('/api/guest/sync', { method: 'POST', body: payload });
   if (!result.ok) return result;
   const data = result.payload || {};
   return { ...result, code: text(data.code), state: data.state || null,
    conflicts: Array.isArray(data.conflicts) ? data.conflicts : [],
    created: data.created === true };
  }
  async function guestState(code) {
   const wanted = text(code);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-code', status: 0 };
   return await request('/api/guest/' + encodeURIComponent(wanted));
  }
  // Share the saved list read-only: POST {code} -> {shareId, url?}.
  async function guestShare(code) {
   const wanted = text(code && typeof code === 'object' ? code.code : code);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-code', status: 0 };
   const result = await request('/api/guest/share', { method: 'POST', body: { code: wanted } });
   if (!result.ok) return result;
   const data = result.payload || {};
   const share = data.share && typeof data.share === 'object' ? data.share : data;
   return { ...result, shareId: text(share.shareId || share.id), url: text(share.url || share.link) };
  }
  async function guestShared(shareId) {
   const wanted = text(shareId && typeof shareId === 'object' ? (shareId.shareId || shareId.id) : shareId);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-share-id', status: 0, savedRestaurants: [] };
   const result = await request('/api/guest/share/' + encodeURIComponent(wanted));
   if (!result.ok) return { ...result, savedRestaurants: [] };
   const data = result.payload || {};
   const list = Array.isArray(data.savedRestaurants) ? data.savedRestaurants
    : Array.isArray(data.saved) ? data.saved
    : Array.isArray(data.restaurants) ? data.restaurants
    : Array.isArray(data.state && data.state.savedRestaurants) ? data.state.savedRestaurants : [];
   return { ...result, shareId: text(data.shareId || data.id) || wanted, savedRestaurants: list };
  }
  async function guestExport(code) {
   const wanted = text(code && typeof code === 'object' ? code.code : code);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-code', status: 0 };
   const result = await request('/api/guest/' + encodeURIComponent(wanted) + '/export');
   if (!result.ok) return result;
   const data = result.payload || {};
   return { ...result, data: data.export && typeof data.export === 'object' ? data.export : data };
  }
  async function guestDelete(code, opts) {
   const wanted = text(code && typeof code === 'object' ? code.code : code);
   const confirm = opts && typeof opts === 'object' ? opts.confirm === true : opts === true;
   if (!wanted) return { ok: false, skipped: true, reason: 'no-code', status: 0 };
   if (!confirm) return { ok: false, skipped: true, reason: 'confirm-required', status: 0 };
   return await request('/api/guest/' + encodeURIComponent(wanted),
    { method: 'DELETE', body: { confirm: true } });
  }
  // Round 15 (fixed round 16: these lived outside createClient and threw
  // ReferenceError on the bare `request` — reproduced before the fix).
  async function guestConflicts(code) {
   const wanted = text(code).toUpperCase();
   if (!wanted) return { ok: false, reason: 'no-code' };
   return await request('/api/guest/' + encodeURIComponent(wanted) + '/conflicts');
  }
  async function rotateGuestCode(code) {
   const wanted = text(code).toUpperCase();
   if (!wanted) return { ok: false, reason: 'no-code' };
   return await request('/api/guest/code/rotate', { method: 'POST', body: { code: wanted } });
  }
  // Round 16 guest v4 + push subscription (guest-scoped, no session).
  async function guestConsent(code, patch) {
   const wanted = text(code);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-code', status: 0 };
   if (patch === undefined) return await request('/api/guest/' + encodeURIComponent(wanted) + '/consent');
   return await request('/api/guest/' + encodeURIComponent(wanted) + '/consent',
    { method: 'PUT', body: patch });
  }
  async function guestExportFile(code) {
   const wanted = text(code);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-code', status: 0 };
   return await request('/api/guest/' + encodeURIComponent(wanted) + '/export-file');
  }
  async function guestImport(code, file) {
   const wanted = text(code);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-code', status: 0 };
   return await request('/api/guest/' + encodeURIComponent(wanted) + '/import',
    { method: 'POST', body: { file } });
  }
  async function guestAudit(code) {
   const wanted = text(code);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-code', status: 0 };
   return await request('/api/guest/' + encodeURIComponent(wanted) + '/audit');
  }
  // Round 18: answer the retention warning — restart the inactivity clock.
  async function guestKeepProfile(code) {
   const wanted = text(code);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-code', status: 0 };
   return await request('/api/guest/' + encodeURIComponent(wanted) + '/keep',
    { method: 'POST', body: {} });
  }
  // Round 19: where this order stands in the kitchen queue right now. The
  // route existed since round 17 but nothing read it, so a guest saw a status
  // and never their place. A missing order or a 404 is not an error: it means
  // the kitchen has not got a ticket for it, and the caller says so.
  async function guestArrived(orderId) {
   const wanted = text(orderId);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-order-id', status: 0 };
   return await request('/api/orders/' + encodeURIComponent(wanted) + '/arrived',
    { method: 'POST', body: {} });
  }
  async function orderQueue(orderId) {
   const wanted = text(orderId);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-order-id', status: 0 };
   const result = await request('/api/orders/' + encodeURIComponent(wanted) + '/queue');
   if (!result.ok) {
    return { ...result, unreachable: result.skipped === true || result.status === 0
     || result.status >= 500, notFound: result.status === 404 };
   }
   const payload = result.payload || {};
   const whole = (value) => (Number.isFinite(value) ? Math.round(value) : null);
   return { ok: true, status: result.status, source: 'platform', unreachable: false,
    orderId: wanted, position: whole(payload.position), ahead: whole(payload.ahead),
    total: whole(payload.total), waitMinutes: whole(payload.waitMinutes),
    readyInMinutes: whole(payload.readyInMinutes), readyAtMs: payload.readyAtMs || null,
    byStation: Array.isArray(payload.byStation) ? payload.byStation : [],
    ready: payload.ready === true, state: payload.state || null,
    table: payload.table || null, mode: payload.mode || null,
    deepLink: payload.deepLink || '', handOff: payload.handOff || null,
    atMs: Number.isFinite(payload.nowMs) ? payload.nowMs : null,
    payload };
  }
  async function pushSubscribe(subscription, extra) {
   // Round 17: the whole object is the body, so restaurantId / guestCode /
   // prefs travel with the endpoint and keys instead of being dropped.
   const given = subscription || {};
   return await request('/api/push/subscriptions',
    { method: 'POST', body: { ...given, ...(extra || {}),
      endpoint: given.endpoint, keys: given.keys } });
  }
  async function pushUnsubscribe(input) {
   const given = input || {};
   return await request('/api/push/subscriptions',
    { method: 'DELETE', body: { endpoint: given.endpoint || given } });
  }
  async function pushState(query) {
   const params = [];
   if (query && query.guestCode) params.push('guestCode=' + encodeURIComponent(query.guestCode));
   if (query && query.endpoint) params.push('endpoint=' + encodeURIComponent(query.endpoint));
   return await request('/api/push/subscriptions' + (params.length ? '?' + params.join('&') : ''));
  }
  async function vapidPublicKey() {
   return await request('/api/push/vapid-public-key');
  }
  return {
   configured, baseUrl, config, refresh, pushOrder, listOrders,
   session, setSession, clearSession, signedIn,
   register, signIn, signOut, refreshSession, requestReset, confirmReset,
   publishMenu, uploadPhoto, postEvent, analytics, audit, staff, serverRestaurants, serverMenu,
   guestSync, guestState, guestShare, guestShared, guestExport, guestDelete, guestConflicts,
   rotateGuestCode, orderStatus, orderQueue, guestArrived, guestConsent, guestExportFile, guestImport, guestAudit, guestKeepProfile,
   pushSubscribe, pushUnsubscribe, pushState, vapidPublicKey,
   mergeOrders, mergeOrderPoll: mergeOrders, normalizeOrderStatus,
   CONFIG_KEY, SESSION_KEY,
  };
 }

 // The default instance is built lazily so a config written after this script
 // loads is still honoured on first use (and refresh() re-reads it after).
 let fallback = null;

 function instance() {
  if (!fallback) fallback = createClient();
  return fallback;
 }
 const api = {
  CONFIG_KEY, SESSION_KEY, SESSION_SCHEMA, createClient, cleanBase, orderBody, cleanSession,
  KITCHEN_STATUSES, normalizeKitchenStatus, cleanStatusHistory, normalizeOrderStatus,
  orderFromPlatform, mergeOrders, mergeOrderPoll: mergeOrders,
  configured: () => instance().configured(),
  baseUrl: () => instance().baseUrl(),
  config: () => instance().config(),
  refresh: (ref) => instance().refresh(ref),
  pushOrder: (order, restaurantId) => instance().pushOrder(order, restaurantId),
  listOrders: (restaurantId, opts) => instance().listOrders(restaurantId, opts),
  session: () => instance().session(),
  setSession: (value) => instance().setSession(value),
  clearSession: () => instance().clearSession(),
  signedIn: () => instance().signedIn(),
  register: (account) => instance().register(account),
  signIn: (credentials) => instance().signIn(credentials),
  signOut: () => instance().signOut(),
  refreshSession: () => instance().refreshSession(),
  requestReset: (email) => instance().requestReset(email),
  confirmReset: (input) => instance().confirmReset(input),
  publishMenu: (slug, document) => instance().publishMenu(slug, document),
  uploadPhoto: (ref, input) => instance().uploadPhoto(ref, input),
  postEvent: (ref, event) => instance().postEvent(ref, event),
  analytics: (ref, opts) => instance().analytics(ref, opts),
  audit: (ref, opts) => instance().audit(ref, opts),
  staff: (ref, opts) => instance().staff(ref, opts),
  serverRestaurants: (query) => instance().serverRestaurants(query),
  serverMenu: (slug) => instance().serverMenu(slug),
  guestSync: (input) => instance().guestSync(input),
  guestState: (code) => instance().guestState(code),
  guestShare: (code) => instance().guestShare(code),
  guestShared: (shareId) => instance().guestShared(shareId),
  guestExport: (code) => instance().guestExport(code),
  guestDelete: (code, opts) => instance().guestDelete(code, opts),
  guestConflicts: (code) => instance().guestConflicts(code),
  rotateGuestCode: (code) => instance().rotateGuestCode(code),
  guestConsent: (code, patch) => instance().guestConsent(code, patch),
  guestExportFile: (code) => instance().guestExportFile(code),
  guestImport: (code, file) => instance().guestImport(code, file),
  guestAudit: (code) => instance().guestAudit(code),
  guestKeepProfile: (code) => instance().guestKeepProfile(code),
  pushSubscribe: (sub, extra) => instance().pushSubscribe(sub, extra),
  pushUnsubscribe: (input) => instance().pushUnsubscribe(input),
  pushState: (query) => instance().pushState(query),
  vapidPublicKey: () => instance().vapidPublicKey(),
  orderStatus: (orderId) => instance().orderStatus(orderId),
  orderQueue: (orderId) => instance().orderQueue(orderId),
  guestArrived: (orderId) => instance().guestArrived(orderId),
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformClient = api;
})(typeof window !== 'undefined' ? window : globalThis);
