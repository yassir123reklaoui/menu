// Round 11: discovery home, photo pipeline, unified inbox, motion guards, and
// the regressions the round-10 review fixed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const discovery = require('../js/discovery.js');
const photos = require('../js/photos.js');
const inbox = require('../js/inbox.js');
const menuModule = require('../js/menu.js');
const data = require('../js/data.js');
const i18n = require('../js/i18n.js');

const html = read('index.html');
const adminHtml = read('admin.html');
const app = read('js/app.js');
const admin = read('js/admin.js');
const css = read('styles.css');

function doc(overrides) {
 const base = {
  schemaVersion: 1,
  restaurant: {
   id: 'demo', name: { en: 'Café Atlas', ar: 'مقهى الأطلس' }, currency: 'MAD', timezone: 'Africa/Casablanca',
   city: 'Tétouan', country: 'MA', lat: 35.5785, lng: -5.3684, whatsapp: '212600000000',
   hours: { mon: [['11:30', '23:00']], tue: [['11:30', '23:00']], wed: [['11:30', '23:00']],
    thu: [['11:30', '23:00']], fri: [['11:30', '23:00']], sat: [['11:30', '23:00']], sun: [['11:30', '23:00']] },
  },
  categories: [{ id: 'mains', name: { en: 'Mains' }, sort: 1 }],
  items: [
   { id: 'tagine', categoryId: 'mains', name: { en: 'Chicken Tagine' }, desc: { en: 'Lemon' }, priceMinor: 6500, available: true, special: true, photo: 'photos/dish-tagine.webp' },
   { id: 'tea', categoryId: 'mains', name: { en: 'Mint Tea' }, priceMinor: 1800, available: true },
   { id: 'gone', categoryId: 'mains', name: { en: 'Sold Out' }, priceMinor: 900, available: false },
  ],
 };
 return { ...base, ...(overrides || {}) };
}
const LUNCH = Date.UTC(2026, 11, 18, 12, 30); // 13:30 in Casablanca (UTC+1)

// ------------------------------------------------------------------ discovery
test('a restaurant card is built from its own document, with nothing invented', () => {
 const card = discovery.cardFrom({ profileId: 'p1', doc: doc(), lang: 'en', nowMs: LUNCH });
 assert.equal(card.name, 'Café Atlas');
 assert.equal(card.city, 'Tétouan');
 assert.equal(card.photo, 'photos/dish-tagine.webp', 'the hero dish photo becomes the card photo');
 assert.equal(card.dishCount, 2, 'an unavailable dish is not counted');
 assert.equal(card.priceFromMinor, 1800, 'the lowest available price');
 assert.equal(card.open, true, 'the hours say open at 13:30');
 assert.equal(card.rating, null, 'no feedback means no rating, never a default');
 assert.equal(card.distanceKm, null, 'a card has no distance until an origin is known');
 assert.equal(discovery.cardFrom({ profileId: 'p2', doc: doc({ restaurant: { ...doc().restaurant, name: { en: 'B' }, hours: { mon: [['11:30', '23:00']], fri: [] } } }), lang: 'en', nowMs: LUNCH }).open, false,
  'a Friday with no ranges is closed');
});

test('the rating is the average of real saved feedback only', () => {
 assert.equal(discovery.ratingOf([]), null);
 assert.equal(discovery.ratingOf([{ stars: 5 }, { stars: 4 }, { stars: 3 }]).average, 4);
 assert.equal(discovery.ratingOf([{ stars: 5 }, { stars: 4 }, { stars: 3 }]).count, 3);
 assert.equal(discovery.ratingOf([{ stars: 9 }, { stars: 0 }, { stars: 'x' }]), null, 'impossible stars are ignored');
 const card = discovery.cardFrom({ profileId: 'p1', doc: doc(), lang: 'en', nowMs: LUNCH, feedback: [{ stars: 5 }, { stars: 5 }, { stars: 4 }] });
 assert.equal(card.rating.average, 4.7);
 assert.equal(card.rating.count, 3);
});

