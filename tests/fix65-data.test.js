// Fix-65 data lane: bugs 5,6,22,23,26-36,53,55-59 (data modules only).
const test = require('node:test');
const assert = require('node:assert/strict');
const backup = require('../js/backup.js');
const backupState = require('../js/backupstate.js');
const menu = require('../js/menu.js');
const store = require('../js/store.js');
const menuImport = require('../js/menu-import.js');
const spreadsheet = require('../js/spreadsheet.js');
const profiles = require('../js/profiles.js');
const money = require('../js/money.js');
const costs = require('../js/costs.js');

const clone = (v) => JSON.parse(JSON.stringify(v));
const device = () => ({
  profiles: { activeId: 'p1', profiles: [{ id: 'p1', name: 'Cafe' }] },
  documents: [{ profileId: 'p1', doc: { restaurant: { name: { en: 'Cafe' } }, categories: [], items: [] } }],
  revisions: { p1: [{ id: 'r1', atMs: 1, doc: {} }] },
  orders: [{ id: 'o1', profileId: 'p1', totalMinor: 1000, lines: [] }],
  bookings: [], closes: [], service: [], feedback: [], outbox: [],
});
const rechecksum = (file) => {
  const body = { ...file }; delete body.checksum;
  file.checksum = backup.checksum(body); return file;
};
const baseDoc = () => clone(menu.getMenu());

test('5: backup refuses duplicate/missing/garbage profiles and documents', () => {
  const dup = backup.build(device(), { nowMs: 1 });
  dup.data.profiles.profiles.push({ id: 'p1', name: 'Again' });
  dup.data.documents.push({ profileId: 'p1', doc: { restaurant: {}, items: [] } });
  dup.manifest.sections.find((s) => s.key === 'profiles').count = 2;
  dup.manifest.sections.find((s) => s.key === 'documents').count = 2;
  rechecksum(dup);
  assert.equal(backup.inspect(dup).ok, false);
  assert.ok(backup.inspect(dup).problems.some((p) => p.startsWith('duplicate-profile')));

  const orphan = backup.build(device(), { nowMs: 1 });
  orphan.data.profiles = { activeId: 'p9', profiles: [{ id: 'p9', name: 'Nine' }] };
  orphan.data.documents = [{ profileId: 'pX', doc: { restaurant: {}, items: [] } }];
  orphan.data.revisions = { pX: [{ id: 'r1' }] };
  orphan.data.orders = ['garbage', { id: 7 }];
  rechecksum(orphan);
  const problems = backup.inspect(orphan).problems;
  assert.ok(problems.some((p) => p.includes('missing-document:p9')), problems.join(','));
  assert.ok(problems.some((p) => p.includes('unknown-profile')), problems.join(','));
  assert.ok(problems.some((p) => p.startsWith('record:orders')), problems.join(','));
  assert.equal(backup.plan(orphan, { existingProfileIds: [] }).ok, false);
});

test('6: backup apply honours false/throwing writers and deletes replaced docs', () => {
  const plan = backup.plan(backup.build(device(), { nowMs: 1 }), { existingProfileIds: ['old1'] });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.deletes.map((d) => d.section + ':' + d.profileId).sort(),
    ['documents:old1', 'revisions:old1']);
  const refused = backup.apply(plan, { write: () => false, remove: () => true });
  assert.equal(refused.ok, false);
  assert.equal(refused.written.length, 0);
  const thrown = backup.apply(plan, {
    write: (key) => { if (key === 'orders') throw new Error('quota'); return true; },
    remove: () => true,
  });
  assert.equal(thrown.ok, false);
  assert.equal(thrown.failed, 'orders');
  assert.ok(!thrown.written.includes('profiles'), 'registry written last');
  const removed = [];
  const done = backup.apply(plan, {
    write: () => true,
    remove: (section, entry) => { removed.push(section + ':' + entry.profileId); return true; },
  });
  assert.equal(done.ok, true);
  assert.deepEqual(removed.sort(), ['documents:old1', 'revisions:old1']);
  // No remove handler: failure is reported, never success.
  assert.equal(backup.apply(plan, { write: () => true }).ok, false);
});

