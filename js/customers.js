// Customer records keyed to the guest. Round 23: the order log already carries
// a guest name and phone per order, so a customer is an aggregation over it:
// how many orders, what they spent, when they last came, what they order most.
// The phone is normalised for grouping and never leaves the device; the
// platform's own policy stores only a salted hash, and this module never asks
// it for anything else.
(function (root) {
 const VERSION = 1;
 function digits(value) { return String(value === undefined || value === null ? '' : value).replace(/[^\d]/g, ''); }
 // A Moroccan mobile written 0707240496, +212707240496 or 00212707240496 is
 // one customer; the last nine digits are the key.
 function phoneKey(phone) {
  const d = digits(phone);
  if (!d) return '';
  return d.length > 9 ? d.slice(-9) : d;
 }
 function cleanName(value) { return String(value === undefined || value === null ? '' : value).trim().slice(0, 40); }
 // An order that was cancelled is not a visit and not spend: counting it would
 // report a customer who never ate as the best customer of the week.
 const VOID = ['cancelled', 'canceled', 'void', 'refunded'];
 function isVoid(order) {
  if (!order) return true;
  if (order.cancelled === true) return true;
  return VOID.includes(String(order.status || '').trim().toLowerCase());
 }
 function record(orders) {
  const list = Array.isArray(orders) ? orders : [];
  const map = new Map();
  for (const order of list) {
   if (!order || !Number.isFinite(Number(order.atMs))) continue;
   if (isVoid(order)) continue;
   const key = phoneKey(order.guestPhone);
   const name = cleanName(order.guestName);
   if (!key && !name) continue;
   // A phone is an identity; a name is not. Two guests called Sara are two
   // people, so a phoneless order stands on its own and is never a repeat.
   const id = key || 'order:' + (String(order.id || '') || String(order.atMs));
   const row = map.get(id) || { id, key, name, orders: 0, spendMinor: 0, firstAtMs: order.atMs, lastAtMs: order.atMs, dishes: new Map(), tables: new Set() };
   row.orders += 1;
   row.spendMinor += Math.max(0, Math.round(Number(order.totalMinor) || 0));
   row.firstAtMs = Math.min(row.firstAtMs, order.atMs);
   row.lastAtMs = Math.max(row.lastAtMs, order.atMs);
   if (name && !row.name) row.name = name;
   if (order.table) row.tables.add(String(order.table));
   for (const line of Array.isArray(order.lines) ? order.lines : []) {
    const dish = cleanName(line && line.name);
    if (!dish) continue;
    const entry = row.dishes.get(dish) || { name: dish, qty: 0 };
    entry.qty += Math.max(1, Math.round(Number(line.qty) || 1));
    row.dishes.set(dish, entry);
   }
   map.set(id, row);
  }
  return [...map.values()].map((row) => ({
   id: row.id,
   key: row.key,
   name: row.name,
   orders: row.orders,
   spendMinor: row.spendMinor,
   averageMinor: Math.round(row.spendMinor / Math.max(1, row.orders)),
   firstAtMs: row.firstAtMs,
   lastAtMs: row.lastAtMs,
   tables: [...row.tables],
   favourites: [...row.dishes.values()].sort((a, b) => b.qty - a.qty || (a.name < b.name ? -1 : 1)).slice(0, 3),
   repeat: !!row.key && row.orders > 1,
  })).sort((a, b) => b.lastAtMs - a.lastAtMs || b.orders - a.orders);
 }
 function summary(orders) {
  const rows = record(orders);
  const repeat = rows.filter((row) => row.repeat).length;
  const spend = rows.reduce((n, row) => n + row.spendMinor, 0);
  return { customers: rows.length, repeat, orders: rows.reduce((n, row) => n + row.orders, 0), spendMinor: spend };
 }
 const api = { VERSION, phoneKey, cleanName, isVoid, record, summary };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuCustomers = api;
})(typeof window !== 'undefined' ? window : globalThis);