test('search and city filter fold case and accents, in any language', () => {
 const cards = [
  discovery.cardFrom({ profileId: 'p1', doc: doc(), lang: 'en', nowMs: LUNCH }),
  discovery.cardFrom({ profileId: 'p2', lang: 'en', nowMs: LUNCH, doc: doc({ restaurant: { ...doc().restaurant, name: { en: 'Dar Zitoun' }, city: 'Tangier', lat: 35.7595, lng: -5.8340 } }) }),
 ];
 assert.equal(discovery.filter(cards, { city: 'tetouan' }).length, 1);
 assert.equal(discovery.filter(cards, { city: 'TÉTOUAN' }).length, 1);
 assert.equal(discovery.filter(cards, { query: 'atlas' }).length, 1);
 assert.equal(discovery.filter(cards, { query: 'الأطلس' }).length, 1, 'Arabic search finds the restaurant');
 assert.equal(discovery.filter(cards, { query: 'tang' }).length, 1, 'the city is searchable');
 assert.equal(discovery.filter(cards, {}).length, 2);
 assert.deepEqual(discovery.cities(cards), ['Tangier', 'Tétouan']);
});

test('near-me sorts by real distance and puts a card with no point last', () => {
 const cards = [
  discovery.cardFrom({ profileId: 'far', lang: 'en', nowMs: LUNCH, doc: doc({ restaurant: { ...doc().restaurant, name: { en: 'Casa' }, lat: 33.5731, lng: -7.5898 } }) }),
  discovery.cardFrom({ profileId: 'near', doc: doc(), lang: 'en', nowMs: LUNCH }),
  discovery.cardFrom({ profileId: 'nopoint', lang: 'en', nowMs: LUNCH, doc: doc({ restaurant: { ...doc().restaurant, name: { en: 'Nowhere' }, lat: undefined, lng: undefined } }) }),
 ];
 const sorted = discovery.sort(cards, { mode: 'near', origin: { lat: 35.5785, lng: -5.3684 } });
 assert.deepEqual(sorted.map((card) => card.profileId), ['near', 'far', 'nopoint']);
 assert.ok(sorted[0].distanceKm < 0.5);
 assert.ok(sorted[1].distanceKm > 250, 'Casablanca is a real distance away');
 assert.equal(sorted[2].distanceKm, null, 'no point is not zero km');
 const fallback = discovery.nearMe(cards, {});
 assert.equal(fallback.ok, false);
 assert.equal(fallback.reason, 'no-origin');
 assert.equal(fallback.cards.length, 3, 'the list survives without a fix');
 assert.deepEqual(fallback.cards.map((card) => card.profileId), ['near', 'far', 'nopoint'], 'name order: Café Atlas, Casa, Nowhere');
});

test('sorting by rating and by name is stable and never invents a rating', () => {
 const a = discovery.cardFrom({ profileId: 'a', lang: 'en', nowMs: LUNCH, feedback: [{ stars: 3 }], doc: doc({ restaurant: { ...doc().restaurant, name: { en: 'Alpha' } } }) });
 const b = discovery.cardFrom({ profileId: 'b', lang: 'en', nowMs: LUNCH, feedback: [{ stars: 5 }], doc: doc({ restaurant: { ...doc().restaurant, name: { en: 'Beta' } } }) });
 const c = discovery.cardFrom({ profileId: 'c', lang: 'en', nowMs: LUNCH, doc: doc({ restaurant: { ...doc().restaurant, name: { en: 'Charlie' } } }) });
 assert.deepEqual(discovery.sort([a, b, c], { mode: 'rating' }).map((card) => card.profileId), ['b', 'a', 'c'],
  'rated first, unrated last');
 assert.deepEqual(discovery.sort([c, b, a], { mode: 'name' }).map((card) => card.profileId), ['a', 'b', 'c']);
});

