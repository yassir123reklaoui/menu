// Orders: versioned local order log. Never throws: a corrupt/oversized log is
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports; const store = isNode ? require('./store.js') : root.MenuStore;
 const money = isNode ? require('./money.js') : root.MenuMoney;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const KEY = 'orders', MARKER = 'ordersSeen', CAP_KEY = 'ordersCap'; const DEFAULT_CAP = 100, MAX_BYTES = 512 * 1024; function cap() {
  const n = store.load(CAP_KEY, DEFAULT_CAP); return Number.isInteger(n) && n > 0 ? Math.min(n, 1000) : DEFAULT_CAP;
 }
 function setCap(n) {
  const v = Number.isInteger(n) && n > 0 ? Math.min(n, 1000) : DEFAULT_CAP; store.save(CAP_KEY, v); const log = loadLog();
  if (log.orders.length > v) save(prune(log.orders, v)); return v;
 }
 function prune(list, max) {
  const n = Number.isInteger(max) && max > 0 ? max : DEFAULT_CAP; return list.slice(-n);
 }
 function validOrder(o) {
  return !!o && typeof o === 'object' && typeof o.id === 'string' &&
   Number.isFinite(o.atMs) && Number.isInteger(o.totalMinor) && Array.isArray(o.lines) &&
   o.lines.every((l) => l && typeof l.name === 'string' && Number.isInteger(l.qty) &&
    Number.isInteger(l.unitMinor) && Number.isInteger(l.lineMinor));
 }
 function loadLog() {
  const seen = store.load(MARKER, null); const raw = store.load(KEY, null); if (raw === null || raw === undefined) {
   return { orders: [], notice: seen ? 'discarded' : null };
  }
  const list = Array.isArray(raw) ? raw : raw.orders; if (!Array.isArray(list) || !list.every(validOrder) ||
    JSON.stringify(list).length > MAX_BYTES) {
   store.remove(KEY); return { orders: [], notice: 'discarded' };
  }
  return { orders: list, notice: null };
 }
 function save(list) {
  store.save(MARKER, 1); return store.save(KEY, { orders: list });
 }
 function makeOrder(input) {
  const atMs = input.atMs || Date.now(); return {
   id: input.id || 'o' + atMs.toString(36) + Math.random().toString(36).slice(2, 7),
   atMs, table: input.table || '', status: input.status || 'sent', currency: input.currency || 'MAD', totalMinor: input.totalMinor,
   subtotalMinor: Number.isInteger(input.subtotalMinor) ? input.subtotalMinor : input.totalMinor,
   discountMinor: Number.isInteger(input.discountMinor) ? input.discountMinor : 0, code: input.code || '',
   taxMinor: Number.isInteger(input.taxMinor) ? input.taxMinor : 0,
   taxPercent: Number.isInteger(input.taxPercent) ? input.taxPercent : 0,
   serviceMinor: Number.isInteger(input.serviceMinor) ? input.serviceMinor : 0,
   servicePercent: Number.isInteger(input.servicePercent) ? input.servicePercent : 0,
   pricesIncludeTax: input.pricesIncludeTax === true,
   deliveryMinor: Number.isInteger(input.deliveryMinor) ? input.deliveryMinor : 0,
   mode: input.mode === 'delivery' ? 'delivery' : 'pickup',
   guestName: typeof input.guestName === 'string' ? input.guestName : '',
   guestPhone: typeof input.guestPhone === 'string' ? input.guestPhone : '',
   address: typeof input.address === 'string' ? input.address : '',
   timing: input.timing || { asap: true }, message: input.message || '', lines: (input.lines || []).map((l) => ({
    itemId: l.itemId || '', name: l.name, optionsLabel: l.optionsLabel || '',
    // Recorded so "order again" can restore the exact choices; orders logged
    // before round 4 simply have no choices field.
    choices: l.choices && typeof l.choices === 'object' ? { ...l.choices } : undefined,
    note: l.note || '', qty: l.qty, unitMinor: l.unitMinor, lineMinor: l.unitMinor * l.qty,
   })),
  };
 }
 function append(input) {
  const log = loadLog(); const order = validOrder(input) && input.lines ? input : makeOrder(input);
  const orders = prune(log.orders.concat(order), cap()); save(orders); return { order, orders, notice: log.notice };
 }
 function clear() { save([]); }
 function ackNotice() { store.remove(MARKER); }
 function markSent(id) {
  const log = loadLog(); log.orders.forEach((o) => { if (o.id === id) o.status = 'sent'; }); save(log.orders);
 }
 function csvCell(v) {
  const s = String(v === undefined || v === null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
 }
 // One row per line, plus trailer rows for discount, tax and service so the
 // last column still adds up to the money the guest actually owes. Tax that
 // is already inside the prices gets an information row with a blank total,
 // because adding it again would double-count it.
 function toCSV(orders) {
  const rows = ['time,table,item,options,note,qty,unit,line total']; for (const o of orders || []) {
   const when = new Date(o.atMs).toISOString(); for (const l of o.lines) {
    rows.push([when, o.table, l.name, l.optionsLabel,
     l.note, l.qty, money.moneyInputValue(l.unitMinor, o.currency), money.moneyInputValue(l.lineMinor, o.currency)].map(csvCell).join(','));
   }
   if (Number.isInteger(o.discountMinor) && o.discountMinor > 0) {
    rows.push([when, o.table, 'Discount' + (o.code ? ' (' + o.code + ')' : ''), '', '', '', '',
     '-' + money.moneyInputValue(o.discountMinor, o.currency)].map(csvCell).join(','));
   }
   if (Number.isInteger(o.taxMinor) && o.taxMinor > 0) {
    const label = 'Tax' + (o.taxPercent ? ' (' + o.taxPercent + '%)' : '');
    if (o.pricesIncludeTax) {
     rows.push([when, o.table, label + ' included in prices', '', '', '',
      money.moneyInputValue(o.taxMinor, o.currency), ''].map(csvCell).join(','));
    } else {
     rows.push([when, o.table, label, '', '', '', '',
      money.moneyInputValue(o.taxMinor, o.currency)].map(csvCell).join(','));
    }
   }
   if (Number.isInteger(o.serviceMinor) && o.serviceMinor > 0) {
    rows.push([when, o.table, 'Service' + (o.servicePercent ? ' (' + o.servicePercent + '%)' : ''), '', '', '', '',
     money.moneyInputValue(o.serviceMinor, o.currency)].map(csvCell).join(','));
   }
   if (o.guestName || o.guestPhone) {
    rows.push([when, o.table, 'Guest', [o.guestName, o.guestPhone].filter(Boolean).join(' / '), '', '', '', ''].map(csvCell).join(','));
   }
   if (o.mode === 'delivery') {
    rows.push([when, o.table, 'Delivery to', o.address || '', '', '', '', ''].map(csvCell).join(','));
   }
   if (Number.isInteger(o.deliveryMinor) && o.deliveryMinor > 0) {
    rows.push([when, o.table, 'Delivery fee', '', '', '', '',
     money.moneyInputValue(o.deliveryMinor, o.currency)].map(csvCell).join(','));
   }
  }
  return rows.join('\n') + '\n';
 }
 const pad = (n) => String(n).padStart(2, '0');
 function dayKey(ms, tz) {
  try { const p = hours.localParts(tz || 'UTC', ms); return p.year + '-' + pad(p.month) + '-' + pad(p.day); }
  catch (e) { return new Date(ms).toISOString().slice(0, 10); }
 }
 // Yesterday is the previous calendar day, not 24 hours earlier: on a 23-hour
 // local day the subtraction lands two days back and drops a day of orders.
 function previousDay(nowMs, tz) {
  const p = hours.localParts(tz || 'UTC', nowMs), d = new Date(Date.UTC(p.year, p.month - 1, p.day - 1));
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
 }
 function summarize(orders, nowMs, tz) {
  const today = dayKey(nowMs, tz), yesterday = previousDay(nowMs, tz);
  const out = { today: { count: 0, revenueMinor: 0 }, yesterday: { count: 0, revenueMinor: 0 } }; for (const o of orders || []) {
   const k = dayKey(o.atMs, tz); const bucket = k === today ? out.today : k === yesterday ? out.yesterday : null;
   if (bucket) { bucket.count += 1; bucket.revenueMinor += o.totalMinor; }
  }
  return out;
 }
 const api = { KEY, DEFAULT_CAP, MAX_BYTES, cap, setCap, prune, validOrder, loadLog, append, makeOrder, clear, ackNotice, markSent, toCSV, summarize, dayKey };
 if (isNode) module.exports = api; root.MenuOrders = api;
})(typeof window !== 'undefined' ? window : globalThis);
