// Round 10, tasks 3+4: daypart-aware analytics and close, split-bill
// sharing. Acceptance from TASKS.md asserted directly: two orders of one
// dish at different daypart prices show two prices and one combined
// quantity; a day with no dayparts matches the pre-round-10 figures
// byte-for-byte; reopening a logged order shows the saved split; the
// printed sheet lists every person and the total and states no payment
// was taken; the optional link is checksummed and refuses tampering.
const test = require('node:test');
const assert = require('node:assert/strict');
const analytics = require('../js/analytics.js');
const close = require('../js/close.js');
const split = require('../js/split.js');
const print = require('../js/print.js');
const hours = require('../js/hours.js');
const money = require('../js/money.js');
const store = require('../js/store.js');
const share = require('../js/share.js');

const TZ = 'Africa/Casablanca';
const local = (y, m, d, h, min) => hours.localToUtc(TZ, y, m, d, h, min);
const line = (name, qty, unitMinor) => ({
  itemId: name.toLowerCase().replace(' ', '-'), name, qty, unitMinor,
  lineMinor: unitMinor * qty,
});

// Friday 2026-12-18. The lunch price rule deliberately disagrees with what
// was paid: reporting uses the recorded price, never today's rules.
const DAYPARTS = [
  { id: 'breakfast', name: { en: 'Breakfast' }, from: '07:00', to: '11:00' },
  {
    id: 'lunch', name: { en: 'Lunch' }, days: ['mon', 'tue', 'wed', 'thu', 'fri'],
    from: '12:00', to: '15:00',
    price: { items: { tagine: { kind: 'set', value: 1 } } },
  },
  { id: 'dinner', name: { en: 'Dinner' }, from: '18:00', to: '22:00' },
];
const NOW = local(2026, 12, 18, 21, 0);
const LOG = [
  { id: 'lunch-1', atMs: local(2026, 12, 18, 12, 30), totalMinor: 6000, lines: [line('Tagine', 1, 6000)] },
  { id: 'dinner-1', atMs: local(2026, 12, 18, 19, 0), totalMinor: 16000, lines: [line('Tagine', 2, 8000)] },
  { id: 'boundary', atMs: local(2026, 12, 18, 15, 0), totalMinor: 8000, lines: [line('Tagine', 1, 8000)] },
  { id: 'outside', atMs: local(2026, 12, 18, 16, 0), totalMinor: 1500, lines: [line('Mint Tea', 1, 1500)] },
];

// ------------------------------------------------------------- attribution
test('attribution: the window at the order timestamp, start in, end out', () => {
  const at = (h, min, d = 18) => analytics.daypartAt(DAYPARTS, local(2026, 12, d, h, min), TZ);
  assert.equal(at(12, 0).id, 'lunch');
  assert.equal(at(14, 59).id, 'lunch');
  assert.equal(at(15, 0), null, 'the end minute belongs to no window');
  assert.equal(at(11, 59), null);
  assert.equal(at(8, 0, 19).id, 'breakfast', 'Saturday breakfast still runs');
  assert.equal(at(12, 30, 19), null, 'Saturday has no lunch window');
  assert.equal(analytics.daypartAt([], NOW, TZ), null);
  assert.equal(analytics.daypartAt(DAYPARTS, 'soon', TZ), null);
});

test('attribution is timezone-aware: 11:30 UTC is lunch in Paris, not in UTC', () => {
  const instant = Date.UTC(2026, 11, 18, 11, 30); // 12:30 in Europe/Paris
  assert.equal(analytics.daypartAt(DAYPARTS, instant, 'Europe/Paris').id, 'lunch');
  assert.equal(analytics.daypartAt(DAYPARTS, instant, 'UTC'), null);
  const attributed = analytics.attributeOrder(LOG[0], DAYPARTS, TZ);
  assert.equal(attributed.orderId, 'lunch-1');
  assert.equal(attributed.day, '2026-12-18');
  assert.equal(attributed.daypartId, 'lunch');
  assert.deepEqual(analytics.attributeOrder(null, DAYPARTS, TZ),
    { orderId: '', atMs: null, day: null, daypartId: null, daypart: null });
});