test('the view model carries the counts the header needs', () => {
 const cards = [
  discovery.cardFrom({ profileId: 'p1', doc: doc(), lang: 'en', nowMs: LUNCH }),
  discovery.cardFrom({ profileId: 'p2', lang: 'en', nowMs: LUNCH, doc: doc({ restaurant: { ...doc().restaurant, name: { en: 'Dar Zitoun' }, city: 'Tangier' } }) }),
 ];
 const view = discovery.view({ cards, query: 'atlas', city: '', origin: { lat: 35.5, lng: -5.4 } });
 assert.equal(view.total, 2);
 assert.equal(view.shown, 1);
 assert.equal(view.mode, 'near');
 assert.equal(view.nearMe.ok, true);
 assert.deepEqual(discovery.view({ cards, origin: null }).mode, 'name', 'no fix means name order, honestly');
});

test('discovery falls back to the seed document when no profile is readable', () => {
 const cards = discovery.restaurants({ profiles: [], docs: {}, seed: { profileId: 'demo', doc: doc() }, lang: 'en', nowMs: LUNCH });
 assert.equal(cards.length, 1);
 assert.equal(cards[0].profileId, 'demo');
});

// -------------------------------------------------------------------- photos
test('the bundled set suggests a photo by dish name, category and language', () => {
 const tagine = photos.suggestionsFor({ id: 'tagine', categoryId: 'mains', name: { en: 'Chicken Tagine', ar: 'طاجين الدجاج' } });
 assert.equal(tagine[0].id, 'tagine');
 assert.ok(tagine[0].prompt.length > 10, 'every bundled photo carries its prompt');
 const tea = photos.suggestionsFor({ id: 'tea', categoryId: 'drinks', name: { en: 'Mint Tea' } });
 assert.ok(tea.some((entry) => entry.id === 'mint-tea'));
 assert.equal(photos.suggestionsFor({ id: 'zzz', categoryId: 'zzz', name: { en: 'Unknown' } }).length, 0);
});

test('a focal point is two fractions in range, and the CSS keeps it visible', () => {
 assert.equal(photos.validFocal({ x: 0.5, y: 0.5 }), true);
 assert.equal(photos.validFocal({ x: 1.2, y: 0.5 }), false);
 assert.equal(photos.validFocal({ x: '0.5', y: 0.5 }), false);
 assert.equal(photos.validFocal(null), false);
 assert.deepEqual(photos.focalOf({}), { x: 0.5, y: 0.5 }, 'absent means centred');
 assert.equal(photos.objectPosition({ x: 0.25, y: 0.75 }), '25% 75%');
 assert.equal(photos.objectPosition({ x: 5, y: 0.5 }), '50% 50%', 'an impossible point falls back to centred');
 const box = photos.cropBox({ x: 0.5, y: 0.5 }, 4 / 3, 1);
 assert.equal(box.width, 0.75);
 assert.equal(box.height, 1);
 assert.equal(box.x, 0.125);
 assert.equal(box.y, 0);
});

test('alt text falls back to the dish name, and the gaps are named', () => {
 const item = { id: 'tagine', name: { en: 'Chicken Tagine', ar: 'طاجين الدجاج' }, photo: 'photos/dish-tagine.webp' };
 assert.equal(photos.altFor(item, 'ar'), 'طاجين الدجاج');
 assert.equal(photos.altFor({ ...item, alt: { en: 'A tagine of chicken and olives' } }, 'en'), 'A tagine of chicken and olives');
 const gaps = photos.altGaps([item, { id: 'tea', name: { en: 'Tea' } }], ['en', 'ar']);
 assert.equal(gaps.length, 2, 'one item has a photo and two languages');
 assert.deepEqual(gaps.map((gap) => gap.locale), ['en', 'ar']);
 const parity = photos.altParity([{ ...item, alt: { en: 'A', ar: 'ب' } }], ['en', 'ar']);
 assert.equal(parity.complete, true);
 assert.equal(photos.altParity([item], ['en']).complete, false);
});

