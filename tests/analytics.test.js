// Round 3: analytics over the order log, in the restaurant timezone.
const test = require('node:test');
const assert = require('node:assert/strict');
const analytics = require('../js/analytics.js');
const orders = require('../js/orders.js');
const hours = require('../js/hours.js');

const TZ = 'Africa/Casablanca';
const local = (y, m, d, h, min) => hours.localToUtc(TZ, y, m, d, h, min);
const order = (atMs, totalMinor, lines) => ({ id: 'o' + atMs, atMs, table: '1', totalMinor, lines });
const line = (name, qty, unitMinor) => ({ itemId: name.toLowerCase(), name, qty, unitMinor, lineMinor: unitMinor * qty });

// Three days of hand-computed data: 18th (2 orders), 17th (1), 15th (1).
const NOW = local(2026, 12, 18, 21, 0);
const LOG = [
  order(local(2026, 12, 18, 12, 30), 16000, [line('Tagine', 2, 8000)]),
  order(local(2026, 12, 18, 12, 45), 2300, [line('Mint Tea', 1, 2300)]),
  order(local(2026, 12, 17, 20, 0), 2500, [line('Harira', 1, 2500)]),
  order(local(2026, 12, 15, 19, 0), 8500, [line('Couscous', 1, 7000), line('Mint Tea', 1, 1500)]),
];

test('per-day counts and revenue match hand-computed values', () => {
  const report = analytics.report(LOG, { days: 7, nowMs: NOW, tz: TZ });
  const day = (k) => report.byDay.find((d) => d.day === k);
  assert.equal(day('2026-12-18').count, 2);
  assert.equal(day('2026-12-18').revenueMinor, 18300);
  assert.equal(day('2026-12-17').count, 1);
  assert.equal(day('2026-12-17').revenueMinor, 2500);
  assert.equal(day('2026-12-15').revenueMinor, 8500);
  assert.equal(day('2026-12-16').count, 0, 'a quiet day is present with zeros');
  assert.equal(report.byDay.length, 7);
  assert.equal(report.total.count, 4);
  assert.equal(report.total.revenueMinor, 29300);
  assert.equal(report.averageMinor, 7325);
});

test('top items are ranked by quantity and then revenue, ties broken by name', () => {
  const report = analytics.report(LOG, { days: 7, nowMs: NOW, tz: TZ });
  assert.equal(report.topItems[0].name, 'Tagine');
  assert.equal(report.topItems[0].qty, 2);
  assert.equal(report.topItems[1].name, 'Mint Tea');
  assert.equal(report.topItems[1].qty, 2);
  assert.equal(report.topItems[1].revenueMinor, 3800);
  const tied = analytics.report([
    order(local(2026, 12, 18, 10, 0), 1000, [line('Zebra', 1, 500), line('Apple', 1, 500)]),
  ], { days: 7, nowMs: NOW, tz: TZ });
  assert.deepEqual(tied.topItems.map((i) => i.name), ['Apple', 'Zebra'], 'a full tie falls back to the name');
  assert.equal(report.topByRevenue[0].name, 'Tagine');
  assert.equal(report.topByRevenue[1].name, 'Couscous');
});

test('busiest hour is in the restaurant timezone, earliest hour wins a tie', () => {
  const report = analytics.report(LOG, { days: 7, nowMs: NOW, tz: TZ });
  assert.equal(report.busiestHour.count, 2);
  assert.equal(report.busiestHour.hour, 12, 'two orders at 12:xx local is the busiest hour');
  const tie = analytics.report([
    order(local(2026, 12, 18, 9, 0), 100, [line('A', 1, 100)]),
    order(local(2026, 12, 18, 21, 0), 100, [line('A', 1, 100)]),
  ], { days: 7, nowMs: NOW, tz: TZ });
  assert.equal(tie.busiestHour.hour, 9);
});