test('attribution: a past-midnight window keeps its starting weekday', () => {
  const late = [{ id: 'late', name: { en: 'Late' }, days: ['fri'], from: '22:00', to: '02:00' }];
  const at = (d, h) => analytics.daypartAt(late, local(2026, 12, d, h, 0), TZ);
  assert.equal(at(18, 23).id, 'late', 'Friday night');
  assert.equal(at(19, 1).id, 'late', 'Saturday 01:00 is still Friday night');
  assert.equal(at(19, 3), null);
  assert.equal(at(20, 1), null, 'Sunday 01:00 would need a Saturday window');
  assert.equal(close.daypartAt(late, local(2026, 12, 19, 1, 0), TZ).id, 'late');
});

test('effectiveDayparts drops unusable windows and duplicate ids, first wins', () => {
  const parts = analytics.effectiveDayparts([
    DAYPARTS[1], { ...DAYPARTS[1], from: '09:00', to: '10:00' },
    { id: '', from: '09:00', to: '10:00' }, { id: 'bad', from: 'x', to: '10:00' },
    { id: 'flat', from: '10:00', to: '10:00' }, null, 'lunch',
  ]);
  assert.deepEqual(parts.map((p) => p.id), ['lunch']);
  assert.equal(parts[0].from, '12:00');
  assert.deepEqual(analytics.effectiveDayparts(undefined), []);
  assert.deepEqual(close.effectiveDayparts(DAYPARTS).map((p) => p.id),
    ['breakfast', 'lunch', 'dinner']);
});

// --------------------------------------------------------------- analytics
test('analytics acceptance: one dish, two daypart prices, one combined quantity', () => {
  const report = analytics.report(LOG, { days: 7, nowMs: NOW, tz: TZ, dayparts: DAYPARTS });
  const tagine = report.topItems.find((item) => item.id === 'tagine');
  assert.equal(tagine.qty, 4, 'combined across lunch, dinner and the boundary order');
  assert.equal(tagine.revenueMinor, 30000);
  assert.deepEqual(tagine.prices, [
    { unitMinor: 6000, qty: 1, revenueMinor: 6000 },
    { unitMinor: 8000, qty: 3, revenueMinor: 24000 },
  ], 'two prices as paid — the lunch rule (set 1) is not re-applied');
  const byId = Object.fromEntries(report.byDaypart.map((b) => [b.daypartId, b]));
  assert.deepEqual(report.byDaypart.map((b) => b.daypartId),
    ['breakfast', 'lunch', 'dinner', null], 'document order, outside last');
  assert.equal(byId.breakfast.count, 0, 'a quiet window shows with zeros');
  assert.equal(byId.breakfast.revenueMinor, 0);
  assert.deepEqual(byId.breakfast.topItems, []);
  assert.equal(byId.lunch.count, 1);
  assert.equal(byId.lunch.revenueMinor, 6000);
  assert.equal(byId.lunch.averageMinor, 6000);
  assert.deepEqual(byId.lunch.topItems[0].prices,
    [{ unitMinor: 6000, qty: 1, revenueMinor: 6000 }]);
  assert.equal(byId.dinner.count, 1);
  assert.equal(byId.dinner.revenueMinor, 16000);
  assert.deepEqual(byId.dinner.topItems[0].prices,
    [{ unitMinor: 8000, qty: 2, revenueMinor: 16000 }]);
  assert.equal(byId.null.count, 2, 'the 15:00 boundary order is outside lunch');
  assert.equal(byId.null.revenueMinor, 9500);
  assert.equal(report.byDaypart.reduce((s, b) => s + b.count, 0), report.total.count);
  assert.equal(report.byDaypart.reduce((s, b) => s + b.revenueMinor, 0),
    report.total.revenueMinor);
  assert.equal(report.total.revenueMinor, 31500);
});

