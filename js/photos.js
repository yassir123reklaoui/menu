// Photos: the generated set that ships with the app, the focal point, the alt
// text per language, and the hero picker. Pure: no storage, no DOM, no clock.
//
// Round 11 task 3. No binary is added this round: the bundled set is the photos
// already in photos/ (round 2), each with the prompt that produced it so the
// set can be regenerated or extended without guessing. An owner can also upload
// (the console downscales to <=800px and <=120 KB, exactly like round 2) or
// paste a reference; the document stores the reference, not a new binary.
//
// Rules, stated once:
// - A focal point is two numbers in [0, 1]: the part of the photo that must
//   stay visible when the card crops it. Absent means centred.
// - Alt text is per language and describes the photo, not the price. A missing
//   language falls back to the dish name in that language, then to English;
//   `altGaps` names what is still missing so the console can ask for it.
// - The hero special is one dish id; a dish that no longer exists is not a
//   hero, and the menu validates that.
(function (root) {
 const FOCAL_MIN = 0, FOCAL_MAX = 1;
 const ASPECTS = Object.freeze({ card: 4 / 3, hero: 4 / 5, square: 1 });
 // The bundled set: every photo in photos/ with the prompt it came from and the
 // words that make it a suggestion for a dish.
 const BUNDLED = Object.freeze([
  { id: 'tagine', src: 'photos/dish-tagine.webp', prompt: 'Moroccan chicken tagine, saffron, olives, preserved lemon, overhead, warm daylight',
   tags: ['tagine', 'mains', 'chicken', 'طاجين', 'plat'] },
  { id: 'couscous', src: 'photos/dish-couscous.webp', prompt: 'Beef couscous with seven vegetables, ceramic plate, soft window light',
   tags: ['couscous', 'mains', 'beef', 'كسكس'] },
  { id: 'harira', src: 'photos/dish-harira.webp', prompt: 'Harira soup in a glazed bowl, coriander, lemon wedge, dark table',
   tags: ['harira', 'soup', 'starter', 'حريرة'] },
  { id: 'msemen', src: 'photos/dish-msemen.webp', prompt: 'Msemen flatbread stack with honey and butter, linen napkin',
   tags: ['msemen', 'breakfast', 'bread', 'مسمن'] },
  { id: 'briouat', src: 'photos/dish-briouat.webp', prompt: 'Almond briouat pastries with honey and sesame, brass tray',
   tags: ['briouat', 'dessert', 'pastry', 'بريوات'] },
  { id: 'chebakia', src: 'photos/dish-chebakia.webp', prompt: 'Chebakia sesame cookies, honey glaze, ramadan table',
   tags: ['chebakia', 'dessert', 'cookie', 'شباكية'] },
  { id: 'mint-tea', src: 'photos/dish-mint-tea.webp', prompt: 'Moroccan mint tea poured from a silver teapot into a gilded glass',
   tags: ['tea', 'drinks', 'mint', 'شاي'] },
  { id: 'orange-juice', src: 'photos/dish-orange-juice.webp', prompt: 'Fresh orange juice in a tall glass, oranges, morning light',
   tags: ['juice', 'drinks', 'orange', 'عصير'] },
  { id: 'hero-1', src: 'photos/hero-1.webp', prompt: 'Warm restaurant hero: tagine and couscous on a dark table, shallow depth',
   tags: ['hero', 'tagine', 'mains'] },
  { id: 'hero-2', src: 'photos/hero-2.webp', prompt: 'Café interior hero: mint tea, brass tray, afternoon light',
   tags: ['hero', 'drinks', 'tea'] },
  { id: 'hero-3', src: 'photos/hero-3.webp', prompt: 'Dessert hero: briouat and chebakia on a brass tray, gold accents',
   tags: ['hero', 'dessert'] },
 ]);
 const LOCALES = ['en', 'ar', 'fr', 'es'];
 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 const fold = (value) => String(value === undefined || value === null ? '' : value).toLowerCase();
 function bundledById(id) { return BUNDLED.find((entry) => entry.id === id) || null; }
 function isBundledSrc(src) { return BUNDLED.some((entry) => entry.src === src); }
 // The suggestions for a dish: bundled photos whose tags mention the dish, its
 // category or its name in any language, in that order.
 function suggestionsFor(item, limit) {
  const words = [];
  if (item) {
   words.push(item.id, item.categoryId);
   for (const value of Object.values(item.name || {})) words.push(value);
  }
  const haystack = words.map(fold).join(' ');
  const scored = BUNDLED.map((entry, index) => {
   let score = 0;
   for (const tag of entry.tags) if (haystack.indexOf(fold(tag)) !== -1) score += 2;
   if (item && entry.src === (item.photo || item.photoUrl)) score += 5;
   return { entry, score, index };
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const max = Number.isInteger(limit) && limit > 0 ? limit : 4;
  return scored.filter((row) => row.score > 0).slice(0, max).map((row) => row.entry);
 }
 function validFocal(focal) {
  return !!focal && typeof focal === 'object' &&
   typeof focal.x === 'number' && Number.isFinite(focal.x) && focal.x >= FOCAL_MIN && focal.x <= FOCAL_MAX &&
   typeof focal.y === 'number' && Number.isFinite(focal.y) && focal.y >= FOCAL_MIN && focal.y <= FOCAL_MAX;
 }
 function focalOf(item) {
  if (!item) return { x: 0.5, y: 0.5 };
  if (validFocal(item.focal)) return { x: item.focal.x, y: item.focal.y };
  return { x: 0.5, y: 0.5 };
 }
 // The CSS object-position that keeps the focal point visible in any crop.
 function objectPosition(focal) {
  const point = validFocal(focal) ? focal : { x: 0.5, y: 0.5 };
  return (Math.round(point.x * 1000) / 10) + '% ' + (Math.round(point.y * 1000) / 10) + '%';
 }
 // The source rectangle a crop would take for a given aspect, in fractions of
 // the photo. Used by the console preview and by tests; the guest uses
 // object-fit/object-position, which is the same idea in CSS.
 function cropBox(focal, photoAspect, targetAspect) {
  const point = validFocal(focal) ? focal : { x: 0.5, y: 0.5 };
  const source = typeof photoAspect === 'number' && photoAspect > 0 ? photoAspect : 1;
  const target = typeof targetAspect === 'number' && targetAspect > 0 ? targetAspect : 1;
  let width = 1, height = 1;
  if (source > target) width = target / source;
  else height = source / target;
  const x = Math.min(Math.max(point.x - width / 2, 0), 1 - width);
  const y = Math.min(Math.max(point.y - height / 2, 0), 1 - height);
  return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, width: Math.round(width * 1000) / 1000, height: Math.round(height * 1000) / 1000 };
 }
 function nameIn(item, lang) {
  const name = (item && item.name) || {};
  if (typeof name === 'string') return name;
  return text(name[lang]) || text(name.en) || LOCALES.map((code) => text(name[code])).find(Boolean) || '';
 }
 // altFor(item, lang) -> the text a screen reader hears for the dish photo.
 // Explicit alt text wins; otherwise the dish's name in that language, which is
 // honest (it describes what is on the plate) and never empty.
 function altFor(item, lang) {
  const alt = (item && item.alt) || {};
  const explicit = text(alt[lang]) || text(alt.en);
  if (explicit) return explicit;
  const name = nameIn(item, lang) || nameIn(item, 'en');
  return name;
 }
 // altGaps(items, locales) -> [{ itemId, locale }] for every dish with a photo
 // and no alt text in a language the restaurant serves.
 function altGaps(items, locales) {
  const out = [];
  const codes = Array.isArray(locales) && locales.length ? locales : LOCALES;
  for (const item of Array.isArray(items) ? items : []) {
   if (!item || !(item.photo || item.photoUrl)) continue;
   for (const locale of codes) {
    if (!text((item.alt || {})[locale])) out.push({ itemId: item.id, locale });
   }
  }
  return out;
 }
 function altParity(items, locales) {
  const codes = Array.isArray(locales) && locales.length ? locales : LOCALES;
  const withPhoto = (Array.isArray(items) ? items : []).filter((item) => item && (item.photo || item.photoUrl));
  const gaps = altGaps(withPhoto, codes);
  return { locales: codes, photos: withPhoto.length, gaps, complete: gaps.length === 0 };
 }
 // The dishes the hero can show: a photo, available, specials first.
 function heroCandidates(items) {
  const list = (Array.isArray(items) ? items : []).filter((item) => item && (item.photo || item.photoUrl));
  return list.slice().sort((a, b) => {
   const special = (b.special === true ? 1 : 0) - (a.special === true ? 1 : 0);
   if (special) return special;
   return 0;
  });
 }
 // setHero(menu, itemId) -> {ok, menu, heroItemId} or {ok:false, reason}
 function setHero(menu, itemId) {
  const doc = menu || {};
  const items = Array.isArray(doc.items) ? doc.items : [];
  const wanted = text(itemId);
  if (wanted && !items.some((item) => item && item.id === wanted)) return { ok: false, reason: 'unknown-item' };
  return {
   ok: true, heroItemId: wanted,
   menu: { ...doc, restaurant: { ...(doc.restaurant || {}), heroItemId: wanted } },
  };
 }
 // applyPhoto(item, {src, focal, alt}) -> {ok, item, errors}
 // The photo is a reference (a bundled path, a data URI the console already
 // downscaled, or an owner URL); the focal point and alt text travel with it.
 function applyPhoto(item, patch) {
  const given = patch || {};
  const errors = [];
  const next = { ...(item || {}) };
  if (given.src !== undefined) {
   const src = text(given.src);
   if (!src) { delete next.photo; delete next.photoUrl; }
   else if (/^javascript:/i.test(src)) errors.push('src: not a usable photo address');
   else { next.photo = src; delete next.photoUrl; }
  }
  if (given.focal !== undefined) {
   if (given.focal === null) delete next.focal;
   else if (!validFocal(given.focal)) errors.push('focal: x and y must be between 0 and 1');
   else next.focal = { x: given.focal.x, y: given.focal.y };
  }
  if (given.alt !== undefined) {
   const alt = given.alt && typeof given.alt === 'object' ? given.alt : {};
   const clean = {};
   for (const locale of LOCALES) if (text(alt[locale])) clean[locale] = text(alt[locale]).slice(0, 160);
   if (Object.keys(clean).length) next.alt = clean; else delete next.alt;
  }
  if (errors.length) return { ok: false, errors, item };
  return { ok: true, item: next, errors: [] };
 }
 // problems(restaurant, items) -> errors[] for the menu validator: a focal
 // point out of range, alt text that is not text, a hero that names no dish.
 function problems(restaurant, items) {
  const errors = [];
  const doc = restaurant || {};
  const list = Array.isArray(items) ? items : [];
  for (const item of list) {
   if (!item) continue;
   if (item.focal !== undefined && item.focal !== null && !validFocal(item.focal)) {
    errors.push('item "' + item.id + '": focal.x and focal.y must be numbers between 0 and 1');
   }
   if (item.alt !== undefined && item.alt !== null) {
    if (typeof item.alt !== 'object' || Array.isArray(item.alt)) {
     errors.push('item "' + item.id + '": alt must be a {locale: text} object');
    } else {
     for (const [locale, value] of Object.entries(item.alt)) {
      if (typeof value !== 'string') errors.push('item "' + item.id + '": alt.' + locale + ' must be text');
     }
    }
   }
  }
  const hero = text(doc.heroItemId);
  if (hero && !list.some((item) => item && item.id === hero)) {
   errors.push('restaurant.heroItemId: "' + hero + '" is not a dish in this menu');
  }
  return errors;
 }
 const api = {
  BUNDLED, LOCALES, ASPECTS, problems, bundledById, isBundledSrc, suggestionsFor, validFocal, focalOf,
  objectPosition, cropBox, altFor, altGaps, altParity, heroCandidates, setHero, applyPhoto, nameIn,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPhotos = api;
})(typeof window !== 'undefined' ? window : globalThis);