test('switching 7 to 30 days changes the window only', () => {
  const week = analytics.report(LOG, { days: 7, nowMs: NOW, tz: TZ });
  const month = analytics.report(LOG, { days: 30, nowMs: NOW, tz: TZ });
  assert.equal(month.byDay.length, 30);
  assert.equal(week.total.count, month.total.count);
  assert.equal(week.total.revenueMinor, month.total.revenueMinor);
  assert.equal(week.byDay[week.byDay.length - 1].day, month.byDay[29].day);
  assert.equal(month.from, '2026-11-19');
});

test('an order just before local midnight lands on the day before', () => {
  const log = [
    order(local(2026, 12, 17, 23, 59), 1000, [line('A', 1, 1000)]),
    order(local(2026, 12, 18, 0, 1), 2000, [line('A', 1, 2000)]),
  ];
  const report = analytics.report(log, { days: 7, nowMs: local(2026, 12, 18, 12, 0), tz: TZ });
  const day = (k) => report.byDay.find((d) => d.day === k);
  assert.equal(day('2026-12-17').revenueMinor, 1000);
  assert.equal(day('2026-12-18').revenueMinor, 2000);
});

test('day buckets survive a clock change: the window is still seven local days', () => {
  // 2026-03-22 is a 23-hour day in Africa/Casablanca (00:00 -> 01:00 local).
  const now = local(2026, 3, 23, 0, 30);
  const report = analytics.report([
    order(local(2026, 3, 22, 20, 0), 4000, [line('A', 1, 4000)]),
    order(local(2026, 3, 23, 0, 10), 5000, [line('A', 1, 5000)]),
  ], { days: 7, nowMs: now, tz: TZ });
  assert.deepEqual(report.byDay.map((d) => d.day), ['2026-03-17', '2026-03-18', '2026-03-19', '2026-03-20', '2026-03-21', '2026-03-22', '2026-03-23']);
  assert.equal(report.byDay[5].revenueMinor, 4000);
  assert.equal(report.byDay[6].revenueMinor, 5000);
});

test('the average rounds to the nearest minor unit and an empty log is honest', () => {
  const report = analytics.report([order(local(2026, 12, 18, 10, 0), 10000, [line('A', 3, 3333)])], { days: 7, nowMs: NOW, tz: TZ });
  assert.equal(report.averageMinor, 10000);
  const empty = analytics.report([], { days: 7, nowMs: NOW, tz: TZ });
  assert.equal(empty.total.count, 0);
  assert.equal(empty.averageMinor, 0);
  assert.equal(empty.topItems.length, 0);
  assert.equal(empty.busiestHour, null);
  assert.equal(empty.byDay.length, 7);
  const thirds = analytics.report([order(local(2026, 12, 18, 10, 0), 100, [line('A', 1, 100)]), order(local(2026, 12, 18, 11, 0), 100, [line('A', 1, 100)]), order(local(2026, 12, 18, 12, 0), 100, [line('A', 1, 100)])], { days: 7, nowMs: NOW, tz: TZ });
  assert.equal(thirds.averageMinor, 100);
});

test('today matches the Orders tab summary for the same log', () => {
  const report = analytics.report(LOG, { days: 7, nowMs: NOW, tz: TZ });
  const summary = orders.summarize(LOG, NOW, TZ);
  const today = report.byDay[report.byDay.length - 1];
  assert.equal(today.count, summary.today.count);
  assert.equal(today.revenueMinor, summary.today.revenueMinor);
  const yesterday = report.byDay[report.byDay.length - 2];
  assert.equal(yesterday.count, summary.yesterday.count);
  assert.equal(yesterday.revenueMinor, summary.yesterday.revenueMinor);
});

test('malformed orders and lines are ignored, not counted', () => {
  const report = analytics.report([null, { atMs: 'x' }, { atMs: 1, totalMinor: 1.5 }, order(local(2026, 12, 18, 10, 0), 1000, [{ name: 'A', qty: 0 }, null, { name: 'B', qty: 2, unitMinor: 500 }])], { days: 7, nowMs: NOW, tz: TZ });
  assert.equal(report.total.count, 1);
  assert.equal(report.topItems.length, 1);
  assert.equal(report.topItems[0].qty, 2);
  assert.equal(report.topItems[0].revenueMinor, 1000);
});
