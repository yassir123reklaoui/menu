// Tax and currency (round 25): what a bill's tax actually is, per rate, in the
// currency's own minor unit. The menu already says whether its prices include
// tax; this module answers the two questions the receipt and the close ask —
// how much of the bill is tax, and how much of it is the restaurant's.
(function (root) {
 const VERSION = 1;
 const BP = 10000; // basis points: 20% is 2000, so a rate is an integer
 const text = (v) => String(v === undefined || v === null ? '' : v).trim();
 const int = (v) => Math.round(Number(v) || 0);
 // A rate applies to the categories it names, or to everything when it names
 // none. Rates are kept as basis points so 7.5% is 750, not 0.075.
 function cleanRates(list) {
  const rows = Array.isArray(list) ? list : [];
  return rows.filter(Boolean).slice(0, 20).map((row, i) => ({
   id: text(row.id) || 'rate-' + (i + 1),
   name: text(row.name).slice(0, 40) || 'Tax ' + (i + 1),
   rateBp: Math.max(0, Math.min(BP, int(row.rateBp))),
   categoryIds: Array.isArray(row.categoryIds) ? row.categoryIds.map(text).filter(Boolean) : [],
   inclusive: row.inclusive === true,
  }));
 }
 // The rate a line falls under: the first rate naming its category, else the
 // first rate that names no category. A line with no matching rate is untaxed,
 // and the result says so rather than guessing a rate.
 function rateFor(rates, line) {
  const rows = cleanRates(rates);
  const categoryId = text(line && line.categoryId);
  const named = rows.find((row) => categoryId && row.categoryIds.includes(categoryId));
  if (named) return named;
  return rows.find((row) => !row.categoryIds.length) || null;
 }
 // Tax on one amount. Exclusive: tax = base * rate. Inclusive: the amount
 // already contains the tax, so the net is amount / (1 + rate) and the tax is
 // the difference — both rounded to the minor unit, half up, once.
 function taxOn(amountMinor, rateBp, inclusive) {
  const amount = Math.max(0, int(amountMinor)), rate = Math.max(0, Math.min(BP, int(rateBp)));
  if (!rate) return { netMinor: amount, taxMinor: 0, grossMinor: amount };
  if (inclusive) {
   const netMinor = Math.round((amount * BP) / (BP + rate));
   return { netMinor, taxMinor: amount - netMinor, grossMinor: amount };
  }
  const taxMinor = Math.round((amount * rate) / BP);
  return { netMinor: amount, taxMinor, grossMinor: amount + taxMinor };
 }
 // A whole bill: every line, grouped by the rate it falls under, with the
 // untaxed lines kept as their own group so the receipt can show them.
 function compute(lines, opts) {
  const o = opts || {}, rates = cleanRates(o.rates);
  const rows = Array.isArray(lines) ? lines : [];
  const groups = new Map();
  let netMinor = 0, taxMinor = 0, grossMinor = 0, untaxedMinor = 0;
  for (const line of rows) {
   const amount = Math.max(0, int(line && (line.lineMinor !== undefined ? line.lineMinor : (line.unitMinor || 0) * (line.qty || 1))));
   const rate = rateFor(rates, line);
   const inclusive = rate ? rate.inclusive : o.pricesIncludeTax === true;
   const result = rate ? taxOn(amount, rate.rateBp, inclusive) : { netMinor: amount, taxMinor: 0, grossMinor: amount };
   netMinor += result.netMinor; taxMinor += result.taxMinor; grossMinor += result.grossMinor;
   if (!rate) { untaxedMinor += result.netMinor; continue; }
   const key = rate.id;
   const group = groups.get(key) || { id: rate.id, name: rate.name, rateBp: rate.rateBp, inclusive: rate.inclusive, netMinor: 0, taxMinor: 0, grossMinor: 0 };
   group.netMinor += result.netMinor; group.taxMinor += result.taxMinor; group.grossMinor += result.grossMinor;
   groups.set(key, group);
  }
  return { netMinor, taxMinor, grossMinor, untaxedMinor,
   byRate: [...groups.values()].sort((a, b) => b.taxMinor - a.taxMinor) };
 }
 // The figure a receipt prints: "VAT 20% · 12.00", from the same arithmetic.
 function receiptLines(result, currency) {
  const rows = Array.isArray(result && result.byRate) ? result.byRate : [];
  return rows.filter((row) => row.taxMinor > 0).map((row) => ({
   id: row.id, label: row.name + ' ' + (row.rateBp / 100).toFixed(row.rateBp % 100 === 0 ? 0 : 2) + '%',
   taxMinor: row.taxMinor, netMinor: row.netMinor, currency: text(currency),
  }));
 }
 const api = { VERSION, BP, cleanRates, rateFor, taxOn, compute, receiptLines };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuTax = api;
})(typeof window !== 'undefined' ? window : globalThis);
