// Offers: promo codes and automatic discounts. One discount per order, integer
// minor units, percent rounded half-up and never above the subtotal.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const KINDS = ['percent', 'fixed'], DAY = /^\d{4}-\d{2}-\d{2}$/;
 const pad = (n) => String(n).padStart(2, '0');
 function dayKey(ms, tz) { const p = hours.localParts(tz, ms); return p.year + '-' + pad(p.month) + '-' + pad(p.day); }
 function validDay(text) { return typeof text === 'string' && DAY.test(text.trim()) && !Number.isNaN(Date.parse(text.trim() + 'T00:00:00Z')); }
 function codeOf(offer) { return String((offer && offer.code) || '').trim().toLowerCase(); }
 function problems(offer, at) {
  if (!offer || typeof offer !== 'object' || Array.isArray(offer)) return [at + ': must be an object'];
  const E = [];
  if (typeof offer.id !== 'string' || !offer.id.trim()) E.push(at + '.id: must be a non-empty string');
  if (KINDS.indexOf(offer.kind) === -1) E.push(at + '.kind: must be "percent" or "fixed"');
  if (!Number.isInteger(offer.value)) E.push(at + '.value: must be an integer');
  else if (offer.kind === 'percent' && (offer.value < 1 || offer.value > 100)) E.push(at + '.value: percent must be 1..100');
  else if (offer.kind === 'fixed' && offer.value < 0) E.push(at + '.value: must not be negative');
  if (offer.minSubtotalMinor !== undefined && (!Number.isInteger(offer.minSubtotalMinor) || offer.minSubtotalMinor < 0)) E.push(at + '.minSubtotalMinor: must be an integer, 0 or more');
  for (const key of ['from', 'to']) if (offer[key] !== undefined && offer[key] !== '' && !validDay(offer[key])) E.push(at + '.' + key + ': must be a date such as 2026-12-31');
  if (validDay(offer.from) && validDay(offer.to) && offer.from > offer.to) E.push(at + ': "from" is after "to"');
  if (offer.active !== undefined && typeof offer.active !== 'boolean') E.push(at + '.active: must be true or false');
  if (offer.code !== undefined && offer.code !== null && typeof offer.code !== 'string') E.push(at + '.code: must be text');
  return E;
 }
 function validate(offers) {
  if (offers === undefined || offers === null) return [];
  if (!Array.isArray(offers)) return ['restaurant.offers: must be an array'];
  const E = [], ids = new Set(), codes = new Set();
  offers.forEach((offer, i) => {
   const at = 'restaurant.offers[' + i + ']'; for (const m of problems(offer, at)) E.push(m);
   if (!offer || typeof offer !== 'object') return;
   if (typeof offer.id === 'string' && offer.id.trim()) {
    if (ids.has(offer.id)) E.push(at + '.id: duplicate offer id "' + offer.id + '"'); ids.add(offer.id);
   }
   const code = codeOf(offer); if (code) {
    if (codes.has(code)) E.push(at + '.code: duplicate code "' + offer.code + '"'); codes.add(code);
   }
  });
  return E;
 }
 function discount(offer, subtotalMinor) {
  if (!offer || !Number.isInteger(subtotalMinor) || subtotalMinor <= 0) return 0;
  const value = Number.isInteger(offer.value) ? offer.value : 0;
  const raw = offer.kind === 'fixed' ? value : Math.floor((subtotalMinor * value + 50) / 100);
  return Math.max(0, Math.min(raw, subtotalMinor));
 }
 function status(offer, ctx) {
  if (!offer || offer.active === false) return 'inactive';
  if (validDay(offer.from) && ctx.day < offer.from.trim()) return 'not-started';
  if (validDay(offer.to) && ctx.day > offer.to.trim()) return 'expired';
  if (ctx.subtotalMinor < (Number.isInteger(offer.minSubtotalMinor) ? offer.minSubtotalMinor : 0)) return 'below-minimum';
  return 'ok';
 }
 function evaluate(offers, ctx) {
  const list = Array.isArray(offers) ? offers : [], input = ctx || {};
  const subtotalMinor = Number.isInteger(input.subtotalMinor) ? input.subtotalMinor : 0;
  const ctx2 = { subtotalMinor, day: input.day || '' }, code = codeOf({ code: input.code });
  const auto = [], coded = [];
  for (const offer of list) { if (codeOf(offer)) coded.push(offer); else auto.push(offer); }
  let codeStatus = null, match = null;
  if (code) {
   match = coded.find((offer) => codeOf(offer) === code) || null;
   codeStatus = match ? status(match, ctx2) : 'unknown-code';
  }
  const candidates = auto.filter((offer) => status(offer, ctx2) === 'ok')
   .map((offer) => ({ offer, minor: discount(offer, subtotalMinor) }));
  if (match && codeStatus === 'ok') candidates.push({ offer: match, minor: discount(match, subtotalMinor) });
  let best = null;
  for (const candidate of candidates) {
   if (!best || candidate.minor > best.minor || (candidate.minor === best.minor && codeOf(candidate.offer))) best = candidate;
  }
  const discountMinor = best ? best.minor : 0;
  return { discountMinor, offer: best ? best.offer : null, codeOffer: match, codeStatus, totalMinor: Math.max(0, subtotalMinor - discountMinor) };
 }
 const api = { KINDS, dayKey, validDay, codeOf, validate, discount, status, evaluate };
 if (isNode) module.exports = api; root.MenuOffers = api;
})(typeof window !== 'undefined' ? window : globalThis);
