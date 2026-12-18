// Split: divide one logged order between 2-12 people, exactly, in integer
// minor units. Two modes:
//   equal  - the total by head count; the remainder goes to the first people
//            (100.00 by 3 -> 33.34, 33.33, 33.33), never lost or invented.
//   lines  - each guest picks the lines they had; whatever the order carries
//            beyond its lines (tax, service, delivery, a discount) is shared
//            equally by the people who took part, with the same deterministic
//            remainder rule.
// "Extras" are a RESIDUAL (totalMinor - sum of lineMinor), so the shares
// always add up to the total the guest was charged, whatever tax or discount
// shape the order record has.
//
// This module only does arithmetic and text: no payment is taken, no claim is
// made that anyone paid, and the summary says the split stays on the device.
// Minor units are the currency's smallest unit; formatting is the caller's
// (money.formatMoney knows the exponent: 0 for JPY, 2 for MAD, 3 for KWD).
(function (root) {
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 const PEOPLE_MIN = 2, PEOPLE_MAX = 12;
 const refuse = (reason, extra) => ({ ok: false, reason, ...(extra || {}) });
 function peopleCount(value) {
  return Number.isInteger(value) && value >= PEOPLE_MIN && value <= PEOPLE_MAX ? value : null;
 }
 // Hand out `amount` (may be negative) over `people` shares: base for
 // everyone, then one minor unit each to the first |remainder| people, in
 // person order, carrying the sign. The sum is exactly `amount`.
 function spread(amount, people) {
  const base = amount < 0 ? -Math.floor(-amount / people) : Math.floor(amount / people);
  const remainder = amount - base * people;
  const step = remainder < 0 ? -1 : 1;
  const shares = [];
  for (let i = 0; i < people; i += 1) shares.push(base + (i < Math.abs(remainder) ? step : 0));
  return shares;
 }
 // equalShares(totalMinor, people) -> { ok, mode, people, totalMinor,
 //   shares: [{ person, minor }] } or { ok:false, reason }
 // Reasons: total-invalid, people-range.
 function equalShares(totalMinor, people) {
  if (!Number.isInteger(totalMinor) || totalMinor < 0) return refuse('total-invalid');
  const n = peopleCount(people);
  if (n === null) return refuse('people-range');
  const parts = spread(totalMinor, n);
  return {
   ok: true, mode: 'equal', people: n, totalMinor,
   shares: parts.map((minor, index) => ({ person: index + 1, minor })),
  };
 }
 // The order's lines and the residual the total carries beyond them.
 function orderParts(order) {
  const o = object(order) || {};
  const lines = list(o.lines).map((line, index) => {
   const qty = Number.isInteger(line && line.qty) ? line.qty : 0;
   const unitMinor = Number.isInteger(line && line.unitMinor) ? line.unitMinor : 0;
   const lineMinor = Number.isInteger(line && line.lineMinor) ? line.lineMinor : unitMinor * qty;
   return { index, name: String((line && line.name) || ''), qty, lineMinor };
  });
  const totalMinor = Number.isInteger(o.totalMinor) ? o.totalMinor : 0;
  const linesTotal = lines.reduce((sum, line) => sum + line.lineMinor, 0);
  return { lines, totalMinor, extrasMinor: totalMinor - linesTotal, currency: o.currency || '' };
 }
 // lineShares(order, { assignments, people? }) -> { ok, mode:'lines', people,
 //   totalMinor, extrasMinor, shares:[{person, minor, lines:[index]}],
 //   unassigned? }
 // assignments is { lineIndex: person } or [{ lineIndex, person }]. Every line
 // must belong to somebody: an unassigned line is a refusal, never silently
 // dropped. People are numbered 1..people (people defaults to the highest
 // number assigned).
 function lineShares(order, opts) {
  const given = opts || {};
  const parts = orderParts(order);
  if (parts.totalMinor < 0) return refuse('total-invalid');
  const map = new Map();
  if (Array.isArray(given.assignments)) {
   for (const entry of given.assignments) {
    if (object(entry)) map.set(Number(entry.lineIndex), Number(entry.person));
   }
  } else if (object(given.assignments)) {
   for (const key of Object.keys(given.assignments)) map.set(Number(key), Number(given.assignments[key]));
  }
  const unassigned = [];
  const byPerson = new Map();
  for (const line of parts.lines) {
   const person = map.get(line.index);
   if (!Number.isInteger(person) || person < 1) { unassigned.push(line.index); continue; }
   if (!byPerson.has(person)) byPerson.set(person, { person, minor: 0, lines: [] });
   const entry = byPerson.get(person);
   entry.minor += line.lineMinor;
   entry.lines.push(line.index);
  }
  if (unassigned.length) return refuse('lines-unassigned', { unassigned });
  const people = peopleCount(given.people) || (byPerson.size ? Math.max(...byPerson.keys()) : 0);
  if (peopleCount(people) === null) return refuse('people-range');
  for (const person of byPerson.keys()) {
   if (person > people) return refuse('people-range');
  }
  const shares = [];
  for (let person = 1; person <= people; person += 1) {
   const entry = byPerson.get(person) || { person, minor: 0, lines: [] };
   shares.push({ person, minor: entry.minor, lines: entry.lines });
  }
  const extras = spread(parts.extrasMinor, people);
  shares.forEach((share, index) => { share.minor += extras[index]; });
  return {
   ok: true, mode: 'lines', people, totalMinor: parts.totalMinor,
   extrasMinor: parts.extrasMinor, shares,
  };
 }
 // splitOrder(order, { mode, people, assignments }) -> equal over the order's
 // total, or line shares. Anything else is refused with a reason.
 function splitOrder(order, opts) {
  const given = opts || {};
  const parts = orderParts(order);
  if (given.mode === 'lines') return lineShares(order, given);
  return equalShares(parts.totalMinor, given.people);
 }
 // The arithmetic check the UI runs before showing anything: shares sum to
 // the total and every share is a whole minor unit.
 function reconcile(result, totalMinor) {
  if (!result || !result.ok) return { ok: false, reason: 'not-split' };
  const expected = Number.isInteger(totalMinor) ? totalMinor : result.totalMinor;
  const sum = result.shares.reduce((acc, share) => acc + share.minor, 0);
  const whole = result.shares.every((share) => Number.isInteger(share.minor));
  return { ok: sum === expected && whole, sum, expected, difference: sum - expected };
 }
 // The copyable summary. labels { title, person, total, note, lines, extras }
 // and format(minor) come from the caller so the text is localized and uses
 // the currency's own exponent.
 function summary(result, opts) {
  const given = opts || {};
  const labels = given.labels || {};
  const format = typeof given.format === 'function' ? given.format : (minor) => String(minor);
  if (!result || !result.ok) return '';
  const lines = [labels.title || 'Split the bill'];
  for (const share of result.shares) {
   const label = (labels.person || 'Person {n}').replace('{n}', String(share.person));
   const picked = result.mode === 'lines' && share.lines && share.lines.length
    ? ' (' + (labels.lines || 'lines {list}').replace('{list}', share.lines.map((i) => i + 1).join(', ')) + ')' : '';
   lines.push(label + ': ' + format(share.minor) + picked);
  }
  lines.push((labels.total || 'Total') + ': ' + format(result.totalMinor));
  if (result.mode === 'lines' && result.extrasMinor) {
   lines.push((labels.extras || 'Shared extras') + ': ' + format(result.extrasMinor));
  }
  if (labels.note) lines.push(labels.note);
  return lines.join('\n');
 }
 const api = {
  PEOPLE_MIN, PEOPLE_MAX, peopleCount, spread, equalShares, orderParts,
  lineShares, splitOrder, reconcile, summary,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuSplit = api;
})(typeof window !== 'undefined' ? window : globalThis);
