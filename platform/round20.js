// Round 20 pure rules: the checks and summaries behind four owner/guest
// surfaces, kept free of storage, transport and the clock so every rule can
// be tested directly and reused by the console, the worker and the guest
// card without any of them re-deriving it differently.
//
//  - dishScheduleSafety: a scheduled dish change must not silently lose its
//    category, drop a declared allergen, or land at a zero/invalid price.
//  - normalizeRoster / rosterComparison: planned hands per hour and station,
//    measured against the prep-minutes that actually arrived.
//  - digest schedule: when the weekly kitchen digest is due and whether it
//    can honestly be delivered on the chosen channel.
//  - queueCardState: the guest's own place, stated the same way whether the
//    order is queued, ready, done or cancelled.
//
// Pure: inputs are plain data, "now" is injected, nothing here sends mail,
// pushes a notification or writes anything.
(function (root) {
 'use strict';

 const ROSTER_VERSION = 1;
 const MAX_HANDS = 20;
 const DIGEST_CHANNELS = Object.freeze(['email', 'push']);
 const QUEUE_STATES = Object.freeze(['queued', 'ready', 'done', 'cancelled']);
 // Stable reason codes, in the order dishScheduleSafety reports them.
 const DISH_SAFETY_REASONS = Object.freeze([
  'missing-current-item', 'missing-next-item', 'missing-category',
  'allergen-dropped', 'price-zero', 'price-invalid',
 ]);

 function isObj(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
 function text(value) { return typeof value === 'string' ? value.trim() : ''; }
 function clamp(value, low, high) { return Math.min(high, Math.max(low, value)); }
 // Numbers and numeric strings (form values) both count; anything else is
 // null rather than a guessed zero.
 function numberOf(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
   const parsed = Number(value);
   return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
 }
 function round2(value) { return Math.round(value * 100) / 100; }

 // ------------------------------------------------------- dish scheduling ---
 function allergenSet(item) {
  const raw = item ? item.allergens : null;
  const list = Array.isArray(raw) ? raw
   : (typeof raw === 'string' ? raw.split(/[;,]/) : []);
  const out = new Set();
  for (const entry of list) {
   const key = text(entry).toLowerCase().replace(/[\s-]+/g, '_');
   if (key) out.add(key);
  }
  return out;
 }
 // The same normalisation for a bare list of keys, so the console can turn a
 // dropped allergen into its translated label with one spelling of the key
 // ('tree-nuts', 'Tree Nuts' and 'tree_nuts' are one allergen).
 function allergenIds(list) {
  return [...allergenSet({ allergens: list })].sort();
 }

 function categoryIds(categories) {
  if (categories === undefined || categories === null) return null; // not supplied: cannot verify
  const ids = new Set();
  const add = (value) => { const id = text(value); if (id) ids.add(id); };
  if (Array.isArray(categories) || categories instanceof Set) {
   for (const entry of categories) {
    if (typeof entry === 'string') add(entry);
    else if (isObj(entry)) add(entry.id || entry.categoryId || entry.category_id);
   }
  } else if (isObj(categories)) {
   for (const key of Object.keys(categories)) add(key);
  }
  return ids;
 }

 // dishScheduleSafety({currentItem, nextItem, categories})
 //   -> {ok, reasons: [codes], droppedAllergens: [keys]}
 // The scheduled (next) dish is checked against the live (current) one.
 // A missing next item reports only the missing-item codes: there is nothing
 // to check a category, allergen or price on. A missing current item still
 // lets the next dish be checked for category and price, but no allergen
 // comparison is possible. `categories` may be omitted, in which case only
 // the presence of a categoryId is required; when supplied (even empty) the
 // next dish's category must be one of them. Price is the integer minor-unit
 // priceMinor the rest of the platform uses: zero is its own code, anything
 // else that is not a positive integer is price-invalid.
 function dishScheduleSafety(input) {
  const given = isObj(input) ? input : {};
  const current = isObj(given.currentItem) ? given.currentItem : null;
  const next = isObj(given.nextItem) ? given.nextItem : null;
  const reasons = [];
  if (!current) reasons.push('missing-current-item');
  if (!next) {
   reasons.push('missing-next-item');
   return { ok: false, reasons, droppedAllergens: [] };
  }
  const categoryId = text(next.categoryId || next.category_id || next.category);
  const known = categoryIds(given.categories);
  if (!categoryId || (known !== null && !known.has(categoryId))) {
   reasons.push('missing-category');
  }
  let droppedAllergens = [];
  if (current) {
   const declared = allergenSet(next);
   droppedAllergens = [...allergenSet(current)]
    .filter((allergen) => !declared.has(allergen)).sort();
   if (droppedAllergens.length) reasons.push('allergen-dropped');
  }
  const price = next.priceMinor !== undefined ? next.priceMinor : next.price_minor;
  if (price === 0) reasons.push('price-zero');
  else if (!Number.isInteger(price) || price < 0) reasons.push('price-invalid');
  return { ok: reasons.length === 0, reasons, droppedAllergens };
 }

 // ---------------------------------------------------------------- roster ---
 function stationKey(value) {
  if (typeof value !== 'string') return '';
  const key = value.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 40);
  // Never let a station name become a prototype write.
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') return '';
  return key;
 }
 function handsOf(value) {
  const raw = isObj(value) ? value.hands : value;
  const parsed = numberOf(raw);
  if (parsed === null) return 0;
  return clamp(Math.round(parsed), 0, MAX_HANDS);
 }
 function hourOf(value) {
  const parsed = numberOf(value);
  if (parsed === null) return null;
  const hour = Math.trunc(parsed);
  return hour >= 0 && hour <= 23 ? hour : null;
 }

 // normalizeRoster(input) -> {version: 1, hours: {'0': {station: hands}, ...}}
 // Every hour 0-23 is present (possibly empty) and station keys are sorted,
 // so two rosters compare and store identically. Accepted inputs:
 //   {hours: {12: {grill: 2}}}            the canonical shape
 //   {12: {grill: 2}}                     a bare hours map
 //   [{grill: 2}, ...]                    array indexed by hour
 //   [{hour: 12, station: 'grill', hands: 2}, ...]
 //   [{hour: 12, stations: {grill: 2}}, ...]   (or hands: {grill: 2})
 // Hands are rounded to an integer and clamped to 0..MAX_HANDS; an unreadable
 // count becomes 0 rather than dropping the station the owner typed. Station
 // names are trimmed and lower-cased, so 'Grill' and 'grill' are one station.
 // A repeated hour/station keeps the last value given.
 function normalizeRoster(input) {
  const hours = {};
  for (let hour = 0; hour < 24; hour += 1) hours[String(hour)] = {};
  const put = (hour, station, hands) => {
   const key = stationKey(station);
   if (hour === null || !key) return;
   hours[String(hour)][key] = handsOf(hands);
  };
  const putMap = (hour, map) => {
   if (!isObj(map)) return;
   for (const station of Object.keys(map)) put(hour, station, map[station]);
  };
  const fromArray = (rows) => {
   rows.forEach((row, index) => {
    if (!isObj(row)) return;
    if (row.hour !== undefined || row.station !== undefined) {
     const hour = hourOf(row.hour);
     if (row.station !== undefined) put(hour, row.station, row.hands);
     else if (isObj(row.stations)) putMap(hour, row.stations);
     else if (isObj(row.hands)) putMap(hour, row.hands);
     else {
      const rest = { ...row };
      delete rest.hour;
      putMap(hour, rest);
     }
    } else {
     putMap(index <= 23 ? index : null, row);
    }
   });
  };
  const fromMap = (map) => {
   for (const key of Object.keys(map)) putMap(hourOf(key), map[key]);
  };
  if (Array.isArray(input)) fromArray(input);
  else if (isObj(input)) {
   if (Array.isArray(input.hours)) fromArray(input.hours);
   else if (isObj(input.hours)) fromMap(input.hours);
   else fromMap(input);
  }
  for (const hour of Object.keys(hours)) {
   const sorted = {};
   for (const station of Object.keys(hours[hour]).sort()) sorted[station] = hours[hour][station];
   hours[hour] = sorted;
  }
  return { version: ROSTER_VERSION, hours };
 }

 // rosterComparison(roster, measured) -> {rows, totals}
 // measured: [{hour, station, orders, prepMinutes}] — the prep-minutes that
 // actually arrived at that station in that hour. Duplicate hour/station rows
 // are summed; unreadable rows are skipped. One hand covers 60 prep-minutes
 // in an hour, so neededHands = ceil(measuredPrepMinutes / 60) (zero measured
 // prep needs zero hands). variance = plannedHands - neededHands: positive is
 // spare cover, negative is short. Rows cover the union of planned stations
 // (including an explicit 0) and measured stations, sorted by hour then
 // station. Totals sum the rows; total neededHands is the sum of the per-row
 // ceilings, not a ceiling of the grand total.
 function rosterComparison(roster, measured) {
  const planned = normalizeRoster(roster).hours;
  const buckets = new Map();
  const bucket = (hour, station) => {
   const key = hour + '|' + station;
   if (!buckets.has(key)) {
    buckets.set(key, { hour, station, plannedHands: 0, measuredOrders: 0, measuredPrepMinutes: 0 });
   }
   return buckets.get(key);
  };
  for (const hourKey of Object.keys(planned)) {
   for (const station of Object.keys(planned[hourKey])) {
    bucket(Number(hourKey), station).plannedHands = planned[hourKey][station];
   }
  }
  for (const row of (Array.isArray(measured) ? measured : [])) {
   if (!isObj(row)) continue;
   const hour = hourOf(row.hour);
   const station = stationKey(row.station);
   if (hour === null || !station) continue;
   const orders = numberOf(row.orders !== undefined ? row.orders : row.measuredOrders);
   const prep = numberOf(row.prepMinutes !== undefined ? row.prepMinutes
    : (row.measuredPrepMinutes !== undefined ? row.measuredPrepMinutes : row.prep_minutes));
   const entry = bucket(hour, station);
   entry.measuredOrders += orders === null ? 0 : Math.max(0, Math.round(orders));
   entry.measuredPrepMinutes += prep === null ? 0 : Math.max(0, prep);
  }
  const rows = [...buckets.values()]
   .sort((a, b) => a.hour - b.hour || (a.station < b.station ? -1 : a.station > b.station ? 1 : 0))
   .map((entry) => {
    const measuredPrepMinutes = round2(entry.measuredPrepMinutes);
    const neededHands = Math.ceil(measuredPrepMinutes / 60);
    const variance = entry.plannedHands - neededHands;
    return {
     hour: entry.hour, station: entry.station,
     plannedHands: entry.plannedHands,
     measuredOrders: entry.measuredOrders,
     measuredPrepMinutes, neededHands, variance,
     verdict: variance < 0 ? 'understaffed' : variance > 0 ? 'overstaffed' : 'ok',
    };
   });
  const totals = {
   plannedHands: 0, measuredOrders: 0, measuredPrepMinutes: 0,
   neededHands: 0, variance: 0,
   understaffedRows: 0, okRows: 0, overstaffedRows: 0,
  };
  for (const row of rows) {
   totals.plannedHands += row.plannedHands;
   totals.measuredOrders += row.measuredOrders;
   totals.measuredPrepMinutes += row.measuredPrepMinutes;
   totals.neededHands += row.neededHands;
   totals.variance += row.variance;
   totals[row.verdict + 'Rows'] += 1;
  }
  totals.measuredPrepMinutes = round2(totals.measuredPrepMinutes);
  return { rows, totals };
 }

 // ---------------------------------------------------------------- digest ---
 const WEEKDAY_NAMES = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
 };
 function validEmail(value) {
  const email = text(value).toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
 }

 // normalizeDigestSchedule(input) -> {enabled, channel, weekday, hour, minute, email}
 // weekday follows the JS convention (0 = Sunday .. 6 = Saturday); names are
 // accepted too. Defaults are a Monday 08:00 email digest, disabled: turning
 // it on is always an explicit act. An unrecognised channel falls back to
 // email, an out-of-range weekday to Monday, hour/minute are clamped, and an
 // email that does not look like one becomes '' so the delivery plan can say
 // missing-email instead of failing at send time.
 function normalizeDigestSchedule(input) {
  const given = isObj(input) ? input : {};
  const enabled = given.enabled === true || given.enabled === 1
   || ['true', 'yes', 'on'].indexOf(text(given.enabled).toLowerCase()) !== -1;
  const channelRaw = text(given.channel).toLowerCase();
  const channel = channelRaw === 'push' ? 'push' : 'email';
  let weekday = null;
  if (typeof given.weekday === 'string' && WEEKDAY_NAMES[given.weekday.trim().toLowerCase()] !== undefined) {
   weekday = WEEKDAY_NAMES[given.weekday.trim().toLowerCase()];
  } else {
   const parsed = numberOf(given.weekday);
   if (parsed !== null && Math.trunc(parsed) >= 0 && Math.trunc(parsed) <= 6) weekday = Math.trunc(parsed);
  }
  const hourParsed = numberOf(given.hour);
  const minuteParsed = numberOf(given.minute);
  return {
   enabled, channel,
   weekday: weekday === null ? 1 : weekday,
   hour: hourParsed === null ? 8 : clamp(Math.trunc(hourParsed), 0, 23),
   minute: minuteParsed === null ? 0 : clamp(Math.trunc(minuteParsed), 0, 59),
   email: validEmail(given.email),
  };
 }
 // The schedule under its shorter name; same function, same result.
 const digestSchedule = normalizeDigestSchedule;

 // nextDigestAt(settings, fromMs, tzOffsetMinutes) -> ms epoch | null
 // Deliberately simple and fixed-offset: weekday/hour/minute are wall-clock
 // time at tzOffsetMinutes east of UTC (Casablanca +60, New York winter
 // -300), with no daylight-saving rules — the caller passes the offset that
 // applies now. The result is strictly after fromMs, so asking at the exact
 // scheduled minute returns next week's digest, never "right now". A disabled
 // schedule, or an unreadable fromMs, returns null.
 function nextDigestAt(settings, fromMs, tzOffsetMinutes) {
  const schedule = normalizeDigestSchedule(settings);
  if (!schedule.enabled) return null;
  const from = fromMs instanceof Date ? fromMs.getTime() : numberOf(fromMs);
  if (from === null) return null;
  const offsetParsed = numberOf(tzOffsetMinutes);
  const offset = offsetParsed === null ? 0 : clamp(Math.trunc(offsetParsed), -720, 840);
  const shiftMs = offset * 60000;
  const local = new Date(from + shiftMs);
  let addDays = (schedule.weekday - local.getUTCDay() + 7) % 7;
  let candidateLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(),
   local.getUTCDate() + addDays, schedule.hour, schedule.minute, 0, 0);
  if (candidateLocal <= from + shiftMs) {
   addDays += 7;
   candidateLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(),
    local.getUTCDate() + addDays, schedule.hour, schedule.minute, 0, 0);
  }
  return candidateLocal - shiftMs;
 }

 function pctText(value) {
  const parsed = numberOf(value);
  if (parsed === null || parsed < 0) return null;
  return String(Math.round(parsed * 10) / 10) + '%';
 }
 function restaurantName(restaurant) {
  if (typeof restaurant === 'string') return text(restaurant);
  if (!isObj(restaurant)) return '';
  if (typeof restaurant.name === 'string') return text(restaurant.name);
  if (isObj(restaurant.name)) {
   return text(restaurant.name.en)
    || text(Object.values(restaurant.name).find((value) => text(value)));
  }
  return text(restaurant.slug);
 }

 // digestSubject({restaurant, verdict, lateRatePct, targetPct}) -> string
 // One line an owner can triage from an inbox: whose digest, the staffing
 // verdict when there is one, and the late rate against its target when both
 // are known. Missing pieces are omitted, never printed as blanks or NaN.
 function digestSubject(input) {
  const given = isObj(input) ? input : {};
  const name = restaurantName(given.restaurant).replace(/\s+/g, ' ').slice(0, 60);
  let subject = (name ? name + ' weekly kitchen digest' : 'Weekly kitchen digest');
  const verdict = text(isObj(given.verdict) ? given.verdict.verdict : given.verdict)
   .replace(/\s+/g, ' ');
  if (verdict) subject += ': ' + verdict;
  const late = pctText(given.lateRatePct);
  const target = pctText(given.targetPct);
  if (late && target) subject += ' · late ' + late + ' (target ' + target + ')';
  else if (late) subject += ' · late ' + late;
  return subject;
 }

 // digestDeliveryPlan({settings, mailConfigured, pushConfigured, csv})
 //   -> {ok, channel, reason, to, attachment}
 // Decides, without sending anything, whether the digest can go out and what
 // rides along. reason is a stable code: 'ready', 'disabled', 'missing-email',
 // 'mail-not-configured', 'push-not-configured' or 'missing-csv'. Checks run
 // in the order an owner can fix them: off first, then a missing address,
 // then the transport, then the payload. The CSV attaches to email only; a
 // push plan carries no attachment. `to` is the recipient for email, else null.
 function digestDeliveryPlan(input) {
  const given = isObj(input) ? input : {};
  const settings = normalizeDigestSchedule(given.settings);
  const plan = (ok, reason, attachment) => ({
   ok, channel: settings.channel, reason,
   to: settings.channel === 'email' && settings.email ? settings.email : null,
   attachment: attachment || null,
  });
  if (!settings.enabled) return plan(false, 'disabled');
  if (settings.channel === 'email') {
   if (!settings.email) return plan(false, 'missing-email');
   if (!given.mailConfigured) return plan(false, 'mail-not-configured');
   if (typeof given.csv !== 'string' || given.csv.trim() === '') return plan(false, 'missing-csv');
   return plan(true, 'ready', {
    filename: 'kitchen-digest.csv', contentType: 'text/csv', content: given.csv,
   });
  }
  if (!given.pushConfigured) return plan(false, 'push-not-configured');
  return plan(true, 'ready');
 }

 // ------------------------------------------------------------- guest card --
 // The digest's stable reason codes and the sentence key each one reads as in
 // the console. Every code the delivery route can answer with is here; a code
 // nobody has translated yet falls back to a plain sentence at the call site,
 // never to the protocol string.
 const DIGEST_REASON_KEYS = Object.freeze({
  'disabled': 'admin.r20.reasonDisabled',
  'missing-email': 'admin.r20.reasonMissingEmail',
  'mail-not-configured': 'admin.r20.reasonMailNotConfigured',
  'push-not-configured': 'admin.r20.reasonPushNotConfigured',
  'no-subscription': 'admin.r20.reasonNoSubscription',
  'not-due': 'admin.r20.reasonNotDue',
  'sent': 'admin.r20.reasonSent',
  'mail-failed': 'admin.r20.reasonMailFailed',
  'push-failed': 'admin.r20.reasonPushFailed',
 });
 function digestReasonKey(code) {
  return DIGEST_REASON_KEYS[text(code).toLowerCase()] || '';
 }

 const STATUS_STATE = {
  new: 'queued', preparing: 'queued', queued: 'queued', pending: 'queued',
  waiting: 'queued', acknowledged: 'queued',
  ready: 'ready',
  done: 'done', served: 'done', completed: 'done', complete: 'done',
  cancelled: 'cancelled', canceled: 'cancelled', rejected: 'cancelled',
 };
 function orderIdOf(order) {
  if (typeof order === 'string' || typeof order === 'number') return String(order);
  if (!isObj(order)) return '';
  const id = order.id !== undefined ? order.id : order.orderId;
  return id === undefined || id === null ? '' : String(id);
 }
 function tableOf(order) {
  if (!isObj(order)) return null;
  const table = order.table !== undefined ? order.table
   : (order.tableLabel !== undefined ? order.tableLabel : order.table_label);
  if (table === undefined || table === null || text(String(table)) === '') return null;
  return String(table).trim();
 }

 // queueCardState(queue, order)
 //   -> {state, position, total, ahead, table, ready}
 // `queue` is the active orders in FIFO order (as supplied; never re-sorted),
 // or a summary object {active|orders: [...]} / {position, total, ahead,
 // ready, status}. `order` is the guest's order object or just its id.
 // state is queued | ready | done | cancelled, mapped from the platform
 // statuses (new/preparing are queued, served is done). position is 1-based
 // among the still-queued orders and ahead = position - 1; once the order is
 // ready, done or cancelled it has no place in line, so position is null and
 // ahead is 0, while total still says how many orders remain queued. A queued
 // order that is not in the queue also gets position null rather than an
 // invented place. ready is true only while the food is waiting to be picked
 // up (state 'ready'), not after it is done.
 function queueCardState(queue, order) {
  const list = Array.isArray(queue) ? queue
   : (isObj(queue) && Array.isArray(queue.active) ? queue.active
    : (isObj(queue) && Array.isArray(queue.orders) ? queue.orders : null));
  const summary = isObj(queue) && !list ? queue : null;
  const id = orderIdOf(order);
  const entry = list && id
   ? list.find((row) => isObj(row) && orderIdOf(row) === id) || null : null;
  const statusRaw = text(isObj(order) && order.status !== undefined ? order.status
   : (entry ? entry.status : (summary ? summary.status : ''))).toLowerCase();
  let state = STATUS_STATE[statusRaw] || null;
  if (!state && summary && summary.ready === true) state = 'ready';
  if (!state) state = 'queued';

  const queuedRows = list
   ? list.filter((row) => isObj(row) && (STATUS_STATE[text(row.status).toLowerCase()] || 'queued') === 'queued')
   : null;
  let position = null;
  let total;
  let ahead = 0;
  if (queuedRows) {
   total = queuedRows.length;
   if (state === 'queued' && id) {
    const index = queuedRows.findIndex((row) => orderIdOf(row) === id);
    if (index !== -1) { position = index + 1; ahead = index; }
   }
  } else if (summary) {
   const summaryTotal = numberOf(summary.total);
   total = summaryTotal === null ? 0 : Math.max(0, Math.trunc(summaryTotal));
   if (state === 'queued') {
    const summaryPosition = numberOf(summary.position);
    if (summaryPosition !== null && summaryPosition >= 1) {
     position = Math.trunc(summaryPosition);
     const summaryAhead = numberOf(summary.ahead);
     ahead = summaryAhead === null ? position - 1 : Math.max(0, Math.trunc(summaryAhead));
     if (total < position) total = position;
    }
   }
  } else {
   total = 0;
  }
  return {
   state, position, total, ahead,
   table: tableOf(order) || tableOf(entry),
   ready: state === 'ready',
  };
 }

 const api = {
  ROSTER_VERSION, MAX_HANDS, DIGEST_CHANNELS, QUEUE_STATES, DISH_SAFETY_REASONS,
  DIGEST_REASON_KEYS, digestReasonKey, allergenIds,
  dishScheduleSafety,
  normalizeRoster, rosterComparison,
  normalizeDigestSchedule, digestSchedule, nextDigestAt, digestSubject, digestDeliveryPlan,
  queueCardState,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuRound20 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
