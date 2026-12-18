// Platform client (round 12): the guest's thin wire to the platform API.
//
// Configuration, in order: localStorage `menu.v1.platformUrl` (a plain string
// or the MenuStore {schemaVersion, value} wrapper), then
// `window.MENU_PLATFORM_URL`. No configuration — or a file:// page, where a
// relative API can never answer — means every call is a no-op that reports
// itself skipped: the order stays queued in the local log and nothing is
// fetched. The base is the API origin/root; a trailing `/api` is tolerated.
//
// pushOrder(order, restaurantId) posts the order under its OWN id, so the
// API's idempotent create makes a retried push safe. `restaurantId` may be
// the platform id or the public slug: a 404 (slug, not id) or a 400 about an
// unknown item (local item ids vs the platform's prefixed ids) triggers one
// refresh() of the public menu, which resolves slug -> id and local item id
// -> platform item id, then one retry. Nothing here throws: failures come
// back as { ok:false, ... } so the caller can keep the order queued.
//
// fetch is injected (createClient({ fetch, storage, root, location })) so the
// unit tests drive it with a fake; the default instance reads the globals.
(function (root) {
 const CONFIG_KEY = 'menu.v1.platformUrl';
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

 function createClient(deps) {
  const given = deps || {};
  const fetchFn = typeof given.fetch === 'function' ? given.fetch
   : (typeof root.fetch === 'function' ? root.fetch.bind(root) : null);
  const storage = given.storage !== undefined ? given.storage
   : (() => { try { return root.localStorage || null; } catch (e) { return null; } })();
  const globalRoot = given.root || root;
  const locationLike = given.location || root.location || null;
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
  // Why a call would be skipped, or '' when it may go out.
  function skipReason() {
   if (protocol() === 'file:') return 'file-protocol';
   if (!base) return 'unconfigured';
   if (!fetchFn) return 'no-fetch';
   return '';
  }
  function configured() { return !skipReason(); }
  function baseUrl() { return base; }
  function config() {
   return { baseUrl: base, configured: configured(), reason: skipReason() || null, key: CONFIG_KEY };
  }
  async function request(path, options) {
   const opts = options || {};
   let response;
   try {
    response = await fetchFn(base + path, {
     method: opts.method || 'GET',
     headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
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
     error: detail && typeof detail === 'object' ? text(detail.message) : text(detail) };
   }
   return { ok: true, status, payload: payload || {} };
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
   const result = await request('/api/restaurants/' + encodeURIComponent(wanted));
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
   const attempt = (target, entry) => request(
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
   const result = await request('/api/restaurants/' +
    encodeURIComponent(entry ? entry.id : ref) + '/orders' + query, { headers });
   if (!result.ok) return { ...result, orders: [] };
   return { ok: true, status: result.status,
    orders: Array.isArray(result.payload.orders) ? result.payload.orders : [],
    count: Number.isInteger(result.payload.count) ? result.payload.count : undefined };
  }
  return { configured, baseUrl, config, refresh, pushOrder, listOrders, CONFIG_KEY };
 }

 // The default instance is built lazily so a config written after this script
 // loads is still honoured on first use (and refresh() re-reads it after).
 let fallback = null;
 function instance() {
  if (!fallback) fallback = createClient();
  return fallback;
 }
 const api = {
  CONFIG_KEY, createClient, cleanBase, orderBody,
  configured: () => instance().configured(),
  baseUrl: () => instance().baseUrl(),
  config: () => instance().config(),
  refresh: (ref) => instance().refresh(ref),
  pushOrder: (order, restaurantId) => instance().pushOrder(order, restaurantId),
  listOrders: (restaurantId, opts) => instance().listOrders(restaurantId, opts),
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformClient = api;
})(typeof window !== 'undefined' ? window : globalThis);
