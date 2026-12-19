// The schema, in JavaScript. platform/schema.sql is the same shape written for
// D1; this module is what the in-memory adapter enforces and what the API
// validates against, so a local test refuses exactly what production would.
//
// Column types: text | int | real | bool | json. A column marked `required`
// must be present and not null; `default` fills it in when the caller omits it.
// `min`/`max` are inclusive; `oneOf` is the enum; `range` marks a numeric
// column constrained to an interval (mirrored as a SQL CHECK).
(function (root) {
 const TABLES = {
  owners: {
   columns: {
    id: { type: 'text', required: true },
    name: { type: 'text', required: true, minLength: 1, maxLength: 80 },
    email: { type: 'text', required: true, minLength: 3, maxLength: 160 },
    password_hash: { type: 'text', required: true },
    salt: { type: 'text', required: true },
    iterations: { type: 'int', required: true, min: 1000, default: 60000 },
    role: { type: 'text', required: true, oneOf: ['owner', 'staff'], default: 'owner' },
    created_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [['email']],
   foreign: [],
  },
  sessions: {
   columns: {
    id: { type: 'text', required: true },
    owner_id: { type: 'text', required: true },
    // Round 14: a staff session is scoped to one restaurant with one role;
    // both stay null for an ordinary owner session.
    restaurant_id: { type: 'text', required: false },
    role: { type: 'text', required: false, oneOf: ['owner', 'manager', 'kitchen', 'staff'] },
    // Round 15: the bearer token itself is never stored. `token_hash` is its
    // SHA-256, so a stolen sessions table cannot be replayed (a token is high
    // entropy, so a fast hash is the right primitive here). Migration:
    // platform/migrations.js hashes any pre-round-15 row in place.
    token_hash: { type: 'text', required: true, minLength: 32, maxLength: 64 },
    created_at: { type: 'int', required: true },
    expires_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [['token_hash']],
   foreign: [{ column: 'owner_id', table: 'owners' }, { column: 'restaurant_id', table: 'restaurants' }],
   checks: [{ name: 'session_window', sql: 'expires_at > created_at',
    test: (row) => row.expires_at > row.created_at }],
  },
  password_resets: {
   columns: {
    id: { type: 'text', required: true },
    owner_id: { type: 'text', required: true },
    token_hash: { type: 'text', required: true },
    created_at: { type: 'int', required: true },
    expires_at: { type: 'int', required: true },
    used_at: { type: 'int', required: false },
   },
   primary: 'id',
   unique: [['token_hash']],
   foreign: [{ column: 'owner_id', table: 'owners' }],
   checks: [
    { name: 'reset_window', sql: 'expires_at > created_at',
     test: (row) => row.expires_at > row.created_at },
    { name: 'reset_used_window', sql: 'used_at IS NULL OR used_at >= created_at',
     test: (row) => row.used_at === null || row.used_at === undefined || row.used_at >= row.created_at },
   ],
  },
  restaurants: {
   columns: {
    id: { type: 'text', required: true },
    owner_id: { type: 'text', required: true },
    slug: { type: 'text', required: true, minLength: 2, maxLength: 60 },
    name_json: { type: 'json', required: true },
    city: { type: 'text', required: true, minLength: 1, maxLength: 60 },
    country: { type: 'text', required: true, length: 2, default: 'MA' },
    lat: { type: 'real', required: true, range: [-90, 90] },
    lng: { type: 'real', required: true, range: [-180, 180] },
    currency: { type: 'text', required: true, length: 3, default: 'MAD' },
    timezone: { type: 'text', required: true, default: 'Africa/Casablanca' },
    whatsapp: { type: 'text', required: true, default: '' },
    hours_json: { type: 'json', required: true, default: {} },
    cuisines_json: { type: 'json', required: true, default: [] },
    hero_item_id: { type: 'text', required: false },
    photo: { type: 'text', required: true, default: '' },
    published: { type: 'bool', required: true, default: 1 },
    // Round 15: the kitchen's promise, in minutes, from order placed to ready.
    prep_sla_minutes: { type: 'int', required: true, default: 15, range: [1, 240] },
    // Round 16: notification preferences + quiet hours, kitchen capacity.
    notification_prefs_json: { type: 'json', required: true, default: {} },
    quiet_hours_json: { type: 'json', required: true, default: {} },
    kitchen_capacity_json: { type: 'json', required: true, default: {} },
    // Round 17: per-station ceilings, so one station can pause new orders
    // without the whole kitchen stopping.
    station_capacity_json: { type: 'json', required: true, default: {} },
    // Round 19: the owner's own targets, e.g. the weekly late-rate ceiling the
    // console raises an alert against. Empty means "no target set".
    analytics_targets_json: { type: 'json', required: true, default: {} },
    // Round 20: the owner's per-hour station roster and weekly digest delivery.
    staffing_roster_json: { type: 'json', required: true, default: {} },
    digest_delivery_json: { type: 'json', required: true, default: {} },
    created_at: { type: 'int', required: true },
    updated_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [['slug']],
   foreign: [{ column: 'owner_id', table: 'owners' }],
   checks: [{ name: 'published_flag', sql: 'published IN (0, 1)',
    test: (row) => row.published === 0 || row.published === 1 }],
  },
  categories: {
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    name_json: { type: 'json', required: true },
    sort: { type: 'int', required: true, default: 0 },
    // Round 17: a category carries the same photo discipline as a dish
    // (variants, focal point, alt text) and can be hidden from guests
    // without deleting its dishes.
    photo: { type: 'text', required: true, default: '' },
    photo_variants_json: { type: 'json', required: true, default: {} },
    focal_x: { type: 'real', required: false, range: [0, 1] },
    focal_y: { type: 'real', required: false, range: [0, 1] },
    alt_json: { type: 'json', required: true, default: {} },
    hidden: { type: 'bool', required: true, default: 0 },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'restaurant_id', table: 'restaurants' }],
  },
  items: {
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    category_id: { type: 'text', required: true },
    name_json: { type: 'json', required: true },
    desc_json: { type: 'json', required: true, default: {} },
    price_minor: { type: 'int', required: true, min: 0 },
    available: { type: 'bool', required: true, default: 1 },
    special: { type: 'bool', required: true, default: 0 },
    photo: { type: 'text', required: true, default: '' },
    // Round 14: {thumb320|card640|hero1280: {key,url,width,byteLength,...}}
    photo_variants_json: { type: 'json', required: true, default: {} },
    focal_x: { type: 'real', required: false, range: [0, 1] },
    focal_y: { type: 'real', required: false, range: [0, 1] },
    alt_json: { type: 'json', required: true, default: {} },
    allergens_json: { type: 'json', required: true, default: [] },
    // Round 16: per-dish prep time (0 = restaurant promise) + station.
    prep_minutes: { type: 'int', required: true, default: 0, range: [0, 240] },
    station: { type: 'text', required: true, default: '', maxLength: 24 },
    sort: { type: 'int', required: true, default: 0 },
   },
   primary: 'id',
   unique: [],
   foreign: [
    { column: 'restaurant_id', table: 'restaurants' },
    { column: 'category_id', table: 'categories' },
   ],
  },
  events: {
   // Round 13: the analytics funnel. One row per guest signal the restaurant
   // can count: a discovery card view, a menu open, an order. `source` says
   // whether the row came from this device (the console's own log) or the
   // API, so the two counts never hide inside one number. A repeat guest is
   // detected by `phone_hash` — the SHA-256 of the normalised phone, salted
   // with the restaurant id — and the raw phone is never a column here.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    type: { type: 'text', required: true, oneOf: ['discovery-view', 'menu-open', 'order'] },
    source: { type: 'text', required: true, oneOf: ['device', 'api'], default: 'api' },
    device_id: { type: 'text', required: true, minLength: 4, maxLength: 64 },
    phone_hash: { type: 'text', required: false, minLength: 16, maxLength: 64 },
    cuisine: { type: 'text', required: false, maxLength: 40 },
    daypart: { type: 'text', required: false, maxLength: 40 },
    order_id: { type: 'text', required: false, maxLength: 80 },
    at_ms: { type: 'int', required: true },
    created_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'restaurant_id', table: 'restaurants' }],
  },
  guest_profiles: {
   // Round 13 guest account-lite: saved restaurants, dish favourites and the
   // last order, reachable from another device with a device-link code. Only
   // the SHA-256 of the code is stored, so a leaked table cannot be replayed;
   // the code itself is shown once to the guest.
   columns: {
    id: { type: 'text', required: true },
    code_hash: { type: 'text', required: true, minLength: 32, maxLength: 64 },
    data_json: { type: 'json', required: true, default: {} },
    // Round 16 guest v4: granular consent + enforced retention.
    consent_json: { type: 'json', required: true, default: {} },
    last_active_at: { type: 'int', required: false },
    retention_days: { type: 'int', required: true, default: 365, range: [1, 3650] },
    created_at: { type: 'int', required: true },
    updated_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [['code_hash']],
   foreign: [],
  },
  orders: {
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    table_label: { type: 'text', required: true, default: '' },
    guest_name: { type: 'text', required: true, default: '' },
    guest_phone: { type: 'text', required: true, default: '' },
    mode: { type: 'text', required: true, oneOf: ['dine-in', 'pickup', 'delivery'], default: 'dine-in' },
    status: { type: 'text', required: true, oneOf: ['new', 'preparing', 'ready', 'done', 'cancelled'], default: 'new' },
    subtotal_minor: { type: 'int', required: true, min: 0, default: 0 },
    discount_minor: { type: 'int', required: true, min: 0, default: 0 },
    tax_minor: { type: 'int', required: true, min: 0, default: 0 },
    service_minor: { type: 'int', required: true, min: 0, default: 0 },
    delivery_minor: { type: 'int', required: true, min: 0, default: 0 },
    total_minor: { type: 'int', required: true, min: 0 },
    currency: { type: 'text', required: true, length: 3, default: 'MAD' },
    note: { type: 'text', required: true, default: '' },
    // Round 15 kitchen SLA: when the kitchen actually started, when it was
    // ready, the promise that applied, and when the board last escalated it.
    prep_started_at: { type: 'int', required: false },
    ready_at: { type: 'int', required: false },
    arrived_at: { type: 'int', required: false },
    sla_minutes: { type: 'int', required: false, range: [1, 240] },
    late_flagged_at: { type: 'int', required: false },
    // Round 16: which menu version this guest saw, the prep quote they were
    // given, and the per-station tickets the kitchen works from.
    guest_key_hash: { type: 'text', required: false, maxLength: 64 },
    guest_profile_id: { type: 'text', required: false },
    menu_version_id: { type: 'text', required: false },
    prep_estimate_minutes: { type: 'int', required: false, range: [0, 1440] },
    estimated_ready_at: { type: 'int', required: false },
    arrived_at: { type: 'int', required: false },
    station_tickets_json: { type: 'json', required: true, default: {} },
    created_at: { type: 'int', required: true },
    updated_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'restaurant_id', table: 'restaurants' }],
  },
  order_lines: {
   columns: {
    id: { type: 'text', required: true },
    order_id: { type: 'text', required: true },
    item_id: { type: 'text', required: true },
    name: { type: 'text', required: true },
    qty: { type: 'int', required: true, min: 1 },
    unit_minor: { type: 'int', required: true, min: 0 },
    line_minor: { type: 'int', required: true, min: 0 },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'order_id', table: 'orders' }],
  },
  bookings: {
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    guest_name: { type: 'text', required: true, minLength: 1 },
    guest_phone: { type: 'text', required: true, minLength: 1 },
    party: { type: 'int', required: true, range: [1, 20] },
    at_ms: { type: 'int', required: true },
    status: { type: 'text', required: true, oneOf: ['pending', 'confirmed', 'declined'], default: 'pending' },
    note: { type: 'text', required: true, default: '' },
    created_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'restaurant_id', table: 'restaurants' }],
  },
  service_requests: {
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    table_label: { type: 'text', required: true, minLength: 1 },
    kind: { type: 'text', required: true, oneOf: ['waiter', 'bill', 'water', 'other'] },
    status: { type: 'text', required: true, oneOf: ['waiting', 'acknowledged', 'done'], default: 'waiting' },
    created_at: { type: 'int', required: true },
    updated_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'restaurant_id', table: 'restaurants' }],
  },
  feedback: {
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    order_id: { type: 'text', required: true, default: '' },
    stars: { type: 'int', required: true, range: [1, 5] },
    comment: { type: 'text', required: true, default: '' },
    created_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'restaurant_id', table: 'restaurants' }],
  },
  staff_invites: {
   // Round 14: only the SHA-256 of the invite token is stored, like a reset
   // token. An invite is single-use, expires, and can be revoked before use.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    email: { type: 'text', required: true, minLength: 3, maxLength: 160 },
    role: { type: 'text', required: true, oneOf: ['manager', 'kitchen'] },
    token_hash: { type: 'text', required: true },
    invited_by: { type: 'text', required: true },
    created_at: { type: 'int', required: true },
    expires_at: { type: 'int', required: true },
    accepted_at: { type: 'int', required: false },
    revoked_at: { type: 'int', required: false },
   },
   primary: 'id',
   unique: [['token_hash']],
   foreign: [
    { column: 'restaurant_id', table: 'restaurants' },
    { column: 'invited_by', table: 'owners' },
   ],
   checks: [{ name: 'invite_window', sql: 'expires_at > created_at',
    test: (row) => row.expires_at > row.created_at }],
  },
  staff_memberships: {
   // The live grant an accepted invite creates. Role lives here (and on the
   // scoped session), never on the account: one person can manage one
   // restaurant, cook in another and own a third.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    owner_id: { type: 'text', required: true },
    email: { type: 'text', required: true, minLength: 3, maxLength: 160 },
    role: { type: 'text', required: true, oneOf: ['manager', 'kitchen'] },
    created_at: { type: 'int', required: true },
    revoked_at: { type: 'int', required: false },
   },
   primary: 'id',
   unique: [['restaurant_id', 'owner_id']],
   foreign: [
    { column: 'restaurant_id', table: 'restaurants' },
    { column: 'owner_id', table: 'owners' },
   ],
  },
  audit_log: {
   // One row per successful API write. Deliberately no foreign keys: the
   // trail must survive the restaurant (or actor) it describes being deleted,
   // and it never carries a password, token or request body.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: false },
    actor_id: { type: 'text', required: true, default: '' },
    actor_email: { type: 'text', required: true, default: '' },
    action: { type: 'text', required: true, minLength: 1, maxLength: 80 },
    target_type: { type: 'text', required: true, default: '' },
    target_id: { type: 'text', required: true, default: '' },
    detail_json: { type: 'json', required: true, default: {} },
    created_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [],
  },
  menu_versions: {
   // Immutable published menus. A rollback writes a NEW row pointing at the
   // version it restored; an old row is never rewritten.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    version_no: { type: 'int', required: true, min: 1 },
    // 'draft' (round 15) is a validated snapshot that is NOT live: what a
    // scheduled publish waits on. 'publish' is live, 'rollback' restored one.
    source: { type: 'text', required: true, oneOf: ['publish', 'rollback', 'draft'], default: 'publish' },
    rolled_back_from: { type: 'text', required: false },
    summary_json: { type: 'json', required: true, default: {} },
    snapshot_json: { type: 'json', required: true, default: {} },
    actor_id: { type: 'text', required: true, default: '' },
    actor_email: { type: 'text', required: true, default: '' },
    created_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [['restaurant_id', 'version_no']],
   foreign: [{ column: 'restaurant_id', table: 'restaurants' }],
  },
  order_status_history: {
   // Every validated kitchen move, stamped. The guest tracking read is this
   // table plus the order's current status; actor fields stay server-side.
   columns: {
    id: { type: 'text', required: true },
    order_id: { type: 'text', required: true },
    status: { type: 'text', required: true, oneOf: ['new', 'preparing', 'ready', 'done', 'cancelled'] },
    actor_id: { type: 'text', required: true, default: '' },
    actor_email: { type: 'text', required: true, default: '' },
    at_ms: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'order_id', table: 'orders' }],
  },
  photo_objects: {
   // One row per stored photo variant object, so storage per restaurant and
   // the unused list are facts, not guesses from URLs. `id` is the object key.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    item_id: { type: 'text', required: false },
    variant: { type: 'text', required: true, oneOf: ['thumb320', 'card640', 'hero1280', 'original'], default: 'original' },
    width: { type: 'int', required: true, min: 0, default: 0 },
    // Round 15: the real pixel height, and which codec produced the bytes
    // ('png' | 'jpeg' for a real resize, 'copy' when the bytes were stored as
    // supplied because the resizer cannot read that format).
    height: { type: 'int', required: true, min: 0, default: 0 },
    codec: { type: 'text', required: true, default: '' },
    byte_length: { type: 'int', required: true, min: 0, default: 0 },
    content_type: { type: 'text', required: true, default: '' },
    url: { type: 'text', required: true, default: '' },
    resized: { type: 'bool', required: true, default: 0 },
    created_at: { type: 'int', required: true },
    updated_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'restaurant_id', table: 'restaurants' }],
  },
  guest_shares: {
   // A read-only saved-places link: a snapshot list behind a hashed token.
   // The recipient needs no code; the snapshot never changes after sharing.
   columns: {
    id: { type: 'text', required: true },
    profile_id: { type: 'text', required: true },
    token_hash: { type: 'text', required: true },
    saved_json: { type: 'json', required: true, default: [] },
    created_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [['token_hash']],
   foreign: [{ column: 'profile_id', table: 'guest_profiles' }],
  },
  auth_throttle: {
   // Round 15: one counter per (rule, hashed key). The key can contain an
   // email address, so only its hash is stored; `blocked_until` is set when
   // the cap is reached so a caller can answer 429 without recomputing.
   columns: {
    id: { type: 'text', required: true },
    count: { type: 'int', required: true, min: 0, default: 0 },
    window_start: { type: 'int', required: true },
    blocked_until: { type: 'int', required: true, min: 0, default: 0 },
    updated_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [],
  },
  menu_schedules: {
   // Round 15: a version scheduled to go live. A manager may propose one; only
   // the owner may approve it; the scheduled publish runs once and stamps
   // published_at, so a second run is a no-op.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    version_id: { type: 'text', required: true },
    scheduled_for: { type: 'int', required: true },
    status: { type: 'text', required: true,
     oneOf: ['proposed', 'approved', 'published', 'cancelled', 'rejected'], default: 'proposed' },
    note: { type: 'text', required: true, default: '' },
    proposed_by: { type: 'text', required: true, default: '' },
    proposed_by_email: { type: 'text', required: true, default: '' },
    approved_by: { type: 'text', required: false },
    approved_by_email: { type: 'text', required: false },
    approved_at: { type: 'int', required: false },
    published_at: { type: 'int', required: false },
    cancelled_at: { type: 'int', required: false },
    diff_json: { type: 'json', required: true, default: {} },
    created_at: { type: 'int', required: true },
    updated_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [
    { column: 'restaurant_id', table: 'restaurants' },
    { column: 'version_id', table: 'menu_versions' },
   ],
  },
  notifications: {
   // Round 15: one row per notification an order produced. `dedupe_key` is
   // `<orderId>:<kind>`, unique, so a double tap cannot buzz a guest twice.
   // The payload keeps the push shape and the deep link, never a secret.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    order_id: { type: 'text', required: true },
    kind: { type: 'text', required: true, oneOf: ['order-ready', 'order-late', 'order-cancelled'] },
    channel: { type: 'text', required: true, oneOf: ['whatsapp', 'push', 'none'], default: 'push' },
    status: { type: 'text', required: true,
     oneOf: ['queued', 'sent', 'skipped', 'failed', 'suppressed', 'dead'], default: 'queued' },
    dedupe_key: { type: 'text', required: true },
    to_label: { type: 'text', required: true, default: '' },
    payload_json: { type: 'json', required: true, default: {} },
    // Round 16 delivery: retry queue state + why a send was suppressed.
    attempts: { type: 'int', required: true, default: 0, min: 0 },
    next_attempt_at: { type: 'int', required: false },
    // Round 17: when an owner requeued a dead letter, and who asked.
    requeued_at: { type: 'int', required: false },
    requeued_by: { type: 'text', required: false, maxLength: 120 },
    last_error: { type: 'text', required: true, default: '' },
    delivered_at: { type: 'int', required: false },
    suppressed_reason: { type: 'text', required: true, default: '' },
    created_at: { type: 'int', required: true },
    updated_at: { type: 'int', required: false },
   },
   primary: 'id',
   unique: [['dedupe_key']],
   foreign: [
    { column: 'restaurant_id', table: 'restaurants' },
    { column: 'order_id', table: 'orders' },
   ],
  },
  guest_conflicts: {
   // Round 15: the history of a guest's sync conflicts, so the app can show
   // what clashed and how it was settled instead of losing it on the next sync.
   columns: {
    id: { type: 'text', required: true },
    profile_id: { type: 'text', required: true },
    type: { type: 'text', required: true, oneOf: ['saved', 'favourite'] },
    item_id: { type: 'text', required: true },
    removed_at: { type: 'int', required: true, min: 0, default: 0 },
    kept_by: { type: 'text', required: true, default: '' },
    removed_by: { type: 'text', required: true, default: '' },
    resolution: { type: 'text', required: true, default: '' },
    resolved: { type: 'bool', required: true, default: 0 },
    at_ms: { type: 'int', required: true },
    created_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'profile_id', table: 'guest_profiles' }],
  },
  push_subscriptions: {
   // Round 16: a browser push subscription. The endpoint is the address the
   // push service gave this device; keys are the RFC 8291 client keys. The
   // endpoint hash is the dedupe key so re-subscribing updates, not dupes.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: false },
    guest_profile_id: { type: 'text', required: false },
    endpoint: { type: 'text', required: true, minLength: 8, maxLength: 1024 },
    endpoint_hash: { type: 'text', required: true, minLength: 16, maxLength: 64 },
    keys_json: { type: 'json', required: true, default: {} },
    prefs_json: { type: 'json', required: true, default: {} },
    created_at: { type: 'int', required: true },
    updated_at: { type: 'int', required: true },
    last_seen_at: { type: 'int', required: false },
   },
   primary: 'id',
   unique: [['endpoint_hash']],
   foreign: [
    { column: 'restaurant_id', table: 'restaurants' },
    { column: 'guest_profile_id', table: 'guest_profiles' },
   ],
  },
  notification_attempts: {
   // Round 16: the delivery log — one row per attempt, so the owner can read
   // exactly what happened to a notification, retries included.
   columns: {
    id: { type: 'text', required: true },
    notification_id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    attempt: { type: 'int', required: true, min: 1 },
    status: { type: 'text', required: true,
     oneOf: ['sent', 'failed', 'suppressed', 'queued', 'dead'], default: 'queued' },
    channel: { type: 'text', required: true, default: 'push' },
    error: { type: 'text', required: true, default: '' },
    next_attempt_at: { type: 'int', required: false },
    at_ms: { type: 'int', required: true },
    created_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [
    { column: 'notification_id', table: 'notifications' },
    { column: 'restaurant_id', table: 'restaurants' },
   ],
  },
  menu_rollouts: {
   // Round 16: a staged publish. Two approvals (manager proposes, owner is
   // step two — or owner proposes and a second approver confirms), a comment
   // thread, a percentage/named-list audience, and an automatic rollback
   // window watched for order/error spikes.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    version_id: { type: 'text', required: true },
    previous_version_id: { type: 'text', required: false },
    percent: { type: 'int', required: true, default: 10, range: [0, 100] },
    guest_list_json: { type: 'json', required: true, default: [] },
    status: { type: 'text', required: true,
     oneOf: ['draft', 'proposed', 'step1-approved', 'approved', 'rolling-out',
      'promoted', 'rolled-back', 'cancelled', 'rejected'], default: 'proposed' },
    approvals_json: { type: 'json', required: true, default: [] },
    comments_json: { type: 'json', required: true, default: [] },
    window_minutes: { type: 'int', required: true, default: 120, range: [5, 10080] },
    spike_json: { type: 'json', required: true, default: {} },
    started_at: { type: 'int', required: false },
    ends_at: { type: 'int', required: false },
    rolled_back_at: { type: 'int', required: false },
    rollback_reason: { type: 'text', required: true, default: '' },
    // Round 17: the time-based ramp (steps of percent + hold), where the walk
    // stands, and the named-list editor's own versioned entries.
    ramp_json: { type: 'json', required: true, default: [] },
    ramp_index: { type: 'int', required: true, default: 0, range: [0, 100] },
    ramp_step_started_at: { type: 'int', required: false },
    history_json: { type: 'json', required: true, default: [] },
    created_at: { type: 'int', required: true },
    updated_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [
    { column: 'restaurant_id', table: 'restaurants' },
    { column: 'version_id', table: 'menu_versions' },
   ],
  },
  menu_exposures: {
   // Round 16: who saw which menu version — the record that answers "which
   // version did this guest see" for any order. Guest keys are hashed.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    version_id: { type: 'text', required: false },
    rollout_id: { type: 'text', required: false },
    guest_key_hash: { type: 'text', required: true, minLength: 16, maxLength: 64 },
    order_id: { type: 'text', required: false },
    source: { type: 'text', required: true, oneOf: ['menu', 'order'], default: 'menu' },
    seen_at: { type: 'int', required: true },
    created_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [{ column: 'restaurant_id', table: 'restaurants' }],
  },
  dish_schedules: {
   // Round 19: one dish, from one version, going live at a set time. The row
   // keeps what it produced (result_version_id) so the console can say what
   // happened instead of guessing, and a failure is recorded on the row.
   columns: {
    id: { type: 'text', required: true },
    restaurant_id: { type: 'text', required: true },
    version_id: { type: 'text', required: true },
    item_id: { type: 'text', required: true },
    scheduled_for: { type: 'int', required: true },
    status: { type: 'text', required: true,
     oneOf: ['scheduled', 'held', 'done', 'failed', 'cancelled'], default: 'scheduled' },
    note: { type: 'text', required: true, default: '' },
    created_by: { type: 'text', required: true, default: '' },
    version_no: { type: 'int', required: true, default: 0 },
    ran_at: { type: 'int', required: false },
    result_version_id: { type: 'text', required: false },
    result_version_no: { type: 'int', required: false },
    error: { type: 'text', required: true, default: '' },
    // Round 20: why a due change was held, and who approved it anyway.
    safety_json: { type: 'json', required: true, default: {} },
    approved_by: { type: 'text', required: true, default: '' },
    approved_at: { type: 'int', required: false },
    created_at: { type: 'int', required: true },
    updated_at: { type: 'int', required: true },
   },
   primary: 'id',
   unique: [],
   foreign: [
    { column: 'restaurant_id', table: 'restaurants' },
    { column: 'version_id', table: 'menu_versions' },
   ],
  },
 };

 const TABLES_LIST = Object.keys(TABLES);
 // Insertion order matters for cascades: children go before parents.
 const DELETE_ORDER = ['menu_exposures', 'menu_rollouts', 'notification_attempts',
  'push_subscriptions', 'guest_conflicts', 'guest_shares', 'guest_profiles', 'photo_objects',
  'notifications', 'menu_schedules', 'dish_schedules', 'menu_versions',
  'staff_invites', 'staff_memberships', 'order_status_history', 'events', 'order_lines', 'orders',
  'items', 'categories', 'bookings', 'service_requests', 'feedback', 'sessions',
  'password_resets', 'restaurants', 'owners', 'audit_log'];

 function isJsonColumn(spec) { return spec.type === 'json'; }
 function typeProblem(spec, value) {
  if (spec.type === 'text') return typeof value === 'string' ? null : 'must be a string';
  if (spec.type === 'int') return Number.isInteger(value) ? null : 'must be a whole number';
  if (spec.type === 'real') return typeof value === 'number' && Number.isFinite(value) ? null : 'must be a number';
  if (spec.type === 'bool') return value === 0 || value === 1 || value === true || value === false
   ? null : 'must be 0 or 1';
  if (spec.type === 'json') return value !== null && typeof value === 'object' ? null : 'must be an object or array';
  return 'has an unknown type';
 }
 // rowProblem(table, row) -> null or a message. Used by the memory adapter and
 // by the API before it hands anything to a driver.
 function rowProblem(table, row) {
  const def = TABLES[table];
  if (!def) return 'unknown table "' + table + '"';
  if (!row || typeof row !== 'object') return table + ': row must be an object';
  for (const name of Object.keys(row)) {
   if (!def.columns[name]) return table + '.' + name + ': unknown column';
  }
  for (const [name, spec] of Object.entries(def.columns)) {
   const value = row[name];
   if (value === undefined || value === null) {
    if (spec.required) return table + '.' + name + ': required';
    continue;
   }
   const problem = typeProblem(spec, value);
   if (problem) return table + '.' + name + ': ' + problem;
   if (spec.type === 'bool' && value !== true && value !== false && value !== 0 && value !== 1) {
    return table + '.' + name + ': must be 0 or 1';
   }
   if (spec.type === 'text') {
    if (spec.length && value.length !== spec.length) return table + '.' + name + ': must be ' + spec.length + ' characters';
    if (spec.minLength !== undefined && value.trim().length < spec.minLength) return table + '.' + name + ': too short';
    if (spec.maxLength !== undefined && value.length > spec.maxLength) return table + '.' + name + ': too long';
   }
   if ((spec.type === 'int' || spec.type === 'real')) {
    if (spec.min !== undefined && value < spec.min) return table + '.' + name + ': must be ' + spec.min + ' or more';
    if (spec.max !== undefined && value > spec.max) return table + '.' + name + ': must be ' + spec.max + ' or less';
    if (spec.range && (value < spec.range[0] || value > spec.range[1])) {
     return table + '.' + name + ': must be between ' + spec.range[0] + ' and ' + spec.range[1];
    }
   }
   if (spec.oneOf && spec.oneOf.indexOf(value) === -1) {
    return table + '.' + name + ': must be one of ' + spec.oneOf.join(', ');
   }
  }
  for (const check of def.checks || []) {
   if (!check.test(row)) return table + ': ' + check.name + ' failed';
  }
  return null;
 }
 // Fill defaults so a caller never has to repeat them and a CHECK sees the
 // same row production would.
 function withDefaults(table, row) {
  const def = TABLES[table];
  const next = {};
  for (const [name, spec] of Object.entries(def.columns)) {
   if (row && row[name] !== undefined) next[name] = row[name];
   else if (spec.default !== undefined) next[name] = typeof spec.default === 'object' ? JSON.parse(JSON.stringify(spec.default)) : spec.default;
  }
  for (const name of Object.keys(row || {})) if (!(name in next)) next[name] = row[name];
  return next;
 }
 const api = { TABLES, TABLES_LIST, DELETE_ORDER, rowProblem, withDefaults, isJsonColumn };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformSchema = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