test('22: order cap input is validated, never reset to 100', () => {
  for (const bad of [0, 2.5, '', 'abc', -3, 1001, null]) {
    assert.equal(menu.validateOrderCap(bad, 500).ok, false, String(bad));
  }
  assert.deepEqual(menu.validateOrderCap('50', 120), { ok: true, cap: 50, pruneCount: 70 });
  assert.equal(menu.validateOrderCap(100, 40).pruneCount, 0);
});

test('23: storage-full setMenu rolls back in-memory state', () => {
  const before = baseDoc();
  assert.equal(menu.setMenu(before, { allowCurrencyChange: true }).ok, true);
  const edited = baseDoc();
  edited.restaurant.name = { en: 'Unsaved Edit' };
  const realSave = store.save;
  store.save = () => false;
  try {
    const result = menu.setMenu(edited);
    assert.equal(result.ok, false);
  } finally { store.save = realSave; }
  assert.notEqual(menu.getMenu().restaurant.name.en, 'Unsaved Edit',
    'export/getMenu must not report the unsaved edit as saved');
  assert.equal(menu.setMenu(before, { allowCurrencyChange: true }).ok, true);
});

test('26/34: scoped state drops stale loads; selection is profile-bound', () => {
  const state = profiles.createScopedState([]);
  const tokenA = state.begin(profiles.scopeKey('p1', 'acct1'));
  const tokenB = state.begin(profiles.scopeKey('p2', 'acct1'));
  assert.equal(state.finish(tokenA, ['stale']), false);
  assert.equal(state.finish(tokenB, ['fresh']), true);
  assert.deepEqual(state.value, ['fresh']);
  state.invalidate();
  assert.equal(state.finish(tokenB, ['late']), false);
  const selection = profiles.scopedSelection('p1', ['tagine']);
  assert.deepEqual([...profiles.selectionFor(selection, 'p2')], []);
  assert.deepEqual([...profiles.selectionFor(selection, 'p1')], ['tagine']);
});

test('27: branch patch preserves coordinates; missing is never 0,0; 999 refused', () => {
  const branch = { id: 'b1', name: 'Centre', lat: 35.57, lng: -5.36, hours: { mon: [] }, overrides: { a: {} } };
  const edited = menu.mergeBranchPatch(branch, { name: 'Renamed' });
  assert.equal(edited.ok, true);
  assert.equal(edited.branch.lat, 35.57);
  assert.deepEqual(edited.branch.overrides, { a: {} });
  const noCoords = menu.mergeBranchPatch({ id: 'b2', name: 'X', lat: null, lng: null }, { name: 'Y' });
  assert.equal(noCoords.branch.lat, null);
  assert.equal(menu.mergeBranchPatch(branch, { lat: 999, lng: 0 }).ok, false);
  assert.equal(menu.mergeBranchPatch({ id: 'b3', name: 'Z' }, { lat: 35 }).ok, false, 'pair required');
  assert.ok(menu.validateBranches([{ id: 'b', lat: 999, lng: 0 }]).length > 0);
});

test('28: uniqueId survives add-after-delete', () => {
  assert.equal(menu.uniqueId('item', [{ id: 'item-3' }]), 'item-4');
  assert.equal(menu.uniqueId('item', ['item-1', 'item-3']), 'item-4');
  assert.equal(menu.uniqueId('group', []), 'group-1');
});

