// Migration map: the localStorage keys this app has written since round 1,
// and where each one belongs in the platform database.
//
// The plan is pure and synchronous (a dump in, rows out) so the console can
// preview exactly what would be written before anything is. `apply` is async
// because creating the owner hashes a password.
//
// Not everything moves. Guest-only keys stay on the device (a cart, a theme,
// a favourite list are the guest's, not the restaurant's), and the PIN record
// must never travel (it is a device lock, and a backup must not carry it).
(function (root) {
 const isNode = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
 const auth = isNode ? require('./auth.js') : root.MenuPlatformAuth;

 const PROFILE_PREFIX = 'menu.v1.profile.';
 const REVISIONS_PREFIX = 'menu.v1.revisions.';
 const STORE_PREFIX = 'menu.v1.';
 // key (without the menu.v1. prefix) -> { table, note } or { local: reason }
 const MAP = {
  profiles: { table: 'restaurants', note: 'one restaurant per menu profile' },
  orders: { table: 'orders', note: 'orders + order_lines' },
  bookings: { table: 'bookings' },
  serviceRequests: { table: 'service_requests' },
  feedback: { table: 'feedback' },
  ingredients: { table: 'items', note: 'ingredients stay in the menu document (no table this round)' },
  cart: { local: 'the guest cart is this device\'s, not the restaurant\'s' },
  cartPrices: { local: 'prices the guest saw, kept with the cart' },
  favourites: { local: 'a guest\'s favourites stay on their device' },
  guest: { local: 'guest contact details for checkout stay on the device' },
  theme: { local: 'display preference' },
  lang: { local: 'display preference' },
  offerCode: { local: 'the code the guest typed' },
  pin: { local: 'a device lock; it must never travel in a backup' },
  pinAttempts: { local: 'lockout counter for the device lock' },
  ordersSeen: { local: 'a read marker for this device\'s console' },
  ordersCap: { local: 'a local log cap' },
  bookingsSeen: { local: 'a read marker for this device\'s console' },
  bookingsCap: { local: 'a local log cap' },
  serviceRequestsSeen: { local: 'a read marker for this device\'s console' },
  serviceRequestsCap: { local: 'a local log cap' },
  splits: { local: 'a split summary is device-local and never a payment' },
  splitsSeen: { local: 'a read marker for this device' },
  closes: { local: 'daily close records are this device\'s ledger for now' },
  outbox: { local: 'unsent WhatsApp hand-offs belong to the device that queued them' },
  backupExport: { local: 'the export marker describes this device' },
  savedRestaurants: { local: 'a guest saved places list; it syncs by device-link code, not by migration' },
  guestCode: { local: 'the device-link code itself; it must never travel in a backup' },
  guestConflicts: { local: 'unresolved guest sync conflicts on this device' },
  lastOrder: { local: 'the guest last order, synced by code' },
  funnelEvents: { local: 'this device funnel log; the platform keeps its own rows' },
  deviceId: { local: 'this device funnel identity' },
  platformUrl: { local: 'which platform this device talks to' },
  platformSession: { local: 'a bearer session; it must never travel in a backup' },
  platformToken: { local: 'a legacy bearer token; it must never travel in a backup' },
  inboxSeen: { local: 'a read marker for this device console' },
  inboxMeta: { local: 'assign/note/snooze sidecar for this device console' },
  staffNames: { local: 'console staff roster names for assignment' },
  onboarded: { local: 'first-run wizard progress on this device' },
  menu: { table: 'categories', note: 'the pre-profile single document becomes the first profile' },
 };

 const LOCALIZABLE = ['en', 'ar', 'fr', 'es'];
 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 function slugify(value) {
  return text(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
   .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
 }
 function unwrap(raw) {
  if (raw === null || raw === undefined) return null;
  let value = raw;
  if (typeof raw === 'string') {
   try { value = JSON.parse(raw); } catch (e) { return null; }
  }
  if (value && typeof value === 'object' && 'schemaVersion' in value && 'value' in value) return value.value;
  return value;
 }
 function localized(value) {
  if (typeof value === 'string') return text(value) ? { en: text(value) } : null;
  if (!value || typeof value !== 'object') return null;
  const out = {};
  for (const key of LOCALIZABLE) if (text(value[key])) out[key] = text(value[key]);
  if (!Object.keys(out).length) return null;
  return out;
 }
 function hoursOf(restaurant) {
  const hours = restaurant && restaurant.hours;
  return hours && typeof hours === 'object' ? hours : {};
 }
 // plan(dump, {nowMs}) -> {tables, notes, skipped, counts}
 // dump is either a raw localStorage map ({'menu.v1.orders': '...'}) or the
 // object the backup file carries ({data: {...}}).
 function plan(dump, opts) {
  const given = opts || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const source = dump && dump.data && typeof dump.data === 'object' ? dump.data : dump || {};
  const tables = { restaurants: [], categories: [], items: [], orders: [], order_lines: [],
   bookings: [], service_requests: [], feedback: [] };
  const notes = [];
  const skipped = [];
  const keyOf = (key) => {
   if (Object.prototype.hasOwnProperty.call(source, key)) return key;
   if (Object.prototype.hasOwnProperty.call(source, STORE_PREFIX + key)) return STORE_PREFIX + key;
   return null;
  };
  const read = (key) => {
   const found = keyOf(key);
   return found === null ? null : unwrap(source[found]);
  };
  // -- profiles and their menu documents --
  const registry = read('profiles') || {};
  const profileList = Array.isArray(registry.profiles) ? registry.profiles : [];
  const documents = [];
  for (const profile of profileList) {
   const id = text(profile && profile.id);
   if (!id) continue;
   const doc = read('profile.' + id);
   documents.push({ profileId: id, name: text(profile.name) || id, doc: doc && typeof doc === 'object' ? doc : null });
  }
  const legacy = read('menu');
  if (!documents.length && legacy && typeof legacy === 'object') {
   documents.push({ profileId: 'main', name: 'Main menu', doc: legacy });
   notes.push('No profile registry found: the single stored menu became one restaurant.');
  }
  let usedSlugs = new Set();
  for (const entry of documents) {
   const doc = entry.doc;
   if (!doc || !Array.isArray(doc.items)) {
    skipped.push({ key: PROFILE_PREFIX + entry.profileId, reason: 'no readable menu document' });
    continue;
   }
   const restaurant = doc.restaurant || {};
   const name = localized(restaurant.name) || { en: entry.name };
   const baseSlug = slugify((name.en || entry.name) + '-' + entry.profileId.slice(0, 6));
   let slug = baseSlug || 'restaurant-' + entry.profileId.slice(0, 6);
   let suffix = 1;
   while (usedSlugs.has(slug)) { slug = baseSlug + '-' + suffix; suffix += 1; }
   usedSlugs.add(slug);
   const hasPoint = Number.isFinite(restaurant.lat) && Number.isFinite(restaurant.lng);
   const restaurantId = 'rst_' + entry.profileId;
   tables.restaurants.push({
    id: restaurantId, owner_id: '', slug, name_json: name,
    city: text(restaurant.city) || 'Unknown', country: (text(restaurant.country) || 'MA').toUpperCase(),
    lat: hasPoint ? restaurant.lat : 0, lng: hasPoint ? restaurant.lng : 0,
    currency: (text(restaurant.currency) || 'MAD').toUpperCase(),
    timezone: text(restaurant.timezone) || 'Africa/Casablanca',
    whatsapp: text(restaurant.whatsapp).replace(/[^0-9]/g, ''),
    hours_json: hoursOf(restaurant), hero_item_id: text(restaurant.heroItemId) || null,
    photo: text(restaurant.photo), published: hasPoint ? 1 : 0,
    created_at: nowMs, updated_at: nowMs,
   });
   if (!hasPoint) {
    notes.push('"' + (name.en || slug) + '" has no map point yet: imported unpublished, with the location left for the owner to set.');
   }
   for (const category of Array.isArray(doc.categories) ? doc.categories : []) {
    if (!category || !text(category.id)) continue;
    tables.categories.push({
     id: restaurantId + ':' + category.id, restaurant_id: restaurantId,
     name_json: localized(category.name) || { en: text(category.id) },
     sort: Number.isInteger(category.sort) ? category.sort : 0,
    });
   }
   for (const item of doc.items) {
    if (!item || !text(item.id)) continue;
    tables.items.push({
     id: restaurantId + ':' + item.id, restaurant_id: restaurantId,
     category_id: restaurantId + ':' + text(item.categoryId),
     name_json: localized(item.name) || { en: text(item.id) },
     desc_json: localized(item.desc) || {},
     price_minor: Number.isInteger(item.priceMinor) ? item.priceMinor : 0,
     available: item.available === false ? 0 : 1, special: item.special === true ? 1 : 0,
     photo: text(item.photoUrl) || text(item.photo),
     focal_x: item.focal && Number.isFinite(item.focal.x) ? item.focal.x : null,
     focal_y: item.focal && Number.isFinite(item.focal.y) ? item.focal.y : null,
     alt_json: localized(item.alt) || {}, allergens_json: Array.isArray(item.allergens) ? item.allergens : [],
     sort: Number.isInteger(item.sort) ? item.sort : 0,
    });
   }
  }
  // -- orders --
  const orderLog = read('orders');
  const orders = orderLog && Array.isArray(orderLog.orders) ? orderLog.orders : [];
  const defaultRestaurant = tables.restaurants[0] ? tables.restaurants[0].id : null;
  for (const order of orders) {
   if (!order || !text(order.id) || !Number.isInteger(order.totalMinor)) {
    skipped.push({ key: 'orders', reason: 'an order without an id or an integer total was left behind' });
    continue;
   }
   const restaurantId = order.profileId && tables.restaurants.some((r) => r.id === 'rst_' + order.profileId)
    ? 'rst_' + order.profileId : defaultRestaurant;
   if (!restaurantId) { skipped.push({ key: 'orders', reason: 'no restaurant to attach the order to' }); continue; }
   const history = Array.isArray(order.statusHistory) ? order.statusHistory : [];
   const last = history.length ? history[history.length - 1] : null;
   const kitchen = last && ['new', 'preparing', 'ready', 'done', 'cancelled'].indexOf(last.status) !== -1 ? last.status : 'new';
   const atMs = Number.isFinite(order.atMs) ? order.atMs : nowMs;
   const orderId = 'ord_' + order.id;
   tables.orders.push({
    id: orderId, restaurant_id: restaurantId, table_label: text(order.table),
    guest_name: text(order.guestName), guest_phone: text(order.guestPhone),
    mode: text(order.table) ? 'dine-in' : (order.mode === 'delivery' ? 'delivery' : 'pickup'),
    status: kitchen,
    subtotal_minor: Number.isInteger(order.subtotalMinor) ? order.subtotalMinor : order.totalMinor,
    discount_minor: Number.isInteger(order.discountMinor) ? order.discountMinor : 0,
    tax_minor: Number.isInteger(order.taxMinor) ? order.taxMinor : 0,
    service_minor: Number.isInteger(order.serviceMinor) ? order.serviceMinor : 0,
    delivery_minor: Number.isInteger(order.deliveryMinor) ? order.deliveryMinor : 0,
    total_minor: order.totalMinor, currency: text(order.currency) || 'MAD',
    note: text(order.note), created_at: atMs, updated_at: atMs,
   });
   (Array.isArray(order.lines) ? order.lines : []).forEach((line, index) => {
    if (!line || !Number.isInteger(line.qty) || line.qty < 1) return;
    const unit = Number.isInteger(line.unitMinor) ? line.unitMinor : 0;
    tables.order_lines.push({
     id: orderId + ':l' + index, order_id: orderId, item_id: text(line.itemId),
     name: text(line.name) || text(line.itemId), qty: line.qty, unit_minor: unit,
     line_minor: Number.isInteger(line.lineMinor) ? line.lineMinor : unit * line.qty,
    });
   });
  }
  // -- bookings --
  const bookingLog = read('bookings');
  const bookings = bookingLog && Array.isArray(bookingLog.bookings) ? bookingLog.bookings : [];
  for (const booking of bookings) {
   if (!booking || !text(booking.id)) continue;
   const atMs = Number.isFinite(booking.atMs) ? booking.atMs : null;
   if (atMs === null) { skipped.push({ key: 'bookings', reason: 'a booking with no time was left behind' }); continue; }
   tables.bookings.push({
    id: 'bkg_' + booking.id, restaurant_id: defaultRestaurant,
    guest_name: text(booking.name), guest_phone: text(booking.phone),
    party: Number.isInteger(booking.party) ? Math.min(20, Math.max(1, booking.party)) : 1,
    at_ms: atMs,
    status: ['pending', 'confirmed', 'declined'].indexOf(booking.status) !== -1 ? booking.status : 'pending',
    note: text(booking.note), created_at: Number.isFinite(booking.createdAtMs) ? booking.createdAtMs : atMs,
   });
  }
  // -- service requests --
  const serviceLog = read('serviceRequests');
  const requests = serviceLog && Array.isArray(serviceLog.requests) ? serviceLog.requests : [];
  for (const request of requests) {
   if (!request || !text(request.id) || !text(request.table)) continue;
   const createdAt = Number.isFinite(request.createdAtMs) ? request.createdAtMs : nowMs;
   tables.service_requests.push({
    id: 'svc_' + request.id, restaurant_id: defaultRestaurant, table_label: text(request.table),
    kind: ['waiter', 'bill', 'water', 'other'].indexOf(request.kind) !== -1 ? request.kind : 'other',
    status: ['waiting', 'acknowledged', 'done'].indexOf(request.status) !== -1 ? request.status : 'waiting',
    created_at: createdAt, updated_at: createdAt,
   });
  }
  // -- feedback --
  const feedbackLog = read('feedback');
  const ratings = Array.isArray(feedbackLog) ? feedbackLog
   : (feedbackLog && Array.isArray(feedbackLog.feedback) ? feedbackLog.feedback : []);
  for (const rating of ratings) {
   if (!rating || !text(rating.id) || !Number.isInteger(rating.stars)) continue;
   tables.feedback.push({
    id: 'fbk_' + rating.id, restaurant_id: defaultRestaurant, order_id: text(rating.orderId),
    stars: Math.min(5, Math.max(1, rating.stars)), comment: text(rating.comment),
    created_at: Number.isFinite(rating.createdAtMs) ? rating.createdAtMs : nowMs,
   });
  }
  // -- what stays behind --
  for (const [key, entry] of Object.entries(MAP)) {
   if (!entry.local) continue;
   if (keyOf(key) === null) continue;
   skipped.push({ key: STORE_PREFIX + key, reason: entry.local });
  }
  const counts = {};
  for (const [table, rows] of Object.entries(tables)) counts[table] = rows.length;
  return { tables, counts, notes, skipped, nowMs };
 }
 // apply(store, plan, {owner, password}) -> {ok, counts, errors}
 async function apply(store, planned, opts) {
  const given = opts || {};
  if (!store) return { ok: false, errors: ['a store is required'], counts: {} };
  if (!planned || !planned.tables) return { ok: false, errors: ['a plan is required'], counts: {} };
  const errors = [];
  const ownerId = given.ownerId || store.nextId('own');
  const password = typeof given.password === 'string' && given.password.length >= 8 ? given.password : null;
  if (!password) return { ok: false, errors: ['a password of 8 characters or more is required for the migrated owner'], counts: {} };
  const hashed = await auth.createPassword(password, { iterations: given.iterations });
  if (!hashed.ok) return { ok: false, errors: [hashed.reason], counts: {} };
  const ownerRow = await store.insert('owners', {
   id: ownerId, name: given.name || 'Owner', email: String(given.email || 'owner@local').toLowerCase(),
   password_hash: hashed.record.passwordHash, salt: hashed.record.salt,
   iterations: hashed.record.iterations, role: 'owner', created_at: planned.nowMs,
  });
  if (!ownerRow.ok) return { ok: false, errors: ownerRow.errors, counts: {} };
  const written = {};
  for (const table of ['restaurants', 'categories', 'items', 'orders', 'order_lines', 'bookings', 'service_requests', 'feedback']) {
   written[table] = 0;
   for (const row of planned.tables[table] || []) {
    const next = table === 'restaurants' ? { ...row, owner_id: ownerId } : row;
    const result = await store.insert(table, next);
    if (!result.ok) { errors.push(table + ' ' + row.id + ': ' + result.errors.join('; ')); continue; }
    written[table] += 1;
   }
  }
  return { ok: errors.length === 0, counts: written, errors };
 }
 const api = { MAP, STORE_PREFIX, PROFILE_PREFIX, REVISIONS_PREFIX, plan, apply, unwrap, slugify, localized };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformMigrate = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
