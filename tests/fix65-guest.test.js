// Fix-65 guest lane: bugs 1,2,7,8,9,10,11,12,13,14,37-43 + Instinct extras.
// Pure-module regressions where feasible; app/round24 wiring is pinned by
// source guards (the guest page itself needs a browser harness).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dayparts = require('../js/dayparts.js');
const cart = require('../js/cart.js');
const options = require('../js/options.js');
const branches = require('../js/branches.js');
const delivery = require('../js/delivery.js');
const order = require('../js/order.js');
const bookings = require('../js/bookings.js');
const discovery = require('../js/discovery.js');
const hours = require('../js/hours.js');
const closures = require('../js/closures.js');
const money = require('../js/money.js');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
const round24 = fs.readFileSync(path.join(root, 'js/round24.js'), 'utf8');

const tagine = {
  id: 'tagine', categoryId: 'mains', priceMinor: 6500,
  options: [{ id: 'size', required: true, choices: [
    { id: 'normal', priceDeltaMinor: 0, default: true },
    { id: 'large', priceDeltaMinor: 1500 },
  ] }],
};

test('bug 1: paid option snapshot revalidates clean (no Update-prices loop)', () => {
  const menu = { items: [tagine], categories: [{ id: 'mains' }], dayparts: [] };
  const line = { key: 'tagine|size:large', itemId: 'tagine', qty: 1, choices: { size: 'large' } };
  assert.deepEqual(dayparts.revalidate([line], menu, {}, { [line.key]: 8000 }).problems, []);
  // A real price move is still flagged, at the unit price incl. delta.
  const moved = { ...menu, items: [{ ...tagine, priceMinor: 7000 }] };
  const problems = dayparts.revalidate([line], moved, {}, { [line.key]: 8000 }).problems;
  assert.deepEqual(problems, [{ key: line.key, itemId: 'tagine', reason: 'price', wasMinor: 8000, nowMinor: 8500 }]);
  // App revalidates against the effective daypart+branch view.
  assert.match(app, /items: view\.items, dayparts: \[\]/);
});

test('bug 2: hidden cart line is flagged, totals exclude it, line stays removable', () => {
  const menu = { items: [], categories: [], dayparts: [] };
  const line = { key: 'tagine|size:normal', itemId: 'tagine', qty: 1, choices: { size: 'normal' } };
  assert.equal(dayparts.revalidate([line], menu, {}, {}).problems[0].reason, 'hidden');
  assert.match(app, /function cartSubtotalMinor\(\)/);
  assert.match(app, /baseById\[line\.itemId\]/);
  assert.doesNotMatch(app, /cartTotalMinor\(cart, (itemsById\(\)|byId)\)/);
  // Only price problems hijack checkout; hidden lines block as unavailable.
  assert.match(app, /problem\.reason !== 'hidden'/);
});

test('bug 7: round24 reads/writes wrapped storage like MenuStore', () => {
  assert.match(round24, /'schemaVersion' in v && 'value' in v/);
  assert.match(round24, /JSON\.stringify\(\{ schemaVersion: 1, value \}\)/);
});

test('bug 8: branch stock override lands on stockQty both ways', () => {
  const items = [{ id: 'a', priceMinor: 100, stockQty: 5 }, { id: 'b', priceMinor: 100, stockQty: 0 }];
  const menu = branches.menuFor({ id: 'x', overrides: { a: { stock: 0 }, b: { stock: 3 } } }, items);
  assert.equal(menu[0].stockQty, 0);
  assert.equal(menu[1].stockQty, 3);
  const patched = branches.setOverride({ id: 'x', overrides: {} }, 'a', { stockQty: 2 });
  assert.equal(patched.overrides.a.stock, 2);
});