test('analytics with dayparts leaves every pre-existing figure unchanged', () => {
  const plain = analytics.report(LOG, { days: 7, nowMs: NOW, tz: TZ });
  const splitReport = analytics.report(LOG, { days: 7, nowMs: NOW, tz: TZ, dayparts: DAYPARTS });
  const { byDaypart, ...rest } = splitReport;
  const stripPrices = (items) => items.map(({ prices, ...item }) => item);
  assert.deepEqual({
    ...rest,
    topItems: stripPrices(rest.topItems),
    topByRevenue: stripPrices(rest.topByRevenue),
  }, plain);
});

test('analytics acceptance: no dayparts matches the old report byte-for-byte', () => {
  const orders = [LOG[0]];
  const opts = { days: 7, nowMs: NOW, tz: TZ };
  const expected = {
    days: 7, tz: TZ, from: '2026-12-12', to: '2026-12-18',
    byDay: [
      { day: '2026-12-12', count: 0, revenueMinor: 0 },
      { day: '2026-12-13', count: 0, revenueMinor: 0 },
      { day: '2026-12-14', count: 0, revenueMinor: 0 },
      { day: '2026-12-15', count: 0, revenueMinor: 0 },
      { day: '2026-12-16', count: 0, revenueMinor: 0 },
      { day: '2026-12-17', count: 0, revenueMinor: 0 },
      { day: '2026-12-18', count: 1, revenueMinor: 6000 },
    ],
    total: { count: 1, revenueMinor: 6000 }, averageMinor: 6000,
    topItems: [{ id: 'tagine', name: 'Tagine', qty: 1, revenueMinor: 6000 }],
    topByRevenue: [{ id: 'tagine', name: 'Tagine', qty: 1, revenueMinor: 6000 }],
    busiestHour: { hour: 12, count: 1 },
    perHour: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    logCount: 1, ready: { count: 0, averageMinutes: null }, capped: false,
  };
  assert.equal(JSON.stringify(analytics.report(orders, opts)), JSON.stringify(expected));
  for (const dayparts of [undefined, null, [], [{ id: 'x', from: 'bad', to: '15:00' }]]) {
    assert.equal(JSON.stringify(analytics.report(orders, { ...opts, dayparts })),
      JSON.stringify(expected), 'dayparts=' + JSON.stringify(dayparts));
  }
});

test('analytics: an unknown unit price is a null price row, never invented', () => {
  const orders = [{
    id: 'legacy', atMs: local(2026, 12, 18, 12, 30), totalMinor: 1000,
    lines: [{ itemId: 'soup', name: 'Soup', qty: 3, lineMinor: 1000 }],
  }];
  const report = analytics.report(orders, { days: 7, nowMs: NOW, tz: TZ, dayparts: DAYPARTS });
  assert.deepEqual(report.topItems[0].prices,
    [{ unitMinor: null, qty: 3, revenueMinor: 1000 }]);
  const divided = analytics.report([{
    id: 'legacy2', atMs: local(2026, 12, 18, 12, 30), totalMinor: 900,
    lines: [{ itemId: 'soup', name: 'Soup', qty: 3, lineMinor: 900 }],
  }], { days: 7, nowMs: NOW, tz: TZ, dayparts: DAYPARTS });
  assert.deepEqual(divided.topItems[0].prices,
    [{ unitMinor: 300, qty: 3, revenueMinor: 900 }], 'exact division recovers the price');
});

// ------------------------------------------------------------------- close
const CLOSE_LOG = [
  {
    id: 'lunch-1', atMs: local(2026, 12, 18, 12, 30), currency: 'MAD',
    subtotalMinor: 6000, discountMinor: 0, taxMinor: 600, serviceMinor: 0,
    deliveryMinor: 0, totalMinor: 6600, lines: [line('Tagine', 1, 6000)],
  },
  {
    id: 'dinner-1', atMs: local(2026, 12, 18, 19, 0), currency: 'MAD',
    subtotalMinor: 16000, discountMinor: 1000, taxMinor: 1500, serviceMinor: 500,
    deliveryMinor: 0, totalMinor: 17000, lines: [line('Tagine', 2, 8000)],
  },
  {
    id: 'outside', atMs: local(2026, 12, 18, 16, 0), currency: 'MAD',
    subtotalMinor: 1500, discountMinor: 0, taxMinor: 0, serviceMinor: 0,
    deliveryMinor: 2000, totalMinor: 3500, lines: [line('Mint Tea', 1, 1500)],
  },
];
const CLOSE_OPTS = {
  day: '2026-12-18', tz: TZ, closedAtMs: local(2026, 12, 18, 23, 0),
  id: 'close-18', currency: 'MAD', profileId: 'cafe-1',
};

