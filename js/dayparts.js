// Dayparts: named time windows (breakfast, lunch, dinner, a late-night menu)
// that hide categories or dishes and can reprice them, without duplicating a
// menu profile.
//
// Model (additive on the menu document):
//   menu.dayparts[] = {
//     id, name: {en, ar, fr, es},
//     days: ['mon'..'sun'] (absent/empty means every day),
//     from: 'HH:MM', to: 'HH:MM'   // to < from wraps past midnight
//     hideCategories: [categoryId], hideItems: [itemId],
//     price: { categories: {categoryId: rule}, items: {itemId: rule} }
//   }
//   rule = { kind: 'percent', value } | { kind: 'fixed', value } | { kind: 'set', value }
//   percent: value is a whole percent added to the base price (-20 = 20% off)
//   fixed:   value is a minor-unit delta (+200 = 2.00 more)
//   set:     value is the absolute minor-unit price
//
// Rules, stated once:
// - A window starts at `from` and ends at `to`; from is inclusive, to is
//   exclusive, so 12:00-15:00 no longer applies at 15:00.
// - A window whose to is before its from runs past midnight: Friday
//   22:00-02:00 covers Friday 22:00-24:00 and Saturday 00:00-02:00.
// - Overlapping windows on the same day are REFUSED by validateDayparts; if a
//   document still contains an overlap (an old import), the FIRST matching
//   window in document order wins, deterministically.
// - An item rule beats a category rule; a percent price rounds half-up to a
//   whole minor unit and never goes below zero.
// - No dayparts means the menu the guest sees is the menu document, unchanged.
// Pure: no storage, no DOM; the clock and timezone arrive as arguments.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const options = isNode ? require('./options.js') : root.MenuOptions;
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const hasText = (value) => typeof value === 'string' && value.trim() !== '';
 const DAYS = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
 const EPS = 1e-9;
 const roundHalfUp = (value) => (value < 0 ? -Math.floor(-value + 0.5 + EPS) : Math.floor(value + 0.5 + EPS));
 const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$|^24:00$/;
 function minutesOf(text) {
  if (!hasText(text) || !TIME.test(text.trim())) return null;
  const parts = text.trim().split(':').map(Number);
  return parts[0] * 60 + parts[1];
 }
 function pad(n) { return String(n).padStart(2, '0'); }
 function dayKeyFor(ms, tz) {
  try {
   const p = hours.localParts(hours.zoneOr(tz), ms);
   return p.year + '-' + pad(p.month) + '-' + pad(p.day);
  } catch (e) {
   const d = new Date(ms);
   return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
 }
 // Weekday of a YYYY-MM-DD key, as 'sun'..'sat', without a timezone (the key
 // is already local).
 function weekdayOf(key) {
  const parts = String(key || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return DAYS[d.getUTCDay()];
 }
 function shiftDay(key, delta) {
  const parts = String(key || '').split('-').map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + delta));
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
 }
 function daySet(value) {
  if (value === undefined || value === null || value === 'all') return new Set(DAYS);
  const given = list(value).filter(hasText).map((day) => day.trim().toLowerCase());
  return given.length ? new Set(given.filter((day) => DAYS.indexOf(day) !== -1)) : new Set(DAYS);
 }
 function validRule(rule) {
  if (!object(rule)) return false;
  if (rule.kind !== 'percent' && rule.kind !== 'fixed' && rule.kind !== 'set') return false;
  if (!Number.isInteger(rule.value)) return false;
  if (rule.kind === 'set') return rule.value >= 0;
  if (rule.kind === 'percent') return rule.value > -100 && rule.value < 1000;
  return true;
 }
 // validateDayparts(dayparts, at?) -> errors[]. Absent is valid.
 function validateDayparts(dayparts, at) {
  const where = at || 'dayparts';
  if (dayparts === undefined || dayparts === null) return [];
  if (!Array.isArray(dayparts)) return [where + ': must be an array'];
  const E = [], ids = new Set(), seen = [];
  dayparts.forEach((daypart, i) => {
   const here = where + '[' + i + ']';
   if (!object(daypart)) { E.push(here + ': must be an object'); return; }
   if (!hasText(daypart.id)) E.push(here + '.id: must be a non-empty string');
   else if (ids.has(daypart.id)) E.push(here + '.id: duplicate daypart id "' + daypart.id + '"');
   else ids.add(daypart.id);
   const name = daypart.name;
   const nameOk = typeof name === 'string' ? !!name.trim()
    : (object(name) && Object.keys(name).some((key) => hasText(name[key])));
   if (!nameOk) E.push(here + '.name: must have at least one language filled in');
   const from = minutesOf(daypart.from), to = minutesOf(daypart.to);
   if (from === null) E.push(here + '.from: must be a time such as "12:00"');
   if (to === null) E.push(here + '.to: must be a time such as "15:00"');
   if (from !== null && to !== null && from === to) E.push(here + '.to: must differ from .from');
   if (daypart.days !== undefined && daypart.days !== 'all' && !Array.isArray(daypart.days)) {
    E.push(here + '.days: must be "all" or an array of mon..sun');
   } else if (Array.isArray(daypart.days)) {
    daypart.days.forEach((day) => {
     if (!hasText(day) || DAYS.indexOf(String(day).trim().toLowerCase()) === -1) {
      E.push(here + '.days: "' + day + '" is not one of mon..sun');
     }
    });
   }
   for (const key of ['hideCategories', 'hideItems']) {
    if (daypart[key] === undefined) continue;
    if (!Array.isArray(daypart[key]) || daypart[key].some((id) => !hasText(id))) {
     E.push(here + '.' + key + ': must be an array of ids');
    }
   }
   const price = daypart.price;
   if (price !== undefined) {
    if (!object(price)) E.push(here + '.price: must be an object');
    else {
     for (const key of ['categories', 'items']) {
      if (price[key] === undefined) continue;
      if (!object(price[key])) { E.push(here + '.price.' + key + ': must be an object'); continue; }
      for (const id of Object.keys(price[key])) {
       if (!validRule(price[key][id])) E.push(here + '.price.' + key + '.' + id + ': must be {kind: percent|fixed|set, value: integer}');
      }
     }
    }
   }
   if (from !== null && to !== null && from !== to && !E.some((e) => e.startsWith(here + '.'))) seen.push(daypart);
  });
  // Overlap check on a representative week: two windows that share a minute
  // on the same weekday are refused, because precedence would be a coin toss
  // for the owner.
  const monday = '2026-12-14';
  for (let a = 0; a < seen.length; a += 1) {
   for (let b = a + 1; b < seen.length; b += 1) {
    let clash = false;
    for (let d = 0; d < 7 && !clash; d += 1) {
     const key = shiftDay(monday, d);
     for (let m = 0; m < 1440 && !clash; m += 1) {
      if (coversMinute(seen[a], key, m) && coversMinute(seen[b], key, m)) clash = true;
     }
    }
    if (clash) E.push(where + ': "' + (seen[a].id || a) + '" and "' + (seen[b].id || b) + '" overlap; move one window');
   }
  }
  return E;
 }
 // Does a window cover this local day + minute? See the past-midnight rule.
 function coversMinute(daypart, dayKey, minutes) {
  if (!object(daypart)) return false;
  const from = minutesOf(daypart.from), to = minutesOf(daypart.to);
  if (from === null || to === null || from === to) return false;
  const today = weekdayOf(dayKey);
  if (!today) return false;
  const days = daySet(daypart.days);
  if (from < to) return days.has(today) && minutes >= from && minutes < to;
  if (days.has(today) && minutes >= from) return true;
  const yesterday = weekdayOf(shiftDay(dayKey, -1));
  return days.has(yesterday) && minutes < to;
 }
 // activeAt(dayparts, {dayKey, minutes}) -> the first matching window or null.
 function activeAt(dayparts, ctx) {
  const given = ctx || {};
  const key = typeof given.dayKey === 'string' ? given.dayKey : dayKeyFor(Number.isFinite(given.nowMs) ? given.nowMs : Date.now(), given.tz);
  const minutes = Number.isInteger(given.minutes) ? given.minutes
   : (Number.isFinite(given.nowMs) ? localMinutes(given.nowMs, given.tz) : 0);
  for (const daypart of list(dayparts)) if (coversMinute(daypart, key, minutes)) return daypart;
  return null;
 }
 function localMinutes(ms, tz) {
  try {
   const p = hours.localParts(hours.zoneOr(tz), ms);
   return p.minutes;
  } catch (e) {
   const d = new Date(ms);
   return d.getUTCHours() * 60 + d.getUTCMinutes();
  }
 }
 // applyPrice(priceMinor, rule) -> integer minor. Percent rounds half-up on
 // the result and never goes below zero; a missing/unknown rule is the price.
 function applyPrice(priceMinor, rule) {
  if (!Number.isInteger(priceMinor)) return priceMinor;
  if (!validRule(rule)) return priceMinor;
  if (rule.kind === 'set') return rule.value;
  if (rule.kind === 'fixed') return Math.max(0, priceMinor + rule.value);
  return Math.max(0, roundHalfUp((priceMinor * (100 + rule.value)) / 100));
 }
 // priceFor(item, daypart) -> {priceMinor, baseMinor, rule, changed}
 function priceFor(item, daypart) {
  const base = item && Number.isInteger(item.priceMinor) ? item.priceMinor : 0;
  const price = object(daypart && daypart.price) || {};
  const itemRule = object(price.items) ? price.items[item && item.id] : undefined;
  const categoryRule = object(price.categories) ? price.categories[item && item.categoryId] : undefined;
  const rule = validRule(itemRule) ? itemRule : (validRule(categoryRule) ? categoryRule : null);
  const next = applyPrice(base, rule);
  return { priceMinor: next, baseMinor: base, rule, changed: next !== base };
 }
 // guestMenu(menu, ctx) -> { daypart, categories, items, hiddenItems,
 //   hiddenCategories, priced }
 // The guest document for this moment: hidden categories take their dishes
 // with them, hidden dishes disappear, and every remaining dish carries the
 // price of the window. With no active window the document is returned as a
 // shallow copy with the same arrays' contents, unchanged.
 function guestMenu(menu, ctx) {
  const doc = object(menu) || {};
  const daypart = activeAt(doc.dayparts, ctx);
  if (!daypart) {
   return {
    daypart: null, categories: list(doc.categories).slice(), items: list(doc.items).slice(),
    hiddenItems: [], hiddenCategories: [], priced: 0,
   };
  }
  const hiddenCategories = new Set(list(daypart.hideCategories));
  const hiddenItems = new Set(list(daypart.hideItems));
  const categories = list(doc.categories).filter((category) => object(category) && !hiddenCategories.has(category.id));
  const keptCategories = new Set(categories.map((category) => category.id));
  const items = [];
  let priced = 0;
  for (const item of list(doc.items)) {
   if (!object(item) || hiddenItems.has(item.id) || !keptCategories.has(item.categoryId)) continue;
   const next = priceFor(item, daypart);
   if (next.changed) priced += 1;
   items.push(next.changed ? { ...item, priceMinor: next.priceMinor, basePriceMinor: next.baseMinor, daypartId: daypart.id } : { ...item, daypartId: daypart.id });
  }
  return { daypart, categories, items, hiddenItems: [...hiddenItems], hiddenCategories: [...hiddenCategories], priced };
 }
 // revalidate(lines, menu, ctx, snapshots) -> { problems, daypart, items }
 // lines are the cart lines; snapshots is {lineKey: unitMinor} recorded when
 // each line was added. A line is flagged when its dish is hidden now, or when
 // the price the guest saw is no longer the price of this window. A line with
 // no snapshot (added before this round) is flagged as 'unpriced' so the guest
 // sees the current price before sending.
 function revalidate(lines, menu, ctx, snapshots) {
  const view = guestMenu(menu, ctx);
  const byId = new Map(view.items.map((item) => [item.id, item]));
  const known = object(snapshots) || {};
  const problems = [];
  for (const line of list(lines)) {
   const item = object(line) ? byId.get(line.itemId) : null;
   if (!item) { problems.push({ key: line && line.key, itemId: line && line.itemId, reason: 'hidden' }); continue; }
   // Snapshots record the unit price the guest saw, option deltas included;
   // comparing against the bare dish price flagged every paid option forever.
   const nowMinor = options ? options.unitPriceMinor(item, line.choices) : item.priceMinor;
   const wasMinor = Number.isInteger(known[line.key]) ? known[line.key] : null;
   if (wasMinor === null) problems.push({ key: line.key, itemId: line.itemId, reason: 'unpriced', nowMinor });
   else if (wasMinor !== nowMinor) problems.push({ key: line.key, itemId: line.itemId, reason: 'price', wasMinor, nowMinor });
  }
  return { problems, daypart: view.daypart, items: view.items };
 }
 // A short label for the window, in the guest's language.
 function nameOf(daypart, lang) {
  if (!object(daypart)) return '';
  const name = daypart.name;
  if (typeof name === 'string') return name;
  if (!object(name)) return '';
  return name[lang] || name.en || Object.values(name).find(hasText) || '';
 }
 const api = {
  DAYS, TIME, minutesOf, dayKeyFor, weekdayOf, shiftDay, daySet, validRule,
  validateDayparts, coversMinute, activeAt, localMinutes, applyPrice, priceFor,
  guestMenu, revalidate, nameOf,
 };
 if (isNode) module.exports = api; root.MenuDayparts = api;
})(typeof window !== 'undefined' ? window : globalThis);
