// Availability: per-item wall-clock windows and the "sold out today" switch,
// evaluated in the restaurant timezone with the same semantics as opening
// hours (start inclusive, end exclusive, a window ending before it starts
// runs past midnight). Pure: the clock arrives as an argument.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const pad = (n) => String(n).padStart(2, '0');
 function dayKey(ms, tz) {
  const p = hours.localParts(tz || 'UTC', ms);
  return p.year + '-' + pad(p.month) + '-' + pad(p.day);
 }
 // {from, to} in minutes after local midnight, or null when the item has no
 // window. A single bound is open-ended: from-only runs to midnight,
 // to-only runs from midnight.
 function windowOf(item) {
  if (!item) return null;
  const from = hours.parseTime(item.availableFrom);
  const to = hours.parseTime(item.availableTo);
  if (from === null && to === null) return null;
  return { from, to };
 }
 function inWindow(item, minutes) {
  const win = windowOf(item);
  if (!win) return true;
  if (win.from !== null && win.to !== null) {
   if (win.from === win.to) return true; // validated out of documents; never hide a dish on a guess
   if (win.to > win.from) return minutes >= win.from && minutes < win.to;
   return minutes >= win.from || minutes < win.to; // past midnight
  }
  if (win.from !== null) return minutes >= win.from;
  return minutes < win.to;
 }
 function isSoldOut(item, nowMs, tz) {
  return !!item && typeof item.soldOutOn === 'string' && item.soldOutOn === dayKey(nowMs, tz);
 }
 // {available, reason, window, stock} — reason is null, 'unavailable' (owner
 // switch), 'sold-out' (the today switch, or a tracked count at zero) or
 // 'outside-window'. stock is the tracked count left, or null when untracked.
 function status(item, nowMs, tz) {
  const win = windowOf(item);
  const left = item && Number.isInteger(item.stockQty) ? Math.max(0, item.stockQty) : null;
  if (!item || item.available === false) return { available: false, reason: 'unavailable', window: win, stock: left };
  if (isSoldOut(item, nowMs, tz)) return { available: false, reason: 'sold-out', window: win, stock: left };
  // A tracked count that reached zero is the same guest treatment as the switch.
  if (left === 0) return { available: false, reason: 'sold-out', window: win, stock: 0 };
  const minutes = hours.localParts(tz || 'UTC', nowMs).minutes;
  if (!inWindow(item, minutes)) return { available: false, reason: 'outside-window', window: win, stock: left };
  return { available: true, reason: null, window: win, stock: left };
 }
 // Cart lines that can no longer be sent, in cart order. A line whose item
 // left the menu reports 'missing'; the rest carry their availability reason.
 function cartProblems(lines, itemsById, nowMs, tz) {
  const out = [];
  for (const line of Array.isArray(lines) ? lines : []) {
   const item = itemsById ? itemsById[line.itemId] : null;
   if (!item) { out.push({ key: line.key, itemId: line.itemId, reason: 'missing' }); continue; }
   const state = status(item, nowMs, tz);
   if (!state.available) out.push({ key: line.key, itemId: line.itemId, reason: state.reason, window: state.window });
  }
  return out;
 }
 function problems(item, at) {
  const E = [];
  if (!item || typeof item !== 'object') return E;
  for (const key of ['availableFrom', 'availableTo']) {
   const value = item[key];
   if (value !== undefined && value !== null && value !== '' && hours.parseTime(value) === null) {
    E.push(at + '.' + key + ': time must look like 07:00');
   }
  }
  const win = windowOf(item);
  if (win && win.from !== null && win.to !== null && win.from === win.to) {
   E.push(at + ': availability window starts and ends at the same time');
  }
  if (item.soldOutOn !== undefined && item.soldOutOn !== null && item.soldOutOn !== '' &&
   !hours.validDay(item.soldOutOn)) {
   E.push(at + '.soldOutOn: must be a date such as 2026-12-18');
  }
  return E;
 }
 const api = { dayKey, windowOf, inWindow, isSoldOut, status, cartProblems, problems };
 if (isNode) module.exports = api; root.MenuAvailability = api;
})(typeof window !== 'undefined' ? window : globalThis);
