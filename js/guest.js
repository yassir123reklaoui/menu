// Guest details and fulfilment: who the order is for, and whether it is picked
// up or delivered. Pure: no storage, no DOM.
//
// Money: the delivery fee joins the order after tax and service and is not
// taxed or serviced itself (a delivery is not food). It is waived when the
// discounted subtotal reaches the owner's free-over threshold.
(function (root) {
 const NAME_MAX = 40, PHONE_DIGITS_MIN = 6, PHONE_DIGITS_MAX = 15;
 // Same money ceiling as js/money.js (bug 54): a 1e21 delivery fee is past
 // float precision, so it is not a fee anyone can be charged.
 const MAX_MINOR = 100000000000;
 const safeMinor = (v) => Number.isSafeInteger(v) && v > 0 && v <= MAX_MINOR ? v : 0;
 const MODES = ['pickup', 'delivery'];
 function cleanName(text) {
  return Array.from(String(text === undefined || text === null ? '' : text).replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()).slice(0, NAME_MAX).join('');
 }
 function digitsOf(text) { return String(text === undefined || text === null ? '' : text).replace(/\D/g, ''); }
 // Loose on purpose: a leading +, digits, spaces, dashes, dots and brackets.
 // An empty phone is valid — a name-only order must never be blocked.
 function phoneProblem(text) {
  const raw = String(text === undefined || text === null ? '' : text).trim();
  if (!raw) return null;
  if (raw.length > 25 || !/^\+?[0-9 ().-]+$/.test(raw)) return 'phone-format';
  const digits = digitsOf(raw);
  if (digits.length < PHONE_DIGITS_MIN || digits.length > PHONE_DIGITS_MAX) return 'phone-digits';
  return null;
 }
 // One line only: a newline in the address would inject fake lines (a second
 // "Total:") into the WhatsApp order message.
 function cleanAddress(text) {
  return Array.from(String(text === undefined || text === null ? '' : text)
   .replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()).slice(0, 160).join('');
 }
 function cleanPhone(text) {
  return String(text === undefined || text === null ? '' : text).trim();
 }
 function settings(restaurant) {
  const r = restaurant || {};
  const fee = safeMinor(r.deliveryFeeMinor);
  const freeOver = safeMinor(r.deliveryFreeOverMinor);
  return { enabled: r.deliveryEnabled === true, feeMinor: fee, freeOverMinor: freeOver };
 }
 // The fee for one order: zero for pickup, zero when the discounted subtotal
 // reaches the threshold, the owner's fee otherwise.
 function feeFor(restaurant, input) {
  const given = input || {};
  const config = settings(restaurant);
  const discountedMinor = Number.isSafeInteger(given.discountedMinor)
   ? Math.max(0, given.discountedMinor) : 0;
  if (given.mode !== 'delivery' || !config.enabled) {
   return { mode: given.mode === 'delivery' ? 'delivery' : 'pickup', feeMinor: 0, waived: false, freeOverMinor: config.freeOverMinor };
  }
  const waived = config.freeOverMinor > 0 && discountedMinor >= config.freeOverMinor;
  return { mode: 'delivery', feeMinor: waived ? 0 : config.feeMinor, waived, freeOverMinor: config.freeOverMinor };
 }
 // {ok, problems: [{field, code}]} — the caller localizes the code.
 function check(input, restaurant) {
  const given = input || {};
  const config = settings(restaurant);
  const problems = [];
  const phone = phoneProblem(given.phone);
  if (phone) problems.push({ field: 'phone', code: phone });
  const mode = given.mode === 'delivery' ? 'delivery' : 'pickup';
  if (mode === 'delivery') {
   if (!config.enabled) problems.push({ field: 'mode', code: 'delivery-off' });
   if (!String(given.address === undefined || given.address === null ? '' : given.address).trim()) {
    problems.push({ field: 'address', code: 'address-required' });
   }
  }
  return { ok: problems.length === 0, problems, name: cleanName(given.name), phone: String(given.phone || '').trim(), address: cleanAddress(given.address), mode };
 }
 function problems(restaurant) {
  const E = [];
  if (!restaurant || typeof restaurant !== 'object') return E;
  if (restaurant.deliveryEnabled !== undefined && typeof restaurant.deliveryEnabled !== 'boolean') {
   E.push('restaurant.deliveryEnabled: must be true or false');
  }
  for (const key of ['deliveryFeeMinor', 'deliveryFreeOverMinor']) {
   const value = restaurant[key];
   if (value !== undefined && value !== null
    && (!Number.isSafeInteger(value) || value < 0 || value > MAX_MINOR)) {
    E.push('restaurant.' + key + ': must be an integer in minor units, 0 to ' + MAX_MINOR);
   }
  }
  return E;
}
const api = { NAME_MAX, PHONE_DIGITS_MIN, PHONE_DIGITS_MAX, MAX_MINOR, MODES, cleanName, cleanAddress, cleanPhone, digitsOf, phoneProblem, settings, feeFor, check, problems };
if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuGuest = api;
})(typeof window !== 'undefined' ? window : globalThis);
