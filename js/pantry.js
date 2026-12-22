// Pantry: what to buy tomorrow. Round 8's costs.js answers "what does this
// plate cost"; this module answers "how much of each ingredient do I need,
// what is already on the shelf, and what do I buy".
//
// Stock lives on the ingredient (all optional, all additive):
//   ingredient.onHand        number >= 0, in the purchase unit
//   ingredient.reorderLevel  number >= 0, in the purchase unit
//   ingredient.supplier      one-line label the list groups by
// Recipe quantities are already in the ingredient's purchase unit (costs.js),
// so required quantity is a plain sum: recipe.qty * covers(dish).
//
// The buy rule, stated once:
//   shortfall = required - onHand
//   shortfall > 0                 -> buy the shortfall (reason 'shortfall')
//   shortfall <= 0 and onHand < reorderLevel
//                                 -> top up to the reorder level ('reorder')
//   otherwise                     -> nothing to buy
// Quantities round UP to a hundredth of the purchase unit (0.01 g is not a
// purchase; 1.5 kg is), so a list never under-buys. Money is integer minor
// units: each row costs round-half-up(buy * unitCostMinor / perQty), the same
// rule costs.js uses for a recipe line.
//
// Missing is never zero: an unpriced ingredient keeps its quantity and gets
// costMinor null + 'unpriced'; an ingredient nobody has counted gets its
// quantity and 'stock-missing' (onHand is read as 0 but the row says so).
// Pure: no storage, no DOM, no clock (orders and nowMs arrive as arguments).
(function (root) {
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const EPS = 1e-9;
 const roundHalfUp = (value) => Math.floor(value + 0.5 + EPS);
 const hasText = (value) => typeof value === 'string' && value.trim() !== '';
 const qty2 = (value) => Math.ceil(value * 100 - EPS) / 100;
 const num = (value) => (Number.isFinite(value) ? value : null);
 function dayKey(ms, tz) {
  try {
   const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
   const map = {};
   for (const part of parts) map[part.type] = part.value;
   return map.year + '-' + map.month + '-' + map.day;
  } catch (e) { return new Date(ms).toISOString().slice(0, 10); }
 }
 function shiftKey(key, delta) {
  const parts = key.split('-').map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + delta));
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
 }
 // validateStock(ingredients, at?) -> errors[]. Absent stock is valid: an
 // owner who has not counted anything yet simply gets a list flagged as
 // uncounted. A present value must be a number of units, never a string.
 function validateStock(ingredients, at) {
  const where = at || 'ingredients';
  if (ingredients === undefined || ingredients === null) return [];
  if (!Array.isArray(ingredients)) return [where + ': must be an array'];
  const E = [];
  ingredients.forEach((ingredient, i) => {
   const here = where + '[' + i + ']';
   if (!object(ingredient)) { E.push(here + ': must be an object'); return; }
   for (const field of ['onHand', 'reorderLevel']) {
    const value = ingredient[field];
    if (value === undefined || value === null) continue;
    if (!Number.isFinite(value) || value < 0) {
     E.push(here + '.' + field + ': must be a number, 0 or more (in the purchase unit)');
    }
   }
   if (ingredient.supplier !== undefined && ingredient.supplier !== null &&
    (typeof ingredient.supplier !== 'string' || Array.from(ingredient.supplier).length > 40)) {
    E.push(here + '.supplier: must be one line of text, 40 characters or fewer');
   }
  });
  return E;
 }
 // Units sold per dish over the last `days` local days: the "recent order
 // volume" the owner can use instead of guessing covers. Orders are the log
 // records (js/orders.js); a line's qty counts once per order.
 function volumeFromOrders(orders, opts) {
  const given = opts || {};
  const days = Number.isInteger(given.days) && given.days > 0 ? given.days : 7;
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const tz = given.tz || given.timezone || 'UTC';
  const today = dayKey(nowMs, tz);
  const window = new Set();
  for (let i = 0; i < days; i += 1) window.add(shiftKey(today, -i));
  const counts = new Map();
  for (const order of list(orders)) {
   if (!object(order) || !Number.isFinite(order.atMs)) continue;
   if (!window.has(dayKey(order.atMs, tz))) continue;
   for (const line of list(order.lines)) {
    if (!object(line) || !hasText(line.itemId)) continue;
    const qty = Number.isInteger(line.qty) && line.qty > 0 ? line.qty : 0;
    if (!qty) continue;
    counts.set(line.itemId, (counts.get(line.itemId) || 0) + qty);
   }
  }
  return counts;
 }
 // requirements(menu, opts) -> { source, covers, counts: Map(itemId->covers),
 //   byIngredient: Map(ingredientId->qty), unknown: [itemId] }
 // opts: { covers } uniform covers per dish, or { byItem: {itemId: n} }, or
 // { orders, days, nowMs, tz } to use recent volume. A dish with no recipe
 // contributes nothing; a recipe line naming an unknown ingredient still
 // contributes its quantity and the id is reported in `unknown`.
 function requirements(menu, opts) {
  const given = opts || {};
  const items = list(menu && menu.items).filter(object);
  const counts = new Map();
  let source = 'covers', covers = 0;
  if (object(given.byItem)) {
   source = 'byItem';
   for (const id of Object.keys(given.byItem)) {
    const n = given.byItem[id];
    if (Number.isFinite(n) && n > 0) counts.set(id, n);
   }
  } else if (Array.isArray(given.orders)) {
   source = 'orders';
   for (const [id, n] of volumeFromOrders(given.orders, given)) counts.set(id, n);
  } else {
   covers = Number.isFinite(given.covers) && given.covers >= 0 ? given.covers : 0;
   for (const item of items) if (hasText(item.id)) counts.set(item.id, covers);
  }
  const byIngredient = new Map(), unknown = [];
  for (const item of items) {
   const n = counts.get(item.id);
   if (!Number.isFinite(n) || n <= 0) continue;
   for (const line of list(item.recipe)) {
    if (!object(line) || !hasText(line.ingredientId)) continue;
    if (!Number.isFinite(line.qty) || line.qty <= 0) continue;
    const add = line.qty * n;
    byIngredient.set(line.ingredientId, (byIngredient.get(line.ingredientId) || 0) + add);
    if (unknown.indexOf(line.ingredientId) === -1 &&
     !list(menu && menu.ingredients).some((ing) => object(ing) && ing.id === line.ingredientId)) {
     unknown.push(line.ingredientId);
    }
   }
  }
  return { source, covers, counts, byIngredient, unknown };
 }
 function costOf(buyQty, ingredient) {
  if (!object(ingredient)) return null;
  if (!Number.isInteger(ingredient.unitCostMinor) || ingredient.unitCostMinor < 0) return null;
  const perQty = Number.isFinite(ingredient.perQty) && ingredient.perQty > 0 ? ingredient.perQty : 1;
  return roundHalfUp((buyQty * ingredient.unitCostMinor) / perQty);
 }
 function rowFor(ingredient, required) {
  const onHandKnown = Number.isFinite(ingredient.onHand);
  const onHand = onHandKnown ? ingredient.onHand : 0;
  const reorderLevel = Number.isFinite(ingredient.reorderLevel) ? ingredient.reorderLevel : 0;
  const shortfall = required - onHand;
  let buyQty = 0, reason = 'none';
  if (shortfall > 0) { buyQty = qty2(shortfall); reason = 'shortfall'; }
  else if (onHand < reorderLevel) { buyQty = qty2(reorderLevel - onHand); reason = 'reorder'; }
  const problems = [];
  if (!onHandKnown) problems.push('stock-missing');
  const costMinor = costOf(buyQty, ingredient);
  if (costMinor === null) problems.push('unpriced');
  const perQty = Number.isFinite(ingredient.perQty) && ingredient.perQty > 0 ? ingredient.perQty : 1;
  return {
   ingredientId: ingredient.id, name: ingredient.name, unit: ingredient.unit || '',
   supplier: hasText(ingredient.supplier) ? ingredient.supplier.trim() : '',
   required: Math.round(required * 1000) / 1000, onHand, onHandKnown, reorderLevel,
   buyQty, suggestedQty: buyQty, reason,
   unitCostMinor: Number.isInteger(ingredient.unitCostMinor) ? ingredient.unitCostMinor : null,
   perQty, costMinor, complete: costMinor !== null && onHandKnown && !(buyQty > 0 && reason === 'none'),
   problems, adjusted: false,
  };
 }
 // purchaseList(menu, opts) -> { rows, groups, totals, requirements, unknown }
 // One row per ingredient that needs buying or is in a recipe; an ingredient
 // with nothing needed and stock above its reorder level is left out (the
 // list is a shopping list, not an inventory dump).
 function purchaseList(menu, opts) {
  const req = requirements(menu, opts);
  const ingredients = list(menu && menu.ingredients).filter(object);
  const rows = [];
  for (const ingredient of ingredients) {
   if (!hasText(ingredient.id)) continue;
   const required = req.byIngredient.get(ingredient.id) || 0;
   const row = rowFor(ingredient, required);
   // A dish that needs nothing and has stock above its reorder level is not
   // a shopping-list line; everything else is, including "already enough".
   if (row.buyQty <= 0 && required <= 0 && row.onHand >= row.reorderLevel) continue;
   rows.push(row);
  }
  const totals = { estimatedMinor: 0, pricedCount: 0, incompleteCount: 0, rowCount: rows.length };
  for (const row of rows) {
   if (row.costMinor === null) totals.incompleteCount += 1;
   else { totals.estimatedMinor += row.costMinor; totals.pricedCount += 1; }
  }
  return { rows, groups: groupRows(rows), totals, requirements: req, unknown: req.unknown };
 }
 // Group by supplier, '' (unsorted) last, suppliers alphabetical, rows in
 // ingredient-id order so the list is stable between renders.
 function groupRows(rows) {
  const map = new Map();
  for (const row of list(rows)) {
   const key = row.supplier || '';
   if (!map.has(key)) map.set(key, []);
   map.get(key).push(row);
  }
  const groups = [...map.entries()].map(([supplier, groupRowsList]) => {
   const sorted = groupRowsList.slice().sort((a, b) => String(a.ingredientId) < String(b.ingredientId) ? -1 : 1);
   return {
    supplier, rows: sorted,
    totalMinor: sorted.reduce((sum, row) => sum + (row.costMinor || 0), 0),
    incompleteCount: sorted.filter((row) => row.costMinor === null).length,
   };
  });
  return groups.sort((a, b) => (a.supplier === '' ? 1 : 0) - (b.supplier === '' ? 1 : 0) ||
   a.supplier.localeCompare(b.supplier));
 }
 // Adjust quantities for this run without touching the ingredient's stock:
 // overrides is {ingredientId: qty} (or [{ingredientId, qty}]). Returns NEW
 // rows; the suggested quantity stays on `suggestedQty`.
 function adjust(rows, overrides) {
  const map = new Map();
  if (Array.isArray(overrides)) {
   for (const entry of overrides) if (object(entry)) map.set(entry.ingredientId, entry.qty);
  } else if (object(overrides)) {
   for (const id of Object.keys(overrides)) map.set(id, overrides[id]);
  }
  return list(rows).map((row) => {
   if (!map.has(row.ingredientId)) return { ...row };
   const value = map.get(row.ingredientId);
   const buyQty = Number.isFinite(value) && value >= 0 ? qty2(value) : 0;
   const problems = row.problems.filter((p) => p !== 'unpriced');
   const costMinor = row.unitCostMinor === null ? null : costOf(buyQty, {
    unitCostMinor: row.unitCostMinor, perQty: row.perQty,
   });
   if (costMinor === null) problems.push('unpriced');
   return { ...row, buyQty, costMinor, adjusted: true, problems, complete: costMinor !== null && row.onHandKnown };
  });
 }
 function csvCell(value) {
  let s = String(value === undefined || value === null ? '' : value);
  // Formula injection (bug 46): owner-typed supplier/ingredient/unit text
  // starting with = + - @ (even after blanks a spreadsheet trims) would run
  // as a formula when the export is opened; a leading apostrophe keeps it
  // text. A plain number, negative included, is not a formula and stays one.
  if (/^[ \t\r]*[=+\-@]/.test(s) && !/^[ \t\r]*[+-]?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
 }
 function toCSV(rows) {
  const head = ['supplier', 'ingredient', 'unit', 'required', 'on hand', 'reorder', 'buy', 'cost', 'note'];
  const lines = [head.join(',')];
  for (const row of list(rows)) {
   lines.push([row.supplier, typeof row.name === 'string' ? row.name : (row.name && (row.name.en || Object.values(row.name)[0])) || row.ingredientId,
    row.unit, row.required, row.onHandKnown ? row.onHand : '', row.reorderLevel, row.buyQty,
    row.costMinor === null ? '' : row.costMinor, row.problems.join(' ')].map(csvCell).join(','));
  }
  return lines.join('\n');
 }
 // A printable/copyable list. labels { title, buy, supplier, total,
//  incomplete } and format(minor) come from the caller, so the text is in the
// owner's language and currency without this module knowing either.
 function toText(rows, opts) {
  const given = opts || {};
  const labels = given.labels || {};
  const format = typeof given.format === 'function' ? given.format : (minor) => String(minor);
  const groups = groupRows(rows);
  const lines = [];
  if (labels.title) lines.push(labels.title);
  for (const group of groups) {
   lines.push('');
   lines.push(group.supplier || labels.supplier || 'Other');
   for (const row of group.rows) {
    const name = typeof row.name === 'string' ? row.name : (row.name && (row.name.en || Object.values(row.name)[0])) || row.ingredientId;
    const cost = row.costMinor === null ? (labels.incomplete || 'cost incomplete') : format(row.costMinor);
    lines.push('- ' + name + ': ' + row.buyQty + ' ' + row.unit + ' — ' + cost);
   }
  }
  const total = list(rows).reduce((sum, row) => sum + (row.costMinor || 0), 0);
  lines.push('');
  lines.push((labels.total || 'Estimated total') + ': ' + format(total));
  return lines.join('\n');
 }
 const api = {
  validateStock, volumeFromOrders, requirements, purchaseList, groupRows, adjust,
  toCSV, toText, rowFor, costOf, dayKey, shiftKey,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuPantry = api;
})(typeof window !== 'undefined' ? window : globalThis);
