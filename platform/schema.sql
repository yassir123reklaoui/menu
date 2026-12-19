-- Menu platform — D1 (SQLite) schema, rounds 11-14.
-- One database per platform (free tier), one owner per restaurant for now.
-- Money is always an integer in the currency's minor unit; localized text is
-- JSON keyed by locale ({en, ar, fr, es}) so a new language needs no column.
-- Apply with: wrangler d1 execute menu --file platform/schema.sql --local
-- The JS mirror in platform/schema.js is what the in-memory adapter enforces;
-- tests/platform-schema.test.js fails when the two drift apart.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS owners (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt          TEXT NOT NULL,
  iterations    INTEGER NOT NULL DEFAULT 60000 CHECK (iterations >= 1000),
  role          TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'staff')),
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL REFERENCES owners (id) ON DELETE CASCADE,
  restaurant_id TEXT REFERENCES restaurants (id) ON DELETE CASCADE,
  role       TEXT CHECK (role IS NULL OR role IN ('owner', 'manager', 'kitchen', 'staff')),
  -- Round 15: the bearer token is never stored, only its SHA-256.
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at)
);

-- Password resets (round 12): only the SHA-256 hash of the token is stored.
-- used_at is stamped before the password changes, so a token is single-use.
CREATE TABLE IF NOT EXISTS password_resets (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL REFERENCES owners (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  used_at    INTEGER CHECK (used_at IS NULL OR used_at >= created_at)
);

CREATE TABLE IF NOT EXISTS restaurants (
  id           TEXT PRIMARY KEY,
  owner_id     TEXT NOT NULL REFERENCES owners (id) ON DELETE CASCADE,
  slug         TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 2 AND 60),
  name_json    TEXT NOT NULL CHECK (json_valid(name_json)),
  city         TEXT NOT NULL CHECK (length(city) BETWEEN 1 AND 60),
  country      TEXT NOT NULL DEFAULT 'MA' CHECK (length(country) = 2),
  lat          REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng          REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  currency     TEXT NOT NULL DEFAULT 'MAD' CHECK (length(currency) = 3),
  timezone     TEXT NOT NULL DEFAULT 'Africa/Casablanca',
  whatsapp     TEXT NOT NULL DEFAULT '',
  hours_json   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(hours_json)),
  cuisines_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(cuisines_json)),
  hero_item_id TEXT,
  photo        TEXT NOT NULL DEFAULT '',
  published    INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0, 1)),
  -- Round 15: the kitchen's promise, from order placed to ready, in minutes.
  prep_sla_minutes INTEGER NOT NULL DEFAULT 15 CHECK (prep_sla_minutes BETWEEN 1 AND 240),
  notification_prefs_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(notification_prefs_json)),
  quiet_hours_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(quiet_hours_json)),
  kitchen_capacity_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(kitchen_capacity_json)),
  station_capacity_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(station_capacity_json)),
  -- Round 19: the owner's own targets, e.g. the weekly late-rate ceiling.
  analytics_targets_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(analytics_targets_json)),
  staffing_roster_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(staffing_roster_json)),
  digest_delivery_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(digest_delivery_json)),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  name_json     TEXT NOT NULL CHECK (json_valid(name_json)),
  sort          INTEGER NOT NULL DEFAULT 0,
  -- Round 17: category imagery and a visibility switch (ALTER TABLE ...
  -- ADD COLUMN for an existing database, see platform/migrations.js).
  photo                TEXT NOT NULL DEFAULT '',
  photo_variants_json  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(photo_variants_json)),
  focal_x       REAL CHECK (focal_x BETWEEN 0 AND 1),
  focal_y       REAL CHECK (focal_y BETWEEN 0 AND 1),
  alt_json      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(alt_json)),
  hidden        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS items (
  id             TEXT PRIMARY KEY,
  restaurant_id  TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  category_id    TEXT NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  name_json      TEXT NOT NULL CHECK (json_valid(name_json)),
  desc_json      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(desc_json)),
  price_minor    INTEGER NOT NULL CHECK (price_minor >= 0),
  available      INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0, 1)),
  special        INTEGER NOT NULL DEFAULT 0 CHECK (special IN (0, 1)),
  photo          TEXT NOT NULL DEFAULT '',
  photo_variants_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(photo_variants_json)),
  focal_x        REAL CHECK (focal_x IS NULL OR (focal_x >= 0 AND focal_x <= 1)),
  focal_y        REAL CHECK (focal_y IS NULL OR (focal_y >= 0 AND focal_y <= 1)),
  alt_json       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(alt_json)),
  allergens_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(allergens_json)),
  prep_minutes INTEGER NOT NULL DEFAULT 0 CHECK (prep_minutes BETWEEN 0 AND 240),
  station TEXT NOT NULL DEFAULT '' CHECK (length(station) <= 24),
  sort           INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id             TEXT PRIMARY KEY,
  restaurant_id  TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  table_label    TEXT NOT NULL DEFAULT '',
  guest_name     TEXT NOT NULL DEFAULT '',
  guest_phone    TEXT NOT NULL DEFAULT '',
  mode           TEXT NOT NULL DEFAULT 'dine-in' CHECK (mode IN ('dine-in', 'pickup', 'delivery')),
  status         TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'preparing', 'ready', 'done', 'cancelled')),
  subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  tax_minor      INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  service_minor  INTEGER NOT NULL DEFAULT 0 CHECK (service_minor >= 0),
  delivery_minor INTEGER NOT NULL DEFAULT 0 CHECK (delivery_minor >= 0),
  total_minor    INTEGER NOT NULL CHECK (total_minor >= 0),
  currency       TEXT NOT NULL DEFAULT 'MAD' CHECK (length(currency) = 3),
  note           TEXT NOT NULL DEFAULT '',
  -- Round 15 kitchen SLA (all optional: pre-round-15 orders have none).
  prep_started_at INTEGER,
  ready_at        INTEGER,
  arrived_at      INTEGER,
  sla_minutes     INTEGER CHECK (sla_minutes IS NULL OR (sla_minutes BETWEEN 1 AND 240)),
  late_flagged_at INTEGER,
  guest_key_hash TEXT CHECK (guest_key_hash IS NULL OR length(guest_key_hash) <= 64),
  guest_profile_id TEXT,
  menu_version_id TEXT,
  prep_estimate_minutes INTEGER CHECK (prep_estimate_minutes IS NULL OR (prep_estimate_minutes BETWEEN 0 AND 1440)),
  estimated_ready_at INTEGER,
  station_tickets_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(station_tickets_json)),
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS order_lines (
  id         TEXT PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  item_id    TEXT NOT NULL,
  name       TEXT NOT NULL,
  qty        INTEGER NOT NULL CHECK (qty > 0),
  unit_minor INTEGER NOT NULL CHECK (unit_minor >= 0),
  line_minor INTEGER NOT NULL CHECK (line_minor >= 0)
);

