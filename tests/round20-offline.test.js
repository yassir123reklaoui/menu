// Round 20: offline proof trail. These tests pin the wiring the proof doc
// (docs/round-20-offline-proof.md) describes: the service worker's sync
// listener, precache and navigation fallback, the queue module keeping each
// line's options and note through replay, and app.js registering Background
// Sync where it exists while keeping the online listener as the fallback.
// They are unit/source assertions under node --test: no browser, no device,
// no flight mode is exercised here, and the doc says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const queue = require('../js/offline-queue.js');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('sw: sync listener answers only the menu-offline-queue tag and wakes clients', () => {
 const sw = read('sw.js');
 assert.match(sw, /const QUEUE_SYNC_TAG = 'menu-offline-queue'/);
 assert.match(sw, /self\.addEventListener\('sync', \(e\) => \{/);
 assert.match(sw, /if \(e\.tag !== QUEUE_SYNC_TAG\) return;/,
  'other sync tags are ignored');
 assert.match(sw, /self\.clients\.matchAll\(\{ type: 'window', includeUncontrolled: true \}\)/,
  'every open window client is woken, controlled or not');
 assert.match(sw, /client\.postMessage\(\{ type: 'offline-queue', tag: QUEUE_SYNC_TAG \}\)/,
  'the page, which can read storage, is told to replay');
 assert.doesNotMatch(sw, /localStorage\s*[.[]/,
  'the worker itself never reads the queue out of page storage');
});

test('sw: install precaches the shell, activate drops old caches', () => {
 const sw = read('sw.js');
 const shell = sw.slice(sw.indexOf('const SHELL'), sw.indexOf("self.addEventListener('install'"));
 for (const entry of ["'./'", "'index.html'", "'admin.html'", "'styles.css'",
  "'manifest.webmanifest'", "'icon.svg'"]) {
  assert.ok(shell.includes(entry), 'shell precaches ' + entry);
 }
 for (const mod of ["'offline-queue'", "'app'", "'cart'", "'options'", "'store'"]) {
  assert.ok(shell.includes(mod), 'shell precaches js/' + mod.replace(/'/g, '') + '.js');
 }
 assert.match(sw, /self\.addEventListener\('install', \(e\) => \{[\s\S]*?e\.waitUntil\(caches\.open\(CACHE\)/,
  'install opens the versioned cache');
 assert.match(sw, /Promise\.allSettled\(SHELL\.map\(async \(u\) => \{/,
  'each shell entry is fetched; one failure does not sink the install');
 assert.match(sw, /fetch\(u, \{ cache: 'reload' \}\)/, 'precache bypasses HTTP cache');
 assert.match(sw, /self\.skipWaiting\(\)/, 'install activates immediately');
 assert.match(sw, /keys\.filter\(\(k\) => k !== CACHE\)\.map\(\(k\) => caches\.delete\(k\)\)/,
  'activate deletes superseded caches');
 assert.match(sw, /self\.clients\.claim\(\)/, 'activate claims open clients');
});

test('sw: fetch is network-first with a navigation fallback to the shell', () => {
 const sw = read('sw.js');
 assert.match(sw, /self\.addEventListener\('fetch', \(e\) => \{/);
 assert.match(sw, /e\.request\.method !== 'GET'/, 'non-GET requests are left alone');
 assert.match(sw, /url\.pathname\.endsWith\('version\.json'\)/,
  'the version probe is never served from cache');
 assert.match(sw, /e\.respondWith\(fetch\(e\.request, \{ cache: 'no-cache' \}\)\.then/,
  'network first, so a live visit sees fresh content');
 assert.match(sw, /caches\.match\(e\.request, \{ ignoreSearch: true \}\)/,
  'a failed fetch falls back to the cached copy');
 assert.match(sw, /e\.request\.mode === 'navigate' \? caches\.match\('index\.html'\) : Response\.error\(\)/,
  'an offline navigation lands on the precached shell; other misses fail cleanly');
});

test('queue: choices and note are preserved per line, not folded across lines', () => {
 const big = { kind: 'cart', itemId: 'tagine', base: 0, desired: 1,
  key: 'tagine|size:big', choices: { size: 'big', spice: 'hot' },
  note: 'no onion', atMs: 1 };
 const small = { kind: 'cart', itemId: 'tagine', base: 0, desired: 2,
  key: 'tagine|size:small', choices: { size: 'small' },
  note: 'extra bread', atMs: 2 };
 let queued = queue.enqueue(queue.enqueue([], big), small);
 assert.equal(queued.length, 2, 'two option sets of one dish stay two actions');
 const byKey = Object.fromEntries(queued.map((row) => [row.key, row]));
 assert.deepEqual(byKey['tagine|size:big'].choices, { size: 'big', spice: 'hot' });
 assert.equal(byKey['tagine|size:big'].note, 'no onion');
 assert.deepEqual(byKey['tagine|size:small'].choices, { size: 'small' });
 assert.equal(byKey['tagine|size:small'].note, 'extra bread');
 assert.equal(byKey['tagine|size:big'].slot, 'tagine|size:big',
  'the line key is the slot replay compares against');

 // A repeat edit of the same line folds into that line only, carrying the
 // latest quantity, choices and note; the other line is untouched.
 queued = queue.enqueue(queued, { kind: 'cart', itemId: 'tagine', base: 0,
  desired: 3, key: 'tagine|size:big',
  choices: { size: 'big', spice: 'mild' }, note: 'less salt', atMs: 3 });
 assert.equal(queued.length, 2);
 const folded = queued.find((row) => row.key === 'tagine|size:big');
 assert.equal(folded.desired, 3);
 assert.deepEqual(folded.choices, { size: 'big', spice: 'mild' });
 assert.equal(folded.note, 'less salt');
 assert.equal(queued.find((row) => row.key === 'tagine|size:small').note,
  'extra bread', 'the sibling line keeps its own note');
});

test('queue: resolve replays each line with its choices and note intact', () => {
 const queued = queue.enqueue(queue.enqueue([], {
  kind: 'cart', itemId: 'tagine', base: 0, desired: 1,
  key: 'tagine|size:big', choices: { size: 'big' }, note: 'no onion', atMs: 1,
 }), {
  kind: 'cart', itemId: 'harira', base: 1, desired: 3,
  key: 'harira|', choices: {}, note: 'very hot', atMs: 2,
 });
 const resolved = queue.resolve(queued, {
  cart: { 'tagine|size:big': 0, 'harira|': 2 }, favourites: [],
 });
 assert.equal(resolved.results.length, 2, 'one result row per queued action');
 const [tagine, harira] = resolved.results;
 assert.equal(tagine.outcome, 'applied');
 assert.equal(tagine.final, 1);
 assert.equal(resolved.cart['tagine|size:big'], 1,
  'replay writes the line slot, not a bare dish total');
 assert.deepEqual(tagine.action.choices, { size: 'big' },
  'the replayed action still carries its options for the rebuild');
 assert.equal(tagine.action.note, 'no onion');
 // Both sides only added (base 1, queued 3, current 2): the adds combine
 // and are reported as merged, never applied silently.
 assert.equal(harira.outcome, 'merged');
 assert.equal(harira.winner, 'both');
 assert.equal(harira.final, 4);
 assert.equal(harira.action.note, 'very hot');
 assert.deepEqual(resolved.conflicts, []);
});

test('app: registers Background Sync where available, online listener as fallback', () => {
 const app = read('js/app.js');
 assert.match(app, /const QUEUE_SYNC_TAG = 'menu-offline-queue'/,
  'page and worker share one sync tag');
 assert.match(app, /function requestQueueSync\(\) \{/);
 assert.match(app, /if \(!swReg \|\| !swReg\.sync \|\| typeof swReg\.sync\.register !== 'function'\) return false;/,
  'a browser without Background Sync is detected, not assumed away');
 assert.match(app, /swReg\.sync\.register\(QUEUE_SYNC_TAG\)\.catch\(\(\) => \{\}\)/,
  'registration failure is swallowed; the queue still replays on reconnect');
 assert.match(app, /navigator\.serviceWorker\.addEventListener\('message', \(event\) => \{/);
 assert.match(app, /if \(data\.type !== 'offline-queue'\) return;/);
 assert.match(app, /replayOfflineQueue\(\)\.catch\(\(\) => \{\}\);\s*\}\);\s*\}/,
  'the worker wake-up replays the queue');
 const onlineAt = app.indexOf("window.addEventListener('online'");
 assert.ok(onlineAt !== -1, 'the online listener exists');
 const onlineBody = app.slice(onlineAt, onlineAt + 220);
 assert.match(onlineBody, /replayOfflineQueue\(\)\.catch\(\(\) => \{\}\);/,
  'the online listener replays: the no-Background-Sync path');
 assert.match(onlineBody, /requestQueueSync\(\);/,
  'and re-arms sync for anything queued meanwhile');
 assert.match(app, /window\.addEventListener\('offline', \(\) => \{/,
  'going offline surfaces the queued-count note');
 assert.match(app, /MenuStore\.save\('offlineActions', queue\)/,
  'queued actions persist in versioned storage, not memory');
 assert.match(app, /if \(typeof requestQueueSync === 'function'\) requestQueueSync\(\);/,
  'queueing an action asks for a sync wake-up');
 assert.match(app, /navigator\.serviceWorker\.register\('sw\.js', \{ updateViaCache: 'none' \}\)/,
  'the worker is registered from the page');
 assert.match(app, /requestQueueSync\(\);\s*reg\.addEventListener\('updatefound'/,
  'a fresh visit re-arms sync for anything already queued');
});

test('doc: the proof trail states what was not verified', () => {
 const doc = read('docs/round-20-offline-proof.md');
 assert.match(doc, /flight mode/i);
 assert.match(doc, /not (performed|done|verified)/i,
  'the doc does not claim a device or flight-mode run');
 assert.match(doc, /no screenshots/i);
 assert.match(doc, /node --test tests\/round20-offline\.test\.js/,
  'the doc names the exact verification command');
 assert.match(doc, /Background Sync/);
 assert.match(doc, /`online` listener/);
});
