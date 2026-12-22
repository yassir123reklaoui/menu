// Menu import (round 24): paste / CSV / photo-list text -> preview -> apply
// with dedupe, categories, prices and rollback. Pure; the wizard UI feeds it
// text (a photo list arrives as OCR/pasted lines, stated honestly in the UI).
(function (root) {
 const VERSION = 1;
 const MAX_MINOR = 100000000000;
 const text = (v) => String(v == null ? '' : v).trim();
 // Price at end of line: "Tagine 65", "Tagine - 65.50 MAD", "Tagine,65"
 function priceMinorOf(value) {
  const minor = Math.round(parseFloat(String(value).replace(',', '.')) * 100);
  return Number.isSafeInteger(minor) && minor >= 0 && minor <= MAX_MINOR ? minor : null;
 }
 function parseLine(line) {
  const raw = text(line);
  if (!raw) return null;
  // "Tagine -5" is a negative price, not a dash separator (bug 32); the
  // separator form is "Tagine - 65" with a space after the dash.
  if (/-\d+(?:[.,]\d{1,2})?\s*(?:mad|dh|dhs|eur|usd|\$|€)?$/i.test(raw) &&
   !/\s-\s/.test(raw)) {
   const name = text(raw.replace(/-\d+(?:[.,]\d{1,2})?\s*(?:mad|dh|dhs|eur|usd|\$|€)?$/i, ''))
    .replace(/[\s,;:\-–—]+$/, '').slice(0, 80);
   return { name: name || raw.slice(0, 80), priceMinor: null, category: '', warning: 'negative-price' };
  }
  const m = raw.match(/^(.*?)[\s,;:\-–—]*?(\d+(?:[.,]\d{1,2})?)\s*(?:mad|dh|dhs|eur|usd|\$|€)?$/i);
  if (!m || !text(m[1])) return { name: raw.slice(0, 80), priceMinor: null, category: '' };
  const priceMinor = priceMinorOf(m[2]);
  return { name: text(m[1]).replace(/[\s,;:\-–—]+$/, '').slice(0, 80),
   priceMinor, category: '', warning: priceMinor === null ? 'price-too-large' : undefined };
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
    || (raw === raw.toUpperCase() && /[A-Z]/.test(raw) && !/[\u0600-\u06FF]/.test(raw) &&
     !/\d/.test(raw) ? [raw, raw] : null);
   if (heading && !/\d+(?:[.,]\d+)?\s*(?:mad|dh|\$|€)?$/i.test(raw.replace(/^#{1,3}\s+/, ''))) {
    category = text(heading[1]).slice(0, 40); continue;
   }
   // CSV: name,price[,category]
   const csv = raw.split(/[,;\t]/).map(text);
   let item = null;
   if (csv.length >= 3 && /^\d+$/.test(csv[1]) && /^\d{1,2}$/.test(csv[2]) &&
    raw.indexOf(',') !== -1 && raw.indexOf(';') === -1 && raw.indexOf('\t') === -1) {
    // Decimal comma split by the CSV comma: name,65,50[,category].
    item = { name: csv[0].slice(0, 80), priceMinor: priceMinorOf(csv[1] + '.' + csv[2]),
     category: csv[3] ? csv[3].slice(0, 40) : category };
   } else if (csv.length >= 2 && /^\d+(?:[.,]\d{1,2})?$/.test(csv[1])) {
    const priceMinor = priceMinorOf(csv[1]);
    item = { name: csv[0].slice(0, 80), priceMinor,
     category: csv[2] ? csv[2].slice(0, 40) : category,
     warning: priceMinor === null ? 'price-too-large' : undefined };
   } else item = parseLine(raw);
   if (!item || !item.name) continue;
   if (!item.category) item.category = category;
   if (item.priceMinor == null) {
    warnings.push({ name: item.name, reason: item.warning || 'no-price' });
   }
   delete item.warning;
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
 function fingerprint(existing, categories) {
  const text2 = JSON.stringify({ items: existing || [], categories: categories || [] });
  let h = 0x811c9dc5;
  for (let i = 0; i < text2.length; i += 1) {
   h ^= text2.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('00000000' + h.toString(16)).slice(-8) + ':' + text2.length;
 }
 function preview(parsed, existing, categories, options) {
  const opts = options || {};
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
   categories: parsed.categories || [], warnings: parsed.warnings || [],
   baseFingerprint: fingerprint(existing, categories),
   profileId: opts.profileId || null };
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
  const rowsIn = Array.isArray(previewRows) ? previewRows : (previewRows && previewRows.rows) || [];
  const previewMeta = Array.isArray(previewRows) ? opts.preview : previewRows;
  if (previewMeta && previewMeta.baseFingerprint &&
   previewMeta.baseFingerprint !== fingerprint(existing, opts.categories)) {
   return { ok: false, reason: 'stale-preview', items: (existing || []).slice(),
    categories: (opts.categories || []).slice(), rollback: null, added: 0 };
  }
  if (previewMeta && previewMeta.profileId && opts.profileId &&
   previewMeta.profileId !== opts.profileId) {
   return { ok: false, reason: 'profile-mismatch', items: (existing || []).slice(),
    categories: (opts.categories || []).slice(), rollback: null, added: 0 };
  }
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
  for (const row of rowsIn) {
   if (row.action === 'add' && Number.isSafeInteger(row.priceMinor) &&
    row.priceMinor >= 0 && row.priceMinor <= MAX_MINOR) {
    let id = makeId ? makeId(row) : 'imported-' + slug(row.name, 'dish') + '-' + (++n);
    let suffix = 2;
    while (usedIds.has(id)) id = (makeId ? makeId(row) : 'imported-' + slug(row.name, 'dish')) + '-' + (suffix++);
    usedIds.add(id);
    const category = categoryFor(row.category || '');
    items.push({ id, name: localized(row.name, opts.locale), desc: localized('', opts.locale),
     priceMinor: row.priceMinor, categoryId: category.id, categoryName: row.category || '',
     available: true, allergens: [], diet: [], imported: true });
   } else if (row.action === 'price-change' && Number.isSafeInteger(row.priceMinor) &&
    row.priceMinor >= 0 && row.priceMinor <= MAX_MINOR) {
    const target = items.find((i) => i.id === row.id);
    if (target) target.priceMinor = row.priceMinor;
   }
  }
  return { ok: true, items, categories, rollback: before, rollbackCategories: beforeCategories,
   rollbackProfileId: opts.profileId || (previewMeta && previewMeta.profileId) || null,
   added: items.length - before.length };
 }
 const api = { VERSION, MAX_MINOR, parse, parseLine, preview, apply, fingerprint };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuImport = api;
})(typeof window !== 'undefined' ? window : globalThis);