CREATE TABLE IF NOT EXISTS bookings (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  guest_name    TEXT NOT NULL,
  guest_phone   TEXT NOT NULL,
  party         INTEGER NOT NULL CHECK (party BETWEEN 1 AND 20),
  at_ms         INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'declined')),
  note          TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS service_requests (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  table_label   TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('waiter', 'bill', 'water', 'other')),
  status        TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'acknowledged', 'done')),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  order_id      TEXT NOT NULL DEFAULT '',
  stars         INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment       TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL
);

-- Round 13: the analytics funnel. One row per guest signal (a discovery card
-- view, a menu open, an order). `source` separates this device's own log from
-- API rows so the two counts are always stated apart. A repeat guest is the
-- SHA-256 of the normalised phone salted with the restaurant id; the raw
-- phone is never a column in this database.
CREATE TABLE IF NOT EXISTS events (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  type          TEXT NOT NULL CHECK (type IN ('discovery-view', 'menu-open', 'order')),
  source        TEXT NOT NULL DEFAULT 'api' CHECK (source IN ('device', 'api')),
  device_id     TEXT NOT NULL CHECK (length(device_id) BETWEEN 4 AND 64),
  phone_hash    TEXT CHECK (phone_hash IS NULL OR length(phone_hash) BETWEEN 16 AND 64),
  cuisine       TEXT CHECK (cuisine IS NULL OR length(cuisine) <= 40),
  daypart       TEXT CHECK (daypart IS NULL OR length(daypart) <= 40),
  order_id      TEXT CHECK (order_id IS NULL OR length(order_id) <= 80),
  at_ms         INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);