test('the hero picker accepts a real dish and refuses a ghost', () => {
 const doc = { items: [{ id: 'tagine', photo: 'x' }, { id: 'tea', photo: 'y' }], restaurant: { name: { en: 'C' } } };
 const set = photos.setHero(doc, 'tea');
 assert.equal(set.ok, true);
 assert.equal(set.menu.restaurant.heroItemId, 'tea');
 assert.equal(photos.setHero(doc, 'nope').ok, false);
 const cleared = photos.setHero(doc, '');
 assert.equal(cleared.menu.restaurant.heroItemId, '');
 assert.equal(photos.heroCandidates([{ id: 'a', photo: 'x' }, { id: 'b', photo: 'y', special: true }, { id: 'c' }])[0].id, 'b',
  'the special leads the hero suggestions');
});

test('applying a photo validates its pieces', () => {
 const item = { id: 'tagine', name: { en: 'Tagine' } };
 const good = photos.applyPhoto(item, { src: 'photos/dish-tagine.webp', focal: { x: 0.4, y: 0.6 }, alt: { en: 'A tagine' } });
 assert.equal(good.ok, true);
 assert.equal(good.item.photoUrl, 'photos/dish-tagine.webp'); assert.equal(good.item.photo, undefined);
 assert.deepEqual(good.item.focal, { x: 0.4, y: 0.6 });
 assert.equal(good.item.alt.en, 'A tagine');
 assert.equal(photos.applyPhoto(item, { focal: { x: 2, y: 0 } }).ok, false);
 assert.equal(photos.applyPhoto(item, { src: 'javascript:alert(1)' }).ok, false, 'no script URLs');
 const cleared = photos.applyPhoto(good.item, { src: '' });
 assert.equal(cleared.item.photo, undefined);
});

test('the menu document refuses a bad focal point and a hero that names no dish', () => {
 const good = { schemaVersion: 1, restaurant: JSON.parse(JSON.stringify(data.RESTAURANT)),
  categories: JSON.parse(JSON.stringify(data.CATEGORIES)), items: JSON.parse(JSON.stringify(data.ITEMS)), ingredients: [] };
 assert.equal(menuModule.validateMenu(good).ok, true, JSON.stringify(menuModule.validateMenu(good).errors));
 const badFocal = JSON.parse(JSON.stringify(good));
 badFocal.items[0].focal = { x: 1.4, y: 0.5 };
 assert.equal(menuModule.validateMenu(badFocal).ok, false);
 assert.match(menuModule.validateMenu(badFocal).errors.join(' '), /focal/);
 const badHero = JSON.parse(JSON.stringify(good));
 badHero.restaurant.heroItemId = 'ghost';
 assert.match(menuModule.validateMenu(badHero).errors.join(' '), /heroItemId/);
 const badPoint = JSON.parse(JSON.stringify(good));
 badPoint.restaurant.lat = 120;
 assert.match(menuModule.validateMenu(badPoint).errors.join(' '), /restaurant.lat/);
 const halfPoint = JSON.parse(JSON.stringify(good));
 delete halfPoint.restaurant.lng;
 assert.match(menuModule.validateMenu(halfPoint).errors.join(' '), /both coordinates/);
});

// --------------------------------------------------------------------- inbox
function orderAt(id, atMs, extra) {
 return { id, atMs, table: '4', currency: 'MAD', totalMinor: 6500, lines: [{ itemId: 'tagine', name: 'Chicken Tagine', qty: 2, unitMinor: 3250, lineMinor: 6500 }],
  statusHistory: [{ status: 'new', atMs }], ...(extra || {}) };
}
const DAYPARTS = [{ id: 'lunch', name: { en: 'Lunch' }, days: 'all', from: '11:00', to: '16:00' }];