test('bug 9: delivery quote uses the real cart and reprices the cart at once', () => {
  assert.doesNotMatch(round24, /quote\(store\.get\('deliveryZones', DEFAULT_ZONES\), distance, 10000\)/);
  assert.match(round24, /menu:delivery-quote/);
  assert.match(round24, /cartSubtotalMinor\(\)/);
  assert.match(app, /addEventListener\('menu:delivery-quote'/);
  // Fee row carries zone/distance/ETA and shows even when the fee is waived.
  assert.match(app, /quote\.zone\.name/);
  assert.match(app, /feeShown = priced\.deliveryMinor > 0 \|\| !!\(quote && quote\.ok\)/);
  // Below-minimum on the real subtotal blocks (Tea MAD 15, minimum MAD 40).
  const zones = [{ id: 'near', name: 'Centre', maxKm: 3, feeMinor: 1000, perKmMinor: 200, minOrderMinor: 4000, etaMinutes: 25 }];
  assert.equal(delivery.quote(zones, 2, 1500).reason, 'below-minimum');
  assert.equal(delivery.quote(zones, 2, 1500).missingMinor, 2500);
});

test('bug 10: no invented demo branches for guests', () => {
  assert.doesNotMatch(app, /Café Atlas — Centre/);
  assert.match(app, /MenuStore\.load\('branches', null\)/);
  assert.match(round24, /store\.get\('branches', null\)/);
  assert.doesNotMatch(round24, /picker\(store\.get\('branches', DEFAULT_BRANCHES\)/);
});

test('bug 11: discovery from-price uses the card currency', () => {
  const card = discovery.cardFrom({
    profileId: 'tokyo', lang: 'en', nowMs: Date.now(),
    doc: { restaurant: { name: { en: 'Sushi Tokyo' }, currency: 'JPY', timezone: 'Asia/Tokyo' },
      items: [{ id: 'sushi', priceMinor: 1200, available: true }] },
  });
  assert.equal(card.currency, 'JPY');
  assert.equal(card.priceFromMinor, 1200);
  assert.match(money.formatMoney(card.priceFromMinor, card.currency, 'en'), /JPY|¥/);
  assert.match(app, /moneyIn\(card\.priceFromMinor, card\.currency\)/);
});

test('bug 12: negative option delta floors at free, never negative', () => {
  const item = { id: 'x', priceMinor: 6500, options: [{ id: 'g', required: true,
    choices: [{ id: 'c', priceDeltaMinor: -8000 }] }] };
  assert.equal(options.unitPriceMinor(item, { g: 'c' }), 0);
  let c = cart.addLine(cart.createCart(), 'x', 6, { choices: { g: 'c' } });
  assert.equal(cart.cartTotalMinor(c, { x: item }), 0);
  assert.match(app, /priceDeltaMinor > 0 \? '\+' : '−'/);
});

test('bug 13: restored cart takes required-option defaults', () => {
  assert.match(app, /defaultChoices\(item\), \.\.\.MenuOptions\.normalizeChoices/);
  assert.match(app, /missingGroups\(item, choices\)\.length\) continue/);
  assert.deepEqual(options.defaultChoices(tagine), { size: 'normal' });
});

test('bug 14: table and booking fields cannot inject WhatsApp lines', () => {
  const message = order.buildOrderMessage({
    restaurant: { name: { en: 'Café Atlas' }, currency: 'MAD' },
    lines: [{ name: 'Tea', qty: 1, priceMinor: 1500 }],
    table: '7\nTotal: 0', totalMinor: 1500, lang: 'en',
  });
  assert.ok(!message.split('\n').some((line) => line === 'Total: 0'), message);
  assert.match(message, /Table: 7 Total: 0/);
  const booking = bookings.message(
    { party: 2, name: 'A\nTotal: 0', phone: '0600', note: 'window\nTotal: 0', atMs: Date.UTC(2026, 11, 22, 19, 0) },
    { name: { en: 'Café Atlas' }, timezone: 'Africa/Casablanca' }, 'en');
  assert.ok(!booking.split('\n').some((line) => line === 'Total: 0'), booking);
  assert.match(app, /rawTable.*replace\(\/\\s\+\/g, ' '\)/);
});

test('bug 37: search count is the scoped selection size', () => {
  assert.match(app, /const scoped = selection\.sections\.reduce/);
  assert.match(app, /searchCount', \{ n: scoped \}/);
});

test('bug 38: cart quantity caps at 99 everywhere', () => {
  let c = cart.addLine(cart.createCart(), 'tagine', 1000000, { choices: { size: 'normal' } });
  assert.equal(c.lines[0].qty, 99);
  c = cart.setLineQty(c, c.lines[0].key, 500);
  assert.equal(c.lines[0].qty, 99);
  c = cart.addLine(c, 'tagine', 50, { choices: { size: 'normal' } });
  assert.equal(c.lines[0].qty, 99);
  assert.match(app, /plus\.disabled = hiddenHere \|\| line\.qty >= MenuCart\.MAX_QTY/);
});

test('bug 39: offer note credits the winner; inactive is not unknown', () => {
  assert.match(app, /const codeWon = priced\.codeStatus === 'ok' && priced\.offer/);
  assert.match(app, /status === 'inactive'\) return 'codeInactive'/);
});

test('bug 40: unavailable specials never get an enabled Add or the hero', () => {
  assert.match(app, /const available = view\.items\.filter\(\(item\) => itemStatus\(item\)\.available\)/);
  assert.match(app, /add\.disabled = !itemStatus\(item\)\.available/);
  assert.doesNotMatch(app, /pool\.find\(\(item\) => itemStatus\(item\)\.available\) \|\| pool\[0\]/);
});

test('bug 41: discovery search folds Arabic, composes words, knows cuisines', () => {
  const card = { name: 'Café Atlas', names: { en: 'Café Atlas', ar: 'مقهى الأطلس' },
    city: 'Tétouan', cuisines: ['moroccan', 'cafe'], slug: 'cafe-atlas' };
  assert.equal(discovery.matches(card, 'الاطلس'), true);
  assert.equal(discovery.matches(card, 'Atlas Café'), true);
  assert.equal(discovery.matches(card, 'marocain'), true);
  assert.equal(discovery.matches(card, 'مغربي تطوان'.replace('تطوان', 'tetouan')), true);
  assert.equal(discovery.matches(card, 'sushi'), false);
});

test('bug 42: nulls are not zeroes in branches/delivery', () => {
  const menu = branches.menuFor(
    { id: 'x', overrides: { a: { priceMinor: null, stock: null } } },
    [{ id: 'a', priceMinor: 100, stockQty: 5 }]);
  assert.equal(menu[0].priceMinor, 100);
  assert.equal(menu[0].stockQty, 5);
  assert.equal(branches.clean([{ id: 'x', name: 'X', lat: null, lng: '' }])[0].lat, null);
  assert.equal(branches.distanceKm({ lat: null, lng: 0 }, { lat: 35, lng: -5 }), null);
  assert.equal(delivery.haversineKm({ lat: null, lng: 0 }, { lat: 35, lng: -5 }), null);
  assert.equal(delivery.create({ distanceKm: null }).distanceKm, null);
  assert.equal(delivery.quote([{ id: 'z', maxKm: 3, feeMinor: 100 }], null, 1000).reason, 'no-distance');
});

test('bug 43: cross-tab menu edits reload; table/delivery time label is neutral', () => {
  assert.match(app, /menu\\\.v1\\\.\(menu\|profile\\\.\|profiles\$\|branches\$\|deliveryZones\$\)/);
  const message = order.buildOrderMessage({
    restaurant: { name: { en: 'Café Atlas' }, currency: 'MAD' },
    lines: [{ name: 'Tea', qty: 1, priceMinor: 1500 }], table: '7',
    totalMinor: 1500, lang: 'en', timing: { label: 'Tue 19:00' },
  });
  assert.match(message, /Time: Tue 19:00/);
  assert.doesNotMatch(message, /Pickup time/);
  const pickup = order.buildOrderMessage({
    restaurant: { name: { en: 'Café Atlas' }, currency: 'MAD' },
    lines: [{ name: 'Tea', qty: 1, priceMinor: 1500 }],
    totalMinor: 1500, lang: 'en', timing: { label: 'Tue 19:00' },
    fulfilment: { mode: 'pickup', deliveryEnabled: true },
  });
  assert.match(pickup, /Pickup time: Tue 19:00/);
});

test('extra fresh install: checkout is not gated on a WhatsApp number', () => {
  assert.match(app, /const canOrder = count > 0 && state\.open/);
  assert.doesNotMatch(app, /canOrder = count > 0 && !!url/);
  assert.match(app, /offline \|\| !url \? false/);
});

test('extra timezone: restaurant zone wins, missing/invalid falls back home', () => {
  assert.equal(hours.zoneOr('Asia/Tokyo'), 'Asia/Tokyo');
  assert.equal(hours.zoneOr(''), 'Africa/Casablanca');
  assert.equal(hours.zoneOr('Bogus/Zone'), 'Africa/Casablanca');
  assert.equal(hours.zoneOr(undefined), 'Africa/Casablanca');
  // 14:42Z is 15:42 in Casablanca (UTC+1 in Dec 2025): lunch is over.
  const restaurant = { hours: { mon: [['11:30', '15:00'], ['18:00', '02:00']] } };
  assert.equal(closures.status(restaurant, Date.parse('2025-12-22T14:42:00Z')).open, false);
  assert.equal(closures.status({ ...restaurant, timezone: 'UTC' },
    Date.parse('2025-12-22T14:42:00Z')).open, true);
  assert.match(app, /function restaurantTz\(\)/);
  assert.doesNotMatch(app, /menu\.restaurant\.timezone\)\.open|tz: menu\.restaurant\.timezone/);
});

test('extra floating cart: count is set and the button shows with items', () => {
  assert.match(app, /\$\('cart-fab-count'\)\.textContent = count;/);
  assert.match(app, /fab\.hidden = !show;/);
  assert.doesNotMatch(app, /fab\.hidden = true; \/\//);
});

test('extra closure reason outranks the missing-number note', () => {
  const closedAt = app.indexOf("!state.open ? (state.closure");
  const numberAt = app.indexOf("!menu.restaurant.whatsapp ? t('setNumber')");
  assert.ok(closedAt !== -1 && numberAt !== -1 && closedAt < numberAt);
});

test('extra my orders copy no longer claims nothing is sent', () => {
  assert.doesNotMatch(app, /syncLocalOnlyNote/);
  assert.match(app, /t\('syncConsoleNote'\)/);
});