-- Round 13 guest account-lite: only the SHA-256 of the device-link code is
-- stored; the code is shown once, to the guest.
CREATE TABLE IF NOT EXISTS guest_profiles (
  id         TEXT PRIMARY KEY,
  code_hash  TEXT NOT NULL UNIQUE CHECK (length(code_hash) BETWEEN 32 AND 64),
  data_json  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data_json)),
  consent_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(consent_json)),
  last_active_at INTEGER,
  retention_days INTEGER NOT NULL DEFAULT 365 CHECK (retention_days BETWEEN 1 AND 3650),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Round 14: staff invites (token hash only, single-use, expiring, revocable)
-- and the membership an accepted invite creates. Role is per restaurant.
CREATE TABLE IF NOT EXISTS staff_invites (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  email         TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 160),
  role          TEXT NOT NULL CHECK (role IN ('manager', 'kitchen')),
  token_hash    TEXT NOT NULL UNIQUE,
  invited_by    TEXT NOT NULL REFERENCES owners (id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL CHECK (expires_at > created_at),
  accepted_at   INTEGER,
  revoked_at    INTEGER
);

CREATE TABLE IF NOT EXISTS staff_memberships (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  owner_id      TEXT NOT NULL REFERENCES owners (id) ON DELETE CASCADE,
  email         TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 160),
  role          TEXT NOT NULL CHECK (role IN ('manager', 'kitchen')),
  created_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  UNIQUE (restaurant_id, owner_id)
);

-- Round 14 audit trail: one row per successful API write, no foreign keys on
-- purpose (the trail survives deletion) and no secret column by construction.
CREATE TABLE IF NOT EXISTS audit_log (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT,
  actor_id      TEXT NOT NULL DEFAULT '',
  actor_email   TEXT NOT NULL DEFAULT '',
  action        TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 80),
  target_type   TEXT NOT NULL DEFAULT '',
  target_id     TEXT NOT NULL DEFAULT '',
  detail_json   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail_json)),
  created_at    INTEGER NOT NULL
);

-- Round 14 menu versions: immutable published snapshots; rollback is a new row.
CREATE TABLE IF NOT EXISTS menu_versions (
  id               TEXT PRIMARY KEY,
  restaurant_id    TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  version_no       INTEGER NOT NULL CHECK (version_no >= 1),
  source           TEXT NOT NULL DEFAULT 'publish' CHECK (source IN ('publish', 'rollback', 'draft')),
  rolled_back_from TEXT,
  summary_json     TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(summary_json)),
  snapshot_json    TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(snapshot_json)),
  actor_id         TEXT NOT NULL DEFAULT '',
  actor_email      TEXT NOT NULL DEFAULT '',
  created_at       INTEGER NOT NULL,
  UNIQUE (restaurant_id, version_no)
);

-- Round 14 order lifecycle: every validated status move, stamped.
CREATE TABLE IF NOT EXISTS order_status_history (
  id          TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  status      TEXT NOT NULL CHECK (status IN ('new', 'preparing', 'ready', 'done', 'cancelled')),
  actor_id    TEXT NOT NULL DEFAULT '',
  actor_email TEXT NOT NULL DEFAULT '',
  at_ms       INTEGER NOT NULL
);

