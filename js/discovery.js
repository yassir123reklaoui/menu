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
 // Round 12: the fixed cuisine vocabulary. A restaurant's `cuisines` is a
 // subset of this list and nothing else, so chips, filters and search all
 // speak the same words. menu.js carries a copy for validation (it loads
 // before this module in the browser, so it cannot read this one at load
 // time); a test keeps the two lists identical.
 const CUISINES = Object.freeze(['moroccan', 'italian', 'french', 'spanish', 'lebanese', 'turkish',
  'indian', 'chinese', 'japanese', 'mexican', 'american', 'cafe', 'bakery', 'seafood', 'grill', 'vegetarian']);
 const SAVED_CAP = 50;
 const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const list = (value) => (Array.isArray(value) ? value : []);
 function pickName(value, lang) {
  if (typeof value === 'string') return value;
  if (!object(value)) return '';
  return text(value[lang]) || text(value.en) || LOCALES.map((code) => text(value[code])).find(Boolean) || '';
 }
 const AR_FOLD = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه', 'ؤ': 'و', 'ئ': 'ي' };
 function fold(value) {
  // Same folding as menu search: accents, Arabic diacritics/tatweel and the
  // hamza/ya/ta-marbuta variants, so الاطلس finds الأطلس.
  return String(value === undefined || value === null ? '' : value)
   .normalize('NFD').replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '')
   .replace(/[أإآٱىةؤئ]/g, (c) => AR_FOLD[c])
   .replace(/\s+/g, ' ').trim().toLowerCase();
 }
 // Cuisine words guests actually type, in the app's languages, mapped to the
 // canonical vocabulary: marocain/marroquí/مغربي all mean moroccan.
 const CUISINE_ALIASES = {
  moroccan: ['marocain', 'marocaine', 'marroqui', 'مغربي', 'مغربية'],
  italian: ['italien', 'italienne', 'italiano', 'italiana', 'ايطالي'],
  french: ['francais', 'francaise', 'frances', 'فرنسي'],
  spanish: ['espagnol', 'espagnole', 'espanol', 'espanola', 'اسباني'],
  lebanese: ['libanais', 'libanaise', 'libanes', 'لبناني'],
  turkish: ['turc', 'turque', 'turco', 'تركي'],
  indian: ['indien', 'indienne', 'indio', 'هندي'],
  chinese: ['chinois', 'chinoise', 'chino', 'صيني'],
  japanese: ['japonais', 'japonaise', 'japones', 'ياباني'],
  mexican: ['mexicain', 'mexicaine', 'mexicano', 'مكسيكي'],
  american: ['americain', 'americaine', 'americano', 'امريكي'],
  cafe: ['cafeteria', 'قهوة', 'مقهى'],
  bakery: ['boulangerie', 'patisserie', 'panaderia', 'مخبز', 'حلويات'],
  seafood: ['poisson', 'mariscos', 'ماكولات بحرية', 'سمك'],
  grill: ['grillade', 'parrilla', 'مشويات'],
  vegetarian: ['vegetarien', 'vegetarienne', 'vegetariano', 'نباتي'],
 };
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
 // The validated subset of the vocabulary, in the order given, deduplicated.
 // Anything outside CUISINES is dropped rather than shown as a chip no filter
 // can match.
 function cleanCuisines(value) {
  const out = [];
  for (const entry of list(value)) {
   const cuisine = text(entry).toLowerCase();
   if (CUISINES.indexOf(cuisine) !== -1 && out.indexOf(cuisine) === -1) out.push(cuisine);
  }
  return out;
 }
 function validFocal(focal) {
  return !!focal && typeof focal === 'object' &&
   typeof focal.x === 'number' && Number.isFinite(focal.x) && focal.x >= 0 && focal.x <= 1 &&
   typeof focal.y === 'number' && Number.isFinite(focal.y) && focal.y >= 0 && focal.y <= 1;
 }
 function focalCopy(focal) { return validFocal(focal) ? { x: focal.x, y: focal.y } : null; }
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

 // ---- round 14: photo variants -------------------------------------------
 // One photo, three sizes (thumb 320 / card 640 / hero 1280). A source may
 // carry them as photoVariants {thumb,card,hero}, variants {...} (either
 // with thumb320/card640/hero1280 keys), direct photoThumb/photoCard/
 // photoHero fields, or just the single photo/photoUrl every older document
 // has. Values may be strings or {url|src|photo}. photoFor picks the size
 // the surface needs and falls back toward the single photo, never to a
 // bigger size than asked for unless nothing smaller exists.
 const PHOTO_KINDS = { thumb: 'thumb', thumb320: 'thumb', small: 'thumb',
  card: 'card', card640: 'card', medium: 'card', hero: 'hero', hero1280: 'hero', large: 'hero' };
 function photoKind(kind) { return PHOTO_KINDS[text(kind).toLowerCase()] || 'card'; }
 function variantUrl(value) {
  if (typeof value === 'string') return text(value);
  if (object(value)) return text(value.url) || text(value.src) || text(value.photo) || text(value.photoUrl);
  return '';
 }
 function photoVariantsOf(source) {
  const given = object(source) || {};
  const bags = [given.photoVariants, given.variants, given.photo && object(given.photo) ? given.photo : null]
   .filter((bag) => object(bag));
  const out = { thumb: '', card: '', hero: '' };
  for (const bag of bags) {
   for (const key of Object.keys(bag)) {
    const kind = PHOTO_KINDS[key.toLowerCase()];
    if (kind && !out[kind]) out[kind] = variantUrl(bag[key]);
   }
  }
  if (!out.thumb) out.thumb = variantUrl(given.photoThumb || given.thumbPhoto || given.thumb);
  if (!out.card) out.card = variantUrl(given.photoCard || given.cardPhoto);
  if (!out.hero) out.hero = variantUrl(given.photoHero || given.heroPhoto);
  return out;
 }
 function photoFor(source, kind) {
  const given = object(source) || {};
  const variants = photoVariantsOf(given);
  const single = variantUrl(given.photo) || text(given.photoUrl);
  const wanted = photoKind(kind);
  const chains = {
   thumb: [variants.thumb, variants.card, single, variants.hero],
   card: [variants.card, single, variants.thumb, variants.hero],
   hero: [variants.hero, single, variants.card, variants.thumb],
  };
  return chains[wanted].find(Boolean) || '';
 }
 // Round 15: the sizes attribute that goes with photoSrcset. A card at 390px
 // is ~92vw wide, so the browser picks the 640 candidate at DPR 1 and the 1280
 // at DPR 2; a hero is full-bleed; a thumb is a fixed 72px tile. Without a
 // sizes value a srcset makes the browser assume 100vw and download the hero
 // for a thumbnail, which is exactly the waste the variants exist to avoid.
 const PHOTO_SIZES = {
  thumb: '(max-width: 480px) 72px, 88px',
  card: '(max-width: 480px) 92vw, (max-width: 900px) 45vw, 320px',
  hero: '(max-width: 480px) 100vw, 860px',
 };
 function photoSizes(kind) { return PHOTO_SIZES[photoKind(kind)] || PHOTO_SIZES.card; }
 // srcset entries for the variants that exist, smallest first.
 function photoSrcset(source) {
  const variants = photoVariantsOf(source);
  const parts = [];
  if (variants.thumb) parts.push(variants.thumb + ' 320w');
  if (variants.card) parts.push(variants.card + ' 640w');
  if (variants.hero) parts.push(variants.hero + ' 1280w');
  return parts.join(', ');
 }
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
  // The card crops the hero dish's photo, so the focal points travel from
  // that dish (the restaurant's own are the fallback when there is no hero,
  // and each crop falls back to the other point before centring).
  const focal = focalCopy(heroItem && heroItem.focal) || focalCopy(restaurant.focal) ||
   focalCopy(heroItem && heroItem.focalHero) || focalCopy(restaurant.focalHero) || { x: 0.5, y: 0.5 };
  const focalHero = focalCopy(heroItem && heroItem.focalHero) || focalCopy(restaurant.focalHero) || { ...focal };
  const slug = SLUG_PATTERN.test(text(restaurant.slug)) ? text(restaurant.slug)
   : (text(given.profileId) || text(restaurant.id) || 'restaurant');
  return {
   id: text(given.profileId) || text(restaurant.id) || 'restaurant',
   profileId: text(given.profileId) || '',
   slug,
   cuisines: cleanCuisines(restaurant.cuisines),
   focal, focalHero,
   name: pickName(restaurant.name, lang) || text(given.name) || text(given.profileId),
   // Every language the restaurant is named in, so search finds "الأطلس" even
   // when the guest is reading English.
   names: object(restaurant.name) || { en: text(restaurant.name) },
   city: text(restaurant.city),
   country: text(restaurant.country),
   lat, lng, hasPoint: validPoint(lat, lng),
   // The card loads the 640 variant; thumb/hero ride along for the small
   // and large surfaces. The restaurant's own photo wins over the hero
   // dish's, exactly as the single-photo rule did.
   photo: photoFor(restaurant, 'card') || photoFor(heroItem, 'card'),
   photoVariants: (() => {
    const own = photoVariantsOf(restaurant);
    const dish = photoVariantsOf(heroItem);
    const single = photoFor(restaurant, 'card') ? restaurant : heroItem;
    return {
     thumb: own.thumb || dish.thumb, card: own.card || dish.card,
     hero: own.hero || dish.hero,
     ...(single && !own.card && !dish.card ? {} : {}),
    };
   })(),
   thumbPhoto: photoFor(restaurant, 'thumb') || photoFor(heroItem, 'thumb'),
   heroPhoto: photoFor(restaurant, 'hero') || photoFor(heroItem, 'hero'),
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

 // ---- round 13: server restaurants ---------------------------------------
 // A card from the platform's own restaurant + menu shape (api.js
 // restaurantView/menuOf), so the guest home can show a restaurant this device
 // has never opened. It is marked `readOnly` because there is no local
 // document behind it: the menu is whatever the server said, and the guest app
 // never writes it into storage.
 function serverCard(restaurant, menu, opts) {
  const given = opts || {};
  const row = object(restaurant) || {};
  const items = list(menu && menu.items).map((item) => ({
   id: text(item.id), categoryId: text(item.categoryId),
   name: object(item.name) || {}, desc: object(item.desc) || {},
   priceMinor: Number.isInteger(item.priceMinor) ? item.priceMinor : null,
   available: item.available !== false, special: item.special === true,
   photo: text(item.photo), photoUrl: text(item.photoUrl),
   photoVariants: item.photoVariants || item.variants || null, variants: item.variants || item.photoVariants || null,
   focal: item.focal || null, focalHero: item.focalHero || null, alt: object(item.alt) || {},
   allergens: list(item.allergens), options: [],
  }));
  const doc = {
   restaurant: {
    id: text(row.id), slug: text(row.slug), name: object(row.name) || {},
    city: text(row.city), country: text(row.country),
    lat: typeof row.lat === 'number' ? row.lat : null,
    lng: typeof row.lng === 'number' ? row.lng : null,
    currency: text(row.currency) || 'MAD', timezone: text(row.timezone) || 'Africa/Casablanca',
    whatsapp: text(row.whatsapp), hours: object(row.hours) || {},
    cuisines: list(row.cuisines), heroItemId: text(row.heroItemId),
    photo: text(row.photo), photoUrl: text(row.photoUrl),
    photoVariants: row.photoVariants || row.variants || null, variants: row.variants || row.photoVariants || null,
    tables: [], offers: [],
   },
   categories: list(menu && menu.categories),
   items,
  };
  // A server menu has no "special" flag on its rows; when the restaurant
  // names no hero, the first dish is the card's hero so a server card is not
  // the one card without a photograph.
  if (!doc.restaurant.heroItemId && items.length) doc.restaurant.heroItemId = items[0].id;
  const card = cardFrom({ doc, lang: given.lang, nowMs: given.nowMs, feedback: given.feedback });
  const slug = text(row.slug) || text(row.id);
  return {
   ...card,
   id: 'server:' + slug,
   profileId: '',
   slug,
   platformId: text(row.id),
   source: 'server',
   readOnly: true,
   published: row.published !== false,
   distanceKm: Number.isFinite(row.distanceKm) ? row.distanceKm : card.distanceKm,
   menu,
  };
 }
 // mergeCards(local, server): one list where a restaurant this device holds and
 // the server also knows appears once, keyed by slug (the same key the console
 // publishes under). The local document wins the content — it is what the
 // owner edits here — and the server adds the platform id, the read-only menu
 // and a distance when the local copy has no point. A server restaurant with
 // no local document is appended, read-only.
 function mergeCards(localCards, serverCards) {
  const locals = list(localCards).slice();
  const bySlug = new Map();
  const byId = new Map();
  for (const card of locals) {
   if (!card) continue;
   const slug = fold(card.slug);
   if (slug) bySlug.set(slug, card);
   if (card.id) byId.set(text(card.id), card);
  }
  // Copies, so a merge never edits a card the caller still holds; the index
  // map is what lets a server card find its local counterpart (indexOf on a
  // copy would always miss — round 13 caught this in the first draft).
  const merged = locals.map((card) => (card ? { ...card, source: card.source || 'local' } : card));
  const indexById = new Map();
  const indexBySlug = new Map();
  merged.forEach((card, index) => {
   if (!card) return;
   if (card.id) indexById.set(text(card.id), index);
   const slug = fold(card.slug);
   if (slug) indexBySlug.set(slug, index);
  });
  for (const server of list(serverCards)) {
   if (!server) continue;
   const slug = fold(server.slug);
   let at = -1;
   if (slug && indexBySlug.has(slug)) at = indexBySlug.get(slug);
   else if (indexById.has(text(server.platformId))) at = indexById.get(text(server.platformId));
   else if (indexById.has(text(server.id))) at = indexById.get(text(server.id));
   if (at !== -1) {
    const local = merged[at];
    merged[at] = {
     ...local,
     source: 'both',
     platformId: server.platformId || local.platformId || '',
     serverSlug: server.slug || local.slug,
     serverMenu: server.menu || null,
     readOnly: false,
     distanceKm: local.distanceKm === null || local.distanceKm === undefined
      ? (Number.isFinite(server.distanceKm) ? server.distanceKm : null) : local.distanceKm,
     cuisines: cleanCuisines(list(local.cuisines).concat(list(server.cuisines))),
     photo: local.photo || server.photo || '',
     photoVariants: (local.photoVariants && (local.photoVariants.card || local.photoVariants.hero))
      ? local.photoVariants : (server.photoVariants || local.photoVariants || null),
     thumbPhoto: local.thumbPhoto || server.thumbPhoto || '',
     heroPhoto: local.heroPhoto || server.heroPhoto || '',
    };
    continue;
   }
   indexById.set(text(server.id), merged.length);
   if (slug) indexBySlug.set(slug, merged.length);
   merged.push(server);
  }
  return merged.slice(0, MAX_CARDS * 2);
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
 // The cuisines actually present, in vocabulary order so the chip row is
 // stable however the cards happen to be sorted.
 function cuisines(cards) {
  const present = new Set();
  for (const card of list(cards)) for (const cuisine of cleanCuisines(card && card.cuisines)) present.add(cuisine);
  return CUISINES.filter((cuisine) => present.has(cuisine));
 }
 // Saved restaurants: a plain list of ids (profile id or slug), capped so a
 // long-lived device cannot grow it without bound. The newest saves are the
 // ones kept; toggling an id already there removes it.
 function cleanSaved(value) {
  let entries = [];
  if (Array.isArray(value)) entries = value;
  else if (value && typeof value === 'object' && typeof value.forEach === 'function') value.forEach((entry) => entries.push(entry));
  else if (object(value)) entries = Object.keys(value).filter((key) => value[key]);
  const out = [];
  for (const entry of entries) {
   const id = text(entry);
   if (id && out.indexOf(id) === -1) out.push(id);
  }
  return out.slice(-SAVED_CAP);
 }
 function toggleSaved(saved, id) {
  const wanted = text(id);
  const current = cleanSaved(saved);
  if (!wanted) return current;
  if (current.indexOf(wanted) !== -1) return current.filter((entry) => entry !== wanted);
  return current.concat(wanted).slice(-SAVED_CAP);
 }
 // A card answers to its id, its profile id and its slug: whichever of those
 // the guest saved it under, it is the same restaurant.
 function cardIds(card) {
  return [card && card.id, card && card.profileId, card && card.slug].map(text).filter(Boolean);
 }
 function isSaved(saved, cardOrId) {
  const ids = new Set(cleanSaved(saved));
  const wanted = typeof cardOrId === 'string' ? [text(cardOrId)] : cardIds(cardOrId || {});
  return wanted.some((id) => ids.has(id));
 }
 function matches(card, query) {
  const terms = fold(query).split(' ').filter(Boolean);
  if (!terms.length) return true;
  const names = card.names && typeof card.names === 'object' ? Object.values(card.names) : [];
  const cuisines = cleanCuisines(card.cuisines);
  const aliases = cuisines.flatMap((cuisine) => CUISINE_ALIASES[cuisine] || []);
  const haystack = [card.name, card.city, card.heroName, card.profileId, card.slug]
   .concat(names, cuisines, aliases).map(fold).join(' ');
  // Every word must land somewhere, in any order: "Atlas Café" finds
  // Café Atlas, and "marocain tetouan" composes cuisine + city.
  return terms.every((term) => haystack.indexOf(term) !== -1);
 }
 // filter(cards, {query, city, cuisine, savedOnly, savedIds}) — the city and
 // the cuisine are exact folded matches, the query is a substring over the
 // name in the guest's language, the city, the hero and the cuisines.
 // `cuisine` may be one word or a list (any of them matches); `savedOnly`
 // keeps only cards whose id/profileId/slug is in `savedIds`.
 function filter(cards, opts) {
  const given = opts || {};
  const city = fold(given.city);
  const wantedCuisines = cleanCuisines(Array.isArray(given.cuisine) ? given.cuisine : [given.cuisine]);
  const savedIds = new Set(cleanSaved(given.savedIds));
  return list(cards).filter((card) => {
   if (city && fold(card.city) !== city) return false;
   if (wantedCuisines.length &&
    !cleanCuisines(card.cuisines).some((cuisine) => wantedCuisines.indexOf(cuisine) !== -1)) return false;
   if (given.savedOnly && !cardIds(card).some((id) => savedIds.has(id))) return false;
   return matches(card, given.query);
  });
 }
 // mapPins(cards, origin) -> {pins, unmapped, bounds, origin}
 // A schematic map, not a tile map: each card with a real point becomes a pin
 // at x/y in [0, 1] (x west->east, y north->south, as a screen reads), in
 // card order. The origin, when usable, joins the bounds so the guest's own
 // dot is on the same map, and comes back projected as `origin`. Cards with
 // no point are named in `unmapped` instead of being pinned somewhere made
 // up. A single point (or several at one spot) centres at 0.5/0.5.
 function mapPins(cards, origin) {
  const mapped = [];
  const unmapped = [];
  for (const card of list(cards)) {
   if (card && validPoint(card.lat, card.lng)) mapped.push(card);
   else if (card) unmapped.push(card);
  }
  const hasOrigin = !!(origin && validPoint(origin.lat, origin.lng));
  const points = mapped.map((card) => ({ lat: card.lat, lng: card.lng }));
  if (hasOrigin) points.push({ lat: origin.lat, lng: origin.lng });
  if (!points.length) return { pins: [], unmapped, bounds: null, origin: null };
  const lats = points.map((point) => point.lat);
  const lngs = points.map((point) => point.lng);
  const bounds = {
   minLat: Math.min(...lats), maxLat: Math.max(...lats),
   minLng: Math.min(...lngs), maxLng: Math.max(...lngs),
  };
  bounds.south = bounds.minLat; bounds.north = bounds.maxLat;
  bounds.west = bounds.minLng; bounds.east = bounds.maxLng;
  const project = (lat, lng) => ({
   x: bounds.maxLng === bounds.minLng ? 0.5 : (lng - bounds.minLng) / (bounds.maxLng - bounds.minLng),
   y: bounds.maxLat === bounds.minLat ? 0.5 : 1 - (lat - bounds.minLat) / (bounds.maxLat - bounds.minLat),
  });
  const pins = mapped.map((card, index) => ({
   id: card.id, slug: card.slug || '', index, label: card.name || '',
   city: card.city || '', open: card.open === true,
   distanceKm: Number.isFinite(card.distanceKm) ? card.distanceKm : null,
   ...project(card.lat, card.lng), card,
  }));
  return {
   pins, unmapped, bounds,
   origin: hasOrigin ? { lat: origin.lat, lng: origin.lng, ...project(origin.lat, origin.lng) } : null,
  };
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
  const filtered = filter(all, {
   query: given.query, city: given.city, cuisine: given.cuisine,
   savedOnly: given.savedOnly, savedIds: given.savedIds,
  });
  const origin = given.origin && validPoint(given.origin.lat, given.origin.lng) ? given.origin : null;
  const mode = given.mode === 'rating' || given.mode === 'name' ? given.mode
   : (origin ? 'near' : 'name');
  const cards = sort(filtered, { mode, origin });
  return {
   cards, total: all.length, shown: cards.length,
   cities: cities(all),
   cuisines: cuisines(all),
   mode,
   nearMe: origin ? { ok: true } : { ok: false, reason: 'no-origin' },
  };
}
 const api = {
  EARTH_KM, MAX_CARDS, CUISINES, SAVED_CAP, haversineKm, validPoint, fold, pickName, priceFrom, ratingOf,
  cardFrom, restaurants, cities, cuisines, cleanCuisines, matches, filter, sort, nearMe, view,
  mapPins, cleanSaved, toggleSaved, isSaved, serverCard, mergeCards,
  photoKind, photoVariantsOf, photoFor, photoSrcset, photoSizes, PHOTO_SIZES,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuDiscovery = api;
})(typeof window !== 'undefined' ? window : globalThis);
