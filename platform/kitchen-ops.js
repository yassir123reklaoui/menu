// Kitchen operations (round 16, task 4): per-dish prep times, parallel-station
// order estimates, the queue quote a guest sees before ordering, station
// routing/tickets, and a capacity limit that pauses new orders honestly.
//
// Pure module: no I/O, no globals mutated, and the clock is injected as
// `nowMs` everywhere a time is needed (Date.now() is only the fallback when a
// caller does not inject one). The same maths serves the guest quote, the
// kitchen board and the tests, so the promise and the board cannot drift.
//
// Prep time for a dish, in order:
//   item.prepMinutes -> its category's prepMinutes -> the restaurant default
//   (restaurant.defaultPrepMinutes / prepMinutes) -> DEFAULT_PREP_MINUTES.
// Every value is clamped to 1..240 whole minutes; a missing/invalid value
// falls through to the next source instead of quoting nonsense.
//
// Order estimate — parallel stations, not a naive sum:
//   - A line of qty q takes prep * (1 + 0.5 * (q - 1)) minutes: three of the
//     same dish share the pan/oven, so quantity scales sublinearly.
//   - Each station (grill/cold/pastry/bar/other) runs `slots` jobs at once
//     (default 2, overridable per station); its lines are packed longest-first
//     onto the least-loaded slot, and the station's time is its busiest slot.
//   - Stations work in parallel, so the order's time is the slowest station's
//     makespan — a 20-minute grill dish plus an 18-minute cold dish is about
//     20 minutes, not 38. `naiveSumMinutes` is returned for contrast only.
//
// Queue quote: active orders ahead contribute, per station, the work they
// still have (their station makespan minus the time since they were placed,
// floored at 1 minute — a queued plate still has to be cooked). A guest's
// wait is the busiest backlog among the stations THEIR order uses, so a full
// grill does not delay a salad. Quote = wait + own estimate.
//
// Capacity: a restaurant may cap active orders and/or prep-minutes queued.
// At/over a cap, new orders pause with a plain reason and an expected reopen
// time, estimated from when enough active orders finish to fit new work.
(function (root) {
 const MIN_PREP_MINUTES = 1;
 const MAX_PREP_MINUTES = 240;
 const DEFAULT_PREP_MINUTES = 15;
 const DEFAULT_SLOTS_PER_STATION = 2;
 const DEFAULT_MAX_ACTIVE_ORDERS = 12;
 const DEFAULT_MAX_QUEUE_PREP_MINUTES = 120;
 const STATIONS = ['grill', 'cold', 'pastry', 'bar', 'other'];
 const ACTIVE_STATUSES = ['new', 'queued', 'accepted', 'preparing', 'cooking', 'in_progress'];
 const FINISHED_STATUSES = ['ready', 'done', 'served', 'cancelled', 'canceled', 'completed', 'rejected'];

 const list = (value) => (Array.isArray(value) ? value : []);
 const isObj = (value) => !!value && typeof value === 'object';
 const ceilMin = (value) => Math.ceil(value - 1e-9);

 function clampPrep(value) {
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.max(MIN_PREP_MINUTES, Math.min(MAX_PREP_MINUTES, Math.round(value)));
 }
 function nowOf(opts) {
  return opts && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
 }
 function menuOf(opts) {
  return (opts && (opts.menu || opts)) || {};
 }
 function categoriesOf(opts) {
  const menu = menuOf(opts);
  return list((opts && opts.categories) || menu.categories);
 }
 function itemsOf(opts) {
  const menu = menuOf(opts);
  return list((opts && opts.items) || menu.items);
 }
 function restaurantOf(opts) {
  const menu = menuOf(opts);
  return (opts && opts.restaurant) || menu.restaurant || {};
 }
 function categoryFor(item, opts) {
  if (opts && isObj(opts.category)) return opts.category;
  const id = item && (item.categoryId || item.category_id || item.category);
  if (!id || typeof id !== 'string') return null;
  return categoriesOf(opts).find((category) => category && category.id === id) || null;
 }
 function itemFor(line, opts) {
  if (!isObj(line)) return null;
  if (isObj(line.item)) return line.item;
  const id = line.itemId || line.item_id || line.id;
  const found = id ? itemsOf(opts).find((item) => item && item.id === id) : null;
  // A line that carries its own prep/station/name fields is its own item.
  return found || line;
 }
 function nameOf(thing) {
  const name = thing && thing.name;
  if (typeof name === 'string') return name;
  if (isObj(name)) return name.en || Object.values(name).find((v) => typeof v === 'string') || '';
  return (thing && (thing.title || thing.itemId || thing.id)) || '';
 }

 // prepMinutesFor(item, opts) -> whole minutes, clamped 1..240.
 // opts: { category, categories, menu, restaurant, defaultPrepMinutes }.
 // Also accepts prepMinutesFor(item, category, restaurant) positionally.
 function prepDetail(item, opts, restaurantArg) {
  const given = isObj(opts) && (opts.prepMinutes !== undefined || opts.id !== undefined)
   && !opts.menu && !opts.category && !opts.categories && !opts.restaurant
   ? { category: opts } : (opts || {});
  const restaurant = restaurantArg || restaurantOf(given);
  const category = categoryFor(item, given);
  const sources = [
   ['item', item && (item.prepMinutes !== undefined ? item.prepMinutes : item.prep_minutes)],
   ['category', category && (category.prepMinutes !== undefined ? category.prepMinutes : category.prep_minutes)],
   ['restaurant', given.defaultPrepMinutes !== undefined ? given.defaultPrepMinutes
    : (restaurant.defaultPrepMinutes !== undefined ? restaurant.defaultPrepMinutes
     : (restaurant.prepMinutes !== undefined ? restaurant.prepMinutes : restaurant.default_prep_minutes))],
  ];
  for (const [source, value] of sources) {
   const minutes = clampPrep(value);
   if (minutes !== null) return { minutes, source };
  }
  return { minutes: DEFAULT_PREP_MINUTES, source: 'default' };
 }
 function prepMinutesFor(item, opts, restaurantArg) {
  return prepDetail(item, opts, restaurantArg).minutes;
 }

 // Station routing. An explicit station on the item (or its category) wins;
 // otherwise the category/item wording is matched; anything unknown is
 // 'other' rather than being silently sent to the grill.
 const STATION_SYNONYMS = {
  grill: 'grill', griddle: 'grill', bbq: 'grill', barbecue: 'grill', hot: 'grill',
  kitchen: 'grill', stove: 'grill', oven: 'grill', fry: 'grill', fryer: 'grill',
  cold: 'cold', salad: 'cold', salads: 'cold', starter: 'cold', starters: 'cold',
  pastry: 'pastry', dessert: 'pastry', desserts: 'pastry', bakery: 'pastry',
  sweets: 'pastry', cake: 'pastry', cakes: 'pastry',
  bar: 'bar', drink: 'bar', drinks: 'bar', beverage: 'bar', beverages: 'bar',
  coffee: 'bar', juice: 'bar', juices: 'bar',
  other: 'other', expo: 'other', pass: 'other',
 };
 const STATION_KEYWORDS = [
  ['pastry', ['dessert', 'pastry', 'cake', 'bakery', 'sweet', 'tiramisu', 'ice cream', 'panna cotta']],
  ['bar', ['drink', 'beverage', 'coffee', 'tea', 'juice', 'soda', 'smoothie', 'mocktail', 'cocktail', 'espresso', 'latte', 'lemonade']],
  ['cold', ['salad', 'cold', 'starter', 'appetizer', 'ceviche', 'tartare', 'carpaccio', 'hummus', 'bruschetta']],
  ['grill', ['grill', 'bbq', 'barbecue', 'burger', 'steak', 'kebab', 'brochette', 'tagine', 'pizza', 'pasta', 'main', 'mains', 'hot', 'fried', 'roast', 'soup']],
 ];
 function normalizeStation(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return STATION_SYNONYMS[key] || (STATIONS.indexOf(key) !== -1 ? key : null);
 }
 function stationFor(item, opts) {
  const given = opts || {};
  const resolved = itemFor(item, given) || item || {};
  const category = categoryFor(resolved, given);
  const explicit = normalizeStation(resolved.station || resolved.kitchenStation || resolved.stationId)
   || normalizeStation(category && (category.station || category.kitchenStation));
  if (explicit) return explicit;
  const tags = list(resolved.tags).join(' ');
  const haystack = [category && category.id, category && nameOf(category),
   resolved.categoryId, nameOf(resolved), tags].filter(Boolean).join(' ').toLowerCase();
  for (const [station, keywords] of STATION_KEYWORDS) {
   if (keywords.some((word) => haystack.indexOf(word) !== -1)) return station;
  }
  return 'other';
 }

 function qtyOf(line) {
  const qty = line && (line.qty !== undefined ? line.qty : line.quantity);
  return Number.isFinite(qty) && qty > 0 ? Math.min(999, Math.floor(qty)) : 1;
 }
 function linesOf(input) {
  if (Array.isArray(input)) return input;
  if (isObj(input)) return list(input.lines || input.items || input.cart);
  return [];
 }
 function slotsFor(station, opts) {
  const given = opts || {};
  const perStation = given.stationSlots || given.slotsPerStation;
  const raw = isObj(perStation) ? perStation[station] : perStation;
  return Number.isFinite(raw) && raw > 0 ? Math.min(16, Math.floor(raw)) : DEFAULT_SLOTS_PER_STATION;
 }
 // One line's minutes: quantity shares the pan, so it scales sublinearly.
 function lineMinutes(prepMinutes, qty) {
  return prepMinutes * (1 + 0.5 * (qty - 1));
 }
 function resolveLines(input, opts) {
  return linesOf(input).filter(isObj).map((line) => {
   const item = itemFor(line, opts) || line;
   const prep = prepDetail(item, opts);
   const qty = qtyOf(line);
   return {
    itemId: line.itemId || line.item_id || item.id || null,
    name: nameOf(line) && line.name ? nameOf(line) : nameOf(item),
    qty,
    prepMinutes: prep.minutes,
    prepSource: prep.source,
    station: stationFor(item, opts),
    minutes: lineMinutes(prep.minutes, qty),
    notes: line.notes || line.note || '',
    modifiers: list(line.modifiers),
   };
  });
 }
 // Pack a station's lines longest-first onto its parallel slots (LPT); the
 // station is done when its busiest slot is done.
 function stationMakespan(lines, slots) {
  const loads = new Array(Math.max(1, slots)).fill(0);
  const jobs = lines.map((line) => line.minutes).sort((a, b) => b - a);
  for (const job of jobs) {
   let least = 0;
   for (let i = 1; i < loads.length; i += 1) if (loads[i] < loads[least]) least = i;
   loads[least] += job;
  }
  return Math.max(...loads);
 }

 // estimateOrder(linesOrOrder, opts) -> {
 //   minutes, makespanMinutes, naiveSumMinutes, workMinutes, qty,
 //   stations: { grill: { minutes, workMinutes, qty, lines }, ... }, lines }
 // `minutes` is the parallel-station makespan; `workMinutes` is the total
 // station work (what capacity accounting charges), `naiveSumMinutes` the
 // serial sum nobody should quote.
 function estimateOrder(input, opts) {
  const given = opts || {};
  const lines = resolveLines(input, given);
  const stations = {};
  for (const line of lines) {
   if (!stations[line.station]) stations[line.station] = { station: line.station, lines: [], qty: 0, workMinutes: 0, minutes: 0 };
   stations[line.station].lines.push(line);
   stations[line.station].qty += line.qty;
   stations[line.station].workMinutes += line.minutes;
  }
  let makespan = 0;
  for (const station of Object.values(stations)) {
   station.minutes = ceilMin(stationMakespan(station.lines, slotsFor(station.station, given)));
   station.workMinutes = ceilMin(station.workMinutes);
   makespan = Math.max(makespan, station.minutes);
  }
  const naive = lines.reduce((sum, line) => sum + line.minutes, 0);
  return {
   minutes: lines.length ? Math.max(1, makespan) : 0,
   makespanMinutes: lines.length ? Math.max(1, makespan) : 0,
   naiveSumMinutes: ceilMin(naive),
   workMinutes: Object.values(stations).reduce((sum, s) => sum + s.workMinutes, 0),
   qty: lines.reduce((sum, line) => sum + line.qty, 0),
   stations,
   lines,
  };
 }

 function statusOf(order) {
  const raw = order && (order.status || order.kitchenStatus || order.state);
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
 }
 function isActive(order) {
  if (!isObj(order)) return false;
  const status = statusOf(order);
  if (!status) return true; // a bare order in the queue list is work to do
  if (FINISHED_STATUSES.indexOf(status) !== -1) return false;
  return ACTIVE_STATUSES.indexOf(status) !== -1;
 }
 function startedAtMs(order) {
  for (const field of ['atMs', 'createdAtMs', 'created_at', 'createdAt', 'placedAtMs']) {
   if (order && Number.isFinite(order[field])) return order[field];
  }
  return null;
 }
 // What one active order still owes each station, and when it should finish.
 function remainingOf(order, opts) {
  const nowMs = nowOf(opts);
  const estimate = estimateOrder(order, opts);
  const start = startedAtMs(order);
  const elapsed = start === null ? 0 : Math.max(0, (nowMs - start) / 60000);
  const stations = {};
  let work = 0;
  for (const station of Object.values(estimate.stations)) {
   const remaining = Math.max(1, ceilMin(station.minutes - elapsed));
   stations[station.station] = remaining;
   work += remaining;
  }
  const remainingMinutes = Object.keys(stations).length
   ? Math.max(...Object.values(stations)) : Math.max(1, ceilMin(estimate.minutes - elapsed));
  return { order, estimate, stations, workMinutes: work || remainingMinutes,
   remainingMinutes, finishAtMs: nowMs + remainingMinutes * 60000 };
 }
 function activeOrdersOf(input, opts) {
  const fromInput = isObj(input) && !Array.isArray(input)
   ? (input.activeOrders || input.orders || input.queue) : null;
  const fromOpts = opts && (opts.activeOrders || opts.orders || opts.queue);
  return list(fromInput || fromOpts).filter(isActive);
 }
 function backlogOf(active, opts) {
  const stations = {};
  let work = 0;
  const remaining = active.map((order) => remainingOf(order, opts));
  for (const entry of remaining) {
   work += entry.workMinutes;
   for (const [station, minutes] of Object.entries(entry.stations)) {
    stations[station] = (stations[station] || 0) + minutes;
   }
  }
  return { stations, workMinutes: work, remaining };
 }

 // queueEstimate({ lines|order, activeOrders, menu, nowMs }) — or
 // queueEstimate(lines, activeOrders, opts). The quote a guest sees BEFORE
 // ordering: orders ahead, the wait they cause on this order's stations, the
 // order's own estimate, and the total with a ready time.
 function queueEstimate(input, activeArg, optsArg) {
  let given = {};
  let own = input;
  if (Array.isArray(activeArg) || isObj(optsArg)) {
   given = optsArg || {};
   given = { ...given, activeOrders: Array.isArray(activeArg) ? activeArg : given.activeOrders };
  } else if (isObj(activeArg)) {
   given = activeArg;
  }
  if (isObj(input) && !Array.isArray(input) && (input.lines || input.order || input.activeOrders)) {
   given = { ...input, ...given };
   own = input.order || input.lines || input;
  }
  const nowMs = nowOf(given);
  const active = activeOrdersOf(given, given);
  const backlog = backlogOf(active, given);
  const estimate = estimateOrder(own, given);
  const ownStations = Object.keys(estimate.stations);
  const relevant = ownStations.length ? ownStations : Object.keys(backlog.stations);
  const waitMinutes = relevant.reduce((max, s) => Math.max(max, backlog.stations[s] || 0), 0);
  const minutes = waitMinutes + estimate.minutes;
  return {
   minutes,
   totalMinutes: minutes,
   quoteMinutes: minutes,
   waitMinutes,
   ownMinutes: estimate.minutes,
   ordersAhead: active.length,
   activeOrders: active.length,
   queuedPrepMinutes: backlog.workMinutes,
   backlogByStation: backlog.stations,
   readyAtMs: nowMs + minutes * 60000,
   estimate,
  };
 }

 // stationTickets(orderOrLines, opts) -> one ticket per station present, in
 // canonical station order, each carrying only its own lines.
 function stationTickets(input, opts) {
  const given = opts || {};
  const estimate = estimateOrder(input, given);
  const orderId = isObj(input) ? (input.id || input.orderId || null) : (given.orderId || null);
  const table = isObj(input) ? (input.table !== undefined ? input.table : null) : null;
  return STATIONS.filter((station) => estimate.stations[station]).map((station) => {
   const bucket = estimate.stations[station];
   return {
    ticketId: (orderId ? orderId + ':' : '') + station,
    orderId,
    table,
    station,
    lines: bucket.lines,
    qty: bucket.qty,
    minutes: bucket.minutes,
    workMinutes: bucket.workMinutes,
   };
  });
 }

 function capacityConfig(opts) {
  const given = opts || {};
  const restaurant = restaurantOf(given);
  const capacity = given.capacity || restaurant.kitchenCapacity || restaurant.capacity || {};
  const pick = (...values) => values.find((v) => v !== undefined);
  const limit = (value, fallback) => {
   if (value === null || value === Infinity) return null; // explicitly uncapped
   return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
  };
  return {
   maxActiveOrders: limit(pick(given.maxActiveOrders, capacity.maxActiveOrders,
    restaurant.maxActiveOrders), DEFAULT_MAX_ACTIVE_ORDERS),
   maxQueuePrepMinutes: limit(pick(given.maxQueuePrepMinutes, given.maxPrepMinutesInQueue,
    capacity.maxQueuePrepMinutes, capacity.maxPrepMinutesInQueue,
    restaurant.maxQueuePrepMinutes), DEFAULT_MAX_QUEUE_PREP_MINUTES),
  };
 }
 // Earliest moment the queue drains enough for `need` (count and prep-work
 // ceilings), simulating active orders finishing at their remaining times.
 function reopenAtMs(backlog, activeCount, need, nowMs) {
  const finishes = backlog.remaining.slice()
   .sort((a, b) => a.finishAtMs - b.finishAtMs);
  let count = activeCount;
  let work = backlog.workMinutes;
  if (count <= need.maxCount && work <= need.maxWork) return nowMs;
  for (const entry of finishes) {
   count -= 1;
   work -= entry.workMinutes;
   if (count <= need.maxCount && work <= need.maxWork) return entry.finishAtMs;
  }
  return finishes.length ? finishes[finishes.length - 1].finishAtMs : nowMs;
 }
 function capacityModel(active, opts, candidateWork) {
  const given = opts || {};
  const nowMs = nowOf(given);
  const config = capacityConfig(given);
  const backlog = backlogOf(active, given);
  const reasons = [];
  if (config.maxActiveOrders !== null && active.length >= config.maxActiveOrders) {
   reasons.push('Kitchen is full: ' + active.length + ' orders are already in progress'
    + ' (limit ' + config.maxActiveOrders + ').');
  }
  if (config.maxQueuePrepMinutes !== null && backlog.workMinutes >= config.maxQueuePrepMinutes) {
   reasons.push('Kitchen queue is full: about ' + backlog.workMinutes
    + ' prep-minutes are already queued (limit ' + config.maxQueuePrepMinutes + ').');
  }
  const paused = reasons.length > 0;
  let reopen = null;
  if (paused || candidateWork !== undefined) {
   reopen = reopenAtMs(backlog, active.length, {
    maxCount: config.maxActiveOrders === null ? Infinity
     : config.maxActiveOrders - (candidateWork !== undefined ? 1 : 1),
    maxWork: config.maxQueuePrepMinutes === null ? Infinity
     : config.maxQueuePrepMinutes - (candidateWork || 0),
   }, nowMs);
  }
  const retryAfterMinutes = reopen === null ? null
   : Math.max(0, ceilMin((reopen - nowMs) / 60000));
  return { config, backlog, reasons, paused, reopenAtMs: paused ? reopen : null,
   retryAfterMinutes: paused ? retryAfterMinutes : null, nowMs };
 }

 // capacityState(activeOrdersOrInput, opts) -> whether the kitchen is taking
 // orders, and if not, why and when it expects to reopen.
 function capacityState(input, opts) {
  let given = opts || {};
  if (isObj(input) && !Array.isArray(input)
   && (input.activeOrders || input.orders || input.queue || input.nowMs !== undefined)) {
   given = { ...input, ...given };
  }
  const active = Array.isArray(input) ? input.filter(isActive) : activeOrdersOf(given, given);
  const model = capacityModel(active, given);
  // Round 17: a station at its own ceiling pauses new orders just as the
  // whole-kitchen caps do, and the reason names the station.
  const stations = stationLoad(active, { ...given, nowMs: model.nowMs });
  if (stations.paused) {
   model.paused = true;
   model.reasons = model.reasons.concat(stations.reasons);
   model.stationFull = stations.full;
  }
  const { config, backlog } = model;
  // Round 19: a station-only pause has no whole-kitchen reopen estimate, and
  // the old text said "about null minutes" for it.
  const reason = model.paused
   ? model.reasons.join(' ') + (Number.isFinite(model.retryAfterMinutes)
    ? ' New orders are paused; expected to reopen in about ' + model.retryAfterMinutes
      + ' minute' + (model.retryAfterMinutes === 1 ? '' : 's') + '.'
    : ' New orders are paused until that station clears.')
   : null;
  return {
   state: model.paused ? 'paused' : 'open',
   paused: model.paused,
   accepting: !model.paused,
   activeOrders: active.length,
   queuedPrepMinutes: backlog.workMinutes,
   backlogByStation: backlog.stations,
   maxActiveOrders: config.maxActiveOrders,
   maxQueuePrepMinutes: config.maxQueuePrepMinutes,
   utilization: {
    orders: config.maxActiveOrders ? active.length / config.maxActiveOrders : null,
    prepMinutes: config.maxQueuePrepMinutes ? backlog.workMinutes / config.maxQueuePrepMinutes : null,
   },
   reason,
   reasons: model.reasons,
   stations: stations.rows,
   stationFull: stations.full,
   reopenAtMs: model.reopenAtMs,
   expectedReopenAtMs: model.reopenAtMs,
   retryAfterMinutes: model.retryAfterMinutes,
  };
 }

 // admitOrder({ lines|order, activeOrders, menu, nowMs, ...capacity }) -> the
 // decision for one candidate order. Refusal is honest: it says which limit
 // is hit (including "your order itself would push the queue over") and when
 // to try again. An admitted order carries its queue quote.
 function admitOrder(input, opts) {
  let given = opts || {};
  let own = input;
  if (isObj(input) && !Array.isArray(input) && (input.lines || input.order || input.activeOrders)) {
   given = { ...input, ...given };
   own = input.order || input.lines || input;
  }
  const nowMs = nowOf(given);
  const active = activeOrdersOf(given, given);
  const estimate = estimateOrder(own, given);
  const model = capacityModel(active, given, estimate.workMinutes);
  const { config, backlog } = model;
  const reasons = model.reasons.slice();
  if (!model.paused) {
   if (config.maxActiveOrders !== null && active.length + 1 > config.maxActiveOrders) {
    reasons.push('Kitchen is full: ' + active.length + ' orders are already in progress'
     + ' (limit ' + config.maxActiveOrders + ').');
   }
   if (config.maxQueuePrepMinutes !== null
    && backlog.workMinutes + estimate.workMinutes > config.maxQueuePrepMinutes) {
    reasons.push('Kitchen queue cannot take this order yet: about ' + backlog.workMinutes
     + ' prep-minutes are queued and this order adds about ' + estimate.workMinutes
     + ' (limit ' + config.maxQueuePrepMinutes + ').');
   }
  }
  const admitted = reasons.length === 0;
  const reopen = admitted ? null : reopenAtMs(backlog, active.length, {
   maxCount: config.maxActiveOrders === null ? Infinity : config.maxActiveOrders - 1,
   maxWork: config.maxQueuePrepMinutes === null ? Infinity
    : config.maxQueuePrepMinutes - estimate.workMinutes,
  }, nowMs);
  const retryAfterMinutes = admitted ? null : Math.max(1, ceilMin((reopen - nowMs) / 60000));
  const queue = queueEstimate({ lines: linesOf(own), activeOrders: active, ...given, nowMs });
  return {
   admitted,
   ok: admitted,
   allowed: admitted,
   paused: !admitted,
   reason: admitted ? null
    : reasons.join(' ') + ' New orders are paused; expected to reopen in about '
      + retryAfterMinutes + ' minute' + (retryAfterMinutes === 1 ? '' : 's') + '.',
   reasons,
   reopenAtMs: reopen,
   expectedReopenAtMs: reopen,
   retryAfterMinutes,
   estimate,
   queue,
   capacity: capacityState(active, given),
  };
 }

 // ---------------------------------------------------------------- round 17 --
 // Per-station limits. A station is full when its queued work passes its own
 // ceiling or its tickets pass its own slot count; that feeds the same honest
 // pause as the whole-kitchen caps, and names the station in the reason.
 const DEFAULT_STATION_WORK_MINUTES = 45;
 function stationCapacity(opts) {
  const given = opts || {};
  const restaurant = restaurantOf(given);
  const configured = given.stationCapacity || restaurant.stationCapacity
   || restaurant.stationLimits || {};
  const out = {};
  for (const station of STATIONS) {
   const entry = isObj(configured[station]) ? configured[station] : {};
   // A station with no configured ceiling is uncapped, not silently capped at
   // a default: a restaurant that never set a limit must not start pausing.
   const work = Number.isFinite(entry.maxWorkMinutes) ? entry.maxWorkMinutes
    : Number.isFinite(entry.maxQueuePrepMinutes) ? entry.maxQueuePrepMinutes
     : (Number.isFinite(entry.workMinutes) ? entry.workMinutes : null);
   out[station] = {
    station,
    // Round 19: a station's own slot count is the one the console edits, so it
    // wins over the restaurant-wide default instead of being ignored.
    slots: Number.isFinite(entry.slots) && entry.slots > 0
     ? Math.min(16, Math.floor(entry.slots)) : slotsFor(station, given),
    maxWorkMinutes: Number.isFinite(work) && work > 0 ? Math.round(work) : null,
    maxTickets: Number.isFinite(entry.maxTickets) && entry.maxTickets > 0
     ? Math.floor(entry.maxTickets) : null,
   };
  }
  return out;
 }
 // stationLoad(activeOrders, opts) -> one row per station for the console's
 // load bars: how much work is queued, against what ceiling, and how full it is.
 function stationLoad(activeInput, opts) {
  const given = opts || {};
  const nowMs = nowOf(given);
  const capacity = stationCapacity(given);
  const active = list(activeInput).filter(isObj);
  const rows = STATIONS.map((station) => {
   const limit = capacity[station];
   let workMinutes = 0; let tickets = 0; let qty = 0;
   const orders = [];
   for (const order of active) {
    const estimate = estimateOrder(order, { ...given, nowMs });
    const bucket = estimate.stations[station];
    if (!bucket) continue;
    const placedAt = Number.isFinite(order.placedAtMs) ? order.placedAtMs
     : (Number.isFinite(order.created_at) ? order.created_at : nowMs);
    const elapsed = Math.max(0, (nowMs - placedAt) / 60000);
    const remaining = Math.max(1, bucket.minutes - elapsed);
    workMinutes += remaining;
    tickets += 1; qty += bucket.qty;
    orders.push({ orderId: order.id || order.orderId || null, minutes: Math.round(remaining) });
   }
   workMinutes = Math.round(workMinutes);
   const ratio = limit.maxWorkMinutes ? Math.min(1, workMinutes / limit.maxWorkMinutes) : 0;
   const overWork = limit.maxWorkMinutes !== null && workMinutes >= limit.maxWorkMinutes;
   const overTickets = limit.maxTickets !== null && tickets >= limit.maxTickets;
   const state = (overWork || overTickets) ? 'full' : (ratio >= 0.7 ? 'busy' : 'free');
   return { station, workMinutes, tickets, qty, slots: limit.slots,
    maxWorkMinutes: limit.maxWorkMinutes, maxTickets: limit.maxTickets,
    ratio: Math.round(ratio * 100) / 100, state, orders };
  });
  const full = rows.filter((row) => row.state === 'full');
  return { rows, full: full.map((row) => row.station), paused: full.length > 0,
   reasons: full.map((row) => row.station + ' is full: ' + row.workMinutes
    + ' prep-minutes queued (limit ' + row.maxWorkMinutes + ').') };
 }
 // queuePosition(activeOrders, orderId, opts) -> where the guest stands right
 // now, plus the numbers the app needs to move the bar without guessing.
 function queuePosition(activeInput, orderId, opts) {
  const given = opts || {};
  const nowMs = nowOf(given);
  const active = list(activeInput).filter(isObj);
  const index = active.findIndex((order) => (order.id || order.orderId) === orderId);
  if (index === -1) return { found: false, position: null, ahead: 0, total: active.length };
  const mine = active[index];
  const estimate = estimateOrder(mine, { ...given, nowMs });
  const aheadOrders = active.slice(0, index);
  let aheadMinutes = 0;
  const aheadStations = {};
  for (const order of aheadOrders) {
   const other = estimateOrder(order, { ...given, nowMs });
   const placedAt = Number.isFinite(order.placedAtMs) ? order.placedAtMs
    : (Number.isFinite(order.created_at) ? order.created_at : nowMs);
   const elapsed = Math.max(0, (nowMs - placedAt) / 60000);
   for (const station of Object.keys(estimate.stations)) {
    if (!other.stations[station]) continue;
    const remaining = Math.max(1, other.stations[station].minutes - elapsed);
    aheadStations[station] = (aheadStations[station] || 0) + remaining;
    aheadMinutes = Math.max(aheadMinutes, aheadStations[station]);
   }
  }
  const wait = Math.round(aheadMinutes);
  const readyIn = Math.round(wait + estimate.minutes);
  return {
   found: true, position: index + 1, ahead: index, total: active.length,
   waitMinutes: wait, ownMinutes: estimate.minutes, readyInMinutes: readyIn,
   readyAtMs: nowMs + readyIn * 60000,
   byStation: Object.keys(aheadStations).map((station) => ({ station,
    minutes: Math.round(aheadStations[station]) })),
  };
 }
 // prepLearning(samples, opts) -> what measured ready times say about each
 // dish's configured prep time. A suggestion is offered, never applied: the
 // owner confirms, and a thin sample stays quiet.
 const DEFAULT_LEARN_SAMPLE = 5;
 function prepLearning(samplesInput, opts) {
  const given = opts || {};
  const minSamples = Number.isFinite(given.minSamples) ? Math.max(1, given.minSamples)
   : DEFAULT_LEARN_SAMPLE;
  const items = {};
  for (const sample of list(samplesInput)) {
   if (!isObj(sample)) continue;
   const id = sample.itemId || sample.item_id;
   if (!id) continue;
   const measured = Number.isFinite(sample.minutes) ? sample.minutes
    : (Number.isFinite(sample.measuredMinutes) ? sample.measuredMinutes : null);
   if (measured === null || measured <= 0) continue;
   const bucket = items[id] || (items[id] = { itemId: id, name: sample.name || '',
    configured: clampPrep(sample.configuredMinutes) || null, samples: [] });
   if (bucket.configured === null && clampPrep(sample.configuredMinutes)) {
    bucket.configured = clampPrep(sample.configuredMinutes);
   }
   bucket.samples.push(measured);
  }
  const rows = Object.values(items).map((bucket) => {
   const sorted = bucket.samples.slice().sort((a, b) => a - b);
   const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
   const measured = clampPrep(median);
   const configured = bucket.configured || DEFAULT_PREP_MINUTES;
   const delta = measured - configured;
   const enough = bucket.samples.length >= minSamples;
   return {
    itemId: bucket.itemId, name: bucket.name, samples: bucket.samples.length,
    configuredMinutes: configured, measuredMinutes: measured,
    suggestedMinutes: measured, deltaMinutes: delta,
    // Only a real move earns a prompt: two minutes either way is noise.
    needsConfirmation: enough && Math.abs(delta) >= 3,
    confident: enough,
   };
  }).sort((a, b) => Math.abs(b.deltaMinutes) - Math.abs(a.deltaMinutes));
  return { rows, pending: rows.filter((row) => row.needsConfirmation), minSamples };
 }

 const api = {
  MIN_PREP_MINUTES, MAX_PREP_MINUTES, DEFAULT_PREP_MINUTES,
  DEFAULT_SLOTS_PER_STATION, DEFAULT_MAX_ACTIVE_ORDERS, DEFAULT_MAX_QUEUE_PREP_MINUTES,
  STATIONS, prepMinutesFor, prepDetail, estimateOrder, queueEstimate,
  stationFor, stationTickets, capacityState, admitOrder, isActive,
  stationCapacity, stationLoad, queuePosition, prepLearning,
  DEFAULT_STATION_WORK_MINUTES, DEFAULT_LEARN_SAMPLE,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformKitchenOps = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