-- Round 14 photo variants: one row per stored object (id is the object key),
-- so storage and unused-object reporting are facts.
CREATE TABLE IF NOT EXISTS photo_objects (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  item_id       TEXT,
  variant       TEXT NOT NULL DEFAULT 'original' CHECK (variant IN ('thumb320', 'card640', 'hero1280', 'original')),
  width         INTEGER NOT NULL DEFAULT 0 CHECK (width >= 0),
  height        INTEGER NOT NULL DEFAULT 0 CHECK (height >= 0),
  codec         TEXT NOT NULL DEFAULT '',
  byte_length   INTEGER NOT NULL DEFAULT 0 CHECK (byte_length >= 0),
  content_type  TEXT NOT NULL DEFAULT '',
  url           TEXT NOT NULL DEFAULT '',
  resized       INTEGER NOT NULL DEFAULT 0 CHECK (resized IN (0, 1)),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- Round 14 guest sharing: a read-only saved-places snapshot behind a hashed token.
CREATE TABLE IF NOT EXISTS guest_shares (
  id         TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES guest_profiles (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  saved_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(saved_json)),
  created_at INTEGER NOT NULL
);

-- Round 15: rate-limit counters (key hashed), menu schedules with approval,
-- one notification row per order+kind, and the guest conflict history.
CREATE TABLE IF NOT EXISTS auth_throttle (
  id            TEXT PRIMARY KEY,
  count         INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  window_start  INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0 CHECK (blocked_until >= 0),
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_schedules (
  id                TEXT PRIMARY KEY,
  restaurant_id     TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  version_id        TEXT NOT NULL REFERENCES menu_versions (id) ON DELETE CASCADE,
  scheduled_for     INTEGER NOT NULL,
  status            TEXT NOT NULL DEFAULT 'proposed'
                    CHECK (status IN ('proposed', 'approved', 'published', 'cancelled', 'rejected')),
  note              TEXT NOT NULL DEFAULT '',
  proposed_by       TEXT NOT NULL DEFAULT '',
  proposed_by_email TEXT NOT NULL DEFAULT '',
  approved_by       TEXT,
  approved_by_email TEXT,
  approved_at       INTEGER,
  published_at      INTEGER,
  cancelled_at      INTEGER,
  diff_json         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(diff_json)),
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

-- Round 19: one dish from one version, scheduled to go live at a set time.
CREATE TABLE IF NOT EXISTS dish_schedules (
  id                TEXT PRIMARY KEY,
  restaurant_id     TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  version_id        TEXT NOT NULL REFERENCES menu_versions (id) ON DELETE CASCADE,
  item_id           TEXT NOT NULL,
  scheduled_for     INTEGER NOT NULL,
  status            TEXT NOT NULL DEFAULT 'scheduled'
                    CHECK (status IN ('scheduled', 'held', 'done', 'failed', 'cancelled')),
  note              TEXT NOT NULL DEFAULT '',
  created_by        TEXT NOT NULL DEFAULT '',
  version_no        INTEGER NOT NULL DEFAULT 0,
  ran_at            INTEGER,
  result_version_id TEXT,
  result_version_no INTEGER,
  error             TEXT NOT NULL DEFAULT '',
  safety_json       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(safety_json)),
  approved_by       TEXT NOT NULL DEFAULT '',
  approved_at       INTEGER,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dish_schedules_due ON dish_schedules (restaurant_id, status, scheduled_for);

CREATE TABLE IF NOT EXISTS notifications (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  order_id      TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('order-ready', 'order-late', 'order-cancelled')),
  channel       TEXT NOT NULL DEFAULT 'push' CHECK (channel IN ('whatsapp', 'push', 'none')),
  status        TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'skipped', 'failed', 'suppressed', 'dead')),
  dedupe_key    TEXT NOT NULL UNIQUE,
  to_label      TEXT NOT NULL DEFAULT '',
  payload_json  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  attempts      INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at INTEGER,
  -- Round 17: requeue bookkeeping for a dead letter the owner re-sent.
  requeued_at   INTEGER,
  requeued_by   TEXT,
  last_error    TEXT NOT NULL DEFAULT '',
  delivered_at  INTEGER,
  suppressed_reason TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER
);

CREATE TABLE IF NOT EXISTS guest_conflicts (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES guest_profiles (id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('saved', 'favourite')),
  item_id     TEXT NOT NULL,
  removed_at  INTEGER NOT NULL DEFAULT 0 CHECK (removed_at >= 0),
  kept_by     TEXT NOT NULL DEFAULT '',
  removed_by  TEXT NOT NULL DEFAULT '',
  resolution  TEXT NOT NULL DEFAULT '',
  resolved    INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
  at_ms       INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);

-- Round 16: push subscriptions, the delivery log, staged rollouts and the
-- who-saw-what exposure record.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT REFERENCES restaurants (id) ON DELETE CASCADE,
  guest_profile_id TEXT REFERENCES guest_profiles (id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL CHECK (length(endpoint) BETWEEN 8 AND 1024),
  endpoint_hash TEXT NOT NULL UNIQUE CHECK (length(endpoint_hash) BETWEEN 16 AND 64),
  keys_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(keys_json)),
  prefs_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(prefs_json)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_seen_at INTEGER
);

