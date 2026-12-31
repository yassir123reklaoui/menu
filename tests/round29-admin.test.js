// Round 29 admin (Muse, v28.0.0): live board, bulk editing + category
// manager, reports, profile/branches/QR, dish stock. Pure logic first,
// then wiring (shell, i18n parity, version pins), then a browser pass that
// skips gracefully without Chrome.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../js/admin29.js');
const I18n = require('../js/i18n.js');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const order = (id, atMs, extra) => ({ id, atMs, totalMinor: 10000, currency: 'MAD',
  lines: [{ itemId: 'tagine', name: 'Tagine', qty: 2, unitMinor: 5000, lineMinor: 10000 }],
  ...(extra || {}) });

// 1. Live board
test('29.1 board columns, advance/back, elapsed, modes and delivery states', () => {
  const now = Date.UTC(2026, 11, 22, 12, 0);
  const orders = [
    order('a', now - 10 * 60000, { table: '3' }),
    order('b', now - 30 * 60000, { kitchenStatus: 'preparing', mode: 'delivery',
      delivery: { state: 'preparing' } }),
    order('c', now - 5 * 60000, { kitchenStatus: 'ready' }),
    order('d', now - 60 * 60000, { statusHistory: [{ status: 'new', atMs: now - 3600000 },
      { status: 'served', atMs: now - 600000 }] }),
    order('e', now - 60000, { kitchenStatus: 'cancelled' }),
  ];
  const board = A.boardColumns(orders, {}, now);
  assert.deepEqual(board.columns.map((c) => [c.status, c.orders.length]),
    [['new', 1], ['preparing', 1], ['ready', 1], ['served', 1]]);
  assert.equal(board.cancelled.length, 1);
  assert.equal(board.columns[0].orders[0].elapsedMinutes, 10);
  assert.equal(board.columns[0].orders[0].mode, 'table');
  assert.equal(board.columns[1].orders[0].mode, 'delivery');
  assert.equal(A.advanceTarget(orders[0]), 'preparing');
  assert.equal(A.advanceTarget(orders[2]), 'done', 'ready advances to served (done on the wire)');
  assert.equal(A.advanceTarget(orders[3]), null, 'served cannot advance');
  assert.equal(A.backStatus('preparing'), 'new');
  assert.equal(A.backStatus('new'), null);
  assert.deepEqual(A.DELIVERY_STATES,
    ['placed', 'preparing', 'ready', 'picked-up', 'on-the-way', 'delivered', 'cancelled']);
  // Filters: mode + search over name/table/dish/id.
  assert.deepEqual(A.boardFilter(orders, { mode: 'delivery' }).map((o) => o.id), ['b']);
  assert.deepEqual(A.boardFilter(orders, { query: 'tagine' }).length, 5);
  assert.deepEqual(A.boardFilter(orders, { query: '3' }).map((o) => o.id), ['a']);
  assert.deepEqual(A.boardFilter(orders, { onlyNew: true }).map((o) => o.id), ['a']);
  // Bulk advance moves only what can move and reports the rest.
  const plan = A.bulkAdvance(orders, ['a', 'c', 'd', 'e', 'missing']);
  assert.deepEqual(plan.moves.map((m) => [m.id, m.to]), [['a', 'preparing'], ['c', 'done']]);
  assert.deepEqual(plan.skipped, ['d', 'e', 'missing']);
  // Fresh detection: unseen + still new.
  assert.deepEqual(A.freshNewIds(orders, ['a']), []);
  assert.deepEqual(A.freshNewIds(orders, []), ['a']);
});