test('close acceptance: the daily close splits by daypart and sums back', () => {
  const frozen = close.buildClose(CLOSE_LOG, { ...CLOSE_OPTS, dayparts: DAYPARTS });
  assert.equal(frozen.count, 3);
  assert.equal(frozen.totalMinor, 27100);
  const byId = Object.fromEntries(frozen.byDaypart.map((b) => [b.daypartId, b]));
  assert.deepEqual(frozen.byDaypart.map((b) => b.daypartId),
    ['breakfast', 'lunch', 'dinner', null]);
  assert.equal(byId.breakfast.count, 0);
  assert.deepEqual(byId.breakfast.orderIds, []);
  assert.equal(byId.breakfast.firstAtMs, null);
  assert.deepEqual(byId.lunch.orderIds, ['lunch-1']);
  assert.equal(byId.lunch.totalMinor, 6600);
  assert.equal(byId.lunch.taxMinor, 600);
  assert.deepEqual(byId.lunch.topItems[0].prices,
    [{ unitMinor: 6000, qty: 1, revenueMinor: 6000 }]);
  assert.equal(byId.dinner.totalMinor, 17000);
  assert.equal(byId.dinner.discountMinor, 1000);
  assert.equal(byId.dinner.serviceMinor, 500);
  assert.equal(byId.null.totalMinor, 3500);
  assert.equal(byId.null.deliveryMinor, 2000);
  for (const field of ['count', 'subtotalMinor', 'discountMinor', 'taxMinor',
    'serviceMinor', 'deliveryMinor', 'totalMinor']) {
    assert.equal(frozen.byDaypart.reduce((s, b) => s + b[field], 0), frozen[field], field);
  }
  const tagine = frozen.topItems.find((item) => item.id === 'tagine');
  assert.equal(tagine.qty, 3, 'one combined quantity on the close too');
  assert.deepEqual(tagine.prices, [
    { unitMinor: 6000, qty: 1, revenueMinor: 6000 },
    { unitMinor: 8000, qty: 2, revenueMinor: 16000 },
  ]);
  assert.equal(close.validClose(frozen), true);
  const viaCloseDay = close.closeDay([], CLOSE_LOG, { ...CLOSE_OPTS, dayparts: DAYPARTS });
  assert.equal(viaCloseDay.ok, true);
  assert.deepEqual(viaCloseDay.close.byDaypart, frozen.byDaypart,
    'closeDay passes dayparts through');
});

test('close acceptance: no dayparts matches the old record byte-for-byte', () => {
  const perHour = new Array(24).fill(0);
  perHour[12] = 1; perHour[16] = 1; perHour[19] = 1;
  const expected = {
    id: 'close-18', day: '2026-12-18', closedAtMs: CLOSE_OPTS.closedAtMs,
    reopenedAtMs: null, reopenCount: 0,
    orderIds: ['lunch-1', 'outside', 'dinner-1'], count: 3,
    subtotalMinor: 23500, discountMinor: 1000, taxMinor: 2100,
    serviceMinor: 500, deliveryMinor: 2000, totalMinor: 27100,
    topItems: [
      { id: 'tagine', name: 'Tagine', qty: 3, revenueMinor: 22000 },
      { id: 'mint-tea', name: 'Mint Tea', qty: 1, revenueMinor: 1500 },
    ],
    perHour,
    firstAtMs: CLOSE_LOG[0].atMs, lastAtMs: CLOSE_LOG[1].atMs,
    currency: 'MAD', profileId: 'cafe-1',
  };
  assert.equal(JSON.stringify(close.buildClose(CLOSE_LOG, CLOSE_OPTS)),
    JSON.stringify(expected));
  for (const dayparts of [undefined, null, [], [{ id: 'x', from: 'bad', to: '15:00' }]]) {
    assert.equal(JSON.stringify(close.buildClose(CLOSE_LOG, { ...CLOSE_OPTS, dayparts })),
      JSON.stringify(expected), 'dayparts=' + JSON.stringify(dayparts));
  }
});

