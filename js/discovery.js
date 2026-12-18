// Discovery: the guest home's list of restaurants, as data.
//
// A restaurant here is one of this device's menu profiles (each profile is a
// whole menu document), plus — when the platform API answers — the restaurants
// the server knows. Nothing is invented: a card's rating is the average of real
// saved feedback for that profile, its open state comes from the same closure
// resolver the guest menu uses, and its distance is the haversine distance from
// the guest's own fix. A restaurant with no fix of its own is listed last with
// no distance rather than a made-up one.
//
// Pure: the clock, the timezone and the origin arrive as arguments. No storage,
// no DOM, no permission prompt.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const closures = isNode ? require('./closures.js') : root.MenuClosures;
 const EARTH_KM = 6371.0088;
 const LOCALES = ['en', 'ar', 'fr', 'es'];
 const MAX_CARDS = 60;
 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const list = (value) => (Array.isArray(value) ? value : []);
 function pickName(value, lang) {
  if (typeof value === 'string') return value;
  if (!object(value)) return '';
  return text(value[lang]) || text(value.en) || LOCALES.map((code) => text(value[code])).find(Boolean) || '';
 }
 function fold(value) {
  return String(value === undefined || value === null ? '' : value)
   .normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
 }
 function validPoint(lat, lng) {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
   typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
 }
 function haversineKm(a, b) {
  if (!a || !b || !validPoint(a.lat, a.lng) || !validPoint(b.lat, b.lng)) return null;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 +
   Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
 }
 function roundKm(km) { return km === null ? null : Math.round(km * 10) / 10; }
 // The lowest price on the menu, so a card can say "from MAD 18.00".
 function priceFrom(items) {
  let lowest = null;
  for (const item of list(items)) {
   if (!item || !Number.isInteger(item.priceMinor) || item.priceMinor <= 0) continue;
   if (lowest === null || item.priceMinor < lowest) lowest = item.priceMinor;
  }
  return lowest;
 }
 function ratingOf(records) {
  const stars = list(records).map((record) => (record && Number.isInteger(record.stars) ? record.stars : null))
   .filter((value) => value !== null && value >= 1 && value <= 5);
  if (!stars.length) return null;
  const total = stars.reduce((sum, value) => sum + value, 0);
  return { count: stars.length, average: Math.round((total / stars.length) * 10) / 10 };
 }
 // One card from one menu document. Missing pieces stay missing: no photo means
 // the card falls back to the illustrated placeholder in the view.
 function cardFrom(input) {
  const given = input || {};
  const doc = object(given.doc) || {};
  const restaurant = object(doc.restaurant) || {};
  const lang = given.lang || 'en';
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const tz = text(restaurant.timezone) || 'Africa/Casablanca';
  const items = list(doc.items).filter((item) => object(item) && item.available !== false);
  const heroItemId = text(restaurant.heroItemId);
  const heroItem = items.find((item) => item.id === heroItemId) || items.find((item) => item.special === true) || null;
  const state = (() => {
   try { return closures.status(restaurant, nowMs, tz); } catch (e) { return { open: true, hasSchedule: false }; }
  })();
  const lat = typeof restaurant.lat === 'number' ? restaurant.lat : null;
  const lng = typeof restaurant.lng === 'number' ? restaurant.lng : null;
  return {
   id: text(given.profileId) || text(restaurant.id) || 'restaurant',
   profileId: text(given.profileId) || '',
   name: pickName(restaurant.name, lang) || text(given.name) || text(given.profileId),
   // Every language the restaurant is named in, so search finds "الأطلس" even
   // when the guest is reading English.
   names: object(restaurant.name) || { en: text(restaurant.name) },
   city: text(restaurant.city),
   country: text(restaurant.country),
   lat, lng, hasPoint: validPoint(lat, lng),
   photo: text(restaurant.photo) || text(heroItem && (heroItem.photo || heroItem.photoUrl)),
   heroItemId: heroItem ? heroItem.id : '',
   heroName: heroItem ? pickName(heroItem.name, lang) : '',
   currency: text(restaurant.currency) || 'MAD',
   timezone: tz,
   dishCount: items.length,
   priceFromMinor: priceFrom(items),
   rating: ratingOf(given.feedback),
   open: state.open === true,
   hasSchedule: state.hasSchedule === true,
   closesAtMs: state.closesAtMs || null,
   nextOpenMs: state.nextOpenMs || null,
   distanceKm: null,
  };
 }
 // restaurants(input) -> cards, newest profile order preserved.
 // input: {profiles:[{id,name}], docs:{profileId: doc}, feedback:{profileId:[records]},
 //         seed:{profileId, doc}, lang, nowMs}
 function restaurants(input) {
  const given = input || {};
  const cards = [];
  const docs = object(given.docs) || {};
  const feedback = object(given.feedback) || {};
  for (const profile of list(given.profiles)) {
   const id = text(profile && profile.id);
   if (!id) continue;
   const doc = object(docs[id]);
   if (!doc) continue;
   cards.push(cardFrom({ profileId: id, name: profile.name, doc, feedback: feedback[id], lang: given.lang, nowMs: given.nowMs }));
  }
  if (!cards.length && object(given.seed) && object(given.seed.doc)) {
   cards.push(cardFrom({
    profileId: text(given.seed.profileId) || 'demo', name: given.seed.name,
    doc: given.seed.doc, feedback: given.seed.feedback, lang: given.lang, nowMs: given.nowMs,
   }));
  }
  return cards.slice(0, MAX_CARDS);
 }
 function cities(cards) {
  const seen = new Set();
  const out = [];
  for (const card of list(cards)) {
   const city = text(card.city);
   if (!city) continue;
   const key = fold(city);
   if (seen.has(key)) continue;
   seen.add(key);
   out.push(city);
  }
  return out.sort((a, b) => (fold(a) < fold(b) ? -1 : fold(a) > fold(b) ? 1 : 0));
 }
 function matches(card, query) {
  const q = fold(query);
  if (!q) return true;
  const names = card.names && typeof card.names === 'object' ? Object.values(card.names) : [];
  const haystack = [card.name, card.city, card.heroName, card.profileId].concat(names).map(fold).join(' ');
  return haystack.indexOf(q) !== -1;
 }
 // filter(cards, {query, city}) — the city is an exact folded match, the query
 // is a substring over the name in the guest's language, the city and the hero.
 function filter(cards, opts) {
  const given = opts || {};
  const city = fold(given.city);
  return list(cards).filter((card) => {
   if (city && fold(card.city) !== city) return false;
   return matches(card, given.query);
  });
 }
 // sort(cards, {mode, origin}) -> a new array with distanceKm filled in when
 // the origin is usable. Modes: near (distance), rating, name.
 function sort(cards, opts) {
  const given = opts || {};
  const mode = given.mode === 'rating' || given.mode === 'name' ? given.mode : 'near';
  const origin = given.origin && validPoint(given.origin.lat, given.origin.lng) ? given.origin : null;
  const withDistance = list(cards).map((card, index) => ({
   card: { ...card, distanceKm: origin ? roundKm(haversineKm(origin, card)) : null },
   index,
  }));
  withDistance.sort((a, b) => {
   if (mode === 'rating') {
    const left = a.card.rating ? a.card.rating.average : -1;
    const right = b.card.rating ? b.card.rating.average : -1;
    if (right !== left) return right - left;
    return a.index - b.index;
   }
   if (mode === 'name') {
    const left = fold(a.card.name), right = fold(b.card.name);
    if (left !== right) return left < right ? -1 : 1;
    return a.index - b.index;
   }
   const left = a.card.distanceKm, right = b.card.distanceKm;
   if (left === null && right === null) return a.index - b.index;
   if (left === null) return 1;
   if (right === null) return -1;
   if (left !== right) return left - right;
   return a.index - b.index;
  });
  return withDistance.map((entry) => entry.card);
 }
 // nearMe(cards, {lat, lng, maxKm}) -> {ok, cards, fallback, reason}
 // A missing or refused fix is not an error the guest caused: the cards come
 // back name-ordered and the view says why.
 function nearMe(cards, opts) {
  const given = opts || {};
  const origin = { lat: given.lat, lng: given.lng };
  if (!validPoint(origin.lat, origin.lng)) {
   return { ok: false, reason: 'no-origin', fallback: true, cards: sort(cards, { mode: 'name' }) };
  }
  const sorted = sort(cards, { mode: 'near', origin });
  const maxKm = typeof given.maxKm === 'number' && given.maxKm > 0 ? given.maxKm : null;
  const kept = maxKm === null ? sorted : sorted.filter((card) => card.distanceKm === null || card.distanceKm <= maxKm);
  return { ok: true, reason: null, fallback: false, origin, cards: kept, maxKm };
 }
 // The list the view renders: filter, then sort, then the counts a header needs.
 function view(input) {
  const given = input || {};
  const all = list(given.cards);
  const filtered = filter(all, { query: given.query, city: given.city });
  const origin = given.origin && validPoint(given.origin.lat, given.origin.lng) ? given.origin : null;
  const mode = given.mode === 'rating' || given.mode === 'name' ? given.mode
   : (origin ? 'near' : 'name');
  const cards = sort(filtered, { mode, origin });
  return {
   cards, total: all.length, shown: cards.length,
   cities: cities(all),
   mode,
   nearMe: origin ? { ok: true } : { ok: false, reason: 'no-origin' },
  };
}
 const api = {
  EARTH_KM, MAX_CARDS, haversineKm, validPoint, fold, pickName, priceFrom, ratingOf,
  cardFrom, restaurants, cities, filter, sort, nearMe, view,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuDiscovery = api;
})(typeof window !== 'undefined' ? window : globalThis);