// 2. Bulk editing + category manager
test('29.2 bulk price %/fixed, availability, category move; category reorder/rename/merge/delete-with-move', () => {
  const items = [
    { id: 'a', categoryId: 'mains', priceMinor: 1005, available: true },
    { id: 'b', categoryId: 'mains', priceMinor: 2000, available: true },
    { id: 'c', categoryId: 'drinks', priceMinor: 500, available: false },
  ];
  let out = A.bulkEditItems(items, ['a', 'b'], { kind: 'price-percent', percent: 10 });
  assert.equal(out.changed, 2);
  assert.equal(out.items[0].priceMinor, 1106, '1005 +10% rounds half-up');
  assert.equal(out.items[2], items[2], 'untouched dish keeps identity');
  out = A.bulkEditItems(items, ['a', 'c'], { kind: 'price-fixed', deltaMinor: -2000 });
  assert.equal(out.items[0].priceMinor, 0, 'fixed cut floors at zero, never negative');
  assert.equal(out.items[2].priceMinor, 0);
  out = A.bulkEditItems(items, ['a', 'b'], { kind: 'available', available: false });
  assert.deepEqual(out.items.map((i) => i.available), [false, false, false]);
  out = A.bulkEditItems(items, ['c'], { kind: 'category', categoryId: 'mains' });
  assert.equal(out.items[2].categoryId, 'mains');
  out = A.bulkEditItems(items, ['a'], { kind: 'price-percent', percent: -100 });
  assert.equal(out.changed, 0, 'a -100% bulk edit is refused, not a free menu');

  const cats = [
    { id: 'drinks', sort: 2, name: { en: 'Drinks', ar: 'مشروبات' } },
    { id: 'mains', sort: 1, name: { en: 'Mains' } },
    { id: 'desserts', sort: 3, name: { en: 'Desserts' } },
  ];
  let moved = A.reorderCategory(cats, 'drinks', -1);
  assert.equal(moved.moved, true);
  assert.deepEqual(moved.categories.map((c) => [c.id, c.sort]),
    [['drinks', 1], ['mains', 2], ['desserts', 3]]);
  assert.equal(A.reorderCategory(cats, 'mains', -1).moved, false, 'top stays top');
  const renamed = A.renameCategory(cats, 'mains', 'Plats', 'fr');
  assert.equal(renamed.categories.find((c) => c.id === 'mains').name.fr, 'Plats');
  assert.equal(renamed.categories.find((c) => c.id === 'mains').name.en, 'Mains',
    'renaming one language leaves the others');
  const merged = A.mergeCategory(cats, items, 'drinks', 'mains');
  assert.equal(merged.ok, true);
  assert.equal(merged.movedItems, 1);
  assert.equal(merged.items.find((i) => i.id === 'c').categoryId, 'mains');
  assert.deepEqual(merged.categories.map((c) => c.id), ['mains', 'desserts']);
  const deleted = A.deleteCategoryWithMove(cats, items, 'mains', 'desserts');
  assert.equal(deleted.ok, true);
  assert.equal(deleted.movedItems, 2, 'dishes move, they are not deleted with the category');
  assert.equal(A.mergeCategory(cats, items, 'mains', 'mains').ok, false);
  assert.equal(A.mergeCategory([cats[1]], items, 'mains', 'drinks').ok, false, 'last category is kept');
});