test('close storage: a daypart close round-trips, an old close still loads', () => {
  store.remove(close.KEY); store.remove(close.MARKER);
  const withParts = close.buildClose(CLOSE_LOG, { ...CLOSE_OPTS, dayparts: DAYPARTS });
  const plain = close.buildClose(CLOSE_LOG, { ...CLOSE_OPTS, id: 'close-old' });
  assert.equal(close.saveCloses([plain, withParts]), true);
  const loaded = close.loadCloses();
  assert.equal(loaded.notice, null);
  assert.deepEqual(loaded.closes, [plain, withParts]);
  assert.equal(close.validClose({ ...withParts, byDaypart: [{ daypartId: 'lunch' }] }),
    false, 'a malformed bucket is not a valid close');
  store.remove(close.KEY); store.remove(close.MARKER);
});

// ------------------------------------------------------------------- split
const SPLIT_ORDER = {
  id: 'o-split', atMs: local(2026, 12, 18, 19, 30), table: '7', currency: 'MAD',
  totalMinor: 11800, profileId: 'cafe-1',
  lines: [line('Tagine', 1, 8000), line('Mint Tea', 2, 1500)],
};
const LABELS = {
  title: 'Split the bill', person: 'Person {n}', total: 'Total',
  lines: 'lines {list}', extras: 'Shared extras',
  note: 'Split on this device only — no payment is taken.',
};
const fmt = (minor) => money.formatMoney(minor, 'MAD', 'en');
const cleanSplitStore = () => { store.remove(split.KEY); store.remove(split.MARKER); };

test('split acceptance: reopening a logged order shows the saved split', () => {
  cleanSplitStore();
  const result = split.lineShares(SPLIT_ORDER, { assignments: { 0: 1, 1: 2 }, people: 2 });
  assert.deepEqual(result.shares.map((s) => s.minor), [8400, 3400]);
  const saved = split.saveSplit(SPLIT_ORDER, result, { savedAtMs: 123456 });
  assert.equal(saved.ok, true);
  assert.equal(saved.persisted, true);
  assert.equal(saved.split.v, 1);
  assert.equal(saved.split.profileId, 'cafe-1');
  assert.deepEqual(saved.split.assignments, { 0: 1, 1: 2 },
    'assignments kept so the editor reopens as it was left');
  // "Later": nothing in hand but the order id and its profile.
  const reopened = split.loadSplit(SPLIT_ORDER.id, SPLIT_ORDER.profileId);
  assert.deepEqual(reopened, saved.split);
  assert.equal(split.loadSplit(SPLIT_ORDER.id, 'cafe-2'), null, 'other café, no split');
  assert.deepEqual(split.loadSplit(SPLIT_ORDER.id), saved.split,
    'profile omitted matches any profile');
  // Copy again: regenerated text is the original summary, word for word.
  assert.equal(split.summaryForSaved(reopened, { labels: LABELS, format: fmt }),
    split.summary(result, { labels: LABELS, format: fmt }));
  assert.deepEqual(split.resultFromSaved(reopened), result);
  cleanSplitStore();
});

