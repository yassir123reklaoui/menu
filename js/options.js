// Options: item option groups (size, spice, ...) and their price deltas.
(function (root) {
 function groupsFor(item) {
  if (!item || !Array.isArray(item.options)) return []; return item.options;
 }
 function findGroup(item, groupId) {
  return groupsFor(item).find((g) => g && g.id === groupId) || null;
 }
 function findChoice(item, groupId, choiceId) {
  const group = findGroup(item, groupId); if (!group || !Array.isArray(group.choices)) return null;
  return group.choices.find((c) => c && c.id === choiceId) || null;
 }
 function normalizeChoices(item, choices) {
  const out = {}; if (!choices || typeof choices !== 'object') return out; for (const group of groupsFor(item)) {
   if (!group || !group.id) continue; const chosen = choices[group.id];
   if (chosen === undefined || chosen === null || chosen === '') continue;
   const choice = findChoice(item, group.id, chosen); if (choice) out[group.id] = choice.id;
  }
  return out;
 }
 function defaultChoices(item) {
  const out = {}; for (const group of groupsFor(item)) {
   if (!group || !group.id) continue; if (group.required && Array.isArray(group.choices) && group.choices.length) {
    const preset = group.choices.find((c) => c && c.default) || group.choices[0]; if (preset) out[group.id] = preset.id;
   }
  }
  return out;
 }
 function deltaMinor(item, choices) {
  const picked = normalizeChoices(item, choices); let total = 0; for (const group of groupsFor(item)) {
   const choiceId = picked[group.id]; if (!choiceId) continue; const choice = findChoice(item, group.id, choiceId);
   const delta = choice && Number.isInteger(choice.priceDeltaMinor) ? choice.priceDeltaMinor : 0; total += delta;
  }
  return total;
 }
 function unitPriceMinor(item, choices) {
  const base = item && Number.isInteger(item.priceMinor) ? item.priceMinor : 0;
  // A discount choice may take a dish to free, never below zero: a negative
  // unit price would let a cart total (and a WhatsApp order) go negative.
  return Math.max(0, base + deltaMinor(item, choices));
 }
 function missingGroups(item, choices) {
  const picked = normalizeChoices(item, choices); return groupsFor(item)
   .filter((g) => g && g.required && Array.isArray(g.choices) && g.choices.length && !picked[g.id])
   .map((g) => g.id);
 }
 function selected(item, choices) {
  const picked = normalizeChoices(item, choices); const out = []; for (const group of groupsFor(item)) {
   const choiceId = picked[group.id]; if (!choiceId) continue;
   const choice = findChoice(item, group.id, choiceId); if (choice) out.push({ group, choice });
  }
  return out;
 }
 const api = {
  groupsFor, findGroup, findChoice, normalizeChoices, defaultChoices, deltaMinor, unitPriceMinor, missingGroups, selected,
 }; if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuOptions = api;
})(typeof window !== 'undefined' ? window : globalThis);
