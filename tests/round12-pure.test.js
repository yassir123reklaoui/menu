// Round 12 pure-module slice: discovery cuisines/saved/map, inbox meta,
// photo focalHero/prompt export/applyPhoto split, menu validation/migration.
const test = require('node:test');
const assert = require('node:assert/strict');

const discovery = require('../js/discovery.js');
const inbox = require('../js/inbox.js');
const photos = require('../js/photos.js');
const menuModule = require('../js/menu.js');
const data = require('../js/data.js');

const LUNCH = Date.UTC(2026, 11, 18, 12, 30); // 12:30 in Casablanca (UTC+0 that week)

function doc(restaurantExtra, itemsExtra) {
 return {
  schemaVersion: 1,
  restaurant: {
   id: 'demo', name: { en: 'Café Atlas', ar: 'مقهى الأطلس' }, currency: 'MAD',
   timezone: 'Africa/Casablanca', city: 'Tétouan', country: 'MA',
   lat: 35.5785, lng: -5.3684, whatsapp: '212600000000',
   hours: { mon: [['11:30', '23:00']], tue: [['11:30', '23:00']], wed: [['11:30', '23:00']],
    thu: [['11:30', '23:00']], fri: [['11:30', '23:00']], sat: [['11:30', '23:00']], sun: [['11:30', '23:00']] },
   ...(restaurantExtra || {}),
  },
  categories: [{ id: 'mains', name: { en: 'Mains' }, sort: 1 }],
  items: itemsExtra || [
   { id: 'tagine', categoryId: 'mains', name: { en: 'Chicken Tagine' }, priceMinor: 6500, available: true,
    special: true, photoUrl: 'photos/dish-tagine.webp', focal: { x: 0.3, y: 0.4 }, focalHero: { x: 0.6, y: 0.2 } },
   { id: 'tea', categoryId: 'mains', name: { en: 'Mint Tea' }, priceMinor: 1800, available: true },
  ],
 };
}
const seedDoc = () => JSON.parse(JSON.stringify({
 schemaVersion: 1, restaurant: data.RESTAURANT, categories: data.CATEGORIES,
 items: data.ITEMS, ingredients: [],
}));

// ---------------------------------------------------------------- discovery
test('the cuisine vocabulary is fixed and menu.js carries the same list', () => {
 assert.deepEqual([...discovery.CUISINES], ['moroccan', 'italian', 'french', 'spanish', 'lebanese',
  'turkish', 'indian', 'chinese', 'japanese', 'mexican', 'american', 'cafe', 'bakery', 'seafood',
  'grill', 'vegetarian']);
 assert.deepEqual([...menuModule.CUISINES], [...discovery.CUISINES], 'the duplicated list stays in sync');
 assert.deepEqual(discovery.cleanCuisines(['cafe', 'moroccan', 'cafe', 'martian', 7, ' Grill ']),
  ['cafe', 'moroccan', 'grill'], 'validated subset, deduplicated, order kept');
 assert.deepEqual(discovery.cleanCuisines('moroccan'), []);
});

test('a card carries cuisines, slug and the hero dish focal points', () => {
 const card = discovery.cardFrom({
  profileId: 'p1', lang: 'en', nowMs: LUNCH,
  doc: doc({ cuisines: ['moroccan', 'cafe', 'nope'], slug: 'cafe-atlas', heroItemId: 'tagine' }),
 });
 assert.deepEqual(card.cuisines, ['moroccan', 'cafe']);
 assert.equal(card.slug, 'cafe-atlas');
 assert.deepEqual(card.focal, { x: 0.3, y: 0.4 }, 'card focal from the hero item');
 assert.deepEqual(card.focalHero, { x: 0.6, y: 0.2 }, 'hero focal from the hero item');

 const bare = discovery.cardFrom({ profileId: 'p2', lang: 'en', nowMs: LUNCH, doc: doc() });
 assert.deepEqual(bare.cuisines, []);
 assert.equal(bare.slug, 'p2', 'no slug means the profile id addresses it');
 const badSlug = discovery.cardFrom({
  profileId: 'p3', lang: 'en', nowMs: LUNCH, doc: doc({ slug: 'Not A Slug!' }),
 });
 assert.equal(badSlug.slug, 'p3', 'an unusable slug falls back instead of shipping');
});

