// Filters: the five guest filters composed in one place — search, allergens,
// dietary tags, favourites and the category chip. Pure, so the composition and
// the hidden count are testable without a DOM.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const search = isNode ? require('./search.js') : root.MenuSearch;
 const favourites = isNode ? require('./favourites.js') : root.MenuFavourites;
 function list(value) {
  if (value instanceof Set) return [...value];
  return Array.isArray(value) ? value : [];
 }
 function state(input) {
  const given = input || {};
  const category = typeof given.category === 'string' ? given.category : '';
  return {
   query: typeof given.query === 'string' ? given.query : '',
   lang: given.lang || 'en',
   allergens: new Set(list(given.allergens)),
   diet: new Set(list(given.diet)),
   favourites: list(given.favourites),
   category,
   favOnly: category === '__fav',
  };
 }
 // An allergen filter is an exclusion: a selected allergen hides the dish.
 function passesAllergens(item, allergens) {
  if (!allergens || !allergens.size) return true;
  return !(item.allergens || []).some((allergen) => allergens.has(allergen));
 }
 // Dietary tags are an inclusion: every selected tag must be on the dish.
 function passesDiet(item, diet) {
  if (!diet || !diet.size) return true;
  const tags = item.diet || [];
  return [...diet].every((tag) => tags.indexOf(tag) !== -1);
 }
 function inScope(item, current) {
  if (current.favOnly) return favourites.has(current.favourites, item.id);
  return !current.category || item.categoryId === current.category;
 }
 function fails(item, current, matched) {
  return !passesAllergens(item, current.allergens) || !passesDiet(item, current.diet) ||
   (matched ? !matched.has(item.id) : false);
 }
 // {categories: [{category, items}], shownCount, hiddenCount, scopeCount}
 function select(menu, input) {
  const current = state(input);
  const items = menu && Array.isArray(menu.items) ? menu.items : [];
  const categories = menu && Array.isArray(menu.categories)
   ? menu.categories.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)) : [];
  const matched = new Set(search.filterItems(items, current.query, current.lang).map((item) => item.id));
  const scope = items.filter((item) => inScope(item, current));
  const hiddenCount = scope.filter((item) => fails(item, current, matched)).length;
  const sections = [];
  let shownCount = 0;
  for (const category of categories) {
   if (current.category && !current.favOnly && category.id !== current.category) continue;
   const visible = items.filter((item) => item.categoryId === category.id && inScope(item, current) &&
    !fails(item, current, matched));
   if (!visible.length) continue;
   shownCount += visible.length;
   sections.push({ category, items: visible });
  }
  return { sections, shownCount, hiddenCount, scopeCount: scope.length, state: current };
 }
 const api = { state, passesAllergens, passesDiet, inScope, fails, select };
 if (isNode) module.exports = api; root.MenuFilters = api;
})(typeof window !== 'undefined' ? window : globalThis);