CREATE TABLE IF NOT EXISTS notification_attempts (
  id TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL REFERENCES notifications (id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL CHECK (attempt >= 1),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('sent', 'failed', 'suppressed', 'queued', 'dead')),
  channel TEXT NOT NULL DEFAULT 'push',
  error TEXT NOT NULL DEFAULT '',
  next_attempt_at INTEGER,
  at_ms INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_rollouts (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES menu_versions (id) ON DELETE CASCADE,
  previous_version_id TEXT,
  percent INTEGER NOT NULL DEFAULT 10 CHECK (percent BETWEEN 0 AND 100),
  guest_list_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(guest_list_json)),
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('draft', 'proposed', 'step1-approved', 'approved', 'rolling-out', 'promoted', 'rolled-back', 'cancelled', 'rejected')),
  approvals_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(approvals_json)),
  comments_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(comments_json)),
  window_minutes INTEGER NOT NULL DEFAULT 120 CHECK (window_minutes BETWEEN 5 AND 10080),
  spike_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(spike_json)),
  started_at INTEGER,
  ends_at INTEGER,
  rolled_back_at INTEGER,
  rollback_reason TEXT NOT NULL DEFAULT '',
  ramp_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(ramp_json)),
  ramp_index INTEGER NOT NULL DEFAULT 0,
  ramp_step_started_at INTEGER,
  history_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(history_json)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_exposures (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  version_id TEXT,
  rollout_id TEXT,
  guest_key_hash TEXT NOT NULL CHECK (length(guest_key_hash) BETWEEN 16 AND 64),
  order_id TEXT,
  source TEXT NOT NULL DEFAULT 'menu' CHECK (source IN ('menu', 'order')),
  seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_subs_restaurant ON push_subscriptions (restaurant_id);
CREATE INDEX IF NOT EXISTS idx_push_subs_guest ON push_subscriptions (guest_profile_id);
CREATE INDEX IF NOT EXISTS idx_notif_attempts_notification ON notification_attempts (notification_id, at_ms);
CREATE INDEX IF NOT EXISTS idx_notif_attempts_restaurant ON notification_attempts (restaurant_id, at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_retry ON notifications (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_rollouts_restaurant ON menu_rollouts (restaurant_id, status);
CREATE INDEX IF NOT EXISTS idx_exposures_guest ON menu_exposures (restaurant_id, guest_key_hash, seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_exposures_order ON menu_exposures (order_id);

CREATE INDEX IF NOT EXISTS idx_menu_schedules_restaurant ON menu_schedules (restaurant_id, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_menu_schedules_status ON menu_schedules (status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_notifications_restaurant ON notifications (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_order ON notifications (order_id);
CREATE INDEX IF NOT EXISTS idx_guest_conflicts_profile ON guest_conflicts (profile_id, at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_auth_throttle_window ON auth_throttle (window_start);

CREATE INDEX IF NOT EXISTS idx_staff_invites_restaurant ON staff_invites (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_memberships_restaurant ON staff_memberships (restaurant_id);
CREATE INDEX IF NOT EXISTS idx_audit_restaurant ON audit_log (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log (actor_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_menu_versions_restaurant ON menu_versions (restaurant_id, version_no DESC);
CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_status_history (order_id, at_ms);
CREATE INDEX IF NOT EXISTS idx_photo_objects_restaurant ON photo_objects (restaurant_id);

CREATE INDEX IF NOT EXISTS idx_events_restaurant ON events (restaurant_id, at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_events_type ON events (restaurant_id, type, at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_events_phone ON events (restaurant_id, phone_hash);

CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants (city);
CREATE INDEX IF NOT EXISTS idx_restaurants_owner ON restaurants (owner_id);
CREATE INDEX IF NOT EXISTS idx_categories_restaurant ON categories (restaurant_id, sort);
CREATE INDEX IF NOT EXISTS idx_items_restaurant ON items (restaurant_id, category_id);
CREATE INDEX IF NOT EXISTS idx_orders_restaurant ON orders (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_lines_order ON order_lines (order_id);
CREATE INDEX IF NOT EXISTS idx_bookings_restaurant ON bookings (restaurant_id, at_ms);
CREATE INDEX IF NOT EXISTS idx_service_restaurant ON service_requests (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_restaurant ON feedback (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS idx_password_resets_token ON password_resets (token_hash);
CREATE INDEX IF NOT EXISTS idx_password_resets_owner ON password_resets (owner_id, created_at DESC);

-- Existing round-13 databases also need the two added columns (run once;
-- SQLite has no ADD COLUMN IF NOT EXISTS, so a duplicate-column error on a
-- fresh database means it is already there):
--   ALTER TABLE sessions ADD COLUMN restaurant_id TEXT REFERENCES restaurants (id) ON DELETE CASCADE;
--   ALTER TABLE sessions ADD COLUMN role TEXT CHECK (role IS NULL OR role IN ('owner', 'manager', 'kitchen', 'staff'));
--   ALTER TABLE items ADD COLUMN photo_variants_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(photo_variants_json));
--
-- Round 15 upgrades (platform/migrations.js runs the JS pass that hashes the
-- tokens; these are the DDL steps around it):
--   ALTER TABLE restaurants ADD COLUMN prep_sla_minutes INTEGER NOT NULL DEFAULT 15;
--   ALTER TABLE orders ADD COLUMN prep_started_at INTEGER;
--   ALTER TABLE orders ADD COLUMN ready_at INTEGER;
--   ALTER TABLE orders ADD COLUMN sla_minutes INTEGER;
--   ALTER TABLE orders ADD COLUMN late_flagged_at INTEGER;
--   ALTER TABLE photo_objects ADD COLUMN height INTEGER NOT NULL DEFAULT 0;
--   ALTER TABLE photo_objects ADD COLUMN codec TEXT NOT NULL DEFAULT '';
--   ALTER TABLE sessions ADD COLUMN token_hash TEXT;
--   (then `node platform/migrations.js --hash-sessions` and, once every row
--    has a hash, the table is rebuilt with token_hash NOT NULL UNIQUE)

--
-- Round 16 upgrades for an existing database (DDL; migrations.js v3 backfills
-- guest last_active_at from updated_at):
--   ALTER TABLE restaurants ADD COLUMN notification_prefs_json TEXT NOT NULL DEFAULT '{}';
--   ALTER TABLE restaurants ADD COLUMN quiet_hours_json TEXT NOT NULL DEFAULT '{}';
--   ALTER TABLE restaurants ADD COLUMN kitchen_capacity_json TEXT NOT NULL DEFAULT '{}';
--   ALTER TABLE items ADD COLUMN prep_minutes INTEGER NOT NULL DEFAULT 0;
--   ALTER TABLE items ADD COLUMN station TEXT NOT NULL DEFAULT '';
--   ALTER TABLE orders ADD COLUMN guest_key_hash TEXT;
--   ALTER TABLE orders ADD COLUMN guest_profile_id TEXT;
--   ALTER TABLE orders ADD COLUMN menu_version_id TEXT;
--   ALTER TABLE orders ADD COLUMN prep_estimate_minutes INTEGER;
--   ALTER TABLE orders ADD COLUMN estimated_ready_at INTEGER;
--   ALTER TABLE orders ADD COLUMN station_tickets_json TEXT NOT NULL DEFAULT '{}';
--   ALTER TABLE guest_profiles ADD COLUMN consent_json TEXT NOT NULL DEFAULT '{}';
--   ALTER TABLE guest_profiles ADD COLUMN last_active_at INTEGER;
--   ALTER TABLE guest_profiles ADD COLUMN retention_days INTEGER NOT NULL DEFAULT 365;
--   ALTER TABLE notifications ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
--   ALTER TABLE notifications ADD COLUMN next_attempt_at INTEGER;
--   ALTER TABLE notifications ADD COLUMN last_error TEXT NOT NULL DEFAULT '';
--   ALTER TABLE notifications ADD COLUMN delivered_at INTEGER;
--   ALTER TABLE notifications ADD COLUMN suppressed_reason TEXT NOT NULL DEFAULT '';
--   ALTER TABLE notifications ADD COLUMN updated_at INTEGER;
--   (notifications.status CHECK gains 'suppressed'/'dead' on table rebuild;
--    the four CREATE TABLEs above are new.)

--
-- Round 19 upgrades for an existing database:
--   ALTER TABLE restaurants ADD COLUMN analytics_targets_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(analytics_targets_json));
--   (plus the dish_schedules CREATE TABLE above and its index; migrations.js v7
--    backfills analytics_targets_json so a target can be set without a repair)