test('the inbox merges orders, bookings and service newest first', () => {
 const built = inbox.build({
  orders: [orderAt('o1', LUNCH)],
  bookings: [{ id: 'b1', createdAtMs: LUNCH + 60000, atMs: LUNCH + 3600000, party: 3, name: 'Sara', phone: '1', status: 'pending' }],
  service: [{ id: 's1', createdAtMs: LUNCH + 120000, table: '7', kind: 'bill', status: 'waiting' }],
  tz: 'Africa/Casablanca',
 });
 assert.deepEqual(built.items.map((item) => item.id), ['service:s1', 'booking:b1', 'order:o1']);
 assert.equal(built.items[0].title, 'Table 7');
 assert.equal(built.items[1].subtitle.indexOf('3'), 0, 'the party size leads the booking line');
 assert.equal(built.items[2].subtitle, '2× Chicken Tagine');
 assert.equal(built.items[2].status, 'new');
 assert.deepEqual(built.counts, { all: 3, unread: 3, order: 1, booking: 1, service: 1 });
});

test('a status change re-opens an item the owner had already seen', () => {
 const built = inbox.build({ orders: [orderAt('o1', LUNCH)], tz: 'Africa/Casablanca' });
 const seen = inbox.markSeen(built.items, {}, LUNCH + 1000);
 assert.equal(inbox.build({ orders: [orderAt('o1', LUNCH)], tz: 'Africa/Casablanca', seen }).counts.unread, 0);
 const moved = orderAt('o1', LUNCH, { statusHistory: [{ status: 'new', atMs: LUNCH }, { status: 'ready', atMs: LUNCH + 5000 }] });
 const after = inbox.build({ orders: [moved], tz: 'Africa/Casablanca', seen });
 assert.equal(after.items[0].status, 'ready');
 assert.equal(after.counts.unread, 1, 'a status move after the marker re-opens the item');
 const reread = inbox.markSeen(after.items, seen, LUNCH + 6000);
 assert.equal(inbox.build({ orders: [moved], tz: 'Africa/Casablanca', seen: reread }).counts.unread, 0);
 const older = inbox.build({ orders: [orderAt('o1', LUNCH + 9000)], tz: 'Africa/Casablanca', seen: reread });
 assert.equal(older.counts.unread, 1, 'a newer record with the same id is unread again');
});

test('the inbox filters by kind, unread and daypart', () => {
 const built = inbox.build({
  orders: [orderAt('o1', LUNCH), orderAt('o2', Date.UTC(2026, 11, 18, 20, 0))],
  service: [{ id: 's1', createdAtMs: LUNCH, table: '7', kind: 'waiter', status: 'waiting' }],
  dayparts: DAYPARTS, tz: 'Africa/Casablanca',
 });
 assert.equal(built.items.find((item) => item.id === 'order:o1').daypart.name, 'Lunch');
 assert.equal(built.items.find((item) => item.id === 'order:o2').daypart, null, 'the evening order is outside the window');
 assert.equal(inbox.filter(built.items, { kind: 'order' }).length, 2);
 assert.equal(inbox.filter(built.items, { kind: 'service' }).length, 1);
 assert.equal(inbox.filter(built.items, { daypartId: 'lunch' }).length, 2);
 const seen = inbox.markSeen(built.items, {}, Date.UTC(2026, 11, 19, 0, 0));
 const mixed = inbox.build({
  orders: [orderAt('o1', LUNCH), orderAt('o2', Date.UTC(2026, 11, 18, 20, 0))],
  service: [{ id: 's1', createdAtMs: LUNCH, table: '7', kind: 'waiter', status: 'waiting' }],
  dayparts: DAYPARTS, tz: 'Africa/Casablanca', seen,
 });
 assert.equal(inbox.filter(mixed.items, { unreadOnly: true }).length, 0, 'everything was marked read');
 const moved = orderAt('o1', LUNCH, { statusHistory: [{ status: 'new', atMs: LUNCH }, { status: 'ready', atMs: Date.UTC(2026, 11, 19, 1, 0) }] });
 const reopened = inbox.build({ orders: [moved], tz: 'Africa/Casablanca', seen });
 assert.equal(inbox.unreadCount(reopened.items), 1, 'a status move re-opens the item');
});