test('29: stale spreadsheet/menu-import previews are refused; rollback is scoped', () => {
  const doc = baseDoc();
  const result = spreadsheet.preview('category,name,price\nMains,New Dish,10',
    { menu: doc, currency: 'MAD', profileId: 'p1' });
  const edited = clone(doc);
  edited.items[0].stockQty = 3;
  edited.items.push({ ...clone(doc.items[0]), id: 'added-later' });
  assert.deepEqual(spreadsheet.applyChecked(edited, result, { profileId: 'p1' }),
    { ok: false, reason: 'stale-preview', doc: null });
  assert.throws(() => spreadsheet.apply(edited, result), /stale-preview/);
  assert.equal(spreadsheet.applyChecked(doc, result, { profileId: 'p2' }).reason, 'profile-mismatch');
  assert.equal(spreadsheet.applyChecked(doc, result, { profileId: 'p1' }).ok, true);

  const preview = menuImport.preview(menuImport.parse('Harira 25'), doc.items, doc.categories,
    { profileId: 'p1' });
  const stale = menuImport.apply(preview, edited.items, null,
    { categories: edited.categories, profileId: 'p1' });
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'stale-preview');
  const applied = menuImport.apply(preview, doc.items, null,
    { categories: doc.categories, profileId: 'p1' });
  assert.equal(applied.ok, true);
  assert.equal(applied.rollbackProfileId, 'p1');
});

test('30: menu JSON import refuses newer schema', () => {
  const doc = baseDoc();
  doc.schemaVersion = 99;
  const result = menu.importJSON(JSON.stringify(doc));
  assert.equal(result.ok, false);
  assert.ok(result.errors.join(' ').includes('schemaVersion'));
});

test('31: invalid and overlapping hours are refused', () => {
  for (const hours of [
    { mon: [['09:00', '24:30']] },
    { mon: [['09:00', '24:59']] },
    { mon: [['09:00', '17:00'], ['12:00', '23:00']] },
    { mon: [['18:00', '02:00']], tue: [['00:30', '03:00']] },
  ]) {
    const doc = baseDoc();
    doc.restaurant.hours = hours;
    assert.equal(menu.validateMenu(doc).ok, false, JSON.stringify(hours));
  }
  const ok = baseDoc();
  ok.restaurant.hours = { mon: [['09:00', '12:00'], ['12:00', '24:00']] };
  assert.equal(menu.validateMenu(ok).ok, true, menu.validateMenu(ok).errors.join(';'));
  const special = baseDoc();
  special.restaurant.specialHours = { '2026-12-25': [['09:00', '17:00'], ['12:00', '23:00']] };
  assert.equal(menu.validateMenu(special).ok, false);
});

test('32: menu-import price/name mangling fixed', () => {
  assert.equal(menuImport.parse('Tagine -5').items[0].priceMinor, null);
  assert.equal(menuImport.parse('Tagine -5').warnings[0].reason, 'negative-price');
  const decimal = menuImport.parse('Tagine,65,50');
  assert.equal(decimal.items[0].priceMinor, 6550);
  assert.equal(decimal.items[0].category, '');
  const arabic = menuImport.parse('طاجين الدجاج 60');
  assert.equal(arabic.items[0].name, 'طاجين الدجاج');
  assert.equal(arabic.categories.length, 0);
  assert.equal(menuImport.parse('Tagine 100000000000000000000').items[0].priceMinor, null);
  const applied = menuImport.apply(
    [{ action: 'price-change', id: 'a', priceMinor: null }],
    [{ id: 'a', priceMinor: 5000 }], null, { categories: [] });
  assert.equal(applied.items[0].priceMinor, 5000, 'null price-change writes nothing');
});