test('cuisine and saved filters compose with search, city and the view', () => {
 const atlas = discovery.cardFrom({
  profileId: 'p1', lang: 'en', nowMs: LUNCH,
  doc: doc({ cuisines: ['moroccan', 'cafe'], slug: 'cafe-atlas' }),
 });
 const napoli = discovery.cardFrom({
  profileId: 'p2', lang: 'en', nowMs: LUNCH,
  doc: doc({ name: { en: 'Napoli' }, city: 'Tangier', cuisines: ['italian'], slug: 'napoli' }),
 });
 const plain = discovery.cardFrom({
  profileId: 'p3', lang: 'en', nowMs: LUNCH, doc: doc({ name: { en: 'Plain' } }),
 });
 const cards = [atlas, napoli, plain];
 assert.deepEqual(discovery.cuisines(cards), ['moroccan', 'italian', 'cafe'], 'vocabulary order');
 assert.deepEqual(discovery.filter(cards, { cuisine: 'italian' }).map((c) => c.profileId), ['p2']);
 assert.deepEqual(discovery.filter(cards, { cuisine: ['cafe', 'italian'] }).map((c) => c.profileId), ['p1', 'p2']);
 assert.equal(discovery.filter(cards, { cuisine: 'martian' }).length, 3, 'unknown cuisine is no filter');
 assert.equal(discovery.filter(cards, { query: 'moroccan' }).length, 1, 'search matches cuisines');
 assert.equal(discovery.matches(atlas, 'cafe'), true);
 assert.deepEqual(
  discovery.filter(cards, { savedOnly: true, savedIds: ['cafe-atlas', 'p3'] }).map((c) => c.profileId),
  ['p1', 'p3'], 'saved by slug or by profile id');
 assert.equal(discovery.filter(cards, { savedOnly: true, savedIds: [] }).length, 0);
 const view = discovery.view({ cards, cuisine: 'cafe', savedOnly: true, savedIds: ['p1', 'p2'] });
 assert.deepEqual(view.cards.map((c) => c.profileId), ['p1']);
 assert.deepEqual(view.cuisines, ['moroccan', 'italian', 'cafe']);
 assert.equal(view.total, 3);
});

test('saved helpers clean, toggle and cap at 50', () => {
 assert.deepEqual(discovery.cleanSaved([' a ', 'b', 'a', '', 3, null]), ['a', 'b']);
 assert.deepEqual(discovery.cleanSaved({ a: true, b: false }), ['a']);
 assert.deepEqual(discovery.toggleSaved(['a'], 'b'), ['a', 'b']);
 assert.deepEqual(discovery.toggleSaved(['a', 'b'], 'a'), ['b']);
 assert.deepEqual(discovery.toggleSaved(['a'], ''), ['a']);
 let saved = [];
 for (let i = 0; i < 60; i += 1) saved = discovery.toggleSaved(saved, 'r' + i);
 assert.equal(saved.length, 50);
 assert.equal(saved[0], 'r10', 'the oldest saves fall off');
 assert.equal(saved[49], 'r59');
 assert.equal(discovery.isSaved(saved, 'r59'), true);
 assert.equal(discovery.isSaved(['cafe-atlas'], { id: 'p1', profileId: 'p1', slug: 'cafe-atlas' }), true);
});

