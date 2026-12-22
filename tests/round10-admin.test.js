// Round 10, task 1: owner console surfaces for the round-9 modules.
// DOM-free: the view models the tabs render (pantry purchase list, dayparts
// guest preview, backup plan + diff, PIN roles/lockout) are asserted as
// data, and the admin.html / js/admin.js wiring is asserted as source, the
// same shape as the round-8/9 console tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pantry = require('../js/pantry.js');
const dayparts = require('../js/dayparts.js');
const pin = require('../js/pin.js');
const backup = require('../js/backup.js');
const backupState = require('../js/backupstate.js');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const admin = read('js/admin.js');
const html = read('admin.html');

test('console surfaces: every new tab and panel is reachable in admin.html', () => {
 for (const panel of ['stock', 'dayparts', 'backup', 'lock']) {
  assert.ok(html.includes('data-panel="' + panel + '"'), 'tab ' + panel);
  assert.ok(html.includes('id="panel-' + panel + '"'), 'panel ' + panel);
 }
 for (const id of ['lock-screen', 'backup-reminder', 'role-switch']) {
  assert.ok(html.includes('id="' + id + '"'), '#' + id);
 }
 for (const mod of ['pantry', 'receiving', 'pin', 'dayparts', 'backup', 'backupstate']) {
  assert.ok(html.includes('js/' + mod + '.js'), 'admin.html loads js/' + mod + '.js');
 }
 for (const fn of ['renderStock', 'renderDayparts', 'renderBackup', 'renderLock',
  'renderLockScreen', 'renderBackupReminder', 'renderReceiving']) {
  assert.ok(admin.includes('function ' + fn), 'admin.js has ' + fn);
 }
 assert.ok(admin.includes('renderStock(); renderDayparts(); renderBackup(); renderLock();'),
  'renderAll renders the new tabs');
});

// ------------------------------------------------------------- stock view

const stockMenu = () => ({
 restaurant: { currency: 'MAD', timezone: 'Africa/Casablanca' },
 categories: [{ id: 'mains', name: { en: 'Mains' } }],
 items: [
  { id: 'bread', categoryId: 'mains', name: { en: 'Bread' }, priceMinor: 2000,
   recipe: [{ ingredientId: 'flour', qty: 140 }, { ingredientId: 'salt', qty: 5 }] },
  { id: 'soup', categoryId: 'mains', name: { en: 'Soup' }, priceMinor: 3000,
   recipe: [{ ingredientId: 'flour', qty: 60 }] },
 ],
 ingredients: [
  { id: 'flour', name: { en: 'Flour' }, unit: 'g', unitCostMinor: 1200, perQty: 1000,
   onHand: 200, reorderLevel: 1000, supplier: 'Souk wholesale' },
  { id: 'salt', name: { en: 'Salt' }, unit: 'g', unitCostMinor: null, supplier: 'Souk wholesale' },
  { id: 'mint', name: { en: 'Mint' }, unit: 'g', unitCostMinor: 300, perQty: 100,
   onHand: 10, reorderLevel: 500, supplier: 'Market' },
 ],
});

test('stock view model: covers switch, grouped rows, incomplete rows named', () => {
 const byCovers = pantry.purchaseList(stockMenu(), { covers: 10 });
 const flour = byCovers.rows.find((row) => row.ingredientId === 'flour');
 assert.equal(flour.required, 2000, '(140 + 60) g x 10 covers');
 assert.equal(flour.buyQty, 1800);
 assert.equal(flour.costMinor, 2160);
 const salt = byCovers.rows.find((row) => row.ingredientId === 'salt');
 assert.deepEqual(salt.problems.sort(), ['stock-missing', 'unpriced'],
  'the incomplete row keeps its quantity and names both problems');
 assert.equal(salt.buyQty, 50);
 const mint = byCovers.rows.find((row) => row.ingredientId === 'mint');
 assert.equal(mint.reason, 'reorder', 'no recipe need, below reorder level: top up');
 assert.equal(mint.buyQty, 490);
 assert.deepEqual(byCovers.groups.map((g) => g.supplier), ['Market', 'Souk wholesale'],
  'grouped by supplier, alphabetical');
 assert.equal(byCovers.totals.incompleteCount, 1);
});

test('stock view model: volume switch reads recent orders instead of covers', () => {
 const nowMs = Date.parse('2026-12-18T12:00:00Z');
 const orders = [
  { id: 'o1', atMs: nowMs - 86400000, lines: [{ itemId: 'bread', qty: 4 }] },
  { id: 'o2', atMs: nowMs - 2 * 86400000, lines: [{ itemId: 'soup', qty: 2 }] },
  { id: 'old', atMs: nowMs - 30 * 86400000, lines: [{ itemId: 'bread', qty: 99 }] },
 ];
 const byVolume = pantry.purchaseList(stockMenu(),
  { orders, days: 7, nowMs, tz: 'Africa/Casablanca' });
 const flour = byVolume.rows.find((row) => row.ingredientId === 'flour');
 assert.equal(flour.required, 4 * 140 + 2 * 60, 'only the last 7 days of dishes');
 assert.equal(flour.buyQty, 480);
});