test('33: settings validation and currency exponent guard/conversion', () => {
  const doc = baseDoc();
  doc.restaurant.city = ''; doc.restaurant.country = '';
  assert.equal(menu.validateMenu(doc).ok, true, menu.validateMenu(doc).errors.join(';'));
  for (const patch of [
    { baseUrl: 'javascript:alert(1)' },
    { whatsapp: '12345678901234567890' },
    { whatsapp: '12' },
    { currency: 'ZZZ' },
    { timezone: 'Not/AZone' },
  ]) {
    const bad = baseDoc();
    Object.assign(bad.restaurant, patch);
    assert.equal(menu.validateMenu(bad).ok, false, JSON.stringify(patch));
    assert.ok(menu.validateSettings(bad.restaurant).length > 0);
  }
  const before = baseDoc();
  assert.equal(menu.setMenu(before, { allowCurrencyChange: true }).ok, true);
  const yen = clone(before); yen.restaurant.currency = 'JPY';
  assert.equal(menu.setMenu(yen).ok, false, 'exponent change refused unconverted');
  const converted = menu.convertCurrency(before, before.restaurant.currency, 'JPY');
  assert.equal(converted.items[0].priceMinor, Math.round(before.items[0].priceMinor / 100));
  assert.equal(menu.setMenu(converted, { convertedCurrency: true }).ok, true);
  assert.equal(menu.setMenu(before, { allowCurrencyChange: true }).ok, true);
});

test('35: QR link strips query/fragment and never duplicates index.html', () => {
  assert.equal(menu.menuLink('https://x.example/menu/#top', { table: '1' }),
    'https://x.example/menu/index.html?table=1');
  assert.equal(menu.menuLink('https://x.example/index.html?table=9#top', { table: '1' }),
    'https://x.example/index.html?table=1');
  assert.equal(menu.menuLink('https://x.example/menu', {}), 'https://x.example/menu/index.html');
});

test('36: bulk edit bounds and unknown category refused up front', () => {
  const items = [{ id: 'a', priceMinor: 1000 }];
  assert.equal(menu.validateBulkEdit(items, ['a'], { kind: 'price-percent', percent: 1001 }, []).ok, false);
  assert.equal(menu.validateBulkEdit(items, ['a'], { kind: 'price-percent', percent: -100 }, []).ok, false);
  assert.equal(menu.validateBulkEdit(items, ['a'], { kind: 'category', categoryId: 'nope' },
    [{ id: 'mains' }]).reason, 'unknown-category');
  assert.equal(money.applyPercent(Number.MAX_SAFE_INTEGER, 1000).ok, false);
  assert.equal(money.validateBulkOp({ kind: 'price-percent', percent: 2000 }).ok, false);
});

test('53: money grouping parses; split numbers refused', () => {
  assert.equal(money.parseMoneyInput('1,234', 'MAD').minor, 123400);
  assert.equal(money.parseMoneyInput('1,234', 'JPY').minor, 1234);
  assert.equal(money.parseMoneyInput('1 234,50', 'MAD').minor, 123450);
  assert.equal(money.parseMoneyInput('1 2', 'MAD').ok, false);
  assert.equal(money.parseMoneyInput('65,50', 'MAD').minor, 6550);
});

test('55: duplicate names refused; ambiguous spreadsheet category refused', () => {
  const doc = baseDoc();
  doc.categories.push({ id: 'copy-cat', name: clone(doc.categories[0].name), sort: 99 });
  assert.equal(menu.validateMenu(doc).ok, false);
  const doc2 = baseDoc();
  const dupe = clone(doc2.items[0]); dupe.id = 'dupe-dish';
  doc2.items.push(dupe);
  assert.equal(menu.validateMenu(doc2).ok, false);
  const sheetMenu = {
    restaurant: { currency: 'MAD' },
    categories: [
      { id: 'a', name: { en: 'Mains' }, sort: 1 },
      { id: 'b', name: { en: 'Mains' }, sort: 2 },
    ],
    items: [],
  };
  const result = spreadsheet.preview('category,name,price\nMains,Harira,25', { menu: sheetMenu });
  assert.equal(result.refused, 1);
  assert.equal(result.rows[0].reason, 'category-ambiguous');
  assert.deepEqual(menu.renameLocalized({ en: 'Mains' }, 'ar', 'رئيسي'),
    { en: 'Mains', ar: 'رئيسي' });
});

