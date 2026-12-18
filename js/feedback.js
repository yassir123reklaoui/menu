// Feedback: one star rating per order, the owner's aggregate, and the
// guest-facing receipt model for a logged order. Pure: no storage, no DOM;
// the caller owns persistence (the rating list is small and rides along with
// whichever log the caller keeps). The clock and timezone arrive as
// arguments, and day bucketing follows js/analytics.js (local calendar day
// in the restaurant timezone).
//
// A rating is { orderId, profileId?, stars: 1..5 integer, comment, atMs }.
// profileId is absent (not '') for a single-menu shop, as on order records.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const COMMENT_MAX = 140;
 const STARS_MIN = 1, STARS_MAX = 5;
 const DEFAULT_DAYS = 30, DEFAULT_COMMENT_LIMIT = 5, DEFAULT_CAP = 500;
 const pad = (n) => String(n).padStart(2, '0');
 const profileOf = (record) => (record && typeof record.profileId === 'string'
  ? record.profileId : '');
 // One line, bounded by code points: the comment is shown on the owner
 // console and may be quoted back into a message, so newlines and bidi
 // controls must not survive into it.
 function cleanComment(text) {
  return Array.from(String(text === undefined || text === null ? '' : text)
   .replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim())
   .slice(0, COMMENT_MAX).join('');
 }
 function dayKey(ms, tz) {
  try {
   const p = hours.localParts(tz || 'UTC', ms);
   return p.year + '-' + pad(p.month) + '-' + pad(p.day);
  } catch (e) { /* no MenuHours, or a bad zone: fall through to Intl */ }
  try {
   const parts = {};
   const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
   });
   for (const part of dtf.formatToParts(new Date(ms))) parts[part.type] = part.value;
   return parts.year + '-' + parts.month + '-' + parts.day;
  } catch (e) { return new Date(ms).toISOString().slice(0, 10); }
 }
 function shiftKey(key, delta) {
  const parts = key.split('-').map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + delta));
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
 }
 // { ok, problems: [{ field, code }], value } — the caller localizes the
 // code, as in bookings.validate / guest.check.
 // Codes: order-required, stars-range, comment-too-long.
 function validate(input) {
  const given = input || {};
  const problems = [];
  const orderId = typeof given.orderId === 'string' ? given.orderId.trim() : '';
  if (!orderId) problems.push({ field: 'orderId', code: 'order-required' });
  if (!Number.isInteger(given.stars) || given.stars < STARS_MIN || given.stars > STARS_MAX) {
   problems.push({ field: 'stars', code: 'stars-range' });
  }
  const rawComment = String(given.comment === undefined || given.comment === null
   ? '' : given.comment).replace(/\s+/g, ' ').trim();
  if (Array.from(rawComment).length > COMMENT_MAX) {
   problems.push({ field: 'comment', code: 'comment-too-long' });
  }
  return {
   ok: problems.length === 0, problems,
   value: {
    orderId,
    profileId: typeof given.profileId === 'string' && given.profileId
     ? given.profileId : undefined,
    stars: given.stars,
    comment: cleanComment(given.comment),
   },
  };
 }
 // The stored record, or null when validate() refuses.
 function create(input, nowMs) {
  const given = input || {};
  const checked = validate(given);
  if (!checked.ok) return null;
  return {
   ...checked.value,
   atMs: Number.isFinite(given.atMs) ? given.atMs
    : (Number.isFinite(nowMs) ? nowMs : Date.now()),
  };
 }
 function validRating(rating) {
  return !!rating && typeof rating === 'object' &&
   typeof rating.orderId === 'string' && !!rating.orderId.trim() &&
   Number.isInteger(rating.stars) && rating.stars >= STARS_MIN && rating.stars <= STARS_MAX &&
   (rating.comment === undefined ||
    (typeof rating.comment === 'string' && Array.from(rating.comment).length <= COMMENT_MAX)) &&
   Number.isFinite(rating.atMs) &&
   (rating.profileId === undefined || typeof rating.profileId === 'string');
 }
 // One rating per order: re-rating replaces the old record in place (the
 // guest changed their mind; the aggregate must not count them twice).
 // Returns a NEW list; an invalid rating returns an unchanged copy.
 function upsert(list, rating) {
  const entries = Array.isArray(list) ? list.slice() : [];
  if (!validRating(rating)) return entries;
  const clean = {
   orderId: rating.orderId.trim(),
   profileId: typeof rating.profileId === 'string' && rating.profileId
    ? rating.profileId : undefined,
   stars: rating.stars,
   comment: cleanComment(rating.comment),
   atMs: rating.atMs,
  };
  // Keyed by order AND profile: two cafés on one device can carry the same
  // order id after an import, and one must not overwrite the other's rating.
  const index = entries.findIndex((entry) => entry && entry.orderId === clean.orderId &&
   profileOf(entry) === profileOf(clean));
  if (index === -1) entries.push(clean);
  else entries[index] = clean;
  return entries;
 }
 function prune(list, max) {
  const n = Number.isInteger(max) && max > 0 ? max : DEFAULT_CAP;
  return (Array.isArray(list) ? list : []).slice(-n);
 }
 // The owner's figure over the last `days` local days including today:
 // { count, average, distribution, comments, days, from, to, tz }.
 // average is one decimal, half-up, computed in integers so 4.25 rounds to
 // 4.3 and never to 4.2 on a float wobble; null when count is 0 (the empty
 // state is zeros + null, never NaN or a fake 0.0). distribution[i] counts
 // (i+1)-star ratings. comments are the newest non-empty ones, newest first
 // ({ orderId, profileId, stars, comment, atMs }), commentLimit of them.
 // opts { days = 30, nowMs, tz | timezone, profileId, commentLimit,
 // dayKeyFn } — dayKeyFn(ms) -> 'YYYY-MM-DD' replaces timezone bucketing
 // entirely (tests, or a caller that already owns a day-key function); its
 // output must be a real day key or the rating is skipped.
 function aggregate(list, opts) {
  const given = opts || {};
  const days = Number.isInteger(given.days) && given.days > 0 ? given.days : DEFAULT_DAYS;
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const tz = given.tz || given.timezone || 'UTC';
  const keyOf = typeof given.dayKeyFn === 'function'
   ? (ms) => { try { return given.dayKeyFn(ms); } catch (e) { return null; } }
   : (ms) => dayKey(ms, tz);
  const today = keyOf(nowMs);
  const window = new Set();
  if (typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today)) {
   for (let i = days - 1; i >= 0; i -= 1) window.add(shiftKey(today, -i));
  }
  const distribution = [0, 0, 0, 0, 0];
  const commented = [];
  let count = 0, sum = 0;
  for (const rating of Array.isArray(list) ? list : []) {
   if (!validRating(rating)) continue;
   if (given.profileId !== undefined && profileOf(rating) !== given.profileId) continue;
   if (!window.has(keyOf(rating.atMs))) continue;
   count += 1;
   sum += rating.stars;
   distribution[rating.stars - 1] += 1;
   const comment = cleanComment(rating.comment);
   if (comment) {
    commented.push({
     orderId: rating.orderId, profileId: profileOf(rating) || undefined,
     stars: rating.stars, comment, atMs: rating.atMs,
    });
   }
  }
  const limit = Number.isInteger(given.commentLimit) && given.commentLimit >= 0
   ? given.commentLimit : DEFAULT_COMMENT_LIMIT;
  commented.sort((a, b) => (b.atMs - a.atMs) ||
   String(a.orderId).localeCompare(String(b.orderId)));
  const keys = [...window].sort();
  return {
   count,
   // round-half-up(sum * 10 / count) in integer arithmetic, then / 10.
   average: count ? Math.floor((20 * sum + count) / (2 * count)) / 10 : null,
   distribution,
   comments: commented.slice(0, limit),
   days,
   from: keys.length ? keys[0] : null,
   to: keys.length ? keys[keys.length - 1] : null,
   tz,
  };
 }
 function pickName(name, lang) {
  if (!name) return '';
  if (typeof name === 'string') return name;
  return name[lang] || name.en || Object.values(name)[0] || '';
 }
 // The guest receipt for one logged order, as data the UI localizes and
 // formats: { orderId, restaurantName, table, atMs, currency, mode,
 // guestName, profileId, lines, moneyRows, totalMinor, paid, paidNote }.
 // `menuOrRestaurant` is the menu document, the restaurant object, or an
 // opts bag { restaurant, lang, paid } — whichever the caller has.
 // lines: { qty, name, optionsLabel, note, unitMinor, lineMinor }.
 // moneyRows mirror the order message / kitchen ticket order exactly —
 // subtotal, discount, tax, service, delivery, total — each
 // { key, label, minor, sign } with percent/code/included where the order
 // record carries them. Rows appear only when the order record has the
 // money: no discount/tax/service/delivery means the subtotal row is
 // omitted too (it would just repeat the total), and total always closes.
 // Tax already inside the prices keeps sign '' and included: true, so the
 // receipt never implies it is added twice. label is an English fallback;
 // key is what the UI should localize.
 // paidNote is the "pay at the counter" flag: true unless the order (or
 // opts) says paid — orders are placed over WhatsApp and paid in person,
 // so the receipt must not read as proof of payment.
 function receiptModel(order, menuOrRestaurant, opts) {
  const o = order || {};
  const given = opts || {};
  const source = menuOrRestaurant || {};
  const restaurant = source.restaurant || given.restaurant || source;
  const lang = given.lang || source.lang || 'en';
  const lines = (Array.isArray(o.lines) ? o.lines : []).map((line) => {
   const qty = Number.isInteger(line && line.qty) ? line.qty : 0;
   const unitMinor = Number.isInteger(line && line.unitMinor) ? line.unitMinor : 0;
   return {
    qty,
    name: String((line && line.name) || ''),
    optionsLabel: String((line && line.optionsLabel) || ''),
    note: String((line && line.note) || ''),
    unitMinor,
    lineMinor: Number.isInteger(line && line.lineMinor) ? line.lineMinor : unitMinor * qty,
   };
  });
  const hasDiscount = Number.isInteger(o.discountMinor) && o.discountMinor > 0;
  const hasTax = Number.isInteger(o.taxMinor) && o.taxMinor > 0;
  const hasService = Number.isInteger(o.serviceMinor) && o.serviceMinor > 0;
  const hasDelivery = Number.isInteger(o.deliveryMinor) && o.deliveryMinor > 0;
  const moneyRows = [];
  if ((hasDiscount || hasTax || hasService || hasDelivery) &&
      Number.isInteger(o.subtotalMinor)) {
   moneyRows.push({ key: 'subtotal', label: 'Subtotal', minor: o.subtotalMinor, sign: '' });
  }
  if (hasDiscount) {
   moneyRows.push({
    key: 'discount', label: 'Discount', minor: o.discountMinor, sign: '−',
    code: typeof o.code === 'string' && o.code ? o.code : undefined,
   });
  }
  if (hasTax) {
   moneyRows.push({
    key: 'tax', label: o.pricesIncludeTax ? 'Tax included in prices' : 'Tax',
    minor: o.taxMinor, sign: o.pricesIncludeTax ? '' : '+',
    percent: Number.isInteger(o.taxPercent) ? o.taxPercent : 0,
    included: o.pricesIncludeTax === true,
   });
  }
  if (hasService) {
   moneyRows.push({
    key: 'service', label: 'Service', minor: o.serviceMinor, sign: '+',
    percent: Number.isInteger(o.servicePercent) ? o.servicePercent : 0,
   });
  }
  if (hasDelivery) {
   moneyRows.push({ key: 'delivery', label: 'Delivery fee', minor: o.deliveryMinor, sign: '+' });
  }
  const totalMinor = Number.isInteger(o.totalMinor) ? o.totalMinor : 0;
  moneyRows.push({ key: 'total', label: 'Total', minor: totalMinor, sign: '' });
  const paid = given.paid === true || source.paid === true || o.paid === true;
  return {
   orderId: typeof o.id === 'string' ? o.id : '',
   restaurantName: pickName(restaurant && restaurant.name, lang),
   table: String(o.table || ''),
   atMs: Number.isFinite(o.atMs) ? o.atMs : null,
   currency: o.currency || (restaurant && restaurant.currency) || 'MAD',
   mode: o.mode === 'delivery' ? 'delivery' : 'pickup',
   guestName: String(o.guestName || ''),
   profileId: profileOf(o) || undefined,
   lines,
   moneyRows,
   totalMinor,
   paid,
   paidNote: !paid,
  };
 }
 const api = {
  COMMENT_MAX, STARS_MIN, STARS_MAX, DEFAULT_DAYS, DEFAULT_COMMENT_LIMIT, DEFAULT_CAP,
  cleanComment, dayKey, validate, create, makeRating: create, validRating,
  upsert, prune, aggregate, receiptModel,
 };
 if (isNode) module.exports = api; root.MenuFeedback = api;
})(typeof window !== 'undefined' ? window : globalThis);
