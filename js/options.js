// Options: item option groups (size, spice, ...) and their price deltas.
// Pure. A delta is an integer in minor units, added to the item price.
(function (root) {
  function groupsFor(item) {
    if (!item || !Array.isArray(item.options)) return [];
    return item.options;
  }

  function findGroup(item, groupId) {
    return groupsFor(item).find((g) => g && g.id === groupId) || null;
  }

  function findChoice(item, groupId, choiceId) {
    const group = findGroup(item, groupId);
    if (!group || !Array.isArray(group.choices)) return null;
    return group.choices.find((c) => c && c.id === choiceId) || null;
  }

  // Keep only choices that exist on the item, as a fresh object.
  function normalizeChoices(item, choices) {
    const out = {};
    if (!choices || typeof choices !== 'object') return out;
    for (const group of groupsFor(item)) {
      if (!group || !group.id) continue;
      const chosen = choices[group.id];
      if (chosen === undefined || chosen === null || chosen === '') continue;
      const choice = findChoice(item, group.id, chosen);
      if (choice) out[group.id] = choice.id;
    }
    return out;
  }

  // Defaults: first choice of a required group, nothing for optional groups.
  function defaultChoices(item) {
    const out = {};
    for (const group of groupsFor(item)) {
      if (!group || !group.id) continue;
      if (group.required && Array.isArray(group.choices) && group.choices.length) {
        const preset = group.choices.find((c) => c && c.default) || group.choices[0];
        if (preset) out[group.id] = preset.id;
      }
    }
    return out;
  }

  function deltaMinor(item, choices) {
    const picked = normalizeChoices(item, choices);
    let total = 0;
    for (const group of groupsFor(item)) {
      const choiceId = picked[group.id];
      if (!choiceId) continue;
      const choice = findChoice(item, group.id, choiceId);
      const delta = choice && Number.isInteger(choice.priceDeltaMinor) ? choice.priceDeltaMinor : 0;
      total += delta;
    }
    return total;
  }

  function unitPriceMinor(item, choices) {
    const base = item && Number.isInteger(item.priceMinor) ? item.priceMinor : 0;
    return base + deltaMinor(item, choices);
  }

  // Required groups with no choice -> the order is incomplete.
  function missingGroups(item, choices) {
    const picked = normalizeChoices(item, choices);
    return groupsFor(item)
      .filter((g) => g && g.required && Array.isArray(g.choices) && g.choices.length && !picked[g.id])
      .map((g) => g.id);
  }

  // Picked choices as [{group, choice}] so the UI can localize names.
  function selected(item, choices) {
    const picked = normalizeChoices(item, choices);
    const out = [];
    for (const group of groupsFor(item)) {
      const choiceId = picked[group.id];
      if (!choiceId) continue;
      const choice = findChoice(item, group.id, choiceId);
      if (choice) out.push({ group, choice });
    }
    return out;
  }

  const api = {
    groupsFor, findGroup, findChoice, normalizeChoices, defaultChoices,
    deltaMinor, unitPriceMinor, missingGroups, selected,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuOptions = api;
})(typeof window !== 'undefined' ? window : globalThis);