test('56: huge price/stock/cost overflow refused or incomplete', () => {
  const doc = baseDoc();
  doc.items[0].priceMinor = Number.MAX_SAFE_INTEGER;
  assert.equal(menu.validateMenu(doc).ok, false);
  const doc2 = baseDoc();
  doc2.items[0].stockQty = 1e15;
  assert.equal(menu.validateMenu(doc2).ok, false);
  const margin = costs.margin(
    { priceMinor: 1000, recipe: [{ ingredientId: 'a', qty: 1e15 }] },
    [{ id: 'a', name: { en: 'A' }, unit: 'g', unitCostMinor: 1000 }]);
  assert.equal(margin.complete, false);
  assert.equal(margin.costMinor, null);
  assert.equal(margin.marginPct, null);
  assert.ok(costs.validateIngredients(
    [{ id: 'a', name: { en: 'A' }, unit: 'g', unitCostMinor: Number.MAX_SAFE_INTEGER }]).length > 0);
});

test('57: spreadsheet semicolon/decimal-comma and quoted-inch names', () => {
  const sheetMenu = {
    restaurant: { currency: 'MAD' },
    categories: [{ id: 'mains', name: { en: 'Mains' }, sort: 1 }],
    items: [],
  };
  const result = spreadsheet.preview('Mains;Tagine;65,50', { menu: sheetMenu });
  assert.equal(result.accepted, 1);
  assert.equal(result.items[0].priceMinor, 6550);
  const rows = spreadsheet.parseRows('Mains,12" Pizza,65\nMains,Harira,25', ',');
  assert.deepEqual(rows[0], ['Mains', '12" Pizza', '65']);
  assert.equal(rows.length, 2);
});

test('58: profile duplicate names and same-ms id collision', () => {
  let reg = profiles.normalize(null, { name: 'Atlas', nowMs: 1 });
  assert.equal(profiles.create(reg, ' atlas ', 2).reason, 'duplicate-name');
  reg = profiles.create(reg, 'Marina', 3).registry;
  assert.equal(profiles.rename(reg, reg.activeId, 'Atlas').reason, 'duplicate-name');
  const long = profiles.normalize(null, { name: 'x'.repeat(40), nowMs: 1 });
  const copy = profiles.duplicate(long, long.activeId, '', 2);
  assert.equal(copy.ok, true);
  assert.notEqual(copy.profile.name, long.profiles[0].name);
  assert.ok(copy.profile.name.length <= 40);
  const made = profiles.create(reg, 'Temp', 1000);
  const removed = profiles.remove(made.registry, made.profile.id);
  const remade = profiles.create(removed.registry, 'Temp2', 1000);
  assert.notEqual(remade.profile.id, made.profile.id);
});

test('59: backup reminder survives capped counts; diff counts duplicates once; schema 0/unknown refused', () => {
  const orders = (ids) => ids.map((id) => ({ id, totalMinor: 1, lines: [] }));
  const marker = backupState.markerFor({ orders: orders(['o1', 'o2']), revisions: {} }, 1);
  const capped = backupState.reminder({ orders: orders(['o2', 'o3']), revisions: {} }, marker);
  assert.equal(capped.show, true);
  assert.equal(capped.unsavedOrders, 1);
  const diff = backupState.diff(
    { orders: orders(['o1']) },
    { orders: orders(['o1', 'o1']) });
  const section = diff.sections.find((s) => s.key === 'orders');
  assert.equal(section.replaced, 1);
  const zero = backup.build(device(), { nowMs: 1 });
  zero.schemaVersion = 0; rechecksum(zero);
  assert.ok(backup.inspect(zero).problems.includes('schema-unsupported'));
  const unknown = backup.build(device(), { nowMs: 1 });
  unknown.data.mystery = []; rechecksum(unknown);
  assert.ok(backup.inspect(unknown).problems.includes('unknown-section:mystery'));
});
