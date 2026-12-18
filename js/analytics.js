// Analytics: the order log answers what sells and when. Pure aggregation in the
// restaurant timezone, integer minor units, day buckets by local calendar day.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const pad = (n) => String(n).padStart(2, '0');
 function dayKey(ms, tz) { const p = hours.localParts(tz, ms); return p.year + '-' + pad(p.month) + '-' + pad(p.day); }
 function shift(date, delta) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + delta));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
 }
 function key(date) { return date.year + '-' + pad(date.month) + '-' + pad(date.day); }
 function usable(orders) {
  return (Array.isArray(orders) ? orders : []).filter((o) => o && Number.isFinite(o.atMs) && Number.isInteger(o.totalMinor));
 }
 function byQty(a, b) { return b.qty - a.qty || b.revenueMinor - a.revenueMinor || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); }
 function byRevenue(a, b) { return b.revenueMinor - a.revenueMinor || b.qty - a.qty || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); }
 function report(orders, opts) {
  const given = opts || {}, tz = given.tz || 'UTC', days = given.days === 30 ? 30 : 7;
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now(), all = usable(orders);
  const today = hours.localParts(tz, nowMs), buckets = new Map(), window = [];
  for (let i = days - 1; i >= 0; i -= 1) {
   const k = key(shift(today, -i)); window.push(k); buckets.set(k, { day: k, count: 0, revenueMinor: 0 });
  }
  const items = new Map(), perHour = new Array(24).fill(0);
  let count = 0, revenueMinor = 0, readyCount = 0, readyMinutes = 0;
  for (const order of all) {
   const bucket = buckets.get(dayKey(order.atMs, tz)); if (!bucket) continue;
   bucket.count += 1; bucket.revenueMinor += order.totalMinor; count += 1; revenueMinor += order.totalMinor;
   const hist = Array.isArray(order.statusHistory) ? order.statusHistory : [];
   let readyAt = null;
   for (const entry of hist) if (entry && entry.status === 'ready' && Number.isFinite(entry.atMs)) readyAt = entry.atMs;
   if (readyAt !== null && readyAt >= order.atMs) { readyCount += 1; readyMinutes += (readyAt - order.atMs) / 60000; }
   perHour[Math.floor(hours.localParts(tz, order.atMs).minutes / 60) % 24] += 1;
   for (const line of Array.isArray(order.lines) ? order.lines : []) {
    const qty = Number.isInteger(line && line.qty) ? line.qty : 0; if (!qty) continue;
    const money = Number.isInteger(line.lineMinor) ? line.lineMinor : (Number.isInteger(line.unitMinor) ? line.unitMinor * qty : 0);
    const id = line.itemId || line.name || '?';
    const entry = items.get(id) || { id, name: String(line.name || id), qty: 0, revenueMinor: 0 };
    entry.qty += qty; entry.revenueMinor += money; entry.name = String(line.name || entry.name); items.set(id, entry);
   }
  }
  const list = [...items.values()];
  let busiestHour = null;
  perHour.forEach((n, hour) => { if (n > 0 && (!busiestHour || n > busiestHour.count)) busiestHour = { hour, count: n }; });
  return {
   days, tz, from: window[0], to: window[window.length - 1], byDay: window.map((k) => buckets.get(k)),
   total: { count, revenueMinor }, averageMinor: count ? Math.round(revenueMinor / count) : 0,
   topItems: list.slice().sort(byQty).slice(0, 5), topByRevenue: list.slice().sort(byRevenue).slice(0, 5),
   busiestHour, perHour, logCount: all.length,
   ready: { count: readyCount, averageMinutes: readyCount ? Math.round((readyMinutes / readyCount) * 10) / 10 : null },
   // Capped means the log is at its retention cap, so older orders may have
   // been pruned; the caller passes the cap it enforces.
   capped: Number.isInteger(given.cap) && given.cap > 0 && all.length >= given.cap,
  };
 }
 const api = { dayKey, report };
 if (isNode) module.exports = api; root.MenuAnalytics = api;
})(typeof window !== 'undefined' ? window : globalThis);
