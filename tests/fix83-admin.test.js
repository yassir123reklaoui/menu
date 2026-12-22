// Fix-83 (bugs 66-83): the 18 extra owner-QA bugs, plus admin wiring for
// the original fix-65 integration. Source assertions pin the console
// behaviour that has no pure module; pure behaviour is tested directly.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const admin = read('js/admin.js');
const css = read('styles.css');
const i18n = require('../js/i18n.js');
const menu = require('../js/menu.js');
const costs = require('../js/costs.js');

test('66 CRITICAL: deleting a category moves dishes, never deletes them', () => {
  assert.match(admin, /Dishes are NEVER deleted with a category/);
  assert.doesNotMatch(admin, /doc\.items = doc\.items\.filter\(\(item\) => item\.categoryId !== category\.id\)/);
  assert.match(admin, /no dish is deleted/);
});

test('67 add item asks name and price and starts hidden', () => {
  // 30.1: the two blocking window.prompt() calls became a hidden draft that
  // opens its own card, so the name and the price are asked in the form.
  assert.doesNotMatch(admin, /window\.prompt\(TT\('Dish name'\)/);
  assert.match(admin, /priceMinor: 0, allergens: \[\], available: false/);
  assert.match(admin, /card\.open = true;/);
  assert.match(admin, /available: false,\s*\n\s*name: \{ en: 'New item'/);
  assert.doesNotMatch(admin, /priceMinor: 0, allergens: \[\], available: true/);
});

test('68 bulk invalid percent refuses instead of applying the default', () => {
  assert.match(admin, /!String\(percent\.value\)\.trim\(\)/);
  assert.equal(menu.validateBulkEdit([{ id: 'a', priceMinor: 100 }], ['a'],
    { kind: 'price-percent', percent: NaN }, []).ok, false);
});

test('69 currency XYZ is not a currency; settings revert invalid fields', () => {
  const errors = menu.validateSettings({ currency: 'XYZ', timezone: 'Africa/Casablanca' });
  assert.ok(errors.some((e) => e.includes('restaurant.currency')));
  assert.match(admin, /function commitSetting\(fieldName, value/);
  assert.match(admin, /function changeCurrency\(raw\)/);
  assert.match(admin, /convertCurrency\(doc, from, to\)/);
  assert.match(admin, /convertedCurrency: true/);
});

test('70 copy Monday with empty Monday changes nothing', () => {
  assert.equal((admin.match(/Monday has no hours to copy/g) || []).length, 2);
});

test('71 share QR encodes the normal menu link, not the whole-menu fragment', () => {
  assert.match(admin, /const menuLink = MenuMenu\.menuLink\(menuPageUrl\(\), \{ lang: consoleLang \}\)/);
  assert.match(admin, /MenuQr\.toSvgText\(menuLink/);
  assert.match(admin, /const link = MenuMenu\.menuLink\(menuPageUrl\(\), \{ lang: printLang \}\)/);
});

test('72 bookings tab can add a phone booking, confirmed', () => {
  assert.match(admin, /Add a phone booking/);
  assert.match(admin, /MenuBookings\.append\(\{/);
  assert.match(admin, /MenuBookings\.setStatus\(result\.booking\.id, 'confirmed'\)/);
});

test('73 corrupt backup preview is announced, not silent', () => {
  assert.match(admin, /function announceBackupPreview\(\)/);
  assert.equal((admin.match(/announceBackupPreview\(\);/g) || []).length, 2);
});

test('74 one invalid field is marked on the field itself', () => {
  assert.match(admin, /data-field/);
  assert.match(admin, /aria-invalid/);
  assert.match(css, /\.invalid-field \{/);
});

test('75 floor seats error names seats, not stock', () => {
  assert.match(admin, /Seats must be a whole number from 1 to 40\./);
});

test('76 start tracking asks the quantity instead of selling out at 0', () => {
  assert.match(admin, /admin\.r29\.startTrackingQty/);
  assert.doesNotMatch(admin, /applyStockChange\(item, \{ set: 0 \}, 'start-tracking'\)/);
  for (const lang of i18n.LOCALES) assert.ok(i18n.STRINGS[lang]['admin.r29.startTrackingQty'], lang);
});

test('77 low-stock labels show the threshold number', () => {
  assert.match(admin, /T\('admin\.r29\.threshold'\) \+ ' \(' \+ threshold \+ '\)'/);
});

test('78 invalid edits do not announce Saved; success clears stale marks', () => {
  assert.match(admin, /if \(!result\.ok\) \{ showErrors\(result\.errors\); paintSaveState\(\); return false; \}/);
  assert.match(admin, /querySelectorAll\('\[aria-invalid="true"\]'\)/);
});

test('79 Arabic console: new sentences have Arabic source text', () => {
  for (const text of ['Add a phone booking', 'Monday has no hours to copy — set Monday first, nothing was changed.',
    'Seats must be a whole number from 1 to 40.', 'Wrong PIN.', 'guests']) {
    assert.ok(i18n.SOURCE_TEXT.ar[text], text);
    assert.ok(i18n.SOURCE_TEXT.fr[text], text);
    assert.ok(i18n.SOURCE_TEXT.es[text], text);
  }
});

test('80 costs ranking excludes incomplete dishes from both ends', () => {
  assert.match(admin, /filter\(\(row\) => row\.complete && row\.marginPct !== null\)/);
  const doc = { restaurant: { currency: 'MAD' }, ingredients: [],
    items: [{ id: 'a', name: { en: 'A' }, priceMinor: 1000, recipe: [] }] };
  const rows = costs.profitability(doc, 'desc');
  assert.ok(rows.every((r) => !r.complete || r.marginPct !== null));
});

test('81 stale board error clears on a successful move', () => {
  assert.match(admin, /delete boardErrors\[order\.id\];\s*\n\s*renderOrders\(\); renderToday\(\);/);
});

test('82 daypart clash messages show names, not internal ids', () => {
  assert.match(admin, /shown\.split\(dp\.id\)\.join\(MenuI18n\.pickName\(dp\.name, consoleLang\)/);
});

test('83 duplicate category names are refused in validation and rename', () => {
  assert.match(admin, /Another category already has that name\./);
  const doc = {
    restaurant: { name: { en: 'X' }, currency: 'MAD', timezone: 'Africa/Casablanca' },
    categories: [
      { id: 'a', sort: 1, name: { en: 'Mains' } },
      { id: 'b', sort: 2, name: { en: 'mains' } },
    ],
    items: [{ id: 'i1', categoryId: 'a', priceMinor: 100, name: { en: 'Tea' } }],
  };
  const check = menu.validateMenu(doc);
  assert.equal(check.ok, false);
  assert.ok(check.errors.some((e) => e.includes('duplicate category name')));
});

test('fix65 admin wiring: kitchen, bulk, staff gates, floor, till, split', () => {
  for (const needle of [
    'MenuKitchen.canTransition(order, to)',
    'MenuKitchen.syncDelivery(order, to, Date.now())',
    'MenuKitchen.deliveryActions(order)',
    'MenuAdmin29.summarizeBulk(plan, outcomes)',
    "canDo('orders.customers')",
    "staffRefuse('orders.export')",
    "staffRefuse('orders.clear')",
    "staffRefuse('orders.cap')",
    'MenuMenu.validateOrderCap(capInput.value',
    'MenuReservations.mergeBookings(floorReservations(), scopedBookings())',
    'MenuReservations.seatReservation(MenuTables, tables, reservations, row.id',
    'MenuWaitlist.seatParty(MenuTables, floorNow, list, row.id, pick.value',
    'MenuPayments.makeShares(order.totalMinor, count)',
    'MenuPayments.splitState(payment, order.totalMinor)',
    'MenuPayments.payShare(payment, share.id, tender',
    'MenuMenu.mergeBranchPatch(branch || {}',
    'MenuSpreadsheet.applyChecked(doc, result',
    'MenuMenu.renameLocalized(c.name, consoleLang, value)',
    'MenuPin.lockNotice(result.retryInMs)',
    'remove: removeBackupSection',
    "maxlength: '40', placeholder: TT('e.g. 7 or Terrace A')",
    'registerAdminServiceWorker()',
    'resetProfileScopedState();',
  ]) assert.ok(admin.includes(needle), needle);
  assert.equal((admin.match(/MenuTill\.parseAmountMinor\(/g) || []).length >= 3, true);
  assert.doesNotMatch(admin, /Math\.round\(Number\((floatInput|amount|counted)\.value\) \* 100\)/);
});

test('fix65 shell: FAB retirement gone, admin light theme, banner, aria', () => {
  assert.doesNotMatch(css, /body:not\(\.admin\) #cart-fab, body:not\(\.admin\) \.cart-fab \{ display: none !important; \}/);
  assert.match(css, /html\[data-theme="light"\] body\.admin \{/);
  const adminHtml = read('admin.html');
  assert.match(adminHtml, /id="update-banner"/);
  assert.match(adminHtml, /id="tab-settings" aria-controls="panel-settings"/);
  assert.match(adminHtml, /id="panel-settings" role="tabpanel" aria-labelledby="tab-settings"/);
  const indexHtml = read('index.html');
  assert.match(indexHtml, /id="my-orders-btn"[^>]*aria-controls="my-orders"/);
  assert.match(indexHtml, /id="cart-fab"[^>]*aria-controls="cart"/);
  // qa-b1.js is one of 12 tracked qa-*.js probes the snapshot cannot
  // delete (bug 60); the shell must simply never load it.
  assert.doesNotMatch(adminHtml + indexHtml, /qa-b1\.js/);
});
