// Digest: one week of the restaurant, for the owner. Pure aggregation over the
// logs that already exist (orders, bookings, closes) plus the menu's remaining
// translation gaps, in the restaurant timezone, integer minor units.
//
// The week runs Monday 00:00 to Sunday 23:59 local time. Week-over-week
// deltas are only reported when the previous week actually had orders; with
// nothing to compare against they are null and the UI says "no baseline"
// instead of printing a meaningless +100%.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const money = isNode ? require('./money.js') : root.MenuMoney;
 const translations = isNode ? require('./translations.js') : root.MenuTranslations;
 const pad = (n) => String(n).padStart(2, '0');
 const list = (value) => (Array.isArray(value) ? value : []);
 const DAYS = 7;
 function safeParts(tz, ms) {
  try { return hours.localParts(tz || 'UTC', ms); } catch (e) { return hours.localParts('UTC', ms); }
 }
 const keyOf = (date) => date.year + '-' + pad(date.month) + '-' + pad(date.day);
 function shift(date, days) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
 }
 function dayKey(ms, tz) {
  const p = safeParts(tz, ms);
  return keyOf(p);
 }
 // Monday of the local week containing nowMs, moved back by weeksAgo weeks.
function weekStart(nowMs, tz, weeksAgo) {
  const local = safeParts(tz, nowMs);
  const back = ((local.weekday + 6) % 7) + (Number.isInteger(weeksAgo) && weeksAgo > 0 ? weeksAgo * 7 : 0);
  return shift(local, -back);
}
function weekDays(nowMs, tz, weeksAgo) {
  const start = weekStart(nowMs, tz, weeksAgo);
  const days = [];
  for (let i = 0; i < DAYS; i += 1) days.push(keyOf(shift(start, i)));
  return { from: days[0], to: days[DAYS - 1], days, startDate: start };
}
// One week's raw figures. Kept separate so the current week and the previous
// one are computed by exactly the same code.
function weekFigures(input, week) {
  const tz = input.tz || 'UTC';
  const inWeek = new Set(week.days);
  const orders = list(input.orders).filter((order) => order && Number.isFinite(order.atMs) &&
   inWeek.has(dayKey(order.atMs, tz)));
  const byDay = week.days.map((day) => ({ day, count: 0, revenueMinor: 0 }));
  const byDayIndex = new Map(byDay.map((row, index) => [row.day, index]));
  const perHour = new Array(24).fill(0);
  const items = new Map();
  let revenueMinor = 0;
  for (const order of orders) {
   const index = byDayIndex.get(dayKey(order.atMs, tz));
   const total = Number.isInteger(order.totalMinor) ? order.totalMinor : 0;
   revenueMinor += total;
   if (index !== undefined) { byDay[index].count += 1; byDay[index].revenueMinor += total; }
   perHour[Math.floor(safeParts(tz, order.atMs).minutes / 60) % 24] += 1;
   for (const line of list(order.lines)) {
    const qty = Number.isInteger(line && line.qty) ? line.qty : 0;
    if (!qty) continue;
    const lineMoney = Number.isInteger(line.lineMinor) ? line.lineMinor
     : (Number.isInteger(line.unitMinor) ? line.unitMinor * qty : 0);
    const id = line.itemId || line.name || '?';
    const entry = items.get(id) || { id, name: String(line.name || id), qty: 0, revenueMinor: 0 };
    entry.qty += qty; entry.revenueMinor += lineMoney;
    entry.name = String(line.name || entry.name);
    items.set(id, entry);
   }
  }
  const bookings = list(input.bookings).filter((booking) => booking && Number.isFinite(booking.atMs) &&
   inWeek.has(dayKey(booking.atMs, tz)));
  const bookingCounts = { confirmed: 0, declined: 0, pending: 0 };
  for (const booking of bookings) {
   const status = booking.status === 'confirmed' || booking.status === 'declined' ? booking.status : 'pending';
   bookingCounts[status] += 1;
  }
  const closes = list(input.closes).filter((close) => close && !close.reopenedAtMs && typeof close.day === 'string' &&
   inWeek.has(close.day));
  const ratings = list(input.ratings).filter((r) => r && Number.isInteger(r.stars) && r.stars >= 1 && r.stars <= 5 &&
   Number.isFinite(r.atMs) && inWeek.has(dayKey(r.atMs, tz)));
  const rating = { count: ratings.length,
   average: ratings.length ? Math.round((ratings.reduce((s, r) => s + r.stars, 0) / ratings.length) * 10) / 10 : null };
  const busiestDay = byDay.reduce((top, row) => {
   if (!top) return row.count > 0 ? row : null;
   if (row.count !== top.count) return row.count > top.count ? row : top;
   return row.revenueMinor > top.revenueMinor ? row : top;
  }, null);
  let busiestHour = null;
  perHour.forEach((count, hour) => {
   if (count > 0 && (!busiestHour || count > busiestHour.count)) busiestHour = { hour, count };
  });
  return {
   from: week.from, to: week.to, days: week.days,
   count: orders.length, revenueMinor,
   averageMinor: orders.length ? Math.round(revenueMinor / orders.length) : 0,
   byDay, busiestDay, busiestHour, perHour,
   topItems: [...items.values()].sort((a, b) => b.qty - a.qty || b.revenueMinor - a.revenueMinor ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).slice(0, 5),
   bookings: bookingCounts, rating,
   closes: {
    count: closes.length,
    totalMinor: closes.reduce((sum, close) => sum + (Number.isInteger(close.totalMinor) ? close.totalMinor : 0), 0),
    lastDay: closes.length ? closes.map((close) => close.day).sort().slice(-1)[0] : null,
   },
  };
}
function pctChange(now, before) {
  if (!Number.isFinite(now) || !Number.isFinite(before) || before === 0) return null;
  return Math.round(((now - before) / before) * 1000) / 10;
}
// The digest the console shows, prints and shares. `weeksAgo` 0 is this week,
// 1 the one before; the previous week is always computed for the deltas.
function build(input) {
  const given = input || {};
  const tz = given.tz || (given.menu && given.menu.restaurant && given.menu.restaurant.timezone) || 'UTC';
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const weeksAgo = Number.isInteger(given.weeksAgo) && given.weeksAgo > 0 ? given.weeksAgo : 0;
  const week = weekDays(nowMs, tz, weeksAgo);
  const previousWeek = weekDays(nowMs, tz, weeksAgo + 1);
  const current = weekFigures({ ...given, tz }, week);
  const previous = weekFigures({ ...given, tz }, previousWeek);
  const gaps = given.menu ? translations.missing(given.menu) : { total: 0, byLanguage: {} };
  const currency = (given.menu && given.menu.restaurant && given.menu.restaurant.currency) ||
   given.currency || 'MAD';
  return {
   ...current,
   tz, currency, weeksAgo, nowMs,
   previous: { from: previous.from, to: previous.to, count: previous.count, revenueMinor: previous.revenueMinor, averageMinor: previous.averageMinor },
   deltas: {
    revenuePct: pctChange(current.revenueMinor, previous.revenueMinor),
    countPct: pctChange(current.count, previous.count),
    averagePct: pctChange(current.averageMinor, previous.averageMinor),
    baseline: previous.count > 0,
   },
   translationGaps: { total: gaps.total, byLanguage: gaps.byLanguage || {} },
   empty: current.count === 0 && current.closes.count === 0 && current.bookings.confirmed + current.bookings.declined + current.bookings.pending === 0,
  };
}
function signedPct(value) {
  if (value === null || value === undefined) return null;
  return (value > 0 ? '+' : '') + value + '%';
}
// The WhatsApp-shareable text. Same numbers as the card and the printout, in
// plain lines, no markup. Labels are passed in by the caller (i18n lives in
// the page, not here) with English defaults so the text is never empty.
function text(digest, labels) {
  const d = digest || {}, L = labels || {};
  const label = (key, fallback) => (typeof L[key] === 'string' && L[key] ? L[key] : fallback);
  const fmt = (minor) => money.formatMoney(Number.isInteger(minor) ? minor : 0, d.currency || 'MAD', L.lang || 'en');
  const lines = [];
  lines.push(label('title', 'Week in review') + ' · ' + (d.from || '') + ' → ' + (d.to || ''));
  lines.push(label('orders', 'Orders') + ': ' + (d.count || 0));
  lines.push(label('revenue', 'Revenue') + ': ' + fmt(d.revenueMinor));
  lines.push(label('average', 'Average order') + ': ' + fmt(d.averageMinor));
  if (d.busiestDay) lines.push(label('busiestDay', 'Busiest day') + ': ' + d.busiestDay.day + ' · ' + d.busiestDay.count);
  if (d.busiestHour) lines.push(label('busiestHour', 'Busiest hour') + ': ' + pad(d.busiestHour.hour) + ':00 · ' + d.busiestHour.count);
  if (d.topItems && d.topItems.length) {
   lines.push(label('topItems', 'Top items') + ': ' +
    d.topItems.map((item) => item.qty + '× ' + item.name).join(', '));
  }
  if (d.bookings) {
   lines.push(label('bookings', 'Bookings') + ': ' + label('confirmed', 'confirmed') + ' ' + d.bookings.confirmed +
    ' · ' + label('declined', 'declined') + ' ' + d.bookings.declined +
    ' · ' + label('pending', 'pending') + ' ' + d.bookings.pending);
  }
  if (d.closes) {
   lines.push(label('closes', 'Closes') + ': ' + d.closes.count +
    (d.closes.lastDay ? ' · ' + d.closes.lastDay : '') + ' · ' + fmt(d.closes.totalMinor));
  }
  if (d.rating) lines.push(label('rating', 'Rating') + ': ' +
   (d.rating.count ? d.rating.average.toFixed(1) + ' over ' + d.rating.count : 'no ratings yet'));
  if (d.translationGaps) {
   lines.push(label('translationGaps', 'Translation gaps') + ': ' + (d.translationGaps.total || 0));
  }
  if (d.deltas && d.deltas.baseline) {
   const parts = [];
   if (d.deltas.revenuePct !== null) parts.push(label('revenue', 'Revenue') + ' ' + signedPct(d.deltas.revenuePct));
   if (d.deltas.countPct !== null) parts.push(label('orders', 'Orders') + ' ' + signedPct(d.deltas.countPct));
   if (d.deltas.averagePct !== null) parts.push(label('average', 'Average') + ' ' + signedPct(d.deltas.averagePct));
   if (parts.length) lines.push(label('vsLastWeek', 'vs last week') + ': ' + parts.join(' · '));
  } else {
   lines.push(label('noBaseline', 'No previous week to compare'));
  }
  return lines.join('\n');
}
const api = { DAYS, dayKey, weekStart, weekDays, weekFigures, pctChange, build, text, signedPct };
if (isNode) module.exports = api; root.MenuDigest = api;
})(typeof window !== 'undefined' ? window : globalThis);
