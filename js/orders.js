// Orders: versioned local order log. Never throws: a corrupt/oversized log is
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports; const store = isNode ? require('./store.js') : root.MenuStore;
 const money = isNode ? require('./money.js') : root.MenuMoney;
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
   timing: input.timing || { asap: true }, message: input.message || '', lines: (input.lines || []).map((l) => ({
    itemId: l.itemId || '', name: l.name, optionsLabel: l.optionsLabel || '',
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
 function toCSV(orders) {
  const rows = ['time,table,item,options,note,qty,unit,line total']; for (const o of orders || []) {
   for (const l of o.lines) {
    rows.push([new Date(o.atMs).toISOString(), o.table, l.name, l.optionsLabel,
     l.note, l.qty, money.moneyInputValue(l.unitMinor, o.currency), money.moneyInputValue(l.lineMinor, o.currency)].map(csvCell).join(','));
   }
  }
  return rows.join('\n') + '\n';
 }
 function dayKey(ms, tz) {
  try {
   const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(ms);
   const get = (t) => p.find((x) => x.type === t).value; return get('year') + '-' + get('month') + '-' + get('day');
  } catch (e) { return new Date(ms).toISOString().slice(0, 10); }
 }
 function summarize(orders, nowMs, tz) {
  const today = dayKey(nowMs, tz), yesterday = dayKey(nowMs - 86400000, tz);
  const out = { today: { count: 0, revenueMinor: 0 }, yesterday: { count: 0, revenueMinor: 0 } }; for (const o of orders || []) {
   const k = dayKey(o.atMs, tz); const bucket = k === today ? out.today : k === yesterday ? out.yesterday : null;
   if (bucket) { bucket.count += 1; bucket.revenueMinor += o.totalMinor; }
  }
  return out;
 }
 const api = { KEY, DEFAULT_CAP, MAX_BYTES, cap, setCap, prune, validOrder, loadLog, append, makeOrder, clear, ackNotice, markSent, toCSV, summarize };
 if (isNode) module.exports = api; root.MenuOrders = api;
})(typeof window !== 'undefined' ? window : globalThis);
