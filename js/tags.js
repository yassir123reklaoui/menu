// Tags: the fixed allergen and dietary vocabularies, and the normalization that
// turns an owner's typed label ("Gluten", "gluten ", "Vegan") into a key.
// Constants only: no storage, no DOM, no clock.
(function (root) {
 const ALLERGENS = ['gluten', 'nuts', 'sesame', 'dairy', 'eggs', 'fish', 'shellfish', 'soy', 'celery', 'mustard'];
 // Gluten-free is deliberately absent: it is the absence of the gluten
 // allergen, and offering both would let one dish claim both.
 const DIETARY = ['vegetarian', 'vegan', 'spicy', 'halal'];
 const FOLD = /[\u0300-\u036f]/g;
 function normalize(text) {
  return String(text === undefined || text === null ? '' : text)
   .toLowerCase().normalize('NFD').replace(FOLD, '').replace(/\s+/g, ' ').trim();
 }
 function match(list, text) {
  const wanted = normalize(text).replace(/[_\s]+/g, '-');
  if (!wanted) return null;
  for (const key of list) if (normalize(key) === wanted) return key;
  return null;
 }
 function allergen(text) { return match(ALLERGENS, text); }
 function diet(text) { return match(DIETARY, text); }
 const api = { ALLERGENS, DIETARY, normalize, match, allergen, diet };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuTags = api;
})(typeof window !== 'undefined' ? window : globalThis);
