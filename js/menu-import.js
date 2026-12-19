// Menu import (round 24): paste / CSV / photo-list text -> preview -> apply
// with dedupe, categories, prices and rollback. Pure; the wizard UI feeds it
// text (a photo list arrives as OCR/pasted lines, stated honestly in the UI).
(function (root) {
 const VERSION = 1;
 const text = (v) => String(v == null ? '' : v).trim();
 // Price at end of line: "Tagine 65", "Tagine - 65.50 MAD", "Tagine,65"
 function parseLine(line) {
  const raw = text(line);
  if (!raw) return null;
  const m = raw.match(/^(.*?)[\s,;:\-–—]*?(\d+(?:[.,]\d{1,2})?)\s*(?:mad|dh|dhs|eur|usd|\$|€)?$/i);
  if (!m || !text(m[1])) return { name: raw.slice(0, 80), priceMinor: null, category: '' };
  return { name: text(m[1]).replace(/[\s,;:\-–—]+$/, '').slice(0, 80),
   priceMinor: Math.round(parseFloat(m[2].replace(',', '.')) * 100), category: '' };
 }
 // Headings: "# Pizza", "## Pizza", "Pizza:" or an ALL-CAPS line set category.
 function parse(input) {
  const lines = String(input || '').split(/\r?\n/);
  const items = [], warnings = [];
  let category = '';
  for (const line of lines) {
   const raw = text(line);
   if (!raw) continue;
   const heading = raw.match(/^#{1,3}\s+(.+)$/) || raw.match(/^(.{2,40}):$/)
    || (raw === raw.toUpperCase() && /[A-Z\u0600-\u06FF]/.test(raw) && !/\d/.test(raw) ? [raw, raw] : null);
   if (heading && !/\d+(?:[.,]\d+)?\s*(?:mad|dh|\$|€)?$/i.test(raw.replace(/^#{1,3}\s+/, ''))) {
    category = text(heading[1]).slice(0, 40); continue;
   }
   // CSV: name,price[,category]
   const csv = raw.split(/[,;\t]/).map(text);
   let item = null;
   if (csv.length >= 2 && /^\d+(?:[.,]\d{1,2})?$/.test(csv[1]))
    item = { name: csv[0].slice(0, 80), priceMinor: Math.round(parseFloat(csv[1].replace(',', '.')) * 100),
     category: csv[2] ? csv[2].slice(0, 40) : category };
   else item = parseLine(raw);
   if (!item || !item.name) continue;
   if (!item.category) item.category = category;
   if (item.priceMinor == null) warnings.push({ name: item.name, reason: 'no-price' });
   items.push(item);
  }
  return { items, warnings, categories: [...new Set(items.map((i) => i.category).filter(Boolean))] };
 }
 const keyOf = (name) => text(name).toLowerCase().replace(/\s+/g, ' ');
 const LOCALES = ['en', 'ar', 'fr', 'es'];
 function localized(value, fallbackLocale) {
  if (value && typeof value === 'object') {
   const out = {};
   for (const locale of LOCALES) out[locale] = text(value[locale]);
   if (!LOCALES.some((locale) => out[locale])) out[fallbackLocale || 'en'] = '';
   return out;
  }
  const out = {};
  for (const locale of LOCALES) out[locale] = text(value);
  return out;
 }
 function namesOf(item) {
  if (!item) return [];
  if (typeof item.name === 'string') return [item.name];
  return LOCALES.map((locale) => item.name && item.name[locale]).filter(Boolean);
 }
 function categoryNames(category) { return namesOf(category); }
 function scopedKey(category, name) { return keyOf(category) + '\u0000' + keyOf(name); }
 // Preview against the existing menu. Identity is category + any localized
 // dish name: the same name in Pizza and Pasta is two dishes, and an
 // Arabic-only dish matches its Arabic import line.
 function preview(parsed, existing, categories) {
  const categoryById = new Map((Array.isArray(categories) ? categories : []).map((c) => [c.id, c]));
  const byScopedName = new Map();
  const byAnyName = new Map();
  for (const item of Array.isArray(existing) ? existing : []) {
   const category = categoryById.get(item.categoryId);
   const cats = category ? categoryNames(category) : [item.categoryName || ''];
   for (const name of namesOf(item)) {
    for (const cat of cats.length ? cats : ['']) byScopedName.set(scopedKey(cat, name), item);
    if (!byAnyName.has(keyOf(name))) byAnyName.set(keyOf(name), []);
    byAnyName.get(keyOf(name)).push(item);
   }
  }
  const seen = new Set(), rows = [];
  for (const item of parsed.items || []) {
   const key = scopedKey(item.category || '', item.name);
   if (seen.has(key)) { rows.push({ ...item, action: 'duplicate-in-file' }); continue; }
   seen.add(key);
   let found = byScopedName.get(key);
   if (!found) {
    const candidates = (byAnyName.get(keyOf(item.name)) || []).filter((candidate) =>
     !item.category || !candidate.categoryId || !categoryById.has(candidate.categoryId));
    if (candidates.length === 1) found = candidates[0];
   }
   if (!found) rows.push({ ...item, action: 'add' });
   else if (item.priceMinor != null && item.priceMinor !== found.priceMinor)
    rows.push({ ...item, action: 'price-change', id: found.id, oldPriceMinor: found.priceMinor });
   else rows.push({ ...item, action: 'unchanged', id: found.id });
  }
  return { rows, counts: rows.reduce((acc, r) => ((acc[r.action] = (acc[r.action] || 0) + 1), acc), {}),
   categories: parsed.categories || [], warnings: parsed.warnings || [] };
 }
 function slug(value, fallback) {
  const out = keyOf(value).replace(/[^a-z0-9\u0600-\u06FF]+/g, '-').replace(/^-+|-+$/g, '');
  return out || fallback;
 }
 // Apply returns real menu items (categoryId, localized names in all four
 // locales) plus the category list they belong to and a rollback snapshot.
 // Imported names start as the owner's own words in every locale rather than
 // pretending an English string is a translation; the console can edit them.
 function apply(previewRows, existing, makeId, options) {
  const opts = options || {};
  const before = (Array.isArray(existing) ? existing : []).map((i) => ({ ...i }));
  const beforeCategories = (Array.isArray(opts.categories) ? opts.categories : []).map((c) => ({ ...c }));
  const items = before.map((i) => ({ ...i }));
  const categories = beforeCategories.map((c) => ({ ...c }));
  const usedIds = new Set(items.map((i) => i.id));
  const usedCategoryIds = new Set(categories.map((c) => c.id));
  let n = 0;
  function categoryFor(name) {
   const wanted = text(name);
   let found = categories.find((c) => categoryNames(c).some((n2) => keyOf(n2) === keyOf(wanted)));
   if (found) return found;
   if (!wanted) {
    found = categories[0];
    if (found) return found;
   }
   const label = wanted || 'Imported';
   let id = slug(label, 'imported-category');
   let suffix = 2;
   while (usedCategoryIds.has(id)) id = slug(label, 'imported-category') + '-' + (suffix++);
   usedCategoryIds.add(id);
   found = { id, name: localized(label, opts.locale), sort: categories.length };
   categories.push(found);
   return found;
  }
  for (const row of previewRows || []) {
   if (row.action === 'add' && row.priceMinor != null) {
    let id = makeId ? makeId(row) : 'imported-' + slug(row.name, 'dish') + '-' + (++n);
    let suffix = 2;
    while (usedIds.has(id)) id = (makeId ? makeId(row) : 'imported-' + slug(row.name, 'dish')) + '-' + (suffix++);
    usedIds.add(id);
    const category = categoryFor(row.category || '');
    items.push({ id, name: localized(row.name, opts.locale), desc: localized('', opts.locale),
     priceMinor: row.priceMinor, categoryId: category.id, categoryName: row.category || '',
     available: true, allergens: [], diet: [], imported: true });
   } else if (row.action === 'price-change') {
    const target = items.find((i) => i.id === row.id);
    if (target) target.priceMinor = row.priceMinor;
   }
  }
  return { items, categories, rollback: before, rollbackCategories: beforeCategories,
   added: items.length - before.length };
 }
 const api = { VERSION, parse, parseLine, preview, apply };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuImport = api;
})(typeof window !== 'undefined' ? window : globalThis);
