// Round 12 console wiring: inbox v2 (meta sidecar, staff roster, snooze,
// platform poll), photo-studio fixes (photoUrl, focalHero, prompt export,
// upload fallback), onboarding wizard, console i18n, cuisines/slug editor,
// and the dirty-document guard. DOM-free like the round-8/9/10 console
// tests: pure logic is asserted as data, wiring as source.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const inbox = require('../js/inbox.js');
const photos = require('../js/photos.js');
const i18n = require('../js/i18n.js');
const menu = require('../js/menu.js');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const admin = read('js/admin.js');
const html = read('admin.html');

test('inbox v2: meta sidecar and staff roster persist via MenuStore', () => {
 assert.ok(admin.includes("MenuStore.load('inboxMeta'"), 'inboxMeta load');
 assert.ok(admin.includes("MenuStore.save('inboxMeta'"), 'inboxMeta save');
 assert.ok(admin.includes("MenuStore.load('staffNames'"), 'staffNames load');
 assert.ok(admin.includes("MenuStore.save('staffNames'"), 'staffNames save');
 assert.ok(admin.includes('MenuInbox.assign('), 'assign mutator');
 assert.ok(admin.includes('MenuInbox.setNote('), 'note mutator');
 assert.ok(admin.includes('MenuInbox.snooze('), 'snooze mutator');
 assert.ok(admin.includes('MenuInbox.snoozeOptions('), 'snooze options');
 assert.ok(admin.includes('meta: inboxMeta(), role'), 'build receives meta + role');
});

test('inbox v2: rows are article + open button + actions, owner notes hidden from staff', () => {
 assert.ok(admin.includes("el('article', { class: 'inbox-item'"), 'article row');
 assert.ok(admin.includes('article.append(open, inboxActions(item))'), 'open + actions siblings');
 assert.ok(admin.includes("role === 'staff' && item.noteOwnerOnly"), 'staff cannot edit hidden note');
 assert.ok(admin.includes("if (role !== 'staff') {"), 'owner-only checkbox is owner-only');
});

test('inbox v2: service records normalised from {atMs,state} at the seam', () => {
 assert.ok(admin.includes('serviceForInbox'), 'normaliser exists');
 assert.ok(admin.includes('createdAtMs: Number.isFinite(request.createdAtMs) ? request.createdAtMs : request.atMs'));
 assert.ok(admin.includes("status: request.status || request.state || 'waiting'"));
 // The bug this fixes: the builder reads createdAtMs/status only.
 const built = inbox.build({
  orders: [], bookings: [],
  service: [{ id: 's1', table: '4', kind: 'bill', createdAtMs: 5000, status: 'acknowledged' }],
  seen: {}, meta: {}, role: 'owner', nowMs: 6000,
 });
 assert.equal(built.items[0].atMs, 5000);
 assert.equal(built.items[0].status, 'acknowledged');
});

test('inbox meta logic: assign/note/snooze round-trip, staff withholding, counts exact', () => {
 let meta = {};
 meta = inbox.assign(meta, 'order:o1', 'Sara', 1000);
 meta = inbox.setNote(meta, 'order:o1', 'VIP', { ownerOnly: true, nowMs: 1001 });
 meta = inbox.snooze(meta, 'order:o2', 999999, 1002);
 const orders = [
  { id: 'o1', atMs: 100, lines: [{ qty: 1, name: 'Tagine' }], totalMinor: 100 },
  { id: 'o2', atMs: 200, lines: [{ qty: 1, name: 'Tea' }], totalMinor: 50 },
 ];
 const owner = inbox.build({ orders, bookings: [], service: [], seen: {}, meta, role: 'owner', nowMs: 5000 });
 const o1 = owner.items.find((item) => item.ref === 'o1');
 assert.equal(o1.assignee, 'Sara');
 assert.equal(o1.note, 'VIP');
 assert.equal(o1.noteOwnerOnly, true);
 const staff = inbox.build({ orders, bookings: [], service: [], seen: {}, meta, role: 'staff', nowMs: 5000 });
 assert.equal(staff.items.find((item) => item.ref === 'o1').note, '', 'owner note withheld');
 // Snoozed o2 is out of unread; o1 is unread: exactly one.
 assert.equal(owner.counts.unread, 1);
 assert.equal(owner.counts.all, 2);
 assert.equal(owner.counts.order, 2);
});

