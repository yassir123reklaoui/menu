// Round 7: the weekly owner digest — Monday-to-Sunday in the restaurant
// timezone, the week-over-week deltas, and the WhatsApp text carrying the
// same numbers as the card.
const test = require('node:test');
const assert = require('node:assert/strict');
const digest = require('../js/digest.js');
const hours = require('../js/hours.js');
const money = require('../js/money.js');

const TZ = 'Africa/Casablanca';
const local = (y, m, d, h, min) => hours.localToUtc(TZ, y, m, d, h || 12, min || 0);
const MENU = {
 restaurant: { name: { en: 'Café Atlas' }, currency: 'MAD', timezone: TZ, locales: ['en', 'ar', 'fr', 'es'] },
 categories: [{ id: 'mains', name: { en: 'Mains', ar: 'أطباق', fr: 'Plats', es: 'Platos' } }],
 items: [{ id: 'tagine', categoryId: 'mains', name: { en: 'Tagine', ar: 'طاجين', fr: 'Tajine', es: 'Tajín' } }],
};
const order = (id, atMs, totalMinor, lines) => ({
 id, atMs, totalMinor, currency: 'MAD',
 lines: lines || [{ itemId: 'tagine', name: 'Tagine', qty: 1, unitMinor: totalMinor, lineMinor: totalMinor }],
});
// The week of Friday 18 December 2026 runs Monday 14th to Sunday 20th.
const NOW = local(2026, 12, 18, 18, 0);

test('the week runs Monday to Sunday in the restaurant timezone', () => {
  const week = digest.weekDays(NOW, TZ, 0);
  assert.equal(week.from, '2026-12-14');
  assert.equal(week.to, '2026-12-20');
  assert.equal(week.days.length, 7);
  const before = digest.weekDays(NOW, TZ, 1);
  assert.equal(before.from, '2026-12-07');
  assert.equal(before.to, '2026-12-13');
  const sunday = digest.weekDays(local(2026, 12, 20, 23, 0), TZ, 0);
  assert.equal(sunday.from, '2026-12-14', 'Sunday night still belongs to its own week');
  const monday = digest.weekDays(local(2026, 12, 21, 0, 30), TZ, 0);
  assert.equal(monday.from, '2026-12-21', 'Monday just after midnight starts the new week');
});

test('a week of orders: revenue, average, busiest day and hour, top items', () => {
  const orders = [
   order('a', local(2026, 12, 14, 12, 15), 10000),
   order('b', local(2026, 12, 14, 12, 45), 6000),
   order('c', local(2026, 12, 15, 20, 10), 8000, [
    { itemId: 'tagine', name: 'Tagine', qty: 2, unitMinor: 3000, lineMinor: 6000 },
    { itemId: 'tea', name: 'Mint Tea', qty: 1, unitMinor: 2000, lineMinor: 2000 },
   ]),
   order('old', local(2026, 12, 10, 12, 0), 5000),
  ];
  const report = digest.build({ orders, bookings: [], closes: [], menu: MENU, nowMs: NOW, tz: TZ });
  assert.equal(report.count, 3, 'the previous week is not counted');
  assert.equal(report.revenueMinor, 24000);
  assert.equal(report.averageMinor, 8000);
  assert.equal(report.busiestDay.day, '2026-12-14');
  assert.equal(report.busiestDay.count, 2);
  assert.equal(report.busiestHour.hour, 12);
  assert.equal(report.busiestHour.count, 2);
  assert.deepEqual(report.topItems.map((item) => item.name), ['Tagine', 'Mint Tea']);
  assert.equal(report.topItems[0].qty, 4, 'one + one + two plates of tagine');
  assert.equal(report.byDay.length, 7);
  assert.deepEqual(report.byDay.map((row) => row.count), [2, 1, 0, 0, 0, 0, 0]);
  assert.equal(report.empty, false);
});

test('week-over-week deltas compare with the same code over the previous week', () => {
  const orders = [
   order('a', local(2026, 12, 15, 12, 0), 20000),
   order('b', local(2026, 12, 9, 12, 0), 10000),
   order('c', local(2026, 12, 10, 12, 0), 10000),
  ];
  const report = digest.build({ orders, bookings: [], closes: [], menu: MENU, nowMs: NOW, tz: TZ });
  assert.equal(report.previous.count, 2);
  assert.equal(report.previous.revenueMinor, 20000);
  assert.equal(report.deltas.baseline, true);
  assert.equal(report.deltas.revenuePct, 0, '20000 vs 20000');
  assert.equal(report.deltas.countPct, -50, '1 order vs 2');
  assert.equal(report.deltas.averagePct, 100, '20000 average vs 10000');
});

