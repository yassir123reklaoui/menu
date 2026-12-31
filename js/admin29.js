// Round 29 admin (Muse, v28.0.0): pure logic for the five admin systems.
// No DOM, no storage: the console (js/admin.js) owns rendering and commits,
// this module decides what a bulk edit, a board move, a report, a branch
// edit or a stock adjustment actually does, so tests can prove it directly.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const pad = (n) => String(n).padStart(2, '0');
 const clone = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));

 // ---- 1. Orders + kitchen live board ------------------------------------
 const BOARD_COLUMNS = ['new', 'preparing', 'ready', 'served'];
 const DELIVERY_STATES = ['placed', 'preparing', 'ready', 'picked-up', 'on-the-way', 'delivered', 'cancelled'];
 const VOID = ['cancelled', 'canceled', 'void', 'refunded'];
 function kitchenStatus(order) {
  if (!order || typeof order !== 'object') return 'new';
  if (order.cancelled === true) return 'cancelled';
  const word = (v) => {
   const w = typeof v === 'string' ? v.trim().toLowerCase() : '';
   if (w === 'done') return 'served';
   if (BOARD_COLUMNS.indexOf(w) !== -1) return w;
   if (VOID.indexOf(w) !== -1) return 'cancelled';
   return '';
  };
  const explicit = word(order.kitchenStatus) || word(order.platformStatus);
  if (explicit) return explicit;
  if (VOID.indexOf(typeof order.status === 'string' ? order.status.trim().toLowerCase() : '') !== -1) return 'cancelled';
  const hist = Array.isArray(order.statusHistory) ? order.statusHistory : [];
  for (let i = hist.length - 1; i >= 0; i -= 1) {
   const w = word(hist[i] && hist[i].status);
   if (w) return w;
  }
  return word(order.status) || 'new';
 }
 function isVoid(order) { return kitchenStatus(order) === 'cancelled'; }
 function nextStatus(status) {
  const i = BOARD_COLUMNS.indexOf(status === 'done' ? 'served' : status);
  return i >= 0 && i < BOARD_COLUMNS.length - 1 ? BOARD_COLUMNS[i + 1] : null;
 }
 function backStatus(status) {
  const i = BOARD_COLUMNS.indexOf(status === 'done' ? 'served' : status);
  return i > 0 ? BOARD_COLUMNS[i - 1] : null;
 }
 // The move the board's advance button performs, in the vocabulary the
 // existing moveKitchen() speaks ('done' for served, platform chain).
 function advanceTarget(order) {
  const next = nextStatus(kitchenStatus(order));
  return next === 'served' ? 'done' : next;
 }
 function elapsedMinutes(order, nowMs) {
  if (!order || !Number.isFinite(order.atMs)) return 0;
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  return Math.max(0, Math.floor((now - order.atMs) / 60000));
 }
 function orderMode(order) {
  if (!order) return 'pickup';
  if (order.mode === 'delivery' || order.delivery) return 'delivery';
  if (order.table) return 'table';
  return 'pickup';
 }
 function boardFilter(orders, filter) {
  const f = filter || {};
  const query = String(f.query || '').trim().toLowerCase();
  const seen = new Set();
  return (Array.isArray(orders) ? orders : []).filter((order) => {
   if (!order || !order.id) return false;
   if (seen.has(String(order.id))) return false;
   seen.add(String(order.id));
   if (f.mode && f.mode !== 'all' && orderMode(order) !== f.mode) return false;
   if (f.status && f.status !== 'all' && kitchenStatus(order) !== f.status) return false;
   if (f.onlyNew && kitchenStatus(order) !== 'new') return false;
   if (!query) return true;
   const hay = [order.id, order.table, order.guestName, order.guestPhone, order.address,
    (Array.isArray(order.lines) ? order.lines : []).map((l) => l && l.name).join(' ')]
    .filter(Boolean).join(' ').toLowerCase();
   return hay.indexOf(query) !== -1;
  });
 }
 function boardColumns(orders, filter, nowMs) {
  const rows = boardFilter(orders, filter)
   .slice().sort((a, b) => (a.atMs || 0) - (b.atMs || 0) || (String(a.id) < String(b.id) ? -1 : 1));
  const columns = BOARD_COLUMNS.map((status) => ({ status, orders: [] }));
  const cancelled = [];
  for (const order of rows) {
   const status = kitchenStatus(order);
   const row = { order, status, mode: orderMode(order), elapsedMinutes: elapsedMinutes(order, nowMs),
    next: advanceTarget(order), back: backStatus(status) };
   if (status === 'cancelled') cancelled.push(row);
   else columns[BOARD_COLUMNS.indexOf(status)].orders.push(row);
  }
  return { columns, cancelled, total: rows.length };
 }
 // Bulk advance: only orders that can actually move, each with its target.
 // Served/cancelled/unknown ids are reported as skipped, never forced.
 function bulkAdvance(orders, ids) {
  const byId = new Map();
  for (const o of Array.isArray(orders) ? orders : []) {
   if (o && o.id && !byId.has(String(o.id))) byId.set(String(o.id), o);
  }
  const moves = [], skipped = [], duplicates = [], seen = new Set();
  for (const id of Array.isArray(ids) ? ids : []) {
   const key = String(id);
   // A duplicated id is one move, reported as a duplicate (bug 18), never
   // two moves the console can count twice.
   if (seen.has(key)) { duplicates.push(key); continue; }
   seen.add(key);
   const order = byId.get(key);
   const to = order ? advanceTarget(order) : null;
   if (order && to) moves.push({ id: order.id, from: kitchenStatus(order), to, order });
   else skipped.push(key);
  }
  return { moves, skipped, duplicates };
 }
 // What a bulk run actually did (bug 18): the console feeds back one
 // outcome per planned move ({id, ok, error}) and reports this, so a stale
 // or refused move is a failure in the status line, not a success. A move
 // with no outcome at all counts as failed, never as moved.
 function summarizeBulk(plan, outcomes) {
  const given = plan || {};
  const moves = Array.isArray(given.moves) ? given.moves : [];
  const byId = new Map((Array.isArray(outcomes) ? outcomes : [])
   .filter((o) => o && o.id !== undefined).map((o) => [String(o.id), o]));
  const moved = [], failed = [];
  for (const move of moves) {
   const outcome = byId.get(String(move.id));
   if (outcome && outcome.ok === true) moved.push(move.id);
   else failed.push({ id: move.id, to: move.to,
    error: outcome && outcome.error ? String(outcome.error) : 'no-outcome' });
  }
  return {
   ok: failed.length === 0,
   moved, movedCount: moved.length,
   failed, failedCount: failed.length,
   skipped: Array.isArray(given.skipped) ? given.skipped.slice() : [],
   skippedCount: Array.isArray(given.skipped) ? given.skipped.length : 0,
   duplicates: Array.isArray(given.duplicates) ? given.duplicates.slice() : [],
  };
 }
 // One bulk run at a time (bug 18): a double-click (or a column button
 // clicked while the selection run is still moving orders through the
 // platform) must not plan a second run off the same stale snapshot and
 // move every order twice. The guard lives outside the render, so the
 // re-render after each individual move cannot reset it.
 function createInFlightGuard() {
  let busy = false;
  const tryAcquire = () => { if (busy) return false; busy = true; return true; };
  const release = () => { busy = false; };
  return {
   busy: () => busy,
   tryAcquire,
   release,
   async run(fn) {
    if (!tryAcquire()) return { ok: false, reason: 'in-flight' };
    try { return { ok: true, value: await fn() }; } finally { release(); }
   },
  };
 }
 // New-order detection: ids that are 'new' now and were not seen before.
 // First paint seeds the seen set (nothing is "new" just for opening).
 function freshNewIds(orders, seenIds) {
  const seen = new Set((Array.isArray(seenIds) ? seenIds : []).map(String));
  const out = [];
  for (const o of Array.isArray(orders) ? orders : []) {
   if (!o || !o.id || kitchenStatus(o) !== 'new') continue;
   const id = String(o.id);
   if (seen.has(id)) continue;
   seen.add(id); out.push(id);
  }
  return out;
 }

 // ---- 2. Bulk item editing + category manager ---------------------------
 function roundHalfUp(n) { return Math.floor(n + 0.5); }
 // op: {kind:'price-percent', percent} | {kind:'price-fixed', deltaMinor}
 //     | {kind:'available', available} | {kind:'category', categoryId}
 // Returns a NEW items array; untouched dishes keep their identity.
 function bulkEditItems(items, ids, op) {
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(String));
  const given = op || {};
  let changed = 0;
  const next = (Array.isArray(items) ? items : []).map((item) => {
   if (!item || !wanted.has(String(item.id))) return item;
   const copy = { ...item };
   if (given.kind === 'price-percent') {
    const pct = Number(given.percent);
    if (!Number.isFinite(pct) || pct <= -100 || pct > 1000) return item;
    copy.priceMinor = Math.max(0, roundHalfUp((item.priceMinor || 0) * (100 + pct) / 100));
   } else if (given.kind === 'price-fixed') {
    if (!Number.isInteger(given.deltaMinor)) return item;
    copy.priceMinor = Math.max(0, (item.priceMinor || 0) + given.deltaMinor);
   } else if (given.kind === 'available') {
    copy.available = given.available === true;
   } else if (given.kind === 'category') {
    if (!given.categoryId) return item;
    copy.categoryId = String(given.categoryId);
   } else return item;
   if (JSON.stringify(copy) !== JSON.stringify(item)) changed += 1;
   return copy;
  });
  return { items: next, changed };
 }
 function sortedCategories(categories) {
  return (Array.isArray(categories) ? categories : []).slice()
   .sort((a, b) => ((a.sort === undefined ? 0 : a.sort) - (b.sort === undefined ? 0 : b.sort)));
 }
 function renumber(categories) {
  return categories.map((c, i) => ({ ...c, sort: i + 1 }));
 }
 // Move one category up/down in display order and renumber sorts 1..n.
 function reorderCategory(categories, id, direction) {
  const rows = sortedCategories(categories);
  const i = rows.findIndex((c) => String(c.id) === String(id));
  const j = i + (direction < 0 ? -1 : 1);
  if (i === -1 || j < 0 || j >= rows.length) return { categories: renumber(rows), moved: false };
  const swap = rows[i]; rows[i] = rows[j]; rows[j] = swap;
  return { categories: renumber(rows), moved: true };
 }
 // Drag reorder (dnd-kit pattern): move a category to an absolute index.
 function moveCategoryTo(categories, id, toIndex) {
  const rows = sortedCategories(categories);
  const from = rows.findIndex((c) => String(c.id) === String(id));
  if (from === -1) return { categories: renumber(rows), moved: false };
  const to = Math.max(0, Math.min(rows.length - 1, Math.trunc(toIndex) || 0));
  if (to === from) return { categories: renumber(rows), moved: false };
  const [row] = rows.splice(from, 1); rows.splice(to, 0, row);
  return { categories: renumber(rows), moved: true };
 }
 function renameCategory(categories, id, name, lang) {
  const text = String(name || '').trim();
  if (!text) return { categories: clone(categories || []), renamed: false };
  let renamed = false;
  const next = (Array.isArray(categories) ? categories : []).map((c) => {
   if (String(c.id) !== String(id)) return c;
   renamed = true;
   const names = c.name && typeof c.name === 'object' ? { ...c.name } : { en: String(c.name || '') };
   names[lang || 'en'] = text;
   return { ...c, name: names };
  });
  return { categories: next, renamed };
 }
 // Merge `fromId` into `intoId`: its dishes move, the category goes.
 // Refuses self-merge, unknown ids, and deleting the last category.
 function mergeCategory(categories, items, fromId, intoId) {
  const cats = Array.isArray(categories) ? categories : [];
  const fail = (reason) => ({ ok: false, reason, categories: clone(cats), items: clone(items || []), movedItems: 0 });
  if (String(fromId) === String(intoId)) return fail('same');
  if (!cats.some((c) => String(c.id) === String(fromId))) return fail('missing-from');
  if (!cats.some((c) => String(c.id) === String(intoId))) return fail('missing-into');
  if (cats.length < 2) return fail('last');
  let movedItems = 0;
  const nextItems = (Array.isArray(items) ? items : []).map((item) => {
   if (!item || String(item.categoryId) !== String(fromId)) return item;
   movedItems += 1;
   return { ...item, categoryId: String(intoId) };
  });
  return { ok: true, movedItems, items: nextItems,
   categories: renumber(sortedCategories(cats.filter((c) => String(c.id) !== String(fromId)))) };
 }
 // Delete-with-move is merge by another name; kept separate so the console
 // can say which one the owner asked for.
 function deleteCategoryWithMove(categories, items, id, moveToId) {
  return mergeCategory(categories, items, id, moveToId);
 }

 // ---- 3. Analytics / reports --------------------------------------------
 function dayKey(ms, tz) {
  try { const p = hours.localParts(tz || 'UTC', ms); return p.year + '-' + pad(p.month) + '-' + pad(p.day); }
  catch (e) { const p = hours.localParts('UTC', ms); return p.year + '-' + pad(p.month) + '-' + pad(p.day); }
 }
 function hourOf(ms, tz) {
  try { return Math.floor(hours.localParts(tz || 'UTC', ms).minutes / 60) % 24; }
  catch (e) { return Math.floor(hours.localParts('UTC', ms).minutes / 60) % 24; }
 }
 function isCancelled(order) { return isVoid(order); }
 // periodDays: 1 = today, 7, 30 (local calendar days in the restaurant tz).
 // Cancelled orders never count as revenue. Payment mix reads the payments
 // map the console already keeps ({orderId:{status,tender,amountMinor,shares}}):
 // unpaid is what is left, never invented.
 function report(orders, payments, opts) {
  const given = opts || {};
  const tz = given.tz || 'UTC';
  const days = [1, 7, 30].indexOf(given.days) !== -1 ? given.days : 7;
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const todayParts = (() => { try { return hours.localParts(tz, nowMs); } catch (e) { return hours.localParts('UTC', nowMs); } })();
  const windowKeys = [];
  for (let i = days - 1; i >= 0; i -= 1) {
   const d = new Date(Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day - i));
   windowKeys.push(d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()));
  }
  const inWindow = new Set(windowKeys);
  const pays = payments && typeof payments === 'object' ? payments : {};
  const perHour = new Array(24).fill(0);
  const perHourRevenue = new Array(24).fill(0);
  const byDay = windowKeys.map((day) => ({ day, count: 0, revenueMinor: 0 }));
  const byDayMap = new Map(byDay.map((r) => [r.day, r]));
  const dishMap = new Map();
  const mix = { cash: { count: 0, amountMinor: 0 }, card: { count: 0, amountMinor: 0 },
   mixed: { count: 0, amountMinor: 0 }, unpaid: { count: 0, amountMinor: 0 } };
  let count = 0, revenueMinor = 0, cancelled = 0;
  const included = [], seenOrders = new Set();
  for (const order of Array.isArray(orders) ? orders : []) {
   if (!order || !Number.isFinite(order.atMs) || order.atMs < 0
    || !Number.isSafeInteger(order.totalMinor) || order.totalMinor < 0) continue;
   if (order.id) {
    if (seenOrders.has(String(order.id))) continue;
    seenOrders.add(String(order.id));
   }
   const key = dayKey(order.atMs, tz);
   if (!inWindow.has(key)) continue;
   if (isCancelled(order)) { cancelled += 1; continue; }
   included.push(order);
   count += 1; revenueMinor += order.totalMinor;
   const day = byDayMap.get(key); day.count += 1; day.revenueMinor += order.totalMinor;
   const hour = hourOf(order.atMs, tz);
   perHour[hour] += 1; perHourRevenue[hour] += order.totalMinor;
   for (const line of Array.isArray(order.lines) ? order.lines : []) {
    if (!line || !Number.isSafeInteger(line.qty) || line.qty <= 0) continue;
    const id = String(line.itemId || line.name || '?');
    const slot = dishMap.get(id) || { id, name: String(line.name || id), qty: 0, revenueMinor: 0 };
    slot.qty += line.qty;
    const lineMoney = Number.isSafeInteger(line.lineMinor) && line.lineMinor >= 0 ? line.lineMinor : null;
    const unitMoney = Number.isSafeInteger(line.unitMinor) && line.unitMinor >= 0 ? line.unitMinor : null;
    slot.revenueMinor += lineMoney !== null ? lineMoney
     : (unitMoney !== null && Number.isSafeInteger(unitMoney * line.qty) ? unitMoney * line.qty : 0);
    slot.name = String(line.name || slot.name);
    dishMap.set(id, slot);
   }
   // The mix reads what was collected (bugs 20/25): paid shares by tender,
   // the rest unpaid. A paid record of zero collects nothing, so it never
   // falls back to the bill total.
   const payment = pays[order.id] && typeof pays[order.id] === 'object' ? pays[order.id] : null;
   const shares = payment && Array.isArray(payment.shares) ? payment.shares : [];
   const safeShare = (v) => Number.isSafeInteger(v) && v > 0;
   if (shares.some((share) => share && safeShare(share.amountMinor))) {
    const seenShares = new Set();
    let collected = 0;
    const tendersUsed = new Set();
    for (const share of shares) {
     if (!share || !safeShare(share.amountMinor) || !share.paid) continue;
     const shareId = String(share.id || '');
     if (shareId && seenShares.has(shareId)) continue;
     if (shareId) seenShares.add(shareId);
     const tender = share.tender === 'card' ? 'card' : 'cash';
     mix[tender].amountMinor += share.amountMinor;
     tendersUsed.add(tender);
     collected += share.amountMinor;
    }
    for (const tender of tendersUsed) mix[tender].count += 1;
    const outstanding = Math.max(0, order.totalMinor - collected);
    if (outstanding > 0) { mix.unpaid.count += 1; mix.unpaid.amountMinor += outstanding; }
   } else if (payment && payment.status === 'paid'
    && Number.isSafeInteger(payment.amountMinor) && payment.amountMinor > 0) {
    const tender = ['cash', 'card', 'mixed'].indexOf(payment.tender) !== -1 ? payment.tender : 'mixed';
    mix[tender].count += 1;
    mix[tender].amountMinor += payment.amountMinor;
    if (payment.amountMinor < order.totalMinor) {
     mix.unpaid.count += 1;
     mix.unpaid.amountMinor += order.totalMinor - payment.amountMinor;
    }
   } else if (payment && payment.status === 'paid' && order.totalMinor === 0) {
    const tender = ['cash', 'card', 'mixed'].indexOf(payment.tender) !== -1 ? payment.tender : 'cash';
    mix[tender].count += 1;
   } else {
    mix.unpaid.count += 1; mix.unpaid.amountMinor += order.totalMinor;
   }
  }
  const topDishes = [...dishMap.values()]
   .sort((a, b) => b.qty - a.qty || b.revenueMinor - a.revenueMinor || (a.name < b.name ? -1 : 1))
   .slice(0, 8);
  let busiestHour = null;
  perHour.forEach((n, hour) => { if (n > 0 && (!busiestHour || n > busiestHour.count)) busiestHour = { hour, count: n }; });
  return { days, tz, from: windowKeys[0], to: windowKeys[windowKeys.length - 1],
   count, revenueMinor, averageMinor: count ? Math.round(revenueMinor / count) : 0,
   cancelled, byDay, perHour, perHourRevenue, busiestHour, topDishes,
   paymentMix: mix, orders: included };
 }
 function csvCell(value) {
  let text = String(value === undefined || value === null ? '' : value);
  // Formula injection (bug 46): an order id, table or dish name starting
  // with = + - @ (even after blanks a spreadsheet trims) would run as a
  // formula when the report is opened; a leading apostrophe keeps it text.
  // A plain number, negative included, is not a formula and stays one.
  if (/^[ \t\r]*[=+\-@]/.test(text) && !/^[ \t\r]*[+-]?\d+(\.\d+)?$/.test(text)) text = "'" + text;
  return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
 }
 // One row per included order plus a summary block; amounts stay integer
 // minor units with the currency named, so the file never re-prices history.
 function reportCSV(rep, currency) {
  const lines = ['day,hour,order_id,mode,table,total_minor,currency,items'];
  const rows = (rep && rep.orders ? rep.orders : []).slice().sort((a, b) => a.atMs - b.atMs);
  for (const order of rows) {
   lines.push([dayKey(order.atMs, rep.tz), hourOf(order.atMs, rep.tz), order.id, orderMode(order),
    order.table || '', order.totalMinor, currency || order.currency || '',
    (Array.isArray(order.lines) ? order.lines : []).map((l) => l.qty + 'x ' + l.name).join('; '),
   ].map(csvCell).join(','));
  }
  lines.push('');
  lines.push(['summary_days', rep ? rep.days : ''].map(csvCell).join(','));
  lines.push(['summary_orders', rep ? rep.count : 0].map(csvCell).join(','));
  lines.push(['summary_revenue_minor', rep ? rep.revenueMinor : 0].map(csvCell).join(','));
  lines.push(['summary_average_minor', rep ? rep.averageMinor : 0].map(csvCell).join(','));
  lines.push(['summary_cancelled_excluded', rep ? rep.cancelled : 0].map(csvCell).join(','));
  for (const tender of ['cash', 'card', 'mixed', 'unpaid']) {
   const slot = rep && rep.paymentMix ? rep.paymentMix[tender] : { count: 0, amountMinor: 0 };
   lines.push(['payment_' + tender + '_count', slot.count].map(csvCell).join(','));
   lines.push(['payment_' + tender + '_minor', slot.amountMinor].map(csvCell).join(','));
  }
  return lines.join('\n') + '\n';
 }

 // ---- 4. Profile / hours / branches / QR --------------------------------
 function branchId(name, taken) {
  const base = String(name || '').trim().toLowerCase()
   .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-').replace(/^-+|-+$/g, '') || 'branch';
  let id = base, n = 2;
  while (taken.has(id)) { id = base + '-' + n; n += 1; }
  return id;
 }
 function cleanBranch(branch) {
  const b = branch || {};
  return { id: String(b.id || '').trim(), name: String(b.name || '').trim().slice(0, 60),
   city: String(b.city || '').trim().slice(0, 40), address: String(b.address || '').trim().slice(0, 120),
   phone: String(b.phone || '').trim().slice(0, 24), active: b.active !== false,
   lat: b.lat !== null && b.lat !== undefined && b.lat !== ''
    && Number.isFinite(Number(b.lat)) && Math.abs(Number(b.lat)) <= 90 ? Number(b.lat) : null,
   lng: b.lng !== null && b.lng !== undefined && b.lng !== ''
    && Number.isFinite(Number(b.lng)) && Math.abs(Number(b.lng)) <= 180 ? Number(b.lng) : null,
   hours: b.hours && typeof b.hours === 'object' ? b.hours : null,
   overrides: b.overrides && typeof b.overrides === 'object' ? b.overrides : {} };
 }
 // Create or update one branch. A branch needs a name; ids are stable once
 // created (renaming never breaks a guest's saved branch choice).
 function upsertBranch(branches, patch) {
  const rows = (Array.isArray(branches) ? branches : []).map(cleanBranch).filter((b) => b.id && b.name);
  const given = cleanBranch(patch);
  if (!given.name) return { ok: false, reason: 'name', branches: rows };
  if (given.id) {
   const i = rows.findIndex((b) => b.id === given.id);
   if (i === -1) return { ok: false, reason: 'missing', branches: rows };
   rows[i] = { ...rows[i], ...given, id: rows[i].id,
    hours: given.hours === null ? rows[i].hours : given.hours,
    overrides: patch && patch.overrides ? given.overrides : rows[i].overrides };
   return { ok: true, branches: rows, branch: rows[i] };
  }
  given.id = branchId(given.name, new Set(rows.map((b) => b.id)));
  rows.push(given);
  return { ok: true, branches: rows, branch: given };
 }
 function deleteBranch(branches, id) {
  const rows = (Array.isArray(branches) ? branches : []).map(cleanBranch).filter((b) => b.id && b.name);
  const next = rows.filter((b) => b.id !== String(id));
  return { ok: next.length !== rows.length, branches: next };
 }
 // Copy one day's ranges to the other days (the "same hours all week" edit
 // owners actually make), returning a NEW hours object.
 const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
 function copyHoursToDays(hoursObj, fromDay, toDays) {
  const source = hoursObj && typeof hoursObj === 'object' ? hoursObj : {};
  const ranges = Array.isArray(source[fromDay]) ? clone(source[fromDay]) : [];
  const next = clone(source);
  for (const day of Array.isArray(toDays) ? toDays : []) {
   if (DAYS.indexOf(day) === -1 || day === fromDay) continue;
   next[day] = clone(ranges);
  }
  return next;
 }
 function qrLink(baseUrl, opts) {
  const given = opts || {};
  const base = String(baseUrl || '').split('?')[0];
  const params = [];
  if (given.table) params.push('table=' + encodeURIComponent(given.table));
  if (given.branchId) params.push('branch=' + encodeURIComponent(given.branchId));
  if (given.lang && given.lang !== 'en') params.push('lang=' + encodeURIComponent(given.lang));
  return params.length ? base + '?' + params.join('&') : base;
 }

 // ---- 5. Inventory / low-stock workflow ---------------------------------
 // Same stock ceiling menu validation enforces (bug 56): a count of 1e15
 // is not stock, it is a corrupt number the console must refuse to write.
 const MAX_STOCK = 1000000;
 const validStock = (v) => Number.isSafeInteger(v) && v >= 0 && v <= MAX_STOCK;
 function tracked(item) { return !!item && Number.isInteger(item.stockQty); }
 function stockState(item, threshold) {
  if (!tracked(item)) return 'untracked';
  if (item.stockQty <= 0) return 'out';
  const limit = Number.isInteger(threshold) && threshold >= 0 ? threshold : 3;
  return item.stockQty <= limit ? 'low' : 'ok';
 }
 function lowStockList(items, threshold) {
  return (Array.isArray(items) ? items : [])
   .filter((item) => ['out', 'low'].indexOf(stockState(item, threshold)) !== -1)
   .map((item) => ({ id: item.id, name: item.name, stockQty: item.stockQty,
    state: stockState(item, threshold) }))
   .sort((a, b) => a.stockQty - b.stockQty || (String(a.id) < String(b.id) ? -1 : 1));
 }
 // Adjust one dish's stock by delta (or set it). Zero is sold out by
 // derivation (stock.js isOut), so no second flag can disagree with the
 // count. Returns the new items array plus the history entry to persist.
 function adjustStock(items, id, change, opts) {
  const given = opts || {};
  const rows = Array.isArray(items) ? items : [];
  const index = rows.findIndex((item) => item && String(item.id) === String(id));
  if (index === -1) return { ok: false, reason: 'missing', items: rows, entry: null };
  const item = rows[index];
  // A corrupt stored count (negative, or past the ceiling) is read as the
  // nearest real count, so the history entry never records -5 or 1e15
  // as where stock came from (bug 56).
  const from = tracked(item) ? Math.max(0, Math.min(MAX_STOCK, item.stockQty)) : null;
  let to;
  if (change && Number.isInteger(change.set)) {
   if (!validStock(change.set)) return { ok: false, reason: 'range', items: rows, entry: null };
   to = change.set;
  } else if (change && Number.isInteger(change.delta)) {
   if (!Number.isSafeInteger(change.delta) || Math.abs(change.delta) > MAX_STOCK)
    return { ok: false, reason: 'range', items: rows, entry: null };
   to = (from === null ? 0 : from) + change.delta;
   if (to < 0) to = 0; // removing more than remains floors at sold out
   if (to > MAX_STOCK) return { ok: false, reason: 'range', items: rows, entry: null };
  } else return { ok: false, reason: 'change', items: rows, entry: null };
  const next = rows.slice();
  next[index] = { ...item, stockQty: to };
  const entry = { atMs: Number.isFinite(given.atMs) && given.atMs > 0 ? given.atMs : Date.now(),
   // The history belongs to the profile whose stock moved (bug 34); the
   // console filters on this, legacy entries count as the first profile.
   ...(typeof given.profileId === 'string' && given.profileId ? { profileId: given.profileId } : {}),
   itemId: String(item.id),
   name: item.name && typeof item.name === 'object' ? (item.name.en || item.id) : String(item.name || item.id),
   from, to, delta: to - (from === null ? 0 : from),
   reason: String(given.reason || (from === null ? 'start-tracking' : 'adjust')) };
  return { ok: true, items: next, entry, state: stockState(next[index], given.threshold) };
 }
 function cleanHistory(list, cap) {
  const limit = Number.isInteger(cap) && cap > 0 ? cap : 100;
  // A history row is only a row if its counts could be stock (bug 56):
  // negative or 1e15 from/to/delta, and null/epoch timestamps, are
  // corruption and are dropped, not displayed as movements.
  return (Array.isArray(list) ? list : [])
   .filter((e) => e && Number.isFinite(e.atMs) && e.atMs > 0 && e.itemId && validStock(e.to)
    && (e.from === null || e.from === undefined || validStock(e.from))
    && (e.delta === undefined || (Number.isSafeInteger(e.delta) && Math.abs(e.delta) <= MAX_STOCK)))
   .slice(-limit);
 }
 function pushHistory(list, entry, cap) {
  const limit = Number.isInteger(cap) && cap > 0 ? cap : 100;
  if (!entry) return cleanHistory(list, limit);
  // The cap is per profile (bug 34): one café's stock moves must not evict
  // another café's history from the shared store, and pushing one profile's
  // entry never drops the others. Order is preserved.
  const all = cleanHistory((Array.isArray(list) ? list : []).concat(entry), Number.MAX_SAFE_INTEGER);
  const counts = new Map();
  for (let i = all.length - 1; i >= 0; i -= 1) {
   const key = typeof all[i].profileId === 'string' ? all[i].profileId : '';
   counts.set(key, (counts.get(key) || 0) + 1);
   if (counts.get(key) > limit) all.splice(i, 1);
  }
  return all;
 }

 const api = { BOARD_COLUMNS, DELIVERY_STATES, DAYS, kitchenStatus, nextStatus, backStatus,
  advanceTarget, elapsedMinutes, orderMode, boardFilter, boardColumns, bulkAdvance, summarizeBulk, createInFlightGuard, freshNewIds, isVoid, VOID,
  bulkEditItems, sortedCategories, reorderCategory, moveCategoryTo, renameCategory, mergeCategory,
  deleteCategoryWithMove, report, reportCSV, dayKey, hourOf, isCancelled,
  cleanBranch, upsertBranch, deleteBranch, copyHoursToDays, qrLink,
  tracked, stockState, lowStockList, adjustStock, cleanHistory, pushHistory, MAX_STOCK };
 if (isNode) module.exports = api;
 root.MenuAdmin29 = api;
})(typeof window !== 'undefined' ? window : globalThis);
