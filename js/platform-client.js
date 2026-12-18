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
  async function listOrders(restaurantId, opts) {
   const reason = skipReason();
   if (reason) return { ...skipped(reason), orders: [] };
   const ref = text(restaurantId);
   if (!ref) return { ok: false, skipped: true, reason: 'no-restaurant', status: 0, orders: [] };
   const givenOpts = opts || {};
   const entry = resolved.get(ref);
   const query = Number.isFinite(givenOpts.sinceMs) ? '?sinceMs=' + Math.round(givenOpts.sinceMs) : '';
   const headers = givenOpts.token ? { authorization: 'Bearer ' + givenOpts.token } : {};
   const result = await rawRequest('/api/restaurants/' +
    encodeURIComponent(entry ? entry.id : ref) + '/orders' + query, { headers });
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
    body: { itemId: text(body.itemId), contentType: text(body.contentType), dataUrl: text(body.dataUrl) },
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
  // ---- round 13: guest account-lite ---------------------------------------
  async function guestSync(input) {
   const body = input || {};
   return await request('/api/guest/sync', { method: 'POST', body: {
    code: text(body.code), state: body.state || {},
   } });
  }
  async function guestState(code) {
   const wanted = text(code);
   if (!wanted) return { ok: false, skipped: true, reason: 'no-code', status: 0 };
   return await request('/api/guest/' + encodeURIComponent(wanted));
  }
  return {
   configured, baseUrl, config, refresh, pushOrder, listOrders,
   session, setSession, clearSession, signedIn,
   register, signIn, signOut, refreshSession, requestReset, confirmReset,
   publishMenu, uploadPhoto, postEvent, analytics, serverRestaurants, serverMenu,
   guestSync, guestState,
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
  serverRestaurants: (query) => instance().serverRestaurants(query),
  serverMenu: (slug) => instance().serverMenu(slug),
  guestSync: (input) => instance().guestSync(input),
  guestState: (code) => instance().guestState(code),
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformClient = api;
})(typeof window !== 'undefined' ? window : globalThis);