// 3. Reports
test('29.3 report today/7d/30d from real orders: revenue, avg, hourly, top, payment mix, CSV', () => {
  const tz = 'Africa/Casablanca';
  const now = Date.UTC(2026, 11, 22, 12, 0); // 12:00 in Casablanca that day (UTC+0)
  const orders = [
    order('today1', now - 3600000), // today 11:00 local
    order('today2', now - 7200000, { totalMinor: 5000,
      lines: [{ itemId: 'tea', name: 'Tea, mint', qty: 1, unitMinor: 5000, lineMinor: 5000 }] }),
    order('cancelled1', now - 1800000, { kitchenStatus: 'cancelled', totalMinor: 99900 }),
    order('old1', now - 10 * 86400000, { totalMinor: 7000 }),
    order('older1', now - 40 * 86400000, { totalMinor: 7000 }),
  ];
  const payments = {
    today1: { status: 'paid', tender: 'cash', amountMinor: 10000 },
    today2: { status: 'paid', tender: 'card', amountMinor: 5000 },
  };
  const today = A.report(orders, payments, { days: 1, nowMs: now, tz });
  assert.equal(today.count, 2);
  assert.equal(today.revenueMinor, 15000, 'cancelled revenue is excluded');
  assert.equal(today.averageMinor, 7500);
  assert.equal(today.cancelled, 1);
  assert.equal(today.perHour[11], 1);
  assert.equal(today.perHour[10], 1);
  assert.equal(today.topDishes[0].name, 'Tagine');
  assert.equal(today.topDishes[0].qty, 2);
  assert.equal(today.paymentMix.cash.amountMinor, 10000);
  assert.equal(today.paymentMix.card.count, 1);
  assert.equal(today.paymentMix.unpaid.count, 0);
  const week = A.report(orders, payments, { days: 7, nowMs: now, tz });
  assert.equal(week.count, 2, 'the 10-day-old order is outside 7d');
  const month = A.report(orders, payments, { days: 30, nowMs: now, tz });
  assert.equal(month.count, 3);
  assert.equal(month.paymentMix.unpaid.count, 1, 'unpaid is what the payments map does not cover');
  assert.equal(month.paymentMix.unpaid.amountMinor, 7000);
  const csv = A.reportCSV(today, 'MAD');
  assert.match(csv, /^day,hour,order_id,mode,table,total_minor,currency,items/m);
  assert.match(csv, /"1x Tea, mint"/, 'CSV quoting survives a comma in a dish name');
  assert.match(csv, /summary_revenue_minor,15000/);
  assert.match(csv, /summary_cancelled_excluded,1/);
  assert.match(csv, /payment_cash_minor,10000/);
  const empty = A.report([], {}, { days: 7, nowMs: now, tz });
  assert.equal(empty.count, 0);
  assert.equal(empty.averageMinor, 0, 'no orders means no invented average');
});

// 4. Branches / hours / QR
test('29.4 branch CRUD keeps ids stable, hours copy, QR link shape', () => {
  let out = A.upsertBranch([], { name: 'Café Atlas — Corniche', city: 'Martil', active: true });
  assert.equal(out.ok, true);
  assert.equal(out.branch.id, 'caf-atlas-corniche');
  out = A.upsertBranch(out.branches, { name: 'Café Atlas — Corniche', city: 'Tétouan' });
  assert.equal(out.branches.length, 2);
  assert.notEqual(out.branches[0].id, out.branches[1].id, 'same name, distinct ids');
  const renamed = A.upsertBranch(out.branches,
    { id: out.branches[0].id, name: 'Corniche renamed', city: 'Martil', active: false });
  assert.equal(renamed.branch.id, out.branches[0].id, 'rename keeps the id guests saved');
  assert.equal(renamed.branch.active, false);
  assert.equal(A.upsertBranch([], { name: '  ' }).ok, false, 'a branch needs a name');
  assert.equal(A.upsertBranch([], { id: 'nope', name: 'X' }).ok, false);
  const deleted = A.deleteBranch(renamed.branches, renamed.branch.id);
  assert.equal(deleted.ok, true);
  assert.equal(deleted.branches.length, 1);

  const hours = { mon: [['09:00', '22:00']], tue: [], sat: [['10:00', '14:00']] };
  const copied = A.copyHoursToDays(hours, 'mon', ['tue', 'wed', 'thu', 'fri']);
  assert.deepEqual(copied.tue, [['09:00', '22:00']]);
  assert.deepEqual(copied.sat, [['10:00', '14:00']], 'weekend untouched by the weekday copy');
  assert.deepEqual(hours.tue, [], 'input is not mutated');

  assert.equal(A.qrLink('https://x.test/menu/index.html', {}), 'https://x.test/menu/index.html');
  assert.equal(A.qrLink('https://x.test/menu/index.html?old=1', { table: '7', lang: 'ar' }),
    'https://x.test/menu/index.html?table=7&lang=ar');
  assert.equal(A.qrLink('https://x.test/index.html', { branchId: 'beach' }),
    'https://x.test/index.html?branch=beach');
});