test('map pins project in card order, name the unmapped, and bound the origin', () => {
 const cards = [
  { id: 'a', lat: 35, lng: -5 }, { id: 'b', lat: 36, lng: -4 },
  { id: 'c', lat: null, lng: null }, { id: 'd', lat: 91, lng: 0 },
 ];
 const map = discovery.mapPins(cards, { lat: 35.5, lng: -4.5 });
 assert.deepEqual(map.pins.map((pin) => [pin.id, pin.x, pin.y]), [['a', 0, 1], ['b', 1, 0]]);
 assert.equal(map.pins[0].card, cards[0]);
 assert.deepEqual(map.unmapped.map((card) => card.id), ['c', 'd']);
 assert.deepEqual(
  { minLat: map.bounds.minLat, maxLat: map.bounds.maxLat, minLng: map.bounds.minLng, maxLng: map.bounds.maxLng },
  { minLat: 35, maxLat: 36, minLng: -5, maxLng: -4 });
 assert.deepEqual({ x: map.origin.x, y: map.origin.y }, { x: 0.5, y: 0.5 });

 const single = discovery.mapPins([{ id: 'only', lat: 35.5, lng: -5.3 }]);
 assert.deepEqual(single.pins.map((pin) => [pin.x, pin.y]), [[0.5, 0.5]], 'one point centres');
 assert.equal(single.origin, null);
 const empty = discovery.mapPins([{ id: 'x' }], null);
 assert.deepEqual(empty.pins, []);
 assert.equal(empty.bounds, null);
 assert.equal(empty.unmapped.length, 1);
 const widened = discovery.mapPins([{ id: 'a', lat: 35, lng: -5 }], { lat: 36, lng: -4 });
 assert.deepEqual(widened.pins.map((pin) => [pin.x, pin.y]), [[0, 1]], 'the origin joins the bounds');
});

// -------------------------------------------------------------------- inbox
function orderAt(id, atMs, extra) {
 return {
  id, atMs, table: '4', currency: 'MAD', totalMinor: 6500,
  lines: [{ itemId: 'tagine', name: 'Chicken Tagine', qty: 2, unitMinor: 3250, lineMinor: 6500 }],
  statusHistory: [{ status: 'new', atMs }], ...(extra || {}),
 };
}

test('meta sidecar lands on items; staff never see an owner-only note', () => {
 const meta = {
  'order:o1': { assignee: 'Sara', note: 'VIP, owner eyes', noteOwnerOnly: true, snoozeUntilMs: LUNCH + 3600000 },
  'order:o2': { note: 'extra bread', snoozeUntilMs: LUNCH - 1000 },
 };
 const owner = inbox.build({
  orders: [orderAt('o1', LUNCH), orderAt('o2', LUNCH)], tz: 'Africa/Casablanca',
  meta, nowMs: LUNCH, role: 'owner',
 });
 const o1 = owner.items.find((item) => item.id === 'order:o1');
 const o2 = owner.items.find((item) => item.id === 'order:o2');
 assert.equal(o1.assignee, 'Sara');
 assert.equal(o1.note, 'VIP, owner eyes');
 assert.equal(o1.noteOwnerOnly, true);
 assert.equal(o1.snoozeUntilMs, LUNCH + 3600000);
 assert.equal(o1.snoozed, true);
 assert.equal(o1.unread, false, 'a snoozed item is not unread');
 assert.equal(o2.snoozed, false, 'an expired snooze has woken');
 assert.equal(o2.unread, true);
 assert.deepEqual(owner.counts, { all: 2, unread: 1, order: 2, booking: 0, service: 0 },
  'snoozed is excluded from the unread count, kinds still exact');
 assert.equal(inbox.unreadCount(owner.items), 1);
 assert.equal(inbox.filter(owner.items, { unreadOnly: true }).length, 1);
 assert.equal(inbox.filter(owner.items, { snoozedOnly: true }).length, 1);
 assert.equal(inbox.filter(owner.items, { assignee: 'Sara' }).length, 1);

 const staff = inbox.build({
  orders: [orderAt('o1', LUNCH), orderAt('o2', LUNCH)], tz: 'Africa/Casablanca',
  meta, nowMs: LUNCH, role: 'staff',
 });
 assert.equal(staff.items.find((item) => item.id === 'order:o1').note, '', 'owner-only note hidden from staff');
 assert.equal(staff.items.find((item) => item.id === 'order:o2').note, 'extra bread', 'a shared note stays visible');

 const bare = inbox.build({ orders: [orderAt('o1', LUNCH)], tz: 'Africa/Casablanca', nowMs: LUNCH });
 assert.deepEqual(
  { assignee: bare.items[0].assignee, note: bare.items[0].note, snoozeUntilMs: bare.items[0].snoozeUntilMs, snoozed: bare.items[0].snoozed },
  { assignee: '', note: '', snoozeUntilMs: null, snoozed: false }, 'no meta means empty fields, same shape');
});