test('split storage is profile-scoped like feedback: same order, two cafés', () => {
  cleanSplitStore();
  const lines = split.lineShares(SPLIT_ORDER, { assignments: { 0: 1, 1: 2 }, people: 2 });
  split.saveSplit(SPLIT_ORDER, lines, { savedAtMs: 1000 });
  split.saveSplit(SPLIT_ORDER, split.equalShares(11800, 2),
    { profileId: 'cafe-2', savedAtMs: 2000 });
  assert.equal(split.listSplits().splits.length, 2);
  assert.equal(split.listSplits().splits[0].profileId, 'cafe-2', 'newest first');
  assert.equal(split.listSplits('cafe-1').splits.length, 1);
  assert.equal(split.listSplits('').splits.length, 0, 'no no-profile record here');
  // Re-saving one profile replaces only its own record.
  const again = split.saveSplit(SPLIT_ORDER, split.equalShares(11800, 3), { savedAtMs: 3000 });
  assert.equal(again.ok, true);
  assert.deepEqual(again.split.shares.map((s) => s.minor), [3934, 3933, 3933]);
  assert.equal('assignments' in again.split, false, 'equal mode carries no assignments');
  assert.equal(split.listSplits().splits.length, 2);
  assert.equal(split.loadSplit('o-split', 'cafe-2').people, 2, 'the other café untouched');
  // Delete is exact: no profile named deletes only the no-profile record.
  assert.equal(split.deleteSplit('o-split').removed, 0);
  assert.equal(split.listSplits().splits.length, 2);
  assert.equal(split.deleteSplit('o-split', 'cafe-2').removed, 1);
  const gone = split.deleteSplit('o-split', 'cafe-2');
  assert.deepEqual({ ok: gone.ok, reason: gone.reason }, { ok: false, reason: 'not-found' });
  assert.equal(split.loadSplit('o-split', 'cafe-1').people, 3);
  cleanSplitStore();
});

test('split storage: a no-profile order saves, loads and deletes by default', () => {
  cleanSplitStore();
  const order = { id: 'o-plain', totalMinor: 999, currency: 'MAD', lines: [] };
  const saved = split.saveSplit(order, split.equalShares(999, 2), { savedAtMs: 5 });
  assert.equal(saved.ok, true);
  assert.equal('profileId' in saved.split, false, 'absent, not empty, like feedback');
  assert.deepEqual(split.loadSplit('o-plain', ''), saved.split);
  assert.equal(split.deleteSplit('o-plain').removed, 1);
  assert.equal(split.loadSplit('o-plain'), null);
  cleanSplitStore();
});

test('split refusals write nothing: bad result, stale total, no order', () => {
  cleanSplitStore();
  const unassigned = split.lineShares(SPLIT_ORDER, { assignments: { 0: 1 }, people: 2 });
  assert.deepEqual(split.saveSplit(SPLIT_ORDER, unassigned),
    { ok: false, reason: 'lines-unassigned' });
  assert.deepEqual(split.saveSplit(SPLIT_ORDER, split.equalShares(9999, 2)),
    { ok: false, reason: 'total-mismatch' }, 'a split of another bill is stale');
  assert.deepEqual(split.saveSplit({ totalMinor: 100 }, split.equalShares(100, 2)),
    { ok: false, reason: 'order-required' });
  assert.deepEqual(split.loadSplits(), { splits: [], notice: null });
  const tampered = {
    ...split.makeSavedSplit(SPLIT_ORDER, split.equalShares(11800, 2)),
    shares: [{ person: 1, minor: 1 }, { person: 2, minor: 1 }],
  };
  assert.equal(split.validSavedSplit(tampered), false, 'shares must sum to the total');
  assert.deepEqual(split.resultFromSaved(tampered), { ok: false, reason: 'invalid' });
  assert.equal(split.summaryForSaved(tampered, { labels: LABELS, format: fmt }), '');
  cleanSplitStore();
});