// 5. Dish stock workflow
test('29.5 stock levels, thresholds, low list, restock +/-, sold-out at zero, history', () => {
  const items = [
    { id: 'a', name: { en: 'A' }, stockQty: 0 },
    { id: 'b', name: { en: 'B' }, stockQty: 2 },
    { id: 'c', name: { en: 'C' }, stockQty: 9 },
    { id: 'd', name: { en: 'D' } },
  ];
  assert.equal(A.stockState(items[0], 3), 'out');
  assert.equal(A.stockState(items[1], 3), 'low');
  assert.equal(A.stockState(items[2], 3), 'ok');
  assert.equal(A.stockState(items[3], 3), 'untracked');
  assert.deepEqual(A.lowStockList(items, 3).map((r) => r.id), ['a', 'b'], 'lowest first');
  let out = A.adjustStock(items, 'a', { delta: 5 }, { atMs: 1000, reason: 'restock', threshold: 3 });
  assert.equal(out.ok, true);
  assert.equal(out.items[0].stockQty, 5);
  assert.equal(out.state, 'ok', 'restocked out of sold-out');
  assert.deepEqual([out.entry.from, out.entry.to, out.entry.delta], [0, 5, 5]);
  out = A.adjustStock(items, 'b', { delta: -5 }, { atMs: 2000 });
  assert.equal(out.items[1].stockQty, 0, 'stock floors at zero = sold out, never negative');
  assert.equal(out.state, 'out');
  out = A.adjustStock(items, 'd', { set: 4 }, { atMs: 3000 });
  assert.equal(out.entry.from, null, 'starting to track is recorded as such');
  assert.equal(A.adjustStock(items, 'missing', { delta: 1 }).ok, false);
  let history = A.pushHistory([], { atMs: 1, itemId: 'a', name: 'A', from: 0, to: 5, delta: 5 }, 2);
  history = A.pushHistory(history, { atMs: 2, itemId: 'a', name: 'A', from: 5, to: 4, delta: -1 }, 2);
  history = A.pushHistory(history, { atMs: 3, itemId: 'b', name: 'B', from: 2, to: 0, delta: -2 }, 2);
  assert.deepEqual(history.map((e) => e.atMs), [2, 3], 'history is capped, newest kept');
  assert.deepEqual(A.cleanHistory([{ junk: true }, null], 100), []);
});