test('stock view model: editable run quantities adjust without touching stock', () => {
 const menu = stockMenu();
 const rows = pantry.purchaseList(menu, { covers: 10 }).rows;
 const adjusted = pantry.adjust(rows, { flour: 1000 });
 const flour = adjusted.find((row) => row.ingredientId === 'flour');
 assert.equal(flour.buyQty, 1000);
 assert.equal(flour.suggestedQty, 1800, 'the suggestion stays visible');
 assert.equal(flour.costMinor, 1200, 'cost follows the run quantity');
 assert.equal(menu.ingredients[0].onHand, 200, 'stock itself is untouched');
 // Copy / CSV / print text all come from the adjusted rows.
 assert.match(pantry.toCSV(adjusted), /Souk wholesale,Flour,g,2000,200,1000,1000,1200/);
 assert.match(pantry.toText(adjusted, { format: (n) => n + ' minor' }), /Flour: 1000 g/);
});

test('stock edits validate with pantry.validateStock before they can save', () => {
 assert.ok(admin.includes('MenuPantry.validateStock(candidate)'),
  'the tab validates a candidate copy, not the live document');
 assert.deepEqual(pantry.validateStock([{ id: 'x', onHand: -1 }]).length, 1);
 assert.deepEqual(pantry.validateStock([{ id: 'x', supplier: 'y'.repeat(41) }]).length, 1);
 assert.deepEqual(pantry.validateStock([{ id: 'x', onHand: 0, reorderLevel: 5, supplier: 'Souk' }]), []);
 assert.deepEqual(pantry.validateStock([{ id: 'x' }]), [], 'uncounted is valid, and flagged on the list');
});

// ---------------------------------------------------------- dayparts view

const daypartMenu = () => ({
 restaurant: { currency: 'MAD', timezone: 'Africa/Casablanca' },
 categories: [
  { id: 'lunch-cat', name: { en: 'Lunch' } },
  { id: 'dinner-cat', name: { en: 'Dinner' } },
 ],
 items: [
  { id: 'soup', categoryId: 'lunch-cat', name: { en: 'Soup' }, priceMinor: 2000 },
  { id: 'steak', categoryId: 'dinner-cat', name: { en: 'Steak' }, priceMinor: 8000 },
 ],
 dayparts: [{
  id: 'lunch', name: { en: 'Lunch' }, days: ['mon', 'tue', 'wed', 'thu', 'fri'],
  from: '12:00', to: '15:00', hideCategories: ['dinner-cat'], hideItems: [],
  price: { categories: { 'lunch-cat': { kind: 'percent', value: -10 } }, items: {} },
 }],
});

test('dayparts view model: live preview is the guest document at the chosen time', () => {
 const menu = daypartMenu();
 const atLunch = dayparts.guestMenu(menu, { dayKey: '2026-12-18', minutes: 12 * 60 + 30 });
 assert.equal(atLunch.daypart.id, 'lunch');
 assert.deepEqual(atLunch.categories.map((c) => c.id), ['lunch-cat'], 'dinner hidden');
 assert.equal(atLunch.items[0].priceMinor, 1800, 'soup at the lunch price');
 assert.equal(atLunch.items[0].basePriceMinor, 2000, 'preview can show the was-price');
 const atDinner = dayparts.guestMenu(menu, { dayKey: '2026-12-18', minutes: 19 * 60 });
 assert.equal(atDinner.daypart, null);
 assert.equal(atDinner.items.length, 2);
 assert.ok(admin.includes('MenuDayparts.guestMenu(doc, { dayKey: previewDate'),
  'the tab previews through guestMenu, not a reimplementation');
});

test('dayparts CRUD validates the whole list and shows errors inline', () => {
 const overlapping = daypartMenu().dayparts.concat([{
  id: 'late-lunch', name: { en: 'Late lunch' }, days: ['fri'],
  from: '14:00', to: '16:00', hideCategories: [], hideItems: [], price: {},
 }]);
 const errors = dayparts.validateDayparts(overlapping);
 assert.ok(errors.some((e) => e.includes('overlap')), errors.join('; '));
 assert.ok(admin.includes('MenuDayparts.validateDayparts(candidate)'));
 assert.ok(admin.includes('inline-errors'), 'errors render inline in the tab');
 for (const marker of ['weekday-picker', 'hidePicker', 'renderDaypartRules',
  'Delete daypart', '+ Add daypart', '+ Add price rule']) {
  assert.ok(admin.includes(marker), 'admin.js has ' + marker);
 }
});

