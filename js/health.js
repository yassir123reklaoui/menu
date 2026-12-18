// Health: one 0-100 score for how finished the menu looks to a guest, and
// where each lost point went. Pure selector over the menu document: no
// storage, no DOM, no clock (the caller passes `day` when it wants offer
// date windows honoured). It reads the same fields the console edits and
// names the admin tab that fixes each category, so a deduction is a link,
// not just a complaint.
//
// Fixed weights, summing to 100:
//   photos 15, descriptions 15, translations 15, allergens 10, prep 10,
//   priced 10 (dish-level), offer 5, hours 10, whatsapp 10 (binary).
// A dish-level category deducts weight * affected/total dishes; a binary
// category deducts its whole weight or nothing. Each dish is counted at
// most once per category, and the categories measure different things, so
// nothing is double-counted: a dish with no description loses description
// points only (an absent description is not also a missing translation),
// while a description written in English alone is described, and loses
// translation points instead.
//
// Rounding: deductions are exact fractions internally; the score is
// 100 - total deducted, rounded half-up to a whole number and clamped to
// 0..100. Each deduction's `points` is that category's share rounded
// half-up to one decimal for display, so displayed points can differ from
// 100 - score by a tenth. Only categories that deduct appear in
// `deductions`; WEIGHTS lists all nine. An empty menu (no dishes) deducts
// every dish-level category in full — there is nothing for a guest to
// order — so it scores at most the 25 binary points, and 0 when the
// restaurant side is unset too.
//
// What counts, per category:
//   photos       dish has no photo.
//   descriptions dish description is empty in every language.
//   translations dish name/description/option names miss a served language,
//                by translations.js's rule (English written, a served
//                language empty; or English itself empty while another
//                served language is written). Restaurant/category/offer
//                names are not dish-level and are not counted here.
//                opts.missingTranslationDishes (a count) or
//                opts.missingTranslations (a count, or a
//                translations.missing() result whose fields' itemIds are
//                counted once each) overrides the internal count.
//   allergens    dish declares none: allergens empty and the owner has not
//                confirmed "none" with allergensDeclared: true. The flag
//                is what lets a genuinely allergen-free dish reach full
//                marks once the console offers it; until then an empty
//                list reads as undeclared, because migrate() writes []
//                for dishes nobody has looked at.
//   prep         neither the dish nor its category has prepMinutes 1..240
//                (prep.js: a dish inherits its category's minutes).
//   priced       priceMinor is not an integer above zero.
//   offer        no running offer: active, value above zero, and inside
//                its from/to window when opts.day ('YYYY-MM-DD', from
//                offers.dayKey) is passed. A minimum subtotal does not
//                stop an offer running (today.js's rule).
//   hours        no weekly opening range on any day. Special hours and
//                closures are exceptions, not a schedule, and do not count.
//   whatsapp     fewer than 6 or more than 15 digits (guest.js's phone
//                rule); wa.me needs the international number.
(function (root) {
 const LANGUAGES = ['en', 'ar', 'fr', 'es'];
 const WEIGHTS = [
  { key: 'photos', weight: 15, tab: 'items', kind: 'dish' },
  { key: 'descriptions', weight: 15, tab: 'items', kind: 'dish' },
  { key: 'translations', weight: 15, tab: 'items', kind: 'dish' },
  { key: 'allergens', weight: 10, tab: 'items', kind: 'dish' },
  { key: 'prep', weight: 10, tab: 'categories', kind: 'dish' },
  { key: 'priced', weight: 10, tab: 'items', kind: 'dish' },
  { key: 'offer', weight: 5, tab: 'offers', kind: 'binary' },
  { key: 'hours', weight: 10, tab: 'settings', kind: 'binary' },
  { key: 'whatsapp', weight: 10, tab: 'settings', kind: 'binary' },
 ];
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const EPS = 1e-9;
 const roundHalfUp = (value) => Math.floor(value + 0.5 + EPS);
 const points1 = (value) => roundHalfUp(value * 10) / 10;
 const hasText = (value) => typeof value === 'string' && value.trim() !== '';
 function valuesOf(value) {
  if (typeof value === 'string') return { en: value };
  return object(value) || {};
 }
 const filled = (values, lang) => hasText(values[lang]);
 function anyFilled(value) { const values = valuesOf(value); return Object.keys(values).some((lang) => filled(values, lang)); }
 // The languages gaps are reported in: the ones the restaurant serves
 // (translations.js's reportedLanguages, kept internal so this module has
 // no load-order dependency; the counting rule below mirrors it exactly).
 function reportedLanguages(menu) {
  const locales = list(menu && menu.restaurant && menu.restaurant.locales)
   .filter(hasText).map((code) => code.trim());
  return locales.length ? [...new Set(locales)] : LANGUAGES.slice();
 }
 // One localized field misses a served language. Optional text (the
 // description) only counts when English exists, matching
 // translations.missing: no description at all is the descriptions
 // category's deduction, never this one's too.
 function fieldMisses(value, reported, optional) {
  const values = valuesOf(value);
  if (filled(values, 'en')) return reported.some((lang) => lang !== 'en' && !filled(values, lang));
  if (optional) return false;
  return reported.indexOf('en') !== -1 && reported.some((lang) => filled(values, lang));
 }
 function dishMissesTranslation(item, reported) {
  if (fieldMisses(item.name, reported, false)) return true;
  if (fieldMisses(item.desc, reported, true)) return true;
  for (const group of list(item.options)) {
   if (!object(group)) continue;
   if (fieldMisses(group.name, reported, false)) return true;
   for (const choice of list(group.choices)) {
    if (object(choice) && fieldMisses(choice.name, reported, false)) return true;
   }
  }
  return false;
 }
 // An injected count is dishes affected, clamped to the menu; a
 // translations.missing() result contributes its distinct dish ids.
 function injectedTranslations(opts, total) {
  const given = opts.missingTranslationDishes !== undefined
   ? opts.missingTranslationDishes : opts.missingTranslations;
  if (given === undefined || given === null) return null;
  if (Number.isFinite(given)) return Math.max(0, Math.min(total, Math.floor(given)));
  if (object(given) && Array.isArray(given.fields)) {
   const ids = new Set();
   for (const field of given.fields) if (field && field.itemId !== undefined) ids.add(field.itemId);
   return Math.max(0, Math.min(total, ids.size));
  }
  return null;
 }
 const validPrep = (value) => Number.isInteger(value) && value >= 1 && value <= 240;
 function hasOffer(menu, opts) {
  const day = typeof opts.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.day) ? opts.day : null;
  return list(menu && menu.restaurant && menu.restaurant.offers).some((offer) => {
   if (!object(offer) || offer.active === false) return false;
   if (offer.kind !== undefined && offer.kind !== 'percent' && offer.kind !== 'fixed') return false;
   if (!Number.isInteger(offer.value) || offer.value <= 0) return false;
   if (day && hasText(offer.from) && day < offer.from.trim()) return false;
   if (day && hasText(offer.to) && day > offer.to.trim()) return false;
   return true;
  });
 }
 // 00:00-23:59, plus 24:00 as the one past-midnight end hours.parseTime
 // accepts. 24:30 is not a time and must not earn the hours points.
 const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$|^24:00$/;
 function hasHours(menu) {
  const hours = object(menu && menu.restaurant && menu.restaurant.hours) || {};
  return Object.keys(hours).some((day) => list(hours[day]).some((range) =>
   Array.isArray(range) && range.length === 2 &&
   typeof range[0] === 'string' && typeof range[1] === 'string' &&
   TIME.test(range[0].trim()) && TIME.test(range[1].trim()) &&
   range[0].trim() !== range[1].trim()));
 }
 function hasWhatsapp(menu) {
  const digits = String((menu && menu.restaurant && menu.restaurant.whatsapp) || '').replace(/\D/g, '');
  return digits.length >= 6 && digits.length <= 15;
 }
 // score(menu, opts?) -> {score, deductions: [{key, weight, points, count,
 // total, tab}]}. weight is the category's fixed maximum, points what it
 // actually deducted (one decimal), count the affected dishes (1 for a
 // missing binary), total the dishes it was measured over (1 for binary).
 function score(menu, opts) {
  const given = object(opts) || {};
  const items = list(menu && menu.items).filter(object);
  const total = items.length;
  const categories = new Map(list(menu && menu.categories).filter(object)
   .map((category) => [category.id, category]));
  const reported = reportedLanguages(menu);
  const affected = {
   photos: items.filter((item) => !hasText(item.photo)).length,
   descriptions: items.filter((item) => !anyFilled(item.desc)).length,
   translations: items.filter((item) => dishMissesTranslation(item, reported)).length,
   allergens: items.filter((item) =>
    !(list(item.allergens).length > 0 || item.allergensDeclared === true)).length,
   prep: items.filter((item) => !validPrep(item.prepMinutes) &&
    !validPrep((categories.get(item.categoryId) || {}).prepMinutes)).length,
   priced: items.filter((item) => !(Number.isInteger(item.priceMinor) && item.priceMinor > 0)).length,
  };
  const injected = injectedTranslations(given, total);
  if (injected !== null) affected.translations = injected;
  const binary = { offer: hasOffer(menu, given), hours: hasHours(menu), whatsapp: hasWhatsapp(menu) };
  const deductions = [];
  let deducted = 0;
  for (const entry of WEIGHTS) {
   let count, over, exact;
   if (entry.kind === 'dish') {
    count = affected[entry.key]; over = total;
    exact = total === 0 ? entry.weight : (entry.weight * count) / total;
    if (total > 0 && count === 0) continue;
   } else {
    if (binary[entry.key]) continue;
    count = 1; over = 1; exact = entry.weight;
   }
   deducted += exact;
   deductions.push({
    key: entry.key, weight: entry.weight, points: points1(exact),
    count, total: over, tab: entry.tab,
   });
  }
  return { score: Math.max(0, Math.min(100, roundHalfUp(100 - deducted))), deductions };
 }
 const api = { WEIGHTS, score };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuHealth = api;
})(typeof window !== 'undefined' ? window : globalThis);
