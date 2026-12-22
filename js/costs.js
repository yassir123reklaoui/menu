// Costs: what a plate costs to make, and what is left of its price. Pure:
// no storage, no DOM, no clock. Money is integer minor units throughout.
//
// Data model (additive; older documents simply lack both fields):
//   menu.ingredients[] = { id, name: {en, ar, fr, es}, unit,
//                          unitCostMinor, perQty? }
//     unitCostMinor is the price of `perQty` units of the ingredient, in
//     integer minor units, or null when the owner has not priced it yet.
//     perQty defaults to 1, so "flour, 5000 per 1000 g" is
//     {unit: 'g', unitCostMinor: 5000, perQty: 1000} and a recipe line
//     using 200 (g) costs 200 * 5000 / 1000 = 1000. perQty is what lets a
//     bulk price be typed once instead of a fraction of a minor unit.
//   item.recipe[] = { ingredientId, qty } — qty is in the ingredient's
//     unit and may be fractional (0.5 onion, 12.5 g of saffron).
//
// Rounding, stated once: each recipe LINE is rounded half-up to a whole
// minor unit, and the plate cost is the sum of the rounded lines, so the
// lines an owner sees always add up to the total he is shown. Percentages
// (margin, food cost) are one decimal, rounded half-up on the magnitude
// (a -12.25% margin reads -12.3, not -12.2).
//
// Missing is never zero: a recipe line whose ingredient is unknown or
// unpriced (unitCostMinor null) makes the plate incomplete, its line cost
// is null, the plate cost is null, and the ingredient id is reported in
// `missing`. An empty or absent recipe is incomplete too — a dish with no
// recipe has an unknown cost, not a free one.
(function (root) {
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const EPS = 1e-9;
 // Bounds (bug 56): a plate cost is money, so it obeys the same ceiling as
 // a price; quantities are kitchen quantities, not exponents.
 const MAX_MINOR = 100000000000, MAX_QTY = 1000000, MAX_PER_QTY = 1000000000;
 // Half-up to a whole minor unit. Costs are never negative here; the sign
 // handling exists so the same helper can round a negative percentage.
 function roundHalfUp(value) {
  return value < 0 ? -Math.floor(-value + 0.5 + EPS) : Math.floor(value + 0.5 + EPS);
 }
 function pct1(part, whole) {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole === 0) return null;
  return roundHalfUp((part / whole) * 1000) / 10;
 }
 const hasText = (value) => typeof value === 'string' && value.trim() !== '';
 // A localized name needs one language filled in (menu.js's rule); a plain
 // string means English, as everywhere else in the document.
 function nameProblem(value) {
  if (typeof value === 'string') return value.trim() ? null : 'is empty';
  if (!object(value)) return 'must be a string or a {locale: text} object';
  for (const key of Object.keys(value)) {
   if (typeof value[key] !== 'string') return 'locale "' + key + '" must be text';
  }
  if (!Object.keys(value).some((key) => hasText(value[key]))) return 'must have at least one language filled in';
  return null;
 }
 // validateIngredients(list, at?) -> errors[]. Absent (undefined/null) is a
 // menu that has not started costing: valid, and empty. `at` prefixes the
 // paths so menu validation can report 'ingredients[2].unit' in place.
 function validateIngredients(ingredients, at) {
  const where = at || 'ingredients';
  if (ingredients === undefined || ingredients === null) return [];
  if (!Array.isArray(ingredients)) return [where + ': must be an array'];
  const E = [], ids = new Set();
  ingredients.forEach((ingredient, i) => {
   const here = where + '[' + i + ']';
   if (!object(ingredient)) { E.push(here + ': must be an object'); return; }
   if (!hasText(ingredient.id)) E.push(here + '.id: must be a non-empty string');
   else if (ids.has(ingredient.id)) E.push(here + '.id: duplicate ingredient id "' + ingredient.id + '"');
   else ids.add(ingredient.id);
   const problem = nameProblem(ingredient.name);
   if (problem) E.push(here + '.name: ' + problem);
   if (!hasText(ingredient.unit)) E.push(here + '.unit: must be a non-empty string such as "g", "ml" or "piece"');
   if (ingredient.unitCostMinor !== null &&
    (!Number.isSafeInteger(ingredient.unitCostMinor) || ingredient.unitCostMinor < 0 ||
     ingredient.unitCostMinor > MAX_MINOR)) {
    E.push(here + '.unitCostMinor: must be an integer, 0 or more, or null when unpriced (at most ' + MAX_MINOR + ')');
   }
   if (ingredient.perQty !== undefined &&
    (!Number.isFinite(ingredient.perQty) || ingredient.perQty <= 0 || ingredient.perQty > MAX_PER_QTY)) {
    E.push(here + '.perQty: must be a positive number (the quantity unitCostMinor buys)');
   }
  });
  return E;
 }
 // First occurrence wins when ids repeat; validateIngredients is what flags
 // the duplicate, computation only has to stay deterministic.
 function byId(ingredients) {
  const map = new Map();
  for (const ingredient of list(ingredients)) {
   if (object(ingredient) && hasText(ingredient.id) && !map.has(ingredient.id)) map.set(ingredient.id, ingredient);
  }
  return map;
 }
 // validateRecipe(recipe, ingredients, at?) -> errors[]. An absent or empty
 // recipe is valid (the dish is simply not costed yet). A line naming an
 // ingredient that is not in the list is an error here, and `missing` in
 // plateCost, so a deleted ingredient can never silently cost nothing.
 function validateRecipe(recipe, ingredients, at) {
  const where = at || 'recipe';
  if (recipe === undefined || recipe === null) return [];
  if (!Array.isArray(recipe)) return [where + ': must be an array'];
  const known = byId(ingredients), E = [], seen = new Set();
  recipe.forEach((line, i) => {
   const here = where + '[' + i + ']';
   if (!object(line)) { E.push(here + ': must be an object'); return; }
   if (!hasText(line.ingredientId)) E.push(here + '.ingredientId: must be a non-empty string');
   else {
    if (!known.has(line.ingredientId)) E.push(here + '.ingredientId: unknown ingredient "' + line.ingredientId + '"');
    if (seen.has(line.ingredientId)) {
     E.push(here + '.ingredientId: duplicate ingredient "' + line.ingredientId + '" (merge the quantities into one line)');
    }
    seen.add(line.ingredientId);
   }
   if (!Number.isFinite(line.qty) || line.qty <= 0 || line.qty > MAX_QTY) E.push(here + '.qty: must be a positive number up to ' + MAX_QTY);
  });
  return E;
 }
 const priced = (ingredient) => !!ingredient &&
  Number.isSafeInteger(ingredient.unitCostMinor) && ingredient.unitCostMinor >= 0 &&
  ingredient.unitCostMinor <= MAX_MINOR &&
  (ingredient.perQty === undefined ||
   (Number.isFinite(ingredient.perQty) && ingredient.perQty > 0 && ingredient.perQty <= MAX_PER_QTY));
 // plateCost(item, ingredients) -> {complete, costMinor, missing, lines}
 // lines keep recipe order: {ingredientId, qty, costMinor}, costMinor null
 // on a line that cannot be costed. missing lists each blocking ingredient
 // id once, in recipe order (unknown, unpriced, or an unusable quantity).
 function plateCost(item, ingredients) {
  const recipe = list(item && item.recipe), known = byId(ingredients);
  const lines = [], missing = [];
  let total = 0, overflow = false;
  for (const line of recipe) {
   const id = object(line) && hasText(line.ingredientId) ? line.ingredientId : null;
   const qty = object(line) ? line.qty : undefined;
   const ingredient = id ? known.get(id) : undefined;
   let costMinor = null;
   if (ingredient && priced(ingredient) && Number.isFinite(qty) && qty > 0 && qty <= MAX_QTY) {
    const raw = (qty * ingredient.unitCostMinor) / (ingredient.perQty || 1);
    costMinor = Number.isFinite(raw) ? roundHalfUp(raw) : null;
    if (costMinor === null || !Number.isSafeInteger(costMinor) || costMinor > MAX_MINOR) {
     costMinor = null; overflow = true;
     if (id && missing.indexOf(id) === -1) missing.push(id);
    } else {
     total += costMinor;
     if (!Number.isSafeInteger(total) || total > MAX_MINOR) overflow = true;
    }
   } else if (id && missing.indexOf(id) === -1) missing.push(id);
   lines.push({ ingredientId: id, qty: Number.isFinite(qty) ? qty : null, costMinor });
  }
  const complete = recipe.length > 0 && missing.length === 0 && !overflow &&
   lines.every((line) => line.costMinor !== null);
  return { complete, costMinor: complete ? total : null, missing, lines, overflow };
 }
 // margin(item, ingredients) -> {complete, priceMinor, costMinor,
 //   marginMinor, marginPct, foodCostPct, missing, lines}
 // complete means the recipe is fully costed AND the price is a usable
 // integer; a free dish (price 0) still reports its margin in minor units,
 // with both percentages null rather than a division by zero.
 function margin(item, ingredients) {
  const plate = plateCost(item, ingredients);
  const priceMinor = item && Number.isSafeInteger(item.priceMinor) && item.priceMinor >= 0 &&
   item.priceMinor <= MAX_MINOR ? item.priceMinor : null;
  const complete = plate.complete && priceMinor !== null;
  const marginMinor = complete ? priceMinor - plate.costMinor : null;
  return {
   complete, priceMinor, costMinor: plate.costMinor, marginMinor,
   marginPct: complete && priceMinor > 0 ? pct1(marginMinor, priceMinor) : null,
   foodCostPct: complete && priceMinor > 0 ? pct1(plate.costMinor, priceMinor) : null,
   missing: plate.missing, lines: plate.lines,
  };
 }
 function ingredientsOf(menu, ingredients) {
  return ingredients !== undefined ? ingredients : menu && menu.ingredients;
 }
 // foodCost(menu, ingredients?) -> {pct, completeCount, incompleteCount,
 //   totalPriceMinor, totalCostMinor}
 // The menu's overall food-cost percentage over the dishes that can be
 // costed in full; ingredients default to menu.ingredients. Incomplete
 // dishes (no recipe, or a missing/unpriced line, or no usable price) are
 // excluded from both totals and counted, never costed as zero. pct is
 // null when nothing complete remains or the complete dishes are all free.
 function foodCost(menu, ingredients) {
  const given = ingredientsOf(menu, ingredients);
  let completeCount = 0, incompleteCount = 0, totalPriceMinor = 0, totalCostMinor = 0;
  for (const item of list(menu && menu.items)) {
   const result = margin(item, given);
   if (!result.complete) { incompleteCount += 1; continue; }
   if (!Number.isSafeInteger(totalPriceMinor + result.priceMinor) ||
    !Number.isSafeInteger(totalCostMinor + result.costMinor)) { incompleteCount += 1; continue; }
   completeCount += 1; totalPriceMinor += result.priceMinor; totalCostMinor += result.costMinor;
  }
  return {
   pct: completeCount && totalPriceMinor > 0 ? pct1(totalCostMinor, totalPriceMinor) : null,
   completeCount, incompleteCount, totalPriceMinor, totalCostMinor,
  };
 }
 // profitability(menu, ingredients, dir?) -> rows sorted by marginPct,
 // best first ('desc', the default) or worst first ('asc'); ingredients
 // may be omitted (menu.ingredients is used) and dir may be the second
 // argument. Every dish gets a row {itemId, name, complete, priceMinor,
 // costMinor, marginMinor, marginPct, foodCostPct, missing}; dishes that
 // cannot be ranked (incomplete recipe, or a free dish with no percentage)
 // sort after the ranked ones in both directions, by itemId, so the table
 // never presents an unknown margin as the best or the worst.
 function profitability(menu, ingredients, dir) {
  let given = ingredients, direction = dir;
  if (typeof ingredients === 'string') { direction = ingredients; given = undefined; }
  if (object(direction)) direction = direction.dir || direction.sort;
  const sign = direction === 'asc' || direction === 'ascending' ? 1 : -1;
  const rows = list(menu && menu.items).map((item) => {
   const result = margin(item, ingredientsOf(menu, given));
   return {
    itemId: item && item.id !== undefined ? item.id : null,
    name: item ? item.name : undefined,
    complete: result.complete, priceMinor: result.priceMinor, costMinor: result.costMinor,
    marginMinor: result.marginMinor, marginPct: result.marginPct,
    foodCostPct: result.foodCostPct, missing: result.missing,
   };
  });
  const ranked = (row) => row.complete && row.marginPct !== null;
  const byItemId = (a, b) => String(a.itemId) < String(b.itemId) ? -1
   : String(a.itemId) > String(b.itemId) ? 1 : 0;
  return rows.sort((a, b) => {
   if (ranked(a) !== ranked(b)) return ranked(a) ? -1 : 1;
   if (!ranked(a)) return byItemId(a, b);
   return sign * (a.marginPct - b.marginPct) ||
    sign * (a.marginMinor - b.marginMinor) || byItemId(a, b);
  });
 }
 const api = { validateIngredients, validateRecipe, plateCost, margin, foodCost, profitability, MAX_MINOR, MAX_QTY };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuCosts = api;
})(typeof window !== 'undefined' ? window : globalThis);
