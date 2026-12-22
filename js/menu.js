// Menu: the live menu document (restaurant + categories + items).
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports; const store = isNode ? require('./store.js') : root.MenuStore;
 const seed = isNode ? require('./data.js') : root.MenuData; const offers = isNode ? require('./offers.js') : root.MenuOffers;
 const availability = isNode ? require('./availability.js') : root.MenuAvailability;
 const pricing = isNode ? require('./pricing.js') : root.MenuPricing;
 const tags = isNode ? require('./tags.js') : root.MenuTags;
 const closures = isNode ? require('./closures.js') : root.MenuClosures;
 const guest = isNode ? require('./guest.js') : root.MenuGuest;
 const stock = isNode ? require('./stock.js') : root.MenuStock;
 const profilesModule = isNode ? require('./profiles.js') : root.MenuProfiles;
 const prep = isNode ? require('./prep.js') : root.MenuPrep;
 const costs = isNode ? require('./costs.js') : root.MenuCosts;
const pantry = isNode ? require('./pantry.js') : root.MenuPantry;
const dayparts = isNode ? require('./dayparts.js') : root.MenuDayparts;
const photos = isNode ? require('./photos.js') : root.MenuPhotos;
 const health = isNode ? require('./health.js') : root.MenuHealth;
 const STORAGE_KEY = 'menu'; const SCHEMA_VERSION = 1;
 const PROFILES_KEY = 'profiles';
 const ALLERGENS = tags.ALLERGENS;
 const DIETARY = tags.DIETARY;
 // Round 12: the cuisine vocabulary, duplicated from discovery.js on purpose.
 // discovery.js loads after menu.js in the browser (and menu must validate a
 // document before discovery exists), so reading MenuDiscovery here would be
 // undefined at load time; requiring it in Node only would make the two
 // environments disagree. A round-12 test asserts the lists stay identical.
 const CUISINES = Object.freeze(['moroccan', 'italian', 'french', 'spanish', 'lebanese', 'turkish',
  'indian', 'chinese', 'japanese', 'mexican', 'american', 'cafe', 'bakery', 'seafood', 'grill', 'vegetarian']);
 const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
 const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']; const PHOTO_MAX_BYTES = 120 * 1024, REV_KEY = 'revisions', REV_MAX = 20;
 const MAX_MINOR = 100000000000, MAX_STOCK = 1000000; // bug 56 ceilings
 let state = null; let stateProfile = null; const listeners = []; function clone(value) {
  return JSON.parse(JSON.stringify(value));
 }
 function seedMenu() {
  const restaurant = clone(seed.RESTAURANT); if (!Array.isArray(restaurant.offers)) restaurant.offers = [];
  // The seed is written in the current shape, so a reset and an import of the
  // same document behave identically.
  if (!Array.isArray(restaurant.closures)) restaurant.closures = [];
  if (!restaurant.specialHours || typeof restaurant.specialHours !== 'object' || Array.isArray(restaurant.specialHours)) {
   restaurant.specialHours = {};
  }
  if (typeof restaurant.deliveryEnabled !== 'boolean') restaurant.deliveryEnabled = false;
  if (!Number.isInteger(restaurant.deliveryFeeMinor)) restaurant.deliveryFeeMinor = 0;
  if (!Number.isInteger(restaurant.deliveryFreeOverMinor)) restaurant.deliveryFreeOverMinor = 0;
  if (!Number.isInteger(restaurant.lowStockThreshold)) restaurant.lowStockThreshold = stock.DEFAULT_LOW;
  return {
   schemaVersion: SCHEMA_VERSION, restaurant, categories: clone(seed.CATEGORIES), items: clone(seed.ITEMS), ingredients: [],
  };
 }
 function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
 }
 // A localized field is valid when it is text in at least one language. An
 // empty language is a MISSING TRANSLATION, not a broken document: the console
 // writes '' for the languages an owner has not filled yet, and the
 // Translations card exists to report exactly those gaps. Refusing them here
 // made that card unfixable — every attempt to save a partly translated menu
 // was rejected with "locale ar is empty".
 function localizedProblem(value, options) {
  const allowEmpty = !!(options && options.allowEmpty); if (typeof value === 'string') {
   if (allowEmpty) return null; return value.trim() ? null : 'is empty';
  }
  if (!isPlainObject(value)) return 'must be a string or a {locale: text} object'; const keys = Object.keys(value);
  if (!keys.length) return allowEmpty ? null : 'must have at least one locale'; for (const key of keys) {
   if (typeof value[key] !== 'string') return 'locale "' + key + '" must be text';
  }
  if (!allowEmpty && !keys.some((key) => value[key].trim())) return 'must have at least one language filled in';
  return null;
 }
 function isValidTime(value) {
  // 24:00 is the only valid 24-hour time, and only as an end (bug 31:
  // 24:30 / 24:59 used to pass).
  return typeof value === 'string' && /^([01]?\d|2[0-3]):([0-5]\d)$|^24:00$/.test(value.trim());
 }
 function timeMinutes(value) {
  if (!isValidTime(value)) return null;
  const parts = value.trim().split(':');
  return Number(parts[0]) * 60 + Number(parts[1]);
 }
 // Ranges as [start, end) minutes; a wrap range ends past midnight.
 function rangeInterval(range) {
  if (!Array.isArray(range) || range.length !== 2) return null;
  const start = timeMinutes(range[0]), end = timeMinutes(range[1]);
  if (start === null || end === null || start === end || start >= 1440) return null;
  return [start, end < start ? end + 1440 : end];
 }
 function validateRangeList(ranges, at, errors) {
  const intervals = [];
  ranges.forEach((range, i) => {
   const here = at + '[' + i + ']';
   if (!Array.isArray(range) || range.length !== 2) { errors.push(here + ': must be [start, end]'); return; }
   if (!isValidTime(range[0]) || range[0].trim() === '24:00') errors.push(here + '[0]: time must look like 18:00 (24:00 is only an end)');
   if (!isValidTime(range[1])) errors.push(here + '[1]: time must look like 02:00');
   if (isValidTime(range[0]) && isValidTime(range[1]) && range[0].trim() === range[1].trim()) {
    errors.push(here + ': start and end are the same (zero-length range)');
   }
   const interval = rangeInterval(range);
   if (interval) intervals.push(interval);
  });
  intervals.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < intervals.length; i += 1) {
   if (intervals[i][0] < intervals[i - 1][1]) {
    errors.push(at + ': ranges overlap (one range must end before the next starts)');
    break;
   }
  }
  return intervals;
 }
 function validateHours(hours, errors) {
  const E = (m) => errors.push(m); if (hours === undefined || hours === null) return;
  if (!isPlainObject(hours)) { E('restaurant.hours: must be an object keyed mon..sun'); return; }
  const byDay = {};
  for (const key of Object.keys(hours)) {
   if (DAYS.indexOf(key) === -1) { E('restaurant.hours.' + key + ': unknown day'); continue; }
   const ranges = hours[key];
   if (!Array.isArray(ranges)) { E('restaurant.hours.' + key + ': must be an array of [start, end] pairs'); continue; }
   byDay[key] = validateRangeList(ranges, 'restaurant.hours.' + key, errors);
  }
  // A past-midnight tail must not overlap the next day's own early ranges.
  DAYS.forEach((day, i) => {
   const next = DAYS[(i + 1) % 7];
   for (const interval of byDay[day] || []) {
    if (interval[1] <= 1440) continue;
    const tailEnd = interval[1] - 1440;
    if ((byDay[next] || []).some((other) => other[0] < tailEnd)) {
     E('restaurant.hours.' + day + ': past-midnight range overlaps ' + next + ' ranges');
    }
   }
  });
 }
 function validateSpecialHours(special, errors) {
  if (special === undefined || special === null) return;
  if (!isPlainObject(special)) return; // closures.problems names the shape
  for (const key of Object.keys(special)) {
   if (!Array.isArray(special[key])) continue;
   validateRangeList(special[key], 'restaurant.specialHours["' + key + '"]', errors);
  }
 }
 function photoBytes(v) {
  if (typeof v !== 'string') return -1; const m = /^data:image\/(jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(v);
  if (!m) return -1; const b = m[2], pad = b.endsWith('==') ? 2 : b.endsWith('=') ? 1 : 0; return Math.floor(b.length * 3 / 4) - pad;
 }
 // An https image URL is a photo reference (the platform's object storage),
 // not an upload: it belongs in photoUrl, but a document that carries one in
 // photo is read, not refused. http and script addresses are never photos.
 function isHttpsImageUrl(v) {
  if (typeof v !== 'string') return false;
  try {
   const url = new URL(v);
   return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password &&
    /\.(webp|jpe?g|png|avif)$/i.test(url.pathname);
  } catch (e) { return false; }
 }
 function photoProblem(v) {
  if (v === undefined || v === null || v === '') return null;
  if (isHttpsImageUrl(v)) return null;
  const n = photoBytes(v); if (n < 0) return 'must be a JPEG/WebP data URL or an https image URL';
  if (n > PHOTO_MAX_BYTES) return 'is ' + Math.ceil(n / 1024) + ' KB, over the 120 KB cap'; return null;
 }
 function validateItem(item, index, categoryIds, errors) {
  const E = (m) => errors.push(m); const at = 'items[' + index + ']'; if (!isPlainObject(item)) { E(at + ': must be an object'); return; }
  if (typeof item.id !== 'string' || !item.id.trim()) E(at + '.id: must be a non-empty string');
  const nameProblem = localizedProblem(item.name); if (nameProblem) E(at + '.name: ' + nameProblem);
  if (item.desc !== undefined && item.desc !== null && item.desc !== '') {
   const descProblem = localizedProblem(item.desc, { allowEmpty: true }); if (descProblem) E(at + '.desc: ' + descProblem);
  }
  if (typeof item.categoryId !== 'string' || !categoryIds.has(item.categoryId)) {
   E(at + '.categoryId: unknown category "' + item.categoryId + '"');
  }
  if (!Number.isSafeInteger(item.priceMinor)) E(at + '.priceMinor: must be an integer in minor units');
  else if (item.priceMinor < 0) E(at + '.priceMinor: must not be negative');
  else if (item.priceMinor > MAX_MINOR) E(at + '.priceMinor: is implausibly large (at most ' + MAX_MINOR + ' minor units)');
  if (item.stockQty !== undefined && item.stockQty !== null &&
   (!Number.isSafeInteger(item.stockQty) || item.stockQty < 0 || item.stockQty > MAX_STOCK)) {
   E(at + '.stockQty: must be a whole count from 0 to ' + MAX_STOCK);
  }
  if (item.available !== undefined && typeof item.available !== 'boolean') E(at + '.available: must be true or false');
  for (const problem of availability.problems(item, at)) E(problem);
  for (const problem of stock.problems(item, at)) E(problem);
  if (item.diet !== undefined) {
   if (!Array.isArray(item.diet)) E(at + '.diet: must be an array of dietary tags');
   else {
    item.diet.forEach((tag) => {
     if (DIETARY.indexOf(tag) === -1) E(at + '.diet: unknown dietary tag "' + tag + '"');
    });
   }
  }
  const pp = photoProblem(item.photo); if (pp) E(at + '.photo: ' + pp);
  // Round 9: a bundled demo photo is a RELATIVE path in the repository, so it
  // loads from file:// and never reaches the network. The owner's own photo
  // (the data URL in .photo) always wins over it. Round 12: an https image
  // URL (object storage) is the other honest reference.
  if (item.photoUrl !== undefined && item.photoUrl !== null && item.photoUrl !== '') {
   // Round 13: a platform-served photo is a root-relative path
   // (/api/photos/<key>.webp) — one leading slash, never `//host`, never `..`.
   const relative = typeof item.photoUrl === 'string' &&
    /^[A-Za-z0-9_./-]+\.(webp|jpe?g|png|avif)$/i.test(item.photoUrl) &&
    item.photoUrl.indexOf('..') === -1 && item.photoUrl.charAt(1) !== '/' && !/^[a-z]+:/i.test(item.photoUrl);
   if (!relative && !isHttpsImageUrl(item.photoUrl)) {
    E(at + '.photoUrl: must be a relative image path such as photos/dish.webp or an https image URL');
   }
  }
  if (item.special !== undefined && typeof item.special !== 'boolean') E(at + '.special: must be true or false');
  if (item.rating !== undefined && (!Number.isFinite(item.rating) || item.rating < 0 || item.rating > 5)) {
   E(at + '.rating: must be a number from 0 to 5');
  }
  if (item.allergens !== undefined) {
   if (!Array.isArray(item.allergens)) E(at + '.allergens: must be an array');
   else {
    item.allergens.forEach((a) => {
     if (ALLERGENS.indexOf(a) === -1) E(at + '.allergens: unknown allergen "' + a + '"');
    });
   }
  }
  if (item.options !== undefined && item.options !== null) {
   if (!Array.isArray(item.options)) { E(at + '.options: must be an array'); return; }
   const groupIds = new Set(); item.options.forEach((group, gi) => {
    const gat = at + '.options[' + gi + ']'; if (!isPlainObject(group)) { E(gat + ': must be an object'); return; }
    if (typeof group.id !== 'string' || !group.id.trim()) E(gat + '.id: must be a non-empty string');
    else if (groupIds.has(group.id)) E(gat + '.id: duplicate group id "' + group.id + '"');
    else groupIds.add(group.id); const gnameProblem = localizedProblem(group.name); if (gnameProblem) E(gat + '.name: ' + gnameProblem);
    if (!Array.isArray(group.choices) || group.choices.length < 2) {
     E(gat + '.choices: needs at least two choices'); return;
    }
    const choiceIds = new Set(); group.choices.forEach((choice, ci) => {
     const cat = gat + '.choices[' + ci + ']'; if (!isPlainObject(choice)) { E(cat + ': must be an object'); return; }
     if (typeof choice.id !== 'string' || !choice.id.trim()) E(cat + '.id: must be a non-empty string');
     else if (choiceIds.has(choice.id)) E(cat + '.id: duplicate choice id "' + choice.id + '"');
     else choiceIds.add(choice.id); const cnameProblem = localizedProblem(choice.name); if (cnameProblem) E(cat + '.name: ' + cnameProblem);
     if (choice.priceDeltaMinor !== undefined &&
      (!Number.isSafeInteger(choice.priceDeltaMinor) || Math.abs(choice.priceDeltaMinor) > MAX_MINOR)) {
      E(cat + '.priceDeltaMinor: must be an integer in minor units');
     } else if (choice.priceDeltaMinor !== undefined && typeof item.priceMinor === 'number' &&
      item.priceMinor + choice.priceDeltaMinor < 0) {
      // 30.1 (bug 12): a negative delta was accepted on its own, so a choice
      // could take a dish's unit price below zero and a negative order total
      // became reachable. The dish's own price is the floor: a cheaper choice
      // is fine, a free one that pays the guest is not.
      E(cat + '.priceDeltaMinor: takes the dish price below zero (' + item.priceMinor + ' + ' + choice.priceDeltaMinor + ')');
     }
    });
   });
  }
 }
 function nameKeys(name) {
  const values = typeof name === 'string' ? { en: name } : (isPlainObject(name) ? name : {});
  return Object.keys(values)
   .filter((locale) => typeof values[locale] === 'string' && values[locale].trim())
   .map((locale) => locale + ':' + values[locale].trim().toLowerCase().replace(/\s+/g, ' '));
 }
 function validateMenu(menu) {
  const errors = [];
  const E = (m) => errors.push(m); if (!isPlainObject(menu)) return { ok: false, errors: ['the file must contain a JSON object'] };
  if (menu.schemaVersion !== undefined &&
   (!Number.isInteger(menu.schemaVersion) || menu.schemaVersion < 1 || menu.schemaVersion > SCHEMA_VERSION)) {
   E('schemaVersion: this menu was written by a newer version of Menu');
  }
  const restaurant = menu.restaurant; if (!isPlainObject(restaurant)) E('restaurant: missing');
  else {
   const nameProblem = localizedProblem(restaurant.name); if (nameProblem) E('restaurant.name: ' + nameProblem);
   if (typeof restaurant.currency !== 'string' || !/^[A-Za-z]{3}$/.test(restaurant.currency)) {
    E('restaurant.currency: must be a 3-letter ISO code');
   } else if (typeof Intl.supportedValuesOf === 'function' &&
    Intl.supportedValuesOf('currency').indexOf(restaurant.currency.toUpperCase()) === -1) {
    E('restaurant.currency: "' + restaurant.currency + '" is not a known ISO currency');
   }
   if (typeof restaurant.timezone !== 'string' || !restaurant.timezone.trim()) {
    E('restaurant.timezone: must be an IANA timezone such as Africa/Casablanca');
   } else {
    try { new Intl.DateTimeFormat('en', { timeZone: restaurant.timezone }); } catch (e) {
     E('restaurant.timezone: "' + restaurant.timezone + '" is not a known IANA timezone');
    }
   }
   if (restaurant.whatsapp !== undefined && restaurant.whatsapp !== null && restaurant.whatsapp !== '') {
    const digits = typeof restaurant.whatsapp === 'string'
     ? restaurant.whatsapp.replace(/[\s()-]/g, '').replace(/^\+/, '') : '';
    if (!/^\d{7,15}$/.test(digits)) {
     E('restaurant.whatsapp: must be 7 to 15 digits in international format, or empty');
    }
   }
   if (restaurant.baseUrl !== undefined && restaurant.baseUrl !== null && restaurant.baseUrl !== '') {
    let baseOk = false;
    try {
     const url = new URL(restaurant.baseUrl);
     baseOk = (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname &&
      !url.username && !url.password;
    } catch (e) { baseOk = false; }
    if (!baseOk) E('restaurant.baseUrl: must be an http(s) URL such as https://owner.github.io/menu/, or empty');
   }
   // Round 11: where the restaurant is, for the discovery home. Both
   // coordinates or neither; a half point is a typo, not a location.
   // City/country are clearable: empty means unset (bug 33).
   if (restaurant.city !== undefined && restaurant.city !== null && typeof restaurant.city !== 'string') {
    E('restaurant.city: must be a city name, or empty to clear it');
   }
   if (restaurant.country !== undefined && restaurant.country !== null && restaurant.country !== '' &&
    (typeof restaurant.country !== 'string' || !/^[A-Za-z]{2}$/.test(restaurant.country))) {
    E('restaurant.country: must be a 2-letter code, or empty to clear it');
   }
   const hasLat = restaurant.lat !== undefined && restaurant.lat !== null;
   const hasLng = restaurant.lng !== undefined && restaurant.lng !== null;
   if (hasLat !== hasLng) E('restaurant.lat/lng: give both coordinates or neither');
   if (hasLat && (typeof restaurant.lat !== 'number' || !Number.isFinite(restaurant.lat) || restaurant.lat < -90 || restaurant.lat > 90)) {
    E('restaurant.lat: must be a number between -90 and 90');
   }
   if (hasLng && (typeof restaurant.lng !== 'number' || !Number.isFinite(restaurant.lng) || restaurant.lng < -180 || restaurant.lng > 180)) {
    E('restaurant.lng: must be a number between -180 and 180');
   }
   if (restaurant.heroItemId !== undefined && restaurant.heroItemId !== null &&
    typeof restaurant.heroItemId !== 'string') {
    E('restaurant.heroItemId: must be a dish id');
   }
   // Round 12: discovery identity. Cuisines are a subset of the fixed
   // vocabulary (discovery.js CUISINES); the slug is the URL word for this
   // restaurant, lowercase words joined by single hyphens. Both optional:
   // absent means unlisted-by-cuisine / addressed by profile id.
   if (restaurant.cuisines !== undefined && restaurant.cuisines !== null) {
    if (!Array.isArray(restaurant.cuisines)) E('restaurant.cuisines: must be an array of cuisine words');
    else {
     const seenCuisines = new Set();
     restaurant.cuisines.forEach((cuisine) => {
      if (CUISINES.indexOf(cuisine) === -1) E('restaurant.cuisines: unknown cuisine "' + cuisine + '"');
      else if (seenCuisines.has(cuisine)) E('restaurant.cuisines: duplicate cuisine "' + cuisine + '"');
      else seenCuisines.add(cuisine);
     });
    }
   }
   if (restaurant.slug !== undefined && restaurant.slug !== null && restaurant.slug !== '') {
    if (typeof restaurant.slug !== 'string' || restaurant.slug.length > 64 || !SLUG_PATTERN.test(restaurant.slug)) {
     E('restaurant.slug: must be lowercase words joined by hyphens, such as cafe-atlas');
    }
   }
   if (restaurant.locales !== undefined) {
    if (!Array.isArray(restaurant.locales) || !restaurant.locales.length) {
     E('restaurant.locales: must be a non-empty array');
    } else {
     restaurant.locales.forEach((l) => {
      if (typeof l !== 'string' || !/^[a-z]{2}$/i.test(l)) E('restaurant.locales: "' + l + '" is not a language code');
     });
    }
   }
   if (restaurant.tables !== undefined) {
    if (!Array.isArray(restaurant.tables)) E('restaurant.tables: must be an array');
    else restaurant.tables.forEach((tb, i) => {
     if (typeof tb !== 'string' || !tb.trim()) E('restaurant.tables[' + i + ']: must be a non-empty string');
    });
   }
   for (const key of ['deliveryFeeMinor', 'deliveryFreeOverMinor']) {
    if (restaurant[key] !== undefined && restaurant[key] !== null &&
     (!Number.isSafeInteger(restaurant[key]) || restaurant[key] < 0 || restaurant[key] > MAX_MINOR)) {
     E('restaurant.' + key + ': must be an integer from 0 to ' + MAX_MINOR);
    }
   }
   validateHours(restaurant.hours, errors); validateSpecialHours(restaurant.specialHours, errors); for (const problem of offers.validate(restaurant.offers)) E(problem);
   for (const problem of pricing.problems(restaurant)) E(problem);
   for (const problem of closures.problems(restaurant)) E(problem);
   for (const problem of guest.problems(restaurant)) E(problem);
   for (const problem of stock.restaurantProblems(restaurant)) E(problem);
   if (Array.isArray(restaurant.offers)) {
    restaurant.offers.forEach((offer, i) => {
     if (offer && offer.name !== undefined) {
      const problem = localizedProblem(offer.name);
      if (problem) E('restaurant.offers[' + i + '].name: ' + problem);
     }
    });
   }
  }
  if (!Array.isArray(menu.categories) || !menu.categories.length) {
   E('categories: must be a non-empty array');
  }
  for (const problem of prep.problems(menu)) E(problem);
  for (const problem of costs.validateIngredients(menu.ingredients)) E(problem);
  // Round 9: stock fields and daypart windows are part of the document now.
  for (const problem of pantry.validateStock(menu.ingredients)) E(problem);
  for (const problem of dayparts.validateDayparts(menu.dayparts)) E(problem);
  // Round 11: the photo pipeline's fields are part of the document now.
  for (const problem of photos.problems(menu.restaurant, menu.items)) E(problem);
  if (Array.isArray(menu.items)) menu.items.forEach((item, i) => {
   if (item && item.recipe !== undefined) {
    for (const problem of costs.validateRecipe(item.recipe, menu.ingredients || [], 'items[' + i + '].recipe')) E(problem);
   }
   if (item && item.allergensDeclared !== undefined && typeof item.allergensDeclared !== 'boolean') {
    E('items[' + i + '].allergensDeclared: must be true or false');
   }
  });
  const categoryIds = new Set(); const categoryNames = new Map();
  if (Array.isArray(menu.categories)) {
   menu.categories.forEach((cat, i) => {
    const at = 'categories[' + i + ']'; if (!isPlainObject(cat)) { E(at + ': must be an object'); return; }
    if (typeof cat.id !== 'string' || !cat.id.trim()) E(at + '.id: must be a non-empty string');
    else if (categoryIds.has(cat.id)) E(at + '.id: duplicate category id "' + cat.id + '"');
    else categoryIds.add(cat.id); const problem = localizedProblem(cat.name); if (problem) E(at + '.name: ' + problem);
    for (const key of nameKeys(cat.name)) {
     if (categoryNames.has(key) && categoryNames.get(key) !== cat.id) {
      E(at + '.name: duplicate category name "' + key.split(':').slice(1).join(':') + '"');
     } else categoryNames.set(key, cat.id);
    }
    if (cat.sort !== undefined && typeof cat.sort !== 'number') E(at + '.sort: must be a number');
   });
  }
  if (!Array.isArray(menu.items) || !menu.items.length) {
   E('items: must be a non-empty array');
  }
  if (Array.isArray(menu.items)) {
   const itemIds = new Set(); const dishNames = new Map();
   menu.items.forEach((item, i) => {
    validateItem(item, i, categoryIds, errors); if (isPlainObject(item) && typeof item.id === 'string') {
     if (itemIds.has(item.id)) E('items[' + i + '].id: duplicate item id "' + item.id + '"'); itemIds.add(item.id);
     // Same dish name twice in ONE category is a duplicate; the same name
     // in two categories (Tea in Mains and Drinks) is two dishes (bug 55).
     for (const key of nameKeys(item.name)) {
      const scoped = String(item.categoryId || '') + '\u0000' + key;
      if (dishNames.has(scoped) && dishNames.get(scoped) !== item.id) {
       E('items[' + i + '].name: duplicate dish name "' + key.split(':').slice(1).join(':') + '" in this category');
      } else dishNames.set(scoped, item.id);
     }
    }
   });
  }
  return { ok: errors.length === 0, errors };
 }
 function localized(value) {
  // Validation accepts a plain string for a localized field; the console
  // edits per-language objects, so normalize strings on the way in.
  return typeof value === 'string' ? { en: value } : value;
 }
 // The bundled category tiles, matched for a menu that predates them.
 function bundledCategoryTile(cat) {
  if (!cat || typeof cat.id !== 'string') return null;
  const list = Array.isArray(seed.CATEGORIES) ? seed.CATEGORIES : [];
  const byId = list.find((c) => c && c.id === cat.id && c.photo);
  if (byId) return byId;
  const name = cat.name && typeof cat.name === 'object' ? cat.name : {};
  const english = typeof name.en === 'string' ? name.en.trim().toLowerCase() : '';
  if (!english) return null;
  return list.find((c) => c && c.photo && c.name && typeof c.name.en === 'string' && c.name.en.trim().toLowerCase() === english) || null;
 }
 function migrate(menu) {
  if (!isPlainObject(menu)) return null;
  if (menu.schemaVersion !== undefined &&
   (!Number.isInteger(menu.schemaVersion) || menu.schemaVersion < 1 || menu.schemaVersion > SCHEMA_VERSION)) return null;
  const next = clone(menu); next.schemaVersion = SCHEMA_VERSION;
  if (!next.restaurant || typeof next.restaurant !== 'object') return null;
  if (!Array.isArray(next.categories) || !Array.isArray(next.items)) return null;
  next.restaurant.name = localized(next.restaurant.name);
  next.items.forEach((item) => {
   if (!Array.isArray(item.allergens)) item.allergens = [];
   if (typeof item.available !== 'boolean') item.available = true; if (item.options === undefined) item.options = [];
   item.name = localized(item.name); if (item.desc !== undefined) item.desc = localized(item.desc);
   if (Array.isArray(item.options)) item.options.forEach((group) => {
    if (!group || typeof group !== 'object') return;
    group.name = localized(group.name);
    if (Array.isArray(group.choices)) group.choices.forEach((choice) => {
     if (choice && typeof choice === 'object') choice.name = localized(choice.name);
    });
   });
  }); next.categories.forEach((cat, i) => {
   if (typeof cat.sort !== 'number') cat.sort = i + 1;
   cat.name = localized(cat.name);
   // Round 17 hotfix: a menu saved before the category tiles existed carries no
   // photo, so the guest rail fell back to a dish photo or an icon and the owner
   // never saw the new tiles. Fill the bundled tile only when the owner has not
   // chosen one, matched by id first and then by the English name.
   if (!cat.photo && !cat.photoUrl) {
    const bundled = bundledCategoryTile(cat);
    if (bundled) {
     cat.photo = bundled.photo;
     if (!cat.focal) cat.focal = bundled.focal;
     if (!cat.alt) cat.alt = bundled.alt;
    }
   }
  });
  if (!Array.isArray(next.restaurant.locales)) next.restaurant.locales = ['en', 'ar', 'fr', 'es'];
  if (typeof next.restaurant.whatsapp !== 'string') next.restaurant.whatsapp = '';
  if (typeof next.restaurant.city === 'string' && !next.restaurant.city.trim()) delete next.restaurant.city;
  if (typeof next.restaurant.country === 'string') {
   if (!next.restaurant.country.trim()) delete next.restaurant.country;
   else next.restaurant.country = next.restaurant.country.trim().toUpperCase();
  }
  if (typeof next.restaurant.currency === 'string') next.restaurant.currency = next.restaurant.currency.toUpperCase();
  if (!Array.isArray(next.restaurant.tables)) next.restaurant.tables = [];
  if (!isPlainObject(next.restaurant.hours)) next.restaurant.hours = {};
  if (!Array.isArray(next.restaurant.offers)) next.restaurant.offers = [];
  if (!Array.isArray(next.ingredients)) next.ingredients = [];
  if (!Array.isArray(next.dayparts)) next.dayparts = [];
  next.ingredients.forEach((ing) => { if (ing && typeof ing === 'object') ing.name = localized(ing.name); });
  if (!Array.isArray(next.restaurant.closures)) next.restaurant.closures = [];
  next.restaurant.closures = next.restaurant.closures.filter((closure) => closure && typeof closure === 'object');
  next.restaurant.closures.forEach((closure) => {
   if (typeof closure.reason === 'string') closure.reason = closure.reason ? { en: closure.reason } : {};
  });
  next.items.forEach((item) => {
   if (item && Array.isArray(item.diet)) item.diet = [...new Set(item.diet)];
   if (item && Array.isArray(item.allergens)) item.allergens = [...new Set(item.allergens)];
  });
  if (!isPlainObject(next.restaurant.specialHours)) next.restaurant.specialHours = {};
  if (typeof next.restaurant.deliveryEnabled !== 'boolean') next.restaurant.deliveryEnabled = false;
  // Unsafe/huge fees (bug 54: 1e21) sanitize to 0 like other bad money,
  // instead of surviving normalization to fail validation on every save.
  if (!Number.isSafeInteger(next.restaurant.deliveryFeeMinor) || next.restaurant.deliveryFeeMinor < 0 || next.restaurant.deliveryFeeMinor > MAX_MINOR) next.restaurant.deliveryFeeMinor = 0;
  if (!Number.isSafeInteger(next.restaurant.deliveryFreeOverMinor) || next.restaurant.deliveryFreeOverMinor < 0 || next.restaurant.deliveryFreeOverMinor > MAX_MINOR) next.restaurant.deliveryFreeOverMinor = 0;
  if (!Number.isInteger(next.restaurant.lowStockThreshold) || next.restaurant.lowStockThreshold < 0) next.restaurant.lowStockThreshold = stock.DEFAULT_LOW;
  // A hero naming a dish that is gone (deleted, or an import from another
  // menu) is cleared, not left to poison the whole document: the menu is
  // still the owner's menu without its hero special.
  if (next.restaurant.heroItemId !== undefined &&
   (typeof next.restaurant.heroItemId !== 'string' ||
    (next.restaurant.heroItemId &&
     !next.items.some((item) => item && item.id === next.restaurant.heroItemId)))) {
   next.restaurant.heroItemId = '';
  }
  // Cuisines: absent stays absent (no document churn for menus that predate
  // the field); present-but-invalid is sanitized to the valid subset.
  if (next.restaurant.cuisines !== undefined && next.restaurant.cuisines !== null) {
   next.restaurant.cuisines = Array.isArray(next.restaurant.cuisines)
    ? [...new Set(next.restaurant.cuisines.filter((cuisine) => CUISINES.indexOf(cuisine) !== -1))]
    : [];
  }
  next.restaurant.offers.forEach((offer) => {
   if (!offer || typeof offer !== 'object') return;
   // An offer without a name used to crash the console's offer editor.
   offer.name = isPlainObject(offer.name) ? offer.name
    : { en: typeof offer.name === 'string' && offer.name ? offer.name : (offer.code || 'Offer') };
  }); return next;
 }
 // Profiles: several named menus on one device. The registry lists them and
 // remembers which one is active; each document lives under its own key, so a
 // profile is a complete menu with its own revisions, and switching never
 // mixes two documents. The single document every earlier round wrote under
 // `menu` becomes the first profile on the first read, revisions included.
 function legacyName() {
  const stored = store.load(STORAGE_KEY, null);
  const nameOf = (doc) => {
   const name = doc && doc.restaurant && doc.restaurant.name;
   return typeof name === 'string' ? name : (name && (name.en || Object.values(name).find((v) => v)));
  };
  // A device that never stored a menu starts from the demo one, so its first
  // profile is named after that restaurant rather than "My menu".
  const label = nameOf(stored) || nameOf(seedMenu());
  return typeof label === 'string' && label.trim() ? label.trim() : 'My menu';
 }
 function migrateLegacy(registry) {
  const first = registry.profiles[0];
  if (!first) return;
  const docKey = profilesModule.docKey(first.id), revKey = profilesModule.revisionsKey(first.id);
  const legacyDoc = store.load(STORAGE_KEY, null);
  if (legacyDoc !== null && legacyDoc !== undefined && store.load(docKey, null) === null) {
   store.save(docKey, legacyDoc);
  }
  const legacyRevs = store.load('revisions', null);
  if (Array.isArray(legacyRevs) && store.load(revKey, null) === null) store.save(revKey, legacyRevs);
 }
 function loadRegistry() {
  const stored = store.load(PROFILES_KEY, null);
  const registry = profilesModule.normalize(stored, { name: legacyName(), nowMs: Date.now() });
  if (!stored) { store.save(PROFILES_KEY, registry); migrateLegacy(registry); }
  return registry;
 }
 function saveRegistry(registry) { return store.save(PROFILES_KEY, registry); }
 function profiles() { return loadRegistry(); }
 function activeProfile() { return profilesModule.active(loadRegistry()); }
 function profileDocKey(id) { return profilesModule.docKey(id || activeProfile().id); }
 function profileRevisionsKey(id) { return profilesModule.revisionsKey(id || activeProfile().id); }
 // A profile's document as stored (migrated), without touching the active
 // state: switching and duplicating read through this.
 function readProfileDoc(id) {
  const stored = store.load(profileDocKey(id), null);
  const migrated = stored ? migrate(stored) : null;
  return migrated && validateMenu(migrated).ok ? migrated : null;
 }
 function switchProfile(id) {
  const result = profilesModule.setActive(loadRegistry(), id);
  if (!result.ok) return { ok: false, reason: result.reason };
  if (!saveRegistry(result.registry)) return { ok: false, reason: 'storage-full' };
  state = null; stateProfile = null; notify();
  return { ok: true, profile: profilesModule.active(result.registry) };
 }
 function createProfile(name, opts) {
  const given = opts || {};
  const registry = loadRegistry();
  const result = profilesModule.create(registry, name, Date.now());
  if (!result.ok) return { ok: false, reason: result.reason };
  const source = given.copyFrom ? readProfileDoc(given.copyFrom) : getMenu();
  if (!store.save(profileDocKey(result.profile.id), source || seedMenu()) ||
   !saveRegistry(result.registry)) return { ok: false, reason: 'storage-full' };
  state = null; stateProfile = null; notify();
  return { ok: true, profile: result.profile, registry: result.registry };
 }
 function duplicateProfile(id, name) {
  const registry = loadRegistry();
  const result = profilesModule.duplicate(registry, id, name, Date.now());
  if (!result.ok) return { ok: false, reason: result.reason };
  const source = readProfileDoc(id) || getMenu();
  if (!store.save(profileDocKey(result.profile.id), source) ||
   !saveRegistry(result.registry)) return { ok: false, reason: 'storage-full' };
  state = null; stateProfile = null; notify();
  return { ok: true, profile: result.profile };
 }
 function renameProfile(id, name) {
  const result = profilesModule.rename(loadRegistry(), id, name);
  if (!result.ok) return { ok: false, reason: result.reason };
  if (!saveRegistry(result.registry)) return { ok: false, reason: 'storage-full' };
  notify();
  return { ok: true, profile: profilesModule.find(result.registry, id) };
 }
 // Deleting the active profile falls back to the first one left; the last
 // profile is refused (there would be no menu to show).
 function deleteProfile(id) {
  const result = profilesModule.remove(loadRegistry(), id);
  if (!result.ok) return { ok: false, reason: result.reason };
  if (!saveRegistry(result.registry)) return { ok: false, reason: 'storage-full' };
  store.remove(profileDocKey(id)); store.remove(profileRevisionsKey(id));
  state = null; stateProfile = null; notify();
  return { ok: true, activeId: result.registry.activeId };
 }
 function getMenu() {
  const profile = activeProfile();
  if (state && stateProfile === profile.id) return state;
  const stored = store.load(profileDocKey(profile.id), null);
  const migrated = stored ? migrate(stored) : null;
  state = migrated && validateMenu(migrated).ok ? migrated : seedMenu();
  stateProfile = profile.id;
  return state;
 }
 function notify() {
  const snapshot = state; listeners.forEach((fn) => {
   try { fn(snapshot); } catch (e) { /* a bad listener must not break the app */ }
  });
 }
 function subscribe(fn) {
  listeners.push(fn); return function unsubscribe() {
   const i = listeners.indexOf(fn); if (i !== -1) listeners.splice(i, 1);
  };
 }
 function nameOf(x) { return (x && x.name && (x.name.en || Object.values(x.name)[0])) || (x && x.id) || '?'; }
 function summarize(prev, next) {
  if (!prev) return 'Initial menu'; const parts = [], byId = (list) => Object.fromEntries((list || []).map((x) => [x.id, x]));
  const a = byId(prev.items), b = byId(next.items); for (const id of Object.keys(b)) {
   if (!a[id]) parts.push('Added item ' + nameOf(b[id]));
   else if ((a[id].soldOutOn || '') !== (b[id].soldOutOn || '')) {
    parts.push((b[id].soldOutOn ? 'Sold out today: ' : 'Back in stock: ') + nameOf(b[id]));
   } else if (a[id].priceMinor !== b[id].priceMinor) parts.push('Price ' + nameOf(b[id]) + ' ' + a[id].priceMinor + '→' + b[id].priceMinor);
   else if (!!a[id].photo !== !!b[id].photo) parts.push((b[id].photo ? 'Photo added: ' : 'Photo removed: ') + nameOf(b[id]));
   else if (JSON.stringify(a[id]) !== JSON.stringify(b[id])) parts.push('Edited item ' + nameOf(b[id]));
  }
  for (const id of Object.keys(a)) if (!b[id]) parts.push('Removed item ' + nameOf(a[id]));
  const ca = byId(prev.categories), cb = byId(next.categories);
  for (const id of Object.keys(cb)) if (!ca[id]) parts.push('Added category ' + nameOf(cb[id]));
  for (const id of Object.keys(ca)) if (!cb[id]) parts.push('Removed category ' + nameOf(ca[id]));
  if (JSON.stringify(prev.restaurant.closures || []) !== JSON.stringify(next.restaurant.closures || [])) {
   parts.push('Closures changed');
  } else if (JSON.stringify(prev.restaurant.specialHours || {}) !== JSON.stringify(next.restaurant.specialHours || {})) {
   parts.push('Special hours changed');
  }
  if (JSON.stringify(prev.ingredients || []) !== JSON.stringify(next.ingredients || [])) parts.push('Ingredients changed');
  if (JSON.stringify(prev.restaurant) !== JSON.stringify(next.restaurant)) parts.push('Restaurant changed');
  return (parts.join('; ') || 'Menu updated').slice(0, 240);
 }
 function loadRevisions() {
  // Legacy unscoped revisions belong to the first profile only; falling back
  // for every profile would leak (and allow restoring) another café's history.
  const registry = loadRegistry();
  const isFirst = activeProfile().id === registry.profiles[0].id;
  const raw = isFirst ? store.load(REV_KEY, null) : null;
  const stored = store.load(profileRevisionsKey(), raw);
  if (!Array.isArray(stored)) return [];
  return stored.filter((r) => r && typeof r.id === 'string' && Number.isFinite(r.atMs) && r.doc);
 }
 function saveRevisions(list) { return store.save(profileRevisionsKey(), list); }
 function recordRevision(prev, next, summary) {
  const rev = { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
   atMs: Date.now(), items: next.items.length, categories: next.categories.length,
   summary: summary || summarize(prev, next), health: health.score(next).score, doc: clone(next) };
  let list = loadRevisions().concat(rev).slice(-REV_MAX); while (list.length > 1 && !saveRevisions(list)) list = list.slice(1);
  if (list.length === 1) saveRevisions(list); return rev;
 }
 function listRevisions() {
  return loadRevisions().map(({ doc, ...meta }) => meta).reverse();
 }
 function restoreRevision(id) {
  const rev = loadRevisions().find((r) => r.id === id); if (!rev) return { ok: false, errors: ['unknown revision'] };
  return setMenu(clone(rev.doc), { force: true, summary: 'Restored revision from ' + new Date(rev.atMs).toISOString() + ' (' + rev.summary + ')' });
 }

 // uniqueId(prefix, existing) (bug 28): never length+1, which collides
 // after a delete. Scans the numeric suffixes actually in use.
 function uniqueId(prefix, existing) {
  const base = String(prefix || 'item').replace(/-+$/, '') || 'item';
  const taken = new Set((Array.isArray(existing) ? existing : [])
   .map((entry) => (entry && typeof entry === 'object' ? entry.id : entry))
   .filter((id) => typeof id === 'string'));
  let n = 1;
  for (const id of taken) {
   const match = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-(\\d+)$').exec(id);
   if (match) n = Math.max(n, Number(match[1]) + 1);
  }
  while (taken.has(base + '-' + n)) n += 1;
  return base + '-' + n;
 }
 // Order-log cap input (bug 22): invalid input is refused, never reset to
 // 100 and pruned. Returns the prune count so the UI can warn first.
 function validateOrderCap(value, currentCount) {
  const text = typeof value === 'string' ? value.trim() : value;
  const n = typeof text === 'number' ? text : (/^\d+$/.test(String(text)) ? Number(text) : NaN);
  if (!Number.isInteger(n) || n < 1 || n > 1000) return { ok: false, reason: 'cap-range' };
  const count = Number.isInteger(currentCount) && currentCount > 0 ? currentCount : 0;
  return { ok: true, cap: n, pruneCount: Math.max(0, count - n) };
 }
 // QR/menu link from a base-or-page URL (bug 35): query and fragment are
 // stripped, index.html is never duplicated.
 function menuLink(baseUrl, options) {
  const given = options || {};
  let base = String(baseUrl || '').split('#')[0].split('?')[0].trim();
  if (!base) base = 'index.html';
  else if (/\/$/.test(base)) base += 'index.html';
  else if (!/\.[a-z0-9]+$/i.test(base.split('/').pop())) base += '/index.html';
  const params = [];
  if (given.table) params.push('table=' + encodeURIComponent(given.table));
  if (given.branchId) params.push('branch=' + encodeURIComponent(given.branchId));
  if (given.lang && given.lang !== 'en') params.push('lang=' + encodeURIComponent(given.lang));
  return params.length ? base + '?' + params.join('&') : base;
 }
 // Branch patch merge (bug 27): fields the patch does not mention --
 // coordinates, hours, overrides -- survive an edit; coordinates are
 // both-or-neither and range-checked, missing is never 0,0.
 function mergeBranchPatch(existing, patch) {
  const before = isPlainObject(existing) ? existing : {};
  const given = isPlainObject(patch) ? patch : {};
  const next = { ...before, ...given, id: before.id || given.id || '' };
  for (const key of ['lat', 'lng', 'hours', 'overrides']) {
   if (given[key] === undefined && before[key] !== undefined) next[key] = before[key];
  }
  const coord = (value) => (value === null || value === undefined || value === '' ? null
   : (typeof value === 'number' ? value : Number(value)));
  next.lat = coord(next.lat); next.lng = coord(next.lng);
  if ((next.lat === null) !== (next.lng === null)) {
   return { ok: false, reason: 'coordinates-pair', branch: before };
  }
  if (next.lat !== null && (!Number.isFinite(next.lat) || next.lat < -90 || next.lat > 90 ||
   !Number.isFinite(next.lng) || next.lng < -180 || next.lng > 180)) {
   return { ok: false, reason: 'coordinates-range', branch: before };
  }
  return { ok: true, branch: next };
 }
 function validateBranches(branches) {
  const errors = [], seen = new Set();
  (Array.isArray(branches) ? branches : []).forEach((branch, i) => {
   const at = 'branches[' + i + ']';
   if (!isPlainObject(branch)) { errors.push(at + ': must be an object'); return; }
   if (!branch.id || seen.has(branch.id)) errors.push(at + '.id: missing or duplicate');
   seen.add(branch.id);
   const merged = mergeBranchPatch(branch, {});
   if (!merged.ok) errors.push(at + ': ' + merged.reason);
  });
  return errors;
 }
 // Bulk edit guard (bug 36): refuse before mutating/announcing.
 function validateBulkEdit(items, ids, op, categories) {
  const given = op || {};
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(String));
  const rows = (Array.isArray(items) ? items : []).filter((item) => item && wanted.has(String(item.id)));
  if (!rows.length) return { ok: false, reason: 'no-selection' };
  if (given.kind === 'price-percent') {
   const pct = Number(given.percent);
   if (!Number.isFinite(pct) || pct <= -100 || pct > 1000) return { ok: false, reason: 'percent-range' };
   for (const item of rows) {
    const next = Math.floor(((item.priceMinor || 0) * (100 + pct)) / 100 + 0.5);
    if (!Number.isSafeInteger(next) || next > MAX_MINOR) return { ok: false, reason: 'too-large' };
   }
   return { ok: true, count: rows.length };
  }
  if (given.kind === 'price-fixed') {
   if (!Number.isInteger(given.deltaMinor)) return { ok: false, reason: 'delta' };
   for (const item of rows) {
    const next = (item.priceMinor || 0) + given.deltaMinor;
    if (!Number.isSafeInteger(next) || next > MAX_MINOR) return { ok: false, reason: 'too-large' };
   }
   return { ok: true, count: rows.length };
  }
  if (given.kind === 'category') {
   const known = new Set((Array.isArray(categories) ? categories : [])
    .map((cat) => String(cat && typeof cat === 'object' ? cat.id : cat)));
   if (!given.categoryId || !known.has(String(given.categoryId))) {
    return { ok: false, reason: 'unknown-category' };
   }
   return { ok: true, count: rows.length };
  }
  if (given.kind === 'available') return { ok: true, count: rows.length };
  return { ok: false, reason: 'unknown-op' };
 }
 function currencyExponent(code) {
  try {
   return new Intl.NumberFormat('en', { style: 'currency', currency: String(code || 'MAD').toUpperCase() })
    .resolvedOptions().maximumFractionDigits;
  } catch (e) { return 2; }
 }
 // Currency change (bug 33): rescale every stored minor amount by the
 // exponent difference instead of reinterpreting the same integers.
 function convertCurrency(menu, fromCode, toCode) {
  const factor = Math.pow(10, currencyExponent(toCode) - currencyExponent(fromCode));
  const next = clone(menu);
  const scale = (value) => (Number.isSafeInteger(value) ? Math.round(value * factor) : value);
  next.restaurant.currency = String(toCode).toUpperCase();
  next.restaurant.deliveryFeeMinor = scale(next.restaurant.deliveryFeeMinor);
  next.restaurant.deliveryFreeOverMinor = scale(next.restaurant.deliveryFreeOverMinor);
  for (const offer of next.restaurant.offers || []) {
   if (offer.kind === 'fixed') offer.value = scale(offer.value);
   if (offer.minSubtotalMinor !== undefined) offer.minSubtotalMinor = scale(offer.minSubtotalMinor);
  }
  for (const item of next.items || []) {
   item.priceMinor = scale(item.priceMinor);
   for (const group of item.options || []) {
    for (const choice of group.choices || []) {
     if (choice.priceDeltaMinor !== undefined) choice.priceDeltaMinor = scale(choice.priceDeltaMinor);
    }
   }
  }
  for (const ingredient of next.ingredients || []) {
   if (ingredient.unitCostMinor !== null && ingredient.unitCostMinor !== undefined) {
    ingredient.unitCostMinor = scale(ingredient.unitCostMinor);
   }
  }
  return next;
 }
 // Settings-only errors, for reverting one field instead of leaving the
 // working copy dirty (bug 33).
 function validateSettings(restaurant) {
  const probe = { schemaVersion: SCHEMA_VERSION, restaurant: restaurant || {},
   categories: [{ id: 'probe', name: { en: 'Probe' } }],
   items: [{ id: 'probe', name: { en: 'Probe' }, categoryId: 'probe', priceMinor: 0 }] };
  return validateMenu(probe).errors.filter((error) => error.indexOf('restaurant.') === 0);
 }
 // Rename in one language only (bug 55): never copy a fallback display
 // string into the other locales as a fake translation.
 function renameLocalized(name, lang, text) {
  const names = typeof name === 'string' ? { en: name } : { ...(isPlainObject(name) ? name : {}) };
  names[lang || 'en'] = String(text || '').trim();
  return names;
 }
 function setMenu(menu, opts) {
  // Normalize on the way in (defaults, localized objects) so an imported or
  // shared menu behaves the same before and after a reload.
  const candidate = migrate(menu) || menu;
  const check = validateMenu(candidate); if (!check.ok) return { ok: false, errors: check.errors };
  const prev = getMenu(), next = clone(candidate); next.schemaVersion = SCHEMA_VERSION;
  // Changing currency across exponents reinterprets every stored minor
  // amount (bug 33): refuse unless the caller converted (convertCurrency)
  // or explicitly allows it (a whole-document import).
  const stored = store.load(profileDocKey(), null);
  if (stored && !(opts && (opts.allowCurrencyChange || opts.convertedCurrency)) &&
   currencyExponent(prev.restaurant.currency) !== currencyExponent(next.restaurant.currency)) {
   return { ok: false, errors: ['restaurant.currency: changing from ' + prev.restaurant.currency +
    ' to ' + next.restaurant.currency + ' changes the minor-unit exponent; convert prices first'] };
  }
  const changed = JSON.stringify(prev) !== JSON.stringify(next);
  const profileId = activeProfile().id;
  const saved = store.save(profileDocKey(), next);
  if (!saved) {
   // Storage full (bug 23): the in-memory document must NOT advance, or
   // savedDoc()/exportJSON() compare against the unsaved edit and the
   // console reports "Saved" for work that a reload would lose.
   state = prev; stateProfile = profileId;
   return { ok: false, errors: ['browser storage is full, so this change was not saved: remove a photo or export the JSON'] };
  }
  state = next; stateProfile = profileId;
  if (changed || (opts && opts.force)) recordRevision(prev, next, opts && opts.summary);
  notify();
  return { ok: true, errors: [] };
 }
 function resetToSeed() {
  const prev = getMenu(); const next = seedMenu();
  if (!store.save(profileDocKey(), next)) { state = prev; return prev; }
  state = next;
  if (JSON.stringify(prev) !== JSON.stringify(state)) recordRevision(prev, state, 'Reset to demo'); notify(); return state;
 }
 function itemsById() {
  const map = {}; for (const item of getMenu().items) map[item.id] = item; return map;
 }
 function categoriesSorted() {
  return getMenu().categories.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
 }
 function allergensInMenu() {
  const seen = new Set(); for (const item of getMenu().items) {
   for (const a of item.allergens || []) if (ALLERGENS.indexOf(a) !== -1) seen.add(a);
  }
  return ALLERGENS.filter((a) => seen.has(a));
 }
 function exportJSON() {
  const menu = getMenu(); return JSON.stringify({
   schemaVersion: SCHEMA_VERSION, profileName: activeProfile().name,
   restaurant: menu.restaurant, categories: menu.categories, items: menu.items, ingredients: menu.ingredients || [], dayparts: menu.dayparts || [],
  }, null, 2);
 }
 function importJSON(text) {
  let parsed; try { parsed = JSON.parse(text); } catch (e) {
   return { ok: false, errors: ['not valid JSON: ' + e.message] };
  }
  const doc = parsed && parsed.restaurant ? parsed
   : (parsed && isPlainObject(parsed.menu) && parsed.menu.restaurant ? parsed.menu : null);
  if (!doc) return { ok: false, errors: ['expected an object with restaurant, categories and items'] };
  // The file's own schemaVersion travels into validation (bug 30): a
  // newer-schema file is refused, never silently forced to version 1.
  const result = setMenu({ schemaVersion: doc.schemaVersion, restaurant: doc.restaurant,
   categories: doc.categories, items: doc.items, ingredients: doc.ingredients, dayparts: doc.dayparts },
  { allowCurrencyChange: true });
  // The profile name travels with the file so two cafés can be moved between
  // phones without the owner retyping which one this is.
  if (result.ok && typeof doc.profileName === 'string' && doc.profileName.trim()) {
   renameProfile(activeProfile().id, doc.profileName);
  }
  return { ok: result.ok, errors: result.errors };
 }
 const api = {
  STORAGE_KEY, SCHEMA_VERSION, ALLERGENS, DIETARY, CUISINES, DAYS, getMenu, setMenu, subscribe, resetToSeed, validateMenu, exportJSON, importJSON,
  itemsById, categoriesSorted, allergensInMenu, PHOTO_MAX_BYTES, photoBytes, photoProblem, isHttpsImageUrl, offers, closures, tags,
  summarize, listRevisions, restoreRevision, REV_MAX, migrate, costs, health,
  PROFILES_KEY, profiles, activeProfile, profileDocKey, profileRevisionsKey, switchProfile,
  MAX_MINOR, MAX_STOCK, uniqueId, validateOrderCap, menuLink, mergeBranchPatch, validateBranches,
  validateBulkEdit, currencyExponent, convertCurrency, validateSettings, renameLocalized,
  createProfile, duplicateProfile, renameProfile, deleteProfile, prep,
 }; if (isNode) module.exports = api; root.MenuMenu = api;
})(typeof window !== 'undefined' ? window : globalThis);