test('records from another menu profile stay out of this inbox', () => {
 const built = inbox.build({
  orders: [orderAt('o1', LUNCH, { profileId: 'other' }), orderAt('o2', LUNCH, { profileId: 'mine' })],
  profileId: 'mine', tz: 'Africa/Casablanca',
 });
 assert.equal(built.items.length, 1);
 assert.equal(built.items[0].id, 'order:o2');
});

// ------------------------------------------------------- guest wiring & motion
test('the guest page carries the discovery home and the photo pipeline', () => {
 for (const id of ['discovery', 'discovery-title', 'restaurant-search', 'near-me-btn', 'city-chips', 'restaurant-list', 'restaurant-empty', 'home-btn']) {
  assert.ok(html.includes('id="' + id + '"'), 'index.html has #' + id);
 }
 assert.ok(html.indexOf('js/discovery.js') < html.indexOf('js/app.js'));
 assert.ok(html.indexOf('js/photos.js') < html.indexOf('js/app.js'));
 // menu.js validates photo fields through MenuPhotos at load time, so the
 // module has to be on the page before it (a late tag left the console and the
 // guest menu throwing "Cannot read properties of undefined (reading
 // 'problems')" — caught in the browser, now guarded here).
 assert.ok(html.indexOf('js/photos.js') < html.indexOf('js/menu.js'), 'photos loads before menu on the guest page');
 assert.ok(adminHtml.indexOf('js/photos.js') < adminHtml.indexOf('js/menu.js'), 'photos loads before menu in the console');
 assert.ok(adminHtml.indexOf('js/inbox.js') < adminHtml.indexOf('js/admin.js'));
 assert.match(app, /function renderDiscovery\(\)/);
 // The active profile's document is live in memory; reading it from storage
 // would hide the first restaurant until its first edit (found in a 390px
 // screenshot: two profiles, one card).
 assert.match(app, /const doc = profile\.id === active\n    \? menu/);
 assert.match(app, /MenuDiscovery\.view\(/);
 assert.match(app, /const geo = navigator\.geolocation;/);
 assert.match(app, /geo\.getCurrentPosition\(/);
 assert.match(app, /homeNotice = error && error\.code === 1 \? 'nearDenied' : 'nearFailed'/);
 assert.match(app, /MenuPhotos\.altFor\(item, lang\)/);
 assert.match(app, /MenuPhotos\.objectPosition\(item\.focal\)/);
 assert.match(app, /heroItemId/);
});

test('every new guest string exists in EN, AR, FR and ES', () => {
 const keys = ['homeTitle', 'homeSubtitle', 'searchRestaurants', 'nearMe', 'nearDenied', 'nearFailed',
  'nearUnavailable', 'cityFilter', 'allCities', 'seeMenu', 'distanceNear', 'distanceKm', 'priceFrom',
  'ratingCount', 'restaurantsEmpty', 'restaurantsNoMatch', 'restaurantUnavailable'];
 for (const key of keys) {
  for (const lang of i18n.LOCALES) {
   assert.ok(i18n.STRINGS[lang][key], lang + ' has ' + key);
   assert.notEqual(i18n.t(lang, key), key);
  }
  assert.notEqual(i18n.t('ar', key), i18n.t('en', key), key + ' is translated to Arabic');
 }
 assert.match(i18n.t('en', 'distanceKm', { km: '4.2' }), /4\.2/);
 assert.match(i18n.t('en', 'priceFrom', { price: 'MAD 18.00' }), /MAD/);
});

test('motion is a decoration: reduced motion skips the flight and the skeleton shimmer', () => {
 const flight = app.slice(app.indexOf('function flyToCart(source)'), app.indexOf('function ripple('));
 assert.match(flight, /if \(reducedMotion\(\) \|\| !source\) return;/, 'the flight exits before drawing');
 assert.match(flight, /requestAnimationFrame/);
 assert.match(app, /if \(reducedMotion\(\)\) settle\(\);/);
 assert.match(app, /homeLoading/);
 // 31.0: one universal reduced-motion guard covers skeleton pulse, hero
 // word reveal and the special-card shimmer alike.
 const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
 assert.match(reduced, /\*,\*::before,\*::after\{animation:none !important;transition:none !important\}/);
 assert.match(reduced, /\.reveal,\.rb-word\{opacity:1;transform:none\}/);
 assert.match(css, /@keyframes shimmer/);
 assert.match(css, /@keyframes pulse/);
 assert.match(css, /\.fly-dot\{position:fixed/);
});

test('print shows every card, revealed or not', () => {
 const print = css.slice(css.indexOf('.reveal,.rb-word{opacity:1 !important'));
 const printBlock = css.slice(css.lastIndexOf('@media print{', css.indexOf('.reveal,.rb-word{opacity:1 !important')));
 assert.match(print, /\.reveal,\.rb-word\{opacity:1 !important;transform:none !important\}/);
 assert.ok(printBlock.length > 0, 'the rule lives inside a print block');
});

test('the console carries the inbox and the photo studio', () => {
 assert.ok(adminHtml.includes('data-panel="inbox"'));
 assert.ok(adminHtml.includes('id="panel-inbox"'));
 assert.ok(adminHtml.indexOf('js/inbox.js') < adminHtml.indexOf('js/admin.js'));
 assert.ok(adminHtml.indexOf('js/photos.js') < adminHtml.indexOf('js/admin.js'));
 assert.match(admin, /function renderInbox\(\)/);
 assert.match(admin, /MenuInbox\.build\(/);
 assert.match(admin, /function renderLocation\(\)/);
 assert.match(admin, /MenuPhotos\.BUNDLED/);
 assert.match(admin, /function renderPhoto\(item\)/);
 assert.match(admin, /admin\.photo\.hero/);
 assert.match(admin, /admin\.location\.useMine/);
});

// --------------------------------------------- the round-10 review regressions
test('regression: a returning guest with a saved cart still gets a page', () => {
 // The declarations must be ordered: loadCart reads the menu, and the daypart
 // view is built from it. Round 10 built the cart before the view existed,
 // which threw a TDZ ReferenceError and left the page blank on every reload
 // with a stored cart.
 const viewAt = app.indexOf('let view = { daypart: null');
 const cartAt = app.indexOf('let cart = loadCart();');
 assert.ok(viewAt > 0 && cartAt > 0);
 assert.ok(viewAt < cartAt, 'the daypart view is declared before the cart is loaded');
 const loadCart = app.slice(app.indexOf('function loadCart()'), app.indexOf('function saveCart()'));
 assert.doesNotMatch(loadCart, /itemsById\(\)/, 'loadCart reads the document, not the view');
 assert.match(loadCart, /for \(const item of menu\.items \|\| \[\]\)/);
});

test('regression: the theme button label follows the language', () => {
 assert.match(app, /function renderAll\(\) \{\n  applyTheme\(MenuStore\.load\('theme', ''\)\);/,
  'renderAll re-applies the theme so the label is translated');
 assert.match(app, /meta\[name="theme-color"\]/);
 assert.match(app, /themeLight' : 'themeDark'/);
});

test('regression: counts read as words, not "1 orders"', () => {
 assert.match(admin, /function plural\(n, one, many\)/);
 assert.match(admin, /orderCount\(strip\.todayCount\)/);
 // Round 21 routes the count through orderCount(), which pluralises the
 // translated noun, so English still reads "1 order" and Arabic reads "1 طلب".
 assert.match(admin, /function orderCount\(n\) \{/);
 assert.match(admin, /plural\(n, TX\('admin\.r21\.orderOne', 'order'\), TX\('admin\.r21\.orderMany', 'orders'\)\)/);
 assert.match(admin, /orderCount\(sum\.today\.count\)/);
 assert.match(admin, /orderCount\(log\.orders\.length\)/);
});

test('regression: shrinking the split clamps a line to the last person', () => {
 const block = app.slice(app.indexOf('function renderSplit('), app.indexOf('function scrollToId('));
 assert.match(block, /if \(!Number\.isInteger\(assign\[key\]\) \|\| assign\[key\] > people\) assign\[key\] = people;/);
});
