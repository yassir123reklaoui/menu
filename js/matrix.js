// Matrix: the printable allergen/dietary grid, as a pure model. Columns are
// only the allergens and dietary tags some dish actually carries, in the
// canonical tags.js order; rows are every dish (unavailable included: this is
// a staff reference), grouped by category order then name. The caller passes
// localized labels in (via i18n), so this module owns no UI strings.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const tags = isNode ? require('./tags.js') : root.MenuTags;
 // Fallbacks mirror tags.js so a print page that loads this file first still
 // gets the canonical order.
 const ALLERGENS = (tags && tags.ALLERGENS) ||
  ['gluten', 'nuts', 'sesame', 'dairy', 'eggs', 'fish', 'shellfish', 'soy', 'celery', 'mustard'];
 const DIETARY = (tags && tags.DIETARY) || ['vegetarian', 'vegan', 'spicy', 'halal'];
 const list = (value) => (Array.isArray(value) ? value : []);
 function pick(localized, lang) {
  if (!localized) return '';
  if (typeof localized === 'string') return localized;
  return localized[lang] || localized.en || Object.values(localized).find((v) => v) || '';
 }
 // Canonical keys first, then any unknown key a document carries, first-seen:
 // validation rejects unknown tags, but a staff sheet must not hide one.
 function usedKeys(items, field, canonical) {
  const seen = [];
  for (const item of items) {
   for (const key of list(item && item[field])) {
    if (typeof key === 'string' && key && seen.indexOf(key) === -1) seen.push(key);
   }
  }
  return canonical.filter((key) => seen.indexOf(key) !== -1)
   .concat(seen.filter((key) => canonical.indexOf(key) === -1));
 }
 function labelFor(labels, kind, key) {
  const table = labels && (kind === 'allergen' ? labels.allergens : labels.diet);
  if (table && typeof table[key] === 'string' && table[key]) return table[key];
  const flat = labels && labels[kind + '.' + key];
  return typeof flat === 'string' && flat ? flat : key;
 }
 function build(doc, lang, labels) {
  const language = lang || 'en';
  const given = labels || {};
  const items = list(doc && doc.items).filter((item) => item && typeof item === 'object');
  const categories = list(doc && doc.categories).filter((cat) => cat && typeof cat === 'object');
  const byId = {};
  for (const category of categories) byId[category.id] = category;
  const columns = usedKeys(items, 'allergens', ALLERGENS)
   .map((key) => ({ key, kind: 'allergen', label: labelFor(given, 'allergen', key) }))
   .concat(usedKeys(items, 'diet', DIETARY)
    .map((key) => ({ key, kind: 'diet', label: labelFor(given, 'diet', key) })));
  const sortOf = (item) => {
   const category = byId[item.categoryId];
   return category && typeof category.sort === 'number' ? category.sort : Number.MAX_SAFE_INTEGER;
  };
  const rows = items.slice().sort((a, b) => {
   if (sortOf(a) !== sortOf(b)) return sortOf(a) - sortOf(b);
   const byName = pick(a.name, language).localeCompare(pick(b.name, language), language);
   if (byName !== 0) return byName;
   return String(a.id).localeCompare(String(b.id));
  }).map((item) => {
   const allergens = list(item.allergens), diet = list(item.diet);
   const category = byId[item.categoryId];
   return {
    itemId: item.id,
    name: pick(item.name, language) || item.id,
    category: category ? pick(category.name, language) || category.id : (item.categoryId || ''),
    categoryId: item.categoryId,
    cells: columns.map((column) =>
     (column.kind === 'allergen' ? allergens : diet).indexOf(column.key) !== -1),
    available: item.available !== false,
    soldOutOn: item.soldOutOn || null,
   };
  });
  return {
   restaurant: pick(doc && doc.restaurant && doc.restaurant.name, language),
   lang: language,
   dir: language === 'ar' ? 'rtl' : 'ltr',
   columns,
   rows,
   legend: columns.map((column) => ({ key: column.key, label: column.label, kind: column.kind })),
   // No columns means no legend: a menu with no allergen and no dietary tag
   // prints the dish list, not a "Legend: ● = contains" line with nothing in it.
   hasLegend: columns.length > 0,
   empty: rows.length === 0,
   labels: {
    dish: typeof given.dish === 'string' && given.dish ? given.dish : 'Dish',
    contains: typeof given.contains === 'string' && given.contains ? given.contains : 'Contains',
   },
  };
 }
 const api = { ALLERGENS, DIETARY, build };
 if (isNode) module.exports = api; root.MenuMatrix = api;
})(typeof window !== 'undefined' ? window : globalThis);