test('split storage: corrupt or oversized data is discarded with a notice', () => {
  cleanSplitStore();
  assert.deepEqual(split.loadSplits(), { splits: [], notice: null });
  split.saveSplits([]); // a prior save sets the marker, as in close.js
  store.save(split.KEY, { splits: [{ v: 1, orderId: 'broken' }] });
  assert.deepEqual(split.loadSplits(), { splits: [], notice: 'discarded' });
  assert.equal(split.loadSplits().notice, 'discarded', 'marker holds the notice');
  split.ackNotice();
  assert.deepEqual(split.loadSplits(), { splits: [], notice: null });
  const record = split.makeSavedSplit(SPLIT_ORDER, split.equalShares(11800, 2));
  store.save(split.KEY, {
    splits: [{ ...record, restaurantName: 'x'.repeat(split.MAX_BYTES + 1) }],
  });
  assert.deepEqual(split.loadSplits(), { splits: [], notice: 'discarded' });
  split.ackNotice(); cleanSplitStore();
});

test('split list surgery is pure: upsert, find, remove, prune', () => {
  const a = split.makeSavedSplit(SPLIT_ORDER, split.equalShares(11800, 2), { savedAtMs: 1 });
  const b = split.makeSavedSplit({ ...SPLIT_ORDER, id: 'o-2' },
    split.equalShares(11800, 2), { savedAtMs: 2 });
  let list = split.upsertSplit([], a);
  list = split.upsertSplit(list, b);
  list = split.upsertSplit(list, { ...a, savedAtMs: 3 });
  assert.deepEqual(list.map((r) => r.orderId), ['o-2', 'o-split'],
    'a re-save moves to the end, where prune keeps it');
  assert.deepEqual(split.upsertSplit(list, { nope: true }), list, 'invalid changes nothing');
  assert.equal(split.findSplit(list, 'o-split', 'cafe-1').savedAtMs, 3);
  assert.equal(split.findSplit(list, 'o-split', ''), null);
  assert.equal(split.removeSplit(list, 'o-split', 'cafe-1').length, 1);
  assert.equal(split.pruneSplits(list, 1).length, 1);
  assert.equal(split.CAP, 200);
});

// ------------------------------------------------------------------- print
class FakeEl {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.className = '';
    this.attrs = {}; this.ownText = '';
  }
  set textContent(value) { this.ownText = String(value); }
  get textContent() {
    return [this.ownText, ...this.children.map((c) => c.textContent)]
      .filter(Boolean).join(' ');
  }
  appendChild(child) { this.children.push(child); return child; }
  append(...children) { children.forEach((c) => this.appendChild(c)); }
  setAttribute(name, value) { this.attrs[name] = value; }
}
const fakeDoc = { createElement: (tag) => new FakeEl(tag) };

test('print acceptance: every person, the total, no payment taken', () => {
  const result = split.lineShares(SPLIT_ORDER, { assignments: { 0: 1, 1: 2 }, people: 2 });
  const saved = split.makeSavedSplit(SPLIT_ORDER, result, { savedAtMs: 42 });
  const model = print.buildSplitReceipt(saved, {
    restaurant: { name: { en: 'Café Atlas', ar: 'مقهى الأطلس' }, currency: 'MAD' },
    lang: 'en',
  });
  assert.equal(model.restaurant, 'Café Atlas');
  assert.equal(model.table, '7');
  assert.deepEqual(model.rows.map((r) => [r.label, r.minor, r.linesLabel]),
    [['Person 1', 8400, 'lines 1'], ['Person 2', 3400, 'lines 2']]);
  assert.equal(model.totalMinor, 11800);
  assert.equal(model.extrasMinor, 800);
  assert.equal(model.paid, false);
  assert.match(model.note, /no payment is taken/);
  assert.equal(model.valid, true);
  const sheet = print.renderSplitReceipt(model, fakeDoc);
  assert.equal(sheet.className, 'print-split-doc');
  assert.equal(sheet.attrs.dir, 'ltr');
  const text = sheet.textContent;
  for (const needle of ['Café Atlas', 'Person 1', fmt(8400), 'Person 2', fmt(3400),
    'Total', fmt(11800), 'no payment is taken']) {
    assert.ok(text.includes(needle), 'sheet shows ' + needle);
  }
  const arabic = print.buildSplitReceipt(saved, {
    restaurant: { name: { en: 'Café Atlas', ar: 'مقهى الأطلس' } }, lang: 'ar',
  });
  assert.equal(arabic.dir, 'rtl');
  assert.equal(arabic.restaurant, 'مقهى الأطلس');
  assert.match(arabic.note, /لا يتم أي دفع/);
  const bare = print.buildSplitReceipt(result, { lang: 'en', currency: 'MAD' });
  assert.equal(bare.rows.length, 2, 'a bare result prints too');
  assert.equal(bare.valid, true);
});