test('a first week with nothing before it reports no baseline instead of +100%', () => {
  const orders = [order('a', local(2026, 12, 15, 12, 0), 20000)];
  const report = digest.build({ orders, bookings: [], closes: [], menu: MENU, nowMs: NOW, tz: TZ });
  assert.equal(report.deltas.baseline, false);
  assert.equal(report.deltas.revenuePct, null);
  assert.equal(report.deltas.countPct, null);
  assert.equal(report.deltas.averagePct, null);
  const empty = digest.build({ orders: [], bookings: [], closes: [], menu: MENU, nowMs: NOW, tz: TZ });
  assert.equal(empty.empty, true);
  assert.equal(empty.count, 0);
  assert.equal(empty.averageMinor, 0);
  assert.equal(empty.busiestDay, null);
  assert.equal(empty.busiestHour, null);
});

test('bookings, closes and translation gaps travel with the week', () => {
  const bookings = [
   { id: 'b1', atMs: local(2026, 12, 16, 20, 0), status: 'confirmed' },
   { id: 'b2', atMs: local(2026, 12, 17, 20, 0), status: 'declined' },
   { id: 'b3', atMs: local(2026, 12, 18, 20, 0), status: 'pending' },
   { id: 'b4', atMs: local(2026, 12, 4, 20, 0), status: 'confirmed' },
  ];
  const closes = [
   { id: 'c1', day: '2026-12-14', totalMinor: 16000, count: 2 },
   { id: 'c2', day: '2026-12-15', totalMinor: 8000, count: 1 },
   { id: 'c3', day: '2026-12-10', totalMinor: 9000, count: 1 },
  ];
  const orders = [order('a', local(2026, 12, 14, 12, 0), 16000), order('b', local(2026, 12, 15, 12, 0), 8000)];
  const report = digest.build({ orders, bookings, closes, menu: MENU, nowMs: NOW, tz: TZ });
  assert.deepEqual(report.bookings, { confirmed: 1, declined: 1, pending: 1 });
  assert.equal(report.closes.count, 2);
  assert.equal(report.closes.totalMinor, 24000);
  assert.equal(report.closes.lastDay, '2026-12-15');
  assert.equal(report.translationGaps.total, 3, 'the restaurant name is the only field missing its languages');
  assert.equal(report.translationGaps.byLanguage.ar, 1);
  assert.equal(report.translationGaps.byLanguage.fr, 1);
  assert.equal(report.translationGaps.byLanguage.es, 1);
});

test('the shareable text carries the same numbers as the card', () => {
  const orders = [order('a', local(2026, 12, 14, 12, 15), 10000), order('b', local(2026, 12, 15, 13, 30), 6000)];
  const report = digest.build({ orders, bookings: [], closes: [], menu: MENU, nowMs: NOW, tz: TZ });
  const text = digest.text(report, { lang: 'en', orders: 'Orders', revenue: 'Revenue', average: 'Average order', title: 'Week in review' });
  assert.match(text, /Week in review · 2026-12-14 → 2026-12-20/);
  assert.match(text, /Orders: 2/);
  assert.match(text, new RegExp('Revenue: ' + money.formatMoney(16000, 'MAD', 'en').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(text, /Average order: /);
  assert.match(text, /Top items: 2× Tagine/);
  assert.match(text, /No previous week to compare/);
  assert.doesNotMatch(text, /</, 'plain text, no markup');
  const withBaseline = digest.build({
   orders: orders.concat([order('c', local(2026, 12, 8, 12, 0), 8000)]),
   bookings: [], closes: [], menu: MENU, nowMs: NOW, tz: TZ,
  });
  const baselineText = digest.text(withBaseline, { lang: 'en' });
  assert.match(baselineText, /vs last week: Revenue \+100%/, 'the same numbers, signed');
});

test('weeksAgo selects an earlier week and its own previous week', () => {
  const orders = [order('a', local(2026, 12, 9, 12, 0), 7000), order('b', local(2026, 12, 16, 12, 0), 9000)];
  const last = digest.build({ orders, bookings: [], closes: [], menu: MENU, nowMs: NOW, tz: TZ, weeksAgo: 1 });
  assert.equal(last.from, '2026-12-07');
  assert.equal(last.count, 1);
  assert.equal(last.revenueMinor, 7000);
  assert.equal(last.previous.from, '2026-11-30');
  assert.equal(last.deltas.baseline, false, 'nothing the week before that');
});

test('signed percentages are readable and never invent a number', () => {
  assert.equal(digest.signedPct(12.5), '+12.5%');
  assert.equal(digest.signedPct(-3), '-3%');
  assert.equal(digest.signedPct(0), '0%');
  assert.equal(digest.signedPct(null), null);
  assert.equal(digest.pctChange(10, 0), null);
  assert.equal(digest.pctChange(15, 10), 50);
});
