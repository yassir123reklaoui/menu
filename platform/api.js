// The platform API skeleton: REST JSON over the store interface, with owner
// sessions and owner-scoped writes. It is a plain function of a request, so
// the same code runs in the Cloudflare Worker (platform/worker.js) and in
// `node --test` against the in-memory store — no network, no clock of its own.
//
// Routes
//   GET    /api/health
//   POST   /api/sessions                       {email, password} -> {token, owner}
//   POST   /api/sessions/refresh               owner -> rotated token, later expiry
//   DELETE /api/sessions                       owner
//   POST   /api/password-reset/request         {email} (token only in local/dev)
//   POST   /api/password-reset/confirm         {token, password} single-use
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
// Round 13 adds:
//   POST   /api/owners                         {name, email, password} -> session
//   PUT    /api/restaurants/:slug/menu         owner: publish the whole menu
//   POST   /api/restaurants/:id/photos         owner: item photo upload (JSON
//                                              data URL or a raw image body)
//   GET    /api/photos/:key                    public: serve a stored photo
//   POST   /api/restaurants/:id/events         public: one funnel event
//   GET    /api/restaurants/:id/analytics      owner: the funnel model
//   POST   /api/guest/sync                     guest account-lite merge
//   GET    /api/guest/:code                    guest account-lite state
//   OPTIONS *                                  CORS preflight
//
// Rules: money is integer minor units; a write names the owner it acts for and
// is refused for anybody else; a body is validated against the schema before
// the store sees it; every response is JSON with a stable error shape.
(function (root) {
 const isNode = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
 const schema = isNode ? require('./schema.js') : root.MenuPlatformSchema;
 const geo = isNode ? require('./geo.js') : root.MenuPlatformGeo;
 const auth = isNode ? require('./auth.js') : root.MenuPlatformAuth;
 const uploadsModule = isNode ? require('./uploads.js') : root.MenuPlatformUploads;
 const funnel = isNode ? require('./funnel.js') : root.MenuPlatformFunnel;
 const guestSync = isNode ? require('./guest-sync.js') : root.MenuPlatformGuestSync;

 const VERSION = '13.0.0';
 const PHOTO_PREFIX = '/api/photos/';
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
 function cuisineList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of value) {
   const name = text(entry);
   if (!name || name.length > 40 || seen.has(name.toLowerCase())) continue;
   seen.add(name.toLowerCase());
   out.push(name);
   if (out.length >= 12) break;
  }
  return out;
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
  // Round 13: photo storage. A caller may pass an adapter (tests, the dev
  // server) or leave it to `uploads`/env; the public base is where a stored
  // key is served from, and defaults to this API's own /api/photos route.
  const uploads = given.uploads || (given.env && typeof given.env === 'object'
   ? uploadsModule.createUploads(given.env, { baseUrl: given.uploadsBaseUrl })
   : uploadsModule.createMemoryUploads({ baseUrl: given.uploadsBaseUrl || PHOTO_PREFIX.replace(/\/$/, '') }));
  // CORS: this API carries bearer tokens, never cookies, so a wildcard origin
  // is safe and lets the static console (another origin) call it.
  const corsOrigin = given.cors === false ? '' : (text(given.corsOrigin) || '*');
  // A reset token is returned in the response ONLY in a local/dev shape:
  // there is no email sender yet, so production must never echo the secret
  // to whoever asked. createApi({env:'local'|'dev'}) or {local:true}.
  const envName = String(given.env || given.environment || '').toLowerCase();
  const exposeResetToken = given.local === true || given.dev === true ||
   given.exposeResetToken === true || envName === 'local' || envName === 'dev' ||
   envName === 'development';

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
  // The refresh route reads the session even when it has expired: that is the
  // only way "refresh on a 401" can mean anything, because the 401 a client
  // meets in normal use is its token running out. A session older than the
  // grace window is dead for good and needs a password.
  const REFRESH_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
  async function sessionOfAny(request) {
   const headers = (request && request.headers) || {};
   const raw = headers.authorization || headers.Authorization || headers['x-session'] || '';
   const token = String(raw).replace(/^Bearer\s+/i, '').trim();
   if (!token) return null;
   const session = await store.first('sessions', { token });
   if (!session) return null;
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
    photo: row.photo || '', cuisines: Array.isArray(row.cuisines_json) ? row.cuisines_json : [], published: row.published === 1 || row.published === true,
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
  async function refreshSession(request) {
   const session = await sessionOfAny(request);
   if (!session) return fail(401, 'unauthenticated', 'Sign in first.');
   if (session.session.expires_at <= clock()) {
    if (session.session.expires_at < clock() - REFRESH_GRACE_MS) {
     return fail(401, 'unauthenticated', 'That session has expired. Sign in again.');
    }
    // Expired inside the grace window: one rotation brings it back, and the
    // old token stops working the moment the new one is stored.
    const record = auth.sessionRecord(session.owner.id, { nowMs: clock() });
    const result = await store.update('sessions', session.session.id, {
     token: record.token, expires_at: record.expiresAt,
    });
    if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
    return ok({
     token: record.token, expiresAt: record.expiresAt, rotated: true, renewed: true,
     owner: auth.publicOwner(session.owner),
    });
   }
   const body = request.body || {};
   // Rotate by default: the old bearer token stops working immediately.
   // {rotate:false} only slides the expiry.
   const refreshed = auth.refreshSession(session.session, {
    nowMs: clock(), rotate: body.rotate !== false,
   });
   if (!refreshed.ok) return fail(401, 'unauthenticated', 'That session has expired. Sign in again.');
   const result = await store.update('sessions', session.session.id, {
    token: refreshed.session.token, expires_at: refreshed.session.expiresAt,
   });
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '), { fields: result.errors });
   return ok({
    token: refreshed.session.token, expiresAt: refreshed.session.expiresAt,
    rotated: refreshed.rotated, owner: auth.publicOwner(session.owner),
   });
  }
  async function requestPasswordReset(request) {
   const body = request.body || {};
   const email = text(body.email).toLowerCase();
   if (!email) return fail(400, 'invalid-body', 'email is required');
   // One generic answer whether or not the email exists: no account oracle.
   const answer = {
    ok: true, delivery: 'none',
    message: 'If that email has an account, a password reset can be completed with a reset token.',
    note: 'No email is sent by this platform yet.',
   };
   const owner = await store.first('owners', { email });
   if (!owner) return ok(answer);
   // A new request supersedes every still-unused token for this owner.
   const prior = await store.all('password_resets', { owner_id: owner.id });
   for (const row of prior) {
    if (row.used_at === null || row.used_at === undefined) {
     await store.update('password_resets', row.id, { used_at: clock() });
    }
   }
   const created = await auth.createResetToken(owner.id, { nowMs: clock() });
   const inserted = await insertRow('password_resets', auth.resetTokenRow(created.record));
   if (inserted.error) return inserted.error;
   if (exposeResetToken) {
    // Local/dev shape only: hand the token back so the flow can be tested
    // end to end without a mailbox. Production never sees this branch.
    return ok({ ...answer, resetToken: created.token, expiresAt: created.record.expiresAt,
     note: 'Local/dev only: no email is sent, so the reset token is returned here.' });
   }
   return ok(answer);
  }
  async function confirmPasswordReset(request) {
   const body = request.body || {};
   const token = typeof body.token === 'string' ? body.token.trim() : '';
   const password = typeof body.password === 'string' ? body.password
    : (typeof body.newPassword === 'string' ? body.newPassword : '');
   if (!token) return fail(400, 'invalid-body', 'token is required');
   // Validate the new password first so a short one does not burn the token.
   const hashed = await auth.createPassword(password);
   if (!hashed.ok) return fail(400, 'invalid-body', 'password: at least 8 characters');
   const row = await store.first('password_resets', { token_hash: await auth.hashToken(token) });
   const record = auth.resetRecordFromRow(row);
   const verified = await auth.verifyResetToken(token, record, clock());
   if (!verified.ok) {
    return fail(400, 'invalid-reset-token', 'That reset token is invalid, expired or already used.');
   }
   // Claim the token before changing anything: single-use even if a later
   // write fails. (No transaction in the store interface; two simultaneous
   // confirms of one token are a known, documented race.)
   const claimed = await store.update('password_resets', record.id,
    { used_at: auth.markResetUsed(record, clock()).usedAt });
   if (!claimed.ok) return fail(400, 'invalid-reset-token', 'That reset token is invalid, expired or already used.');
   const owner = await store.get('owners', record.ownerId);
   if (!owner) return fail(400, 'invalid-reset-token', 'That reset token is invalid, expired or already used.');
   const updated = await store.update('owners', owner.id, {
    password_hash: hashed.record.passwordHash, salt: hashed.record.salt,
    iterations: hashed.record.iterations,
   });
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '), { fields: updated.errors });
   // Every session and every other pending reset for this owner dies here.
   for (const session of await store.all('sessions', { owner_id: owner.id })) {
    await store.remove('sessions', session.id);
   }
   for (const other of await store.all('password_resets', { owner_id: owner.id })) {
    if (other.used_at === null || other.used_at === undefined) {
     await store.update('password_resets', other.id, { used_at: clock() });
    }
   }
   return ok({ ok: true, reset: true, owner: auth.publicOwner(owner) });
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
   // Round 13 review fix: a city chip comes from a restaurant a guest can
   // actually open, so an unpublished restaurant cannot leave an empty chip
   // behind (round 12 listed every row's city).
   const published = (await store.all('restaurants'))
    .filter((row) => row.published === 1 || row.published === true);
   const cities = [...new Set(published.map((row) => row.city))].sort();
   const cuisines = [...new Set(published.flatMap((row) => Array.isArray(row.cuisines_json) ? row.cuisines_json : []))].sort();
   return ok({
    count: rows.length, cities, cuisines,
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
    cuisines_json: cuisineList(body.cuisines),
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
   if (body.cuisines !== undefined) {
    if (!Array.isArray(body.cuisines)) return fail(400, 'invalid-body', 'cuisines: must be an array of names');
    patch.cuisines_json = cuisineList(body.cuisines);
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
    // Round 13 review fix: create refused a zero price but patch accepted it,
    // so a published menu could carry a free dish (and a 0 in analytics).
    if (price.value <= 0) return fail(400, 'invalid-body', 'priceMinor: must be greater than zero');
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
   // Round 13: a guest may name the restaurant by its public slug (that is
   // what the console publishes and what the guest app holds), so the order
   // route resolves either form.
   const restaurant = await restaurantByRef(restaurantId);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const restaurantKey = restaurant.id;
   const body = request.body || {};
   // Idempotent create (round 12): a client order id names the order, so a
   // retried push returns the existing row instead of a second one. The id
   // is checked before line validation — a replay is answered from the
   // stored order even if the retried body drifted.
   const clientOrderId = text(body.id || body.clientOrderId || body.client_order_id);
   if (clientOrderId) {
    if (clientOrderId.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(clientOrderId)) {
     return fail(400, 'invalid-body', 'id: a client order id is 1-80 characters of letters, digits, . _ : -');
    }
    const existing = await store.get('orders', clientOrderId);
    if (existing) {
     if (existing.restaurant_id !== restaurantKey) {
      return fail(409, 'id-conflict', 'That order id already belongs to another restaurant.');
     }
     return ok({ order: await orderView(existing), duplicate: true, idempotent: true });
    }
   }
   const lines = Array.isArray(body.lines) ? body.lines : [];
   if (!lines.length) return fail(400, 'invalid-body', 'lines: an order needs at least one line');
   const clean = [];
   for (const line of lines) {
    const item = await store.get('items', text(line && line.itemId));
    if (!item || item.restaurant_id !== restaurantKey) return fail(400, 'invalid-body', 'lines: unknown item "' + text(line && line.itemId) + '"');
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
   // Round 13 review fix: the total is arithmetic, not a claim. Round 12 took
   // `body.totalMinor` as given, so a client could post a 1-minor order with a
   // 2200-minor line and the owner's analytics and receipts believed it.
   const computed = subtotal - discount.value + tax.value + service.value + delivery.value;
   if (body.totalMinor !== undefined && body.totalMinor !== computed) {
    return fail(400, 'total-mismatch',
     'totalMinor: ' + body.totalMinor + ' does not match the lines (' + computed + ')',
     { expectedMinor: computed });
   }
   const total = computed;
   const mode = ['dine-in', 'pickup', 'delivery'].indexOf(body.mode) !== -1 ? body.mode : 'dine-in';
   if (mode === 'dine-in' && !text(body.table)) return fail(400, 'invalid-body', 'table: a dine-in order needs a table');
   const nowMs = clock();
   const orderId = clientOrderId || store.nextId('ord');
   const inserted = await insertRow('orders', {
    id: orderId, restaurant_id: restaurantKey, table_label: text(body.table),
    guest_name: text(body.guest && body.guest.name), guest_phone: text(body.guest && body.guest.phone),
    mode, status: 'new', subtotal_minor: subtotal, discount_minor: discount.value,
    tax_minor: tax.value, service_minor: service.value, delivery_minor: delivery.value,
    total_minor: total, currency: text(body.currency) || restaurant.currency,
    note: text(body.note), created_at: nowMs, updated_at: nowMs,
   });
   if (inserted.error) {
    // Lost a race against a simultaneous push of the same client id: the
    // other write is the order, answer with it.
    if (clientOrderId) {
     const raced = await store.get('orders', clientOrderId);
     if (raced && raced.restaurant_id === restaurantKey) {
      return ok({ order: await orderView(raced), duplicate: true, idempotent: true });
     }
    }
    return inserted.error;
   }
   let lineIndex = 0;
   for (const line of clean) {
    lineIndex += 1;
    const lineRow = await insertRow('order_lines', {
     id: clientOrderId ? orderId + ':' + lineIndex : store.nextId('lin'),
     order_id: orderId, item_id: line.itemId, name: line.name,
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
   const rows = (await store.all('orders', { restaurant_id: restaurantId }))
    .filter((row) => (since === null ? true : row.created_at >= since))
    .sort((a, b) => b.created_at - a.created_at);
   return ok({ count: rows.length, orders: await Promise.all(rows.map(orderView)) });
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
   const restaurant = await restaurantByRef(restaurantId);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const body = request.body || {};
   if (!text(body.name)) return fail(400, 'invalid-body', 'name: required');
   if (!text(body.phone)) return fail(400, 'invalid-body', 'phone: required');
   if (!Number.isInteger(body.party) || body.party < 1 || body.party > 20) {
    return fail(400, 'invalid-body', 'party: must be 1..20');
   }
   if (!Number.isFinite(body.atMs) || body.atMs <= clock()) return fail(400, 'invalid-body', 'atMs: a future instant is required');
   const inserted = await insertRow('bookings', {
    id: store.nextId('bkg'), restaurant_id: restaurant.id, guest_name: text(body.name),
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
   const restaurant = await restaurantByRef(restaurantId);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const body = request.body || {};
   if (!text(body.table)) return fail(400, 'invalid-body', 'table: required');
   const kind = ['waiter', 'bill', 'water', 'other'].indexOf(body.kind) !== -1 ? body.kind : 'other';
   const nowMs = clock();
   const inserted = await insertRow('service_requests', {
    id: store.nextId('svc'), restaurant_id: restaurant.id, table_label: text(body.table),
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
   const restaurant = await restaurantByRef(restaurantId);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const body = request.body || {};
   if (!Number.isInteger(body.stars) || body.stars < 1 || body.stars > 5) {
    return fail(400, 'invalid-body', 'stars: must be 1..5');
   }
   const inserted = await insertRow('feedback', {
    id: store.nextId('fbk'), restaurant_id: restaurant.id, order_id: text(body.orderId),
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


  // ---- round 13: accounts, publish, uploads, events, guest sync -----------

  function emailProblem(value) {
   const email = text(value).toLowerCase();
   if (email.length < 3 || email.length > 160) return 'email: 3-160 characters';
   if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'email: that is not an address';
   return null;
  }
  // Registration: the console's sign-up. It creates the owner and hands back a
  // session in the same answer, so the next call can publish a menu without a
  // second round trip. The password is hashed before the store sees it and is
  // never echoed; a taken email is a 409, not a silent second account.
  async function register(request) {
   const body = request.body || {};
   const name = text(body.name);
   if (!name || name.length > 80) return fail(400, 'invalid-body', 'name: 1-80 characters');
   const email = text(body.email).toLowerCase();
   const problem = emailProblem(email);
   if (problem) return fail(400, 'invalid-body', problem);
   const hashed = await auth.createPassword(typeof body.password === 'string' ? body.password : '');
   if (!hashed.ok) return fail(400, 'invalid-body', 'password: at least 8 characters');
   if (await store.first('owners', { email })) {
    return fail(409, 'email-taken', 'That email already has an account. Sign in instead.');
   }
   const nowMs = clock();
   const inserted = await insertRow('owners', {
    id: store.nextId('own'), name, email,
    password_hash: hashed.record.passwordHash, salt: hashed.record.salt,
    iterations: hashed.record.iterations,
    role: body.role === 'staff' ? 'staff' : 'owner', created_at: nowMs,
   });
   if (inserted.error) return inserted.error;
   const record = auth.sessionRecord(inserted.row.id, { nowMs });
   const session = await insertRow('sessions', {
    id: record.id, owner_id: inserted.row.id, token: record.token,
    created_at: record.createdAt, expires_at: record.expiresAt,
   });
   if (session.error) return session.error;
   return ok({ token: record.token, expiresAt: record.expiresAt,
    owner: auth.publicOwner(inserted.row), registered: true }, 201);
  }
  // A menu id is namespaced with its restaurant, so two restaurants' menus can
  // both call a category "drinks" and a dish "tagine" without colliding, and
  // the console can republish with its own local ids unchanged.
  function platformId(restaurantId, localId) {
   const id = text(localId);
   if (!id) return '';
   return id.indexOf(restaurantId + ':') === 0 ? id : restaurantId + ':' + id;
  }
  function localIdOf(restaurantId, id) {
   const prefix = restaurantId + ':';
   return text(id).indexOf(prefix) === 0 ? text(id).slice(prefix.length) : text(id);
  }
  async function restaurantByRef(ref) {
   const value = text(ref);
   if (!value) return null;
   const byId = await store.get('restaurants', value);
   if (byId) return byId;
   return await store.first('restaurants', { slug: value.toLowerCase() });
  }
  // Publish: one request carries the whole menu, so a republish is idempotent
  // by construction. The restaurant is upserted by slug (created on the first
  // publish), categories and items are upserted by their namespaced id, and
  // rows the document no longer has are removed — a deleted dish disappears
  // from the guest menu instead of lingering.
  async function publishMenu(request, slugRef) {
   const session = await sessionOf(request);
   if (!session) return fail(401, 'unauthenticated', 'Sign in to publish.');
   if (session.owner.role !== 'owner') return fail(403, 'forbidden', 'A staff account cannot publish a menu.');
   const body = request.body || {};
   const source = body.restaurant && typeof body.restaurant === 'object' ? body.restaurant : {};
   const slug = slugify(text(slugRef) || text(source.slug) || text(source.name && (source.name.en || Object.values(source.name)[0])));
   if (!slug) return fail(400, 'invalid-body', 'slug: could not be derived from the name');
   const nowMs = clock();
   let row = await store.first('restaurants', { slug });
   let restaurantState = 'updated';
   if (row && row.owner_id !== session.owner.id) {
    return fail(403, 'forbidden', 'That address belongs to another owner.');
   }
   const name = localized(source.name) || (row ? row.name_json : null);
   if (!name) return fail(400, 'invalid-body', 'restaurant.name: at least one language is required');
   const city = text(source.city) || (row ? row.city : '');
   if (!city) return fail(400, 'invalid-body', 'restaurant.city: required');
   const lat = source.lat === undefined ? (row ? row.lat : null) : numberOrNull(source.lat);
   const lng = source.lng === undefined ? (row ? row.lng : null) : numberOrNull(source.lng);
   if (!geo.validCoord({ lat, lng })) {
    return fail(400, 'invalid-body', 'restaurant.lat/lng: a point on the map is required');
   }
   const fields = {
    name_json: name, city,
    country: (text(source.country) || (row ? row.country : 'MA')).toUpperCase(),
    lat, lng,
    currency: (text(source.currency) || (row ? row.currency : 'MAD')).toUpperCase(),
    timezone: text(source.timezone) || (row ? row.timezone : 'Africa/Casablanca'),
    whatsapp: text(source.whatsapp).replace(/[^0-9]/g, ''),
    hours_json: source.hours && typeof source.hours === 'object' ? source.hours : (row ? row.hours_json : {}),
    cuisines_json: cuisineList(source.cuisines),
    photo: text(source.photo) || (row ? row.photo : ''),
    published: source.published === false ? 0 : 1,
    updated_at: nowMs,
   };
   if (!row) {
    const inserted = await insertRow('restaurants', {
     id: store.nextId('rst'), owner_id: session.owner.id, slug,
     ...fields, hero_item_id: null, created_at: nowMs,
    });
    if (inserted.error) return inserted.error;
    row = inserted.row;
    restaurantState = 'created';
   } else {
    const updated = await store.update('restaurants', row.id, fields);
    if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '), { fields: updated.errors });
    row = updated.row;
   }
   const restaurantId = row.id;
   // Categories first (items point at them), then items.
   const categoryRows = Array.isArray(body.categories) ? body.categories : null;
   const itemRows = Array.isArray(body.items) ? body.items : null;
   const categoryCounts = { created: 0, updated: 0, removed: 0 };
   const itemCounts = { created: 0, updated: 0, removed: 0 };
   const keptCategories = new Set();
   if (categoryRows) {
    for (const entry of categoryRows) {
     if (!entry || typeof entry !== 'object') continue;
     const localId = text(entry.id) || slugify(entry.name && (entry.name.en || Object.values(entry.name)[0]));
     const id = platformId(restaurantId, localId);
     if (!id) continue;
     const categoryName = localized(entry.name);
     if (!categoryName) return fail(400, 'invalid-body', 'categories: every category needs a name');
     const sort = Number.isInteger(entry.sort) ? entry.sort : 0;
     const existing = await store.get('categories', id);
     if (existing) {
      const updated = await store.update('categories', id, { name_json: categoryName, sort });
      if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
      categoryCounts.updated += 1;
     } else {
      const inserted = await insertRow('categories', { id, restaurant_id: restaurantId, name_json: categoryName, sort });
      if (inserted.error) return inserted.error;
      categoryCounts.created += 1;
     }
     keptCategories.add(id);
    }
    for (const existing of await store.all('categories', { restaurant_id: restaurantId })) {
     if (keptCategories.has(existing.id)) continue;
     await store.remove('categories', existing.id);
     categoryCounts.removed += 1;
    }
   }
   const keptItems = new Set();
   if (itemRows) {
    for (const entry of itemRows) {
     if (!entry || typeof entry !== 'object') continue;
     const localId = text(entry.id) || slugify(entry.name && (entry.name.en || Object.values(entry.name)[0]));
     const id = platformId(restaurantId, localId);
     if (!id) continue;
     const itemName = localized(entry.name);
     if (!itemName) return fail(400, 'invalid-body', 'items: every item needs a name');
     const categoryId = platformId(restaurantId, text(entry.categoryId));
     const category = categoryId ? await store.get('categories', categoryId) : null;
     if (!category || category.restaurant_id !== restaurantId) {
      return fail(400, 'invalid-body', 'items: categoryId "' + text(entry.categoryId) + '" is not a category of this restaurant');
     }
     const price = money(entry.priceMinor, 'priceMinor');
     if (!price.ok) return fail(400, 'invalid-body', price.message);
     if (price.value <= 0) return fail(400, 'invalid-body', 'items: priceMinor must be greater than zero');
     const focal = entry.focal === undefined || entry.focal === null ? null : entry.focal;
     if (focal && (!Number.isFinite(focal.x) || !Number.isFinite(focal.y) ||
      focal.x < 0 || focal.x > 1 || focal.y < 0 || focal.y > 1)) {
      return fail(400, 'invalid-body', 'items: focal x and y must be between 0 and 1');
     }
     const patch = {
      category_id: categoryId, name_json: itemName, desc_json: localized(entry.desc) || {},
      price_minor: price.value, available: entry.available === false ? 0 : 1,
      special: entry.special === true ? 1 : 0, photo: text(entry.photo),
      focal_x: focal ? focal.x : null, focal_y: focal ? focal.y : null,
      alt_json: localized(entry.alt) || {},
      allergens_json: Array.isArray(entry.allergens) ? entry.allergens : [],
      sort: Number.isInteger(entry.sort) ? entry.sort : 0,
     };
     const existing = await store.get('items', id);
     if (existing) {
      const updated = await store.update('items', id, patch);
      if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
      itemCounts.updated += 1;
     } else {
      const inserted = await insertRow('items', { id, restaurant_id: restaurantId, ...patch });
      if (inserted.error) return inserted.error;
      itemCounts.created += 1;
     }
     keptItems.add(id);
    }
    for (const existing of await store.all('items', { restaurant_id: restaurantId })) {
     if (keptItems.has(existing.id)) continue;
     await store.remove('items', existing.id);
     itemCounts.removed += 1;
    }
   }
   // The hero dish is published as a local id; store it namespaced so the
   // guest can find it in the server menu.
   if (source.heroItemId !== undefined) {
    const wanted = text(source.heroItemId);
    const heroId = wanted ? platformId(restaurantId, wanted) : null;
    const heroExists = heroId ? await store.get('items', heroId) : null;
    const patched = await store.update('restaurants', restaurantId, {
     hero_item_id: heroExists ? heroId : null, updated_at: nowMs,
    });
    if (patched.ok) row = patched.row;
   }
   return ok({
    restaurant: restaurantView(row, null), menu: await menuOf(restaurantId),
    published: {
     restaurant: restaurantState, slug,
     categories: categoryCounts, items: itemCounts,
     atMs: nowMs,
    },
   });
  }
  function base64Bytes(base64) {
   const clean = String(base64 || '').replace(/\s+/g, '');
   if (!clean) return new Uint8Array(0);
   if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(clean, 'base64'));
   if (typeof atob === 'function') {
    const binary = atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
   }
   return new Uint8Array(0);
  }
  // The stored URL is absolute when the request names its host, so the same
  // menu document shows its photos from any origin (and passes the https
  // check in photos.js); without a host it stays root-relative, which the
  // validator now accepts too.
  function originOf(request) {
   const headers = (request && request.headers) || {};
   const host = text(headers.host || headers['x-forwarded-host']);
   if (!host) return '';
   const proto = text(headers['x-forwarded-proto']) || 'https';
   return proto + '://' + host;
  }
  function absolutePhotoUrl(url, request) {
   const value = text(url);
   if (!value || /^https?:/i.test(value)) return value;
   const origin = originOf(request);
   if (!origin) return value;
   return origin + (value.charAt(0) === '/' ? value : '/' + value);
  }
  function dataUrlParts(value) {
   const raw = text(value);
   const match = raw.match(/^data:([^;,]+)(;base64)?,(.*)$/s);
   if (!match) return null;
   return { contentType: match[1], base64: match[3], isBase64: !!match[2] };
  }
  // Photo upload: the console's downscaled image arrives as a data URL (or as
  // a raw body from a native client). The adapter decides type and size, and
  // nothing is written on a refusal. The stored URL goes back into the item in
  // the same call, so the console has one step, not two.
  async function uploadItemPhoto(request, restaurantRef) {
   const restaurant = await restaurantByRef(restaurantRef);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const owned = await ownedRestaurant(request, restaurant.id);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body)
    && !(request.body instanceof Uint8Array) && !(typeof ArrayBuffer !== 'undefined' && request.body instanceof ArrayBuffer)
    ? request.body : {};
   const query = request.query || {};
   const headers = request.headers || {};
   const itemId = text(body.itemId || query.itemId);
   const item = itemId ? await store.get('items', itemId) : null;
   if (!item || item.restaurant_id !== restaurant.id) {
    return fail(400, 'invalid-body', 'itemId: name an item of this restaurant');
   }
   const parsed = dataUrlParts(body.dataUrl);
   const contentType = text(body.contentType) || (parsed && parsed.contentType)
    || text(headers['content-type']) || '';
   const data = parsed ? base64Bytes(parsed.base64)
    : (body.data !== undefined ? body.data : (request.rawBody !== undefined ? request.rawBody : request.body));
   const declared = Number.isInteger(body.byteLength) ? body.byteLength : undefined;
   const ready = await uploads.put({
    prefix: restaurant.id + '/items',
    id: localIdOf(restaurant.id, item.id),
    contentType, data, byteLength: declared,
   });
   if (!ready.ok) {
    const status = ready.code === 'too-large' ? 413 : (ready.code === 'bad-type' ? 415 : 400);
    return fail(status, ready.code === 'too-large' ? 'too-large' : ready.code,
     ready.message, ready.maxBytes ? { maxBytes: ready.maxBytes, byteLength: ready.byteLength } : null);
   }
   const previous = text(item.photo);
   const storedUrl = absolutePhotoUrl(ready.url, request);
   const patched = await store.update('items', item.id, { photo: storedUrl });
   if (!patched.ok) return fail(400, 'invalid-row', patched.errors.join('; '));
   // Replacing a photo leaves the old object behind. When the old URL is one
   // of ours (same base, same prefix) it is removed here and reported; a photo
   // the console still holds as a local data URI is not ours to delete.
   let removedKey = null;
   // The old object is ours to delete when the stored URL points at this
   // platform's photo route, whatever origin it was written under.
   let oldKey = '';
   const photoPath = previous.indexOf('/api/photos/') !== -1
    ? previous.slice(previous.indexOf('/api/photos/') + '/api/photos/'.length) : '';
   const base = String(uploads.baseUrl || '').replace(/\/+$/, '');
   if (photoPath) oldKey = decodeURIComponent(photoPath);
   else if (previous && base && previous.indexOf(base + '/') === 0) {
    oldKey = decodeURIComponent(previous.slice(base.length + 1));
   }
   if (oldKey && oldKey !== ready.key && typeof uploads.remove === 'function') {
    const removed = await uploads.remove(oldKey);
    if (removed) removedKey = oldKey;
   }
   return ok({
    photo: { url: storedUrl, key: ready.key, contentType: ready.contentType, byteLength: ready.byteLength },
    item: itemView(patched.row),
    // A stable key means a re-upload of the same item overwrites its own
    // object in place (no orphan); a different key removes the old object.
    replaced: !!previous, sameKey: !!previous && previous === storedUrl, removedKey,
   }, 201);
  }
  // Serving: a stored key comes back with its content type and an immutable
  // cache header. The key is the whole path after /api/photos/, so a nested
  // prefix (restaurant/items/file.webp) survives.
  async function servePhoto(request, key) {
   const wanted = decodeURIComponent(String(key || '')).replace(/^\/+/, '');
   if (!wanted) return fail(404, 'not-found', 'No photo key.');
   if (typeof uploads.get !== 'function') return fail(404, 'not-found', 'This platform has no photo store.');
   const found = await uploads.get(wanted);
   if (!found) return fail(404, 'not-found', 'No photo at that key.');
   const payload = found.object !== undefined ? found.object : found.data;
   return {
    status: 200, body: payload, binary: true,
    headers: {
     'content-type': found.contentType || 'application/octet-stream',
     'cache-control': 'public, max-age=31536000, immutable',
    },
   };
  }
  // One funnel event. The phone is hashed here and only the hash is stored, so
  // no analytics row can carry a phone number; `source` says whether the row
  // came from the device's own log or from the server.
  async function createEvent(request, restaurantRef) {
   const restaurant = await restaurantByRef(restaurantRef);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const body = request.body || {};
   const type = text(body.type);
   if (funnel.TYPES.indexOf(type) === -1) {
    return fail(400, 'invalid-body', 'type: must be one of ' + funnel.TYPES.join(', '));
   }
   const deviceId = text(body.deviceId);
   if (deviceId.length < 4 || deviceId.length > 64) {
    return fail(400, 'invalid-body', 'deviceId: 4-64 characters');
   }
   const nowMs = clock();
   const atMs = Number.isFinite(body.atMs) ? Math.round(body.atMs) : nowMs;
   if (atMs > nowMs + 5 * 60 * 1000 || atMs < nowMs - 400 * 24 * 60 * 60 * 1000) {
    return fail(400, 'invalid-body', 'atMs: within the last 400 days and no more than 5 minutes ahead');
   }
   const id = text(body.id) || store.nextId('evt');
   if (id.length > 80) return fail(400, 'invalid-body', 'id: 80 characters or fewer');
   const existing = await store.get('events', id);
   if (existing) {
    if (existing.restaurant_id !== restaurant.id) {
     return fail(409, 'id-conflict', 'That event id already belongs to another restaurant.');
    }
    return ok({ event: eventView(existing), duplicate: true }, 200);
   }
   const phone = text(body.phone);
   let phoneHash = text(body.phoneHash).toLowerCase();
   if (phone) phoneHash = await auth.hashToken(funnel.phoneHashInput(phone, restaurant.id));
   if (phoneHash && !/^[a-f0-9]{16,64}$/.test(phoneHash)) {
    return fail(400, 'invalid-body', 'phoneHash: 16-64 hex characters');
   }
   const inserted = await insertRow('events', {
    id, restaurant_id: restaurant.id, type,
    source: text(body.source) === 'device' ? 'device' : 'api',
    device_id: deviceId, phone_hash: phoneHash || null,
    cuisine: text(body.cuisine).toLowerCase().slice(0, 40) || null,
    daypart: text(body.daypart).slice(0, 40) || null,
    order_id: text(body.orderId).slice(0, 80) || null,
    at_ms: atMs, created_at: nowMs,
   });
   if (inserted.error) return inserted.error;
   return ok({ event: eventView(inserted.row) }, 201);
  }
  function eventView(row) {
   return {
    id: row.id, type: row.type, source: row.source, deviceId: row.device_id,
    phoneHash: row.phone_hash || null, cuisine: row.cuisine || null,
    daypart: row.daypart || null, orderId: row.order_id || null, atMs: row.at_ms,
   };
  }
  // Owner analytics v2: the funnel over the API's own rows. Orders are read
  // from the orders table (an order is a fact, not a beacon) and every other
  // signal from the events table, so nothing is counted twice.
  async function restaurantAnalytics(request, restaurantRef) {
   const restaurant = await restaurantByRef(restaurantRef);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const owned = await ownedRestaurant(request, restaurant.id);
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const query = request.query || {};
   const days = numberOrNull(query.days);
   const wantedDays = days === 30 || days === 90 ? days : 7;
   const nowMs = clock();
   const since = nowMs - (wantedDays + 1) * 24 * 60 * 60 * 1000;
   const events = [];
   for (const row of await store.all('events', { restaurant_id: restaurant.id })) {
    if (row.at_ms < since || row.type === 'order') continue;
    events.push(eventView(row));
   }
   const orderEvents = [];
   for (const order of await store.all('orders', { restaurant_id: restaurant.id })) {
    if (order.created_at < since) continue;
    const hash = order.guest_phone
     ? await auth.hashToken(funnel.phoneHashInput(order.guest_phone, restaurant.id)) : '';
    orderEvents.push({
     id: 'order:' + order.id, type: 'order', atMs: order.created_at, source: 'api',
     deviceId: 'server', phoneHash: hash, cuisine: '', daypart: '',
     orderId: order.id,
    });
   }
   const model = funnel.build({
    events: events.concat(orderEvents), days: wantedDays, nowMs, tz: restaurant.timezone,
   });
   return ok({
    restaurantId: restaurant.id, analytics: model,
    // The raw rows travel too, so the console can build one funnel over the
    // API's rows and its own device log without a second round trip.
    events: events.concat(orderEvents).map((event) => ({
     id: event.id, type: event.type, atMs: event.atMs, source: event.source,
     deviceId: event.deviceId, phoneHash: event.phoneHash || '',
     cuisine: event.cuisine || '', daypart: event.daypart || '', orderId: event.orderId || '',
    })),
    note: 'API rows only: this device\u2019s own log is counted separately in the console.',
   });
  }
  // Guest account-lite: one device-link code names one guest's small state.
  // Only the code's SHA-256 is stored; the code itself is shown once, to the
  // guest who asked for it.
  async function guestCodeHash(code) {
   return await auth.hashToken('menu.guest-code:' + code);
  }
  async function guestSyncRequest(request) {
   const body = request.body || {};
   const supplied = guestSync.normaliseCode(body.code);
   if (text(body.code) && !supplied) {
    return fail(400, 'invalid-code', 'code: 4-32 letters and digits (no 0, O, 1, I or L)');
   }
   const state = guestSync.cleanState(body.state);
   const nowMs = clock();
   let row = null;
   if (supplied) {
    row = await store.first('guest_profiles', { code_hash: await guestCodeHash(supplied) });
    if (!row) return fail(404, 'unknown-code', 'That device-link code does not exist. Check it, or start a new one.');
   }
   const code = supplied || guestSync.randomCode();
   if (!code) return fail(500, 'internal', 'No crypto source available to mint a device-link code.');
   const merged = guestSync.merge(state, row ? row.data_json : null);
   const data = { ...merged.state, updatedAt: Math.max(merged.state.updatedAt, nowMs) };
   if (row) {
    const updated = await store.update('guest_profiles', row.id, { data_json: data, updated_at: nowMs });
    if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   } else {
    const inserted = await insertRow('guest_profiles', {
     id: store.nextId('gst'), code_hash: await guestCodeHash(code),
     data_json: data, created_at: nowMs, updated_at: nowMs,
    });
    if (inserted.error) return inserted.error;
   }
   return ok({ code, state: data, counts: merged.counts, created: !row }, row ? 200 : 201);
  }
  async function guestState(request, rawCode) {
   const code = guestSync.normaliseCode(rawCode);
   if (!code) return fail(400, 'invalid-code', 'code: 4-32 letters and digits');
   const row = await store.first('guest_profiles', { code_hash: await guestCodeHash(code) });
   if (!row) return fail(404, 'unknown-code', 'That device-link code does not exist.');
   return ok({ code, state: guestSync.cleanState(row.data_json), updatedAt: row.updated_at });
  }

  async function route(request) {
   const req = request || {};
   const method = String(req.method || 'GET').toUpperCase();
   const rawPath = String(req.path || '/');
   const [pathname, search] = rawPath.split('?');
   const query = { ...parseQuery(search), ...(req.query || {}) };
   const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
   const normalized = { method, query, body: req.body || {}, headers: req.headers || {} };
   if (method === 'OPTIONS') return { status: 204, body: null };
   if (parts[0] !== 'api') return fail(404, 'not-found', 'Not an API route.');
   if (parts[1] === 'health' && method === 'GET') return await health();
   if (parts[1] === 'owners' && parts.length === 2 && method === 'POST') return await register(normalized);
   if (parts[1] === 'photos' && method === 'GET') {
    return await servePhoto(normalized, pathname.slice('/api/photos/'.length));
   }
   if (parts[1] === 'guest' && (parts.length === 2 || (parts.length === 3 && parts[2] === 'sync')) && method === 'POST') {
    return await guestSyncRequest(normalized);
   }
   if (parts[1] === 'guest' && parts.length === 3 && method === 'GET') return await guestState(normalized, parts[2]);
   if (parts[1] === 'sessions' && parts.length === 2 && method === 'POST') return signIn(normalized);
   if (parts[1] === 'sessions' && parts.length === 3 && parts[2] === 'refresh' && method === 'POST') {
    return await refreshSession(normalized);
   }
   if (parts[1] === 'password-reset' && parts.length === 3 && parts[2] === 'request' && method === 'POST') {
    return await requestPasswordReset(normalized);
   }
   if (parts[1] === 'password-reset' && parts.length === 3 && parts[2] === 'confirm' && method === 'POST') {
    return await confirmPasswordReset(normalized);
   }
   if (parts[1] === 'sessions' && parts.length === 2 && method === 'DELETE') return await signOut(normalized);
   if (parts[1] === 'restaurants') {
    if (parts.length === 2 && method === 'GET') return await listRestaurants(normalized);
    if (parts.length === 2 && method === 'POST') return await createRestaurant(normalized);
    const id = parts[2];
    if (parts.length === 3 && method === 'GET') return await getRestaurant(normalized, id);
    if (parts.length === 3 && method === 'PATCH') return await patchRestaurant(normalized, id);
    if (parts.length === 4 && parts[3] === 'menu' && method === 'PUT') return await publishMenu(normalized, id);
    if (parts.length === 4 && parts[3] === 'photos' && method === 'POST') return await uploadItemPhoto(normalized, id);
    if (parts.length === 4 && parts[3] === 'events' && method === 'POST') return await createEvent(normalized, id);
    if (parts.length === 4 && parts[3] === 'analytics' && method === 'GET') return await restaurantAnalytics(normalized, id);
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
  function withCors(result) {
   if (!corsOrigin) return result;
   const headers = {
    'access-control-allow-origin': corsOrigin,
    'access-control-allow-headers': 'authorization, content-type, x-session',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'access-control-max-age': '86400',
    vary: 'origin',
    ...(result.headers || {}),
   };
   return { ...result, headers };
  }
  async function handle(request) {
   try {
    return withCors(await route(request));
   } catch (error) {
    return withCors(fail(500, 'internal', 'The platform hit an unexpected error: ' + (error && error.message ? error.message : String(error))));
   }
  }
  return { handle, route, store, sessionOf, uploads, VERSION };
}

const api = { createApi, VERSION, slugify, localized, parseQuery, ORDER_STATUSES, BOOKING_STATUSES, SERVICE_STATUSES };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.MenuPlatformApi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
