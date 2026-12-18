// Search: case-, accent- and Arabic-insensitive matching over item names and
// descriptions, in the current language with English as the fallback.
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
 function fields(item, lang) {
  const out = []; for (const field of [item && item.name, item && item.desc]) {
   if (!field) continue; if (typeof field === 'string') { out.push(field); continue; }
   if (field[lang]) out.push(field[lang]);
   if (lang !== 'en' && field.en) out.push(field.en);
  }
  return out.join(' ');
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
 const api = { normalize, fields, matches, filterItems };
 if (isNode) module.exports = api; root.MenuSearch = api;
})(typeof window !== 'undefined' ? window : globalThis);
