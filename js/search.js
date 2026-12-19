// Search: case-, accent- and Arabic-insensitive matching over item names and
// descriptions, across every language the menu carries, plus the categories
// themselves. Round 22: a guest typing "tagine" in the Arabic UI, or "طاجين"
// in the English one, finds the same dish, and a query that names a category
// offers that category as a hit rather than only its dishes.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const MARKS = /[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, AR_DIGITS = /[\u0660-\u0669\u06f0-\u06f9]/g;
 const AR_FOLD = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه', 'ؤ': 'و', 'ئ': 'ي' };
 function normalize(text) {
  let s = String(text === undefined || text === null ? '' : text).toLowerCase();
  s = s.replace(AR_DIGITS, (d) => String(d.charCodeAt(0) & 15));
  try { s = s.normalize('NFD'); } catch (e) { /* old engine: fold what we can */ }
  return s.replace(MARKS, '').replace(/[أإآٱىةؤئ]/g, (c) => AR_FOLD[c]).replace(/\s+/g, ' ').trim();
 }
 const LOCALES = ['en', 'ar', 'fr', 'es'];
 // Every localized value of a field, in every language: a search box that only
 // understands the current language loses a guest who types the dish's other name.
 function allText(field) {
  if (!field) return [];
  if (typeof field === 'string') return [field];
  const out = [];
  for (const code of LOCALES) if (field[code]) out.push(field[code]);
  for (const code of Object.keys(field)) if (!LOCALES.includes(code) && typeof field[code] === 'string') out.push(field[code]);
  return out;
 }
 function fields(item, lang) {
  const out = allText(item && item.name).concat(allText(item && item.desc));
  if (lang && item && item.name && item.name[lang]) out.unshift(item.name[lang]);
  return out.join(' ');
 }
 // A category is a search hit too: "drinks" should offer Drinks, not only the
 // drinks that happen to say so in their description.
 function categoryMatches(category, query) {
  const terms = normalize(query).split(' ').filter(Boolean);
  if (!terms.length) return false;
  const hay = normalize(allText(category && category.name).join(' '));
  return terms.every((term) => hay.indexOf(term) !== -1);
 }
 function filterCategories(categories, query) {
  const list = Array.isArray(categories) ? categories : [];
  if (!normalize(query)) return [];
  return list.filter((category) => categoryMatches(category, query));
 }
 // Ordering: a name that starts with the query beats a name that contains it,
 // and a name beats a description.
 function rank(item, query, lang) {
  const terms = normalize(query).split(' ').filter(Boolean);
  if (!terms.length) return 0;
  const name = normalize(allText(item && item.name).join(' '));
  const desc = normalize(allText(item && item.desc).join(' '));
  let score = 0;
  for (const term of terms) {
   if (name === term) score += 100;
   else if (name.startsWith(term)) score += 40;
   else if (name.indexOf(term) !== -1) score += 20;
   else if (desc.indexOf(term) !== -1) score += 5;
  }
  if (lang && item && item.name && item.name[lang] && normalize(item.name[lang]).indexOf(terms[0]) !== -1) score += 2;
  return score;
 }
 function search(items, categories, query, lang) {
  // No query is no search: the caller keeps its own list, and this answers with
  // nothing rather than with everything.
  if (!normalize(query)) return { items: [], categories: [], query: String(query || '') };
  const matched = filterItems(items, query, lang);
  const ordered = matched.slice().sort((a, b) => rank(b, query, lang) - rank(a, query, lang));
  return { items: ordered, categories: filterCategories(categories, query), query: String(query || '') };
 }
 function matches(item, query, lang) {
  const terms = normalize(query).split(' ').filter(Boolean);
  if (!terms.length) return true;
  const hay = normalize(fields(item, lang || 'en'));
  return terms.every((term) => hay.indexOf(term) !== -1);
 }
 function filterItems(items, query, lang) {
  const list = Array.isArray(items) ? items : [];
  if (!normalize(query)) return list.slice();
  return list.filter((item) => matches(item, query, lang));
 }
 const api = { normalize, fields, matches, filterItems, allText, categoryMatches, filterCategories, rank, search };
 if (isNode) module.exports = api; root.MenuSearch = api;
})(typeof window !== 'undefined' ? window : globalThis);
