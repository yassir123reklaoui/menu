// Platform migrations (round 15). The guest app has carried `schemaVersion`
// migrations since round 1; this is the same discipline for the platform's own
// tables, which until now had no stored data worth migrating.
//
// What changed in round 15 that needs a pass over existing rows:
//   - `sessions.token` became `sessions.token_hash`. The token itself is no
//     longer stored anywhere, so an existing row's plaintext token is hashed in
//     place and then dropped: the device that holds that token keeps working
//     (the API hashes what it is presented), and the table stops being a list
//     of live credentials.
//
// The DDL for the new columns and tables is in platform/schema.sql (a fresh
// database gets it from there). This module owns the JS pass, because SQLite
// cannot compute a SHA-256 inside an UPDATE. It works through the store
// interface, so it runs against the in-memory adapter in tests and against D1
// in production unchanged.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const auth = isNode ? require('./auth.js') : root.MenuPlatformAuth;

 const VERSION = 8;
 const MIGRATIONS = [{
  version: 2,
  name: 'round-15-session-token-hash',
  description: 'Hash every stored session token in place; keep the sessions alive.',
  // Run against a database that still has a plaintext `token` column. `rawSessions`
  // is how the caller reads that legacy column (the store's own reads only
  // expose columns the current schema knows about).
  async apply(store, opts) {
   const given = opts || {};
   const hash = typeof given.hashToken === 'function' ? given.hashToken : auth.hashToken;
   const rows = given.rawSessions
    ? await given.rawSessions()
    : await store.all('sessions');
   let migrated = 0; let skipped = 0;
   for (const row of rows) {
    const plain = typeof row.token === 'string' ? row.token : '';
    if (!plain) { skipped += 1; continue; }
    if (typeof row.token_hash === 'string' && row.token_hash) { skipped += 1; continue; }
    const next = {
     id: row.id, owner_id: row.owner_id, token_hash: await hash(plain),
     created_at: row.created_at, expires_at: row.expires_at,
    };
    if (row.restaurant_id) { next.restaurant_id = row.restaurant_id; next.role = row.role || null; }
    await store.remove('sessions', row.id);
    const inserted = await store.insert('sessions', next);
    if (!inserted.ok) { skipped += 1; continue; }
    migrated += 1;
   }
   return { version: 2, migrated, skipped, total: rows.length };
  },
 }, {
  version: 3,
  name: 'round-16-guest-retention-backfill',
  description: 'Backfill guest last_active_at from updated_at so retention counts from last real use.',
  async apply(store) {
   const rows = await store.all('guest_profiles');
   let migrated = 0; let skipped = 0;
   for (const row of rows) {
    if (Number.isFinite(row.last_active_at)) { skipped += 1; continue; }
    const result = await store.update('guest_profiles', row.id,
     { last_active_at: row.updated_at || row.created_at || 0 });
    if (result.ok) migrated += 1; else skipped += 1;
   }
   return { version: 3, migrated, skipped, total: rows.length };
  },
 }, {
  version: 4,
  name: 'round-17-category-photo-visibility',
  description: 'Give every existing category the round-17 fields (photo, variants, focal, alt, hidden) at their defaults.',
  async apply(store) {
   const rows = await store.all('categories');
   let migrated = 0; let skipped = 0;
   for (const row of rows) {
    if (row.photo !== undefined && row.hidden !== undefined) { skipped += 1; continue; }
    const result = await store.update('categories', row.id, {
     photo: row.photo || '', photo_variants_json: row.photo_variants_json || {},
     alt_json: row.alt_json || {}, hidden: row.hidden ? 1 : 0,
    });
    if (result.ok) migrated += 1; else skipped += 1;
   }
   return { version: 4, migrated, skipped, total: rows.length };
  },
 }, {
  version: 5,
  name: 'round-17-rollout-ramp',
  description: 'Give every existing rollout a ramp plan, a step index and a step start so the automatic walk has a place to stand.',
  async apply(store) {
   const rows = await store.all('menu_rollouts');
   let migrated = 0; let skipped = 0;
   for (const row of rows) {
    if (Array.isArray(row.ramp_json) && row.ramp_json.length && Array.isArray(row.history_json)) { skipped += 1; continue; }
    const result = await store.update('menu_rollouts', row.id, {
     ramp_json: row.ramp_json || [],
     ramp_index: Number.isInteger(row.ramp_index) ? row.ramp_index : 0,
     ramp_step_started_at: row.ramp_step_started_at || row.started_at || row.created_at || 0,
     history_json: row.history_json || [],
    });
    if (result.ok) migrated += 1; else skipped += 1;
   }
   return { version: 5, migrated, skipped, total: rows.length };
  },
 }, {
  version: 6,
  name: 'round-17-station-capacity',
  description: 'Give every restaurant an empty per-station capacity map so a station ceiling can be set without a migration later.',
  async apply(store) {
   const rows = await store.all('restaurants');
   let migrated = 0; let skipped = 0;
   for (const row of rows) {
    if (row.station_capacity_json && typeof row.station_capacity_json === 'object') { skipped += 1; continue; }
    const result = await store.update('restaurants', row.id, { station_capacity_json: {} });
    if (result.ok) migrated += 1; else skipped += 1;
   }
   return { version: 6, migrated, skipped, total: rows.length };
  },
 }, {
  version: 7,
  name: 'round-19-analytics-targets',
  description: 'Give every restaurant an empty analytics targets map so a late-rate target can be set without a migration later.',
  async apply(store) {
   const rows = await store.all('restaurants');
   let migrated = 0; let skipped = 0;
   for (const row of rows) {
    if (row.analytics_targets_json && typeof row.analytics_targets_json === 'object') {
     skipped += 1; continue;
    }
    const result = await store.update('restaurants', row.id, { analytics_targets_json: {} });
    if (result.ok) migrated += 1; else skipped += 1;
   }
   return { version: 7, migrated, skipped, total: rows.length };
  },
 }, {
  version: 8,
  name: 'round-20-roster-digest-safety',
  description: 'Give every restaurant an empty staffing roster and digest delivery map, and every dish schedule an empty safety record.',
  async apply(store) {
   let migrated = 0; let skipped = 0;
   for (const row of await store.all('restaurants')) {
    if (row.staffing_roster_json && row.digest_delivery_json) { skipped += 1; continue; }
    const result = await store.update('restaurants', row.id, {
     staffing_roster_json: row.staffing_roster_json || {},
     digest_delivery_json: row.digest_delivery_json || {} });
    if (result.ok) migrated += 1; else skipped += 1;
   }
   for (const row of await store.all('dish_schedules')) {
    if (row.safety_json && typeof row.safety_json === 'object') { skipped += 1; continue; }
    const result = await store.update('dish_schedules', row.id,
     { safety_json: {}, approved_by: row.approved_by || '' });
    if (result.ok) migrated += 1; else skipped += 1;
   }
   return { version: 8, migrated, skipped };
  },
 }];

 // plan(store) -> what would run. No clock, no writes.
 async function plan(store) {
  const pending = MIGRATIONS.map((entry) => ({ version: entry.version, name: entry.name,
   description: entry.description }));
  return { from: VERSION - pending.length, to: VERSION, pending, count: pending.length };
 }
 // run(store, opts) -> runs every migration in order. `only` limits it to one
 // version, which is what a test or a manual repair uses.
 async function run(store, opts) {
  const given = opts || {};
  const results = [];
  for (const entry of MIGRATIONS) {
   if (Number.isInteger(given.only) && given.only !== entry.version) continue;
   results.push({ version: entry.version, name: entry.name, ...(await entry.apply(store, given)) });
  }
  return { to: VERSION, results, count: results.length };
 }

 const api = { VERSION, MIGRATIONS, plan, run };
 if (isNode) module.exports = api;
 root.MenuPlatformMigrations = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