// -------------------------------------------------------------------- link
test('split link: checksummed round trip, profile stays on the device', async () => {
  const result = split.lineShares(SPLIT_ORDER, { assignments: { 0: 1, 1: 2 }, people: 2 });
  const saved = split.makeSavedSplit(SPLIT_ORDER, result, { savedAtMs: 42 });
  const encoded = await split.encode(saved, {
    restaurant: { name: { en: 'Café Atlas' } },
  });
  assert.equal(encoded.ok, true);
  assert.match(encoded.fragment, /^[ZJ][A-Za-z0-9_-]+$/);
  assert.ok(encoded.length < split.MAX_LINK);
  const url = split.link('https://x.example/index.html#m=old', encoded.fragment);
  assert.equal(url, 'https://x.example/index.html#s=' + encoded.fragment);
  assert.equal(split.readHash(new URL(url).hash), encoded.fragment);
  assert.equal(split.readHash('#t=abc'), '', 'a tracking link is not a split link');
  const decoded = await split.decode(encoded.fragment);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.split.orderId, 'o-split');
  assert.equal(decoded.split.mode, 'lines');
  assert.deepEqual(decoded.split.shares, saved.shares);
  assert.deepEqual(decoded.split.assignments, { 0: 1, 1: 2 });
  assert.equal(decoded.split.restaurantName, 'Café Atlas');
  assert.equal('profileId' in decoded.split, false, 'profile never travels');
  assert.equal(split.summaryForSaved(decoded.split, { labels: LABELS, format: fmt }),
    split.summary(result, { labels: LABELS, format: fmt }),
    'the decoded split copies again identically');
  const strict = await split.decode(encoded.fragment, (r) => r.currency === 'EUR');
  assert.deepEqual(strict, { ok: false, error: 'invalid' });
});

test('split link: one changed character is refused, unchecksummed too', async () => {
  const saved = split.makeSavedSplit(SPLIT_ORDER, split.equalShares(11800, 3),
    { savedAtMs: 42 });
  const encoded = await split.encode(saved);
  const middle = Math.floor(encoded.fragment.length / 2);
  const swapped = encoded.fragment.slice(0, middle) +
    (encoded.fragment[middle] === 'A' ? 'B' : 'A') + encoded.fragment.slice(middle + 1);
  assert.deepEqual(await split.decode(swapped), { ok: false, error: 'tampered' });
  // Legacy-style payload (no checksum): split links are new, so refused.
  const legacy = 'j' + share.toB64(new TextEncoder()
    .encode(JSON.stringify(split.snapshotSplit(saved))));
  assert.deepEqual(await split.decode(legacy), { ok: false, error: 'format' });
  const wrongPayload = await share.packText('{"nope":1}');
  assert.deepEqual(await split.decode(wrongPayload.fragment),
    { ok: false, error: 'format' }, 'valid envelope, wrong payload');
  assert.deepEqual(await split.decode(''), { ok: false, error: 'format' });
  assert.deepEqual(await split.decode('J' + 'A'.repeat(split.MAX_LINK)),
    { ok: false, error: 'too-long' });
  assert.deepEqual(await split.encode({ nope: true }), { ok: false, error: 'invalid' });
});

test('round-9 review: discounted line split never bills below zero', () => {
  const split = require('../js/split.js');
  const r = split.lineShares({ totalMinor: 900, lines: [{ name: 'a', qty: 1, lineMinor: 1000 }] },
    { assignments: { 0: 1 }, people: 2 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.shares.map((s) => s.minor), [900, 0]);
  assert.equal(split.reconcile(r, 900).ok, true);
});
