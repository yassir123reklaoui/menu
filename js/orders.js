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
 const VOID = ['cancelled', 'canceled', 'void', 'refunded'];
 const safeMinor = (v) => Number.isSafeInteger(v) && v >= 0;
 // A stored order is money history: negative or unsafe amounts and negative
 // quantities are corruption, not a discount (bug 45), and an id is the key
 // every update addresses, so it must be a non-empty string.
 function validOrder(o) {
  if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !o.id.trim()) return false;
  if (!Number.isFinite(o.atMs) || o.atMs < 0 || !safeMinor(o.totalMinor)) return false;
  for (const field of ['subtotalMinor', 'discountMinor', 'taxMinor', 'serviceMinor', 'deliveryMinor']) {
   if (o[field] !== undefined && !safeMinor(o[field])) return false;
  }
  return Array.isArray(o.lines) && o.lines.every((l) => l && typeof l.name === 'string' &&
   Number.isSafeInteger(l.qty) && l.qty >= 1 && l.qty <= 100000 &&
   safeMinor(l.unitMinor) && safeMinor(l.lineMinor) &&
   Number.isSafeInteger(l.unitMinor * l.qty));
 }
 // Where an order sits in the kitchen, including cancelled (bug 4): an
 // explicit kitchen/platform status, then the last history entry, then a
 // void word in `status`. 'sent'/'queued' are the WhatsApp axis, not this.
 function kitchenStatus(o) {
  if (!o || typeof o !== 'object') return 'new';
  if (o.cancelled === true) return 'cancelled';
  const word = (v) => {
   const w = typeof v === 'string' ? v.trim().toLowerCase() : '';
   if (w === 'done') return 'served';
   if (['new', 'preparing', 'ready', 'served'].indexOf(w) !== -1) return w;
   if (VOID.indexOf(w) !== -1) return 'cancelled';
   return '';
  };
  const explicit = word(o.kitchenStatus) || word(o.platformStatus);
  if (explicit) return explicit;
  if (VOID.indexOf(typeof o.status === 'string' ? o.status.trim().toLowerCase() : '') !== -1) return 'cancelled';
  const h = Array.isArray(o.statusHistory) ? o.statusHistory : [];
  for (let i = h.length - 1; i >= 0; i -= 1) {
   const w = word(h[i] && h[i].status);
   if (w) return w;
  }
  return word(o.status) || 'new';
 }
 function isVoid(o) { return kitchenStatus(o) === 'cancelled'; }
 // One row per id (bug 45): a duplicated id in storage keeps its last write,
 // so update/markSent can never change two orders at once.
 function dedupe(list) {
  const seen = new Set(), out = [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
   const o = list[i];
   if (!o || (o.id && seen.has(o.id))) continue;
   if (o.id) seen.add(o.id);
   out.unshift(o);
  }
  return out;
 }
 function loadLog() {
  const seen = store.load(MARKER, null); const raw = store.load(KEY, null); if (raw === null || raw === undefined) {
   return { orders: [], notice: seen ? 'discarded' : null };
  }
  const list = Array.isArray(raw) ? raw : raw.orders; if (!Array.isArray(list) || !list.every(validOrder) ||
    JSON.stringify(list).length > MAX_BYTES) {
   store.remove(KEY); return { orders: [], notice: 'discarded' };
  }
  return { orders: dedupe(list), notice: null };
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
   timing: input.timing || { asap: true }, message: input.message || '',
   // Which menu profile took the order, and the prep estimate the guest was
   // shown: the board and the digest filter by profile, and the estimate is
   // what the accuracy figure compares against.
   profileId: typeof input.profileId === 'string' && input.profileId ? input.profileId : undefined,
   branchId: typeof input.branchId === 'string' && input.branchId ? input.branchId : undefined,
   branchName: typeof input.branchName === 'string' ? input.branchName.slice(0, 80) : undefined,
   delivery: input.delivery && typeof input.delivery === 'object' ? { ...input.delivery } : undefined,
   loyalty: input.loyalty && typeof input.loyalty === 'object' ? { ...input.loyalty } : undefined,
   estimateMinutes: Number.isInteger(input.estimateMinutes) && input.estimateMinutes > 0 ? input.estimateMinutes : undefined,
   estimateBaseMinutes: Number.isInteger(input.estimateBaseMinutes) && input.estimateBaseMinutes >= 0 ? input.estimateBaseMinutes : undefined,
   statusHistory: Array.isArray(input.statusHistory) ? input.statusHistory : [{ status: 'new', atMs }], lines: (input.lines || []).map((l) => ({
    itemId: l.itemId || '', name: l.name, optionsLabel: l.optionsLabel || '',
    // Recorded so "order again" can restore the exact choices; orders logged
    // before round 4 simply have no choices field.
    choices: l.choices && typeof l.choices === 'object' ? { ...l.choices } : undefined,
    note: l.note || '', qty: l.qty, unitMinor: l.unitMinor, lineMinor: l.unitMinor * l.qty,
   })),
  };
 }
 function append(input) {
  const log = loadLog(); const order = validOrder(input) && input.lines ? input : makeOrder(input || {});
  // Never persist a row loadLog would discard the whole log over (bug 45).
  if (!validOrder(order)) return { order: null, orders: log.orders, notice: log.notice, ok: false, reason: 'invalid-order' };
  const existing = log.orders.find((o) => o.id === order.id);
  if (existing) return { order: existing, orders: log.orders, notice: log.notice, duplicate: true };
  const orders = prune(log.orders.concat(order), cap()); save(orders); return { order, orders, notice: log.notice };
 }
 function clear() { save([]); }
 function ackNotice() { store.remove(MARKER); }
 function markSent(id) {
  const log = loadLog(); let done = false;
  log.orders.forEach((o) => { if (!done && o.id === id) { o.status = 'sent'; done = true; } });
  save(log.orders);
 }
 function update(id, next) {
  const log = loadLog(); let found = null;
  const orders = log.orders.map((o) => {
   if (found || o.id !== id) return o;
   found = typeof next === 'function' ? next(o) : next; return found;
  });
  if (found) save(orders);
  return { order: found, orders, notice: log.notice };
 }
 function csvCell(v) {
  let s = String(v === undefined || v === null ? '' : v);
  // Guest-typed text starting with = + - @ would run as a spreadsheet formula
  // when the owner opens the export; a leading apostrophe keeps it text.
  if (/^[=+\-@\t\r]/.test(s) && !/^-\d/.test(s)) s = "'" + s;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
 }
 // One row per line, plus trailer rows for discount, tax and service so the
 // last column still adds up to the money the guest actually owes. Tax that
 // is already inside the prices gets an information row with a blank total,
 // because adding it again would double-count it.
 function toCSV(orders, outboxEntries) {
  const outboxState = {};
  for (const e of outboxEntries || []) if (e && e.orderId) outboxState[e.orderId] = e.state;
  const rows = ['time,table,status,outbox,item,options,note,qty,unit,line total']; for (const o of orders || []) {
   const when = new Date(o.atMs).toISOString(); for (const l of o.lines) {
    rows.push([when, o.table, kitchenStatus(o), outboxState[o.id] || (o.status === 'queued' ? 'queued' : 'sent'), l.name, l.optionsLabel,
     l.note, l.qty, money.moneyInputValue(l.unitMinor, o.currency), money.moneyInputValue(l.lineMinor, o.currency)].map(csvCell).join(','));
   }
   if (Number.isInteger(o.discountMinor) && o.discountMinor > 0) {
    rows.push([when, o.table, kitchenStatus(o), outboxState[o.id] || (o.status === 'queued' ? 'queued' : 'sent'), 'Discount' + (o.code ? ' (' + o.code + ')' : ''), '', '', '', '',
     '-' + money.moneyInputValue(o.discountMinor, o.currency)].map(csvCell).join(','));
   }
   if (Number.isInteger(o.taxMinor) && o.taxMinor > 0) {
    const label = 'Tax' + (o.taxPercent ? ' (' + o.taxPercent + '%)' : '');
    if (o.pricesIncludeTax) {
     rows.push([when, o.table, kitchenStatus(o), outboxState[o.id] || (o.status === 'queued' ? 'queued' : 'sent'), label + ' included in prices', '', '', '',
      money.moneyInputValue(o.taxMinor, o.currency), ''].map(csvCell).join(','));
    } else {
     rows.push([when, o.table, kitchenStatus(o), outboxState[o.id] || (o.status === 'queued' ? 'queued' : 'sent'), label, '', '', '', '',
      money.moneyInputValue(o.taxMinor, o.currency)].map(csvCell).join(','));
    }
   }
   if (Number.isInteger(o.serviceMinor) && o.serviceMinor > 0) {
    rows.push([when, o.table, kitchenStatus(o), outboxState[o.id] || (o.status === 'queued' ? 'queued' : 'sent'), 'Service' + (o.servicePercent ? ' (' + o.servicePercent + '%)' : ''), '', '', '', '',
     money.moneyInputValue(o.serviceMinor, o.currency)].map(csvCell).join(','));
   }
   if (o.guestName || o.guestPhone) {
    rows.push([when, o.table, kitchenStatus(o), outboxState[o.id] || (o.status === 'queued' ? 'queued' : 'sent'), 'Guest', [o.guestName, o.guestPhone].filter(Boolean).join(' / '), '', '', '', ''].map(csvCell).join(','));
   }
   if (o.mode === 'delivery') {
    rows.push([when, o.table, kitchenStatus(o), outboxState[o.id] || (o.status === 'queued' ? 'queued' : 'sent'), 'Delivery to', o.address || '', '', '', '', ''].map(csvCell).join(','));
   }
   if (Number.isInteger(o.deliveryMinor) && o.deliveryMinor > 0) {
    rows.push([when, o.table, kitchenStatus(o), outboxState[o.id] || (o.status === 'queued' ? 'queued' : 'sent'), 'Delivery fee', '', '', '', '',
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
  const out = { today: { count: 0, revenueMinor: 0 }, yesterday: { count: 0, revenueMinor: 0 } };
  const rows = dedupe((Array.isArray(orders) ? orders : [])
   .filter((o) => o && Number.isFinite(o.atMs) && safeMinor(o.totalMinor) && !isVoid(o)));
  for (const o of rows) {
   const k = dayKey(o.atMs, tz); const bucket = k === today ? out.today : k === yesterday ? out.yesterday : null;
   if (bucket) { bucket.count += 1; bucket.revenueMinor += o.totalMinor; }
  }
  return out;
 }
 const api = { KEY, DEFAULT_CAP, MAX_BYTES, VOID, cap, setCap, prune, validOrder, loadLog, append, makeOrder, clear, ackNotice, markSent, update, kitchenStatus, isVoid, dedupe, toCSV, summarize, dayKey };
 if (isNode) module.exports = api; root.MenuOrders = api;
})(typeof window !== 'undefined' ? window : globalThis);