test('meta mutators are pure, clean up after themselves and cap at 300', () => {
 const start = { 'order:o1': { assignee: 'Sara' } };
 const assigned = inbox.assign(start, 'order:o2', 'Yassine', LUNCH);
 assert.equal(start['order:o2'], undefined, 'the input map is untouched');
 assert.equal(assigned['order:o2'].assignee, 'Yassine');
 assert.equal(assigned['order:o2'].updatedAtMs, LUNCH);
 assert.deepEqual(inbox.assign(assigned, 'order:o1', '', LUNCH), { 'order:o2': assigned['order:o2'] },
  'clearing the last field removes the entry');

 const noted = inbox.setNote({}, 'order:o1', 'owner eyes', { ownerOnly: true, nowMs: LUNCH });
 assert.deepEqual(
  { note: noted['order:o1'].note, noteOwnerOnly: noted['order:o1'].noteOwnerOnly },
  { note: 'owner eyes', noteOwnerOnly: true });
 assert.deepEqual(inbox.setNote(noted, 'order:o1', '', LUNCH + 1), {}, 'an empty note clears flag and entry');
 const shared = inbox.setNote(noted, 'order:o1', 'for everyone', { nowMs: LUNCH + 1 });
 assert.equal(shared['order:o1'].noteOwnerOnly, undefined);

 const snoozed = inbox.snooze({}, 'order:o1', LUNCH + 900000, LUNCH);
 assert.equal(snoozed['order:o1'].snoozeUntilMs, LUNCH + 900000);
 assert.deepEqual(inbox.snooze(snoozed, 'order:o1', null, LUNCH + 1), {});
 assert.deepEqual(inbox.clearMeta(snoozed, 'order:o1'), {});
 assert.deepEqual(inbox.clearMeta(snoozed), {});
 assert.deepEqual(inbox.cleanMeta({ 'order:o1': { assignee: '  ', note: 7 }, junk: 'x' }), {},
  'junk entries are dropped');

 let meta = {};
 for (let i = 0; i < 305; i += 1) meta = inbox.assign(meta, 'order:o' + i, 'Sara', LUNCH + i);
 assert.equal(Object.keys(meta).length, 300);
 assert.equal(meta['order:o0'], undefined, 'the least recently touched go first');
 assert.ok(meta['order:o304']);
});

test('snooze options: 15m, 1h, and tomorrow opening through closures', () => {
 const restaurant = doc().restaurant;
 const options = inbox.snoozeOptions(LUNCH, 'Africa/Casablanca', restaurant);
 assert.deepEqual(options.map((option) => option.id), ['15m', '1h', 'tomorrow-opening']);
 assert.equal(options[0].untilMs, LUNCH + 15 * 60000);
 assert.equal(options[1].untilMs, LUNCH + 60 * 60000);
 // Tomorrow is Saturday; the ranges open 11:30 local, and Casablanca is
 // UTC+0 that week, so 11:30 UTC.
 assert.equal(options[2].untilMs, Date.UTC(2026, 11, 19, 11, 30));

 const closedTomorrow = {
  ...restaurant,
  closures: [{ id: 'c1', from: '2026-12-19', to: '2026-12-19', reason: { en: 'Holiday' } }],
 };
 assert.equal(inbox.snoozeOptions(LUNCH, 'Africa/Casablanca', closedTomorrow)[2].untilMs,
  Date.UTC(2026, 11, 20, 11, 30), 'a closed tomorrow rolls to the next opening');

 const special = { ...restaurant, specialHours: { '2026-12-19': [['08:00', '12:00']] } };
 assert.equal(inbox.snoozeOptions(LUNCH, 'Africa/Casablanca', special)[2].untilMs,
  Date.UTC(2026, 11, 19, 8, 0), 'special hours win for their date');

 assert.equal(inbox.snoozeOptions(LUNCH, 'Africa/Casablanca')[2].untilMs,
  Date.UTC(2026, 11, 19, 9, 0), 'no schedule: tomorrow 09:00 local, the stated approximation');
 assert.equal(inbox.snoozeOptions(LUNCH, 'UTC', { hours: {} })[2].untilMs,
  Date.UTC(2026, 11, 19, 9, 0));
});

