// Receiving: what actually arrived against a purchase-list run (round 10,
// task 2). pantry.js plans the buy; this module records the delivery.
//
//   receive({ ingredients, rows, received, cancelled })
//     ingredients  the menu document's ingredients (stock lives on them)
//     rows         purchase rows from pantry.purchaseList / pantry.adjust
//                  ({ ingredientId, buyQty, costMinor, unitCostMinor, perQty })
//     received     [{ ingredientId, qty, actualUnitCostMinor, perQty? }]
//                  qty is what arrived, in the purchase unit;
//                  actualUnitCostMinor is the price paid for `perQty` units
//                  (the ingredient's perQty unless the entry overrides it),
//                  integer minor units, exactly like unitCostMinor.
//     cancelled    true: the delivery did not happen, nothing changes.
//
// Rules, stated once:
// - Stock rises by what arrived: onHand += received qty. An ingredient
//   nobody had counted (no onHand) starts from 0 and the variance row says
//   the count was missing, so the new level is "received", not a guess.
// - Money is integer minor units: planned cost is the row's costMinor (or
//   buyQty priced at the planned unit cost), actual cost is
//   round-half-up(receivedQty * actualUnitCostMinor / perQty), and the
//   variance is actual - planned (positive = paid more than planned).
// - Missing is never zero: no actual price means actualCostMinor and
//   varianceMinor are null and the row is flagged 'actual-unpriced'; the
//   stock still updates, because the flour is on the shelf either way.
// - A structurally bad delivery (unknown or duplicate ingredient, negative
//   or non-numeric quantity, a fractional or negative price) is refused
//   whole: ok:false, problems named, ingredients returned unchanged. A
//   half-recorded delivery would corrupt the stock count.
// - An ingredient that was not on the purchase list can still be received
//   (planned qty 0); the variance row shows the whole cost as variance.
// Pure: no storage, no DOM, no clock. The caller commits the returned
// ingredients with `summary` as the revision summary.
(function (root) {
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const hasText = (value) => typeof value === 'string' && value.trim() !== '';
 const EPS = 1e-9;
 const roundHalfUp = (value) => Math.floor(value + 0.5 + EPS);
 // Quantities keep at most a thousandth of a purchase unit (pantry rounds
 // buys up to a hundredth; a delivery can be weighed finer than that).
 const qty3 = (value) => Math.round(value * 1000) / 1000;
 function nameOf(ingredient, row) {
  const name = (ingredient && ingredient.name) || (row && row.name);
  if (typeof name === 'string' && name.trim()) return name;
  if (object(name)) {
   const found = name.en || Object.values(name).find(hasText);
   if (found) return found;
  }
  return (ingredient && ingredient.id) || (row && row.ingredientId) || '?';
 }
 // costMinor(qty, unitCostMinor, perQty) -> integer minor or null when the
 // price is unknown. The same rule pantry.costOf and costs.js use.
 function costMinor(qty, unitCostMinor, perQty) {
  if (!Number.isFinite(qty) || qty < 0) return null;
  if (!Number.isInteger(unitCostMinor) || unitCostMinor < 0) return null;
  const per = Number.isFinite(perQty) && perQty > 0 ? perQty : 1;
  return roundHalfUp((qty * unitCostMinor) / per);
 }
 function entryQty(entry) {
  if (Number.isFinite(entry.qty)) return entry.qty;
  if (Number.isFinite(entry.receivedQty)) return entry.receivedQty;
  return null;
 }
 function entryPrice(entry) {
  if (entry.actualUnitCostMinor !== undefined) return entry.actualUnitCostMinor;
  if (entry.unitCostMinor !== undefined) return entry.unitCostMinor;
  return undefined;
 }
 // validate(ingredients, rows, received) -> problems[] of
 // { ingredientId, code } with code one of unknown-ingredient,
 // duplicate-entry, invalid-qty, invalid-price. An absent actual price is
 // NOT a problem here; it is an incomplete variance row, named there.
 function validate(ingredients, rows, received) {
  const known = new Set(list(ingredients).filter(object).map((ing) => ing.id));
  const problems = [], seen = new Set();
  for (const entry of list(received)) {
   if (!object(entry) || !hasText(entry.ingredientId)) {
    problems.push({ ingredientId: '', code: 'unknown-ingredient' });
    continue;
   }
   const id = entry.ingredientId;
   if (!known.has(id)) problems.push({ ingredientId: id, code: 'unknown-ingredient' });
   if (seen.has(id)) problems.push({ ingredientId: id, code: 'duplicate-entry' });
   seen.add(id);
   const qty = entryQty(entry);
   if (qty === null || qty < 0) problems.push({ ingredientId: id, code: 'invalid-qty' });
   const price = entryPrice(entry);
   if (price !== undefined && price !== null &&
    (!Number.isInteger(price) || price < 0)) {
    problems.push({ ingredientId: id, code: 'invalid-price' });
   }
   if (entry.perQty !== undefined &&
    (!Number.isFinite(entry.perQty) || entry.perQty <= 0)) {
    problems.push({ ingredientId: id, code: 'invalid-price' });
   }
  }
  return problems;
 }
 function summaryFor(rows) {
  const parts = list(rows)
   .filter((row) => row && row.receivedQty > 0)
   .map((row) => row.name + ' +' + row.receivedQty + (row.unit ? ' ' + row.unit : '') +
    ' (planned ' + row.plannedQty + (row.unit ? ' ' + row.unit : '') + ')');
  if (!parts.length) return 'Delivery received: nothing arrived';
  return ('Delivery received: ' + parts.join('; ')).slice(0, 240);
 }
 // receive(input) -> { ok, cancelled, ingredients, rows, variance, totals,
 //   problems, summary }
 // `rows` and `variance` are the same list (the variance rows), named both
 // ways so callers can use whichever reads better at the call site.
 function receive(input) {
  const given = object(input) || {};
  const ingredients = list(given.ingredients).filter(object);
  const unchanged = ingredients.map((ing) => ({ ...ing }));
  if (given.cancelled === true) {
   return {
    ok: true, cancelled: true, ingredients: unchanged, rows: [], variance: [],
    totals: { plannedMinor: 0, actualMinor: 0, varianceMinor: 0, incompleteCount: 0 },
    problems: [], summary: 'Delivery cancelled — nothing changed',
   };
  }
  const purchaseRows = list(given.rows || given.purchaseRows).filter(object);
  const received = list(given.received || given.entries);
  const problems = validate(ingredients, purchaseRows, received);
  if (problems.length) {
   return {
    ok: false, cancelled: false, ingredients: unchanged, rows: [], variance: [],
    totals: { plannedMinor: 0, actualMinor: 0, varianceMinor: 0, incompleteCount: 0 },
    problems, summary: 'Delivery not recorded: ' +
     problems.map((p) => (p.ingredientId || '?') + ' ' + p.code).join('; '),
   };
  }
  const rowById = new Map(purchaseRows.map((row) => [row.ingredientId, row]));
  const nextById = new Map(unchanged.map((ing) => [ing.id, ing]));
  const variance = [];
  for (const entry of received) {
   const ingredient = nextById.get(entry.ingredientId);
   const row = rowById.get(entry.ingredientId) || null;
   const receivedQty = qty3(entryQty(entry));
   const plannedQty = row && Number.isFinite(row.buyQty) ? row.buyQty : 0;
   const perQty = Number.isFinite(entry.perQty) && entry.perQty > 0 ? entry.perQty
    : (row && Number.isFinite(row.perQty) && row.perQty > 0 ? row.perQty
     : (Number.isFinite(ingredient.perQty) && ingredient.perQty > 0 ? ingredient.perQty : 1));
   const plannedUnitCostMinor = row && Number.isInteger(row.unitCostMinor) ? row.unitCostMinor
    : (Number.isInteger(ingredient.unitCostMinor) ? ingredient.unitCostMinor : null);
   const plannedCostMinor = row && Number.isInteger(row.costMinor) ? row.costMinor
    : costMinor(plannedQty, plannedUnitCostMinor, perQty);
   const price = entryPrice(entry);
   const actualUnitCostMinor = Number.isInteger(price) ? price : null;
   const actualCostMinor = costMinor(receivedQty, actualUnitCostMinor, perQty);
   const rowProblems = [];
   if (actualCostMinor === null) rowProblems.push('actual-unpriced');
   if (plannedCostMinor === null) rowProblems.push('planned-unpriced');
   const onHandKnown = Number.isFinite(ingredient.onHand);
   if (!onHandKnown) rowProblems.push('stock-missing');
   const onHandBefore = onHandKnown ? ingredient.onHand : 0;
   const onHandAfter = qty3(onHandBefore + receivedQty);
   ingredient.onHand = onHandAfter;
   variance.push({
    ingredientId: entry.ingredientId,
    name: nameOf(ingredient, row),
    unit: ingredient.unit || (row && row.unit) || '',
    supplier: hasText(ingredient.supplier) ? ingredient.supplier.trim()
     : ((row && row.supplier) || ''),
    plannedQty, receivedQty,
    shortQty: qty3(plannedQty - receivedQty),
    onHandBefore, onHandKnown, onHandAfter,
    perQty, plannedUnitCostMinor, actualUnitCostMinor,
    plannedCostMinor, actualCostMinor,
    varianceMinor: plannedCostMinor === null || actualCostMinor === null
     ? null : actualCostMinor - plannedCostMinor,
    complete: plannedCostMinor !== null && actualCostMinor !== null,
    problems: rowProblems,
   });
  }
  const totals = { plannedMinor: 0, actualMinor: 0, varianceMinor: 0, incompleteCount: 0 };
  for (const row of variance) {
   if (row.plannedCostMinor !== null) totals.plannedMinor += row.plannedCostMinor;
   if (row.actualCostMinor !== null) totals.actualMinor += row.actualCostMinor;
   if (row.varianceMinor === null) totals.incompleteCount += 1;
   else totals.varianceMinor += row.varianceMinor;
  }
  return {
   ok: true, cancelled: false, ingredients: unchanged,
   rows: variance, variance, totals, problems: [], summary: summaryFor(variance),
  };
 }
 const api = { receive, applyDelivery: receive, validate, summaryFor, costMinor };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuReceiving = api;
})(typeof window !== 'undefined' ? window : globalThis);
