/* Original Menu Premium icon pack — semantic category matching only.
 * Do not infer food category from an unknown ID; keep existing fallback.
 * The owner-provided category photo always has precedence in app.js. */
(function (root) {
 'use strict';
 const rules = [
  ['burger', /burger|hamburg|برغر|برجر|همبرغر|hamburgues/i],
  ['pizza', /pizza|بيتزا|pizzas/i],
  ['pasta', /pasta|pastas|spaghetti|macaroni|مكرون|باستا|pâtes|pates/i],
  ['salad', /salad|salade|ensalada|سلط[ةا]|vegetarian|végétar/i],
  ['dessert', /dessert|sweet|cake|pastr|حلويات|حلوى|gâteau|gateau|postre/i],
  ['coffee', /coffee|café|cafe|espresso|tea|boisson|قهوة|شاي|مشروب|bebida/i],
 ];
 function categoryIcon(id, name) {
  if (id === '__fav') return '';
  if (!id) return 'assets/premium-icons/all.svg';
  const key = String(id) + ' ' + String(name || '');
  const matched = rules.find((entry) => entry[1].test(key));
  return matched ? 'assets/premium-icons/' + matched[0] + '.svg' : '';
 }
 const api = Object.freeze({ categoryIcon });
 if (typeof module === 'object' && module.exports) module.exports = api;
 root.MenuPremiumAssets = api;
})(typeof window !== 'undefined' ? window : globalThis);