test('mergePoll unions by id, keeps local-only, and preserves local meta', () => {
 const local = [
  { id: 'order:o1', kind: 'order', atMs: LUNCH, status: 'new', unread: true,
   assignee: 'Sara', note: 'owner eyes', noteOwnerOnly: true, snoozeUntilMs: LUNCH + 900000, snoozed: true },
  { id: 'order:local', kind: 'order', atMs: LUNCH - 60000, status: 'new', unread: true },
 ];
 const remote = [
  { id: 'order:o1', kind: 'order', atMs: LUNCH, status: 'ready', unread: true },
  { id: 'booking:b1', kind: 'booking', atMs: LUNCH + 60000, status: 'pending', unread: true },
  { id: 'booking:b1', kind: 'booking', atMs: LUNCH + 60000, status: 'confirmed', unread: true },
 ];
 const merged = inbox.mergePoll(local, remote);
 assert.deepEqual(merged.map((item) => item.id), ['booking:b1', 'order:o1', 'order:local'],
  'newest first, local-only kept, duplicates deduped');
 const o1 = merged.find((item) => item.id === 'order:o1');
 assert.equal(o1.status, 'ready', 'the remote record fields win');
 assert.equal(o1.assignee, 'Sara', 'local console state survives the poll');
 assert.equal(o1.note, 'owner eyes');
 assert.equal(o1.snoozed, true);
 assert.equal(o1.unread, false, 'still snoozed, still not unread');
 assert.equal(merged[0].status, 'confirmed', 'the last remote copy of an id wins');
 assert.deepEqual(inbox.mergePoll([], []), []);
 assert.deepEqual(inbox.mergePoll(local, []).map((item) => item.id), ['order:o1', 'order:local']);
});

// ------------------------------------------------------------------- photos
test('focalHero is validated on items and the restaurant, and read by kind', () => {
 assert.deepEqual(photos.focalOf({ focal: { x: 0.3, y: 0.4 }, focalHero: { x: 0.6, y: 0.2 } }),
  { x: 0.3, y: 0.4 });
 assert.deepEqual(photos.focalOf({ focal: { x: 0.3, y: 0.4 }, focalHero: { x: 0.6, y: 0.2 } }, 'hero'),
  { x: 0.6, y: 0.2 });
 assert.deepEqual(photos.focalOf({ focal: { x: 0.3, y: 0.4 } }, 'hero'), { x: 0.3, y: 0.4 },
  'one point set is honoured in both crops');
 assert.deepEqual(photos.focalOf({ focalHero: { x: 0.6, y: 0.2 } }), { x: 0.6, y: 0.2 });
 assert.deepEqual(photos.focalOf({}, 'hero'), { x: 0.5, y: 0.5 });

 const errors = photos.problems(
  { focalHero: { x: 2, y: 0.5 }, focal: 'middle' },
  [{ id: 'tagine', focalHero: { x: 0.5, y: -0.1 } }, { id: 'tea', focalHero: { x: 0.5, y: 0.5 } }]);
 assert.match(errors.join(' '), /restaurant\.focalHero/);
 assert.match(errors.join(' '), /restaurant\.focal:/);
 assert.match(errors.join(' '), /item "tagine": focalHero/);
 assert.equal(errors.length, 3);
});

