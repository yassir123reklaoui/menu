// Pricing: tax and service charge on top of the offers discount. Integer
// minor units everywhere; each percentage is rounded half-up to the minor
// unit, once per order (never per line).
//
// Order of the figures: subtotal -> discount -> tax -> service -> delivery fee
// -> total. The delivery fee is added last and is neither taxed nor serviced.
// Both percentages are taken on the discounted subtotal (the amount after
// the discount, before tax), so the service charge is not itself taxed and
// the tax is not charged on the service.
//
// "Prices include tax" flips the tax line from an addition to an extraction:
// the discounted subtotal already contains the tax, the tax figure is the
// part of it that is tax, and only the service charge is added on top.
(function (root) {
 function percentOf(amountMinor, percent) {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) return 0;
  if (!Number.isInteger(percent) || percent <= 0) return 0;
  return Math.floor((amountMinor * percent + 50) / 100);
 }
 function settings(restaurant) {
  const r = restaurant || {};
  const pct = (value) => (Number.isInteger(value) && value > 0 ? Math.min(value, 100) : 0);
  return {
   taxPercent: pct(r.taxPercent),
   servicePercent: pct(r.servicePercent),
   pricesIncludeTax: r.pricesIncludeTax === true,
  };
 }
 function price(input) {
  const given = input || {};
  const subtotalMinor = Number.isInteger(given.subtotalMinor) ? given.subtotalMinor : 0;
  const discountMinor = Math.max(0, Math.min(
   Number.isInteger(given.discountMinor) ? given.discountMinor : 0, subtotalMinor));
  const taxPercent = Number.isInteger(given.taxPercent) ? Math.max(0, Math.min(given.taxPercent, 100)) : 0;
  const servicePercent = Number.isInteger(given.servicePercent)
   ? Math.max(0, Math.min(given.servicePercent, 100)) : 0;
  const pricesIncludeTax = given.pricesIncludeTax === true;
  const deliveryMinor = Number.isInteger(given.deliveryMinor) && given.deliveryMinor > 0 ? given.deliveryMinor : 0;
  const discountedMinor = subtotalMinor - discountMinor;
  let taxMinor;
  if (!taxPercent) taxMinor = 0;
  else if (pricesIncludeTax) {
   // Net = gross / (1 + rate), rounded half-up; tax is the remainder, so
   // net + tax always equals the amount the guest sees.
   const netMinor = Math.floor((discountedMinor * 100 * 2 + (100 + taxPercent)) / (2 * (100 + taxPercent)));
   taxMinor = discountedMinor - netMinor;
  } else taxMinor = percentOf(discountedMinor, taxPercent);
  const serviceMinor = percentOf(discountedMinor, servicePercent);
  const totalMinor = discountedMinor + (pricesIncludeTax ? 0 : taxMinor) + serviceMinor + deliveryMinor;
  return {
   subtotalMinor, discountMinor, discountedMinor, taxMinor, serviceMinor, deliveryMinor, totalMinor,
   taxPercent, servicePercent, pricesIncludeTax,
  };
 }
 function problems(restaurant) {
  const E = [];
  if (!restaurant || typeof restaurant !== 'object') return E;
  for (const key of ['taxPercent', 'servicePercent']) {
   const value = restaurant[key];
   if (value !== undefined && value !== null &&
    (!Number.isInteger(value) || value < 0 || value > 100)) {
    E.push('restaurant.' + key + ': must be a whole percent 0..100');
   }
  }
  if (restaurant.pricesIncludeTax !== undefined && typeof restaurant.pricesIncludeTax !== 'boolean') {
   E.push('restaurant.pricesIncludeTax: must be true or false');
  }
  return E;
 }
 const api = { percentOf, settings, price, problems };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuPricing = api;
})(typeof window !== 'undefined' ? window : globalThis);