test('inbox poll: 30s while visible, mergePoll keeps local-only, device note fallback', () => {
 assert.ok(admin.includes('setInterval(') && admin.includes('}, 30000);'), '30s poll');
 assert.ok(admin.includes('document.hidden || consoleLocked'), 'hidden/locked skip');
 assert.ok(admin.includes('MenuInbox.mergePoll(built.items, remote.items)'), 'mergePoll wiring');
 assert.ok(admin.includes('MenuPlatformClient.listOrders('), 'platform read');
 assert.ok(admin.includes("MenuStore.load('platformToken'"), 'token from store');
 assert.ok(admin.includes("T('admin.inbox.deviceOnly')"), 'device-only note');
 assert.ok(admin.includes("T('admin.inbox.platformNoToken')"), 'no-token note');
 assert.ok(html.includes('js/platform-client.js'), 'admin.html loads platform client');
 // mergePoll itself: local-only survives, remote status wins, local meta survives.
 const merged = inbox.mergePoll(
  [{ id: 'order:a', kind: 'order', atMs: 10, status: 'new', assignee: 'Sara', note: 'n' },
   { id: 'order:local', kind: 'order', atMs: 5, status: 'new' }],
  [{ id: 'order:a', kind: 'order', atMs: 10, status: 'ready' }]);
 assert.equal(merged.length, 2);
 assert.equal(merged[0].status, 'ready');
 assert.equal(merged[0].assignee, 'Sara');
});

test('photo studio: bundled pick lands in photoUrl, preview/clear use photo||photoUrl', () => {
 assert.ok(admin.includes("const src = item.photo || item.photoUrl || '';"), 'src seam');
 assert.ok(admin.includes('applyPhotoPatch(item, { src: entry.src })'), 'bundled pick via applyPhoto');
 assert.ok(!admin.includes('item.photo = entry.src'), 'never a path in photo');
 assert.ok(admin.includes("applyPhotoPatch(item, { src: '', focal: null, focalHero: null })"), 'clear clears both + focals');
 const picked = photos.applyPhoto({ id: 'x', photo: 'data:image/jpeg;base64,AAAA' },
  { src: 'photos/dish-tagine.webp' });
 assert.equal(picked.ok, true);
 assert.equal(picked.item.photoUrl, 'photos/dish-tagine.webp');
 assert.equal(picked.item.photo, undefined);
});

test('photo studio: focalHero sliders/preview toggle, prompt export, upload fallback', () => {
 assert.ok(admin.includes("kind === 'hero' ? 'focalHero' : 'focal'"), 'focal field by crop');
 assert.ok(admin.includes('MenuPhotos.focalOf(item, kind)'), 'preview focal by crop');
 assert.ok(admin.includes("T('admin.photo.cardCrop')") && admin.includes("T('admin.photo.heroCrop')"));
 assert.ok(admin.includes("MenuPhotos.promptExport('json')"), 'prompt JSON download');
 assert.ok(admin.includes("MenuPhotos.promptExport('csv')"), 'prompt CSV download');
 // Round 13: the upload goes through the platform client (which owns the
 // session and the 401 refresh) instead of a hand-rolled fetch.
 assert.ok(admin.includes('MenuPlatformClient.uploadPhoto(platformRef()'), 'platform upload attempt');
 assert.ok(admin.includes("T('admin.photo.platformFallback')"), 'local fallback note');
 assert.ok(admin.includes('set.indexOf(entry) !== -1'), 'suggestions marked');
 const csv = photos.promptExport('csv');
 assert.ok(csv.startsWith('id,src,prompt,tags\n'));
 assert.equal(photos.parsePromptExport(csv).length, photos.BUNDLED.length);
});

