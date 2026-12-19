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
 // Preview against the existing menu: new / price-change / duplicate.
 function preview(parsed, existing) {
  const byName = new Map((Array.isArray(existing) ? existing : []).map((i) => [keyOf(i.name && (i.name.en || i.name)), i]));
  const seen = new Set(), rows = [];
  for (const item of parsed.items || []) {
   const key = keyOf(item.name);
   if (seen.has(key)) { rows.push({ ...item, action: 'duplicate-in-file' }); continue; }
   seen.add(key);
   const found = byName.get(key);
   if (!found) rows.push({ ...item, action: 'add' });
   else if (item.priceMinor != null && item.priceMinor !== found.priceMinor)
    rows.push({ ...item, action: 'price-change', id: found.id, oldPriceMinor: found.priceMinor });
   else rows.push({ ...item, action: 'unchanged', id: found.id });
  }
  return { rows, counts: rows.reduce((acc, r) => ((acc[r.action] = (acc[r.action] || 0) + 1), acc), {}),
   categories: parsed.categories || [], warnings: parsed.warnings || [] };
 }
 // Apply returns the new item list plus a rollback snapshot of the old one.
 function apply(previewRows, existing, makeId) {
  const before = (Array.isArray(existing) ? existing : []).map((i) => ({ ...i }));
  const items = before.map((i) => ({ ...i }));
  let n = 0;
  for (const row of previewRows || []) {
   if (row.action === 'add' && row.priceMinor != null)
    items.push({ id: makeId ? makeId(row) : 'imported-' + (++n), name: { en: row.name },
     priceMinor: row.priceMinor, categoryName: row.category || '', imported: true });
   else if (row.action === 'price-change') {
    const target = items.find((i) => i.id === row.id);
    if (target) target.priceMinor = row.priceMinor;
   }
  }
  return { items, rollback: before, added: items.length - before.length };
 }
 const api = { VERSION, parse, parseLine, preview, apply };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuImport = api;
})(typeof window !== 'undefined' ? window : globalThis);
