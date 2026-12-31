// Round 19 task 2 and 5: offline sync hardening, chunked rendering, the
// precache/bundle budget and the review fixes that came out of round 18.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const queue = require('../js/offline-queue.js');
const chunks = require('../js/render-chunks.js');
const board = require('../platform/live-board.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const exists = (name) => fs.existsSync(path.join(root, name));

// ------------------------------------------------------------- offline queue
test('offline: a queued cart change keeps its line, options and note', () => {
 const action = { kind: 'cart', itemId: 'tagine', base: 1, desired: 2,
  key: 'tagine|size:big|note:no onion', choices: { size: 'big' }, note: 'no onion', atMs: 5 };
 const [clean] = queue.clean([action]);
 assert.equal(clean.key, 'tagine|size:big|note:no onion');
 assert.deepEqual(clean.choices, { size: 'big' });
 assert.equal(clean.note, 'no onion');
 assert.equal(clean.slot, clean.key, 'the line is what the action speaks about');
 // Round 18 dropped all three: the replay rebuilt a bare quantity.
 const resolved = queue.resolve([action], { cart: { 'tagine|size:big|note:no onion': 1 }, favourites: [] });
 assert.equal(resolved.results[0].outcome, 'applied');
 assert.equal(resolved.cart['tagine|size:big|note:no onion'], 2);
});

test('offline: two option sets of one dish are two decisions, not one', () => {
 const small = { kind: 'cart', itemId: 'tagine', base: 0, desired: 1, key: 'tagine|size:small', atMs: 1 };
 const big = { kind: 'cart', itemId: 'tagine', base: 0, desired: 2, key: 'tagine|size:big', atMs: 2 };
 const folded = queue.enqueue(queue.enqueue([], small), big);
 assert.equal(folded.length, 2, 'the same dish with different options is two lines');
 const sameLine = queue.enqueue(folded, { kind: 'cart', itemId: 'tagine', base: 0, desired: 3,
  key: 'tagine|size:big', atMs: 3 });
 assert.equal(sameLine.length, 2, 'a repeat edit of one line folds into that line');
 assert.equal(sameLine.find((row) => row.key === 'tagine|size:big').desired, 3);
 assert.equal(sameLine.find((row) => row.key === 'tagine|size:small').desired, 1);
});

test('offline: a favourite clash stays an open decision, not an announcement', () => {
 // The guest kept a favourite offline; another device removed it.
 const action = { kind: 'favourite', itemId: 'tagine', base: true, desired: true, atMs: 9 };
 const open = queue.favouriteConflicts([action], []);
 assert.equal(open.length, 1);
 assert.equal(open[0].desired, true);
 assert.equal(open[0].current, false);
 assert.equal(queue.favouriteConflicts([action], ['tagine']).length, 0, 'nothing to settle when both agree');
 assert.equal(queue.favouriteConflicts([{ ...action, base: false, desired: true }], ['tagine']).length, 0,
  'and nothing to settle when the other device already did what the guest wanted');
});

test('offline: the queue lives in versioned storage, so a worker update keeps it', () => {
 const store = read('js/store.js');
 assert.match(store, /schemaVersion/, 'storage is versioned');
 const app = read('js/app.js');
 assert.match(app, /MenuStore\.save\('offlineActions'/, 'the queue is persisted, not held in memory');
 assert.match(app, /loadOfflineQueue\(\)/, 'and read fresh on replay');
 // The service worker touches caches only: nothing in it can clear the queue.
 const sw = read('sw.js');
 assert.doesNotMatch(sw, /localStorage\s*[.\[]/, 'the worker never reaches into page storage');
 assert.match(sw, /caches\.delete/, 'an update deletes old caches, not queued actions');
});

test('offline: background sync uses one tag on both sides, and degrades quietly', () => {
 const sw = read('sw.js');
 const app = read('js/app.js');
 assert.match(sw, /const QUEUE_SYNC_TAG = 'menu-offline-queue'/);
 assert.match(app, /const QUEUE_SYNC_TAG = 'menu-offline-queue'/);
 assert.match(sw, /addEventListener\('sync'/, 'the worker answers the sync event');
 assert.match(app, /reg\.sync\.register|swReg\.sync\.register/, 'the page registers it');
 assert.match(app, /if \(!swReg \|\| !swReg\.sync/, 'a browser without it is handled, not assumed');
 assert.match(app, /addEventListener\('message'/, 'the worker wakes the page to replay');
});

// --------------------------------------------------------------- rendering --
test('chunks: a long list is planned and filled in order, and can be cancelled', () => {
 const plan = chunks.plan(30, { chunkSize: 12 });
 assert.deepEqual(plan.map((row) => [row.start, row.end]), [[0, 12], [12, 24], [24, 30]]);
 assert.deepEqual(chunks.plan(0), []);
 const seen = [];
 let frames = 0;
 const handle = chunks.schedule([1, 2, 3, 4, 5], (task) => seen.push(task), null,
  { frame: (fn) => { frames += 1; fn(); }, chunkSize: 2, budgetMs: 1000 });
 assert.deepEqual(seen, [1, 2, 3, 4, 5]);
 assert.equal(handle.finished, true);
 assert.ok(frames >= 3, 'it yields between chunks instead of doing all of it in one frame');
 const cancelled = [];
 const holder = {};
 const pendingFrames = [];
 holder.handle = chunks.schedule([1, 2, 3, 4], (task) => {
  cancelled.push(task);
  if (task === 2) holder.handle.cancel();
 }, null, { frame: (fn) => pendingFrames.push(fn), chunkSize: 1, budgetMs: 0 });
 while (pendingFrames.length) pendingFrames.shift()();
 assert.deepEqual(cancelled, [1, 2], 'a cancelled fill stops where it was');
 assert.equal(holder.handle.finished, false);
});

test('chunks: the menu fills through the chunker, one card builder', () => {
 const app = read('js/app.js');
 assert.match(app, /function itemCard\(item\)/);
 assert.match(app, /MenuRenderChunks\.schedule\(/);
 assert.match(app, /menuRenderHandle\.cancel\(\)/, 'a re-render cancels the fill in flight');
 assert.match(read('index.html'), /js\/render-chunks\.js/);
});

// ------------------------------------------------------------ the audit ----
test('precache: every script the page loads is precached, and the shell has a budget', () => {
 const index = read('index.html');
 const admin = read('admin.html');
 const sw = read('sw.js');
 const shell = sw.slice(sw.indexOf('const SHELL'), sw.indexOf('self.addEventListener'));
 const scripts = new Set();
 for (const html of [index, admin]) {
  for (const match of html.matchAll(/<script src="([^"]+)"><\/script>/g)) scripts.add(match[1].split('?')[0]);
 }
 for (const script of scripts) {
  const name = script.replace(/^\.\//, '');
  // The shell builds its js list from bare module names, so compare on those.
  const bare = name.replace(/^js\//, '').replace(/\.js$/, '');
  assert.ok(shell.includes("'" + name + "'") || shell.includes("'" + bare + "'"),
   'the shell precaches ' + name);
 }
 // The shell budget: the app must still open offline in a reasonable download.
 const files = [...scripts].map((script) => path.join(root, script.replace(/^\.\//, '')));
 files.push(path.join(root, 'styles.css'), path.join(root, 'index.html'), path.join(root, 'admin.html'));
 let total = 0;
 for (const file of files) total += fs.statSync(file).size;
 // Round 25 raised the ceiling from 1.9 MB to 2.1 MB: the round-23.1 design
 // layer was restored (+30 KB of CSS) and round 25 adds five systems of its
 // own, two of them in this build. The budget still fails on a shell that
 // grows without someone deciding it should.
 // 26.0 whole-UI regeneration raised the ceiling 2.1 -> 2.2 MB (one
 // design system layer for every surface, owner-approved).
 // Round 29 raised it 2.2 -> 2.35 MB: five admin systems (live board, bulk
 // editing, reports, branches/QR, dish stock) plus 110 strings x4 languages.
 assert.ok(total < 2_650_000, 'the precached shell stays under 2.65 MB (raised once from 2.58 MB for the 30.2 palette and console-nav layer: ~880 CSS lines, measured 2,595,075; v29.2.0 bug-79 exact 4-language console strings still hold, owner cancelled the JS cap, this is a runaway guard), was ' + total);
 const biggest = files.map((file) => [path.basename(file), fs.statSync(file).size])
  .sort((a, b) => b[1] - a[1])[0];
 // Round 29: admin.js was 398 KB before five admin systems landed in it;
 // the single-file guard moves to 500 KB with the shell ceiling above.
 // v29.2.0 (bug 79): i18n.js measured 516,526 after exact ar/fr/es for the
 // remaining console sentences/statuses; guard moves to 525 KB.
 assert.ok(biggest[1] < 525_000, 'no single shell file over 525 KB (v29.2.0 bug-79 exact 4-language parity): ' + biggest.join(' '));
});

test('images: every rendered image is lazy and async-decoded, never a surprise LCP', () => {
 const app = read('js/app.js');
 const admin = read('js/admin.js');
 for (const source of [app, admin]) {
  const text = source;
  let index = text.indexOf("el('img'");
  while (index !== -1) {
   const snippet = text.slice(index, index + 320);
   assert.ok(/loading/.test(snippet) || /setPhoto\(/.test(snippet),
    'an image sets lazy loading: ' + snippet.slice(0, 90));
   index = text.indexOf("el('img'", index + 1);
  }
 }
 assert.match(app, /img\.loading = 'lazy'; img\.decoding = 'async'/);
 // The hero is the LCP, so it is deliberately eager: it must carry its own
 // dimensions and async decoding instead, or it would shift the page.
 assert.match(read('index.html'), /class="hero-photo"[^>]*width="800" height="600"[^>]*fetchpriority="high"/);
 assert.match(read('index.html'), /decoding="async"/);
});

test('install: the manifest is complete enough to install, and offline has a fallback', () => {
 const manifest = JSON.parse(read('manifest.webmanifest'));
 for (const field of ['name', 'short_name', 'start_url', 'display', 'theme_color', 'background_color', 'icons']) {
  assert.ok(manifest[field], 'manifest.' + field);
 }
 assert.ok(manifest.icons.length >= 1, 'at least one icon');
 for (const icon of manifest.icons) {
  assert.ok(icon.src && icon.sizes && icon.type, 'every icon names its src, sizes and type');
 }
 assert.equal(manifest.display, 'standalone');
 const sw = read('sw.js');
 assert.match(sw, /caches\.match\('index.html'\)/, 'a navigation offline falls back to the shell');
 assert.match(sw, /Response\.error\(\)/, 'and a miss is a clean failure, not a broken page');
 assert.match(read('js/app.js'), /navigator\.serviceWorker\.register\('sw\.js'/);
});

// --------------------------------------------------- the round-18 review ----
test('review 1: the publishing panel loads itself when it is opened', () => {
 const admin = read('js/admin.js');
 const activate = admin.slice(admin.indexOf('function activateTab('), admin.indexOf('let lastShareLength'));
 assert.match(activate, /ensurePublishingLive/, 'opening the panel starts its reads');
 const live = admin.slice(admin.indexOf('async function ensurePublishingLive'),
  admin.indexOf('document.addEventListener(\'visibilitychange\''));
 assert.match(live, /await loadPublishing\(\)/, 'it loads, then renders');
 assert.match(live, /startPublishingPoll\(\)/, 'and keeps the board current');
});

test('review 2 and 3: the console reads the ceilings the platform enforces', async () => {
 const admin = read('js/admin.js');
 const capacity = admin.slice(admin.indexOf('function renderCapacityCard()'),
  admin.indexOf('// Round 18 task 1: the console surfaces'));
 assert.match(capacity, /publishingState\.kitchen/, 'the enforced value, not the local document');
 assert.doesNotMatch(capacity, /\(doc\.restaurant\.kitchenCapacity \|\| \{\}\)\.maxActiveOrders \|\| ''/,
  'the empty local read is gone');
 const store = createMemoryStore({ now: () => Date.UTC(2026, 11, 18, 12) });
 await seedDemo(store, { nowMs: Date.UTC(2026, 11, 18, 12) });
 const api = createApi({ store, now: () => Date.UTC(2026, 11, 18, 12), local: true, env: {} });
 const signed = await api.handle({ method: 'POST', path: '/api/sessions',
  body: { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' }, headers: {} });
 const owner = { authorization: 'Bearer ' + signed.body.token };
 const restaurant = await store.first('restaurants', { slug: 'cafe-atlas' });
 await api.handle({ method: 'PATCH', path: '/api/restaurants/' + restaurant.id,
  body: { stationCapacity: { cold: { maxWorkMinutes: 25 } } }, headers: owner });
 const view = await api.handle({ method: 'GET', path: '/api/restaurants/cafe-atlas', headers: owner });
 assert.equal(view.body.restaurant.stationCapacity.cold.maxWorkMinutes, 25,
  'the restaurant view carries the ceilings');
});

test('review 4 and 5: the guest reads the queue and keeps a whole line offline', () => {
 const app = read('js/app.js');
 const client = read('js/platform-client.js');
 assert.match(client, /async function orderQueue\(orderId\)/);
 assert.match(client, /\/api\/orders\/' \+ encodeURIComponent\(wanted\) \+ '\/queue/);
 assert.match(app, /MenuPlatformClient\.orderQueue\(/);
 assert.match(app, /MenuLiveBoard\.stale\(\{ lastPollMs: trackingLive\.queueAtMs/,
  'the card says how old the position is');
 assert.match(app, /queueOffline\('cart', sheet\.item\.id, baseQty, lineQtyOf\(lineKey\),\n   \{ key: lineKey/,
  'the sheet add queues its whole line');
 assert.match(app, /loadOfflineConflicts\(\)/, 'a favourite clash is kept for the guest to settle');
});

test('the board and the console share one polling rule', () => {
 const admin = read('js/admin.js');
 assert.match(admin, /const PUBLISH_POLL_MS = 15000/);
 assert.match(admin, /MenuLiveBoard\.plan\(/);
 assert.match(admin, /MenuLiveBoard\.signature\(/);
 assert.equal(board.DEFAULT_INTERVAL_MS, 15000);
});
