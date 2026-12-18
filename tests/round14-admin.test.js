// Round 14 console: staff invites + audit, menu versions/rollback/diff,
// kitchen board platform merge, photo variants/storage. DOM-free like the
// earlier console tests: the pure helpers are extracted from js/admin.js and
// asserted as data, the wiring as source.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const admin = read('js/admin.js');
const html = read('admin.html');

const pureStart = admin.indexOf('// round14-pure:start');
const pureEnd = admin.indexOf('// round14-pure:end');
assert.ok(pureStart !== -1 && pureEnd > pureStart, 'pure block markers');
// eslint-disable-next-line no-new-func
const pure = new Function(
 admin.slice(pureStart, pureEnd) +
 '; return { R14_STATUSES, R14_VARIANTS, r14KitchenStatus, r14ValidTransitions,' +
 ' r14MergeKitchenOrders, r14DiffMenus, r14NormalizeDiff, r14NormalizeVersions,' +
 ' r14NormalizeStaff, r14FilterAudit, r14FormatBytes, r14NormalizeStorage,' +
 ' r14PhotoVariants, r14VariantChoice };')();

test('kitchen merge: union by id, no dup, local-only kept, platform status wins', () => {
 const local = [
  { id: 'a', atMs: 100, table: '3', totalMinor: 500, status: 'sent',
   estimateMinutes: 15, lines: [{ qty: 1, name: 'Tagine', unitMinor: 500, lineMinor: 500 }],
   statusHistory: [{ status: 'new', atMs: 100 }] },
  { id: 'local-only', atMs: 50, totalMinor: 200, status: 'queued',
   lines: [{ qty: 1, name: 'Tea', unitMinor: 200, lineMinor: 200 }],
   statusHistory: [{ status: 'new', atMs: 50 }] },
 ];
 const remote = [
  { id: 'a', createdAt: 100, table: '3', status: 'ready',
   money: { totalMinor: 500, currency: 'MAD' },
   lines: [{ itemId: 'tagine', name: 'Tagine', qty: 1, unitMinor: 500 }] },
  { id: 'remote-only', createdAt: 200, status: 'preparing',
   money: { totalMinor: 900 }, lines: [{ name: 'Couscous', qty: 2, unitMinor: 450 }] },
  // A repeated poll row for the same id must not duplicate it.
  { id: 'remote-only', createdAt: 200, status: 'preparing',
   money: { totalMinor: 900 }, lines: [{ name: 'Couscous', qty: 2, unitMinor: 450 }] },
 ];
 const merged = pure.r14MergeKitchenOrders(local, remote);
 assert.deepEqual(merged.map((o) => o.id), ['local-only', 'a', 'remote-only']);
 const a = merged.find((o) => o.id === 'a');
 assert.equal(a.kitchenStatus, 'ready', 'platform status wins');
 assert.equal(a.estimateMinutes, 15, 'local detail survives');
 assert.equal(a.source, 'both');
 assert.equal(merged.find((o) => o.id === 'local-only').source, 'local');
 assert.equal(merged.find((o) => o.id === 'remote-only').totalMinor, 900);
 // Polling again with the same remote set is a fixed point.
 assert.equal(pure.r14MergeKitchenOrders(merged, remote).length, 3);
 // Unconfigured: local log alone, statuses mapped served -> done.
 const offline = pure.r14MergeKitchenOrders(
  [{ id: 'x', atMs: 1, totalMinor: 1, lines: [],
    statusHistory: [{ status: 'served', atMs: 2 }] }], []);
 assert.equal(offline[0].kitchenStatus, 'done');
});

test('kitchen transitions: only the valid chain is offered', () => {
 assert.deepEqual(pure.r14ValidTransitions('new'), ['preparing', 'cancelled']);
 assert.deepEqual(pure.r14ValidTransitions('preparing'), ['ready', 'cancelled']);
 assert.deepEqual(pure.r14ValidTransitions('ready'), ['done']);
 assert.deepEqual(pure.r14ValidTransitions('done'), []);
 assert.deepEqual(pure.r14ValidTransitions('cancelled'), []);
 assert.equal(pure.r14KitchenStatus({ status: 'done' }), 'done');
 assert.equal(pure.r14KitchenStatus({ kitchenStatus: 'cancelled' }), 'cancelled');
 assert.ok(admin.includes('r14ValidTransitions(status)'), 'board buttons from the chain');
 assert.ok(admin.includes("method: 'PATCH', body"), 'status PATCH to platform');
 assert.ok(admin.includes("'/status'"), 'restaurant-scoped status fallback');
 assert.ok(admin.includes('pollPlatform(true)'), '409/error re-polls instead of overwriting');
});