test('applyPhoto files references in photoUrl and uploads in photo', () => {
 const item = { id: 'tagine', name: { en: 'Tagine' }, photo: 'data:image/jpeg;base64,/9j/abc=' };
 const bundled = photos.applyPhoto(item, { src: 'photos/dish-tagine.webp' });
 assert.equal(bundled.ok, true);
 assert.equal(bundled.item.photoUrl, 'photos/dish-tagine.webp');
 assert.equal(bundled.item.photo, undefined, 'a path is not an upload');

 const remote = photos.applyPhoto(item, { src: 'https://cdn.example.com/dishes/tagine.webp?v=2' });
 assert.equal(remote.item.photoUrl, 'https://cdn.example.com/dishes/tagine.webp?v=2');
 assert.equal(remote.item.photo, undefined);

 const upload = photos.applyPhoto({ id: 'x', photoUrl: 'photos/dish-tagine.webp' },
  { src: 'data:image/webp;base64,UklGRg==' });
 assert.equal(upload.item.photo, 'data:image/webp;base64,UklGRg==');
 assert.equal(upload.item.photoUrl, undefined);

 // Round 13 accepts a root-relative path the platform itself serves
 // (/api/photos/<key>.webp), so '/photos/...' is now a usable address too.
 const served = photos.applyPhoto(item, { src: '/api/photos/rst_1/items/tagine.webp' });
 assert.equal(served.ok, true);
 assert.equal(served.item.photoUrl, '/api/photos/rst_1/items/tagine.webp');
 for (const bad of ['javascript:alert(1)', 'data:image/png;base64,iVBORw0KGgo=',
  'data:image/svg+xml;base64,PHN2Zz4=', 'http://cdn.example.com/tagine.webp',
  '//cdn.example.com/tagine.webp', '../secret.webp',
  'photos/dish-tagine', 'blob:https://example.com/1234']) {
  assert.equal(photos.applyPhoto(item, { src: bad }).ok, false, bad + ' is refused');
 }
 const cleared = photos.applyPhoto(bundled.item, { src: '' });
 assert.equal(cleared.item.photo, undefined);
 assert.equal(cleared.item.photoUrl, undefined);
 const hero = photos.applyPhoto(item, { focalHero: { x: 0.6, y: 0.2 } });
 assert.deepEqual(hero.item.focalHero, { x: 0.6, y: 0.2 });
 assert.equal(photos.applyPhoto(item, { focalHero: { x: 9, y: 0 } }).ok, false);
});

test('prompt export round-trips as JSON and as CSV', () => {
 const expected = photos.BUNDLED.map((entry) => ({
  id: entry.id, src: entry.src, prompt: entry.prompt, tags: [...entry.tags],
 }));
 assert.deepEqual(photos.parsePromptExport(photos.promptExport('json')), expected);
 assert.deepEqual(photos.parsePromptExport(photos.promptExport('csv')), expected);
 assert.match(photos.promptExport('csv'), /^id,src,prompt,tags\n/);

 const tricky = [{ id: 'x', src: 'photos/x.webp', prompt: 'Warm, "golden" light\nsecond line', tags: ['a', 'طاجين'] }];
 assert.deepEqual(photos.parsePromptExport(photos.promptExport('csv', tricky)), tricky,
  'commas, quotes and newlines survive CSV');
 assert.deepEqual(photos.parsePromptExport(photos.promptExport(tricky, 'json')), tricky);
 assert.deepEqual(photos.parsePromptExport(''), []);
 assert.throws(() => photos.parsePromptExport('{nope', 'json'), /not valid JSON/);
});

// --------------------------------------------------------------------- menu
test('the seed carries cuisines and slug, and validates', () => {
 assert.deepEqual(data.RESTAURANT.cuisines, ['moroccan', 'cafe']);
 assert.equal(data.RESTAURANT.slug, 'cafe-atlas');
 assert.equal(menuModule.validateMenu(seedDoc()).ok, true,
  JSON.stringify(menuModule.validateMenu(seedDoc()).errors));
 const card = discovery.cardFrom({ profileId: 'demo', doc: seedDoc(), lang: 'en', nowMs: LUNCH });
 assert.deepEqual(card.cuisines, ['moroccan', 'cafe']);
 assert.equal(card.slug, 'cafe-atlas');
});