test('dirty-doc: renderPhoto/renderItems never assign alt/desc on render', () => {
 assert.ok(!admin.includes('(item.alt = {})'), 'no alt assignment on render');
 assert.ok(!admin.includes('(item.desc = {})'), 'no desc assignment on render');
 assert.ok(admin.includes('delete item.alt'), 'alt pruned when emptied');
});

test('onboarding: section, owner-only, skippable/resumable draft, guest link at the end', () => {
 assert.ok(html.includes('id="onboarding"'), 'section in admin.html');
 assert.ok(admin.includes('function renderOnboarding()'), 'renderer');
 assert.ok(admin.includes("MenuStore.load('onboarded'"), 'onboarded store');
 assert.ok(admin.includes("MenuStore.save('onboarded'"), 'onboarded save');
 assert.ok(admin.includes("consoleLocked || role === 'staff'"), 'hidden locked/staff');
 assert.ok(admin.includes("status: 'later'"), 'later state');
 assert.ok(admin.includes("status: 'draft'"), 'draft state');
 assert.ok(admin.includes("status: 'done'"), 'done state');
 assert.ok(admin.includes('onboardStepProblem'), 'step validation with reasons');
 assert.ok(admin.includes("T('admin.onboard.needName')") && admin.includes("T('admin.onboard.needPoint')"));
 assert.ok(admin.includes("T('admin.onboard.viewGuest')"), 'ends linking guest home');
 assert.ok(admin.includes('navigator.geolocation.getCurrentPosition'), 'use-my-location');
 // commit() is the only write path for the finished document.
 const finish = admin.slice(admin.indexOf('function finishOnboarding'), admin.indexOf('function renderOnboarding'));
 assert.ok(finish.includes("commit(T('admin.onboard.done'))"), 'writes via commit');
});

test('console i18n: selector, shared lang store, ?lang=, document lang/dir, tabs translated', () => {
 assert.ok(html.includes('id="console-lang"'), 'language selector in header');
 assert.ok(admin.includes("MenuStore.save('lang', consoleLang)"), 'persisted shared with guest');
 assert.ok(admin.includes("new URLSearchParams(window.location.search).get('lang')"), '?lang= respected');
 assert.ok(admin.includes('document.documentElement.lang = consoleLang'));
 assert.ok(admin.includes('document.documentElement.dir = MenuI18n.dirFor(consoleLang)'));
 assert.ok(admin.includes("tab.textContent = T('admin.tab.' + tab.dataset.panel)"), 'tabs translated');
 const adminKeys = Object.keys(i18n.STRINGS.en).filter((key) => key.startsWith('admin.'));
 assert.ok(adminKeys.length >= 130, 'admin key count ' + adminKeys.length);
 for (const lang of i18n.LOCALES) {
  for (const key of adminKeys) {
   assert.ok(i18n.STRINGS[lang][key], lang + ' missing ' + key);
  }
 }
 // Every tab panel has a label key.
 for (const tab of html.matchAll(/data-panel="([a-z]+)"/g)) {
  assert.ok(i18n.STRINGS.en['admin.tab.' + tab[1]], 'tab key ' + tab[1]);
 }
});

test('cuisines editor + slug field in Location', () => {
 assert.ok(admin.includes('for (const cuisine of MenuMenu.CUISINES)'), 'chips over vocabulary');
 assert.ok(admin.includes("T('cuisine.' + cuisine)"), 'cuisine labels translated');
 assert.ok(admin.includes('restaurant.cuisines = next'), 'toggle writes cuisines');
 assert.ok(admin.includes('delete restaurant.cuisines'), 'empty deletes (no churn)');
 assert.ok(admin.includes('restaurant.slug = slug'), 'slug writes');
 assert.ok(admin.includes('/^[a-z0-9]+(?:-[a-z0-9]+)*$/'), 'slug pattern checked');
 assert.ok(Array.isArray(menu.CUISINES) && menu.CUISINES.length === 16, 'vocabulary present');
});

test('orders API read note reuses the platform state', () => {
 assert.ok(admin.includes("T('admin.orders.platformNote'"), 'platform orders note');
 assert.ok(admin.includes('pollPlatform(false);'), 'orders panel refreshes the read');
});