test('menu diff: added/changed/removed rows, dish + price counts, bare ids', () => {
 const published = { items: [
  { id: 'rest1:tagine', name: { en: 'Tagine' }, priceMinor: 6500, categoryId: 'mains' },
  { id: 'rest1:tea', name: { en: 'Tea' }, priceMinor: 1500, categoryId: 'drinks' },
  { id: 'rest1:old', name: { en: 'Old dish' }, priceMinor: 1000, categoryId: 'mains' },
 ] };
 const working = { items: [
  { id: 'tagine', name: { en: 'Tagine' }, priceMinor: 7000, categoryId: 'mains' },
  { id: 'tea', name: { en: 'Tea' }, priceMinor: 1500, categoryId: 'drinks' },
  { id: 'new-dish', name: { en: 'New dish' }, priceMinor: 3000, categoryId: 'mains' },
 ] };
 const diff = pure.r14DiffMenus(working, published);
 assert.deepEqual(diff.counts, { added: 1, changed: 1, removed: 1, dishes: 3, prices: 1 });
 const tagine = diff.rows.find((row) => row.id === 'tagine');
 assert.equal(tagine.kind, 'changed');
 assert.equal(tagine.priceFrom, 6500);
 assert.equal(tagine.priceTo, 7000);
 assert.equal(pure.r14DiffMenus(working, working).counts.dishes, 0, 'identical = no diff');
 // Server diff payloads normalise to the same shape.
 const server = pure.r14NormalizeDiff({ diff: { added: 0, changed: 1, removed: 0,
  priceChanges: 1, lines: [
   { id: 'tagine', name: 'Tagine', kind: 'changed', fields: ['price'],
    beforePriceMinor: 6500, afterPriceMinor: 7000 },
  ] } });
 assert.equal(server.counts.prices, 1);
 assert.equal(server.rows[0].priceTo, 7000);
 assert.equal(pure.r14NormalizeDiff({ nope: true }), null);
});

test('versions: history normalised newest first, summary + counts, rollback wiring', () => {
 const versions = pure.r14NormalizeVersions({ versions: [
  { versionId: 'v1', createdAt: 1000, summary: '1 added', counts: { items: 3, categories: 1 } },
  { id: 'v2', publishedAt: 2000, current: true,
   summary: { added: 0, changed: 1, removed: 0, names: ['Tagine'] },
   itemCount: 3, categoryCount: 1 },
 ] });
 assert.deepEqual(versions.map((v) => v.id), ['v2', 'v1']);
 assert.match(versions[0].summary, /1 changed/);
 assert.match(versions[0].summary, /Tagine/);
 assert.equal(versions[0].counts.items, 3);
 assert.equal(versions[0].current, true);
 assert.ok(admin.includes("r14Path('/menu/versions')"), 'versions endpoint');
 assert.ok(admin.includes("r14Path('/menu/rollback')"), 'rollback endpoint');
 assert.ok(admin.includes('body: { versionId: version.id }'), 'rollback body');
 assert.ok(admin.includes("r14Path('/menu/diff')"), 'diff endpoint');
 assert.ok(admin.includes('r14DiffMenus(working, published.menu)'), 'local diff fallback');
});

test('staff + audit: invite roles, revoke, last-50 filter, no secrets rendered', () => {
 const staff = pure.r14NormalizeStaff({
  members: [{ id: 'm1', email: 'boss@example.com', role: 'owner' }],
  invites: [{ id: 'i1', email: 'cook@example.com', role: 'kitchen', status: 'pending' }],
 });
 assert.equal(staff.members[0].role, 'owner');
 assert.equal(staff.invites[0].role, 'kitchen');
 const rows = Array.from({ length: 80 }, (_, i) => ({
  id: 'a' + i, atMs: i, actorEmail: i % 2 ? 'cook@example.com' : 'boss@example.com',
  action: i % 3 ? 'menu.publish' : 'order.status', targetId: 'rest1',
  password: 'secret', token: 'secret',
 }));
 const filtered = pure.r14FilterAudit(rows, { action: 'publish', actor: 'boss' });
 assert.ok(filtered.length <= 50);
 assert.ok(filtered.every((row) => row.action === 'menu.publish' && row.actor === 'boss@example.com'));
 assert.ok(filtered.every((row) => !('password' in row) && !('token' in row)), 'secrets dropped');
 assert.equal(pure.r14FilterAudit(rows, {}).length, 50, 'last 50 cap');
 assert.ok(admin.includes("value: 'manager'") && admin.includes("value: 'kitchen'"),
  'invite roles manager/kitchen');
 assert.ok(admin.includes("r14Path('/staff/invites')"), 'invite endpoint');
 assert.ok(admin.includes("'/revoke'"), 'revoke endpoint');
 assert.ok(admin.includes("new URLSearchParams({ limit: '50' })"), 'audit last 50');
});