test('menu validation: cuisines subset, slug pattern, focalHero, https photos', () => {
 const badCuisine = seedDoc();
 badCuisine.restaurant.cuisines = ['moroccan', 'martian'];
 assert.match(menuModule.validateMenu(badCuisine).errors.join(' '), /unknown cuisine "martian"/);
 const dupCuisine = seedDoc();
 dupCuisine.restaurant.cuisines = ['cafe', 'cafe'];
 assert.match(menuModule.validateMenu(dupCuisine).errors.join(' '), /duplicate cuisine/);
 const notArray = seedDoc();
 notArray.restaurant.cuisines = 'moroccan';
 assert.match(menuModule.validateMenu(notArray).errors.join(' '), /cuisines: must be an array/);
 const noCuisines = seedDoc();
 delete noCuisines.restaurant.cuisines;
 delete noCuisines.restaurant.slug;
 assert.equal(menuModule.validateMenu(noCuisines).ok, true, 'both fields are optional');

 for (const slug of ['Cafe-Atlas', 'cafe--atlas', '-cafe', 'cafe-', 'cafe atlas', 'cafe_atlas', 'a'.repeat(65)]) {
  const bad = seedDoc();
  bad.restaurant.slug = slug;
  assert.match(menuModule.validateMenu(bad).errors.join(' '), /restaurant\.slug/, slug + ' refused');
 }
 const goodSlug = seedDoc();
 goodSlug.restaurant.slug = 'dar-zitoun-2';
 assert.equal(menuModule.validateMenu(goodSlug).ok, true);

 const badFocalHero = seedDoc();
 badFocalHero.items[0].focalHero = { x: 0.5, y: 1.5 };
 assert.match(menuModule.validateMenu(badFocalHero).errors.join(' '), /focalHero/);
 const badRestaurantFocal = seedDoc();
 badRestaurantFocal.restaurant.focalHero = { x: 'left', y: 0.5 };
 assert.match(menuModule.validateMenu(badRestaurantFocal).errors.join(' '), /restaurant\.focalHero/);

 const httpsUrl = seedDoc();
 httpsUrl.items[0].photoUrl = 'https://cdn.example.com/dishes/msemen.webp';
 assert.equal(menuModule.validateMenu(httpsUrl).ok, true, 'object-storage photoUrl is allowed');
 const httpsPhoto = seedDoc();
 delete httpsPhoto.items[0].photoUrl;
 httpsPhoto.items[0].photo = 'https://cdn.example.com/dishes/msemen.jpg?width=800';
 assert.equal(menuModule.validateMenu(httpsPhoto).ok, true, 'an https URL in photo is read, not refused');
 const httpUrl = seedDoc();
 httpUrl.items[0].photoUrl = 'http://cdn.example.com/dishes/msemen.webp';
 assert.match(menuModule.validateMenu(httpUrl).errors.join(' '), /photoUrl/);
 const scriptUrl = seedDoc();
 scriptUrl.items[0].photo = 'javascript:alert(1)';
 assert.equal(menuModule.validateMenu(scriptUrl).ok, false);
});

test('migrate clears a ghost hero and sanitizes cuisines only when present', () => {
 const ghost = seedDoc();
 ghost.restaurant.heroItemId = 'deleted-dish';
 assert.equal(menuModule.validateMenu(ghost).ok, false, 'validation still names the ghost');
 const migrated = menuModule.migrate(ghost);
 assert.equal(migrated.restaurant.heroItemId, '', 'migration clears it instead of poisoning the menu');
 assert.equal(menuModule.validateMenu(migrated).ok, true, JSON.stringify(menuModule.validateMenu(migrated).errors));

 const realHero = seedDoc();
 realHero.restaurant.heroItemId = 'tagine';
 assert.equal(menuModule.migrate(realHero).restaurant.heroItemId, 'tagine', 'a real hero survives');

 const absent = seedDoc();
 delete absent.restaurant.cuisines;
 delete absent.restaurant.heroItemId;
 const migratedAbsent = menuModule.migrate(absent);
 assert.equal('cuisines' in migratedAbsent.restaurant, false, 'absent stays absent');
 assert.equal('heroItemId' in migratedAbsent.restaurant, false);

 const invalid = seedDoc();
 invalid.restaurant.cuisines = ['moroccan', 'martian', 'moroccan', 7];
 assert.deepEqual(menuModule.migrate(invalid).restaurant.cuisines, ['moroccan']);
 const notArray = seedDoc();
 notArray.restaurant.cuisines = 'moroccan';
 assert.deepEqual(menuModule.migrate(notArray).restaurant.cuisines, []);
});

test('regression: inbox reads local service shape {atMs,state}', () => {
  const inbox = require('../js/inbox.js');
  const built = inbox.build({ service: [{ id: 's1', kind: 'waiter', table: '7', atMs: 5000, state: 'acknowledged', acknowledgedAtMs: 6000 }], nowMs: 7000 });
  assert.equal(built.items[0].atMs, 5000);
  assert.equal(built.items[0].status, 'acknowledged');
  assert.equal(built.items[0].updatedAtMs, 6000);
});
