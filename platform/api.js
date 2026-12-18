// The platform API skeleton: REST JSON over the store interface, with owner
// sessions and owner-scoped writes. It is a plain function of a request, so
// the same code runs in the Cloudflare Worker (platform/worker.js) and in
// `node --test` against the in-memory store — no network, no clock of its own.
//
// Routes
//   GET    /api/health
//   POST   /api/sessions                       {email, password} -> {token, owner}
//   DELETE /api/sessions                       owner
//   GET    /api/restaurants?city&q&lat&lng&maxKm&sort
//   GET    /api/restaurants/:slug              public menu (categories + items)
//   POST   /api/restaurants                    owner
//   PATCH  /api/restaurants/:id                owner of that restaurant
//   POST   /api/restaurants/:id/categories     owner
//   POST   /api/restaurants/:id/items          owner
//   PATCH  /api/items/:id                      owner of the item's restaurant
//   POST   /api/restaurants/:id/orders         public (a guest places an order)
//   GET    /api/restaurants/:id/orders         owner
//   PATCH  /api/orders/:id                     owner (status only)
//   POST   /api/restaurants/:id/bookings       public, GET owner
//   POST   /api/restaurants/:id/service        public, GET owner
//   POST   /api/restaurants/:id/feedback       public, GET owner
//
// Rules: money is integer minor units; a write names the owner it acts for and
// is refused for anybody else; a body is validated against the schema before
// the store sees it; every response is JSON with a stable error shape.
(function (root) {
 const isNode = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
 const schema = isNode ? require('./schema.js') : root.MenuPlatformSchema;
 const geo = isNode ? require('./geo.js') : root.MenuPlatformGeo;
 const auth = isNode ? require('./auth.js') : root.MenuPlatformAuth;

 const VERSION = '11.0.0';
 const ORDER_STATUSES = ['new', 'preparing', 'ready', 'done', 'cancelled'];
 const BOOKING_STATUSES = ['pending', 'confirmed', 'declined'];
 const SERVICE_STATUSES = ['waiting', 'acknowledged', 'done'];

 const fail = (status, code, message, extra) => ({ status, body: { error: { code, message, ...(extra || {}) } } });
 const ok = (body, status) => ({ status: status || 200, body });

 function text(value) { return typeof value === 'string' ? value.trim() : ''; }
 function localized(value) {
  if (typeof value === 'string') return value.trim() ? { en: value.trim() } : null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const key of Object.keys(value)) {
   const text_ = text(value[key]);
   if (text_) out[key] = text_;
  }
  return Object.keys(out).length ? out : null;
 }
 function money(value, field) {
  if (value === undefined || value === null) return { ok: true, value: 0 };
  if (!Number.isInteger(value) || value < 0) return { ok: false, message: field + ': must be a whole minor-unit amount, 0 or more' };
  return { ok: true, value };
 }
 function slugify(value) {
  return text(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
   .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
 }
 function parseQuery(search) {
  const out = {};
  const raw = typeof search === 'string' ? search : '';
  const trimmed = raw.charAt(0) === '?' ? raw.slice(1) : raw;
  if (!trimmed) return out;
  for (const part of trimmed.split('&')) {
   if (!part) continue;
   const [key, value] = part.split('=');
   out[decodeURIComponent(key)] = decodeURIComponent((value || '').replace(/\+/g, ' '));
  }
  return out;
 }
 function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
 }

 function createApi(options) {
  const given = options || {};
  const store = given.store;
  if (!store) throw new Error('createApi needs a store');
  const clock = typeof given.now === 'function' ? given.now : () => Date.now();
  const seeded = given.seeded === true;

  async function sessionOf(request) {
   const headers = (request && request.headers) || {};
   const raw = headers.authorization || headers.Authorization || headers['x-session'] || '';
   const token = String(raw).replace(/^Bearer\s+/i, '').trim();
   if (!token) return null;
   const session = await store.first('sessions', { token });
   if (!session) return null;
   if (session.expires_at <= clock()) return null;
   const owner = await store.get('owners', session.owner_id);
   return owner ? { session, owner } : null;
  }
  async function ownedRestaurant(request, id) {
   const session = await sessionOf(request);
   if (!session) return { status: 401, code: 'unauthenticated', message: 'Sign in to write.' };
   const restaurant = await store.get('restaurants', id);
   if (!restaurant) return { status: 404, code: 'not-found', message: 'No such restaurant.' };
   if (restaurant.owner_id !== session.owner.id) {
    return { status: 403, code: 'forbidden', message: 'This restaurant belongs to another owner.' };
   }
   return { session, restaurant };
  }
  function restaurantView(row, origin) {
   if (!row) return null;
   const name = row.name_json || {};
   const distanceKm = origin && geo.validCoord(origin) ? geo.haversineKm(origin, row) : null;
   return {
    id: row.id, slug: row.slug, name, city: row.city, country: row.country,
    lat: row.lat, lng: row.lng, currency: row.currency, timezone: row.timezone,
    whatsapp: row.whatsapp, hours: row.hours_json || {}, heroItemId: row.hero_item_id || '',
    photo: row.photo || '', published: row.published === 1 || row.published === true,
    distanceKm: distanceKm === null ? null : Math.round(distanceKm * 10) / 10,
    updatedAt: row.updated_at,
   };
  }
  function itemView(row) {
   return {
    id: row.id, categoryId: row.category_id, name: row.name_json || {}, desc: row.desc_json || {},
    priceMinor: row.price_minor, available: row.available === 1 || row.available === true,
    special: row.special === 1 || row.special === true, photo: row.photo || '',
    focal: row.focal_x === null || row.focal_x === undefined ? null : { x: row.focal_x, y: row.focal_y },
    alt: row.alt_json || {}, allergens: row.allergens_json || [], sort: row.sort,
   };
  }
  async function menuOf(restaurantId) {
   const categories = (await store.all('categories', { restaurant_id: restaurantId }))
    .sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1));
   const items = (await store.all('items', { restaurant_id: restaurantId }))
    .sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1));
   return {
    categories: categories.map((row) => ({ id: row.id, name: row.name_json || {}, sort: row.sort })),
    items: items.map(itemView),
   };
  }
  async function orderView(row) {
   const lines = await store.all('order_lines', { order_id: row.id });
   return {
    id: row.id, restaurantId: row.restaurant_id, table: row.table_label,
    guest: { name: row.guest_name, phone: row.guest_phone }, mode: row.mode, status: row.status,
    money: {
     subtotalMinor: row.subtotal_minor, discountMinor: row.discount_minor, taxMinor: row.tax_minor,
     serviceMinor: row.service_minor, deliveryMinor: row.delivery_minor, totalMinor: row.total_minor,
     currency: row.currency,
    },
    note: row.note, createdAt: row.created_at, updatedAt: row.updated_at,
    lines: lines.map((line) => ({
     itemId: line.item_id, name: line.name, qty: line.qty,
     unitMinor: line.unit_minor, lineMinor: line.line_minor,
    })),
   };
  }
  async function insertRow(table, row) {
   const result = await store.insert(table, row);
   if (!result.ok) return { error: fail(400, 'invalid-row', result.errors.join('; '), { fields: result.errors }) };
   return { row: result.row };
  }
  // ---- handlers -----------------------------------------------------------
  async function health() {
   return ok({ ok: true, version: VERSION, seeded, tables: store.tables ? store.tables() : null });
  }
  async function signIn(request) {
   const body = request.body || {};
   const email = text(body.email).toLowerCase();
   const password = typeof body.password === 'string' ? body.password : '';
   if (!email || !password) return fail(400, 'invalid-body', 'email and password are required');
   const owner = await store.first('owners', { email });
   if (!owner) return fail(401, 'bad-credentials', 'Email or password is wrong.');
   const matches = await auth.verifyPassword(password, {
    salt: owner.salt, iterations: owner.iterations, passwordHash: owner.password_hash,
   });
   if (!matches) return fail(401, 'bad-credentials', 'Email or password is wrong.');
   const record = auth.sessionRecord(owner.id, { nowMs: clock() });
   const inserted = await insertRow('sessions', {
    id: record.id, owner_id: owner.id, token: record.token,
    created_at: record.createdAt, expires_at: record.expiresAt,
   });
   if (inserted.error) return inserted.error;
   return ok({ token: record.token, expiresAt: record.expiresAt, owner: auth.publicOwner(owner) }, 201);
  }
  async function signOut(request) {
   const session = await sessionOf(request);
   if (!session) return fail(401, 'unauthenticated', 'Sign in first.');
   await store.remove('sessions', session.session.id);
   return ok({ signedOut: true });
  }
  async function listRestaurants(request) {
   const query = request.query || {};
   const origin = { lat: numberOrNull(query.lat), lng: numberOrNull(query.lng) };
   let rows = (await store.all('restaurants')).filter((row) => row.published === 1 || row.published === true);
   rows = geo.filterCity(rows, query.city || '');
   if (query.q) rows = geo.search(rows, query.q);
   if (geo.validCoord(origin)) {
    const maxKm = numberOrNull(query.maxKm);
    const near = geo.nearMe(rows, { lat: origin.lat, lng: origin.lng, maxKm: maxKm === null ? undefined : maxKm });
    rows = near.restaurants;
   } else if (query.sort === 'distance') {
    rows = geo.byName(rows);
   }
   const cities = [...new Set((await store.all('restaurants')).map((row) => row.city))].sort();
   return ok({
    count: rows.length, cities,
    restaurants: rows.map((row) => restaurantView(row, geo.validCoord(origin) ? origin : null)),
    nearMe: geo.validCoord(origin) ? { ok: true } : { ok: false, reason: 'no-origin' },
   });
  }
  async function getRestaurant(request, slug) {
   const row = await store.first('restaurants', { slug });
   if (!row) return fail(404, 'not-found', 'No restaurant at that address.');
   if (!(row.published === 1 || row.published === true)) {
    const session = await sessionOf(request);
    if (!session || session.owner.id !== row.owner_id) return fail(404, 'not-found', 'No restaurant at that address.');
   }
   const query = request.query || {};
   const origin = { lat: numberOrNull(query.lat), lng: numberOrNull(query.lng) };
   return ok({ restaurant: restaurantView(row, geo.validCoord(origin) ? origin : null), menu: await menuOf(row.id) });
  }
  async function createRestaurant(request) {
   const session = await sessionOf(request);
   if (!session) return fail(401, 'unauthenticated', 'Sign in to write.');
   if (session.owner.role !== 'owner') return fail(403, 'forbidden', 'A staff account cannot create a restaurant.');
   const body = request.body || {};
   const name = localized(body.name);
   if (!name) return fail(400, 'invalid-body', 'name: at least one language is required');
   const slug = slugify(body.slug || name.en || Object.values(name)[0]);
   if (!slug) return fail(400, 'invalid-body', 'slug: could not be derived from the name');
   if (!text(body.city)) return fail(400, 'invalid-body', 'city: required');
   if (!geo.validCoord({ lat: numberOrNull(body.lat), lng: numberOrNull(body.lng) })) {
    return fail(400, 'invalid-body', 'lat/lng: a point on the map is required (lat -90..90, lng -180..180)');
   }
   if (await store.first('restaurants', { slug })) return fail(409, 'slug-taken', 'That address is already taken.');
   const nowMs = clock();
   const inserted = await insertRow('restaurants', {
    id: body.id || store.nextId('rst'), owner_id: session.owner.id, slug,
    name_json: name, city: text(body.city), country: (text(body.country) || 'MA').toUpperCase(),
    lat: numberOrNull(body.lat), lng: numberOrNull(body.lng),
    currency: (text(body.currency) || 'MAD').toUpperCase(), timezone: text(body.timezone) || 'Africa/Casablanca',
    whatsapp: text(body.whatsapp).replace(/[^0-9]/g, ''), hours_json: body.hours && typeof body.hours === 'object' ? body.hours : {},
    hero_item_id: text(body.heroItemId) || null, photo: text(body.photo),
    published: body.published === false ? 0 : 1, created_at: nowMs, updated_at: nowMs,
   });
   if (inserted.error) return inserted.error;
   return ok({ restaurant: restaurantView(inserted.row, null), menu: await menuOf(inserted.row.id) }, 201);
  }
  async function patchRestaurant(request, id) {
   const owned = await ownedRestaurant(request, id);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const patch = {};
   if (body.name !== undefined) {
    const name = localized(body.name);
    if (!name) return fail(400, 'invalid-body', 'name: at least one language is required');
    patch.name_json = name;
   }
   if (body.city !== undefined) {
    if (!text(body.city)) return fail(400, 'invalid-body', 'city: required');
    patch.city = text(body.city);
   }
   for (const [key, column] of [['country', 'country'], ['currency', 'currency'], ['timezone', 'timezone'], ['photo', 'photo']]) {
    if (body[key] !== undefined) patch[column] = text(body[key]);
   }
   if (body.whatsapp !== undefined) patch.whatsapp = text(body.whatsapp).replace(/[^0-9]/g, '');
   if (body.hours !== undefined) {
    if (!body.hours || typeof body.hours !== 'object') return fail(400, 'invalid-body', 'hours: must be an object');
    patch.hours_json = body.hours;
   }
   if (body.lat !== undefined || body.lng !== undefined) {
    const lat = body.lat === undefined ? owned.restaurant.lat : numberOrNull(body.lat);
    const lng = body.lng === undefined ? owned.restaurant.lng : numberOrNull(body.lng);
    if (!geo.validCoord({ lat, lng })) return fail(400, 'invalid-body', 'lat/lng: a point on the map is required');
    patch.lat = lat; patch.lng = lng;
   }
   if (body.heroItemId !== undefined) patch.hero_item_id = text(body.heroItemId) || null;
   if (body.published !== undefined) patch.published = body.published ? 1 : 0;
   patch.updated_at = clock();
   const result = await store.update('restaurants', id, patch);
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '), { fields: result.errors });
   return ok({ restaurant: restaurantView(result.row, null), menu: await menuOf(id) });
  }
  async function createCategory(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const name = localized(body.name);
   if (!name) return fail(400, 'invalid-body', 'name: at least one language is required');
   const inserted = await insertRow('categories', {
    id: text(body.id) || store.nextId('cat'), restaurant_id: restaurantId, name_json: name,
    sort: Number.isInteger(body.sort) ? body.sort : 0,
   });
   if (inserted.error) return inserted.error;
   return ok({ category: { id: inserted.row.id, name: inserted.row.name_json, sort: inserted.row.sort } }, 201);
  }
  async function createItem(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const name = localized(body.name);
   if (!name) return fail(400, 'invalid-body', 'name: at least one language is required');
   const categoryId = text(body.categoryId);
   const category = await store.get('categories', categoryId);
   if (!category || category.restaurant_id !== restaurantId) {
    return fail(400, 'invalid-body', 'categoryId: must be a category of this restaurant');
   }
   const price = money(body.priceMinor, 'priceMinor');
   if (!price.ok) return fail(400, 'invalid-body', price.message);
   if (price.value <= 0) return fail(400, 'invalid-body', 'priceMinor: must be greater than zero');
   const focal = body.focal === undefined || body.focal === null ? null : body.focal;
   if (focal && (!Number.isFinite(focal.x) || !Number.isFinite(focal.y) || focal.x < 0 || focal.x > 1 || focal.y < 0 || focal.y > 1)) {
    return fail(400, 'invalid-body', 'focal: x and y must be between 0 and 1');
   }
   const inserted = await insertRow('items', {
    id: text(body.id) || store.nextId('itm'), restaurant_id: restaurantId, category_id: categoryId,
    name_json: name, desc_json: localized(body.desc) || {},
    price_minor: price.value, available: body.available === false ? 0 : 1,
    special: body.special === true ? 1 : 0, photo: text(body.photo),
    focal_x: focal ? focal.x : null, focal_y: focal ? focal.y : null,
    alt_json: localized(body.alt) || {}, allergens_json: Array.isArray(body.allergens) ? body.allergens : [],
    sort: Number.isInteger(body.sort) ? body.sort : 0,
   });
   if (inserted.error) return inserted.error;
   return ok({ item: itemView(inserted.row) }, 201);
  }
  async function patchItem(request, id) {
   const item = await store.get('items', id);
   if (!item) return fail(404, 'not-found', 'No such item.');
   const owned = await ownedRestaurant(request, item.restaurant_id);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const patch = {};
   if (body.name !== undefined) {
    const name = localized(body.name);
    if (!name) return fail(400, 'invalid-body', 'name: at least one language is required');
    patch.name_json = name;
   }
   if (body.desc !== undefined) patch.desc_json = localized(body.desc) || {};
   if (body.priceMinor !== undefined) {
    const price = money(body.priceMinor, 'priceMinor');
    if (!price.ok) return fail(400, 'invalid-body', price.message);
    patch.price_minor = price.value;
   }
   if (body.available !== undefined) patch.available = body.available ? 1 : 0;
   if (body.special !== undefined) patch.special = body.special ? 1 : 0;
   if (body.photo !== undefined) patch.photo = text(body.photo);
   if (body.alt !== undefined) patch.alt_json = localized(body.alt) || {};
   if (body.focal !== undefined) {
    if (body.focal === null) { patch.focal_x = null; patch.focal_y = null; }
    else if (!Number.isFinite(body.focal.x) || !Number.isFinite(body.focal.y) ||
     body.focal.x < 0 || body.focal.x > 1 || body.focal.y < 0 || body.focal.y > 1) {
     return fail(400, 'invalid-body', 'focal: x and y must be between 0 and 1');
    } else { patch.focal_x = body.focal.x; patch.focal_y = body.focal.y; }
   }
   if (body.categoryId !== undefined) {
    const category = await store.get('categories', text(body.categoryId));
    if (!category || category.restaurant_id !== item.restaurant_id) {
     return fail(400, 'invalid-body', 'categoryId: must be a category of this restaurant');
    }
    patch.category_id = category.id;
   }
   const result = await store.update('items', id, patch);
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '), { fields: result.errors });
   return ok({ item: itemView(result.row) });
  }
  async function createOrder(request, restaurantId) {
   const restaurant = await store.get('restaurants', restaurantId);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const body = request.body || {};
   const lines = Array.isArray(body.lines) ? body.lines : [];
   if (!lines.length) return fail(400, 'invalid-body', 'lines: an order needs at least one line');
   const clean = [];
   for (const line of lines) {
    const item = await store.get('items', text(line && line.itemId));
    if (!item || item.restaurant_id !== restaurantId) return fail(400, 'invalid-body', 'lines: unknown item "' + text(line && line.itemId) + '"');
    if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 99) return fail(400, 'invalid-body', 'lines: qty must be 1..99');
    if (!(item.available === 1 || item.available === true)) return fail(409, 'item-unavailable', item.id + ' is not available');
    const unit = Number.isInteger(line.unitMinor) ? line.unitMinor : item.price_minor;
    if (!Number.isInteger(unit) || unit < 0) return fail(400, 'invalid-body', 'lines: unitMinor must be a whole amount');
    clean.push({ itemId: item.id, name: text(line.name) || (item.name_json && (item.name_json.en || Object.values(item.name_json)[0])) || item.id,
     qty: line.qty, unitMinor: unit, lineMinor: unit * line.qty });
   }
   const subtotal = clean.reduce((sum, line) => sum + line.lineMinor, 0);
   const discount = money(body.discountMinor, 'discountMinor');
   if (!discount.ok) return fail(400, 'invalid-body', discount.message);
   if (discount.value > subtotal) return fail(400, 'invalid-body', 'discountMinor: cannot exceed the subtotal');
   const tax = money(body.taxMinor, 'taxMinor');
   const service = money(body.serviceMinor, 'serviceMinor');
   const delivery = money(body.deliveryMinor, 'deliveryMinor');
   for (const result of [tax, service, delivery]) if (!result.ok) return fail(400, 'invalid-body', result.message);
   const total = body.totalMinor === undefined
    ? subtotal - discount.value + tax.value + service.value + delivery.value
    : body.totalMinor;
   if (!Number.isInteger(total) || total < 0) return fail(400, 'invalid-body', 'totalMinor: must be a whole amount, 0 or more');
   const mode = ['dine-in', 'pickup', 'delivery'].indexOf(body.mode) !== -1 ? body.mode : 'dine-in';
   if (mode === 'dine-in' && !text(body.table)) return fail(400, 'invalid-body', 'table: a dine-in order needs a table');
   const nowMs = clock();
   const orderId = store.nextId('ord');
   const inserted = await insertRow('orders', {
    id: orderId, restaurant_id: restaurantId, table_label: text(body.table),
    guest_name: text(body.guest && body.guest.name), guest_phone: text(body.guest && body.guest.phone),
    mode, status: 'new', subtotal_minor: subtotal, discount_minor: discount.value,
    tax_minor: tax.value, service_minor: service.value, delivery_minor: delivery.value,
    total_minor: total, currency: text(body.currency) || restaurant.currency,
    note: text(body.note), created_at: nowMs, updated_at: nowMs,
   });
   if (inserted.error) return inserted.error;
   for (const line of clean) {
    const lineRow = await insertRow('order_lines', {
     id: store.nextId('lin'), order_id: orderId, item_id: line.itemId, name: line.name,
     qty: line.qty, unit_minor: line.unitMinor, line_minor: line.lineMinor,
    });
    if (lineRow.error) return lineRow.error;
   }
   return ok({ order: await orderView(inserted.row) }, 201);
  }
  async function listOrders(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const query = request.query || {};
   const since = numberOrNull(query.sinceMs);
   const rows = await store.all('orders', { restaurant_id: restaurantId })
    .filter((row) => (since === null ? true : row.created_at >= since))
    .sort((a, b) => b.created_at - a.created_at);
   return ok({ count: rows.length, orders: rows.map(orderView) });
  }
  async function patchOrder(request, id) {
   const order = await store.get('orders', id);
   if (!order) return fail(404, 'not-found', 'No such order.');
   const owned = await ownedRestaurant(request, order.restaurant_id);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   if (!ORDER_STATUSES.includes(body.status)) {
    return fail(400, 'invalid-body', 'status: must be one of ' + ORDER_STATUSES.join(', '));
   }
   const result = await store.update('orders', id, { status: body.status, updated_at: clock() });
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   return ok({ order: await orderView(result.row) });
  }
  async function createBooking(request, restaurantId) {
   const restaurant = await store.get('restaurants', restaurantId);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const body = request.body || {};
   if (!text(body.name)) return fail(400, 'invalid-body', 'name: required');
   if (!text(body.phone)) return fail(400, 'invalid-body', 'phone: required');
   if (!Number.isInteger(body.party) || body.party < 1 || body.party > 20) {
    return fail(400, 'invalid-body', 'party: must be 1..20');
   }
   if (!Number.isFinite(body.atMs) || body.atMs <= clock()) return fail(400, 'invalid-body', 'atMs: a future instant is required');
   const inserted = await insertRow('bookings', {
    id: store.nextId('bkg'), restaurant_id: restaurantId, guest_name: text(body.name),
    guest_phone: text(body.phone), party: body.party, at_ms: Math.round(body.atMs),
    status: 'pending', note: text(body.note), created_at: clock(),
   });
   if (inserted.error) return inserted.error;
   return ok({ booking: { id: inserted.row.id, atMs: inserted.row.at_ms, party: inserted.row.party, status: inserted.row.status } }, 201);
  }
  async function patchBooking(request, id) {
   const booking = await store.get('bookings', id);
   if (!booking) return fail(404, 'not-found', 'No such booking.');
   const owned = await ownedRestaurant(request, booking.restaurant_id);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   if (!BOOKING_STATUSES.includes(body.status)) {
    return fail(400, 'invalid-body', 'status: must be one of ' + BOOKING_STATUSES.join(', '));
   }
   const result = await store.update('bookings', id, { status: body.status });
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   return ok({ booking: { id: result.row.id, status: result.row.status } });
  }
  async function listBookings(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = (await store.all('bookings', { restaurant_id: restaurantId })).sort((a, b) => a.at_ms - b.at_ms);
   return ok({ count: rows.length, bookings: rows.map((row) => ({
    id: row.id, name: row.guest_name, phone: row.guest_phone, party: row.party,
    atMs: row.at_ms, status: row.status, note: row.note, createdAt: row.created_at,
   })) });
  }
  async function createService(request, restaurantId) {
   const restaurant = await store.get('restaurants', restaurantId);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const body = request.body || {};
   if (!text(body.table)) return fail(400, 'invalid-body', 'table: required');
   const kind = ['waiter', 'bill', 'water', 'other'].indexOf(body.kind) !== -1 ? body.kind : 'other';
   const nowMs = clock();
   const inserted = await insertRow('service_requests', {
    id: store.nextId('svc'), restaurant_id: restaurantId, table_label: text(body.table),
    kind, status: 'waiting', created_at: nowMs, updated_at: nowMs,
   });
   if (inserted.error) return inserted.error;
   return ok({ request: { id: inserted.row.id, kind: inserted.row.kind, status: inserted.row.status } }, 201);
  }
  async function patchService(request, id) {
   const row = await store.get('service_requests', id);
   if (!row) return fail(404, 'not-found', 'No such request.');
   const owned = await ownedRestaurant(request, row.restaurant_id);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   if (!SERVICE_STATUSES.includes(body.status)) {
    return fail(400, 'invalid-body', 'status: must be one of ' + SERVICE_STATUSES.join(', '));
   }
   const result = await store.update('service_requests', id, { status: body.status, updated_at: clock() });
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   return ok({ request: { id: result.row.id, status: result.row.status } });
  }
  async function listService(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = (await store.all('service_requests', { restaurant_id: restaurantId })).sort((a, b) => b.created_at - a.created_at);
   return ok({ count: rows.length, requests: rows.map((row) => ({
    id: row.id, table: row.table_label, kind: row.kind, status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at,
   })) });
  }
  async function createFeedback(request, restaurantId) {
   const restaurant = await store.get('restaurants', restaurantId);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const body = request.body || {};
   if (!Number.isInteger(body.stars) || body.stars < 1 || body.stars > 5) {
    return fail(400, 'invalid-body', 'stars: must be 1..5');
   }
   const inserted = await insertRow('feedback', {
    id: store.nextId('fbk'), restaurant_id: restaurantId, order_id: text(body.orderId),
    stars: body.stars, comment: text(body.comment), created_at: clock(),
   });
   if (inserted.error) return inserted.error;
   return ok({ feedback: { id: inserted.row.id, stars: inserted.row.stars } }, 201);
  }
  async function listFeedback(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = (await store.all('feedback', { restaurant_id: restaurantId })).sort((a, b) => b.created_at - a.created_at);
   const total = rows.reduce((sum, row) => sum + row.stars, 0);
   return ok({
    count: rows.length,
    average: rows.length ? Math.round((total / rows.length) * 10) / 10 : null,
    feedback: rows.map((row) => ({ id: row.id, orderId: row.order_id, stars: row.stars, comment: row.comment, createdAt: row.created_at })),
   });
  }

  async function route(request) {
   const req = request || {};
   const method = String(req.method || 'GET').toUpperCase();
   const rawPath = String(req.path || '/');
   const [pathname, search] = rawPath.split('?');
   const query = { ...parseQuery(search), ...(req.query || {}) };
   const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
   const normalized = { method, query, body: req.body || {}, headers: req.headers || {} };
   if (parts[0] !== 'api') return fail(404, 'not-found', 'Not an API route.');
   if (parts[1] === 'health' && method === 'GET') return await health();
   if (parts[1] === 'sessions' && method === 'POST') return signIn(normalized);
   if (parts[1] === 'sessions' && method === 'DELETE') return await signOut(normalized);
   if (parts[1] === 'restaurants') {
    if (parts.length === 2 && method === 'GET') return await listRestaurants(normalized);
    if (parts.length === 2 && method === 'POST') return await createRestaurant(normalized);
    const id = parts[2];
    if (parts.length === 3 && method === 'GET') return await getRestaurant(normalized, id);
    if (parts.length === 3 && method === 'PATCH') return await patchRestaurant(normalized, id);
    if (parts.length === 4 && parts[3] === 'categories' && method === 'POST') return await createCategory(normalized, id);
    if (parts.length === 4 && parts[3] === 'items' && method === 'POST') return await createItem(normalized, id);
    if (parts.length === 4 && parts[3] === 'orders' && method === 'POST') return await createOrder(normalized, id);
    if (parts.length === 4 && parts[3] === 'orders' && method === 'GET') return await listOrders(normalized, id);
    if (parts.length === 4 && parts[3] === 'bookings' && method === 'POST') return await createBooking(normalized, id);
    if (parts.length === 4 && parts[3] === 'bookings' && method === 'GET') return await listBookings(normalized, id);
    if (parts.length === 4 && parts[3] === 'service' && method === 'POST') return await createService(normalized, id);
    if (parts.length === 4 && parts[3] === 'service' && method === 'GET') return await listService(normalized, id);
    if (parts.length === 4 && parts[3] === 'feedback' && method === 'POST') return await createFeedback(normalized, id);
    if (parts.length === 4 && parts[3] === 'feedback' && method === 'GET') return await listFeedback(normalized, id);
   }
   if (parts[1] === 'items' && parts.length === 3 && method === 'PATCH') return await patchItem(normalized, parts[2]);
   if (parts[1] === 'orders' && parts.length === 3 && method === 'PATCH') return await patchOrder(normalized, parts[2]);
   if (parts[1] === 'bookings' && parts.length === 3 && method === 'PATCH') return await patchBooking(normalized, parts[2]);
   if (parts[1] === 'service' && parts.length === 3 && method === 'PATCH') return await patchService(normalized, parts[2]);
   return fail(404, 'not-found', 'No route for ' + method + ' ' + pathname);
  }
  // The API is async only where password hashing is; everything else resolves
  // through the same promise so the Worker can await one thing.
  async function handle(request) {
   try {
    return await route(request);
   } catch (error) {
    return fail(500, 'internal', 'The platform hit an unexpected error: ' + (error && error.message ? error.message : String(error)));
   }
  }
  return { handle, route, store, sessionOf, VERSION };
}

const api = { createApi, VERSION, slugify, localized, parseQuery, ORDER_STATUSES, BOOKING_STATUSES, SERVICE_STATUSES };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.MenuPlatformApi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