// ------------------------------------------------------------ backup view

test('backup view model: preview counts, renamed profiles, problems, passing plan only', () => {
 const device = {
  profiles: { activeId: 'p1', profiles: [{ id: 'p1', name: 'Cafe' }] },
  documents: [{ profileId: 'p1', doc: { restaurant: { name: { en: 'Cafe' } }, categories: [], items: [] } }],
  revisions: { p1: [{ id: 'r1', summary: 'seed' }] },
  orders: [{ id: 'o1', profileId: 'p1', totalMinor: 100, lines: [] }],
  bookings: [], closes: [], service: [], feedback: [], outbox: [],
 };
 const file = backup.build(device, { nowMs: 1000 });
 const plan = backup.plan(file, { existingProfileIds: ['p1'] });
 assert.equal(plan.ok, true);
 assert.equal(plan.preview.counts.orders, 1);
 assert.deepEqual(plan.preview.renamed, [{ from: 'p1', to: 'p1-r2' }]);
 const diff = backupState.diff(device, plan.writes);
 assert.ok(diff.sections.every((s) => Number.isInteger(s.added) && Number.isInteger(s.replaced)));
 const tampered = JSON.parse(JSON.stringify(file));
 tampered.data.orders[0].totalMinor = 999;
 const refused = backup.plan(tampered, { existingProfileIds: [] });
 assert.equal(refused.ok, false);
 assert.ok(refused.problems.includes('checksum'));
 assert.equal(refused.writes, null, 'a failing plan has nothing to apply');
 assert.ok(admin.includes('disabled: !plan || !plan.ok || problems.length > 0'),
  'the restore button is disabled unless the plan passes clean');
 assert.ok(admin.includes('MenuBackup.apply(plan, { write: writeBackupSection, remove: removeBackupSection })'));
 assert.ok(admin.includes("detect(parsed.value)"), 'a menu-only file is named, not restored as a device');
 assert.ok(admin.includes('recordExport(MenuStore, fresh, file.createdAtMs)'),
  'export writes the marker that clears the reminder');
});

// --------------------------------------------------------------- lock view

test('lock view model: staff cannot open items, costs or data, by tab or hash', () => {
 for (const tab of ['items', 'costs', 'data', 'settings', 'categories', 'tables',
  'stock', 'dayparts', 'backup', 'lock', 'offers', 'analytics', 'digest', 'share',
  'print', 'revisions', 'feedback']) {
  assert.equal(pin.canAccess('staff', tab), false, 'staff must not reach ' + tab);
 }
 for (const tab of ['orders', 'service', 'bookings']) {
  assert.equal(pin.canAccess('staff', tab), true, tab);
 }
 assert.ok(admin.includes("if (!MenuPin.canAccess(role, target))"),
  'activateTab itself guards, so clicks, chips and hash all pass through it');
 assert.ok(admin.includes("window.addEventListener('hashchange'"), 'hash changes are guarded');
 assert.ok(admin.includes("activateTab(hashPanel() || 'settings')"), 'the load hash is guarded');
 assert.ok(admin.includes('staff-hidden'), 'owner tabs are hidden in staff view');
 assert.ok(admin.includes("section.innerHTML = ''"),
  'owner panels are emptied in staff view, not merely hidden');
});

test('lock view model: PIN set/change/remove need the current PIN; lockout names its delay', () => {
 const record = pin.createRecord('4821', { salt: 's', nowMs: 0 }).record;
 assert.equal(pin.change(record, '0000', '1234').ok, false);
 assert.equal(pin.remove(record, '0000').ok, false);
 assert.equal(pin.change(record, '4821', '1234').ok, true);
 assert.equal(pin.remove(record, '4821').ok, true);
 let state = { failures: 0, lockedUntilMs: 0 };
 let out;
 for (let i = 0; i < 5; i += 1) { out = pin.attempt(record, '0000', state, 1000 + i); state = out.state; }
 assert.equal(out.retryInMs, 30000, 'five wrong PINs: the documented 30 second delay');
 assert.ok(admin.includes("MenuPin.attempt(pinRecord, pinInput.value, pinAttempts, Date.now())"));
 assert.ok(admin.includes('MenuPin.lockNotice(result.retryInMs)'), 'the lockout message shows the remaining time, localized');
 assert.ok(admin.includes("let consoleLocked = !!pinRecord"),
  'a reload with a PIN set starts on the lock screen');
 assert.ok(admin.includes("MenuStore.load('pin', null)"));
 assert.ok(admin.includes("MenuStore.save('pin', pinRecord)"));
 assert.ok(admin.includes('Continue as staff'), 'staff can enter without the owner PIN');
});