test('photo variants: stored map, naming derivation, card/hero pick defaults', () => {
 assert.deepEqual(pure.R14_VARIANTS, ['thumb320', 'card640', 'hero1280']);
 const stored = pure.r14PhotoVariants({ photoVariants: {
  thumb320: { url: 'https://cdn.example/a-thumb320.webp' },
  card: 'https://cdn.example/a-card640.webp',
 } });
 assert.equal(stored.thumb320, 'https://cdn.example/a-thumb320.webp');
 assert.equal(stored.card640, 'https://cdn.example/a-card640.webp');
 const derived = pure.r14PhotoVariants({ photoUrl: '/api/photos/rest1/tagine-card640.webp' });
 assert.equal(derived.thumb320, '/api/photos/rest1/tagine-thumb320.webp');
 assert.equal(derived.hero1280, '/api/photos/rest1/tagine-hero1280.webp');
 assert.equal(pure.r14VariantChoice({}, 'card'), 'card640');
 assert.equal(pure.r14VariantChoice({}, 'hero'), 'hero1280');
 assert.equal(pure.r14VariantChoice({ photoCardVariant: 'thumb' }, 'card'), 'thumb320');
 assert.equal(pure.r14VariantChoice({ photoHeroVariant: 'bogus' }, 'hero'), 'hero1280');
 assert.ok(admin.includes('item.photoCardVariant = select.value'), 'card pick persisted');
 assert.ok(admin.includes('item.photoHeroVariant = select.value'), 'hero pick persisted');
 assert.ok(admin.includes('item.photoVariants = clean'), 'upload variants captured');
});

test('photo storage: report + unused normalisation, cleanup names its deletes', () => {
 const storage = pure.r14NormalizeStorage({
  totalBytes: 3 * 1024 * 1024, objectCount: 9,
  restaurants: [{ slug: 'cafe-atlas', bytes: 1024 * 1024, objectCount: 3 }],
  unused: [{ key: 'rest1/old-card.webp', bytes: 2048 }, 'rest1/old-hero.webp'],
 });
 assert.equal(storage.totalBytes, 3 * 1024 * 1024);
 assert.equal(storage.restaurants[0].ref, 'cafe-atlas');
 assert.deepEqual(storage.unused.map((o) => o.key),
  ['rest1/old-card.webp', 'rest1/old-hero.webp']);
 assert.equal(pure.r14FormatBytes(512), '512 B');
 assert.equal(pure.r14FormatBytes(2048), '2.0 KB');
 assert.equal(pure.r14FormatBytes(null), '—');
 assert.ok(admin.includes("r14Path('/photos/storage')"), 'storage endpoint');
 assert.ok(admin.includes("r14Path('/photos/cleanup')"), 'cleanup endpoint');
 assert.ok(admin.includes('keys.join('), 'cleanup confirm/result names the keys');
});

test('unconfigured honesty + i18n seam: TX fallback, offline notes, reused keys', () => {
 assert.ok(admin.includes('const TX = (key, fallback, vars)'), 'TX helper');
 assert.ok(admin.includes("TX('admin.r14.unconfigured'"), 'unconfigured note');
 assert.ok(admin.includes("TX('admin.r14.kitchenLocal'"), 'local board note');
 assert.ok(admin.includes('platformReadable()'), 'platform gating reused');
 assert.ok(admin.includes('MenuPlatformClient.baseUrl()'), 'client base URL reused');
 // Round-14 keys are all under admin.r14.* for the parent to translate.
 const keys = new Set();
 for (const match of admin.matchAll(/TX\('(admin\.r14[^']*)'/g)) keys.add(match[1]);
 assert.ok(keys.size >= 70, 'r14 key count ' + keys.size);
 // Existing keys reused instead of new ones where they already exist.
 for (const key of ["T('analytics')", "T('last7')", "T('digestTitle')", "T('share')",
  "T('status.served')", "T('admin.platform.refresh')"]) {
  assert.ok(admin.includes(key), 'reused ' + key);
 }
 assert.ok(!admin.includes("MenuI18n.t('en', 'status.'"), 'board status no longer pinned to English');
 assert.ok(html.includes('name="color-scheme" content="light dark"'), 'dark form controls');
});