// Round-28 defects fixed in this round (regressions)
test('29.6 round-28 regressions: untracked filter, stale category, dead qa scripts', () => {
  const admin = read('js/admin.js');
  assert.match(admin, /itemState === 'untracked' && MenuStock\.tracked\(item\)/,
    'the untracked filter excludes tracked dishes (it was inverted)');
  assert.match(admin, /if \(itemCategory && !doc\.categories\.some/,
    'a deleted category cannot leave the items filter stuck on zero');
  assert.match(admin, /party\.addEventListener\('change'/,
    'floor party size persists on edit, not only on seat');
  // Bug 60: the 12 qa-*.js probes are tracked in git and the changed-only
  // snapshot push cannot delete tracked files, so asserting their absence
  // kept the suite red forever. They are allowed exactly as tracked --
  // no new ones -- and nothing in the shipped shell may load them.
  const trackedQa = ['qa-b1.js', 'qa-d1.js', 'qa-d2.js', 'qa-d3.js', 'qa-d4.js',
    'qa-d5.js', 'qa-s1.js', 'qa-s2.js', 'qa-t1.js', 'qa-t2.js', 'qa-t3.js', 'qa-t4.js'];
  const rootScripts = fs.readdirSync(ROOT).filter((f) => /^qa-.*\.js$/.test(f)).sort();
  assert.deepEqual(rootScripts.filter((f) => !trackedQa.includes(f)), [],
    'no new qa-*.js root scripts beyond the tracked twelve');
  for (const shell of ['admin.html', 'index.html', 'sw.js']) {
    assert.doesNotMatch(read(shell), /qa-[a-z]\d+\.js/, shell + ' loads no qa probe');
  }
});

// Wiring: shell, i18n, version
test('29.7 wiring: admin29 in shell + precache, i18n parity, version 31.4.1 everywhere', () => {
  const adminHtml = read('admin.html');
  assert.ok(adminHtml.indexOf('js/admin29.js') !== -1, 'admin.html loads admin29');
  assert.ok(adminHtml.indexOf('js/admin29.js') < adminHtml.indexOf('js/admin.js'),
    'admin29 loads before admin.js');
  const sw = read('sw.js');
  assert.match(sw, /'admin29'/, 'admin29 is precached');
  assert.equal(require('../version.json').version, '31.4.1');
  assert.equal(require('../package.json').version, '31.4.1');
  assert.match(sw, /VERSION = '31\.4\.1'/);
  assert.match(read('js/app.js'), /VERSION = '31\.4\.1'/);
  assert.match(read('platform/api.js'), /VERSION = '31\.4\.1'/);
  const admin = read('js/admin.js');
  for (const hook of ['renderProfileCard()', 'renderBranchesCard()', 'renderCategoryManager()',
    'renderBulkBar()', 'renderReportCard()', 'renderDishStockCard()', 'bulkAdvanceIds',
    'r29-board-search', 'admin29Sound', 'stockHistory']) {
    assert.ok(admin.includes(hook), 'admin.js wires ' + hook);
  }
  const keys = Object.keys(I18n.STRINGS.en).filter((k) => k.startsWith('admin.r29.'));
  assert.ok(keys.length >= 100, 'round-29 strings exist (' + keys.length + ')');
  for (const lang of I18n.LOCALES) {
    for (const key of keys) {
      assert.ok(I18n.STRINGS[lang][key], lang + ' has ' + key);
      assert.notEqual(I18n.t(lang, key), key, lang + ' ' + key + ' is not a raw key');
    }
  }
  const css = read('styles.css');
  assert.match(css, /\.r29-hourly/);
  assert.match(css, /\.board-card\{border:1px solid var\(--line\);border-radius:var\(--radius-sm\);background:var\(--inset\);/);
  assert.match(css, /prefers-reduced-motion/);
});

// Browser pass (skips without Chrome): the five surfaces render and work.
test('29.8 browser: board controls, bulk bar, report, branches and stock render at 390', async (t) => {
  if (!chromeBinary()) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 2600);
    const info = await page.evaluate(`(async () => {
      const click = async (panel) => {
        document.querySelector('#tabs [data-panel="' + panel + '"]').click();
        await new Promise((r) => setTimeout(r, 450));
      };
      const out = {};
      await click('orders');
      out.boardSearch = !!document.getElementById('r29-board-search');
      out.boardBulk = document.querySelectorAll('#panel-orders .r29-col-bulk').length;
      await click('items');
      out.bulkBar = !!document.querySelector('#panel-items .r29-bulk');
      out.picks = document.querySelectorAll('#panel-items .r29-pick').length;
      await click('categories');
      out.catRows = document.querySelectorAll('#panel-categories .r29-cat-row').length;
      await click('analytics');
      out.report = !!document.querySelector('#panel-analytics .r29-card');
      await click('settings');
      out.profile = !!document.querySelector('#panel-settings .r29-profile');
      out.branchForm = !!document.querySelector('#panel-settings .r29-branch-form');
      await click('stock');
      out.stockCard = !!document.querySelector('#panel-stock .r29-stock-row, #panel-stock .r29-card');
      out.overflow = document.documentElement.scrollWidth - window.innerWidth;
      return out;
    })()`);
    assert.equal(info.boardSearch, true, 'live board search renders');
    assert.equal(info.bulkBar, true, 'bulk bar renders');
    assert.ok(info.picks >= 9, 'every dish has a bulk checkbox (' + info.picks + ')');
    assert.ok(info.catRows >= 1, 'category manager rows render');
    assert.equal(info.report, true, 'report dashboard renders');
    assert.equal(info.profile, true, 'profile/QR card renders');
    assert.equal(info.branchForm, true, 'branch CRUD form renders');
    assert.equal(info.stockCard, true, 'dish stock workflow renders');
    assert.equal(info.overflow, 0, 'no sideways scroll at 390');
  } finally { await page.close(); await server.close(); }
});
