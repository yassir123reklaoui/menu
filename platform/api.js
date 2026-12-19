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
// Round 14 adds:
//   POST   /api/restaurants/:id/staff/invites  owner: invite manager|kitchen
//   GET    /api/restaurants/:id/staff          owner: members + invites
//   DELETE /api/restaurants/:id/staff/invites/:inviteId   owner: revoke
//   DELETE /api/restaurants/:id/staff/members/:memberId   owner: revoke
//   POST   /api/staff/invites/accept           {token,name?,password} -> scoped session
//   GET    /api/restaurants/:id/audit?action&actor&limit  owner|manager (last 50)
//   DELETE /api/restaurants/:id                owner only
//   GET    /api/restaurants/:id/menu/versions  owner|manager: immutable versions
//   POST   /api/restaurants/:id/menu/versions/:versionId/rollback  owner
//   POST   /api/restaurants/:id/menu/rollback  owner {versionId} (alias)
//   GET|POST /api/restaurants/:id/menu/diff    working vs published, per dish
//   GET    /api/restaurants/:id/menu/versions/:from/diff/:to  per-dish diff
//   POST   .../menu/versions/:id/dishes/:itemId/roll-forward  one dish live
//   GET    /api/restaurants/:id/kitchen/analytics  throughput + weekly digest
//   GET    /api/orders/:id                     public tracking (status+history)
//   GET    /api/restaurants/:id/photos/storage owner|manager: bytes + unused
//   POST   /api/restaurants/:id/photos/cleanup owner|manager {keys?}
//   POST   /api/guest/share {code}             read-only saved-list link
//   GET    /api/guest/share/:token             the shared list
//   POST   /api/guest/share/:token/save-all    {code?} save the whole list
//   GET    /api/guest/:code/export             everything held for the code
//   DELETE /api/guest/:code {confirm:true}     delete the profile (then 404)
//
// Round 16 adds:
//   POST   /api/push/subscriptions             register a web-push subscription
//   GET    /api/push/vapid-public-key          the deployment's VAPID public key
//   POST   /api/restaurants/:id/notifications/retry-due   retry queue pass
//   GET    /api/restaurants/:id/notifications/delivery-log owner delivery log
//   GET|PUT /api/restaurants/:id/notification-preferences prefs + quiet hours
//   GET    /api/restaurants/:id/kitchen        prep board, stations, capacity
//   POST   /api/restaurants/:id/kitchen/estimate guest queue quote (public)
//   POST|GET /api/restaurants/:id/menu/rollouts staged publish (two approvals)
//   POST   .../menu/rollouts/:id/approve|comment|start|promote|rollback|evaluate
//   GET    /api/restaurants/:id/menu/exposures who saw which version
//   GET    /api/guest/:code/export-file        portable JSON export file
//   POST   /api/guest/:code/import             import it on another device
//   GET|PUT /api/guest/:code/consent           granular consent + prefs
//   GET    /api/guest/:code/audit              what the platform holds
//   POST   /api/guest/retention/run            warn/delete inactive profiles
// Round 20 adds:
//   POST   /api/restaurants/:id/kitchen/digest-delivery/run  owner digest send
//   POST   .../menu/dish-schedules/:id/approve  approve a held dish change
//   PATCH restaurant: staffingRoster, digestDelivery
// Roles are enforced here, not only in the UI: kitchen = queue + order
// status, manager = + menu edit, owner = + publish/delete/staff/rollback.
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
 const orderSync = isNode ? require('./order-sync.js') : root.MenuPlatformOrderSync;
 const mailModule = isNode ? require('./mail.js') : root.MenuPlatformMail;
 const throttleModule = isNode ? require('./throttle.js') : root.MenuPlatformThrottle;
 const notifyModule = isNode ? require('./notify.js') : root.MenuPlatformNotify;
 const slaModule = isNode ? require('./sla.js') : root.MenuPlatformSla;
 const imageModule = isNode ? require('./image.js') : root.MenuPlatformImage;
 const pushModule = isNode ? require('./push.js') : root.MenuPlatformPush;
 const rolloutModule = isNode ? require('./rollout.js') : root.MenuPlatformRollout;
 const kitchenOps = isNode ? require('./kitchen-ops.js') : root.MenuPlatformKitchenOps;
 const guestPortability = isNode ? require('./guest-portability.js') : root.MenuPlatformGuestPortability;
 const kitchenAnalytics = isNode ? require('./kitchen-analytics.js') : root.MenuPlatformKitchenAnalytics;
 // Round 19: the live board's polling rule and the dish history/schedule maths.
 const liveBoard = isNode ? require('./live-board.js') : root.MenuLiveBoard;
 const dishHistory = isNode ? require('./dish-history.js') : root.MenuDishHistory;
 const round20 = isNode ? require('./round20.js') : root.MenuRound20;
 const round22 = isNode ? require('./round22.js') : root.MenuRound22;

 const VERSION = '25.1.0';
 const PHOTO_PREFIX = '/api/photos/';
 const ORDER_STATUSES = ['new', 'preparing', 'ready', 'done', 'cancelled'];
 const ORDER_TRANSITIONS = orderSync && orderSync.ORDER_TRANSITIONS ? orderSync.ORDER_TRANSITIONS : {
  new: ['preparing', 'cancelled'], preparing: ['ready', 'cancelled'], ready: ['done'], done: [], cancelled: [],
 };
 const PHOTO_VARIANTS = ['thumb320', 'card640', 'hero1280'];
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
  // Round 15: outbound mail and notifications go through seams. A caller (or
  // the Worker) may inject a transport; without one the seam records what it
  // would have sent and reports delivery:'none', which is also what keeps the
  // invite/reset token printable in the local/dev shape.
  const mailer = given.mailer || mailModule.createMailerFromEnv(given.env, { now: clock });
  const notifier = given.notifier || notifyModule.createNotifier({ now: clock, deliver: given.deliverNotification });
  // Round 16: real web-push transport. VAPID keys come from the environment
  // (never the repo); without them the transport reports delivery:'none'
  // honestly and the notifier seam / WhatsApp link remain the fallback.
  const pushTransport = given.pushTransport || (pushModule
   ? pushModule.createPushTransport({
     env: given.env && typeof given.env === 'object' ? given.env : {},
     fetch: given.fetch, now: clock, random: given.random })
   : null);
  // A reset token is returned in the response ONLY in a local/dev shape:
  // there is no email sender yet, so production must never echo the secret
  // to whoever asked. createApi({env:'local'|'dev'}) or {local:true}.
  const envName = String(given.env || given.environment || '').toLowerCase();
  const exposeResetToken = given.local === true || given.dev === true ||
   given.exposeResetToken === true || envName === 'local' || envName === 'dev' ||
   envName === 'development';

  // A session row carries the token's SHA-256, never the token: this is the
  // one place a presented bearer value is turned back into a row (round 15).
  function bearerOf(request) {
   const headers = (request && request.headers) || {};
   const raw = headers.authorization || headers.Authorization || headers['x-session'] || '';
   return String(raw).replace(/^Bearer\s+/i, '').trim();
  }
  async function sessionOf(request) {
   const token = bearerOf(request);
   if (!token) return null;
   const session = await store.first('sessions', { token_hash: await auth.hashToken(token) });
   if (!session) return null;
   if (session.expires_at <= clock()) return null;
   const owner = await store.get('owners', session.owner_id);
   if (!owner) return null;
   return { session, owner, role: session.role || owner.role,
    restaurantId: session.restaurant_id || null, scoped: !!session.restaurant_id };
  }
  // The refresh route reads the session even when it has expired: that is the
  // only way "refresh on a 401" can mean anything, because the 401 a client
  // meets in normal use is its token running out. A session older than the
  // grace window is dead for good and needs a password.
  const REFRESH_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
  async function sessionOfAny(request) {
   const token = bearerOf(request);
   if (!token) return null;
   const session = await store.first('sessions', { token_hash: await auth.hashToken(token) });
   if (!session) return null;
   const owner = await store.get('owners', session.owner_id);
   if (!owner) return null;
   return { session, owner, role: session.role || owner.role,
    restaurantId: session.restaurant_id || null, scoped: !!session.restaurant_id };
  }
  async function membershipOf(restaurantId, ownerId) {
   const rows = await store.all('staff_memberships', { restaurant_id: restaurantId, owner_id: ownerId });
   return rows.find((row) => !row.revoked_at) || null;
  }
  async function membershipsOf(ownerId) {
   return (await store.all('staff_memberships', { owner_id: ownerId })).filter((row) => !row.revoked_at);
  }
  // accessRestaurant(request, ref, capability): the one gate every
  // restaurant-scoped route goes through. A scoped session only ever acts
  // on its own restaurant with its scoped role (verified against the live
  // membership, so revoking a member kills the session's power at once);
  // an unscoped session acts as owner of its own restaurants and as the
  // membership role everywhere else.
  async function accessRestaurant(request, ref, capability) {
   const session = await sessionOf(request);
   if (!session) return { status: 401, code: 'unauthenticated', message: 'Sign in to write.' };
   const restaurant = await restaurantByRef(ref);
   if (!restaurant) return { status: 404, code: 'not-found', message: 'No such restaurant.' };
   let role = null; let member = null;
   if (session.scoped) {
    if (session.restaurantId !== restaurant.id) {
     return { status: 403, code: 'forbidden', message: 'This session is scoped to another restaurant.' };
    }
    role = session.role;
    if (role === 'owner') {
     if (restaurant.owner_id !== session.owner.id) return { status: 403, code: 'forbidden', message: 'This restaurant belongs to another owner.' };
    } else {
     member = await membershipOf(restaurant.id, session.owner.id);
     if (!member || member.role !== role) {
      return { status: 403, code: 'forbidden', message: 'That staff access has been revoked.' };
     }
    }
   } else if (restaurant.owner_id === session.owner.id) {
    role = 'owner';
   } else {
    member = await membershipOf(restaurant.id, session.owner.id);
    if (!member) return { status: 403, code: 'forbidden', message: 'This restaurant belongs to another owner.' };
    role = member.role;
   }
   if (capability === 'owner-only' && role !== 'owner') {
    return { status: 403, code: 'forbidden', message: 'Only the owner can do that (your role: ' + role + ').' };
   }
   if (capability && capability !== 'owner-only' && capability !== 'any-member' && !auth.can(role, capability)) {
    return { status: 403, code: 'forbidden', message: 'A ' + role + ' account cannot do that.' };
   }
   return { session, restaurant, role, member };
  }
  function actorOf(access) {
   if (!access) return { id: 'guest', email: '', role: 'guest' };
   if (access.session && access.owner === undefined && access.session.owner) {
    return { id: access.session.owner.id, email: access.session.owner.email, role: access.role || access.session.role };
   }
   if (access.owner) return { id: access.owner.id, email: access.owner.email, role: access.role || access.owner.role };
   if (access.id !== undefined) return access;
   return { id: 'guest', email: '', role: 'guest' };
  }
  function cleanDetail(value, depth) {
   if (!value || typeof value !== 'object' || (depth || 0) > 3) return value;
   if (Array.isArray(value)) return value.slice(0, 50).map((entry) => cleanDetail(entry, (depth || 0) + 1));
   const out = {};
   for (const [key, entry] of Object.entries(value)) {
    if (/password|token|secret|salt|hash|phone|code/i.test(key)) continue;
    out[key] = cleanDetail(entry, (depth || 0) + 1);
   }
   return out;
  }
  // One audit row per successful write, written only after the write lands
  // (a refused write records nothing). Detail is allowlist-sanitised: no
  // password, token, code or phone can ride along.
  async function audit(access, restaurantId, action, targetType, targetId, detail) {
   try {
    const actor = actorOf(access);
    await store.insert('audit_log', {
     id: store.nextId('aud'), restaurant_id: restaurantId || null,
     actor_id: actor.id || '', actor_email: actor.email || '',
     action, target_type: targetType || '', target_id: targetId || '',
     detail_json: cleanDetail({ ...(detail || {}), actorRole: actor.role || '' }),
     created_at: clock(),
    });
   } catch (error) { /* the write already succeeded; audit must not undo it */ }
  }
  async function ownedRestaurant(request, id, capability) {
   return accessRestaurant(request, id, capability || 'owner-only');
  }
  function restaurantView(row, origin, opts) {
   const member = !!(opts && opts.member);
   if (!row) return null;
   const name = row.name_json || {};
   const distanceKm = origin && geo.validCoord(origin) ? geo.haversineKm(origin, row) : null;
   return {
    id: row.id, slug: row.slug, name, city: row.city, country: row.country,
    lat: row.lat, lng: row.lng, currency: row.currency, timezone: row.timezone,
    whatsapp: row.whatsapp, hours: row.hours_json || {}, heroItemId: row.hero_item_id || '',
    photo: row.photo || '', cuisines: Array.isArray(row.cuisines_json) ? row.cuisines_json : [],
    prepSlaMinutes: Number.isFinite(row.prep_sla_minutes) ? row.prep_sla_minutes : 15,
    notificationPrefs: row.notification_prefs_json || {},
    quietHours: row.quiet_hours_json || {},
    kitchenCapacity: row.kitchen_capacity_json || {},
    // Round 19: the console edits these, so it must be able to read them back.
    stationCapacity: row.station_capacity_json || {},
    analyticsTargets: row.analytics_targets_json || {},
    staffingRoster: member && round20 ? round20.normalizeRoster(row.staffing_roster_json || {}) : {},
    digestDelivery: member && round22 ? round22.normalizeDigestSettings(row.digest_delivery_json || {}) : {},
    published: row.published === 1 || row.published === true,
    distanceKm: distanceKm === null ? null : Math.round(distanceKm * 10) / 10,
    updatedAt: row.updated_at,
   };
  }
  // photo_variants_json: {thumb320|card640|hero1280: {key,url,width,
  // byteLength,contentType,resized}, _selected?: variantName}. Values that
  // arrive as bare URL strings (a console publish) are normalised here.
  function normalizeVariants(value) {
   const out = {};
   if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
   const aliases = { thumb: 'thumb320', card: 'card640', hero: 'hero1280' };
   for (const [rawName, entry] of Object.entries(value)) {
    const name = aliases[rawName] || rawName;
    if (PHOTO_VARIANTS.indexOf(name) === -1) continue;
    if (typeof entry === 'string' && text(entry)) out[name] = { name, url: text(entry) };
    else if (entry && typeof entry === 'object' && (text(entry.url) || text(entry.key))) {
     out[name] = { name, key: text(entry.key), url: text(entry.url),
      width: Number.isInteger(entry.width) ? entry.width : { thumb320: 320, card640: 640, hero1280: 1280 }[name],
      byteLength: Number.isInteger(entry.byteLength) ? entry.byteLength : null,
      contentType: text(entry.contentType), resized: entry.resized === true };
    }
   }
   const selected = text(value._selected || value.selected);
   if (PHOTO_VARIANTS.indexOf(selected) !== -1 && out[selected]) out._selected = selected;
   return out;
  }
  function selectedVariant(row, variants) {
   if (variants._selected) return variants._selected;
   for (const name of PHOTO_VARIANTS) {
    if (variants[name] && variants[name].url && variants[name].url === row.photo) return name;
   }
   return variants.card640 ? 'card640' : (PHOTO_VARIANTS.find((name) => variants[name]) || null);
  }
  function itemView(row) {
   const variants = normalizeVariants(row.photo_variants_json);
   const photoVariant = selectedVariant(row, variants);
   return {
    id: row.id, categoryId: row.category_id, name: row.name_json || {}, desc: row.desc_json || {},
    priceMinor: row.price_minor, available: row.available === 1 || row.available === true,
    special: row.special === 1 || row.special === true, photo: row.photo || '',
    photoVariants: variants, variants, photoVariant,
    focal: row.focal_x === null || row.focal_x === undefined ? null : { x: row.focal_x, y: row.focal_y },
    alt: row.alt_json || {}, allergens: row.allergens_json || [], sort: row.sort,
    prepMinutes: Number.isInteger(row.prep_minutes) ? row.prep_minutes : 0,
    station: row.station || '',
   };
  }
  // Round 17: a category is a first-class card — photo, focal point, alt
  // text and a visibility switch the owner flips without deleting dishes.
  function categoryView(row) {
   const variants = normalizeVariants(row.photo_variants_json);
   return {
    id: row.id, name: row.name_json || {}, sort: row.sort,
    photo: row.photo || '', photoVariants: variants, variants,
    focal: row.focal_x === null || row.focal_x === undefined ? null : { x: row.focal_x, y: row.focal_y },
    alt: row.alt_json || {}, hidden: row.hidden === 1 || row.hidden === true,
   };
  }
  // menuOf(id, {includeHidden}) — the guest menu never contains a hidden
  // category or its dishes (so search, specials and the rail agree), while
  // the console reads the full document to edit it.
  async function menuOf(restaurantId, opts) {
   const includeHidden = !!(opts && opts.includeHidden);
   const categories = (await store.all('categories', { restaurant_id: restaurantId }))
    .sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1));
   const items = (await store.all('items', { restaurant_id: restaurantId }))
    .sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1));
   const visible = categories.filter((row) => includeHidden || !(row.hidden === 1 || row.hidden === true));
   const visibleIds = new Set(visible.map((row) => row.id));
   return {
    categories: visible.map(categoryView),
    hiddenCategories: categories.filter((row) => !visibleIds.has(row.id)).map(categoryView),
    items: items.filter((row) => includeHidden || visibleIds.has(row.category_id)).map(itemView),
   };
  }
  async function orderHistory(row) {
   let rows = [];
   try { rows = await store.all('order_status_history', { order_id: row.id }); } catch (error) { rows = []; }
   const history = rows.slice().sort((a, b) => a.at_ms - b.at_ms)
    .map((entry) => ({ status: entry.status, atMs: entry.at_ms,
     actorId: entry.actor_id || '', actorEmail: entry.actor_email || '' }));
   if (!history.length) {
    // A pre-round-14 order: the two honest stamps it carries.
    history.push({ status: 'new', atMs: row.created_at, actorId: '', actorEmail: '' });
    if (row.status !== 'new') history.push({ status: row.status, atMs: row.updated_at, actorId: '', actorEmail: '' });
   }
   return history;
  }
  async function orderView(row) {
   const lines = await store.all('order_lines', { order_id: row.id });
   const history = await orderHistory(row);
   return {
    id: row.id, restaurantId: row.restaurant_id, table: row.table_label,
    guest: { name: row.guest_name, phone: row.guest_phone }, mode: row.mode, status: row.status,
    money: {
     subtotalMinor: row.subtotal_minor, discountMinor: row.discount_minor, taxMinor: row.tax_minor,
     serviceMinor: row.service_minor, deliveryMinor: row.delivery_minor, totalMinor: row.total_minor,
     currency: row.currency,
    },
    note: row.note, createdAt: row.created_at, updatedAt: row.updated_at,
    lastUpdated: row.updated_at, lastUpdatedAt: row.updated_at,
    prepStartedAt: row.prep_started_at || null, readyAt: row.ready_at || null,
    slaMinutes: Number.isFinite(row.sla_minutes) ? row.sla_minutes : null,
    lateFlaggedAt: row.late_flagged_at || null,
    menuVersionId: row.menu_version_id || null,
    prepEstimateMinutes: Number.isInteger(row.prep_estimate_minutes) ? row.prep_estimate_minutes : null,
    estimatedReadyAt: row.estimated_ready_at || null,
    stationTickets: row.station_tickets_json || {},
    history, statusHistory: history,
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
  // ---- round 15: auth rate limits ------------------------------------------
  // One counter row per (rule, hashed key). The key may contain an email
  // address, so it is hashed before it is stored, and the row's id IS that
  // hash (no separate index to keep in step).
  function clientAddress(request) {
   const headers = (request && request.headers) || {};
   // Round 16 review fix: x-forwarded-for / x-real-ip are client-supplied on
   // any direct connection, so rotating them bought a fresh throttle bucket
   // per guess (reproduced: 7 bad logins, 7 different XFF values, no 429).
   // Only cf-connecting-ip (set by Cloudflare itself) is trusted by default;
   // a deployment behind its own proxy opts in with {trustProxy:true}.
   const raw = headers['cf-connecting-ip']
    || (given.trustProxy ? (headers['x-forwarded-for'] || headers['x-real-ip']) : '')
    || 'local';
   return String(raw).split(',')[0].trim().slice(0, 60) || 'local';
  }
  async function throttleRow(name, parts) {
   const key = await auth.hashToken('menu.throttle:' + name + ':' + parts.join('|'));
   return { key, row: await store.get('auth_throttle', key) };
  }
  async function throttleState(name, parts) {
   const found = await throttleRow(name, parts);
   const decision = throttleModule.check(name, found.key, { nowMs: clock(), row: found.row });
   return { key: found.key, decision, row: found.row };
  }
  async function throttleRecord(state) {
   const next = throttleModule.record(state.decision, { nowMs: clock() });
   const existing = await store.get('auth_throttle', next.id);
   const row = { ...next, updated_at: clock() };
   if (existing) await store.update('auth_throttle', next.id, row);
   else await store.insert('auth_throttle', row);
   return row;
  }
  async function throttleClear(state) {
   if (!state || !state.key) return;
   const existing = await store.get('auth_throttle', state.key);
   const row = { ...throttleModule.clear(state.key, clock()), updated_at: clock() };
   if (existing) await store.update('auth_throttle', state.key, row);
  }
  function throttled(decision, message) {
   return fail(429, 'rate-limited', message, {
    retryAfterSeconds: throttleModule.retryAfterSeconds(decision),
    retryAfterMs: decision.retryAfterMs, limit: decision.name ? throttleModule.rule(decision.name).limit : null,
   });
  }
  // ---- handlers -----------------------------------------------------------
  async function health() {
   return ok({ ok: true, version: VERSION, seeded, tables: store.tables ? store.tables() : null });
  }
  function memberView(row) {
   return { id: row.id, memberId: row.id, restaurantId: row.restaurant_id,
    ownerId: row.owner_id, email: row.email, role: row.role,
    status: row.revoked_at ? 'revoked' : 'active',
    createdAt: row.created_at, revokedAt: row.revoked_at || null };
  }
  async function createSession(owner, scope) {
   const record = auth.sessionRecord(owner.id, { nowMs: clock(),
    restaurantId: scope && scope.restaurantId, role: scope && scope.role });
   const inserted = await insertRow('sessions', auth.sessionRow(record, await auth.hashToken(record.token)));
   if (inserted.error) return inserted;
   return { record };
  }
  async function sessionPayload(record, owner, scope, extra) {
   const memberships = (await membershipsOf(owner.id)).map(memberView);
   const role = scope && scope.role ? scope.role : owner.role;
   return { token: record.token, expiresAt: record.expiresAt,
    owner: { ...auth.publicOwner(owner), role, accountRole: owner.role },
    role, restaurantId: scope && scope.restaurantId ? scope.restaurantId : null,
    scoped: !!(scope && scope.restaurantId), memberships, ...(extra || {}) };
  }
  async function signIn(request) {
   const body = request.body || {};
   const email = text(body.email).toLowerCase();
   const password = typeof body.password === 'string' ? body.password : '';
   if (!email || !password) return fail(400, 'invalid-body', 'email and password are required');
   const address = clientAddress(request);
   // Round 15: 5 failures per email+address per 15 minutes, 30 per address.
   const limit = await throttleState('sign-in', [email, address]);
   const byAddress = await throttleState('sign-in-ip', [address]);
   const byEmail = await throttleState('sign-in-email', [email]);
   if (!limit.decision.allowed || !byAddress.decision.allowed || !byEmail.decision.allowed) {
    const decision = !limit.decision.allowed ? limit.decision
     : (!byAddress.decision.allowed ? byAddress.decision : byEmail.decision);
    await audit(null, null, 'auth.throttled', 'auth', email,
     { rule: decision.name, retryAfterSeconds: throttleModule.retryAfterSeconds(decision) });
    return throttled(decision, 'Too many sign-in attempts. Try again in ' +
     throttleModule.retryAfterSeconds(decision) + ' seconds.');
   }
   const owner = await store.first('owners', { email });
   if (!owner) {
    await throttleRecord(limit); await throttleRecord(byAddress); await throttleRecord(byEmail);
    return fail(401, 'bad-credentials', 'Email or password is wrong.');
   }
   const matches = await auth.verifyPassword(password, {
    salt: owner.salt, iterations: owner.iterations, passwordHash: owner.password_hash,
   });
   if (!matches) {
    const hit = await throttleRecord(limit);
    await throttleRecord(byAddress); await throttleRecord(byEmail);
    const left = Math.max(0, throttleModule.rule('sign-in').limit - hit.count);
    return fail(401, 'bad-credentials', 'Email or password is wrong.', { attemptsLeft: left });
   }
   await throttleClear(limit); await throttleClear(byEmail);
   // Scope: an explicit restaurant the account belongs to, else a staff
   // account with exactly one membership lands scoped to it. An owner
   // account stays unscoped (its own restaurants are its scope).
   let scope = null;
   const wantedRef = text(body.restaurantId || body.restaurant || body.slug);
   const memberships = await membershipsOf(owner.id);
   if (wantedRef) {
    const restaurant = await restaurantByRef(wantedRef);
    if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
    if (restaurant.owner_id === owner.id) scope = { restaurantId: restaurant.id, role: 'owner' };
    else {
     const member = memberships.find((row) => row.restaurant_id === restaurant.id);
     if (!member) return fail(403, 'forbidden', 'That account is not staff of this restaurant.');
     scope = { restaurantId: restaurant.id, role: member.role };
    }
   } else if (owner.role !== 'owner' && memberships.length === 1) {
    scope = { restaurantId: memberships[0].restaurant_id, role: memberships[0].role };
   }
   const created = await createSession(owner, scope);
   if (created.error) return created.error;
   await audit({ owner, role: scope ? scope.role : owner.role },
    scope ? scope.restaurantId : null, 'session.create', 'session', created.record.id, {});
   return ok(await sessionPayload(created.record, owner, scope), 201);
  }
  async function sessionMe(request) {
   const session = await sessionOf(request);
   if (!session) return fail(401, 'unauthenticated', 'Sign in first.');
   return ok(await sessionPayload(
    { token: bearerOf(request), expiresAt: session.session.expires_at }, session.owner,
    session.scoped ? { restaurantId: session.restaurantId, role: session.role } : null));
  }
  async function scopeSession(request) {
   const session = await sessionOf(request);
   if (!session) return fail(401, 'unauthenticated', 'Sign in first.');
   const body = request.body || {};
   const ref = text(body.restaurantId || body.restaurant || body.slug);
   if (!ref) return fail(400, 'invalid-body', 'restaurantId: required');
   const restaurant = await restaurantByRef(ref);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   let role = null;
   if (restaurant.owner_id === session.owner.id) role = 'owner';
   else {
    const member = await membershipOf(restaurant.id, session.owner.id);
    if (!member) return fail(403, 'forbidden', 'That account is not staff of this restaurant.');
    role = member.role;
   }
   const result = await store.update('sessions', session.session.id,
    { restaurant_id: restaurant.id, role });
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   await audit({ owner: session.owner, role }, restaurant.id, 'session.scope', 'session', session.session.id, { role });
   return ok(await sessionPayload(
    { token: bearerOf(request), expiresAt: session.session.expires_at }, session.owner,
    { restaurantId: restaurant.id, role }));
  }
  async function signOut(request) {
   const session = await sessionOf(request);
   if (!session) return fail(401, 'unauthenticated', 'Sign in first.');
   await store.remove('sessions', session.session.id);
   await audit({ owner: session.owner, role: session.role }, session.restaurantId,
    'session.delete', 'session', session.session.id, {});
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
    const record = auth.sessionRecord(session.owner.id, { nowMs: clock(),
     restaurantId: session.restaurantId, role: session.role });
    const result = await store.update('sessions', session.session.id, {
     token_hash: await auth.hashToken(record.token), expires_at: record.expiresAt,
    });
    if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
    return ok(await sessionPayload(record, session.owner,
     session.scoped ? { restaurantId: session.restaurantId, role: session.role } : null,
     { rotated: true, renewed: true }));
   }
   const body = request.body || {};
   // Rotate by default: the old bearer token stops working immediately.
   // {rotate:false} only slides the expiry.
   const refreshed = auth.refreshSession(session.session, {
    nowMs: clock(), rotate: body.rotate !== false, token: bearerOf(request),
   });
   if (!refreshed.ok) return fail(401, 'unauthenticated', 'That session has expired. Sign in again.');
   const result = await store.update('sessions', session.session.id, {
    token_hash: await auth.hashToken(refreshed.session.token), expires_at: refreshed.session.expiresAt,
   });
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '), { fields: result.errors });
   return ok(await sessionPayload(
    { token: refreshed.session.token, expiresAt: refreshed.session.expiresAt }, session.owner,
    session.scoped ? { restaurantId: session.restaurantId, role: session.role } : null,
    { rotated: refreshed.rotated }));
  }
  async function requestPasswordReset(request) {
   const body = request.body || {};
   const email = text(body.email).toLowerCase();
   if (!email) return fail(400, 'invalid-body', 'email is required');
   const address = clientAddress(request);
   // Round 15: 5 reset requests per email per hour, whether or not the address
   // exists (the limit itself must not become an account oracle, so the answer
   // to a throttled unknown address is the same 429 a real one gets).
   const limit = await throttleState('reset', [email]);
   if (!limit.decision.allowed) {
    await audit(null, null, 'auth.throttled', 'auth', email, { rule: 'reset' });
    return throttled(limit.decision, 'Too many reset requests. Try again later.');
   }
   await throttleRecord(limit);
   // One generic answer whether or not the email exists: no account oracle.
   const answer = {
    ok: true, delivery: 'none',
    message: 'If that email has an account, a password reset link is on its way.',
    note: mailer.kind === 'provider'
     ? 'A reset link is sent when the address has an account.'
     : 'No mail provider is configured, so no email is sent.',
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
   // Round 15: the reset link goes through the mail seam. Delivery is
   // best-effort: a provider failure is audited, never turned into a failed
   // request (which would leak whether the address exists).
   const message = mailModule.resetEmail({ email, resetToken: created.token,
    expiresAtMs: created.record.expiresAt, nowMs: clock(), resetUrl: text(body.resetUrl) });
   const delivery = await mailer.send(message);
   await audit({ owner, role: owner.role }, null, 'password-reset.request', 'owner', owner.id,
    { delivery: delivery.delivery, address });
   if (exposeResetToken) {
    // Local/dev shape only: hand the token back so the flow can be tested
    // end to end without a mailbox. Production never sees this branch.
    return ok({ ...answer, delivery: delivery.delivery, resetToken: created.token,
     expiresAt: created.record.expiresAt,
     note: mailer.kind === 'provider'
      ? 'A reset link was also sent by email; this local/dev shape echoes the token.'
      : 'Local/dev only: no email is sent, so the reset token is returned here.' });
   }
   return ok({ ...answer, delivery: delivery.delivery });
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
   await audit({ owner, role: owner.role }, null, 'owner.password-reset', 'owner', owner.id, {});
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
    const access = await accessRestaurant(request, row.id, 'any-member');
    if (access.status || access.role === 'kitchen') return fail(404, 'not-found', 'No restaurant at that address.');
   }
   const query = request.query || {};
   const origin = { lat: numberOrNull(query.lat), lng: numberOrNull(query.lng) };
   // Round 16 staged rollout: a guest in the slice is served the candidate
   // snapshot; everyone else the live menu. The exposure is recorded so
   // "which version did this guest see" is a fact, not a re-derivation.
   const guestKey = guestKeyOf(request, {});
   const resolved = await resolveGuestMenu(row, guestKey);
   if (resolved.rollout && guestKey) {
    await recordExposureRow(row, guestKey, resolved.versionId, resolved.rollout.id, null, 'menu');
   }
   const full = await menuOf(row.id, { includeHidden: true });
   const isMember = !!(request.headers && request.headers.authorization) &&
    !!(await accessRestaurant(request, row.id, 'any-member')).role;
   const menu = resolved.snapshot
    ? { categories: resolved.snapshot.categories || [], items: resolved.snapshot.items || [] }
    : (isMember ? full : {
     categories: full.categories,
     hiddenCategories: full.hiddenCategories,
     items: full.items,
    });
   return ok({ restaurant: restaurantView(row, geo.validCoord(origin) ? origin : null), menu,
    menuVersion: { versionId: resolved.versionId,
     rolloutId: resolved.rollout ? resolved.rollout.id : null,
     bucket: resolved.assignment ? resolved.assignment.bucket : null,
     candidate: !!(resolved.assignment && resolved.assignment.isCandidate),
     reason: resolved.assignment ? resolved.assignment.reason : 'live' } });
  }
  async function createRestaurant(request) {
   const session = await sessionOf(request);
   if (!session) return fail(401, 'unauthenticated', 'Sign in to write.');
   if (session.scoped || session.owner.role !== 'owner') return fail(403, 'forbidden', 'A staff account cannot create a restaurant.');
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
   await audit({ owner: session.owner, role: 'owner' }, inserted.row.id, 'restaurant.create', 'restaurant', inserted.row.id, { slug });
   return ok({ restaurant: restaurantView(inserted.row, null, { member: true }), menu: await menuOf(inserted.row.id) }, 201);
  }
  async function deleteRestaurant(request, id) {
   const owned = await ownedRestaurant(request, id, 'delete-restaurant');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const restaurant = owned.restaurant;
   // Stored photo objects go with the restaurant; the audit row (no FK)
   // is what survives it.
   let removedObjects = 0;
   try {
    for (const object of await store.all('photo_objects', { restaurant_id: restaurant.id })) {
     if (typeof uploads.remove === 'function' && await uploads.remove(object.id)) removedObjects += 1;
    }
   } catch (error) { /* objects are best-effort; the row delete is the fact */ }
   const result = await store.remove('restaurants', restaurant.id);
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   await audit(owned, restaurant.id, 'restaurant.delete', 'restaurant', restaurant.id,
    { slug: restaurant.slug, removedObjects });
   return ok({ deleted: true, restaurantId: restaurant.id, slug: restaurant.slug, removedObjects });
  }
  async function patchRestaurant(request, id) {
   const owned = await ownedRestaurant(request, id, 'menu-edit');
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
   if (body.prepSlaMinutes !== undefined) {
    // Round 15: the kitchen's promise, 1..240 minutes.
    if (!Number.isInteger(body.prepSlaMinutes) || body.prepSlaMinutes < slaModule.MIN_MINUTES ||
     body.prepSlaMinutes > slaModule.MAX_MINUTES) {
     return fail(400, 'invalid-body', 'prepSlaMinutes: a whole number of minutes, ' +
      slaModule.MIN_MINUTES + '..' + slaModule.MAX_MINUTES);
    }
    patch.prep_sla_minutes = body.prepSlaMinutes;
   }
   if (body.heroItemId !== undefined) patch.hero_item_id = text(body.heroItemId) || null;
   // Round 16: notification preferences, quiet hours, kitchen capacity.
   if (body.notificationPrefs !== undefined) {
    if (!body.notificationPrefs || typeof body.notificationPrefs !== 'object') {
     return fail(400, 'invalid-body', 'notificationPrefs: must be an object');
    }
    patch.notification_prefs_json = pushModule
     ? pushModule.normalizePreferences(body.notificationPrefs) : body.notificationPrefs;
   }
   if (body.quietHours !== undefined) {
    patch.quiet_hours_json = pushModule
     ? pushModule.normalizeQuietHours(body.quietHours) : (body.quietHours || {});
   }
   if (body.kitchenCapacity !== undefined) {
    if (!body.kitchenCapacity || typeof body.kitchenCapacity !== 'object') {
     return fail(400, 'invalid-body', 'kitchenCapacity: must be an object');
    }
    const cap = {};
    for (const key of ['maxActiveOrders', 'maxQueuePrepMinutes']) {
     if (body.kitchenCapacity[key] === null) cap[key] = null;
     else if (Number.isInteger(body.kitchenCapacity[key]) && body.kitchenCapacity[key] > 0) {
      cap[key] = body.kitchenCapacity[key];
     } else if (body.kitchenCapacity[key] !== undefined) {
      return fail(400, 'invalid-body', 'kitchenCapacity.' + key + ': a positive whole number or null');
     }
    }
    patch.kitchen_capacity_json = cap;
   }
   if (body.stationCapacity !== undefined) {
    if (!body.stationCapacity || typeof body.stationCapacity !== 'object' || Array.isArray(body.stationCapacity)) {
     return fail(400, 'invalid-body', 'stationCapacity: must be an object keyed by station');
    }
    const stations = {};
    for (const key of Object.keys(body.stationCapacity)) {
     if (kitchenOps.STATIONS.indexOf(key) === -1) continue;
     const entry = body.stationCapacity[key] || {};
     const next = {};
     for (const field of ['maxWorkMinutes', 'maxQueuePrepMinutes', 'maxTickets', 'slots']) {
      const value = entry[field];
      if (value === null) continue;
      if (value === undefined) continue;
      if (!Number.isInteger(value) || value <= 0) {
       return fail(400, 'invalid-body', 'stationCapacity.' + key + '.' + field + ': a positive whole number');
      }
      next[field === 'maxQueuePrepMinutes' ? 'maxWorkMinutes' : field] = value;
     }
     if (Object.keys(next).length) stations[key] = next;
    }
    patch.station_capacity_json = stations;
   }
   if (body.analyticsTargets !== undefined) {
    if (!body.analyticsTargets || typeof body.analyticsTargets !== 'object'
     || Array.isArray(body.analyticsTargets)) {
     return fail(400, 'invalid-body', 'analyticsTargets: must be an object');
    }
    const targets = {};
    const wanted = body.analyticsTargets.lateRatePct;
    if (wanted === null) targets.lateRatePct = null;
    else if (wanted !== undefined) {
     const value = Number(wanted);
     if (!Number.isFinite(value) || value < 0 || value > 100) {
      return fail(400, 'invalid-body', 'analyticsTargets.lateRatePct: a percentage between 0 and 100, or null');
     }
     targets.lateRatePct = Math.round(value * 10) / 10;
    }
    patch.analytics_targets_json = targets;
   }
   if (body.staffingRoster !== undefined) {
    if (!body.staffingRoster || typeof body.staffingRoster !== 'object') {
     return fail(400, 'invalid-body', 'staffingRoster: must be an object');
    }
    patch.staffing_roster_json = round20.normalizeRoster(body.staffingRoster);
   }
   if (body.digestDelivery !== undefined) {
    if (!body.digestDelivery || typeof body.digestDelivery !== 'object'
     || Array.isArray(body.digestDelivery)) {
     return fail(400, 'invalid-body', 'digestDelivery: must be an object');
    }
    const prior = owned.restaurant.digest_delivery_json || {};
    patch.digest_delivery_json = { ...round22.normalizeDigestSettings(body.digestDelivery),
     lastSentAtMs: prior.lastSentAtMs || null, lastReason: prior.lastReason || '',
     history: Array.isArray(prior.history) ? prior.history : [] };
   }
   if (body.published !== undefined) {
    // Publishing/unpublishing is the owner's call, even for a manager.
    if (owned.role !== 'owner') return fail(403, 'forbidden', 'Only the owner can publish or unpublish.');
    patch.published = body.published ? 1 : 0;
   }
   patch.updated_at = clock();
   const result = await store.update('restaurants', owned.restaurant.id, patch);
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '), { fields: result.errors });
   await audit(owned, owned.restaurant.id, 'restaurant.update', 'restaurant', owned.restaurant.id,
    { fields: Object.keys(patch).filter((key) => key !== 'updated_at') });
   return ok({ restaurant: restaurantView(result.row, null, { member: true }), menu: await menuOf(owned.restaurant.id) });
  }
  async function createCategory(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId, 'menu-edit');
   restaurantId = owned.restaurant ? owned.restaurant.id : restaurantId;
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const name = localized(body.name);
   if (!name) return fail(400, 'invalid-body', 'name: at least one language is required');
   const inserted = await insertRow('categories', {
    id: text(body.id) || store.nextId('cat'), restaurant_id: restaurantId, name_json: name,
    sort: Number.isInteger(body.sort) ? body.sort : 0,
   });
   if (inserted.error) return inserted.error;
   await audit(owned, restaurantId, 'category.create', 'category', inserted.row.id, { name: name.en || '' });
   return ok({ category: { id: inserted.row.id, name: inserted.row.name_json, sort: inserted.row.sort } }, 201);
  }
  async function deleteCategory(request, id) {
   const category = await store.get('categories', id);
   if (!category) return fail(404, 'not-found', 'No such category.');
   const owned = await ownedRestaurant(request, category.restaurant_id, 'menu-edit');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const items = await store.all('items', { category_id: id });
   if (items.length) return fail(409, 'category-not-empty', 'Move or delete its dishes first.');
   const result = await store.remove('categories', id);
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   await audit(owned, category.restaurant_id, 'category.delete', 'category', id, {});
   return ok({ deleted: true, categoryId: id });
  }
  async function createItem(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId, 'menu-edit');
   restaurantId = owned.restaurant ? owned.restaurant.id : restaurantId;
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
   const variants = normalizeVariants(body.photoVariants || body.variants);
   const wantedVariant = text(body.photoVariant || body.variant);
   if (wantedVariant && PHOTO_VARIANTS.indexOf(wantedVariant) === -1) {
    return fail(400, 'invalid-body', 'photoVariant: must be one of ' + PHOTO_VARIANTS.join(', '));
   }
   if (wantedVariant && variants[wantedVariant]) variants._selected = wantedVariant;
   const inserted = await insertRow('items', {
    id: text(body.id) || store.nextId('itm'), restaurant_id: restaurantId, category_id: categoryId,
    name_json: name, desc_json: localized(body.desc) || {},
    price_minor: price.value, available: body.available === false ? 0 : 1,
    special: body.special === true ? 1 : 0,
    photo: text(body.photo) || (variants._selected ? variants[variants._selected].url : ''),
    photo_variants_json: variants,
    focal_x: focal ? focal.x : null, focal_y: focal ? focal.y : null,
    alt_json: localized(body.alt) || {}, allergens_json: Array.isArray(body.allergens) ? body.allergens : [],
    prep_minutes: Number.isInteger(body.prepMinutes) ? Math.max(0, Math.min(240, body.prepMinutes)) : 0,
    station: kitchenOps && body.station ? kitchenOps.stationFor({ station: text(body.station) }) : text(body.station).slice(0, 24),
    sort: Number.isInteger(body.sort) ? body.sort : 0,
   });
   if (inserted.error) return inserted.error;
   await audit(owned, restaurantId, 'item.create', 'item', inserted.row.id,
    { name: name.en || '', priceMinor: price.value });
   return ok({ item: itemView(inserted.row) }, 201);
  }
  async function deleteItem(request, id) {
   const item = await store.get('items', id);
   if (!item) return fail(404, 'not-found', 'No such item.');
   const owned = await ownedRestaurant(request, item.restaurant_id, 'menu-edit');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const result = await store.remove('items', id);
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   // Its photo objects stay stored and now list as unused (storage report);
   // cleanup is the explicit delete, never a side effect here.
   await audit(owned, item.restaurant_id, 'item.delete', 'item', id,
    { name: (item.name_json && item.name_json.en) || '' });
   return ok({ deleted: true, itemId: id });
  }
  async function patchItem(request, id) {
   const item = await store.get('items', id);
   if (!item) return fail(404, 'not-found', 'No such item.');
   const owned = await ownedRestaurant(request, item.restaurant_id, 'menu-edit');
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
   if (body.photoVariants !== undefined || body.variants !== undefined) {
    patch.photo_variants_json = normalizeVariants(body.photoVariants || body.variants);
   }
   const wantedVariant = text(body.photoVariant || body.variant);
   if (wantedVariant) {
    if (PHOTO_VARIANTS.indexOf(wantedVariant) === -1) {
     return fail(400, 'invalid-body', 'photoVariant: must be one of ' + PHOTO_VARIANTS.join(', '));
    }
    const variants = patch.photo_variants_json || normalizeVariants(item.photo_variants_json);
    if (!variants[wantedVariant] || !variants[wantedVariant].url) {
     return fail(400, 'invalid-body', 'photoVariant: this item has no ' + wantedVariant + ' variant yet');
    }
    variants._selected = wantedVariant;
    patch.photo_variants_json = variants;
    if (body.photo === undefined) patch.photo = variants[wantedVariant].url;
   }
   if (body.allergens !== undefined) patch.allergens_json = Array.isArray(body.allergens) ? body.allergens : [];
   if (body.prepMinutes !== undefined) {
    if (!Number.isInteger(body.prepMinutes) || body.prepMinutes < 0 || body.prepMinutes > 240) {
     return fail(400, 'invalid-body', 'prepMinutes: a whole number 0..240 (0 = kitchen promise)');
    }
    patch.prep_minutes = body.prepMinutes;
   }
   if (body.station !== undefined) {
    patch.station = text(body.station)
     ? (kitchenOps ? kitchenOps.stationFor({ station: text(body.station) }) : text(body.station).slice(0, 24)) : '';
   }
   if (body.sort !== undefined && Number.isInteger(body.sort)) patch.sort = body.sort;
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
   await audit(owned, item.restaurant_id, 'item.update', 'item', id,
    { fields: Object.keys(patch), priceMinor: patch.price_minor });
   return ok({ item: itemView(result.row) });
  }
  async function createOrder(request, restaurantId) {
   // Round 13: a guest may name the restaurant by its public slug (that is
   // what the console publishes and what the guest app holds), so the order
   // route resolves either form.
   const restaurant = await restaurantByRef(restaurantId);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   // Round 15 review fix: an order at a restaurant the owner has unpublished
   // was accepted (the menu read already 404s it), so a stale link could still
   // put a ticket on a kitchen that is not open for orders.
   if (!(restaurant.published === 1 || restaurant.published === true)) {
    return fail(409, 'not-published', 'This restaurant is not taking orders right now.');
   }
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
   // Round 16: which menu this guest saw (rollout slice), who they are for
   // preferences, and whether the kitchen can take another order.
   const guestKey = guestKeyOf(request, body);
   const resolvedMenu = await resolveGuestMenu(restaurant, guestKey);
   const candidateItems = new Map();
   if (resolvedMenu.snapshot) {
    for (const entry of resolvedMenu.snapshot.items || []) {
     candidateItems.set(entry.id, entry);
     const local = String(entry.id).split(':').pop();
     if (local && !candidateItems.has(local)) candidateItems.set(local, entry);
    }
   }
   let guestProfile = null;
   if (text(body.guestCode || body.code)) {
    const found = await guestProfileByCode(body.guestCode || body.code);
    if (!found.error) guestProfile = found.row;
   }
   const clean = [];
   for (const line of lines) {
    let item = await store.get('items', text(line && line.itemId));
    if (!item) item = await store.get('items', platformId(restaurantKey, text(line && line.itemId)));
    if ((!item || item.restaurant_id !== restaurantKey) && candidateItems.has(text(line && line.itemId))) {
     const entry = candidateItems.get(text(line && line.itemId));
     item = { id: entry.id, restaurant_id: restaurantKey, category_id: entry.categoryId,
      name_json: entry.name, price_minor: entry.priceMinor,
      available: entry.available === false ? 0 : 1,
      prep_minutes: entry.prepMinutes || 0, station: entry.station || '' };
    }
    if (!item || item.restaurant_id !== restaurantKey) return fail(400, 'invalid-body', 'lines: unknown item "' + text(line && line.itemId) + '"');
    if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 99) return fail(400, 'invalid-body', 'lines: qty must be 1..99');
    if (!(item.available === 1 || item.available === true)) return fail(409, 'item-unavailable', item.id + ' is not available');
    // Round 15 review fix: `unitMinor` came from the client and was trusted, so
    // a guest could post unitMinor:0 with a 2200-minor dish and the stored order,
    // the receipt and the analytics all believed it. A line can carry options
    // (which only add), never a unit price below the dish's own price.
    const unit = Number.isInteger(line.unitMinor) ? line.unitMinor : item.price_minor;
    if (!Number.isInteger(unit) || unit < 0) return fail(400, 'invalid-body', 'lines: unitMinor must be a whole amount');
    if (unit < item.price_minor) {
     return fail(400, 'price-mismatch',
      'lines: unitMinor ' + unit + ' is below the dish price (' + item.price_minor + ')',
      { itemId: item.id, priceMinor: item.price_minor });
    }
    clean.push({ itemId: item.id, name: text(line.name) || (item.name_json && (item.name_json.en || Object.values(item.name_json)[0])) || item.id,
     qty: line.qty, unitMinor: unit, lineMinor: unit * line.qty,
     categoryId: item.category_id, prepMinutes: item.prep_minutes || 0, station: item.station || '' });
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
   // Round 16 kitchen ops: capacity gate + the quote the guest was given +
   // per-station tickets. A full kitchen refuses honestly, with the time it
   // expects to reopen, instead of accepting a ticket it cannot cook.
   const kMenu = await kitchenMenu(restaurant);
   if (resolvedMenu.snapshot) {
    kMenu.categories = resolvedMenu.snapshot.categories || kMenu.categories;
    kMenu.items = (resolvedMenu.snapshot.items || []).map((entry) => ({ ...entry }));
   }
   const activeOrders = await activeKitchenOrders(restaurantKey);
   const admission = kitchenOps.admitOrder({
    lines: clean.map((line) => ({ itemId: line.itemId, qty: line.qty, name: line.name,
     categoryId: line.categoryId, prepMinutes: line.prepMinutes || undefined,
     station: line.station || undefined })),
    activeOrders, menu: kMenu, nowMs, ...capacityOf(restaurant) });
   if (!admission.admitted) {
    return fail(409, 'kitchen-full',
     admission.reason || 'The kitchen is full right now.',
     { reopenAtMs: admission.reopenAtMs || null,
      retryAfterMinutes: admission.retryAfterMinutes || null,
      capacity: admission.capacity });
   }
   const prepEstimate = admission.queue ? admission.queue.minutes : null;
   const stationTickets = {};
   for (const ticket of kitchenOps.stationTickets(
    { id: clientOrderId || 'pending', table: text(body.table),
     lines: clean.map((line) => ({ itemId: line.itemId, qty: line.qty, name: line.name,
      categoryId: line.categoryId, prepMinutes: line.prepMinutes || undefined,
      station: line.station || undefined })) }, { menu: kMenu, nowMs })) {
    stationTickets[ticket.station] = ticket;
   }
   const orderId = clientOrderId || store.nextId('ord');
   const inserted = await insertRow('orders', {
    id: orderId, restaurant_id: restaurantKey, table_label: text(body.table),
    guest_name: text(body.guest && body.guest.name), guest_phone: text(body.guest && body.guest.phone),
    mode, status: 'new', subtotal_minor: subtotal, discount_minor: discount.value,
    tax_minor: tax.value, service_minor: service.value, delivery_minor: delivery.value,
    total_minor: total, currency: text(body.currency) || restaurant.currency,
    note: text(body.note), sla_minutes: slaModule.clampMinutes(restaurant.prep_sla_minutes),
    guest_key_hash: guestKey ? await hashGuestKey(guestKey) : null,
    guest_profile_id: guestProfile ? guestProfile.id : null,
    menu_version_id: resolvedMenu.versionId || null,
    prep_estimate_minutes: prepEstimate,
    estimated_ready_at: admission.queue ? admission.queue.readyAtMs : null,
    station_tickets_json: stationTickets,
    created_at: nowMs, updated_at: nowMs,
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
   await insertRow('order_status_history', {
    id: store.nextId('osh'), order_id: orderId, status: 'new',
    actor_id: 'guest', actor_email: '', at_ms: nowMs,
   });
   if (guestKey) {
    await recordExposureRow(restaurant, guestKey, resolvedMenu.versionId,
     resolvedMenu.rollout ? resolvedMenu.rollout.id : null, orderId, 'order');
   }
   if (guestProfile) await touchGuest(guestProfile);
   await audit(null, restaurantKey, 'order.create', 'order', orderId,
    { totalMinor: total, lines: clean.length, mode, prepEstimateMinutes: prepEstimate });
   return ok({ order: await orderView(inserted.row),
    prepEstimateMinutes: prepEstimate,
    estimatedReadyAt: admission.queue ? admission.queue.readyAtMs : null,
    menuVersionId: resolvedMenu.versionId || null }, 201);
  }
  // Public tracking: status + stamped history by order id, no guest
  // name/phone (the id is the guest's own receipt reference).
  async function trackOrder(request, id) {
   const order = await store.get('orders', id);
   if (!order) return fail(404, 'not-found', 'No such order.');
   const restaurant = await store.get('restaurants', order.restaurant_id);
   const view = await orderView(order);
   const history = view.history.map((entry) => ({ status: entry.status, atMs: entry.atMs }));
   const tracked = {
    id: order.id, restaurantId: order.restaurant_id,
    restaurantSlug: restaurant ? restaurant.slug : '',
    restaurantName: restaurant ? restaurant.name_json : {},
    table: order.table_label, mode: order.mode, status: order.status,
    history, statusHistory: history,
    createdAt: order.created_at, updatedAt: order.updated_at,
    lastUpdated: order.updated_at, lastUpdatedAt: order.updated_at,
    totalMinor: order.total_minor, currency: order.currency,
    lines: view.lines,
   };
   return ok({ order: tracked, status: order.status, history, statusHistory: history,
    lastUpdated: order.updated_at, lastUpdatedAt: order.updated_at, updatedAt: order.updated_at });
  }
  async function listOrders(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const query = request.query || {};
   const since = numberOrNull(query.sinceMs);
   const updatedSince = numberOrNull(query.updatedSinceMs !== undefined ? query.updatedSinceMs : query.sinceUpdatedMs);
   const rows = (await store.all('orders', { restaurant_id: owned.restaurant.id }))
    .filter((row) => (since === null ? true : row.created_at >= since))
    .filter((row) => (updatedSince === null ? true : row.updated_at >= updatedSince))
    .filter((row) => (!query.status || row.status === query.status))
    .sort((a, b) => b.created_at - a.created_at);
   return ok({ count: rows.length, orders: await Promise.all(rows.map(orderView)) });
  }
  async function patchOrder(request, id) {
   const order = await store.get('orders', id);
   if (!order) return fail(404, 'not-found', 'No such order.');
   const owned = await ownedRestaurant(request, order.restaurant_id, 'order-status');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   if (!ORDER_STATUSES.includes(body.status)) {
    return fail(400, 'invalid-body', 'status: must be one of ' + ORDER_STATUSES.join(', '));
   }
   // Round 14 lifecycle (round-13 defect: any status overwrote any other):
   // new -> preparing -> ready -> done, cancel from new/preparing only.
   // Same status is an idempotent no-op: no history stamp, no audit row.
   if (body.status === order.status) {
    return ok({ order: await orderView(order), idempotent: true, unchanged: true });
   }
   const allowed = ORDER_TRANSITIONS[order.status] || [];
   if (allowed.indexOf(body.status) === -1) {
    return fail(409, 'invalid-transition',
     'An order cannot move from ' + order.status + ' to ' + body.status + '.',
     { from: order.status, to: body.status, allowed });
   }
   const nowMs = clock();
   const stamps = { status: body.status, updated_at: nowMs };
   // Round 15 SLA: the kitchen's clock starts when the order does. `preparing`
   // records the moment the kitchen picked it up; `ready` records the finish,
   // which is what makes a late order late forever after.
   if (body.status === 'preparing' && !Number.isFinite(order.prep_started_at)) stamps.prep_started_at = nowMs;
   if (body.status === 'ready' && !Number.isFinite(order.ready_at)) stamps.ready_at = nowMs;
   if (!Number.isFinite(order.sla_minutes)) {
    stamps.sla_minutes = slaModule.clampMinutes(owned.restaurant.prep_sla_minutes);
   }
   const result = await store.update('orders', id, stamps);
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   const actor = actorOf(owned);
   await insertRow('order_status_history', {
    id: store.nextId('osh'), order_id: id, status: body.status,
    actor_id: actor.id, actor_email: actor.email, at_ms: nowMs,
   });
   await audit(owned, order.restaurant_id, 'order.status', 'order', id,
    { from: order.status, to: body.status });
   // Round 15: one notification record per (order, kind). A ready order tells
   // the guest; the record is written whether or not a transport is
   // configured, so "did the guest hear?" is a fact, not a guess.
   let notification = null;
   if (body.status === 'ready' || body.status === 'cancelled') {
    notification = await raiseNotification(result.row, owned.restaurant,
     body.status === 'ready' ? 'order-ready' : 'order-cancelled');
   }
   return ok({ order: await orderView(result.row), notification });
  }
  // ---- round 16: push delivery, rollout, kitchen ops, guest v4 -------------
  function guestKeyOf(request, body) {
   const query = (request && request.query) || {};
   const headers = (request && request.headers) || {};
   const given = body || {};
   return text(query.guestKey || query.guest_key || headers['x-guest-key']
    || given.guestKey || given.guest_key || given.deviceId || given.guestCode
    || (given.guest && (given.guest.key || given.guest.code || given.guest.phone))
    || given.guestPhone || '');
  }
  async function hashGuestKey(key) {
   return key ? await auth.hashToken('menu.guest-key:' + key) : '';
  }
  function tzOffsetMinutes(restaurant, nowMs) {
   // Minutes east of UTC for the restaurant's timezone at this instant,
   // derived from Intl so DST is the platform's problem, not a table here.
   try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: restaurant.timezone || 'UTC',
     hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
     hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(nowMs));
    const get = (type) => Number(parts.find((part) => part.type === type).value);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return Math.round((asUtc - nowMs) / 60000);
   } catch (error) { return 0; }
  }
  function rolloutObject(row) {
   if (!row) return null;
   return {
    id: row.id, restaurantId: row.restaurant_id,
    currentVersionId: row.previous_version_id || '',
    candidateVersionId: row.version_id,
    percentage: row.percent, percent: row.percent,
    guestList: Array.isArray(row.guest_list_json) ? row.guest_list_json : [],
    state: row.status, status: row.status,
    approvals: Array.isArray(row.approvals_json) ? row.approvals_json : [],
    comments: Array.isArray(row.comments_json) ? row.comments_json : [],
    thresholds: row.spike_json || {},
    windowMinutes: row.window_minutes,
    rolloutStartedAtMs: row.started_at || null,
    rolledBackAtMs: row.rolled_back_at || null,
    rollbackReason: row.rollback_reason || '',
    ramp: Array.isArray(row.ramp_json) ? row.ramp_json : [],
    rampIndex: Number.isInteger(row.ramp_index) ? row.ramp_index : 0,
    rampStepStartedAtMs: row.ramp_step_started_at || null,
    history: Array.isArray(row.history_json) ? row.history_json : [],
    createdAtMs: row.created_at, updatedAtMs: row.updated_at,
   };
  }
  function rolloutView(row, extra) {
   const obj = rolloutObject(row);
   return { ...obj, rolloutId: row.id, versionId: row.version_id,
    previousVersionId: row.previous_version_id || null,
    percent: row.percent, status: row.status,
    startedAt: row.started_at || null, endsAt: row.ends_at || null,
    ...(extra || {}) };
  }
  async function saveRolloutObject(row, obj) {
   const patch = {
    status: obj.state, percent: Math.round(obj.percentage),
    guest_list_json: obj.guestList || [], approvals_json: obj.approvals || [],
    comments_json: obj.comments || [], spike_json: obj.thresholds || {},
    started_at: obj.rolloutStartedAtMs || row.started_at || null,
    ends_at: obj.rolloutStartedAtMs
     ? obj.rolloutStartedAtMs + (row.window_minutes || 120) * 60000 : row.ends_at || null,
    rolled_back_at: obj.rolledBackAtMs || null,
    rollback_reason: obj.rollbackReason || '', updated_at: clock(),
   };
   const result = await store.update('menu_rollouts', row.id, patch);
   return result.ok ? result.row : null;
  }
  async function activeRollout(restaurantId) {
   const rows = (await store.all('menu_rollouts', { restaurant_id: restaurantId }))
    .filter((row) => row.status === 'rolling-out')
    .sort((a, b) => b.created_at - a.created_at);
   return rows[0] || null;
  }
  async function recordExposureRow(restaurant, guestKey, versionId, rolloutId, orderId, source) {
   if (!guestKey) return null;
   const guestHash = await hashGuestKey(guestKey);
   const day = Math.floor(clock() / 86400000);
   const id = orderId ? 'exp_' + (await auth.hashToken('order:' + orderId)).slice(0, 24)
    : 'exp_' + (await auth.hashToken([restaurant.id, guestHash, versionId || '', day].join('|'))).slice(0, 24);
   const existing = await store.get('menu_exposures', id);
   if (existing) return existing;
   const inserted = await insertRow('menu_exposures', {
    id, restaurant_id: restaurant.id, version_id: versionId || null,
    rollout_id: rolloutId || null, guest_key_hash: guestHash,
    order_id: orderId || null, source: source || 'menu',
    seen_at: clock(), created_at: clock(),
   });
   return inserted.error ? null : inserted.row;
  }
  // Which menu this guest is served: the candidate snapshot for the rollout
  // slice, the live menu for everyone else. No guest key = live menu.
  async function resolveGuestMenu(restaurant, guestKey) {
   const latest = await latestVersion(restaurant.id);
   const liveVersionId = latest && latest.source !== 'draft' ? latest.id : (latest ? latest.id : null);
   const row = await activeRollout(restaurant.id);
   if (!row || !rolloutModule) {
    return { versionId: liveVersionId, rollout: null, assignment: null, snapshot: null };
   }
   const obj = rolloutObject(row);
   const assignment = rolloutModule.assignVersion(obj, guestKey || '');
   if (assignment.isCandidate) {
    const candidate = await store.get('menu_versions', row.version_id);
    if (candidate) {
     return { versionId: candidate.id, rollout: row, assignment, snapshot: candidate.snapshot_json || {} };
    }
   }
   return { versionId: assignment.versionId || liveVersionId, rollout: row, assignment, snapshot: null };
  }
  async function kitchenMenu(restaurant) {
   const menu = await menuOf(restaurant.id);
   return { ...menu, restaurant: { id: restaurant.id, prepSlaMinutes: restaurant.prep_sla_minutes,
    defaultPrepMinutes: restaurant.prep_sla_minutes, timezone: restaurant.timezone } };
  }
  async function activeKitchenOrders(restaurantId) {
   const rows = (await store.all('orders', { restaurant_id: restaurantId }))
    .filter((row) => ['new', 'preparing'].indexOf(row.status) !== -1)
    .sort((a, b) => a.created_at - b.created_at);
   const out = [];
   for (const row of rows) {
    const lines = await store.all('order_lines', { order_id: row.id });
    out.push({ id: row.id, status: row.status, table: row.table_label,
     createdAtMs: row.created_at, atMs: row.created_at,
     estimateMinutes: row.prep_estimate_minutes || undefined,
     lines: lines.map((line) => ({ itemId: line.item_id, qty: line.qty, name: line.name })) });
   }
   return out;
  }
  function capacityOf(restaurant) {
   const cap = restaurant.kitchen_capacity_json || {};
   return {
    maxActiveOrders: cap.maxActiveOrders === undefined ? undefined : cap.maxActiveOrders,
    maxQueuePrepMinutes: cap.maxQueuePrepMinutes === undefined ? undefined : cap.maxQueuePrepMinutes,
    // Round 17: per-station ceilings live beside the kitchen caps.
    stationCapacity: restaurant.station_capacity_json || cap.stations || {},
   };
  }
  // ---- notification delivery (round 16) ------------------------------------
  async function guestPrefsForOrder(order) {
   if (!order || !order.guest_profile_id) return null;
   const profile = await store.get('guest_profiles', order.guest_profile_id);
   if (!profile) return null;
   const consent = profile.consent_json || {};
   const prefs = consent.notificationPrefs || consent.prefs || null;
   if (prefs) return prefs;
   // Consent switches double as preferences when no explicit prefs were set:
   // only an explicit false suppresses (absence never opted anyone out of an
   // order update they are waiting for).
   const notifications = consent.notifications || {};
   const out = {};
   if (notifications.ready === false) out.ready = false;
   if (notifications.late === false) out.late = false;
   if (notifications.cancelled === false) out.cancelled = false;
   if (notifications.orderUpdates === false) { out.ready = false; out.cancelled = false; }
   return Object.keys(out).length ? out : null;
  }
  async function logAttempt(row, attempt, status, channel, error, nextAttemptAt) {
   try {
    await insertRow('notification_attempts', {
     id: store.nextId('att'), notification_id: row.id, restaurant_id: row.restaurant_id,
     attempt, status, channel: channel || 'push', error: text(error).slice(0, 300),
     next_attempt_at: nextAttemptAt || null, at_ms: clock(), created_at: clock(),
    });
   } catch (ignored) { /* the log must not undo the delivery */ }
  }
  // One delivery attempt for a stored notification row. Returns the outcome
  // and updates the row (status/attempts/next_attempt_at) + the attempt log.
  async function attemptDelivery(row, restaurant, order, model) {
   const attempt = (row.attempts || 0) + 1;
   const nowMs = clock();
   const guestPrefs = await guestPrefsForOrder(order);
   const verdict = pushModule ? pushModule.shouldDeliver({
    kind: row.kind, restaurantPrefs: restaurant.notification_prefs_json || {},
    guestPrefs, quietHours: restaurant.quiet_hours_json || {},
    nowMs, tzOffsetMinutes: tzOffsetMinutes(restaurant, nowMs),
   }) : { deliver: true, reason: 'allowed' };
   if (!verdict.deliver) {
    const updated = await store.update('notifications', row.id, {
     status: 'suppressed', attempts: attempt, suppressed_reason: verdict.reason,
     next_attempt_at: null, updated_at: nowMs });
    await logAttempt(row, attempt, 'suppressed', row.channel, verdict.reason, null);
    return { row: updated.ok ? updated.row : row, delivery: 'suppressed', reason: verdict.reason, attempt };
   }
   // Push subscriptions for THIS guest, when a transport exists. Round 17
   // review fix: a restaurant-scoped subscription (no guest profile) used to
   // be treated as a recipient, so one anonymous subscription received every
   // guest's "your order is ready" push. A subscription is only ever a
   // recipient for the guest profile it was created for.
   let outcome = null;
   const allSubscriptions = await store.all('push_subscriptions', {});
   const guestProfileId = order && order.guest_profile_id ? order.guest_profile_id : null;
   const subscriptions = guestProfileId
    ? allSubscriptions.filter((sub) => sub.guest_profile_id === guestProfileId)
    : [];
   const skippedBroadSubscriptions = allSubscriptions.filter((sub) => !sub.guest_profile_id).length;
   if (pushTransport && pushTransport.configured && subscriptions.length) {
    let sent = 0; let lastError = ''; let retryAt = null; let gone = 0;
    for (const sub of subscriptions) {
     const result = await pushTransport.deliver(model,
      { endpoint: sub.endpoint, keys: sub.keys_json || {}, prefs: sub.prefs_json || {} },
      { restaurantPrefs: restaurant.notification_prefs_json || {}, guestPrefs,
       quietHours: restaurant.quiet_hours_json || {}, nowMs,
       tzOffsetMinutes: tzOffsetMinutes(restaurant, nowMs), attempt });
     if (result.delivery === 'sent') sent += 1;
     else if (result.reason === 'subscription-gone') {
      gone += 1; await store.remove('push_subscriptions', sub.id);
     } else if (result.delivery === 'suppressed') { /* prefs already checked */ }
     else { lastError = result.error || result.reason || 'push-failed'; retryAt = result.retryAtMs || retryAt; }
    }
    if (sent > 0) outcome = { delivery: 'sent', channel: 'push' };
    else if (gone === subscriptions.length) outcome = { delivery: 'failed', channel: 'push', error: 'subscription-gone', dead: true };
    else outcome = { delivery: 'failed', channel: 'push', error: lastError || 'push-failed', retryAtMs: retryAt };
   } else {
    // No subscription for this guest: the notifier (WhatsApp seam) is the
    // channel that can still reach them. Restaurant-wide subscriptions are
    // not a fallback — that is how the leak happened.
    const delivered = await notifier.send(model);
    if (delivered.delivery === 'sent' || delivered.delivery === 'duplicate') {
     outcome = { delivery: 'sent', channel: model.channel };
    } else if (delivered.delivery === 'none') {
     outcome = { delivery: 'none', channel: model.channel,
      skippedBroadSubscriptions };
    } else {
     outcome = { delivery: 'failed', channel: model.channel, error: delivered.error || 'delivery-failed' };
    }
   }
   if (outcome.delivery === 'sent') {
    const updated = await store.update('notifications', row.id, {
     status: 'sent', channel: outcome.channel, attempts: attempt,
     delivered_at: nowMs, next_attempt_at: null, last_error: '', updated_at: nowMs });
    await logAttempt(row, attempt, 'sent', outcome.channel, '', null);
    return { row: updated.ok ? updated.row : row, delivery: 'sent', attempt };
   }
   if (outcome.delivery === 'none') {
    // No transport configured: queued honestly, no retry clock (nothing to
    // retry against until a deployment configures VAPID / a notifier).
    const updated = await store.update('notifications', row.id, {
     status: 'queued', attempts: attempt, updated_at: nowMs });
    await logAttempt(row, attempt, 'queued', outcome.channel, 'no-transport', null);
    return { row: updated.ok ? updated.row : row, delivery: 'none', attempt };
   }
   const maxAttempts = 5;
   const dead = outcome.dead || attempt >= maxAttempts;
   const nextAttemptAt = dead ? null
    : (outcome.retryAtMs || nowMs + (pushModule ? pushModule.backoffMs(attempt) : 60000));
   const updated = await store.update('notifications', row.id, {
    status: dead ? 'dead' : 'failed', channel: outcome.channel, attempts: attempt,
    last_error: text(outcome.error).slice(0, 300), next_attempt_at: nextAttemptAt,
    updated_at: nowMs });
   await logAttempt(row, attempt, dead ? 'dead' : 'failed', outcome.channel, outcome.error, nextAttemptAt);
   return { row: updated.ok ? updated.row : row, delivery: 'failed', attempt,
    nextAttemptAt, dead, error: outcome.error };
  }
  function notificationView(row) {
   return { id: row.id, orderId: row.order_id, kind: row.kind, channel: row.channel,
    status: row.status, dedupeKey: row.dedupe_key, to: row.to_label,
    payload: row.payload_json || {}, createdAt: row.created_at,
    attempts: row.attempts || 0, nextAttemptAt: row.next_attempt_at || null,
    lastError: row.last_error || '', deliveredAt: row.delivered_at || null,
    suppressedReason: row.suppressed_reason || '' };
  }
  async function retryDueNotifications(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const nowMs = Number.isFinite(body.nowMs) ? Math.round(body.nowMs) : clock();
   const due = (await store.all('notifications', { restaurant_id: owned.restaurant.id }))
    .filter((row) => row.status === 'failed' && row.next_attempt_at && row.next_attempt_at <= nowMs)
    .sort((a, b) => a.next_attempt_at - b.next_attempt_at);
   const results = [];
   for (const row of due) {
    const order = await store.get('orders', row.order_id);
    const payload = row.payload_json || {};
    const model = { kind: row.kind, dedupeKey: row.dedupe_key, channel: row.channel,
     title: payload.title || '', body: payload.body || '', push: payload.push || {},
     deepLink: payload.deepLink || '', to: row.to_label || '' };
    const outcome = await attemptDelivery(row, owned.restaurant, order, model);
    results.push({ id: row.id, kind: row.kind, delivery: outcome.delivery,
     status: outcome.row.status, attempt: outcome.attempt,
     nextAttemptAt: outcome.nextAttemptAt || null });
   }
   return ok({ restaurantId: owned.restaurant.id, nowMs, retried: results.length, results });
  }
  async function deliveryLog(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const query = request.query || {};
   const limitRaw = numberOrNull(query.limit);
   const limit = limitRaw === null ? 50 : Math.max(1, Math.min(200, Math.round(limitRaw)));
   const notifications = new Map((await store.all('notifications',
    { restaurant_id: owned.restaurant.id })).map((row) => [row.id, row]));
   // Round 17 review fix: `?orderId=` used to be a no-op (`|| true`), so the
   // console's "what happened to THIS order" view showed every order's rows.
   const wantedOrder = text(query.orderId);
   const rows = (await store.all('notification_attempts', { restaurant_id: owned.restaurant.id }))
    .filter((row) => {
     if (!wantedOrder) return true;
     const parent = notifications.get(row.notification_id);
     return !!parent && parent.order_id === wantedOrder;
    })
    .sort((a, b) => b.at_ms - a.at_ms).slice(0, limit);
   return ok({ restaurantId: owned.restaurant.id, count: rows.length,
    log: rows.map((row) => ({ id: row.id, notificationId: row.notification_id,
     orderId: notifications.has(row.notification_id) ? notifications.get(row.notification_id).order_id : null,
     kind: notifications.has(row.notification_id) ? notifications.get(row.notification_id).kind : null,
     attempt: row.attempt, status: row.status, channel: row.channel,
     error: row.error, nextAttemptAt: row.next_attempt_at || null, atMs: row.at_ms })) });
  }
  async function notificationPreferences(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'menu-edit');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   if (request.method === 'GET') {
    return ok({ restaurantId: owned.restaurant.id,
     restaurantPrefs: owned.restaurant.notification_prefs_json || {},
     quietHours: owned.restaurant.quiet_hours_json || {},
     pushConfigured: !!(pushTransport && pushTransport.configured) });
   }
   const body = request.body || {};
   const patch = { updated_at: clock() };
   if (body.restaurantPrefs !== undefined || body.prefs !== undefined) {
    patch.notification_prefs_json = pushModule.normalizePreferences(body.restaurantPrefs || body.prefs);
   }
   if (body.quietHours !== undefined) {
    patch.quiet_hours_json = pushModule.normalizeQuietHours(body.quietHours);
   }
   const result = await store.update('restaurants', owned.restaurant.id, patch);
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   await audit(owned, owned.restaurant.id, 'notifications.preferences', 'restaurant',
    owned.restaurant.id, { fields: Object.keys(patch) });
   return ok({ restaurantId: owned.restaurant.id,
    restaurantPrefs: result.row.notification_prefs_json || {},
    quietHours: result.row.quiet_hours_json || {} });
  }
  async function pushSubscribe(request) {
   const body = request.body || {};
   const endpoint = text(body.endpoint || (body.subscription && body.subscription.endpoint));
   const keys = body.keys || (body.subscription && body.subscription.keys) || {};
   if (!/^https:\/\//.test(endpoint) || endpoint.length > 1024) {
    return fail(400, 'invalid-body', 'endpoint: an https push endpoint is required');
   }
   if (!text(keys.p256dh) || !text(keys.auth)) {
    return fail(400, 'invalid-body', 'keys.p256dh and keys.auth are required');
   }
   let restaurantId = null;
   if (text(body.restaurantId || body.restaurant)) {
    const restaurant = await restaurantByRef(body.restaurantId || body.restaurant);
    if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
    restaurantId = restaurant.id;
   }
   let profileId = null;
   if (text(body.guestCode || body.code)) {
    const found = await guestProfileByCode(body.guestCode || body.code);
    if (found.error) return found.error;
    profileId = found.row.id;
   }
   const endpointHash = await auth.hashToken('menu.push-endpoint:' + endpoint);
   const existing = await store.first('push_subscriptions', { endpoint_hash: endpointHash });
   const nowMs = clock();
   const fields = { restaurant_id: restaurantId, guest_profile_id: profileId,
    endpoint, keys_json: { p256dh: text(keys.p256dh), auth: text(keys.auth) },
    prefs_json: body.prefs && pushModule ? pushModule.normalizePreferences(body.prefs) : (body.prefs || {}),
    updated_at: nowMs, last_seen_at: nowMs };
   if (existing) {
    const updated = await store.update('push_subscriptions', existing.id, fields);
    return ok({ subscription: { id: existing.id, restaurantId, guestProfileId: profileId },
     updated: true, created: false });
   }
   const inserted = await insertRow('push_subscriptions', {
    id: store.nextId('sub'), endpoint_hash: endpointHash, created_at: nowMs, ...fields });
   if (inserted.error) return inserted.error;
   return ok({ subscription: { id: inserted.row.id, restaurantId, guestProfileId: profileId },
    created: true }, 201);
  }
  async function pushUnsubscribe(request) {
   const body = request.body || {};
   const endpoint = text(body.endpoint || (body.subscription && body.subscription.endpoint));
   if (!endpoint) return fail(400, 'invalid-body', 'endpoint: required');
   const endpointHash = await auth.hashToken('menu.push-endpoint:' + endpoint);
   const existing = await store.first('push_subscriptions', { endpoint_hash: endpointHash });
   if (existing) await store.remove('push_subscriptions', existing.id);
   return ok({ removed: !!existing });
  }
  function vapidPublicKey() {
   const env = given.env && typeof given.env === 'object' ? given.env : {};
   const key = text(env.VAPID_PUBLIC_KEY || env.WEB_PUSH_VAPID_PUBLIC_KEY || env.publicKey);
   return ok({ publicKey: key || null, configured: !!(pushTransport && pushTransport.configured) });
  }
  // ---- staged rollout routes -------------------------------------------------
  async function createRollout(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const wanted = text(body.versionId || body.candidateVersionId || body.version);
   if (!wanted) return fail(400, 'invalid-body', 'versionId: the candidate (draft) version is required');
   const versions = await store.all('menu_versions', { restaurant_id: owned.restaurant.id });
   const candidate = versions.find((row) => row.id === wanted || String(row.version_no) === wanted);
   if (!candidate) return fail(404, 'not-found', 'No such menu version.');
   const live = versions.filter((row) => row.source !== 'draft')
    .sort((a, b) => b.version_no - a.version_no)[0] || null;
   if (!live) return fail(409, 'no-live-version', 'Publish a menu first; a rollout needs a current version.');
   if (candidate.id === live.id) return fail(409, 'already-live', 'That version is already live.');
   const existing = await activeRollout(owned.restaurant.id);
   if (existing) return fail(409, 'rollout-active', 'A rollout is already running for this restaurant.');
   const actor = actorOf(owned);
   let obj;
   try {
    obj = rolloutModule.createRollout({
     id: store.nextId('rol'), restaurantId: owned.restaurant.id,
     currentVersionId: live.id, candidateVersionId: candidate.id,
     percentage: body.percent !== undefined ? body.percent : body.percentage,
     guestList: body.guestList || body.namedGuests || [],
     thresholds: body.thresholds || body.spike || {},
     proposedBy: { id: actor.id, role: owned.role, name: actor.email },
     comment: text(body.comment || body.note), nowMs: clock(),
    });
   } catch (error) { return fail(400, 'invalid-body', error.message); }
   const windowMinutes = Number.isInteger(body.windowMinutes)
    ? Math.max(5, Math.min(10080, body.windowMinutes)) : 120;
   const inserted = await insertRow('menu_rollouts', {
    id: obj.id, restaurant_id: owned.restaurant.id, version_id: candidate.id,
    previous_version_id: live.id, percent: Math.round(obj.percentage),
    guest_list_json: obj.guestList, status: obj.state,
    approvals_json: obj.approvals, comments_json: obj.comments,
    window_minutes: windowMinutes, spike_json: obj.thresholds,
    rollback_reason: '', created_at: clock(), updated_at: clock(),
   });
   if (inserted.error) return inserted.error;
   await audit(owned, owned.restaurant.id, 'menu.rollout.propose', 'menu_rollout', obj.id,
    { version: candidate.version_no, percent: Math.round(obj.percentage) });
   return ok({ rollout: rolloutView(inserted.row) }, 201);
  }
  async function listRollouts(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = (await store.all('menu_rollouts', { restaurant_id: owned.restaurant.id }))
    .sort((a, b) => b.created_at - a.created_at);
   const out = [];
   for (const row of rows) {
    const exposures = await store.all('menu_exposures', { rollout_id: row.id });
    out.push(rolloutView(row, { exposureCount: exposures.length,
     candidateExposures: exposures.filter((e) => e.version_id === row.version_id).length }));
   }
   return ok({ restaurantId: owned.restaurant.id, count: rows.length, rollouts: out });
  }
  async function rolloutAction(request, ref, rolloutId, action) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await store.get('menu_rollouts', rolloutId);
   if (!row || row.restaurant_id !== owned.restaurant.id) return fail(404, 'not-found', 'No such rollout.');
   const body = request.body || {};
   const actor = actorOf(owned);
   const result = rolloutModule.transition(rolloutObject(row), action, {
    actor: { id: actor.id, role: owned.role, name: actor.email },
    nowMs: clock(), comment: text(body.comment || body.note),
    percentage: body.percent !== undefined ? body.percent : body.percentage,
    reason: text(body.reason),
   });
   if (!result.ok) {
    return fail(result.code === 'forbidden-role' || result.code === 'same-approver' ? 403 : 409,
     result.code || 'invalid-state', result.error || 'That rollout move is not allowed.');
   }
   let saved = await saveRolloutObject(row, result.rollout);
   if (!saved) return fail(500, 'internal', 'The rollout could not be saved.');
   if (action === 'promote') {
    // Promotion applies the candidate menu for real and writes the publish
    // version, so the live menu and the version history agree.
    const candidate = await store.get('menu_versions', row.version_id);
    const snapshot = (candidate && candidate.snapshot_json) || {};
    const normalized = await normalizeMenuDoc({
     restaurant: { ...(snapshot.restaurant || {}), slug: owned.restaurant.slug },
     categories: snapshot.categories || [], items: snapshot.items || [],
    }, owned.restaurant, owned.restaurant.slug, owned.restaurant.id);
    if (normalized.error) return normalized.error;
    const applied = await applyMenu(owned.restaurant, owned.restaurant.owner_id,
     owned.restaurant.slug, normalized, clock());
    if (applied.error) return applied.error;
    const summary = diffMenus(snapshotFromDbCache(snapshot), normalized.snapshot);
    summary.rolloutFrom = row.id;
    const created = await createVersion(owned.restaurant.id, normalized.snapshot,
     summary, 'publish', null, actor);
    if (created.error) return created.error;
    saved = await store.get('menu_rollouts', row.id);
   }
   await audit(owned, owned.restaurant.id, 'menu.rollout.' + action, 'menu_rollout', row.id,
    { state: saved.status, percent: saved.percent });
   const exposures = await store.all('menu_exposures', { rollout_id: row.id });
   return ok({ rollout: rolloutView(saved, { exposureCount: exposures.length }) });
  }
  function snapshotFromDbCache(snapshot) { return snapshot || { categories: [], items: [] }; }
  async function evaluateRollout(request, ref, rolloutId) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await store.get('menu_rollouts', rolloutId);
   if (!row || row.restaurant_id !== owned.restaurant.id) return fail(404, 'not-found', 'No such rollout.');
   const body = request.body || {};
   const nowMs = Number.isFinite(body.nowMs) ? Math.round(body.nowMs) : clock();
   let metrics = body.metrics;
   if (!metrics) {
    // Derive from the platform's own rows inside the window: orders stamped
    // with the version they saw, exposures as the sample, error events the
    // caller reports (there is no error beacon table to invent from).
    const windowMs = (row.window_minutes || 120) * 60000;
    const since = nowMs - windowMs;
    const orders = (await store.all('orders', { restaurant_id: owned.restaurant.id }))
     .filter((order) => order.created_at >= since);
    const exposures = (await store.all('menu_exposures', { rollout_id: row.id }))
     .filter((entry) => entry.seen_at >= since);
    const candidateOrders = orders.filter((order) => order.menu_version_id === row.version_id).length;
    const currentOrders = orders.filter((order) => order.menu_version_id !== row.version_id).length;
    const candidateViews = exposures.filter((entry) => entry.version_id === row.version_id).length;
    metrics = {
     candidate: { orders: candidateOrders, errors: Number.isInteger(body.errors) ? body.errors : 0,
      sample: Math.max(candidateViews, candidateOrders + (body.errors || 0)) },
     current: { orders: currentOrders, errors: 0 },
     expectedOrders: Number.isFinite(body.expectedOrders) ? body.expectedOrders : undefined,
    };
   }
   const result = rolloutModule.autoRollback(rolloutObject(row), metrics, { nowMs });
   let saved = row;
   if (result.shouldRollback && result.ok) {
    saved = await saveRolloutObject(row, result.rollout) || row;
    await audit(owned, owned.restaurant.id, 'menu.rollout.auto-rollback', 'menu_rollout', row.id,
     { reasons: result.decision.reasons, metrics: result.decision.metrics });
   }
   return ok({ rollout: rolloutView(saved), decision: result.decision,
    rolledBack: !!result.shouldRollback });
  }
  // ---- round 17: rollout guardrails ------------------------------------------
  async function rolloutRow(owned, rolloutId) {
   const row = await store.get('menu_rollouts', rolloutId);
   if (!row || row.restaurant_id !== owned.restaurant.id) return null;
   return row;
  }
  // The ramp: steps of percent + hold minutes. Setting it writes the schedule
  // on the rollout; the walk itself is advanceRollout (or the evaluate route).
  async function setRolloutRamp(request, ref, rolloutId) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await rolloutRow(owned, rolloutId);
   if (!row) return fail(404, 'not-found', 'No such rollout.');
   if (row.status !== 'approved' && row.status !== 'rolling-out') {
    return fail(409, 'invalid-state', 'A ramp is set once the rollout is approved.');
   }
   const body = request.body || {};
   const steps = rolloutModule.normalizeRamp(body.ramp || body.steps || body.schedule);
   const actor = actorOf(owned);
   const obj = rolloutObject(row);
   obj.ramp = steps;
   obj.rampIndex = Number.isInteger(body.startIndex)
    ? Math.max(0, Math.min(steps.length - 1, body.startIndex)) : 0;
   obj.rampStepStartedAtMs = clock();
   obj.history = Array.isArray(obj.history) ? obj.history : [];
   obj.history.push({ action: 'ramp-plan', actorId: actor.id, role: owned.role, atMs: clock(),
    detail: steps.map((step) => step.percent + '%/' + step.holdMinutes + 'm').join(' → ') });
   const patch = { ramp_json: steps, ramp_index: obj.rampIndex,
    ramp_step_started_at: obj.rampStepStartedAtMs, history_json: obj.history,
    updated_at: clock() };
   const updated = await store.update('menu_rollouts', row.id, patch);
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(owned, owned.restaurant.id, 'menu.rollout.ramp', 'menu_rollout', row.id,
    { steps });
   return ok({ rollout: rolloutView(updated.row), ramp: steps,
    state: rolloutModule.rampState(rolloutObject(updated.row), { nowMs: clock() }) });
  }
  // One automatic step: hold on a guardrail breach, step up when the hold has
  // elapsed, promote when the last window is clean. Every move is audited.
  async function advanceRollout(request, ref, rolloutId) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await rolloutRow(owned, rolloutId);
   if (!row) return fail(404, 'not-found', 'No such rollout.');
   const body = request.body || {};
   const nowMs = Number.isFinite(body.nowMs) ? Math.round(body.nowMs) : clock();
   const metrics = await rolloutMetrics(owned.restaurant, row, body, nowMs);
   const obj = rolloutObject(row);
   obj.ramp = Array.isArray(row.ramp_json) ? row.ramp_json : rolloutModule.normalizeRamp(body.ramp);
   obj.rampIndex = Number.isInteger(row.ramp_index) ? row.ramp_index : 0;
   obj.rampStepStartedAtMs = row.ramp_step_started_at || row.started_at || nowMs;
   // The automatic walk runs under the owner's authority: a system actor
   // cannot promote, and the ramp is the owner's own standing decision.
   const rampActor = actorOf(owned);
   const step = rolloutModule.advanceRamp(obj, {
    nowMs, candidate: metrics.candidate, control: metrics.current,
    thresholds: row.spike_json || {},
    actor: { id: rampActor.id, role: owned.role, name: 'automatic ramp' },
   });
   let saved = row;
   if (step.ok && step.action === 'advance') {
    const patch = { percent: step.rollout.percentage, ramp_index: step.rollout.rampIndex,
     ramp_step_started_at: step.rollout.rampStepStartedAtMs, updated_at: nowMs,
     history_json: step.rollout.history || [] };
    const updated = await store.update('menu_rollouts', row.id, patch);
    if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
    saved = updated.row;
    await audit(owned, owned.restaurant.id, 'menu.rollout.ramp-step', 'menu_rollout', row.id,
     { percent: step.rollout.percentage, step: step.step, guardrails: step.guardrails.detail });
   } else if (step.ok && step.action === 'promote') {
    const candidate = await store.get('menu_versions', row.version_id);
    const snapshot = (candidate && candidate.snapshot_json) || {};
    const normalized = await normalizeMenuDoc({
     restaurant: { ...(snapshot.restaurant || {}), slug: owned.restaurant.slug },
     categories: snapshot.categories || [], items: snapshot.items || [],
    }, owned.restaurant, owned.restaurant.slug, owned.restaurant.id);
    if (normalized.error) return normalized.error;
    const applied = await applyMenu(owned.restaurant, owned.restaurant.owner_id,
     owned.restaurant.slug, normalized, nowMs);
    if (applied.error) return applied.error;
    const summary = diffMenus(snapshotFromDbCache(snapshot), normalized.snapshot);
    summary.rolloutFrom = row.id;
    summary.automatic = true;
    const created = await createVersion(owned.restaurant.id, normalized.snapshot, summary,
     'publish', null, { id: 'system', email: 'automatic ramp', role: 'system' });
    if (created.error) return created.error;
    const updated = await store.update('menu_rollouts', row.id, { status: 'promoted',
     percent: 100, updated_at: nowMs, history_json: step.rollout.history || [] });
    saved = updated.ok ? updated.row : row;
    await audit(owned, owned.restaurant.id, 'menu.rollout.auto-promote', 'menu_rollout', row.id,
     { versionId: row.version_id, guardrails: step.guardrails.detail });
   } else if (step.action === 'hold') {
    const held = await store.update('menu_rollouts', row.id,
     { history_json: step.rollout.history || [], updated_at: nowMs });
    if (held.ok) saved = held.row;
    await audit(owned, owned.restaurant.id, 'menu.rollout.ramp-hold', 'menu_rollout', row.id,
     { reasons: step.reasons, percent: step.ramp.percent, guardrails: step.guardrails.detail });
   }
   return ok({ rollout: rolloutView(saved), action: step.action, reason: step.reason || '',
    reasons: step.reasons || [], guardrails: step.guardrails, ramp: step.ramp,
    percent: saved.percent });
  }
  // Guardrail inputs derived from the platform's own rows: late orders and the
  // average ticket per version inside the window, plus whatever the caller
  // reports (errors have no beacon table to invent from).
  async function rolloutMetrics(restaurant, row, body, nowMs) {
   const windowMs = (row.window_minutes || 120) * 60000;
   const since = nowMs - windowMs;
   const orders = (await store.all('orders', { restaurant_id: restaurant.id }))
    .filter((order) => order.created_at >= since);
   const exposures = (await store.all('menu_exposures', { rollout_id: row.id }))
    .filter((entry) => entry.seen_at >= since);
   const tally = (list) => {
    const late = list.filter((order) => order.late_flagged_at
     || (order.ready_at && order.estimate_minutes
      && order.ready_at - order.created_at > order.estimate_minutes * 60000)).length;
    const revenue = list.reduce((sum, order) => sum + (order.total_minor || 0), 0);
    return { orders: list.length, lateOrders: late, revenueMinor: revenue, sample: list.length };
   };
   const candidateOrders = orders.filter((order) => order.menu_version_id === row.version_id);
   const currentOrders = orders.filter((order) => order.menu_version_id !== row.version_id);
   const candidateViews = exposures.filter((entry) => entry.version_id === row.version_id).length;
   const candidate = { ...tally(candidateOrders), errors: Number.isInteger(body.errors) ? body.errors : 0 };
   candidate.sample = Math.max(candidate.sample, candidateViews);
   return { candidate, current: tally(currentOrders),
    candidateViews, currentViews: exposures.filter((entry) => entry.version_id !== row.version_id).length };
  }
  async function setRolloutNamedList(request, ref, rolloutId) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await rolloutRow(owned, rolloutId);
   if (!row) return fail(404, 'not-found', 'No such rollout.');
   const body = request.body || {};
   const entries = Array.isArray(body.guests) ? body.guests
    : Array.isArray(body.guestList) ? body.guestList : Array.isArray(body.list) ? body.list : [];
   const actor = actorOf(owned);
   const result = rolloutModule.setNamedList(rolloutObject(row), entries,
    { actor: { id: actor.id, role: owned.role, name: actor.email }, nowMs: clock() });
   const updated = await store.update('menu_rollouts', row.id,
    { guest_list_json: result.guestList,
     history_json: result.rollout.history || [], updated_at: clock() });
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(owned, owned.restaurant.id, 'menu.rollout.named-list', 'menu_rollout', row.id,
    { count: result.guestList.length });
   return ok({ rollout: rolloutView(updated.row), guestList: result.guestList });
  }
  async function rolloutFunnel(request, ref, rolloutId) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await rolloutRow(owned, rolloutId);
   if (!row) return fail(404, 'not-found', 'No such rollout.');
   const query = request.query || {};
   const nowMs = Number.isFinite(numberOrNull(query.nowMs)) ? Math.round(numberOrNull(query.nowMs)) : clock();
   const windowMinutes = Number.isFinite(numberOrNull(query.windowMinutes))
    ? Math.max(5, Math.min(10080, Math.round(numberOrNull(query.windowMinutes))))
    : (row.window_minutes || 120);
   const sinceMs = nowMs - windowMinutes * 60000;
   const exposures = await store.all('menu_exposures', { rollout_id: row.id });
   const orders = await store.all('orders', { restaurant_id: owned.restaurant.id });
   const funnel = rolloutModule.funnelCompare(exposures, orders, { sinceMs, untilMs: nowMs });
   return ok({ restaurantId: owned.restaurant.id, rolloutId: row.id,
    candidateVersionId: row.version_id, currentVersionId: row.previous_version_id || null,
    windowMinutes, sinceMs, untilMs: nowMs, funnel: funnel.rows, versions: funnel.rows });
  }
  async function rolloutExposures(request, ref, rolloutId) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const query = request.query || {};
   let rows = await store.all('menu_exposures', { restaurant_id: owned.restaurant.id });
   if (rolloutId) rows = rows.filter((row) => row.rollout_id === rolloutId);
   if (query.orderId) rows = rows.filter((row) => row.order_id === query.orderId);
   if (query.guestKey) {
    const hash = await hashGuestKey(text(query.guestKey));
    rows = rows.filter((row) => row.guest_key_hash === hash);
   }
   rows = rows.sort((a, b) => b.seen_at - a.seen_at).slice(0, 200);
   const byVersion = {};
   for (const row of rows) byVersion[row.version_id || 'live'] = (byVersion[row.version_id || 'live'] || 0) + 1;
   return ok({ restaurantId: owned.restaurant.id, count: rows.length, byVersion,
    exposures: rows.map((row) => ({ id: row.id, versionId: row.version_id,
     rolloutId: row.rollout_id, orderId: row.order_id, source: row.source,
     seenAt: row.seen_at })) });
  }
  // ---- round 17: push operations --------------------------------------------
  // What the owner sees: how many devices can be reached for this restaurant,
  // split by whether they belong to a known guest, and how stale they are.
  async function subscriptionCounts(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = (await store.all('push_subscriptions', { restaurant_id: owned.restaurant.id }));
   const summary = pushModule.subscriptionSummary(rows, { nowMs: clock() });
   const bucket = summary.byRestaurant.find((entry) => entry.restaurantId === owned.restaurant.id)
    || { total: 0, guestScoped: 0, anonymous: 0, lastSeenAtMs: null };
   return ok({ restaurantId: owned.restaurant.id, pushConfigured: !!(pushTransport && pushTransport.configured),
    subscriptions: bucket, totals: { total: summary.total, guestScoped: summary.guestScoped,
     anonymous: summary.anonymous, stale: summary.stale } });
  }
  // A guest's own subscription state, so the toggle shows the truth instead of
  // guessing from a browser API.
  async function pushSubscriptionState(request) {
   const query = request.query || {};
   const endpoint = text(query.endpoint);
   const code = text(query.guestCode || query.code);
   let profile = null;
   if (code) {
    const found = await guestProfileByCode(code);
    if (found.error) return found.error;
    profile = found.row;
   }
   if (!profile && !endpoint) return fail(400, 'invalid-body', 'guestCode or endpoint: required');
   let rows = profile
    ? (await store.all('push_subscriptions', { guest_profile_id: profile.id }))
    : [];
   if (endpoint) {
    const hash = await auth.hashToken('menu.push-endpoint:' + endpoint);
    const row = await store.first('push_subscriptions', { endpoint_hash: hash });
    rows = row ? [row] : [];
   }
   return ok({ subscribed: rows.length > 0, count: rows.length,
    prefs: rows.length ? (rows[0].prefs_json || {}) : null,
    restaurantId: rows.length ? rows[0].restaurant_id : null,
    pushConfigured: !!(pushTransport && pushTransport.configured),
    publicKeyConfigured: !!(pushModule && pushTransport && pushTransport.configured) });
  }
  async function deadLetters(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = (await store.all('notifications', { restaurant_id: owned.restaurant.id }))
    .filter((row) => row.status === 'dead')
    .sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
   const plan = pushModule.sweepPlan(await store.all('notifications', { restaurant_id: owned.restaurant.id }), clock());
   return ok({ restaurantId: owned.restaurant.id, count: rows.length,
    deadLetters: rows.map((row) => pushModule.deadLetterView(row)),
    nextDueAtMs: plan.nextDueAtMs, dueCount: plan.dueCount });
  }
  async function requeueNotification(request, ref, notificationId) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await store.get('notifications', notificationId);
   if (!row || row.restaurant_id !== owned.restaurant.id) return fail(404, 'not-found', 'No such notification.');
   if (row.status !== 'dead' && row.status !== 'failed') {
    return fail(409, 'not-requeueable', 'Only a failed or dead notification can be requeued.');
   }
   const actor = actorOf(owned);
   const { patch, detail } = pushModule.requeuePatch(row, { nowMs: clock(), actor: actor.email });
   const updated = await store.update('notifications', row.id, patch);
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(owned, owned.restaurant.id, 'notification.requeue', 'notification', row.id, detail);
   // Requeue means "try now": one attempt happens immediately, and the row
   // carries the same retry clock a scheduled sweep would honour.
   const order = await store.get('orders', row.order_id);
   const payload = row.payload_json || {};
   const model = { kind: row.kind, dedupeKey: row.dedupe_key, channel: row.channel,
    title: payload.title || '', body: payload.body || '', push: payload.push || {},
    deepLink: payload.deepLink || '', to: row.to_label || '' };
   const outcome = await attemptDelivery(updated.row, owned.restaurant, order, model);
   return ok({ notification: notificationView(outcome.row), delivery: outcome.delivery,
    attempt: outcome.attempt, nextAttemptAt: outcome.nextAttemptAt || null,
    dead: !!outcome.dead, error: outcome.error || '' });
  }
  // The scheduled sweep: one call does the whole worker's job for one
  // restaurant (due retries now, and the next time anything is due).
  async function sweepNotifications(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   return await runSweep(owned.restaurant, owned);
  }
  async function runSweep(restaurant, owned) {
   const nowMs = clock();
   const rows = await store.all('notifications', { restaurant_id: restaurant.id });
   const plan = pushModule.sweepPlan(rows, nowMs);
   const results = [];
   for (const row of plan.due) {
    const order = await store.get('orders', row.order_id);
    const payload = row.payload_json || {};
    const model = { kind: row.kind, dedupeKey: row.dedupe_key, channel: row.channel,
     title: payload.title || '', body: payload.body || '', push: payload.push || {},
     deepLink: payload.deepLink || '', to: row.to_label || '' };
    const outcome = await attemptDelivery(row, restaurant, order, model);
    results.push({ id: row.id, kind: row.kind, delivery: outcome.delivery,
     status: outcome.row.status, attempt: outcome.attempt,
     nextAttemptAt: outcome.nextAttemptAt || null });
   }
   if (results.length && owned) {
    await audit(owned, restaurant.id, 'notification.sweep', 'restaurant', restaurant.id,
     { swept: results.length, sent: results.filter((entry) => entry.delivery === 'sent').length });
   }
   const after = pushModule.sweepPlan(await store.all('notifications', { restaurant_id: restaurant.id }), clock());
   return ok({ restaurantId: restaurant.id, nowMs, swept: results.length,
    sent: results.filter((entry) => entry.delivery === 'sent').length,
    failed: results.filter((entry) => entry.delivery === 'failed').length,
    dead: after.deadCount, nextDueAtMs: after.nextDueAtMs, results });
  }
  // The worker entry point: sweep every restaurant, authorized by the
  // environment's PUSH_SWEEP_TOKEN. Unset means the route refuses.
  async function pushSweep(request) {
   const env = given.env && typeof given.env === 'object' ? given.env : {};
   const expected = text(env.PUSH_SWEEP_TOKEN || env.SWEEP_TOKEN);
   const presented = text((request.headers || {})['x-sweep-token'] || (request.body || {}).token);
   if (!expected) return fail(503, 'sweep-not-configured', 'Set PUSH_SWEEP_TOKEN to enable the retry worker.');
   if (presented !== expected) return fail(403, 'forbidden', 'A valid x-sweep-token is required.');
   const restaurants = await store.all('restaurants', {});
   const results = [];
   for (const restaurant of restaurants) {
    const summary = await runSweep(restaurant, null);
    if (summary.body && summary.body.swept) {
     results.push({ restaurantId: restaurant.id, swept: summary.body.swept,
      sent: summary.body.sent, failed: summary.body.failed, dead: summary.body.dead });
    }
   }
   return ok({ swept: results.reduce((sum, entry) => sum + entry.swept, 0), restaurants: results });
  }

  // ---- kitchen operations routes ---------------------------------------------
  async function kitchenBoard(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const menu = await kitchenMenu(owned.restaurant);
   const active = await activeKitchenOrders(owned.restaurant.id);
   const nowMs = clock();
   const capacity = kitchenOps.capacityState(active, { menu, nowMs, ...capacityOf(owned.restaurant) });
   const tickets = [];
   for (const order of active) {
    for (const ticket of kitchenOps.stationTickets(order, { menu, nowMs })) tickets.push(ticket);
   }
   const stations = {};
   for (const ticket of tickets) {
    if (!stations[ticket.station]) stations[ticket.station] = { station: ticket.station, tickets: [], minutes: 0 };
    stations[ticket.station].tickets.push(ticket);
    stations[ticket.station].minutes += ticket.minutes || 0;
   }
   return ok({ restaurantId: owned.restaurant.id, nowMs, capacity,
    activeOrders: active.length, stations: Object.values(stations), tickets });
  }
  // The board the kitchen watches: active orders per station, each station's
  // queued work against its own ceiling, and every waiting order's place.
  async function kitchenQueueBoard(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const nowMs = clock();
   const menu = await kitchenMenu(owned.restaurant);
   const orders = await activeKitchenOrders(owned.restaurant.id);
   const capacity = kitchenOps.capacityState(orders, { menu, nowMs,
    ...capacityOf(owned.restaurant) });
   const queue = orders.map((order) => kitchenOps.queuePosition(orders, order.id, { menu, nowMs }));
   const active = orders.map((order, index) => ({ id: order.id, table: order.table || null,
    status: order.status, placedAtMs: order.created_at,
    waitMinutes: queue[index].waitMinutes, readyInMinutes: queue[index].readyInMinutes,
    position: queue[index].position, lines: (order.lines || []).length,
    arrivedAtMs: order.arrived_at || null,
    collectCode: order.status === 'ready' ? round22.collectCode(order.id) : null }));
   return ok({ restaurantId: owned.restaurant.id, nowMs, boardUpdatedAtMs: nowMs,
    paused: capacity.paused,
    reason: capacity.reason, retryAfterMinutes: capacity.retryAfterMinutes,
    stations: capacity.stations, stationFull: capacity.stationFull,
    // Round 19: the ceilings themselves, so the console edits what the board reads.
    limits: kitchenOps.stationCapacity({ menu, ...capacityOf(owned.restaurant) }),
    active, activeCount: active.length, queuedPrepMinutes: capacity.queuedPrepMinutes });
  }
  // Where a guest's own order stands right now: position, minutes ahead and a
  // ready time that moves as the kitchen catches up.
  async function orderQueuePosition(request, orderId) {
   const order = await store.get('orders', orderId);
   if (!order) return fail(404, 'not-found', 'No such order.');
   const restaurant = await store.get('restaurants', order.restaurant_id);
   if (!restaurant) return fail(404, 'not-found', 'No such order.');
   const nowMs = clock();
   const menu = await kitchenMenu(restaurant);
   const active = await activeKitchenOrders(restaurant.id);
   const place = kitchenOps.queuePosition(active, order.id, { menu, nowMs });
   const card = round20.queueCardState(
    { position: place.position, total: place.total, ahead: place.ahead,
      status: order.status },
    { id: order.id, status: order.status, table: order.table_label || order.table || null });
   return ok({ orderId: order.id, status: order.status, nowMs,
    position: card.state === 'queued' ? place.position : null,
    ahead: card.ahead, total: place.total,
    waitMinutes: place.waitMinutes, readyInMinutes: place.readyInMinutes,
    readyAtMs: place.readyAtMs, byStation: place.byStation || [],
    state: card.state, table: card.table, ready: card.ready,
    // Review fix 10: the card says where the food is going, so a dine-in guest
    // is told their table and a pickup guest the counter.
    mode: order.mode || 'dine-in',
    deepLink: 'index.html?order=' + encodeURIComponent(order.id),
    handOff: round22.readyCardState({ id: order.id, status: order.status,
     table: order.table_label || order.table || null,
     arrivedAtMs: order.arrived_at || null, updatedAtMs: order.updated_at || null }, nowMs) });
  }
  async function guestArrived(request, orderId) {
   const order = await store.get('orders', orderId);
   if (!order) return fail(404, 'not-found', 'No such order.');
   if (order.status !== 'ready') return fail(409, 'not-ready', 'Order is not ready yet.');
   const nowMs = clock();
   if (!order.arrived_at) {
    await store.update('orders', order.id, { arrived_at: nowMs, updated_at: nowMs });
   }
   return ok({ orderId: order.id, arrivedAtMs: order.arrived_at || nowMs,
    collectCode: round22.collectCode(order.id) });
  }
  // Measured ready times against configured prep, per dish. A suggestion only:
  // the owner confirms before a number changes.
  async function prepLearningView(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const menu = await kitchenMenu(owned.restaurant);
   const items = (menu.items || []).reduce((map, item) => {
    map[item.id] = item; map[String(item.id).split(':').pop()] = item; return map;
   }, {});
   const orders = await store.all('orders', { restaurant_id: owned.restaurant.id });
   const lineRows = await store.all('order_lines', {});
   const linesByOrder = {};
   for (const line of lineRows) {
    (linesByOrder[line.order_id] = linesByOrder[line.order_id] || [])
     .push({ itemId: line.item_id, qty: line.qty });
   }
   const samples = [];
   for (const order of orders) {
    if (!order.ready_at || !order.created_at) continue;
    const minutes = (order.ready_at - order.created_at) / 60000;
    if (!(minutes > 0) || minutes > 240) continue;
    const lines = linesByOrder[order.id] || [];
    const totalQty = lines.reduce((sum, line) => sum + (line.qty || 1), 0) || 1;
    for (const line of lines) {
     const item = items[line.itemId] || items[String(line.itemId || '').split(':').pop()];
     if (!item) continue;
     samples.push({ itemId: item.id, name: item.name, configuredMinutes: item.prepMinutes,
      minutes: minutes / Math.max(1, totalQty) * (line.qty || 1) });
    }
   }
   const learned = kitchenOps.prepLearning(samples, {});
   const applied = (await store.all('audit_log', { action: 'menu.prep-time.apply' }))
    .filter((row) => row.restaurant_id === owned.restaurant.id).length;
   return ok({ restaurantId: owned.restaurant.id, samples: samples.length,
    rows: learned.rows, pending: learned.pending, minSamples: learned.minSamples,
    appliedCount: applied });
  }
  async function prepLearningApply(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'menu-edit');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const changes = Array.isArray(body.items) ? body.items : [];
   if (!changes.length) return fail(400, 'invalid-body', 'items: at least one dish to update');
   const menu = await kitchenMenu(owned.restaurant);
   const byId = (menu.items || []).reduce((map, item) => { map[item.id] = item; return map; }, {});
   const applied = [];
   for (const change of changes) {
    const item = byId[change.itemId];
    if (!item) continue;
    const minutes = Math.max(1, Math.min(240, Math.round(Number(change.minutes))));
    if (!Number.isFinite(minutes)) continue;
    const result = await store.update('items', item.rowId || item.id, { prep_minutes: minutes });
    if (result.ok) applied.push({ itemId: item.id, from: item.prepMinutes, to: minutes });
   }
   if (!applied.length) return fail(400, 'invalid-body', 'items: no dish matched');
   const actor = actorOf(owned);
   await audit(owned, owned.restaurant.id, 'menu.prep-time.apply', 'restaurant',
    owned.restaurant.id, { applied, actorId: actor.id });
   return ok({ restaurantId: owned.restaurant.id, applied, count: applied.length });
  }
  // Round 18 task 3: throughput analytics from measured ready times —
  // per-station cycle, late by hour/dish, and the one-screen weekly digest.
  async function kitchenAnalyticsView(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const query = request.query || {};
   const days = Number.isInteger(Number(query.days)) && Number(query.days) > 0
    ? Math.min(90, Number(query.days)) : 7;
   const nowMs = clock();
   const menu = await kitchenMenu(owned.restaurant);
   const orderRows = await store.all('orders', { restaurant_id: owned.restaurant.id });
   const lineRows = await store.all('order_lines', {});
   const linesByOrder = {};
   for (const line of lineRows) {
    (linesByOrder[line.order_id] = linesByOrder[line.order_id] || [])
     .push({ itemId: line.item_id, qty: line.qty, name: line.name });
   }
   const orders = orderRows.map((row) => ({ ...row, lines: linesByOrder[row.id] || [] }));
   const targets = owned.restaurant.analytics_targets_json || {};
   const offset = tzOffsetMinutes(owned.restaurant, nowMs);
   const model = kitchenAnalytics.build({ orders, menu, nowMs, days,
    tzOffsetMinutes: offset,
    slaMinutes: owned.restaurant.prep_sla_minutes || 15,
    lateTargetPct: targets.lateRatePct });
   return ok({ restaurantId: owned.restaurant.id, nowMs, ...model,
    ...round20Extras(owned.restaurant, model, orders, menu, nowMs, offset,
     { withAddress: owned.role !== 'kitchen' }) });
  }
  // Round 20: measured station load per kitchen hour (prep-minutes that
  // arrived, from dish prep times x qty) against the owner's saved roster,
  // plus the digest delivery plan with its honest reason.
  //
  // The station comes from kitchenOps.stationFor, the same routing the board
  // and the order estimate use: a dish with no explicit station still lands on
  // grill/cold/pastry/bar by its category and wording. Reading item.station
  // directly put every dish with no explicit station on 'other', so a grill
  // plan was compared against zero grill minutes while the board showed the
  // grill carrying the work.
  function measuredStationLoad(orders, menu, nowMs, offset, days) {
   const since = nowMs - (days || 7) * 86400000;
   const buckets = {};
   for (const order of orders) {
    if (!order.created_at || order.created_at < since || order.created_at > nowMs) continue;
    if (order.status === 'cancelled') continue;
    const hour = new Date(order.created_at + offset * 60000).getUTCHours();
    for (const ticket of kitchenOps.stationTickets(order, { menu, nowMs })) {
     const key = hour + '|' + ticket.station;
     if (!buckets[key]) buckets[key] = { hour, station: ticket.station, orders: 0, prepMinutes: 0 };
     buckets[key].prepMinutes += ticket.workMinutes || 0;
     buckets[key].orders += 1;
    }
   }
   return Object.values(buckets);
  }
  function digestVerdict(model) {
   if (!model.target || model.target.targetPct === null) return 'no target set';
   return model.target.breached ? 'over target' : 'on target';
  }
  function round20Extras(restaurant, model, orders, menu, nowMs, offset, opts) {
   const given = opts || {};
   // The owner's address belongs to the owner and the manager who may change
   // the schedule. The kitchen tablet reads the roster and the digest's
   // verdict, never the address it could be mailed to.
   const withAddress = given.withAddress !== false;
   const roster = round20.normalizeRoster(restaurant.staffing_roster_json || {});
   const comparison = round20.rosterComparison(roster,
    measuredStationLoad(orders, menu, nowMs, offset, model.window.days));
   const settings = round22.normalizeDigestSettings(restaurant.digest_delivery_json || {});
   const stored = restaurant.digest_delivery_json || {};
   const csv = kitchenAnalytics.digestCsv(model);
   const subject = round20.digestSubject({ restaurant: { name: restaurant.name_json },
    verdict: digestVerdict(model),
    lateRatePct: Math.round((model.digest.lateRate || 0) * 1000) / 10,
    targetPct: model.target ? model.target.targetPct : null });
   const plan = round20.digestDeliveryPlan({ settings,
    mailConfigured: mailer.kind === 'provider',
    pushConfigured: !!(pushTransport && pushTransport.configured), csv });
   return {
    roster: { plan: roster, comparison, totals: round22.rosterTotals(comparison.rows) },
    digestDelivery: { settings: withAddress ? settings : { ...settings, email: '', managerEmail: '' },
     subject,
     plan: withAddress ? plan : { ...plan, to: null },
     nextAtMs: round20.nextDigestAt(settings, nowMs, offset),
     lastSentAtMs: stored.lastSentAtMs || null, lastReason: stored.lastReason || '',
     history: withAddress ? round22.digestHistoryView(stored.history, round20.nextDigestAt(settings, nowMs, offset)) : { rows: [], refusals: 0 },
     recipients: withAddress ? round22.digestRecipients(settings) : [],
     mailConfigured: mailer.kind === 'provider',
     pushConfigured: !!(pushTransport && pushTransport.configured) },
   };
  }
  async function analyticsModelFor(restaurant) {
   const nowMs = clock();
   const menu = await kitchenMenu(restaurant);
   const orderRows = await store.all('orders', { restaurant_id: restaurant.id });
   const lineRows = await store.all('order_lines', {});
   const linesByOrder = {};
   for (const line of lineRows) {
    (linesByOrder[line.order_id] = linesByOrder[line.order_id] || [])
     .push({ itemId: line.item_id, qty: line.qty, name: line.name });
   }
   const orders = orderRows.map((row) => ({ ...row, lines: linesByOrder[row.id] || [] }));
   const offset = tzOffsetMinutes(restaurant, nowMs);
   const targets = restaurant.analytics_targets_json || {};
   const model = kitchenAnalytics.build({ orders, menu, nowMs, days: 7,
    tzOffsetMinutes: offset, slaMinutes: restaurant.prep_sla_minutes || 15,
    lateTargetPct: targets.lateRatePct });
   return { nowMs, menu, orders, offset, model };
  }
  // Send (or honestly refuse) the weekly digest. Due = the most recent
  // scheduled slot has passed and no send is recorded after it; {force:true}
  // is the owner's "send now". A refusal states its reason and records it.
  async function runDigestDelivery(request, ref) {
   // Review fix 3: sending the owner's digest is an owner/manager act, not a
   // kitchen read. 'read-orders' let the shared kitchen tablet email the owner
   // on demand (and see the address it was mailed to).
   const owned = await ownedRestaurant(request, ref, 'analytics');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const { nowMs, menu, orders, offset, model } = await analyticsModelFor(owned.restaurant);
   const extras = round20Extras(owned.restaurant, model, orders, menu, nowMs, offset);
   const delivery = extras.digestDelivery;
   const stored = owned.restaurant.digest_delivery_json || {};
   const isTest = body.test === true;
   const recipients = round22.digestRecipients(delivery.settings);
   const record = async (reason, sent) => {
    await store.update('restaurants', owned.restaurant.id, {
     digest_delivery_json: { ...delivery.settings, lastReason: reason,
      // A test send never marks the weekly slot as sent.
      lastSentAtMs: sent && !isTest ? nowMs : (stored.lastSentAtMs || null),
      history: round22.appendDigestHistory(stored.history,
       { atMs: nowMs, channel: delivery.settings.channel, delivered: sent,
        reason, test: isTest, recipients, subject: delivery.subject }) },
     updated_at: nowMs });
   };
   const force = body.force === true || body.test === true;
   // Review fix 4: "Send now" is the owner asking for this digest at this
   // moment, so the schedule's on/off switch does not veto a manual send. The
   // scheduled pass keeps refusing with 'disabled' while the digest is off.
   const plan = force
    ? round20.digestDeliveryPlan({ settings: { ...delivery.settings, enabled: true },
      mailConfigured: delivery.mailConfigured, pushConfigured: delivery.pushConfigured,
      csv: kitchenAnalytics.digestCsv(model) })
    : delivery.plan;
   if (!force && delivery.settings.enabled) {
    const lastSlot = round20.nextDigestAt(delivery.settings, nowMs - 7 * 86400000, offset);
    const due = lastSlot !== null && lastSlot <= nowMs
     && !(stored.lastSentAtMs && stored.lastSentAtMs >= lastSlot);
    if (!due) {
     return ok({ delivered: false, reason: 'not-due', nextAtMs: delivery.nextAtMs,
      subject: delivery.subject, channel: delivery.settings.channel });
    }
   }
   if (!plan.ok) {
    await record(plan.reason, false);
    await audit(owned, owned.restaurant.id, 'kitchen.digest.refused', 'restaurant',
     owned.restaurant.id, { reason: plan.reason, channel: delivery.settings.channel });
    return ok({ delivered: false, reason: plan.reason,
     nextAtMs: delivery.nextAtMs, subject: delivery.subject,
     channel: delivery.settings.channel });
   }
   const csv = kitchenAnalytics.digestCsv(model);
   if (delivery.settings.channel === 'email') {
    const subject = isTest ? '[TEST] ' + delivery.subject : delivery.subject;
    let allSent = true;
    for (const recipient of (recipients.length ? recipients : [plan.to])) {
    const message = mailModule.digestEmail({ email: recipient,
     subject, csv,
     summary: model.digest.orders + ' orders measured, '
      + Math.round((model.digest.lateRate || 0) * 1000) / 10 + '% late, median cycle '
      + (model.digest.medianCycleMinutes === null ? '—' : model.digest.medianCycleMinutes + ' min') + '.' });
    const sent = await mailer.send(message);
    if (!(sent.ok && sent.delivery === 'sent')) allSent = false;
    }
    const delivered = allSent;
    await record(delivered ? 'sent' : 'mail-failed', delivered);
    await audit(owned, owned.restaurant.id, 'kitchen.digest.sent', 'restaurant',
     owned.restaurant.id, { channel: 'email', subject: delivery.subject, delivered });
    return ok({ delivered, reason: delivered ? 'sent' : 'mail-failed',
     channel: 'email', to: plan.to, recipients, test: isTest, subject: delivery.subject,
     attachment: 'kitchen-digest.csv', nextAtMs: delivery.nextAtMs });
   }
   const subs = (await store.all('push_subscriptions', { restaurant_id: owned.restaurant.id }))
    .filter((sub) => !sub.guest_profile_id);
   if (!subs.length) {
    await record('no-subscription', false);
    return ok({ delivered: false, reason: 'no-subscription', channel: 'push',
     subject: delivery.subject, nextAtMs: delivery.nextAtMs });
   }
   let sentCount = 0;
   for (const sub of subs) {
    const result = await pushTransport.deliver(
     { kind: 'digest', title: delivery.subject,
       body: model.digest.orders + ' orders · '
        + Math.round((model.digest.lateRate || 0) * 1000) / 10 + '% late',
       push: { title: delivery.subject, body: model.digest.orders + ' orders measured',
        tag: 'kitchen-digest', data: { kind: 'digest' }, url: 'admin.html#publishing' } },
     { endpoint: sub.endpoint, keys: sub.keys_json || {}, prefs: sub.prefs_json || {} },
     { nowMs, attempt: 1 });
    if (result.delivery === 'sent') sentCount += 1;
    if (result.reason === 'subscription-gone') await store.remove('push_subscriptions', sub.id);
   }
   const delivered = sentCount > 0;
   await record(delivered ? 'sent' : 'push-failed', delivered);
   await audit(owned, owned.restaurant.id, 'kitchen.digest.sent', 'restaurant',
    owned.restaurant.id, { channel: 'push', subject: delivery.subject, delivered, sentCount });
   return ok({ delivered, reason: delivered ? 'sent' : 'push-failed', channel: 'push',
    sentCount, subject: delivery.subject, nextAtMs: delivery.nextAtMs });
  }
  async function kitchenEstimate(request, ref) {
   const restaurant = await restaurantByRef(ref);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const body = request.body || {};
   const lines = Array.isArray(body.lines) ? body.lines : [];
   const menu = await kitchenMenu(restaurant);
   const active = await activeKitchenOrders(restaurant.id);
   const nowMs = clock();
   const admission = kitchenOps.admitOrder({ lines, activeOrders: active, menu, nowMs,
    ...capacityOf(restaurant) });
   return ok({ restaurantId: restaurant.id, nowMs,
    admitted: admission.admitted, paused: admission.paused, reason: admission.reason || '',
    reopenAtMs: admission.reopenAtMs || null,
    estimateMinutes: admission.estimate ? admission.estimate.minutes : null,
    queueMinutes: admission.queue ? admission.queue.minutes : null,
    readyAtMs: admission.queue ? admission.queue.readyAtMs : null,
    capacity: admission.capacity });
  }
  // ---- guest v4 routes ---------------------------------------------------------
  async function touchGuest(row) {
   try { await store.update('guest_profiles', row.id, { last_active_at: clock() }); } catch (e) { /* best effort */ }
  }
  function guestConsentOf(row) {
   return guestPortability.normalizeConsent(row.consent_json || {});
  }
  // Orders and bookings the platform holds for this guest, in export shape:
  // the facts a person would want back, not internal columns.
  async function guestOrdersOf(found) {
   // Orders are tied to the profile row (guest_profile_id) and to a hashed key;
   // both are the same guest, so an export reads whichever it finds.
   const rows = (await store.all('orders', { guest_profile_id: found.row.id }))
    .sort((a, b) => a.created_at - b.created_at);
   // Lines live in their own table; lines_json is only the legacy mirror.
   const lineRows = await store.all('order_lines', {});
   return rows.map((row) => {
    const own = lineRows.filter((line) => line.order_id === row.id);
    const lines = own.length ? own.map((line) => ({ itemId: line.item_id,
     name: line.name || null, qty: line.qty || 1, priceMinor: line.price_minor || 0 }))
     : (row.lines_json || []).map((line) => ({ itemId: line.itemId || line.item_id,
      name: line.name || null, qty: line.qty || 1, priceMinor: line.priceMinor || 0 }));
    return { id: row.id, restaurantId: row.restaurant_id,
     status: row.status, table: row.table_label || row.table || null, createdAtMs: row.created_at,
     readyAtMs: row.ready_at || null, totalMinor: row.total_minor || 0,
     currency: row.currency || null, lines };
   });
  }
  async function guestBookingsOf(found) {
   const all = await store.all('bookings', {});
   return all.filter((row) => row.guest_profile_id === found.row.id
    || row.guest_code === found.code || row.code === found.code)
    .sort((a, b) => (a.starts_at || 0) - (b.starts_at || 0))
    .map((row) => ({ id: row.id, restaurantId: row.restaurant_id, partySize: row.party_size || null,
     startsAtMs: row.starts_at || null, status: row.status || null,
     name: row.name || null, note: row.note || '' }));
  }
  // Keep my profile: the guest answers the retention warning by touching their
  // record, which restarts the clock and says when it now runs out.
  async function guestKeepProfile(request, rawCode) {
   const body = request.body || {};
   const found = await guestProfileByCode(rawCode || body.code);
   if (found.error) return found.error;
   const days = Number.isInteger(body.retentionDays) ? Math.max(1, Math.min(3650, body.retentionDays)) : null;
   const patch = { last_active_at: clock(), updated_at: clock() };
   if (days) patch.retention_days = days;
   const updated = await store.update('guest_profiles', found.row.id, patch);
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(null, null, 'guest.keep-profile', 'guest_profile', found.row.id, { retentionDays: days });
   const retention = guestPortability.retentionState({
    lastActiveAt: updated.row.last_active_at || updated.row.updated_at,
    retentionDays: updated.row.retention_days || 365 }, { nowMs: clock() });
   return ok({ code: found.code, kept: true, retention });
  }
  async function guestExportFile(request, rawCode) {
   const body = request.body || {};
   const found = await guestProfileByCode(rawCode || body.code);
   if (found.error) return found.error;
   await touchGuest(found.row);
   const shares = await store.all('guest_shares', { profile_id: found.row.id });
   const conflicts = await store.all('guest_conflicts', { profile_id: found.row.id });
   // The platform holds orders and bookings this guest made with their code;
   // an export that left them out was not an export of their record.
   const orders = await guestOrdersOf(found);
   const bookings = await guestBookingsOf(found);
   const file = guestPortability.buildExport({
    state: guestSync.cleanState(found.row.data_json),
    consent: guestConsentOf(found.row),
    notificationPrefs: (found.row.consent_json || {}).notificationPrefs || null,
    lastActiveAt: found.row.last_active_at || found.row.updated_at,
    retentionDays: found.row.retention_days || 365,
    shares: shares.length, conflicts: conflicts.length,
    orders, bookings,
   }, { nowMs: clock() });
   return ok({ file, export: file, filename: guestPortability.exportFileName(file),
    contentType: 'application/json' });
  }
  async function guestImport(request, rawCode) {
   const body = request.body || {};
   const found = await guestProfileByCode(rawCode || body.code);
   if (found.error) return found.error;
   const incoming = body.file || body.export || body.data || body;
   const merged = guestPortability.mergeImport({
    state: guestSync.cleanState(found.row.data_json),
    consent: guestConsentOf(found.row),
    retentionDays: found.row.retention_days || 365,
   }, incoming, { nowMs: clock() });
   if (!merged.ok) return fail(400, merged.error || 'invalid-export', merged.message || 'That export file could not be imported.');
   const data = { ...guestSync.cleanState(merged.state), updatedAt: clock() };
   const consent = { ...merged.consent,
    notificationPrefs: (found.row.consent_json || {}).notificationPrefs || merged.notificationPrefs || undefined };
   const updated = await store.update('guest_profiles', found.row.id, {
    data_json: data, consent_json: consent, updated_at: clock(), last_active_at: clock(),
    retention_days: merged.retentionDays || found.row.retention_days || 365 });
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(null, null, 'guest.import', 'guest_profile', found.row.id,
    { added: merged.counts, duplicatesSkipped: merged.duplicatesSkipped });
   return ok({ code: found.code, state: data, consent: guestConsentOf(updated.row),
    added: merged.counts, counts: merged.counts, duplicatesSkipped: merged.duplicatesSkipped,
    conflicts: merged.conflicts || [] });
  }
  async function guestConsent(request, rawCode) {
   const body = request.body || {};
   const found = await guestProfileByCode(rawCode || body.code);
   if (found.error) return found.error;
   if (request.method === 'GET') {
    return ok({ code: found.code, consent: guestConsentOf(found.row),
     notificationPrefs: (found.row.consent_json || {}).notificationPrefs || null,
     retention: guestPortability.retentionState({
      lastActiveAt: found.row.last_active_at || found.row.updated_at,
      retentionDays: found.row.retention_days || 365 }, { nowMs: clock() }) });
   }
   let consent = guestConsentOf(found.row);
   if (body.consent) consent = guestPortability.setConsent(consent, body.consent, clock());
   if (body.analytics !== undefined) consent = guestPortability.setConsent(consent, { analytics: body.analytics === true }, clock());
   if (body.notifications) consent = guestPortability.setConsent(consent, { notifications: body.notifications }, clock());
   const stored = { ...consent };
   if (body.notificationPrefs !== undefined) {
    stored.notificationPrefs = pushModule.normalizePreferences(body.notificationPrefs);
   } else if ((found.row.consent_json || {}).notificationPrefs) {
    stored.notificationPrefs = found.row.consent_json.notificationPrefs;
   }
   const patch = { consent_json: stored, updated_at: clock(), last_active_at: clock() };
   if (Number.isInteger(body.retentionDays)) {
    patch.retention_days = Math.max(1, Math.min(3650, body.retentionDays));
   }
   const updated = await store.update('guest_profiles', found.row.id, patch);
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   return ok({ code: found.code, consent: guestConsentOf(updated.row),
    notificationPrefs: stored.notificationPrefs || null,
    retentionDays: updated.row.retention_days });
  }
  async function guestAudit(request, rawCode) {
   const body = request.body || {};
   const found = await guestProfileByCode(rawCode || body.code);
   if (found.error) return found.error;
   const shares = await store.all('guest_shares', { profile_id: found.row.id });
   const conflicts = await store.all('guest_conflicts', { profile_id: found.row.id });
   const view = guestPortability.auditView({
    state: guestSync.cleanState(found.row.data_json),
    consent: guestConsentOf(found.row),
    lastActiveAt: found.row.last_active_at || found.row.updated_at,
    retentionDays: found.row.retention_days || 365,
    createdAt: found.row.created_at,
    shares, conflicts,
   }, { nowMs: clock(), lang: text((request.query || {}).lang) || 'en' });
   return ok({ audit: view, ...view });
  }
  async function guestRetentionRun(request) {
   const body = request.body || {};
   const nowMs = Number.isFinite(body.nowMs) ? Math.round(body.nowMs) : clock();
   const rows = await store.all('guest_profiles', {});
   const warned = []; const deleted = [];
   for (const row of rows) {
    const decision = guestPortability.sweepDecision({
     lastActiveAt: row.last_active_at || row.updated_at,
     retentionDays: row.retention_days || 365,
    }, { nowMs, lang: text(body.lang) || 'en' });
    if (decision.action === 'warn') {
     warned.push({ profileId: row.id, notice: decision.notice, deleteAtMs: decision.deleteAt || null });
    } else if (decision.action === 'delete') {
     for (const share of await store.all('guest_shares', { profile_id: row.id })) {
      await store.remove('guest_shares', share.id);
     }
     for (const conflict of await store.all('guest_conflicts', { profile_id: row.id })) {
      await store.remove('guest_conflicts', conflict.id);
     }
     for (const sub of await store.all('push_subscriptions', { guest_profile_id: row.id })) {
      await store.remove('push_subscriptions', sub.id);
     }
     await store.remove('guest_profiles', row.id);
     await audit(null, null, 'guest.retention.delete', 'guest_profile', row.id,
      { retentionDays: row.retention_days || 365 });
     deleted.push({ profileId: row.id, notice: decision.notice, deletedAtMs: nowMs });
    }
   }
   return ok({ nowMs, warned, deleted, warnedCount: warned.length, deletedCount: deleted.length });
  }


  // ---- round 15: notifications + kitchen SLA ------------------------------
  // raiseNotification(order, restaurant, kind): build the message, write one
  // row keyed by `<orderId>:<kind>` (unique, so a second call is a duplicate),
  // then attempt delivery (round 16: preferences/quiet-hours suppression,
  // real push when configured, retry queue + delivery log on failure).
  async function raiseNotification(order, restaurant, kind, extra) {
   const model = notifyModule.build({ kind, order: { ...order, table: order.table_label },
    restaurant: { id: restaurant.id, name: restaurant.name_json, whatsapp: restaurant.whatsapp },
    lang: (extra && extra.lang) || 'en', lateByMinutes: extra && extra.lateByMinutes,
    slaMinutes: extra && extra.slaMinutes });
   const existing = await store.first('notifications', { dedupe_key: model.dedupeKey });
   if (existing) {
    return { ...notificationView(existing), duplicate: true,
     deepLink: (existing.payload_json || {}).deepLink || '' };
   }
   const row = { id: store.nextId('ntf'), restaurant_id: restaurant.id, order_id: order.id,
    kind, channel: model.channel, status: 'queued',
    dedupe_key: model.dedupeKey, to_label: model.to ? model.to.slice(0, 24) : '',
    payload_json: { title: model.title, body: model.body, text: model.text, deepLink: model.deepLink,
     push: model.push, channel: model.channel },
    attempts: 0, created_at: clock(), updated_at: clock() };
   const inserted = await insertRow('notifications', row);
   if (inserted.error) return { error: inserted.error };
   const outcome = await attemptDelivery(inserted.row, restaurant, order, model);
   await audit(null, restaurant.id, 'order.notify', 'order', order.id,
    { kind, channel: outcome.row.channel, delivery: outcome.delivery,
     reason: outcome.reason || '' });
   return { ...notificationView(outcome.row), duplicate: false,
    delivery: outcome.delivery, deepLink: model.deepLink };
  }
  function slaMinutesOf(restaurant) { return slaModule.clampMinutes(restaurant && restaurant.prep_sla_minutes); }
  async function ordersWithSla(restaurant, rows, nowMs) {
   const minutes = slaMinutesOf(restaurant);
   return rows.map((row) => {
    const model = slaModule.of({ ...row, status: row.status }, { nowMs, minutes });
    return { ...orderViewSync(row), sla: model, late: model.late };
   });
  }
  // A synchronous view for the SLA list: orderView is async (it reads lines),
  // so the SLA summary carries the fields the board needs and nothing else.
  function orderViewSync(row) {
   return { id: row.id, status: row.status, table: row.table_label, mode: row.mode,
    totalMinor: row.total_minor, currency: row.currency, createdAt: row.created_at,
    updatedAt: row.updated_at, slaMinutes: Number.isFinite(row.sla_minutes) ? row.sla_minutes : null,
    prepStartedAt: row.prep_started_at || null, readyAt: row.ready_at || null,
    lateFlaggedAt: row.late_flagged_at || null, guest: { name: row.guest_name, phone: row.guest_phone } };
  }
  async function kitchenSla(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const query = request.query || {};
   const nowMs = numberOrNull(query.nowMs);
   const at = nowMs === null ? clock() : Math.round(nowMs);
   const minutes = slaMinutesOf(owned.restaurant);
   const rows = (await store.all('orders', { restaurant_id: owned.restaurant.id }))
    .filter((row) => ['new', 'preparing', 'ready', 'done', 'cancelled'].indexOf(row.status) !== -1)
    .filter((row) => (query.includeFinished === 'true' ? true : ['done', 'cancelled'].indexOf(row.status) === -1))
    .sort((a, b) => a.created_at - b.created_at);
   const orders = await ordersWithSla(owned.restaurant, rows, at);
   const summary = slaModule.summary(rows, { nowMs: at, minutes });
   return ok({ restaurantId: owned.restaurant.id, nowMs: at, minutes,
    summary, late: orders.filter((entry) => entry.late), orders });
  }
  // The escalation pass: whatever is late and has not been flagged yet gets one
  // audit row (and one owner notification), stamped so a second pass over the
  // same order writes nothing. This is the note the owner reads the morning
  // after a bad service, which is why it is an audit row and not a toast.
  async function escalateLateOrders(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const nowMs = Number.isFinite(body.nowMs) ? Math.round(body.nowMs) : clock();
   const minutes = slaMinutesOf(owned.restaurant);
   const rows = (await store.all('orders', { restaurant_id: owned.restaurant.id }))
    .filter((row) => ['new', 'preparing'].indexOf(row.status) !== -1);
   const escalated = [];
   for (const row of rows) {
    const model = slaModule.of({ ...row, status: row.status }, { nowMs, minutes });
    if (!model.late) continue;
    if (Number.isFinite(row.late_flagged_at)) continue;
    const updated = await store.update('orders', row.id, { late_flagged_at: nowMs, updated_at: nowMs });
    if (!updated.ok) continue;
    const notification = await raiseNotification(updated.row, owned.restaurant, 'order-late',
     { lateByMinutes: model.lateByMinutes, slaMinutes: minutes });
    await audit(owned, owned.restaurant.id, 'order.sla.late', 'order', row.id,
     { lateByMinutes: model.lateByMinutes, minutes, dueAtMs: model.dueAtMs,
      notified: !!(notification && !notification.error) });
    escalated.push({ id: row.id, lateByMinutes: model.lateByMinutes, dueAtMs: model.dueAtMs,
     notification: notification && !notification.error ? notification.dedupeKey : null });
   }
   return ok({ restaurantId: owned.restaurant.id, nowMs, minutes, escalated,
    count: escalated.length });
  }
  async function listNotifications(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const query = request.query || {};
   const limitRaw = numberOrNull(query.limit);
   const limit = limitRaw === null ? 50 : Math.max(1, Math.min(200, Math.round(limitRaw)));
   const rows = (await store.all('notifications', { restaurant_id: owned.restaurant.id }))
    .filter((row) => (!query.kind || row.kind === query.kind))
    .filter((row) => (!query.orderId || row.order_id === query.orderId))
    .sort((a, b) => b.created_at - a.created_at).slice(0, limit);
   return ok({ restaurantId: owned.restaurant.id, count: rows.length, limit,
    notifications: rows.map(notificationView) });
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
   await audit(null, restaurant.id, 'booking.create', 'booking', inserted.row.id, { party: body.party });
   return ok({ booking: { id: inserted.row.id, atMs: inserted.row.at_ms, party: inserted.row.party, status: inserted.row.status } }, 201);
  }
  async function patchBooking(request, id) {
   const booking = await store.get('bookings', id);
   if (!booking) return fail(404, 'not-found', 'No such booking.');
   const owned = await ownedRestaurant(request, booking.restaurant_id, 'bookings');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   if (!BOOKING_STATUSES.includes(body.status)) {
    return fail(400, 'invalid-body', 'status: must be one of ' + BOOKING_STATUSES.join(', '));
   }
   if (body.status === booking.status) return ok({ booking: { id: booking.id, status: booking.status }, idempotent: true });
   if (booking.status !== 'pending') {
    return fail(409, 'invalid-transition', 'A ' + booking.status + ' booking cannot move to ' + body.status + '.',
     { from: booking.status, to: body.status, allowed: [] });
   }
   const result = await store.update('bookings', id, { status: body.status });
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   await audit(owned, booking.restaurant_id, 'booking.status', 'booking', id,
    { from: booking.status, to: body.status });
   return ok({ booking: { id: result.row.id, status: result.row.status } });
  }
  async function listBookings(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId, 'bookings');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = (await store.all('bookings', { restaurant_id: owned.restaurant.id })).sort((a, b) => a.at_ms - b.at_ms);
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
   await audit(null, restaurant.id, 'service.create', 'service_request', inserted.row.id, { kind });
   return ok({ request: { id: inserted.row.id, kind: inserted.row.kind, status: inserted.row.status } }, 201);
  }
  async function patchService(request, id) {
   const row = await store.get('service_requests', id);
   if (!row) return fail(404, 'not-found', 'No such request.');
   const owned = await ownedRestaurant(request, row.restaurant_id, 'service');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   if (!SERVICE_STATUSES.includes(body.status)) {
    return fail(400, 'invalid-body', 'status: must be one of ' + SERVICE_STATUSES.join(', '));
   }
   if (body.status === row.status) return ok({ request: { id: row.id, status: row.status }, idempotent: true });
   const allowed = { waiting: ['acknowledged', 'done'], acknowledged: ['done'], done: [] }[row.status] || [];
   if (allowed.indexOf(body.status) === -1) {
    return fail(409, 'invalid-transition', 'A ' + row.status + ' request cannot move to ' + body.status + '.',
     { from: row.status, to: body.status, allowed });
   }
   const result = await store.update('service_requests', id, { status: body.status, updated_at: clock() });
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   await audit(owned, row.restaurant_id, 'service.status', 'service_request', id,
    { from: row.status, to: body.status });
   return ok({ request: { id: result.row.id, status: result.row.status } });
  }
  async function listService(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId, 'service');
   restaurantId = owned.restaurant ? owned.restaurant.id : restaurantId;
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
   await audit(null, restaurant.id, 'feedback.create', 'feedback', inserted.row.id, { stars: body.stars });
   return ok({ feedback: { id: inserted.row.id, stars: inserted.row.stars } }, 201);
  }
  async function listFeedback(request, restaurantId) {
   const owned = await ownedRestaurant(request, restaurantId, 'feedback');
   restaurantId = owned.restaurant ? owned.restaurant.id : restaurantId;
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
    // Round 14 review fix: the account role is never client-chosen. A
    // self-registered account is an owner of its own restaurants; staff
    // access to somebody else's comes only from an accepted invite.
    role: 'owner', created_at: nowMs,
   });
   if (inserted.error) return inserted.error;
   const created = await createSession(inserted.row, null);
   if (created.error) return created.error;
   await audit({ owner: inserted.row, role: 'owner' }, null, 'owner.register', 'owner', inserted.row.id, {});
   return ok(await sessionPayload(created.record, inserted.row, null, { registered: true }), 201);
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
  // ---- round 14: menu versions -------------------------------------------
  function stableStringify(value) {
   if (value === null || typeof value !== 'object') return JSON.stringify(value);
   if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
   return '{' + Object.keys(value).sort()
    .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  }
  async function fingerprint(snapshot) { return auth.hashToken(stableStringify(snapshot)); }
  function snapshotRestaurant(id, slug, fields, heroItemId) {
   return {
    id, slug, name: fields.name_json, city: fields.city, country: fields.country,
    lat: fields.lat, lng: fields.lng, currency: fields.currency, timezone: fields.timezone,
    whatsapp: fields.whatsapp, hours: fields.hours_json, cuisines: fields.cuisines_json,
    photo: fields.photo, published: fields.published === 1 || fields.published === true,
    heroItemId: heroItemId || '',
   };
  }
  // One canonical category shape for a snapshot, whether it comes from the
  // published document or from the tables: the fingerprint that answers "is
  // the live menu still this version" must not change because a reader
  // exposes one field more than another.
  function snapshotCategory(entry) {
   const name = entry.name || entry.name_json || {};
   const focal = entry.focal !== undefined && entry.focal !== null ? entry.focal
    : (entry.focal_x === undefined || entry.focal_x === null ? null
     : { x: entry.focal_x, y: entry.focal_y });
   return {
    id: entry.id, name, sort: entry.sort || 0, photo: entry.photo || '',
    focal, alt: entry.alt || entry.alt_json || {},
    hidden: entry.hidden === true || entry.hidden === 1,
   };
  }
  async function snapshotFromDb(row) {
   const menu = await menuOf(row.id, { includeHidden: true });
   return {
    restaurant: snapshotRestaurant(row.id, row.slug, row, row.hero_item_id),
    categories: menu.categories.map(snapshotCategory), items: menu.items,
   };
  }
  function dishName(item) {
   const name = item && item.name && typeof item.name === 'object' ? item.name : {};
   return name.en || Object.values(name)[0] || (item && item.id) || '';
  }
  // diffMenus(before, after): added = in after only, removed = in before
  // only, changed = same id, different dish fields (price named per dish).
  function diffMenus(before, after) {
   const beforeItems = new Map(((before && before.items) || []).map((item) => [item.id, item]));
   const afterItems = new Map(((after && after.items) || []).map((item) => [item.id, item]));
   const beforeCats = new Set(((before && before.categories) || []).map((cat) => cat.id));
   const afterCats = new Set(((after && after.categories) || []).map((cat) => cat.id));
   const fields = ['name', 'desc', 'priceMinor', 'categoryId', 'available', 'special',
    'photo', 'photoVariants', 'photoVariant', 'focal', 'alt', 'allergens', 'sort', 'prepMinutes', 'station'];
   const dishes = [];
   for (const [id, item] of afterItems) {
    const prior = beforeItems.get(id);
    if (!prior) { dishes.push({ id, name: dishName(item), change: 'added', changes: {} }); continue; }
    const changes = {};
    for (const field of fields) {
     if (stableStringify(prior[field] === undefined ? null : prior[field]) !==
      stableStringify(item[field] === undefined ? null : item[field])) {
      changes[field] = { from: prior[field] === undefined ? null : prior[field],
       to: item[field] === undefined ? null : item[field] };
     }
    }
    if (Object.keys(changes).length) dishes.push({ id, name: dishName(item), change: 'changed', changes });
   }
   for (const [id, item] of beforeItems) {
    if (!afterItems.has(id)) dishes.push({ id, name: dishName(item), change: 'removed', changes: {} });
   }
   const names = (change) => dishes.filter((dish) => dish.change === change).map((dish) => dish.name);
   const counts = {
    added: names('added').length, changed: names('changed').length, removed: names('removed').length,
    priceChanged: dishes.filter((dish) => dish.changes.priceMinor).length,
    categoriesAdded: [...afterCats].filter((id) => !beforeCats.has(id)).length,
    categoriesRemoved: [...beforeCats].filter((id) => !afterCats.has(id)).length,
   };
   const lines = dishes.map((dish) => ({ kind: dish.change, id: dish.id, name: dish.name,
    fields: Object.keys(dish.changes),
    beforePriceMinor: dish.changes.priceMinor ? dish.changes.priceMinor.from
     : (beforeItems.get(dish.id) ? beforeItems.get(dish.id).priceMinor : null),
    afterPriceMinor: dish.changes.priceMinor ? dish.changes.priceMinor.to
     : (afterItems.get(dish.id) ? afterItems.get(dish.id).priceMinor : null) }));
   return {
    counts, dishes, lines,
    priceChanges: counts.priceChanged,
    addedNames: names('added'), changedNames: names('changed'), removedNames: names('removed'),
    dishNames: dishes.map((dish) => dish.name),
    added: dishes.filter((dish) => dish.change === 'added'),
    changed: dishes.filter((dish) => dish.change === 'changed'),
    removed: dishes.filter((dish) => dish.change === 'removed'),
    addedDishNames: names('added'), changedDishNames: names('changed'), removedDishNames: names('removed'),
    itemCount: afterItems.size, categoryCount: afterCats.size,
    text: counts.added + ' added, ' + counts.changed + ' changed' +
     (counts.changed ? ' (' + names('changed').join(', ') + ')' : '') + ', ' + counts.removed + ' removed',
   };
  }
  function versionView(row, currentId, includeSnapshot) {
   const summary = row.summary_json || {};
   const view = {
    id: row.id, versionId: row.id, version: row.version_no, versionNo: row.version_no,
    restaurantId: row.restaurant_id, source: row.source,
    rolledBackFrom: row.rolled_back_from || null,
    createdAt: row.created_at, publishedAt: row.created_at, atMs: row.created_at,
    actor: { id: row.actor_id || '', email: row.actor_email || '' }, actorEmail: row.actor_email || '',
    summary, counts: summary.counts || summary,
    itemCount: summary.itemCount === undefined ? null : summary.itemCount,
    categoryCount: summary.categoryCount === undefined ? null : summary.categoryCount,
    current: currentId ? row.id === currentId : false,
   };
   if (includeSnapshot !== false) { view.snapshot = row.snapshot_json || {}; view.document = view.snapshot; }
   return view;
  }
  async function latestVersion(restaurantId) {
   const rows = await store.all('menu_versions', { restaurant_id: restaurantId });
   return rows.sort((a, b) => b.version_no - a.version_no)[0] || null;
  }
  async function createVersion(restaurantId, snapshot, summary, source, rolledBackFrom, actor) {
   const latest = await latestVersion(restaurantId);
   const inserted = await insertRow('menu_versions', {
    id: store.nextId('ver'), restaurant_id: restaurantId,
    version_no: latest ? latest.version_no + 1 : 1,
    source: source || 'publish', rolled_back_from: rolledBackFrom || null,
    summary_json: summary, snapshot_json: snapshot,
    actor_id: actor.id || '', actor_email: actor.email || '', created_at: clock(),
   });
   return inserted;
  }
  // Normalise + validate a whole menu document WITHOUT writing anything
  // (round-13 defect: publish mutated the restaurant, then failed on a bad
  // dish, leaving a half-published menu and — now — would have audited it).
  async function normalizeMenuDoc(body, row, slug, restaurantId) {
   const source = body.restaurant && typeof body.restaurant === 'object' ? body.restaurant : {};
   const name = localized(source.name) || (row ? row.name_json : null);
   if (!name) return { error: fail(400, 'invalid-body', 'restaurant.name: at least one language is required') };
   const city = text(source.city) || (row ? row.city : '');
   if (!city) return { error: fail(400, 'invalid-body', 'restaurant.city: required') };
   const lat = source.lat === undefined ? (row ? row.lat : null) : numberOrNull(source.lat);
   const lng = source.lng === undefined ? (row ? row.lng : null) : numberOrNull(source.lng);
   if (!geo.validCoord({ lat, lng })) {
    return { error: fail(400, 'invalid-body', 'restaurant.lat/lng: a point on the map is required') };
   }
   const fields = {
    name_json: name, city,
    country: (text(source.country) || (row ? row.country : 'MA')).toUpperCase(),
    lat, lng,
    currency: (text(source.currency) || (row ? row.currency : 'MAD')).toUpperCase(),
    timezone: text(source.timezone) || (row ? row.timezone : 'Africa/Casablanca'),
    whatsapp: source.whatsapp === undefined ? (row ? row.whatsapp : '')
     : text(source.whatsapp).replace(/[^0-9]/g, ''),
    hours_json: source.hours && typeof source.hours === 'object' ? source.hours : (row ? row.hours_json : {}),
    cuisines_json: source.cuisines === undefined ? (row ? row.cuisines_json : []) : cuisineList(source.cuisines),
    photo: text(source.photo) || (row ? row.photo : ''),
    published: source.published === undefined ? (row ? row.published : 1) : (source.published === false ? 0 : 1),
   };
   const existingCategories = row ? await store.all('categories', { restaurant_id: row.id }) : [];
   const existingItems = row ? await store.all('items', { restaurant_id: row.id }) : [];
   const categoryById = new Map();
   if (Array.isArray(body.categories)) {
    for (const entry of body.categories) {
     if (!entry || typeof entry !== 'object') continue;
     const localId = text(entry.id) || slugify(entry.name && (entry.name.en || Object.values(entry.name)[0]));
     const id = platformId(restaurantId, localId);
     if (!id) continue;
     const categoryName = localized(entry.name);
     if (!categoryName) return { error: fail(400, 'invalid-body', 'categories: every category needs a name') };
     const previous = existingCategories.find((row) => row.id === id) || null;
     const focal = entry.focal && typeof entry.focal === 'object' ? entry.focal : null;
     const photoVariants = entry.photoVariants && typeof entry.photoVariants === 'object'
      ? normalizeVariants(entry.photoVariants) : null;
     categoryById.set(id, {
      id, restaurant_id: restaurantId, name_json: categoryName,
      sort: Number.isInteger(entry.sort) ? entry.sort : 0,
      photo: entry.photo === undefined ? (previous ? previous.photo : '') : text(entry.photo),
      photo_variants_json: photoVariants || (previous ? previous.photo_variants_json : {}),
      focal_x: focal ? Math.max(0, Math.min(1, Number(focal.x))) : (previous ? previous.focal_x : null),
      focal_y: focal ? Math.max(0, Math.min(1, Number(focal.y))) : (previous ? previous.focal_y : null),
      alt_json: entry.alt && typeof entry.alt === 'object' ? localized(entry.alt) || {}
       : (previous ? previous.alt_json : {}),
      hidden: entry.hidden === undefined ? (previous ? previous.hidden : 0) : (entry.hidden ? 1 : 0),
     });
    }
   } else {
    for (const cat of existingCategories) categoryById.set(cat.id, { ...cat });
   }
   const itemById = new Map();
   if (Array.isArray(body.items)) {
    for (const entry of body.items) {
     if (!entry || typeof entry !== 'object') continue;
     const localId = text(entry.id) || slugify(entry.name && (entry.name.en || Object.values(entry.name)[0]));
     const id = platformId(restaurantId, localId);
     if (!id) continue;
     const itemName = localized(entry.name);
     if (!itemName) return { error: fail(400, 'invalid-body', 'items: every item needs a name') };
     const categoryId = platformId(restaurantId, text(entry.categoryId));
     if (!categoryById.has(categoryId)) {
      return { error: fail(400, 'invalid-body',
       'items: categoryId "' + text(entry.categoryId) + '" is not a category of this restaurant') };
     }
     const price = money(entry.priceMinor, 'priceMinor');
     if (!price.ok) return { error: fail(400, 'invalid-body', price.message) };
     if (price.value <= 0) return { error: fail(400, 'invalid-body', 'items: priceMinor must be greater than zero') };
     const focal = entry.focal === undefined || entry.focal === null ? null : entry.focal;
     if (focal && (!Number.isFinite(focal.x) || !Number.isFinite(focal.y) ||
      focal.x < 0 || focal.x > 1 || focal.y < 0 || focal.y > 1)) {
      return { error: fail(400, 'invalid-body', 'items: focal x and y must be between 0 and 1') };
     }
     const variants = normalizeVariants(entry.photoVariants || entry.variants);
     const wantedVariant = text(entry.photoVariant || entry.variant);
     if (wantedVariant && PHOTO_VARIANTS.indexOf(wantedVariant) !== -1 && variants[wantedVariant]) {
      variants._selected = wantedVariant;
     }
     itemById.set(id, {
      id, restaurant_id: restaurantId, category_id: categoryId,
      name_json: itemName, desc_json: localized(entry.desc) || {},
      price_minor: price.value, available: entry.available === false ? 0 : 1,
      special: entry.special === true ? 1 : 0,
      photo: text(entry.photo) || (variants._selected ? variants[variants._selected].url : ''),
      photo_variants_json: variants,
      focal_x: focal ? focal.x : null, focal_y: focal ? focal.y : null,
      alt_json: localized(entry.alt) || {},
      allergens_json: Array.isArray(entry.allergens) ? entry.allergens : [],
      prep_minutes: Number.isInteger(entry.prepMinutes) ? Math.max(0, Math.min(240, entry.prepMinutes)) : 0,
      station: text(entry.station).slice(0, 24),
      sort: Number.isInteger(entry.sort) ? entry.sort : 0,
     });
    }
   } else {
    for (const item of existingItems) itemById.set(item.id, { ...item });
   }
   let heroItemId = row ? row.hero_item_id : null;
   if (source.heroItemId !== undefined) {
    const wanted = platformId(restaurantId, text(source.heroItemId));
    heroItemId = wanted && itemById.has(wanted) ? wanted : null;
   } else if (heroItemId && !itemById.has(heroItemId)) heroItemId = null;
   const categories = [...categoryById.values()].sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1));
   const items = [...itemById.values()].sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1));
   const snapshot = {
    restaurant: snapshotRestaurant(restaurantId, slug, fields, heroItemId),
    categories: categories.map(snapshotCategory),
    items: items.map(itemView),
   };
   return { fields, categories, items, heroItemId, snapshot, existingCategories, existingItems };
  }
  function menuCounts(normalized) {
   const count = (proposed, existing) => {
    const existingIds = new Set(existing.map((row) => row.id));
    const proposedIds = new Set(proposed.map((row) => row.id));
    return {
     created: proposed.filter((row) => !existingIds.has(row.id)).length,
     updated: proposed.filter((row) => existingIds.has(row.id)).length,
     removed: existing.filter((row) => !proposedIds.has(row.id)).length,
    };
   };
   return {
    categories: count(normalized.categories, normalized.existingCategories),
    items: count(normalized.items, normalized.existingItems),
   };
  }
  async function applyMenu(row, ownerId, slug, normalized, nowMs) {
   const counts = menuCounts(normalized);
   let restaurant = row;
   const fields = { ...normalized.fields, hero_item_id: normalized.heroItemId, updated_at: nowMs };
   if (!restaurant) {
    const inserted = await insertRow('restaurants', {
     id: normalized.snapshot.restaurant.id, owner_id: ownerId, slug, ...fields, created_at: nowMs,
    });
    if (inserted.error) return inserted;
    restaurant = inserted.row;
   } else {
    const updated = await store.update('restaurants', restaurant.id, fields);
    if (!updated.ok) return { error: fail(400, 'invalid-row', updated.errors.join('; '), { fields: updated.errors }) };
    restaurant = updated.row;
   }
   for (const cat of normalized.categories) {
    const existing = await store.get('categories', cat.id);
    const patch = { name_json: cat.name_json, sort: cat.sort, photo: cat.photo || '',
     photo_variants_json: cat.photo_variants_json || {},
     focal_x: cat.focal_x === undefined ? null : cat.focal_x,
     focal_y: cat.focal_y === undefined ? null : cat.focal_y,
     alt_json: cat.alt_json || {}, hidden: cat.hidden ? 1 : 0 };
    const result = existing ? await store.update('categories', cat.id, patch)
     : await store.insert('categories', { ...cat, ...patch });
    if (!result.ok) return { error: fail(400, 'invalid-row', result.errors.join('; ')) };
   }
   for (const item of normalized.items) {
    const existing = await store.get('items', item.id);
    const { id, restaurant_id, ...patch } = item;
    const result = existing ? await store.update('items', item.id, patch)
     : await store.insert('items', item);
    if (!result.ok) return { error: fail(400, 'invalid-row', result.errors.join('; ')) };
   }
   // Items before categories: deleting a category cascades to its items,
   // which would eat dishes the document kept under another category.
   const keptItems = new Set(normalized.items.map((item) => item.id));
   for (const existing of await store.all('items', { restaurant_id: restaurant.id })) {
    if (!keptItems.has(existing.id)) await store.remove('items', existing.id);
   }
   const keptCategories = new Set(normalized.categories.map((cat) => cat.id));
   for (const existing of await store.all('categories', { restaurant_id: restaurant.id })) {
    if (!keptCategories.has(existing.id)) await store.remove('categories', existing.id);
   }
   return { row: restaurant, counts };
  }
  // Publish: one request carries the whole menu, so a republish is idempotent
  // by construction — and now versioned: a changed publish is a new immutable
  // version, an identical republish creates none and writes nothing.
  async function publishMenu(request, slugRef) {
   const session = await sessionOf(request);
   if (!session) return fail(401, 'unauthenticated', 'Sign in to publish.');
   const body = request.body || {};
   const source = body.restaurant && typeof body.restaurant === 'object' ? body.restaurant : {};
   const slug = slugify(text(slugRef) || text(source.slug) ||
    text(source.name && (typeof source.name === 'string' ? source.name : (source.name.en || Object.values(source.name)[0]))));
   if (!slug) return fail(400, 'invalid-body', 'slug: could not be derived from the name');
   const nowMs = clock();
   const row = await store.first('restaurants', { slug });
   let access = null;
   if (row) {
    access = await accessRestaurant(request, row.id, 'publish');
    if (access.status) return fail(access.status, access.code, access.message);
   } else if (session.scoped || session.owner.role !== 'owner') {
    return fail(403, 'forbidden', 'A staff account cannot publish a menu.');
   }
   const restaurantId = row ? row.id : store.nextId('rst');
   const normalized = await normalizeMenuDoc(body, row, slug, restaurantId);
   if (normalized.error) return normalized.error;
   const latest = row ? await latestVersion(row.id) : null;
   const current = row ? await snapshotFromDb(row) : null;
   const proposedPrint = await fingerprint(normalized.snapshot);
   const latestPrint = latest ? await fingerprint(latest.snapshot_json) : null;
   const currentPrint = current ? await fingerprint(current) : null;
   const counts = menuCounts(normalized);
   if (latest && proposedPrint === latestPrint && proposedPrint === currentPrint) {
    return ok({
     restaurant: restaurantView(row, null, { member: true }), menu: await menuOf(row.id),
     published: { restaurant: 'updated', slug, categories: counts.categories, items: counts.items,
      atMs: latest.created_at, unchanged: true, versionCreated: false,
      version: versionView(latest, latest.id) },
     version: versionView(latest, latest.id), unchanged: true,
    });
   }
   const applied = await applyMenu(row, session.owner.id, slug, normalized, nowMs);
   if (applied.error) return applied.error;
   const actor = access ? actorOf(access) : { id: session.owner.id, email: session.owner.email, role: 'owner' };
   let version = latest; let versionCreated = false; let summary = null;
   if (!latest || proposedPrint !== latestPrint) {
    summary = diffMenus(latest ? latest.snapshot_json : (current || { categories: [], items: [] }),
     normalized.snapshot);
    const created = await createVersion(applied.row.id, normalized.snapshot, summary, 'publish', null, actor);
    if (created.error) return created.error;
    version = created.row; versionCreated = true;
   }
   await audit(access || { owner: session.owner, role: 'owner' }, applied.row.id, 'menu.publish', 'restaurant',
    applied.row.id, { slug, version: version ? version.version_no : null, versionCreated,
     summary: summary ? summary.text : 'restored to the published version' });
   return ok({
    restaurant: restaurantView(applied.row, null, { member: true }), menu: await menuOf(applied.row.id),
    published: { restaurant: row ? 'updated' : 'created', slug,
     categories: applied.counts.categories, items: applied.counts.items, atMs: nowMs,
     unchanged: false, versionCreated, version: version ? versionView(version, version.id) : null },
    version: version ? versionView(version, version.id) : null,
   });
  }
  async function listMenuVersions(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = (await store.all('menu_versions', { restaurant_id: owned.restaurant.id }))
    .sort((a, b) => b.version_no - a.version_no);
   const includeSnapshot = !(request.query && (request.query.includeSnapshot === 'false' || request.query.snapshot === 'false'));
   const currentId = rows.length ? rows[0].id : null;
   // Round 15 review fix: the newest version was labelled `current` even after
   // a direct edit (PATCH /api/items/:id) moved the live menu away from it, so
   // the publish history claimed a version was live when it was not. The live
   // snapshot is fingerprinted and compared, and the answer says so.
   const live = await snapshotFromDb(owned.restaurant);
   const livePrint = await fingerprint(live);
   const versions = [];
   for (const row of rows) {
    const view = versionView(row, currentId, includeSnapshot);
    view.liveMatches = row.id === currentId ? (await fingerprint(row.snapshot_json)) === livePrint : false;
    versions.push(view);
   }
   const liveMatches = versions.length ? versions[0].liveMatches : false;
   return ok({ restaurantId: owned.restaurant.id, count: rows.length, versions,
    liveMatches, liveDiverged: versions.length ? !liveMatches : false,
    live: { items: live.items.length, categories: live.categories.length } });
  }
  async function getMenuVersion(request, ref, versionRef) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = await store.all('menu_versions', { restaurant_id: owned.restaurant.id });
   const row = rows.find((entry) => entry.id === versionRef || String(entry.version_no) === String(versionRef));
   if (!row) return fail(404, 'not-found', 'No such menu version.');
   const latest = await latestVersion(owned.restaurant.id);
   return ok({ version: versionView(row, latest && latest.id) });
  }
  async function rollbackMenu(request, ref, versionRef) {
   const owned = await ownedRestaurant(request, ref, 'rollback');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const wanted = text(versionRef || body.versionId || body.version || body.id);
   if (!wanted) return fail(400, 'invalid-body', 'versionId: required');
   const rows = await store.all('menu_versions', { restaurant_id: owned.restaurant.id });
   const target = rows.find((entry) => entry.id === wanted || String(entry.version_no) === wanted);
   if (!target) return fail(404, 'not-found', 'No such menu version.');
   const snapshot = target.snapshot_json || {};
   const doc = {
    restaurant: { ...(snapshot.restaurant || {}), slug: owned.restaurant.slug },
    categories: snapshot.categories || [],
    items: snapshot.items || [],
   };
   const normalized = await normalizeMenuDoc(doc, owned.restaurant, owned.restaurant.slug, owned.restaurant.id);
   if (normalized.error) return normalized.error;
   const latestBefore = await latestVersion(owned.restaurant.id);
   // Round 15 review fix: rolling back to the version that is already live
   // wrote a redundant version and an audit row claiming a change. If the live
   // menu already matches the target, this is a no-op that says so.
   const livePrint = await fingerprint(await snapshotFromDb(owned.restaurant));
   if ((await fingerprint(normalized.snapshot)) === livePrint) {
    return ok({ restaurant: restaurantView(owned.restaurant, null, { member: true }), menu: await menuOf(owned.restaurant.id),
     version: latestBefore ? versionView(latestBefore, latestBefore.id) : null,
     published: { restaurant: 'unchanged', slug: owned.restaurant.slug, atMs: clock(),
      versionCreated: false, version: latestBefore ? versionView(latestBefore, latestBefore.id) : null },
     unchanged: true, alreadyLive: true });
   }
   const applied = await applyMenu(owned.restaurant, owned.restaurant.owner_id,
    owned.restaurant.slug, normalized, clock());
   if (applied.error) return applied.error;
   const summary = diffMenus(latestBefore ? latestBefore.snapshot_json : { categories: [], items: [] },
    normalized.snapshot);
   summary.rolledBackFrom = target.id;
   const created = await createVersion(owned.restaurant.id, normalized.snapshot, summary,
    'rollback', target.id, actorOf(owned));
   if (created.error) return created.error;
   await audit(owned, owned.restaurant.id, 'menu.rollback', 'menu_version', created.row.id,
    { rolledBackFrom: target.id, version: created.row.version_no, summary: summary.text });
   return ok({
    restaurant: restaurantView(applied.row, null, { member: true }), menu: await menuOf(owned.restaurant.id),
    version: versionView(created.row, created.row.id),
    published: { restaurant: 'updated', slug: owned.restaurant.slug, atMs: created.row.created_at,
     versionCreated: true, version: versionView(created.row, created.row.id) },
   });
  }
  // ---- round 15: scheduled publishes with approval -----------------------
  // A scheduled publish needs a version that is NOT live yet, so a manager can
  // prepare tomorrow's menu today. `createDraftVersion` validates a whole
  // document and stores it immutably with source:'draft'; nothing is applied.
  async function createDraftVersion(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const doc = body.menu && typeof body.menu === 'object' ? body.menu
    : (body.working && typeof body.working === 'object' ? body.working : body);
   if (!Array.isArray(doc.items) && !Array.isArray(doc.categories)) {
    return fail(400, 'invalid-body', 'items/categories: a whole menu document is required');
   }
   const normalized = await normalizeMenuDoc(
    { restaurant: doc.restaurant || {}, categories: doc.categories, items: doc.items },
    owned.restaurant, owned.restaurant.slug, owned.restaurant.id);
   if (normalized.error) return normalized.error;
   const live = await snapshotFromDb(owned.restaurant);
   const summary = diffMenus(live, normalized.snapshot);
   const created = await createVersion(owned.restaurant.id, normalized.snapshot, summary, 'draft', null, actorOf(owned));
   if (created.error) return created.error;
   await audit(owned, owned.restaurant.id, 'menu.draft', 'menu_version', created.row.id,
    { version: created.row.version_no, summary: summary.text });
   return ok({ version: versionView(created.row, null), diff: summary, counts: summary.counts,
    live: true, applied: false }, 201);
  }
  function scheduleView(row, extra) {
   return { id: row.id, scheduleId: row.id, restaurantId: row.restaurant_id,
    versionId: row.version_id, scheduledFor: row.scheduled_for, status: row.status,
    note: row.note, proposedBy: row.proposed_by, proposedByEmail: row.proposed_by_email,
    approvedBy: row.approved_by || '', approvedByEmail: row.approved_by_email || '',
    approvedAt: row.approved_at || null, publishedAt: row.published_at || null,
    cancelledAt: row.cancelled_at || null, createdAt: row.created_at, updatedAt: row.updated_at,
    diff: row.diff_json || {}, due: row.scheduled_for <= clock(),
    awaitingApproval: row.status === 'proposed',
    ...(extra || {}) };
  }
  async function createSchedule(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const wanted = text(body.versionId || body.version);
   if (!wanted) return fail(400, 'invalid-body', 'versionId: required (create a draft version first)');
   const rows = await store.all('menu_versions', { restaurant_id: owned.restaurant.id });
   const target = rows.find((entry) => entry.id === wanted || String(entry.version_no) === wanted);
   if (!target) return fail(404, 'not-found', 'No such menu version.');
   const when = Number.isFinite(body.scheduledFor) ? Math.round(body.scheduledFor)
    : (Number.isFinite(Date.parse(text(body.scheduledFor))) ? Date.parse(text(body.scheduledFor)) : null);
   if (when === null) return fail(400, 'invalid-body', 'scheduledFor: an instant (ms) or an ISO date is required');
   if (when <= clock()) return fail(400, 'invalid-body', 'scheduledFor: must be in the future');
   const live = await latestVersion(owned.restaurant.id);
   const liveSnapshot = await snapshotFromDb(owned.restaurant);
   // "Already live" is a fact about the live menu, not about version numbers: a
   // draft always has the highest number and is not live at all.
   if ((await fingerprint(target.snapshot_json || {})) === (await fingerprint(liveSnapshot))) {
    return fail(409, 'already-live', 'That version is already the live menu.');
   }
   const diff = diffMenus(liveSnapshot, target.snapshot_json || {});
   const nowMs = clock();
   const actor = actorOf(owned);
   // The owner's own schedule is approved by them on the spot; a manager's
   // waits for the owner. That is the whole approval rule, in one line.
   const approved = owned.role === 'owner';
   const inserted = await insertRow('menu_schedules', {
    id: store.nextId('sch'), restaurant_id: owned.restaurant.id, version_id: target.id,
    scheduled_for: when, status: approved ? 'approved' : 'proposed', note: text(body.note),
    proposed_by: actor.id || '', proposed_by_email: actor.email || '',
    approved_by: approved ? actor.id : null, approved_by_email: approved ? actor.email : null,
    approved_at: approved ? nowMs : null, diff_json: { counts: diff.counts, text: diff.text,
     dishes: diff.dishes },
    created_at: nowMs, updated_at: nowMs,
   });
   if (inserted.error) return inserted.error;
   await audit(owned, owned.restaurant.id, approved ? 'menu.schedule.approve' : 'menu.schedule.propose',
    'menu_schedule', inserted.row.id, { version: target.version_no, scheduledFor: when,
     summary: diff.text });
   return ok({ schedule: scheduleView(inserted.row, { version: versionView(target, live && live.id, false) }),
    diff, requiresApproval: !approved }, 201);
  }
  async function listSchedules(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = (await store.all('menu_schedules', { restaurant_id: owned.restaurant.id }))
    .sort((a, b) => a.scheduled_for - b.scheduled_for);
   const versions = new Map((await store.all('menu_versions', { restaurant_id: owned.restaurant.id }))
    .map((row) => [row.id, row]));
   return ok({ restaurantId: owned.restaurant.id, count: rows.length,
    pending: rows.filter((row) => row.status === 'proposed' || row.status === 'approved').length,
    schedules: rows.map((row) => scheduleView(row, {
     version: versions.has(row.version_id) ? versionView(versions.get(row.version_id), null, false) : null })) });
  }
  async function scheduleDiff(request, ref, scheduleId) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await store.get('menu_schedules', scheduleId);
   if (!row || row.restaurant_id !== owned.restaurant.id) return fail(404, 'not-found', 'No such schedule.');
   const version = await store.get('menu_versions', row.version_id);
   if (!version) return fail(404, 'not-found', 'That version no longer exists.');
   const live = await snapshotFromDb(owned.restaurant);
   const diff = diffMenus(live, version.snapshot_json || {});
   return ok({ schedule: scheduleView(row), version: versionView(version, null),
    published: { items: live.items.length, categories: live.categories.length },
    diff, counts: diff.counts, dishes: diff.dishes, approvalView: true });
  }
  async function approveSchedule(request, ref, scheduleId) {
   const owned = await ownedRestaurant(request, ref, 'owner-only');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await store.get('menu_schedules', scheduleId);
   if (!row || row.restaurant_id !== owned.restaurant.id) return fail(404, 'not-found', 'No such schedule.');
   if (row.status === 'approved') return ok({ schedule: scheduleView(row), idempotent: true });
   if (row.status !== 'proposed') {
    return fail(409, 'invalid-state', 'A ' + row.status + ' schedule cannot be approved.');
   }
   const actor = actorOf(owned);
   const updated = await store.update('menu_schedules', scheduleId, { status: 'approved',
    approved_by: actor.id || '', approved_by_email: actor.email || '', approved_at: clock(),
    updated_at: clock() });
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(owned, owned.restaurant.id, 'menu.schedule.approve', 'menu_schedule', scheduleId,
    { versionId: row.version_id, scheduledFor: row.scheduled_for });
   return ok({ schedule: scheduleView(updated.row) });
  }
  async function cancelSchedule(request, ref, scheduleId) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await store.get('menu_schedules', scheduleId);
   if (!row || row.restaurant_id !== owned.restaurant.id) return fail(404, 'not-found', 'No such schedule.');
   if (row.status === 'cancelled') return ok({ schedule: scheduleView(row), idempotent: true });
   if (row.status === 'published') return fail(409, 'invalid-state', 'That schedule already published.');
   const updated = await store.update('menu_schedules', scheduleId,
    { status: 'cancelled', cancelled_at: clock(), updated_at: clock() });
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(owned, owned.restaurant.id, 'menu.schedule.cancel', 'menu_schedule', scheduleId,
    { versionId: row.version_id });
   return ok({ schedule: scheduleView(updated.row) });
  }
  // runSchedules: publish every due, approved schedule exactly once. The status
  // guard plus the published_at stamp is what makes a second run (a poll, a
  // retry, two workers racing) a no-op instead of a second publish.
  async function runSchedules(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const nowMs = Number.isFinite(body.nowMs) ? Math.round(body.nowMs) : clock();
   const rows = (await store.all('menu_schedules', { restaurant_id: owned.restaurant.id }))
    .filter((row) => row.status === 'approved' && row.scheduled_for <= nowMs)
    .sort((a, b) => a.scheduled_for - b.scheduled_for);
   const published = []; const skipped = [];
   for (const row of rows) {
    // Re-read: another run may have published it between the list and here.
    const current = await store.get('menu_schedules', row.id);
    if (!current || current.status !== 'approved' || current.published_at) {
     skipped.push({ id: row.id, reason: 'already-handled' });
     continue;
    }
    const version = await store.get('menu_versions', current.version_id);
    if (!version) { skipped.push({ id: row.id, reason: 'missing-version' }); continue; }
    const snapshot = version.snapshot_json || {};
    const normalized = await normalizeMenuDoc({ restaurant: { ...(snapshot.restaurant || {}),
     slug: owned.restaurant.slug }, categories: snapshot.categories || [], items: snapshot.items || [] },
     owned.restaurant, owned.restaurant.slug, owned.restaurant.id);
    if (normalized.error) {
     await store.update('menu_schedules', row.id, { status: 'rejected', updated_at: nowMs });
     await audit(owned, owned.restaurant.id, 'menu.schedule.reject', 'menu_schedule', row.id,
      { reason: 'invalid-snapshot' });
     skipped.push({ id: row.id, reason: 'invalid-snapshot' });
     continue;
    }
    const applied = await applyMenu(owned.restaurant, owned.restaurant.owner_id,
     owned.restaurant.slug, normalized, nowMs);
    if (applied.error) { skipped.push({ id: row.id, reason: 'apply-failed' }); continue; }
    const liveBefore = await latestVersion(owned.restaurant.id);
    const summary = diffMenus(liveBefore ? liveBefore.snapshot_json : { categories: [], items: [] },
     normalized.snapshot);
    summary.scheduledFrom = version.id;
    const created = await createVersion(owned.restaurant.id, normalized.snapshot, summary,
     'publish', null, { id: current.approved_by || '', email: current.approved_by_email || '' });
    if (created.error) { skipped.push({ id: row.id, reason: 'version-failed' }); continue; }
    // Claim the schedule BEFORE the audit row: a crash between the two leaves a
    // published schedule with no audit line (visible, repairable), never two
    // publishes of the same menu.
    const claimed = await store.update('menu_schedules', row.id,
     { status: 'published', published_at: nowMs, updated_at: nowMs });
    if (!claimed.ok) { skipped.push({ id: row.id, reason: 'claim-failed' }); continue; }
    await audit(owned, owned.restaurant.id, 'menu.schedule.publish', 'menu_schedule', row.id,
     { versionId: version.id, newVersion: created.row.version_no, scheduledFor: current.scheduled_for,
      lateByMinutes: Math.max(0, Math.floor((nowMs - current.scheduled_for) / 60000)) });
    published.push({ id: row.id, versionId: version.id, versionNo: created.row.version_no,
     scheduledFor: current.scheduled_for, publishedAt: nowMs });
   }
   return ok({ restaurantId: owned.restaurant.id, nowMs, published, skipped,
    count: published.length,
    menu: published.length ? await menuOf(owned.restaurant.id) : undefined });
  }
  async function menuDiff(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const latest = await latestVersion(owned.restaurant.id);
   const published = latest ? latest.snapshot_json : await snapshotFromDb(owned.restaurant);
   let working;
   if (request.method === 'POST') {
    const body = request.body || {};
    const doc = body.menu && typeof body.menu === 'object' ? body.menu
     : (body.working && typeof body.working === 'object' ? body.working : body);
    const normalized = await normalizeMenuDoc(
     { restaurant: doc.restaurant || {}, categories: doc.categories, items: doc.items },
     owned.restaurant, owned.restaurant.slug, owned.restaurant.id);
    if (normalized.error) return normalized.error;
    working = normalized.snapshot;
   } else {
    working = await snapshotFromDb(owned.restaurant);
   }
   const diff = diffMenus(published, working);
   return ok({
    restaurantId: owned.restaurant.id,
    publishedVersion: latest ? versionView(latest, latest.id, false) : null,
    diff, counts: diff.counts, dishes: diff.dishes,
   });
  }
  // ---- round 18 task 4: menu versioning at the dish level ----------------
  async function versionSnapshot(owned, ref) {
   if (ref === 'live') return { snapshot: await snapshotFromDb(owned.restaurant),
    row: null, label: 'live' };
   const rows = await store.all('menu_versions', { restaurant_id: owned.restaurant.id });
   const row = rows.find((entry) => entry.id === ref || String(entry.version_no) === ref);
   if (!row) return null;
   return { snapshot: row.snapshot_json || {}, row, label: 'v' + row.version_no };
  }
  // Diff two versions per dish (either side may be 'live'): every dish that
  // was added, removed or changed, with the fields that moved.
  async function dishVersionDiff(request, ref, fromRef, toRef) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const from = await versionSnapshot(owned, fromRef);
   if (!from) return fail(404, 'not-found', 'No such menu version: ' + fromRef);
   const to = await versionSnapshot(owned, toRef);
   if (!to) return fail(404, 'not-found', 'No such menu version: ' + toRef);
   const diff = diffMenus(from.snapshot, to.snapshot);
   return ok({ restaurantId: owned.restaurant.id,
    from: { id: from.row ? from.row.id : 'live', label: from.label,
     versionNo: from.row ? from.row.version_no : null },
    to: { id: to.row ? to.row.id : 'live', label: to.label,
     versionNo: to.row ? to.row.version_no : null },
    diff, counts: diff.counts, dishes: diff.dishes });
  }
  // Roll a single dish forward from a version onto the live menu without
  // republishing everything: the live menu becomes a new version whose
  // summary and audit row name the one dish that moved. A dish absent from
  // the source version rolls forward as a removal. Already-matching is a
  // stated no-op, never a redundant version.
  // Round 19 task 4: one dish keeps its round-18 shape, and several selected
  // dishes roll forward as ONE version with one audit row. The whole document
  // is still republished; only the named dishes change, and the version's
  // summary lists every one of them.
  async function rollForwardDishes(request, ref, versionRef, itemRefs) {
   const owned = await ownedRestaurant(request, ref, 'rollback');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const wanted = dishHistory.selection(itemRefs);
   if (!wanted.length) return fail(400, 'invalid-body', 'itemIds: at least one dish is required');
   const source = await versionSnapshot(owned, versionRef);
   if (!source || !source.row) return fail(404, 'not-found', 'No such menu version.');
   const matches = (item) => item && item.id && (wanted.indexOf(item.id) !== -1
    || wanted.indexOf(String(item.id).split(':').pop()) !== -1);
   const live = await snapshotFromDb(owned.restaurant);
   const sourceDishes = (source.snapshot.items || []).filter(matches);
   const liveDishes = (live.items || []).filter(matches);
   if (!sourceDishes.length && !liveDishes.length) {
    return fail(404, 'not-found', 'That dish is in neither the version nor the live menu.');
   }
   // One id per dish: the platform id when the document carries one, so a
   // caller that sends the local id still gets the right row.
   const dishIds = [];
   for (const dish of sourceDishes.concat(liveDishes)) {
    const local = String(dish.id).split(':').pop();
    if (wanted.indexOf(dish.id) === -1 && wanted.indexOf(local) === -1) continue;
    if (dishIds.indexOf(dish.id) === -1) dishIds.push(dish.id);
   }
   const categories = (live.categories || []).slice();
   for (const dish of sourceDishes) {
    if (!categories.some((cat) => cat.id === dish.categoryId)) {
     const sourceCategory = (source.snapshot.categories || [])
      .find((cat) => cat.id === dish.categoryId);
     if (sourceCategory) categories.push(sourceCategory);
    }
   }
   // Round 22: bulk/immediate roll-forward gets the same safety checks as
   // scheduled changes, plus price-jump guard. Held unless explicitly approved.
   const safetyEntries = dishIds.map((id) => ({
    itemId: id,
    currentItem: liveDishes.find((d) => d.id === id) || null,
    nextItem: sourceDishes.find((d) => d.id === id) || null }));
   const safety = round22.bulkDishSafety(safetyEntries,
    (live.categories || []).concat(source.snapshot.categories || []));
   if (!safety.ok && !(request.body && request.body.approveSafety === true)) {
    await audit(owned, owned.restaurant.id, 'menu.dish.roll-forward.held',
     'menu_version', source.row.id, { held: safety.held });
    return fail(409, 'dish-safety-held',
     'Held for approval: ' + safety.held.map((h) => h.name + ' (' + h.reasons.join(', ') + ')').join('; '),
     { held: safety.held, warned: safety.warned });
   }
   const removed = new Set(liveDishes.map((dish) => dish.id));
   const items = (live.items || []).filter((item) => !removed.has(item.id));
   for (const dish of sourceDishes) items.push(dish);
   const normalized = await normalizeMenuDoc({
    restaurant: { ...(live.restaurant || {}), slug: owned.restaurant.slug },
    categories, items,
   }, owned.restaurant, owned.restaurant.slug, owned.restaurant.id);
   if (normalized.error) return normalized.error;
   if ((await fingerprint(normalized.snapshot)) === (await fingerprint(live))) {
    return ok({ unchanged: true, alreadyLive: true, count: dishIds.length,
     dishId: dishIds.length === 1 ? dishIds[0] : null,
     dishes: dishIds.map((id) => ({ itemId: id,
      name: dishName((sourceDishes.find((dish) => dish.id === id)
       || liveDishes.find((dish) => dish.id === id))) })),
     fromVersionId: source.row.id, fromVersionNo: source.row.version_no });
   }
   const applied = await applyMenu(owned.restaurant, owned.restaurant.owner_id,
    owned.restaurant.slug, normalized, clock());
   if (applied.error) return applied.error;
   const summary = diffMenus(live, normalized.snapshot);
   const changes = dishIds.map((id) => {
    const before = liveDishes.find((dish) => dish.id === id) || null;
    const after = sourceDishes.find((dish) => dish.id === id) || null;
    const moved = summary.dishes.find((dish) => dish.id === id);
    return { itemId: id, name: dishName(after || before),
     change: !before ? 'added' : (!after ? 'removed' : 'changed'),
     fields: moved ? Object.keys(moved.changes || {}) : [] };
   });
   summary.dishRollForward = changes.length === 1
    ? { ...changes[0], fromVersionId: source.row.id, fromVersionNo: source.row.version_no }
    : { count: changes.length, dishes: changes, itemIds: changes.map((row) => row.itemId),
     fromVersionId: source.row.id, fromVersionNo: source.row.version_no };
   summary.text = changes.length === 1
    ? 'Dish roll-forward: ' + changes[0].name + ' (' + changes[0].change
     + ', from version ' + source.row.version_no + ')'
    : 'Dish roll-forward: ' + changes.length + ' dishes (from version '
     + source.row.version_no + ')';
   // Source stays 'publish' (the schema enum); summary.dishRollForward and
   // the audit row are what name the dishes in the history.
   const created = await createVersion(owned.restaurant.id, normalized.snapshot,
    summary, 'publish', source.row.id, actorOf(owned));
   if (created.error) return created.error;
   await audit(owned, owned.restaurant.id, 'menu.dish.roll-forward', 'menu_version',
    created.row.id, { dishes: changes, fromVersionId: source.row.id,
     fromVersionNo: source.row.version_no, version: created.row.version_no });
   return ok({ unchanged: false, count: changes.length, dishes: changes,
    dishId: changes.length === 1 ? changes[0].itemId : null,
    change: changes.length === 1 ? changes[0].change : null,
    name: changes.length === 1 ? changes[0].name : null,
    fromVersionId: source.row.id, fromVersionNo: source.row.version_no,
    version: versionView(created.row, created.row.id, false),
    menu: await menuOf(owned.restaurant.id) });
  }
  // A single dish is the same path with one id, so the two can never drift.
  async function rollForwardDish(request, ref, versionRef, itemRef) {
   return rollForwardDishes(request, ref, versionRef, [itemRef]);
  }

  // ---- round 19 task 4: scheduled dish roll-forward, dish history ----------
  function scheduleView(row) {
   return { id: row.id, versionId: row.version_id, versionNo: row.version_no || 0,
    itemId: row.item_id, atMs: row.scheduled_for, status: row.status || 'scheduled',
    note: row.note || '', createdBy: row.created_by || '',
    ranAtMs: Number.isFinite(row.ran_at) ? row.ran_at : null,
    resultVersionId: row.result_version_id || null,
    resultVersionNo: Number.isFinite(row.result_version_no) ? row.result_version_no : null,
    error: row.error || '', createdAtMs: row.created_at,
    safety: row.safety_json || {}, approvedBy: row.approved_by || '',
    approvedAtMs: Number.isFinite(row.approved_at) ? row.approved_at : null };
  }
  // Round 20 task 3: a scheduled change that would break the menu is held,
  // not applied. A brand-new dish (no live counterpart) and an intentional
  // removal are legitimate, so only the breaking reasons hold.
  const HOLD_REASONS = ['missing-category', 'allergen-dropped', 'price-zero', 'price-invalid'];
  async function dishSafetyFor(owned, source, itemId) {
   const next = dishHistory.dishIn(source.snapshot, itemId);
   if (!next) return { ok: true, reasons: [], droppedAllergens: [], removal: true };
   const live = await snapshotFromDb(owned.restaurant);
   const current = dishHistory.dishIn(live, itemId);
   const categories = [...(live.categories || []), ...(source.snapshot.categories || [])];
   const verdict = round20.dishScheduleSafety({ currentItem: current, nextItem: next, categories });
   const reasons = verdict.reasons.filter((reason) => HOLD_REASONS.indexOf(reason) !== -1);
   return { ok: reasons.length === 0, reasons,
    droppedAllergens: verdict.droppedAllergens, removal: false };
  }
  async function scheduleDishRollForward(request, ref, versionRef, itemRef) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const raw = body.atMs !== undefined ? Number(body.atMs) : Date.parse(text(body.at || ''));
   if (!Number.isFinite(raw)) {
    return fail(400, 'invalid-body', 'atMs: the time the dish should go live is required');
   }
   const atMs = Math.round(raw);
   if (atMs <= clock()) return fail(400, 'invalid-body', 'atMs: choose a time in the future');
   const source = await versionSnapshot(owned, versionRef);
   if (!source || !source.row) return fail(404, 'not-found', 'No such menu version.');
   const dish = dishHistory.dishIn(source.snapshot, itemRef);
   if (!dish) return fail(404, 'not-found', 'That dish is not in that version.');
   const actor = actorOf(owned);
   const safety = await dishSafetyFor(owned, source, dish.id);
   const inserted = await insertRow('dish_schedules', {
    id: store.nextId('dsc'), restaurant_id: owned.restaurant.id,
    version_id: source.row.id, item_id: dish.id,
    scheduled_for: atMs, status: 'scheduled', note: text(body.note).slice(0, 140),
    created_by: actor.email || '', version_no: source.row.version_no, safety_json: safety,
    created_at: clock(), updated_at: clock(),
   });
   if (inserted.error) return fail(400, 'invalid-row', String(inserted.error), { fields: [String(inserted.error)] });
   await audit(owned, owned.restaurant.id, 'menu.dish.schedule', 'dish_schedule', inserted.row.id,
    { itemId: dish.id, fromVersionId: source.row.id, fromVersionNo: source.row.version_no, atMs });
   return ok({ schedule: scheduleView(inserted.row) }, 201);
  }
  async function listDishSchedules(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = await store.all('dish_schedules', { restaurant_id: owned.restaurant.id });
   const plan = dishHistory.schedulePlan(rows, clock());
   const schedules = rows.map(scheduleView)
    .sort((a, b) => a.atMs - b.atMs);
   return ok({ restaurantId: owned.restaurant.id, nowMs: clock(), count: schedules.length,
    dueCount: plan.due.length, nextAtMs: plan.nextAtMs, schedules });
  }
  async function cancelDishSchedule(request, ref, scheduleId) {
   const owned = await ownedRestaurant(request, ref, 'versions');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await store.get('dish_schedules', scheduleId);
   if (!row || row.restaurant_id !== owned.restaurant.id) {
    return fail(404, 'not-found', 'No such scheduled dish change.');
   }
   if (row.status !== 'scheduled' && row.status !== 'held') {
    return fail(409, 'invalid-state', 'Only a scheduled or held dish change can be cancelled.');
   }
   const updated = await store.update('dish_schedules', row.id,
    { status: 'cancelled', updated_at: clock() });
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(owned, owned.restaurant.id, 'menu.dish.schedule.cancel', 'dish_schedule',
    row.id, { itemId: row.item_id, atMs: row.scheduled_for });
   return ok({ schedule: scheduleView(updated.row) });
  }
  async function approveDishSchedule(request, ref, scheduleId) {
   const owned = await ownedRestaurant(request, ref, 'rollback');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const row = await store.get('dish_schedules', scheduleId);
   if (!row || row.restaurant_id !== owned.restaurant.id) {
    return fail(404, 'not-found', 'No such scheduled dish change.');
   }
   if (row.status !== 'held' && row.status !== 'scheduled') {
    return fail(409, 'invalid-state', 'Only a held or scheduled dish change can be approved.');
   }
   const actor = actorOf(owned);
   const updated = await store.update('dish_schedules', row.id,
    { status: 'scheduled', approved_by: actor.email || '', approved_at: clock(),
      updated_at: clock() });
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(owned, owned.restaurant.id, 'menu.dish.schedule.approve', 'dish_schedule',
    row.id, { itemId: row.item_id, safety: row.safety_json || {} });
   return ok({ schedule: scheduleView(updated.row) });
  }
  // The due pass: every scheduled dish change whose time has come is applied
  // as its own version, and the row records what it produced. A failure is
  // recorded on the row, not swallowed.
  async function runDishSchedules(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'rollback');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = await store.all('dish_schedules', { restaurant_id: owned.restaurant.id });
   const plan = dishHistory.schedulePlan(rows, clock());
   const results = [];
   for (const row of plan.due) {
    if (!row.approved_at) {
     const source = await versionSnapshot(owned, row.version_id);
     const safety = source && source.row
      ? await dishSafetyFor(owned, source, row.item_id)
      : { ok: false, reasons: ['missing-category'], droppedAllergens: [] };
     if (!safety.ok) {
      await store.update('dish_schedules', row.id,
       { status: 'held', safety_json: safety, ran_at: clock(), updated_at: clock(),
         error: safety.reasons.join(',') });
      await audit(owned, owned.restaurant.id, 'menu.dish.schedule.held', 'dish_schedule',
       row.id, { itemId: row.item_id, reasons: safety.reasons,
        droppedAllergens: safety.droppedAllergens });
      results.push({ id: row.id, itemId: row.item_id, ok: false, held: true,
       reasons: safety.reasons, droppedAllergens: safety.droppedAllergens,
       versionNo: null, error: safety.reasons.join(',') });
      continue;
     }
    }
    const outcome = await rollForwardDishes(row.approved_at
     ? { ...request, body: { ...(request.body || {}), approveSafety: true } } : request,
     ref, row.version_id, [row.item_id]);
    const worked = outcome.status === 200;
    const payload = outcome.body || {};
    const patch = { status: worked ? 'done' : 'failed', ran_at: clock(), updated_at: clock(),
     error: worked ? '' : ((payload.error && payload.error.code) || 'failed'),
     result_version_id: worked && payload.version ? payload.version.id : null,
     result_version_no: worked && payload.version ? payload.version.versionNo : null };
    const updated = await store.update('dish_schedules', row.id, patch);
    results.push({ id: row.id, itemId: row.item_id, ok: worked,
     unchanged: !!(worked && payload.unchanged),
     versionNo: patch.result_version_no, error: patch.error });
   }
   return ok({ ran: results.length, results,
    nextAtMs: dishHistory.schedulePlan(
     await store.all('dish_schedules', { restaurant_id: owned.restaurant.id }), clock()).nextAtMs });
  }
  // One dish's story across the menu's versions, oldest first.
  async function dishHistoryView(request, ref, itemRef) {
   const owned = await ownedRestaurant(request, ref, 'read-orders');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const rows = await store.all('menu_versions', { restaurant_id: owned.restaurant.id });
   const versions = rows.slice().sort((a, b) => a.version_no - b.version_no)
    .map((row) => ({ id: row.id, versionNo: row.version_no, created_at: row.created_at,
     source: row.source, snapshot: row.snapshot_json || {} }));
   const timeline = dishHistory.timeline(versions, itemRef);
   if (!timeline.length) return fail(404, 'not-found', 'That dish is not in any saved version.');
   const live = await snapshotFromDb(owned.restaurant);
   const liveDish = dishHistory.dishIn(live, itemRef);
   return ok({ restaurantId: owned.restaurant.id, itemId: itemRef,
    name: dishName(liveDish || {}), timeline,
    livePriceMinor: liveDish ? liveDish.priceMinor || 0 : null,
    liveAvailable: liveDish ? liveDish.available !== false : false,
    count: timeline.length });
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
  // ---- round 14: staff invites, members, audit ---------------------------
  const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  function inviteView(row) {
   const status = row.revoked_at ? 'revoked' : (row.accepted_at ? 'accepted'
    : (row.expires_at <= clock() ? 'expired' : 'pending'));
   return { id: row.id, inviteId: row.id, restaurantId: row.restaurant_id, email: row.email,
    role: row.role, status, invitedBy: row.invited_by, createdAt: row.created_at,
    expiresAt: row.expires_at, acceptedAt: row.accepted_at || null, revokedAt: row.revoked_at || null };
  }
  async function listStaff(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'staff');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const members = (await store.all('staff_memberships', { restaurant_id: owned.restaurant.id }))
    .sort((a, b) => a.created_at - b.created_at).map(memberView);
   const invites = (await store.all('staff_invites', { restaurant_id: owned.restaurant.id }))
    .sort((a, b) => b.created_at - a.created_at).map(inviteView);
   return ok({ restaurantId: owned.restaurant.id, members, staff: members, invites,
    pending: invites.filter((invite) => invite.status === 'pending') });
  }
  async function createInvite(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'staff');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const email = text(body.email).toLowerCase();
   const problem = emailProblem(email);
   if (problem) return fail(400, 'invalid-body', problem);
   const role = text(body.role);
   if (auth.STAFF_ROLES.indexOf(role) === -1) {
    return fail(400, 'invalid-body', 'role: must be manager or kitchen');
   }
   const restaurantOwner = await store.get('owners', owned.restaurant.owner_id);
   if (restaurantOwner && restaurantOwner.email === email) {
    return fail(409, 'already-owner', 'That email already owns this restaurant.');
   }
   const existingMember = (await store.all('staff_memberships', { restaurant_id: owned.restaurant.id }))
    .find((row) => row.email === email && !row.revoked_at);
   if (existingMember) return fail(409, 'already-member', 'That email is already staff here.');
   const nowMs = clock();
   // A fresh invite supersedes a still-pending one for the same email, so
   // only the newest token can ever be accepted.
   for (const prior of await store.all('staff_invites', { restaurant_id: owned.restaurant.id })) {
    if (prior.email === email && !prior.accepted_at && !prior.revoked_at) {
     await store.update('staff_invites', prior.id, { revoked_at: nowMs });
    }
   }
   const limit = await throttleState('invite', [owned.session.owner.id, owned.restaurant.id]);
   if (!limit.decision.allowed) {
    await audit(owned, owned.restaurant.id, 'auth.throttled', 'auth', email, { rule: 'invite' });
    return throttled(limit.decision, 'Too many invites from this account. Try again later.');
   }
   await throttleRecord(limit);
   const token = auth.randomHex(32);
   const inserted = await insertRow('staff_invites', {
    id: store.nextId('inv'), restaurant_id: owned.restaurant.id, email, role,
    token_hash: await auth.hashToken(token), invited_by: owned.session.owner.id,
    created_at: nowMs, expires_at: nowMs + INVITE_TTL_MS, accepted_at: null, revoked_at: null,
   });
   if (inserted.error) return inserted.error;
   // Round 15: the invite is emailed through the seam. The token is only
   // returned in the response when no provider is configured (the local/dev
   // shape), because otherwise the link has already gone to the invitee.
   const restaurantName = (owned.restaurant.name_json && (owned.restaurant.name_json.en ||
    Object.values(owned.restaurant.name_json)[0])) || owned.restaurant.slug;
   const message = mailModule.inviteEmail({ email, role, inviteToken: token,
    restaurantName, inviterName: owned.session.owner.name,
    expiresAtMs: inserted.row.expires_at, nowMs,
    inviteUrl: text(body.inviteUrl) });
   const delivery = await mailer.send(message);
   await audit(owned, owned.restaurant.id, 'staff.invite', 'staff_invite', inserted.row.id,
    { email, role, delivery: delivery.delivery });
   const payload = { invite: inviteView(inserted.row), delivery: delivery.delivery,
    emailed: delivery.delivery === 'sent', expiresAt: inserted.row.expires_at };
   if (mailer.kind !== 'provider') { payload.token = token; payload.inviteToken = token; }
   return ok(payload, 201);
  }
  async function revokeInvite(request, ref, inviteId) {
   const owned = await ownedRestaurant(request, ref, 'staff');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const invite = await store.get('staff_invites', inviteId);
   if (!invite || invite.restaurant_id !== owned.restaurant.id) return fail(404, 'not-found', 'No such invite.');
   if (invite.accepted_at) return fail(409, 'invite-used', 'That invite was already accepted; revoke the member instead.');
   if (!invite.revoked_at) {
    const result = await store.update('staff_invites', inviteId, { revoked_at: clock() });
    if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
    await audit(owned, owned.restaurant.id, 'staff.invite.revoke', 'staff_invite', inviteId,
     { email: invite.email, role: invite.role });
   }
   return ok({ revoked: true, invite: inviteView({ ...invite, revoked_at: invite.revoked_at || clock() }) });
  }
  async function revokeMember(request, ref, memberId) {
   const owned = await ownedRestaurant(request, ref, 'staff');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const member = await store.get('staff_memberships', memberId);
   if (!member || member.restaurant_id !== owned.restaurant.id) return fail(404, 'not-found', 'No such staff member.');
   if (!member.revoked_at) {
    const result = await store.update('staff_memberships', memberId, { revoked_at: clock() });
    if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
    // Scoped sessions for this grant die with it.
    for (const session of await store.all('sessions', { owner_id: member.owner_id })) {
     if (session.restaurant_id === owned.restaurant.id) await store.remove('sessions', session.id);
    }
    await audit(owned, owned.restaurant.id, 'staff.member.revoke', 'staff_membership', memberId,
     { email: member.email, role: member.role });
   }
   return ok({ revoked: true, member: memberView({ ...member, revoked_at: member.revoked_at || clock() }) });
  }
  async function acceptInvite(request) {
   const body = request.body || {};
   const token = typeof body.token === 'string' ? body.token.trim()
    : (typeof body.inviteToken === 'string' ? body.inviteToken.trim() : '');
   if (!token) return fail(400, 'invalid-body', 'token: required');
   const limit = await throttleState('invite-accept', [clientAddress(request)]);
   if (!limit.decision.allowed) {
    await audit(null, null, 'auth.throttled', 'auth', 'invite-accept', { rule: 'invite-accept' });
    return throttled(limit.decision, 'Too many invite attempts. Try again later.');
   }
   await throttleRecord(limit);
   const invite = await store.first('staff_invites', { token_hash: await auth.hashToken(token) });
   if (!invite) return fail(400, 'invalid-invite', 'That invite is invalid.');
   if (invite.revoked_at) return fail(409, 'invite-revoked', 'That invite was revoked.');
   if (invite.accepted_at) return fail(409, 'invite-used', 'That invite was already accepted.');
   if (invite.expires_at <= clock()) return fail(410, 'invite-expired', 'That invite has expired.');
   const email = text(body.email).toLowerCase() || invite.email;
   if (email !== invite.email) return fail(400, 'invalid-body', 'email: this invite is for a different address');
   const restaurant = await store.get('restaurants', invite.restaurant_id);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   let account = await store.first('owners', { email: invite.email });
   const password = typeof body.password === 'string' ? body.password : '';
   if (account) {
    // An existing account proves itself with its password, or with a live
    // session for the same address.
    const session = await sessionOf(request);
    const sessionOk = session && session.owner.id === account.id;
    if (!sessionOk) {
     if (!password) return fail(401, 'unauthenticated', 'Sign in, or give the account password, to accept.');
     const matches = await auth.verifyPassword(password, {
      salt: account.salt, iterations: account.iterations, passwordHash: account.password_hash,
     });
     if (!matches) return fail(401, 'bad-credentials', 'Email or password is wrong.');
    }
   } else {
    const name = text(body.name) || invite.email.split('@')[0];
    const hashed = await auth.createPassword(password);
    if (!hashed.ok) return fail(400, 'invalid-body', 'password: at least 8 characters');
    const inserted = await insertRow('owners', {
     id: store.nextId('own'), name: name.slice(0, 80), email: invite.email,
     password_hash: hashed.record.passwordHash, salt: hashed.record.salt,
     iterations: hashed.record.iterations, role: 'staff', created_at: clock(),
    });
    if (inserted.error) return inserted.error;
    account = inserted.row;
   }
   const nowMs = clock();
   // Claim the invite before granting anything: single-use even if a later
   // write fails, so it can never be accepted twice.
   const claimed = await store.update('staff_invites', invite.id, { accepted_at: nowMs });
   if (!claimed.ok) return fail(409, 'invite-used', 'That invite was already accepted.');
   let member = (await store.all('staff_memberships',
    { restaurant_id: invite.restaurant_id, owner_id: account.id }))[0] || null;
   if (member) {
    const updated = await store.update('staff_memberships', member.id,
     { email: invite.email, role: invite.role, revoked_at: null });
    if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
    member = updated.row;
   } else {
    const inserted = await insertRow('staff_memberships', {
     id: store.nextId('mem'), restaurant_id: invite.restaurant_id, owner_id: account.id,
     email: invite.email, role: invite.role, created_at: nowMs, revoked_at: null,
    });
    if (inserted.error) return inserted.error;
    member = inserted.row;
   }
   const scope = { restaurantId: invite.restaurant_id, role: invite.role };
   const created = await createSession(account, scope);
   if (created.error) return created.error;
   await audit({ owner: account, role: invite.role }, invite.restaurant_id, 'staff.accept',
    'staff_membership', member.id, { email: invite.email, role: invite.role });
   return ok(await sessionPayload(created.record, account, scope,
    { member: memberView(member), invite: inviteView({ ...invite, accepted_at: nowMs }),
      restaurant: restaurantView(restaurant, null, { member: true }) }), 201);
  }
  async function listAudit(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'audit');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const query = request.query || {};
   const limitRaw = numberOrNull(query.limit);
   const limit = limitRaw === null ? 50 : Math.max(1, Math.min(200, Math.round(limitRaw)));
   const action = text(query.action); const actor = text(query.actor || query.actorEmail).toLowerCase();
   const targetType = text(query.targetType); const targetId = text(query.targetId);
   const since = numberOrNull(query.sinceMs); const until = numberOrNull(query.untilMs);
   const rows = (await store.all('audit_log', { restaurant_id: owned.restaurant.id }))
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => (!action || row.action === action || row.action.indexOf(action) === 0))
    .filter(({ row }) => (!actor || row.actor_email.toLowerCase().indexOf(actor) !== -1 || row.actor_id === actor))
    .filter(({ row }) => (!targetType || row.target_type === targetType))
    .filter(({ row }) => (!targetId || row.target_id === targetId))
    .filter(({ row }) => (since === null || row.created_at >= since))
    .filter(({ row }) => (until === null || row.created_at <= until))
    .sort((a, b) => b.row.created_at - a.row.created_at || b.index - a.index)
    .slice(0, limit)
    .map(({ row }) => ({
     id: row.id, restaurantId: row.restaurant_id, actorId: row.actor_id,
     actorEmail: row.actor_email, actor: row.actor_email || row.actor_id,
     action: row.action, targetType: row.target_type, targetId: row.target_id,
     target: row.target_id, detail: row.detail_json || {},
     createdAt: row.created_at, atMs: row.created_at,
    }));
   return ok({ restaurantId: owned.restaurant.id, count: rows.length, limit, audit: rows, entries: rows });
  }
  // ---- round 14: photo storage report + cleanup --------------------------
  function photoKeyOf(url) {
   const value = text(url);
   const marker = '/api/photos/';
   if (value.indexOf(marker) !== -1) {
    try { return decodeURIComponent(value.slice(value.indexOf(marker) + marker.length).split('?')[0]); }
    catch (error) { return value.slice(value.indexOf(marker) + marker.length); }
   }
   const base = String(uploads.baseUrl || '').replace(/\/+$/, '');
   if (value && base && value.indexOf(base + '/') === 0) {
    try { return decodeURIComponent(value.slice(base.length + 1).split('?')[0]); }
    catch (error) { return value.slice(base.length + 1); }
   }
   return '';
  }
  async function storageReport(restaurant) {
   const prefix = restaurant.id + '/';
   const known = new Map();
   for (const row of await store.all('photo_objects', { restaurant_id: restaurant.id })) {
    known.set(row.id, { key: row.id, url: row.url || uploadsModule.publicUrl(uploads.baseUrl, row.id),
     variant: row.variant, width: row.width, byteLength: row.byte_length, bytes: row.byte_length,
     contentType: row.content_type, itemId: row.item_id || null, resized: row.resized === 1 || row.resized === true });
   }
   if (typeof uploads.listDetailed === 'function') {
    const listed = await uploads.listDetailed(prefix);
    for (const object of listed || []) {
     const prior = known.get(object.key) || {};
     known.set(object.key, { ...prior, key: object.key,
      url: prior.url || object.url, variant: object.variant || prior.variant || 'original',
      byteLength: Number.isInteger(object.byteLength) ? object.byteLength : (prior.byteLength || 0),
      bytes: Number.isInteger(object.byteLength) ? object.byteLength : (prior.bytes || 0),
      contentType: object.contentType || prior.contentType || '' });
    }
   }
   const referenced = new Set();
   const items = await store.all('items', { restaurant_id: restaurant.id });
   for (const item of items) {
    const mainKey = photoKeyOf(item.photo);
    if (mainKey) referenced.add(mainKey);
    const variants = normalizeVariants(item.photo_variants_json);
    for (const name of PHOTO_VARIANTS) {
     if (!variants[name]) continue;
     if (variants[name].key) referenced.add(variants[name].key);
     const key = photoKeyOf(variants[name].url);
     if (key) referenced.add(key);
    }
   }
   const heroKey = photoKeyOf(restaurant.photo);
   if (heroKey) referenced.add(heroKey);
   const objects = [...known.values()].sort((a, b) => (a.key < b.key ? -1 : 1))
    .map((object) => ({ ...object, used: referenced.has(object.key) }));
   const unused = objects.filter((object) => !object.used);
   const totalBytes = objects.reduce((sum, object) => sum + (object.byteLength || 0), 0);
   const unusedBytes = unused.reduce((sum, object) => sum + (object.byteLength || 0), 0);
   const byVariant = {};
   for (const object of objects) {
    const name = object.variant || 'original';
    byVariant[name] = byVariant[name] || { objects: 0, bytes: 0 };
    byVariant[name].objects += 1; byVariant[name].bytes += object.byteLength || 0;
   }
   return {
    restaurantId: restaurant.id, slug: restaurant.slug,
    bytes: totalBytes, totalBytes, usedBytes: totalBytes - unusedBytes, unusedBytes,
    objects: objects.length, objectCount: objects.length,
    unusedCount: unused.length, byVariant, objectsList: objects, unused, unusedObjects: unused,
   };
  }
  async function getStorage(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'storage');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const report = await storageReport(owned.restaurant);
   return ok({ ...report, storage: report });
  }
  async function cleanupStorage(request, ref) {
   const owned = await ownedRestaurant(request, ref, 'storage');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   const body = request.body || {};
   const requested = Array.isArray(body.keys) ? body.keys
    : (Array.isArray(body.names) ? body.names : null);
   const before = await storageReport(owned.restaurant);
   const unusedKeys = new Set(before.unused.map((object) => object.key));
   // Exactly the unused keys named (or every unused key when none are
   // named): a used or unknown key is skipped, never deleted.
   const wanted = requested ? requested.map((key) => text(key)).filter(Boolean) : [...unusedKeys];
   const deletedKeys = []; const skipped = [];
   for (const key of wanted) {
    if (!unusedKeys.has(key)) { skipped.push(key); continue; }
    let removed = false;
    if (typeof uploads.remove === 'function') removed = await uploads.remove(key);
    const tracked = await store.get('photo_objects', key);
    if (tracked) { await store.remove('photo_objects', key); removed = true; }
    if (removed) deletedKeys.push(key); else skipped.push(key);
   }
   if (deletedKeys.length) {
    await audit(owned, owned.restaurant.id, 'photo.cleanup', 'photo_objects', owned.restaurant.id,
     { deletedKeys, count: deletedKeys.length });
   }
   const after = await storageReport(owned.restaurant);
   return ok({ deleted: deletedKeys, deletedKeys, skipped, count: deletedKeys.length,
    storage: after, ...after });
  }
  // Category tile photo: one image per category, stored with the same
  // variant discipline as a dish photo (thumb320 is what the rail shows).
  async function uploadCategoryPhoto(request, owned, restaurant, categoryRef) {
   const body = request.body && typeof request.body === 'object' ? request.body : {};
   const query = request.query || {};
   const headers = request.headers || {};
   let category = await store.get('categories', categoryRef);
   if (!category) category = await store.get('categories', platformId(restaurant.id, categoryRef));
   if (!category || category.restaurant_id !== restaurant.id) {
    return fail(400, 'invalid-body', 'categoryId: name a category of this restaurant');
   }
   const parsed = dataUrlParts(body.dataUrl);
   const contentType = text(body.contentType) || (parsed && parsed.contentType)
    || text(headers['content-type']) || '';
   const data = parsed ? base64Bytes(parsed.base64)
    : (body.data !== undefined ? body.data : (request.rawBody !== undefined ? request.rawBody : request.body));
   const checked = uploadsModule.validateUpload({ contentType, data,
    byteLength: Number.isInteger(body.byteLength) ? body.byteLength : undefined });
   if (!checked.ok) {
    return fail(checked.code === 'too-large' ? 413 : (checked.code === 'bad-type' ? 415 : 400),
     checked.code, checked.message,
     checked.maxBytes ? { maxBytes: checked.maxBytes, byteLength: checked.byteLength } : null);
   }
   const stored = typeof uploads.putVariants === 'function'
    ? await uploads.putVariants({ prefix: restaurant.id + '/categories',
     id: localIdOf(restaurant.id, category.id), contentType: checked.contentType, data })
    : await uploads.put({ prefix: restaurant.id + '/categories',
     id: localIdOf(restaurant.id, category.id), contentType: checked.contentType, data });
   if (!stored.ok) {
    return fail(stored.code === 'metadata' ? 415 : 400, stored.code || 'upload-failed',
     stored.message || stored.ownerMessage || 'The photo could not be stored.');
   }
   const variants = {};
   const sourceVariants = stored.variants && Object.keys(stored.variants).length ? stored.variants
    : { card640: { name: 'card640', width: 0, height: 0, key: stored.key, url: stored.url,
     contentType: stored.contentType, byteLength: stored.byteLength, resized: false } };
   for (const [name, variant] of Object.entries(sourceVariants)) {
    variants[name] = { ...variant, url: absolutePhotoUrl(variant.url, request) };
   }
   const tile = variants.thumb320 || variants.card640;
   const focal = body.focal && typeof body.focal === 'object' ? body.focal : null;
   const patch = { photo: tile ? tile.url : absolutePhotoUrl(stored.url, request),
    photo_variants_json: variants };
   if (focal) {
    patch.focal_x = Math.max(0, Math.min(1, Number(focal.x)));
    patch.focal_y = Math.max(0, Math.min(1, Number(focal.y)));
   }
   if (body.alt && typeof body.alt === 'object') patch.alt_json = localized(body.alt) || {};
   const updated = await store.update('categories', category.id, patch);
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(owned, restaurant.id, 'category.photo', 'category', category.id,
    { keys: Object.values(variants).map((variant) => variant.key),
     orientation: stored.orientation || 1,
     metadataStripped: !!(stored.metadata && stored.metadata.stripped) });
   return ok({
    category: categoryView(updated.row),
    photo: { url: patch.photo, key: tile ? tile.key : stored.key,
     contentType: stored.contentType, byteLength: stored.byteLength, variants,
     resized: stored.resized !== false, codec: stored.codec || '',
     orientation: stored.orientation || 1, metadata: stored.metadata || null },
    resized: stored.resized !== false, ownerMessage: stored.ownerMessage || '',
    variants, photoVariant: variants.thumb320 ? 'thumb320' : 'card640',
   }, 201);
  }
  async function uploadItemPhoto(request, restaurantRef) {
   const restaurant = await restaurantByRef(restaurantRef);
   if (!restaurant) return fail(404, 'not-found', 'No such restaurant.');
   const owned = await ownedRestaurant(request, restaurant.id, 'menu-edit');
   if (owned.status) return fail(owned.status, owned.code, owned.message);
   // Round 17: the same studio uploads a category tile photo. `categoryId`
   // selects that target; everything downstream (validation, variants,
   // metadata stripping, content-hash keys) is the identical pipeline.
   const wantedCategory = text((request.body || {}).categoryId || (request.query || {}).categoryId);
   if (wantedCategory) return await uploadCategoryPhoto(request, owned, restaurant, wantedCategory);
   const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body)
    && !(request.body instanceof Uint8Array) && !(typeof ArrayBuffer !== 'undefined' && request.body instanceof ArrayBuffer)
    ? request.body : {};
   const query = request.query || {};
   const headers = request.headers || {};
   const itemId = text(body.itemId || query.itemId);
   let item = itemId ? await store.get('items', itemId) : null;
   if (!item && itemId) item = await store.get('items', platformId(restaurant.id, itemId));
   if (!item || item.restaurant_id !== restaurant.id) {
    return fail(400, 'invalid-body', 'itemId: name an item of this restaurant');
   }
   const parsed = dataUrlParts(body.dataUrl);
   const contentType = text(body.contentType) || (parsed && parsed.contentType)
    || text(headers['content-type']) || '';
   const data = parsed ? base64Bytes(parsed.base64)
    : (body.data !== undefined ? body.data : (request.rawBody !== undefined ? request.rawBody : request.body));
   const declared = Number.isInteger(body.byteLength) ? body.byteLength : undefined;
   const wantedVariant = text(body.photoVariant || body.variant || query.photoVariant);
   if (wantedVariant && PHOTO_VARIANTS.indexOf(wantedVariant) === -1) {
    return fail(400, 'invalid-body', 'photoVariant: must be one of ' + PHOTO_VARIANTS.join(', '));
   }
   // The declared type must match the bytes (round-13 review: a script
   // labelled image/webp was stored and served as a photo). Size/type are
   // validated first so an oversized upload still names the cap.
   const sniff = (bytes) => {
    const view = bytes instanceof Uint8Array ? bytes
     : (bytes && typeof bytes === 'object' && typeof bytes.byteLength === 'number'
      ? new Uint8Array(bytes) : null);
    if (!view || view.length < 3) return '';
    if (view[0] === 0xff && view[1] === 0xd8 && view[2] === 0xff) return 'image/jpeg';
    if (view.length >= 8 && view[0] === 0x89 && view[1] === 0x50 && view[2] === 0x4e &&
     view[3] === 0x47) return 'image/png';
    if (view.length >= 12 && String.fromCharCode(...view.slice(0, 4)) === 'RIFF' &&
     String.fromCharCode(...view.slice(8, 12)) === 'WEBP') return 'image/webp';
    return '';
   };
   const checkBytes = (type, bytes, byteLength) => {
    const checked = uploadsModule.validateUpload({ contentType: type, data: bytes, byteLength });
    if (!checked.ok) return checked;
    const actual = sniff(bytes);
    if (actual !== checked.contentType) {
     return { ok: false, code: 'bad-type',
      message: 'the upload bytes are not ' + checked.contentType + ' (they sniff as ' +
       (actual || 'not an image') + ')' };
    }
    return checked;
   };
   const refuse = (ready) => fail(ready.code === 'too-large' ? 413
    : (ready.code === 'bad-type' || ready.code === 'metadata' ? 415 : 400),
    ready.code, ready.message,
    ready.maxBytes ? { maxBytes: ready.maxBytes, byteLength: ready.byteLength } : null);
   // Client-resized variants (the console canvas) are used as supplied and
   // recorded resized:true with their real width/bytes; any variant the
   // client did not supply falls back to the main bytes, resized:false.
   const supplied = {};
   const rawVariants = body.variants && typeof body.variants === 'object' ? body.variants : null;
   if (rawVariants) {
    const entries = Array.isArray(rawVariants)
     ? rawVariants.map((entry) => [entry && (entry.name || entry.variant), entry])
     : Object.entries(rawVariants);
    for (const [name, entry] of entries) {
     if (PHOTO_VARIANTS.indexOf(name) === -1 || !entry || typeof entry !== 'object') continue;
     const variantParsed = dataUrlParts(entry.dataUrl);
     const variantData = variantParsed ? base64Bytes(variantParsed.base64) : entry.data;
     if (variantData === undefined || variantData === null) continue;
     supplied[name] = {
      contentType: text(entry.contentType) || (variantParsed && variantParsed.contentType) || contentType,
      data: variantData,
      width: Number.isInteger(entry.width) && entry.width > 0 ? entry.width : null,
     };
    }
   }
   const hasMainBytes = !!parsed || body.data !== undefined || request.rawBody !== undefined;
   const mainData = !hasMainBytes && supplied.card640 ? supplied.card640.data : data;
   const mainType = mainData === data ? contentType : supplied.card640.contentType;
   const mainCheck = checkBytes(mainType, mainData, hasMainBytes ? declared : undefined);
   if (!mainCheck.ok) return refuse(mainCheck);
   for (const [name, variant] of Object.entries(supplied)) {
    const checked = checkBytes(variant.contentType, variant.data, undefined);
    if (!checked.ok) return refuse(checked);
    variant.contentType = checked.contentType;
    variant.byteLength = checked.byteLength;
   }
   let ready;
   if (Object.keys(supplied).length) {
    const widths = { thumb320: 320, card640: 640, hero1280: 1280 };
    const variants = {}; const storedKeys = [];
    for (const name of PHOTO_VARIANTS) {
     const variant = supplied[name];
     // Round 17: a client-resized variant arrives already encoded, so it is
     // sanitized here too — the no-location guarantee cannot depend on what
     // the browser chose to leave in the bytes.
     const variantBytes = variant ? variant.data : mainData;
     const variantType = variant ? variant.contentType : mainCheck.contentType;
     const cleaned = uploads.sanitize
      ? uploads.sanitize(variantBytes, variantType)
      : { ok: true, bytes: variantBytes, contentType: variantType };
     if (!cleaned.ok) {
      for (const key of storedKeys) if (typeof uploads.remove === 'function') await uploads.remove(key);
      return fail(415, 'metadata', uploads.ownerMessageFor
       ? uploads.ownerMessageFor(cleaned.reason)
       : 'This image could not be read, so its hidden metadata could not be removed.');
     }
     const stored = await uploads.put({
      prefix: restaurant.id + '/items',
      id: localIdOf(restaurant.id, item.id) + '-' + name,
      contentType: cleaned.contentType || variantType,
      data: cleaned.bytes,
     });
     if (!stored.ok) {
      for (const key of storedKeys) if (typeof uploads.remove === 'function') await uploads.remove(key);
      return refuse(stored);
     }
     storedKeys.push(stored.key);
     variants[name] = { name, width: variant && variant.width ? variant.width : widths[name],
      key: stored.key, url: stored.url, contentType: stored.contentType,
      byteLength: stored.byteLength, resized: !!variant };
    }
    ready = { ok: true, key: variants.card640.key, url: variants.card640.url,
     contentType: variants.card640.contentType, byteLength: variants.card640.byteLength,
     variants, resized: true };
   } else {
    // One upload, three stable variant keys (same bytes under each until a
    // resizer exists — see platform/uploads.js).
    const uploadInput = { prefix: restaurant.id + '/items', id: localIdOf(restaurant.id, item.id),
     contentType: mainCheck.contentType, data: mainData, byteLength: declared };
    ready = typeof uploads.putVariants === 'function'
     ? await uploads.putVariants(uploadInput)
     : await uploads.put(uploadInput);
    if (!ready.ok) return refuse(ready);
   }
   const previous = text(item.photo);
   const previousVariants = normalizeVariants(item.photo_variants_json);
   const variants = {};
   const sourceVariants = ready.variants || { card640: { name: 'card640', width: 640, key: ready.key,
    url: ready.url, contentType: ready.contentType, byteLength: ready.byteLength, resized: false } };
   for (const [name, variant] of Object.entries(sourceVariants)) {
    variants[name] = { ...variant, url: absolutePhotoUrl(variant.url, request) };
   }
   const selected = wantedVariant && variants[wantedVariant] ? wantedVariant
    : (previousVariants._selected && variants[previousVariants._selected] ? previousVariants._selected : 'card640');
   if (variants[selected]) variants._selected = selected;
   const storedUrl = variants[selected] ? variants[selected].url : absolutePhotoUrl(ready.url, request);
   const patched = await store.update('items', item.id, { photo: storedUrl, photo_variants_json: variants });
   if (!patched.ok) return fail(400, 'invalid-row', patched.errors.join('; '));
   const nowMs = clock();
   for (const variant of Object.values(variants)) {
    if (!variant || typeof variant !== 'object' || !variant.key) continue;
    const row = { id: variant.key, restaurant_id: restaurant.id, item_id: item.id,
     variant: variant.name, width: variant.width || 0, height: variant.height || 0,
     codec: variant.codec || (ready.codec || ''), byte_length: variant.byteLength || 0,
     content_type: variant.contentType || ready.contentType, url: variant.url,
     resized: variant.resized ? 1 : 0, updated_at: nowMs };
    const existing = await store.get('photo_objects', variant.key);
    if (existing) await store.update('photo_objects', variant.key, row);
    else await store.insert('photo_objects', { ...row, created_at: nowMs });
   }
   // Replacing a photo removes the old objects that are ours and no longer
   // pointed at by this item (a different extension, another item's key).
   const newKeys = new Set(Object.values(variants).filter((v) => v && v.key).map((v) => v.key));
   if (ready.key) newKeys.add(ready.key);
   const oldKeys = new Set();
   const previousKey = photoKeyOf(previous);
   if (previousKey) oldKeys.add(previousKey);
   for (const name of PHOTO_VARIANTS) {
    if (previousVariants[name] && previousVariants[name].key) oldKeys.add(previousVariants[name].key);
    const key = previousVariants[name] ? photoKeyOf(previousVariants[name].url) : '';
    if (key) oldKeys.add(key);
   }
   const removedKeys = [];
   for (const oldKey of oldKeys) {
    if (newKeys.has(oldKey)) continue;
    let removed = false;
    if (typeof uploads.remove === 'function') removed = await uploads.remove(oldKey);
    if (await store.get('photo_objects', oldKey)) { await store.remove('photo_objects', oldKey); removed = true; }
    if (removed) removedKeys.push(oldKey);
   }
   await audit(owned, restaurant.id, 'photo.upload', 'item', item.id,
    { variantKeys: [...newKeys], selected, byteLength: ready.byteLength,
     resized: ready.resized !== false, codec: ready.codec || '',
     orientation: ready.orientation || 1,
     metadataStripped: !!(ready.metadata && ready.metadata.stripped),
     hadGps: !!(ready.metadata && ready.metadata.hadGps) });
   return ok({
    photo: { url: storedUrl, key: variants[selected] ? variants[selected].key : ready.key,
     contentType: ready.contentType, byteLength: ready.byteLength, variants,
     resized: ready.resized !== false, codec: ready.codec || '',
     source: ready.source || null, note: ready.resizeNote || '',
     orientation: ready.orientation || 1, metadata: ready.metadata || null },
    resized: ready.resized !== false, codec: ready.codec || '', resizeNote: ready.resizeNote || '',
    ownerMessage: ready.ownerMessage || '',
    orientation: ready.orientation || 1,
    animated: !!ready.animated,
    metadata: ready.metadata || null,
    sourceFacts: uploads.describeUpload ? uploads.describeUpload(mainData, mainCheck.contentType) : null,
    variants, photoVariants: variants, photoVariant: selected,
    item: itemView(patched.row),
    replaced: !!previous, sameKey: !!previous && previous === storedUrl,
    removedKey: previousKey && removedKeys.indexOf(previousKey) !== -1 ? previousKey : null,
    removedKeys,
   }, 201);
  }
  // Serving: a stored key comes back with its content type and an immutable
  // cache header. The key is the whole path after /api/photos/, so a nested
  // prefix (restaurant/items/file.webp) survives.
  // Round 15: a stored variant is immutable because its KEY contains the hash
  // of its own bytes (platform/uploads.js), so a year-long immutable cache is
  // honest: new bytes get a new URL. The answer carries the length, a strong
  // ETag derived from that hash, nosniff, and a 304 for a matching
  // If-None-Match, which is what a CDN and a browser both want.
  async function servePhoto(request, key) {
   const wanted = decodeURIComponent(String(key || '')).replace(/^\/+/, '');
   if (!wanted) return fail(404, 'not-found', 'No photo key.');
   if (typeof uploads.get !== 'function') return fail(404, 'not-found', 'This platform has no photo store.');
   const found = await uploads.get(wanted);
   if (!found) return fail(404, 'not-found', 'No photo at that key.');
   const payload = found.object !== undefined ? found.object : found.data;
   const bytes = payload && typeof payload.length === 'number' ? payload : null;
   const headers = (request && request.headers) || {};
   const hashMatch = wanted.match(/-([0-9a-f]{12})\.[a-z0-9]+$/i);
   const etag = '"' + (hashMatch ? hashMatch[1] : uploadsModule.contentHash
    ? uploadsModule.contentHash(bytes || new Uint8Array(0)) : wanted.replace(/[^a-z0-9]/gi, '').slice(-16)) + '"';
   const ifNoneMatch = text(headers['if-none-match']);
   const base = {
    'content-type': found.contentType || 'application/octet-stream',
    'cache-control': 'public, max-age=31536000, immutable',
    etag,
    'x-content-type-options': 'nosniff',
    'access-control-expose-headers': 'etag, content-length, x-image-width, x-image-height',
   };
   if (bytes) base['content-length'] = String(bytes.length);
   // The dimensions travel with the image, so a client can reserve the box
   // (and a test can prove the width the URL promises) without decoding it.
   const described = bytes ? imageModule.describe(bytes) : null;
   if (described) {
    base['x-image-width'] = String(described.width);
    base['x-image-height'] = String(described.height);
   }
   if (Number.isInteger(found.byteLength) && !bytes) base['content-length'] = String(found.byteLength);
   if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch.indexOf(etag) !== -1)) {
    return { status: 304, body: null, binary: true, headers: base };
   }
   return { status: 200, body: payload, binary: true, headers: base };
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
   // Round 16 consent: analytics off means no event row, full stop. The
   // answer says suppressed so the client stops retrying, and nothing about
   // the guest is stored to prove it.
   if (body.consentAnalytics === false || body.analyticsConsent === false) {
    return ok({ suppressed: true, reason: 'analytics-consent-off' }, 202);
   }
   if (text(body.guestCode || body.code)) {
    const found = await guestProfileByCode(body.guestCode || body.code);
    if (!found.error && guestPortability
     && !guestPortability.canCollectAnalytics(guestConsentOf(found.row))
     && (found.row.consent_json && found.row.consent_json.analytics === false)) {
     return ok({ suppressed: true, reason: 'analytics-consent-off' }, 202);
    }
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
   const owned = await ownedRestaurant(request, restaurant.id, 'analytics');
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
  // Guest account: one device-link code names one guest's small state.
  // Only the code's SHA-256 is stored; the code itself is shown once, to the
  // guest who asked for it. Round 14: tombstone conflicts on sync, a
  // read-only shared saved list, export and confirmed delete.
  async function guestCodeHash(code) {
   return await auth.hashToken('menu.guest-code:' + code);
  }
  async function guestProfileByCode(rawCode) {
   const code = guestSync.normaliseCode(rawCode);
   if (!code) return { error: fail(400, 'invalid-code', 'code: 4-32 letters and digits') };
   const row = await store.first('guest_profiles', { code_hash: await guestCodeHash(code) });
   if (!row) return { error: fail(404, 'unknown-code', 'That device-link code does not exist.') };
   return { code, row };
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
   // A removal on either side wins and is surfaced as a conflict; only an
   // explicit keep-list resolution (body.resolutions / body.resolution)
   // restores the kept copy. See platform/guest-sync.js.
   const resolutions = body.resolutions !== undefined ? body.resolutions
    : (body.conflictResolutions !== undefined ? body.conflictResolutions : body.resolution);
   const merged = guestSync.merge(state, row ? row.data_json : null, { resolutions });
   const data = { ...merged.state, updatedAt: Math.max(merged.state.updatedAt, nowMs) };
   // Round 15: every conflict is written to a history row, so the app can show
   // what clashed and how it was settled instead of losing it on the next sync.
   if (row && merged.conflicts.length) await recordConflicts(row.id, merged.conflicts, nowMs);
   if (row) {
    const updated = await store.update('guest_profiles', row.id,
     { data_json: data, updated_at: nowMs, last_active_at: nowMs });
    if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   } else {
    const inserted = await insertRow('guest_profiles', {
     id: store.nextId('gst'), code_hash: await guestCodeHash(code),
     data_json: data, last_active_at: nowMs, created_at: nowMs, updated_at: nowMs,
    });
    if (inserted.error) return inserted.error;
   }
   return ok({ code, state: data, counts: merged.counts, conflicts: merged.conflicts,
    consent: row ? guestConsentOf(row) : guestPortability.normalizeConsent(null),
    retentionDays: row ? (row.retention_days || 365) : 365,
    created: !row }, row ? 200 : 201);
  }
  async function guestState(request, rawCode) {
   const found = await guestProfileByCode(rawCode);
   if (found.error) return found.error;
   await touchGuest(found.row);
   return ok({ code: found.code, state: guestSync.cleanState(found.row.data_json),
    consent: guestConsentOf(found.row),
    notificationPrefs: (found.row.consent_json || {}).notificationPrefs || null,
    retention: guestPortability.retentionState({
     lastActiveAt: found.row.last_active_at || found.row.updated_at,
     retentionDays: found.row.retention_days || 365 }, { nowMs: clock() }),
    updatedAt: found.row.updated_at });
  }
  function shareView(row, token) {
   const saved = Array.isArray(row.saved_json) ? row.saved_json : [];
   return { id: token || row.id, shareId: token || row.id, token: token || undefined,
    url: token ? '/api/guest/share/' + token : undefined,
    savedRestaurants: saved, saved, readOnly: true, createdAt: row.created_at };
  }
  async function guestShareCreate(request) {
   const body = request.body || {};
   let profile = null; let code = '';
   if (text(body.code)) {
    const found = await guestProfileByCode(body.code);
    if (found.error) return found.error;
    profile = found.row; code = found.code;
   }
   const explicit = Array.isArray(body.savedRestaurants) ? body.savedRestaurants
    : (Array.isArray(body.saved) ? body.saved : null);
   if (!profile && !explicit) return fail(400, 'invalid-body', 'code: required to share a saved list');
   const nowMs = clock();
   if (!profile) {
    code = guestSync.randomCode();
    if (!code) return fail(500, 'internal', 'No crypto source available to mint a device-link code.');
    const inserted = await insertRow('guest_profiles', {
     id: store.nextId('gst'), code_hash: await guestCodeHash(code),
     data_json: { ...guestSync.cleanState({ savedRestaurants: explicit }), updatedAt: nowMs },
     created_at: nowMs, updated_at: nowMs,
    });
    if (inserted.error) return inserted.error;
    profile = inserted.row;
   }
   const saved = guestSync.cleanState({
    savedRestaurants: explicit || guestSync.cleanState(profile.data_json).savedRestaurants,
   }).savedRestaurants;
   const token = auth.randomHex(16);
   const inserted = await insertRow('guest_shares', {
    id: store.nextId('shr'), profile_id: profile.id,
    token_hash: await auth.hashToken('menu.guest-share:' + token),
    saved_json: saved, created_at: nowMs,
   });
   if (inserted.error) return inserted.error;
   await audit(null, null, 'guest.share.create', 'guest_share', inserted.row.id, { saved: saved.length });
   const share = shareView(inserted.row, token);
   return ok({ share, shareId: token, token, url: share.url, savedRestaurants: saved,
    readOnly: true, code: code || undefined }, 201);
  }
  async function guestShareByToken(rawToken) {
   const token = text(rawToken);
   if (!token) return null;
   return store.first('guest_shares', { token_hash: await auth.hashToken('menu.guest-share:' + token) });
  }
  async function guestShareRead(request, rawToken) {
   const row = await guestShareByToken(rawToken);
   if (!row) return fail(404, 'unknown-share', 'That shared list does not exist.');
   const share = shareView(row, text(rawToken));
   return ok({ share, shareId: share.shareId, savedRestaurants: share.savedRestaurants,
    saved: share.savedRestaurants, readOnly: true, createdAt: row.created_at });
  }
  async function guestShareSaveAll(request, rawToken) {
   const row = await guestShareByToken(rawToken);
   if (!row) return fail(404, 'unknown-share', 'That shared list does not exist.');
   const body = request.body || {};
   const saved = Array.isArray(row.saved_json) ? row.saved_json : [];
   const nowMs = clock();
   let profile = null; let code = '';
   if (text(body.code)) {
    const found = await guestProfileByCode(body.code);
    if (found.error) return found.error;
    profile = found.row; code = found.code;
   }
   if (!profile) {
    code = guestSync.randomCode();
    if (!code) return fail(500, 'internal', 'No crypto source available to mint a device-link code.');
    const data = { ...guestSync.cleanState({ savedRestaurants: saved }), updatedAt: nowMs };
    const inserted = await insertRow('guest_profiles', {
     id: store.nextId('gst'), code_hash: await guestCodeHash(code),
     data_json: data, created_at: nowMs, updated_at: nowMs,
    });
    if (inserted.error) return inserted.error;
    await audit(null, null, 'guest.share.save-all', 'guest_profile', inserted.row.id, { saved: saved.length });
    return ok({ code, state: data, savedRestaurants: data.savedRestaurants,
     saved: saved.length, created: true }, 201);
   }
   // Save-all is the recipient's explicit choice, so it is a keep-list
   // resolution for exactly these ids (their tombstones are dropped).
   const current = guestSync.cleanState(profile.data_json);
   const merged = guestSync.merge(
    { ...current, savedRestaurants: current.savedRestaurants.concat(saved) }, current,
    { resolutions: saved.map((id) => ({ type: 'saved', id, choice: 'keep-list' })) });
   const data = { ...merged.state, updatedAt: nowMs };
   const updated = await store.update('guest_profiles', profile.id, { data_json: data, updated_at: nowMs });
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(null, null, 'guest.share.save-all', 'guest_profile', profile.id, { saved: saved.length });
   return ok({ code, state: data, savedRestaurants: data.savedRestaurants,
    saved: saved.length, conflicts: merged.conflicts, created: false });
  }
  // One row per conflict, deduped on (profile, type, item, removedAt,
  // resolution): a device that keeps re-sending the same stale list does not
  // grow the history without bound.
  async function recordConflicts(profileId, conflicts, nowMs) {
   const existing = await store.all('guest_conflicts', { profile_id: profileId });
   const seen = new Set(existing.map((row) => [row.type, row.item_id, row.removed_at, row.resolution, row.resolved ? 1 : 0].join('|')));
   for (const conflict of conflicts) {
    const key = [conflict.type, conflict.id, conflict.removedAt, conflict.resolution || '', conflict.resolved ? 1 : 0].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    await insertRow('guest_conflicts', {
     id: store.nextId('gcf'), profile_id: profileId, type: conflict.type,
     item_id: text(conflict.id).slice(0, 120), removed_at: Number.isFinite(conflict.removedAt) ? conflict.removedAt : 0,
     kept_by: text(conflict.keptBy), removed_by: text(conflict.removedBy),
     resolution: text(conflict.resolution) || 'removed', resolved: conflict.resolved ? 1 : 0,
     at_ms: nowMs, created_at: nowMs,
    });
   }
  }
  function conflictView(row) {
   return { id: row.id, type: row.type, itemId: row.item_id, removedAt: row.removed_at,
    keptBy: row.kept_by, removedBy: row.removed_by, resolution: row.resolution,
    resolved: row.resolved === 1 || row.resolved === true, atMs: row.at_ms,
    summary: (row.type === 'favourite' ? 'Favourite ' : 'Saved place ') + row.item_id +
     (row.resolved ? ' kept (' + row.resolution + ')' : ' removed on another device') };
  }
  async function guestConflicts(request, rawCode) {
   const body = request.body || {};
   const found = await guestProfileByCode(rawCode || body.code);
   if (found.error) return found.error;
   const rows = (await store.all('guest_conflicts', { profile_id: found.row.id }))
    .sort((a, b) => b.at_ms - a.at_ms || (a.id < b.id ? 1 : -1));
   return ok({ code: found.code, profileId: found.row.id, count: rows.length,
    conflicts: rows.map(conflictView),
    unresolved: rows.filter((row) => !(row.resolved === 1 || row.resolved === true)).length });
  }
  // Rotate: a new device-link code replaces the old one, which stops resolving
  // immediately (the old code's hash is overwritten, so a screenshot of the
  // old code is useless). The profile, its saved places and its shared links
  // survive: only the key changes.
  async function guestRotate(request, rawCode) {
   const body = request.body || {};
   const found = await guestProfileByCode(rawCode || body.code);
   if (found.error) return found.error;
   const next = guestSync.randomCode();
   if (!next) return fail(500, 'internal', 'No crypto source available to mint a device-link code.');
   const updated = await store.update('guest_profiles', found.row.id,
    { code_hash: await guestCodeHash(next), updated_at: clock() });
   if (!updated.ok) return fail(400, 'invalid-row', updated.errors.join('; '));
   await audit(null, null, 'guest.code.rotate', 'guest_profile', found.row.id, {});
   return ok({ code: next, rotated: true, previousCodeInvalid: true,
    state: guestSync.cleanState(updated.row.data_json), updatedAt: updated.row.updated_at });
  }
  async function guestExport(request, rawCode) {
   const body = request.body || {};
   const found = await guestProfileByCode(rawCode || body.code);
   if (found.error) return found.error;
   const shares = (await store.all('guest_shares', { profile_id: found.row.id }))
    .map((row) => ({ id: row.id, savedRestaurants: row.saved_json || [],
     readOnly: true, createdAt: row.created_at }));
   // Round 15: the export is everything the platform holds for this guest —
   // the state, the shared lists (with their saved entries) and the conflict
   // history — so "export my data" means all of it.
   const conflicts = (await store.all('guest_conflicts', { profile_id: found.row.id }))
    .sort((a, b) => b.at_ms - a.at_ms).map(conflictView);
   const exported = {
    profileId: found.row.id, createdAt: found.row.created_at, updatedAt: found.row.updated_at,
    state: guestSync.cleanState(found.row.data_json), sharedLists: shares,
    sharedListCount: shares.length,
    sharedRestaurants: [...new Set(shares.flatMap((share) => share.savedRestaurants || []))],
    conflicts, conflictCount: conflicts.length,
    counts: { saved: guestSync.cleanState(found.row.data_json).savedRestaurants.length,
     favourites: guestSync.cleanState(found.row.data_json).favourites.length,
     sharedLists: shares.length, conflicts: conflicts.length },
   };
   return ok({ export: exported, ...exported });
  }
  async function guestDelete(request, rawCode) {
   const body = request.body || {};
   const query = request.query || {};
   const confirmed = body.confirm === true || body.confirmed === true ||
    text(body.confirmation).toUpperCase() === 'DELETE' ||
    query.confirm === 'true' || query.confirm === '1';
   if (!confirmed) {
    return fail(400, 'confirmation-required',
     'Deleting removes this guest profile and its shared lists for good. Send {confirm:true} to confirm.');
   }
   const found = await guestProfileByCode(rawCode || body.code);
   if (found.error) return found.error;
   const profileId = found.row.id;
   // Round 17 review fix: deletion used to leave orders pointing at the
   // deleted profile. Now every reference is cleared or removed and the
   // answer reports the cascade table by table, so "delete everything" can
   // be checked instead of believed.
   const cascade = { shares: 0, conflicts: 0, subscriptions: 0, exposures: 0,
    ordersDetached: 0 };
   const guestHash = await hashGuestKey(found.code);
   const ownOrders = (await store.all('orders', {})).filter((row) => row.guest_profile_id === profileId);
   const ownOrderIds = new Set(ownOrders.map((row) => row.id));
   for (const sub of await store.all('push_subscriptions', { guest_profile_id: profileId })) {
    if ((await store.remove('push_subscriptions', sub.id)).ok) cascade.subscriptions += 1;
   }
   for (const share of await store.all('guest_shares', { profile_id: profileId })) {
    if ((await store.remove('guest_shares', share.id)).ok) cascade.shares += 1;
   }
   for (const conflict of await store.all('guest_conflicts', { profile_id: profileId })) {
    if ((await store.remove('guest_conflicts', conflict.id)).ok) cascade.conflicts += 1;
   }
   // Exposures are keyed by a hash of the guest key, and by order id: both
   // are followed so a menu-view record does not outlive the guest.
   for (const exposure of await store.all('menu_exposures', {})) {
    const mine = (exposure.guest_key_hash && exposure.guest_key_hash === guestHash)
     || (exposure.order_id && ownOrderIds.has(exposure.order_id));
    if (mine && (await store.remove('menu_exposures', exposure.id)).ok) cascade.exposures += 1;
   }
   // Orders belong to the restaurant's books: the reference to the guest is
   // cleared, the order itself is not destroyed.
   for (const order of ownOrders) {
    const cleared = await store.update('orders', order.id, { guest_profile_id: null, guest_key_hash: null });
    if (cleared.ok) cascade.ordersDetached += 1;
   }
   const result = await store.remove('guest_profiles', profileId);
   if (!result.ok) return fail(400, 'invalid-row', result.errors.join('; '));
   // Prove it: re-read every table that can reference a profile.
   const remaining = {
    shares: (await store.all('guest_shares', {})).filter((row) => row.profile_id === profileId).length,
    conflicts: (await store.all('guest_conflicts', {})).filter((row) => row.profile_id === profileId).length,
    subscriptions: (await store.all('push_subscriptions', {}))
     .filter((row) => row.guest_profile_id === profileId).length,
    exposures: (await store.all('menu_exposures', {}))
     .filter((row) => (row.guest_key_hash && row.guest_key_hash === guestHash)
      || (row.order_id && ownOrderIds.has(row.order_id))).length,
    orders: (await store.all('orders', {})).filter((row) => row.guest_profile_id === profileId).length,
    profile: (await store.get('guest_profiles', profileId)) ? 1 : 0,
   };
   const remainingReferences = Object.values(remaining).reduce((sum, value) => sum + value, 0);
   await audit(null, null, 'guest.delete', 'guest_profile', profileId,
    { cascade, remainingReferences });
   return ok({ deleted: true, profileId, removedShares: cascade.shares,
    removedConflicts: cascade.conflicts, cascade, remaining, remainingReferences,
    message: 'Your guest profile, its shared lists, its notification subscription and its order history links were deleted. The code no longer works.' });
  }

  async function route(request) {
   const req = request || {};
   const method = String(req.method || 'GET').toUpperCase();
   const rawPath = String(req.path || '/');
   const [pathname, search] = rawPath.split('?');
   const query = { ...parseQuery(search), ...(req.query || {}) };
   const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean)
    .map((part) => { try { return decodeURIComponent(part); } catch (error) { return part; } });
   // rawBody rides along: a raw photo upload arrives there from the Worker /
   // dev server (round-13 defect: it was dropped here, so raw uploads only
   // worked when a test put the bytes in `body`).
   const normalized = { method, query, body: req.body || {}, headers: req.headers || {}, rawBody: req.rawBody };
   if (method === 'OPTIONS') return { status: 204, body: null };
   if (parts[0] !== 'api') return fail(404, 'not-found', 'Not an API route.');
   if (parts[1] === 'health' && method === 'GET') return await health();
   if (parts[1] === 'owners' && parts.length === 2 && method === 'POST') return await register(normalized);
   if (parts[1] === 'photos' && method === 'GET') {
    return await servePhoto(normalized, pathname.slice('/api/photos/'.length));
   }
   if (parts[1] === 'staff' && method === 'POST' &&
    ((parts.length === 4 && parts[2] === 'invites' && parts[3] === 'accept') ||
     (parts.length === 3 && parts[2] === 'accept'))) return await acceptInvite(normalized);
   if (parts[1] === 'invites' && parts.length === 3 && parts[2] === 'accept' && method === 'POST') {
    return await acceptInvite(normalized);
   }
   if (parts[1] === 'guest') {
    if ((parts.length === 2 || (parts.length === 3 && parts[2] === 'sync')) && method === 'POST') {
     return await guestSyncRequest(normalized);
    }
    if (parts.length === 3 && (parts[2] === 'share' || parts[2] === 'shared') && method === 'POST') {
     return await guestShareCreate(normalized);
    }
    if (parts.length === 4 && (parts[2] === 'share' || parts[2] === 'shared') && method === 'GET') {
     return await guestShareRead(normalized, parts[3]);
    }
    if (parts.length === 5 && (parts[2] === 'share' || parts[2] === 'shared') &&
     (parts[4] === 'save-all' || parts[4] === 'save') && method === 'POST') {
     return await guestShareSaveAll(normalized, parts[3]);
    }
    if (parts.length === 3 && parts[2] === 'rotate' && method === 'POST') return await guestRotate(normalized, null);
    if (parts.length === 4 && parts[3] === 'rotate' && method === 'POST') {
     return await guestRotate(normalized, parts[2] === 'code' ? null : parts[2]);
    }
    if (parts.length === 3 && parts[2] === 'conflicts' && method === 'POST') return await guestConflicts(normalized, null);
    if (parts.length === 4 && parts[3] === 'conflicts' && method === 'GET') return await guestConflicts(normalized, parts[2]);
    if (parts.length === 3 && parts[2] === 'export' && method === 'POST') return await guestExport(normalized, null);
    if (parts.length === 3 && parts[2] === 'delete' && method === 'POST') return await guestDelete(normalized, null);
    if (parts.length === 4 && parts[3] === 'export' && method === 'GET') return await guestExport(normalized, parts[2]);
    if (parts.length === 4 && parts[3] === 'delete' && method === 'POST') return await guestDelete(normalized, parts[2]);
    // Round 16 guest v4: portable file, import, consent, audit, retention.
    if (parts.length === 3 && parts[2] === 'retention' && method === 'POST') {
     return await guestRetentionRun(normalized);
    }
    if (parts.length === 4 && parts[2] === 'retention' && parts[3] === 'run' && method === 'POST') {
     return await guestRetentionRun(normalized);
    }
    if (parts.length === 4 && parts[3] === 'export-file' && method === 'GET') {
     return await guestExportFile(normalized, parts[2]);
    }
    if (parts.length === 4 && parts[3] === 'import' && method === 'POST') {
     return await guestImport(normalized, parts[2]);
    }
    if (parts.length === 4 && (parts[3] === 'consent' || parts[3] === 'preferences')
     && (method === 'GET' || method === 'PUT' || method === 'POST' || method === 'PATCH')) {
     return await guestConsent(normalized, parts[2]);
    }
    if (parts.length === 4 && parts[3] === 'audit' && method === 'GET') {
     return await guestAudit(normalized, parts[2]);
    }
    // Round 17 guest v5: answering the retention warning, and the platform-held
    // orders and bookings travelling in the export.
    if (parts.length === 4 && (parts[3] === 'keep' || parts[3] === 'keep-profile') && method === 'POST') {
     return await guestKeepProfile(normalized, parts[2]);
    }
    if (parts.length === 3 && method === 'GET') return await guestState(normalized, parts[2]);
    if (parts.length === 3 && method === 'DELETE') return await guestDelete(normalized, parts[2]);
   }
   if (parts[1] === 'push') {
    if (parts.length === 3 && parts[2] === 'vapid-public-key' && method === 'GET') return vapidPublicKey();
    // Round 17: the scheduled retry worker's contract. A token in the
    // environment authorizes it; without a token the route refuses, so an
    // open deployment cannot be swept by anyone who guesses the path.
    if (parts.length === 3 && parts[2] === 'sweep' && method === 'POST') {
     return await pushSweep(normalized);
    }
    if (parts.length === 3 && parts[2] === 'subscriptions' && method === 'GET') {
     return await pushSubscriptionState(normalized);
    }
    if (parts.length === 3 && parts[2] === 'subscriptions' && method === 'POST') {
     return await pushSubscribe(normalized);
    }
    if (parts.length === 3 && parts[2] === 'subscriptions' && method === 'DELETE') {
     return await pushUnsubscribe(normalized);
    }
    if (parts.length === 3 && parts[2] === 'unsubscribe' && method === 'POST') {
     return await pushUnsubscribe(normalized);
    }
   }
   if (parts[1] === 'sessions' && parts.length === 2 && method === 'POST') return signIn(normalized);
   if (parts[1] === 'sessions' && parts.length === 3 && parts[2] === 'refresh' && method === 'POST') {
    return await refreshSession(normalized);
   }
   if (parts[1] === 'sessions' && parts.length === 3 && parts[2] === 'scope' && method === 'POST') {
    return await scopeSession(normalized);
   }
   if (parts[1] === 'sessions' && parts.length === 3 && parts[2] === 'me' && method === 'GET') {
    return await sessionMe(normalized);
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
    if (parts.length === 3 && method === 'DELETE') return await deleteRestaurant(normalized, id);
    if (parts.length === 4 && parts[3] === 'menu' && method === 'PUT') return await publishMenu(normalized, id);
    // Round 15: drafts, schedules, approval and the scheduled run.
    if (parts.length === 5 && parts[3] === 'menu' && parts[4] === 'versions' && method === 'POST') {
     return await createDraftVersion(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'menu' && parts[4] === 'schedules' && method === 'GET') {
     return await listSchedules(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'menu' && parts[4] === 'schedules' && method === 'POST') {
     return await createSchedule(normalized, id);
    }
    if (parts.length === 6 && parts[3] === 'menu' && parts[4] === 'schedules' &&
     (parts[5] === 'run' || parts[5] === 'run-due') && method === 'POST') {
     return await runSchedules(normalized, id);
    }
    if (parts.length === 6 && parts[3] === 'menu' && parts[4] === 'schedules' && method === 'GET') {
     return await scheduleDiff(normalized, id, parts[5]);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'schedules' && parts[6] === 'approve' && method === 'POST') {
     return await approveSchedule(normalized, id, parts[5]);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'schedules' && parts[6] === 'cancel' && method === 'POST') {
     return await cancelSchedule(normalized, id, parts[5]);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'schedules' && parts[6] === 'diff' && method === 'GET') {
     return await scheduleDiff(normalized, id, parts[5]);
    }
    // Round 15: kitchen SLA + notifications.
    if (parts.length === 4 && parts[3] === 'sla' && method === 'GET') return await kitchenSla(normalized, id);
    if (parts.length === 4 && parts[3] === 'sla' && method === 'POST') return await escalateLateOrders(normalized, id);
    if (parts.length === 5 && parts[3] === 'sla' && parts[4] === 'check' && method === 'POST') {
     return await escalateLateOrders(normalized, id);
    }
    if (parts.length === 4 && parts[3] === 'notifications' && method === 'GET') {
     return await listNotifications(normalized, id);
    }
    // Round 16: delivery retry/log/preferences, kitchen ops, staged rollout.
    if (parts.length === 5 && parts[3] === 'notifications' && parts[4] === 'retry-due' && method === 'POST') {
     return await retryDueNotifications(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'notifications' && parts[4] === 'delivery-log' && method === 'GET') {
     return await deliveryLog(normalized, id);
    }
    // Round 17: the owner's view of delivery health and the one-tap requeue.
    if (parts.length === 5 && parts[3] === 'notifications' && parts[4] === 'dead-letters' && method === 'GET') {
     return await deadLetters(normalized, id);
    }
    if (parts.length === 7 && parts[3] === 'notifications' && parts[4] === 'dead-letters'
     && parts[6] === 'requeue' && method === 'POST') {
     return await requeueNotification(normalized, id, parts[5]);
    }
    if (parts.length === 5 && parts[3] === 'notifications' && parts[4] === 'sweep' && method === 'POST') {
     return await sweepNotifications(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'push' && parts[4] === 'subscriptions' && method === 'GET') {
     return await subscriptionCounts(normalized, id);
    }
    if (parts.length === 4 && parts[3] === 'notification-preferences'
     && (method === 'GET' || method === 'PUT' || method === 'PATCH' || method === 'POST')) {
     return await notificationPreferences(normalized, id);
    }
    if (parts.length === 4 && parts[3] === 'kitchen' && method === 'GET') {
     return await kitchenBoard(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'kitchen' && parts[4] === 'estimate' && method === 'POST') {
     return await kitchenEstimate(normalized, id);
    }
    // Round 17 task 4: the live queue board, the guest's own place in it, and
    // the prep-time suggestions measured ready times earn.
    if (parts.length === 5 && parts[3] === 'kitchen' && parts[4] === 'board' && method === 'GET') {
     return await kitchenQueueBoard(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'kitchen' && parts[4] === 'prep-learning' && method === 'GET') {
     return await prepLearningView(normalized, id);
    }
    if (parts.length === 6 && parts[3] === 'kitchen' && parts[4] === 'prep-learning'
     && parts[5] === 'apply' && method === 'POST') {
     return await prepLearningApply(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'kitchen' && parts[4] === 'analytics'
     && method === 'GET') {
     return await kitchenAnalyticsView(normalized, id);
    }
    if (parts.length === 6 && parts[3] === 'kitchen' && parts[4] === 'digest-delivery'
     && parts[5] === 'run' && method === 'POST') {
     return await runDigestDelivery(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'menu' && parts[4] === 'rollouts' && method === 'POST') {
     return await createRollout(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'menu' && parts[4] === 'rollouts' && method === 'GET') {
     return await listRollouts(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'menu' && parts[4] === 'exposures' && method === 'GET') {
     return await rolloutExposures(normalized, id, null);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'rollouts' && method === 'POST'
     && ['approve', 'comment', 'start', 'promote', 'rollback', 'reject', 'adjust'].indexOf(parts[6]) !== -1) {
     const action = parts[6] === 'start' ? 'start-rollout'
      : parts[6] === 'adjust' ? 'adjust-percentage' : parts[6];
     return await rolloutAction(normalized, id, parts[5], action);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'rollouts'
     && parts[6] === 'evaluate' && method === 'POST') {
     return await evaluateRollout(normalized, id, parts[5]);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'rollouts'
     && parts[6] === 'exposures' && method === 'GET') {
     return await rolloutExposures(normalized, id, parts[5]);
    }
    // Round 17: the ramp schedule, its automatic walk, the named-list editor
    // and the per-version funnel.
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'rollouts'
     && parts[6] === 'ramp' && (method === 'POST' || method === 'PUT')) {
     return await setRolloutRamp(normalized, id, parts[5]);
    }
    if (parts.length === 8 && parts[3] === 'menu' && parts[4] === 'rollouts'
     && parts[6] === 'ramp' && parts[7] === 'advance' && method === 'POST') {
     return await advanceRollout(normalized, id, parts[5]);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'rollouts'
     && (parts[6] === 'named-list' || parts[6] === 'guests') && (method === 'POST' || method === 'PUT')) {
     return await setRolloutNamedList(normalized, id, parts[5]);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'rollouts'
     && parts[6] === 'funnel' && method === 'GET') {
     return await rolloutFunnel(normalized, id, parts[5]);
    }
    if (parts.length === 5 && parts[3] === 'menu' && parts[4] === 'versions' && method === 'GET') {
     return await listMenuVersions(normalized, id);
    }
    if (parts.length === 6 && parts[3] === 'menu' && parts[4] === 'versions' && method === 'GET') {
     return await getMenuVersion(normalized, id, parts[5]);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'versions' &&
     parts[6] === 'rollback' && method === 'POST') return await rollbackMenu(normalized, id, parts[5]);
    // Round 18 task 4: per-dish diff between two versions, and rolling one
    // dish forward without republishing the whole menu.
    if (parts.length === 8 && parts[3] === 'menu' && parts[4] === 'versions'
     && parts[6] === 'diff' && method === 'GET') {
     return await dishVersionDiff(normalized, id, parts[5], parts[7]);
    }
    if (parts.length === 9 && parts[3] === 'menu' && parts[4] === 'versions'
     && parts[6] === 'dishes' && parts[8] === 'roll-forward' && method === 'POST') {
     return await rollForwardDish(normalized, id, parts[5], parts[7]);
    }
    // Round 19 task 4: several selected dishes as one version, a single dish
    // scheduled for a set time, and a dish's own history across versions.
    if (parts.length === 8 && parts[3] === 'menu' && parts[4] === 'versions'
     && parts[6] === 'dishes' && parts[7] === 'roll-forward' && method === 'POST') {
     const body = request.body || {};
     return await rollForwardDishes(normalized, id, parts[5], body.itemIds || body.dishes);
    }
    if (parts.length === 9 && parts[3] === 'menu' && parts[4] === 'versions'
     && parts[6] === 'dishes' && parts[8] === 'schedule' && method === 'POST') {
     return await scheduleDishRollForward(normalized, id, parts[5], parts[7]);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'dishes'
     && parts[6] === 'history' && method === 'GET') {
     return await dishHistoryView(normalized, id, parts[5]);
    }
    if (parts.length === 5 && parts[3] === 'menu' && parts[4] === 'dish-schedules'
     && method === 'GET') {
     return await listDishSchedules(normalized, id);
    }
    if (parts.length === 6 && parts[3] === 'menu' && parts[4] === 'dish-schedules'
     && parts[5] === 'run-due' && method === 'POST') {
     return await runDishSchedules(normalized, id);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'dish-schedules'
     && parts[6] === 'cancel' && method === 'POST') {
     return await cancelDishSchedule(normalized, id, parts[5]);
    }
    if (parts.length === 7 && parts[3] === 'menu' && parts[4] === 'dish-schedules'
     && parts[6] === 'approve' && method === 'POST') {
     return await approveDishSchedule(normalized, id, parts[5]);
    }
    if (parts.length === 5 && parts[3] === 'menu' && parts[4] === 'rollback' && method === 'POST') {
     return await rollbackMenu(normalized, id, null);
    }
    if (parts.length === 5 && parts[3] === 'menu' && parts[4] === 'diff' &&
     (method === 'GET' || method === 'POST')) return await menuDiff(normalized, id);
    if (parts.length === 4 && parts[3] === 'staff' && method === 'GET') return await listStaff(normalized, id);
    if (parts.length === 5 && parts[3] === 'staff' && parts[4] === 'invites' && method === 'GET') {
     return await listStaff(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'staff' &&
     (parts[4] === 'invites' || parts[4] === 'invite') && method === 'POST') return await createInvite(normalized, id);
    if (parts.length === 4 && parts[3] === 'invites' && method === 'POST') return await createInvite(normalized, id);
    if (parts.length === 6 && parts[3] === 'staff' && parts[4] === 'invites' && method === 'DELETE') {
     return await revokeInvite(normalized, id, parts[5]);
    }
    if (parts.length === 7 && parts[3] === 'staff' && parts[4] === 'invites' &&
     parts[6] === 'revoke' && method === 'POST') return await revokeInvite(normalized, id, parts[5]);
    if (parts.length === 5 && parts[3] === 'invites' && method === 'DELETE') {
     return await revokeInvite(normalized, id, parts[4]);
    }
    if (parts.length === 6 && parts[3] === 'staff' && parts[4] === 'members' && method === 'DELETE') {
     return await revokeMember(normalized, id, parts[5]);
    }
    if (parts.length === 7 && parts[3] === 'staff' && parts[4] === 'members' &&
     parts[6] === 'revoke' && method === 'POST') return await revokeMember(normalized, id, parts[5]);
    if (parts.length === 5 && parts[3] === 'staff' && method === 'DELETE') {
     return await revokeMember(normalized, id, parts[4]);
    }
    if (parts.length === 4 && (parts[3] === 'audit' || parts[3] === 'audit-log') && method === 'GET') {
     return await listAudit(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'photos' && parts[4] === 'storage' && method === 'GET') {
     return await getStorage(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'photos' && parts[4] === 'cleanup' && method === 'POST') {
     return await cleanupStorage(normalized, id);
    }
    if (parts.length === 4 && parts[3] === 'storage' && method === 'GET') return await getStorage(normalized, id);
    if (parts.length === 5 && parts[3] === 'storage' && parts[4] === 'cleanup' && method === 'POST') {
     return await cleanupStorage(normalized, id);
    }
    if (parts.length === 5 && parts[3] === 'storage' && parts[4] === 'unused' && method === 'DELETE') {
     return await cleanupStorage(normalized, id);
    }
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
   if (parts[1] === 'items' && parts.length === 3 && method === 'DELETE') return await deleteItem(normalized, parts[2]);
   if (parts[1] === 'categories' && parts.length === 3 && method === 'DELETE') return await deleteCategory(normalized, parts[2]);
   if (parts[1] === 'orders' && parts.length === 3 && method === 'GET') return await trackOrder(normalized, parts[2]);
   // Round 17: the guest's own place in the queue, moving as the kitchen works.
   if (parts[1] === 'orders' && parts.length === 4 && parts[3] === 'queue' && method === 'GET') {
    return await orderQueuePosition(normalized, parts[2]);
   }
   if (parts[1] === 'orders' && parts.length === 4 && parts[3] === 'arrived' && method === 'POST') {
    return await guestArrived(normalized, parts[2]);
   }
   if (parts[1] === 'orders' && parts.length === 4 &&
    (parts[3] === 'tracking' || parts[3] === 'status') && method === 'GET') return await trackOrder(normalized, parts[2]);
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
    'access-control-allow-headers': 'authorization, content-type, x-session, x-guest-key',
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
  return { handle, route, store, sessionOf, uploads, mailer, notifier, pushTransport, VERSION };
}

const api = { createApi, VERSION, slugify, localized, parseQuery, ORDER_STATUSES, BOOKING_STATUSES,
 SERVICE_STATUSES, SCHEDULE_STATUSES: ['proposed', 'approved', 'published', 'cancelled', 'rejected'] };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.MenuPlatformApi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
