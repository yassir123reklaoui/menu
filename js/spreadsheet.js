// Spreadsheet: turn a pasted CSV/TSV block into a preview of what importing it
// would change, and only then into a new menu document. Nothing is written here;
// the console shows the preview and calls apply() when the owner confirms.
//
// Prices go through money.parseMoneyInput, so "65,50" and "65.50" both land on
// the same integer minor units for the restaurant's currency. A bad row is
// refused on its own with a reason; it never takes the whole paste down.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const money = isNode ? require('./money.js') : root.MenuMoney;
 const tags = isNode ? require('./tags.js') : root.MenuTags;
 const ALIASES = {
  category: ['category', 'categorie', 'categoria', 'section', 'rayon', 'القسم', 'الفئة', 'الصنف', 'صنف'],
  name: ['name', 'nom', 'nombre', 'dish', 'plat', 'plato', 'الاسم', 'اسم', 'الطبق'],
  description: ['description', 'desc', 'descripcion', 'وصف', 'الوصف'],
  price: ['price', 'prix', 'precio', 'السعر', 'سعر'],
  allergens: ['allergens', 'allergen', 'allergenes', 'alergenos', 'مسببات الحساسية', 'الحساسية'],
  diet: ['diet', 'dietary', 'dietary tags', 'tags', 'regime', 'regimen', 'النظام الغذائي', 'وسوم'],
  id: ['id', 'identifiant', 'identificador', 'المعرف', 'الرمز'],
 };
 const LANGS = ['en', 'ar', 'fr', 'es'];
 const DEFAULT_COLUMNS = ['category', 'name', 'description', 'price', 'allergens'];
 function normHeader(text) {
  return tags.normalize(text).replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();
 }
 function columnKey(text) {
  const raw = normHeader(text);
  if (!raw) return null;
  const spaced = raw.replace(/ /g, '-');
  for (const key of Object.keys(ALIASES)) {
   if (ALIASES[key].some((alias) => normHeader(alias) === raw || normHeader(alias).replace(/ /g, '-') === spaced)) {
    return key;
   }
  }
  // name_ar / name ar / nom_ar / desc_fr ...
  const parts = raw.split(' ');
  if (parts.length === 2 && LANGS.indexOf(parts[1]) !== -1) {
   const base = parts[0];
   const head = columnKey(base);
   if (head === 'name' || head === 'description') return head + '_' + parts[1];
  }
  return null;
 }
 function detectDelimiter(text) {
  const firstLine = String(text || '').split(/\r?\n/).find((line) => line.trim().length > 0) || '';
  if (firstLine.indexOf('\t') !== -1) return '\t';
  const semis = (firstLine.match(/;/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  // "Mains;Tagine;65,50": semicolon columns, decimal comma in the price.
  if (semis > 0 && semis >= commas) return ';';
  return ',';
 }
 // RFC 4180-ish: quoted cells, doubled quotes, newlines inside quotes.
 function parseRows(text, delimiter) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const source = String(text === undefined || text === null ? '' : text).replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
   const ch = source[i];
   if (quoted) {
    if (ch === '"') {
     if (source[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else cell += ch;
    continue;
   }
   if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; continue; }
   if (ch === delimiter) { row.push(cell); cell = ''; continue; }
   if (ch === '\r') continue;
   if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
   cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows.filter((line) => line.some((value) => String(value).trim() !== ''));
 }
 // No header row: guess from the shape of the first row. Three cells are
 // category, name, price; four are either category, name, price, allergens or
 // category, name, description, price, and a parseable third cell decides.
 function guessColumns(row, currency) {
  const count = row ? row.length : 0;
  let keys = DEFAULT_COLUMNS;
  if (count === 2) keys = ['category', 'name'];
  else if (count === 3) keys = ['category', 'name', 'price'];
  else if (count === 4) {
   keys = money.parseMoneyInput(row[2], currency).ok && !money.parseMoneyInput(row[3], currency).ok
    ? ['category', 'name', 'price', 'allergens']
    : ['category', 'name', 'description', 'price'];
  }
  return keys.reduce((acc, key, index) => { acc[key] = index; return acc; }, {});
 }
 function readHeader(row) {
  const map = {};
  let hits = 0;
  row.forEach((cell, index) => {
   const key = columnKey(cell);
   if (key && map[key] === undefined) { map[key] = index; hits += 1; }
  });
  return hits >= 2 ? map : null;
 }
 function slug(text) {
  const base = tags.normalize(text).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return base || '';
 }
 function hasArabic(text) { return /[\u0600-\u06ff]/.test(String(text || '')); }
 // A single name column is written to the language it is typed in: Arabic text
 // becomes the Arabic name (and pickName falls back to it), Latin text the
 // English one. Other languages the owner already has are kept.
 function localizedName(text) {
  const value = String(text === undefined || text === null ? '' : text).trim();
  if (!value) return null;
  return hasArabic(value) ? { ar: value } : { en: value };
 }
 const NONE = ['', '-', '—', '–', 'none', 'no', 'aucun', 'aucune', 'ninguno', 'لا شيء', 'لا'];
 function splitList(text) {
  return String(text === undefined || text === null ? '' : text)
   .split(/[;|,/]/).map((part) => part.trim())
   .filter((part) => NONE.indexOf(tags.normalize(part)) === -1 && NONE.indexOf(part) === -1);
 }
 function categoriesIndex(menu) {
  const list = menu && Array.isArray(menu.categories) ? menu.categories : [];
  const index = new Map();
  const put = (key, id) => {
   const normalized = tags.normalize(key);
   if (!normalized) return;
   if (index.has(normalized) && index.get(normalized) !== id) index.set(normalized, null);
   else index.set(normalized, id);
  };
  for (const category of list) {
   put(category.id, category.id);
   const names = typeof category.name === 'string' ? { en: category.name } : (category.name || {});
   for (const key of Object.keys(names)) put(names[key], category.id);
  }
  return index;
 }
 function fingerprint(menu) {
  const given = menu || {};
  const text = JSON.stringify({ items: given.items || [], categories: given.categories || [] });
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
   h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('00000000' + h.toString(16)).slice(-8) + ':' + text.length;
 }
 function cellAt(row, map, key) {
  const index = map[key];
  if (index === undefined) return '';
  return String(row[index] === undefined || row[index] === null ? '' : row[index]).trim();
 }
 // The preview: every row lands as new, changed, same or refused with a reason.
 function preview(text, options) {
  const given = options || {};
  const menu = given.menu || {};
  const currency = given.currency || (menu.restaurant && menu.restaurant.currency) || 'MAD';
  const delimiter = given.delimiter || detectDelimiter(text);
  const rows = parseRows(text, delimiter);
  const result = {
   ok: true, delimiter, rows: [], items: [], categories: [], acceptedIds: [],
   adds: 0, changes: 0, same: 0, refused: 0, accepted: 0, empty: rows.length === 0,
   baseFingerprint: fingerprint(menu), profileId: given.profileId || null,
  };
  if (!rows.length) return result;
  const header = readHeader(rows[0]);
  const map = header || guessColumns(rows[0], currency);
  const body = header ? rows.slice(1) : rows;
  const existing = new Map();
  for (const item of Array.isArray(menu.items) ? menu.items : []) existing.set(item.id, item);
  const categoryIndex = categoriesIndex(menu);
  const seenIds = new Set();
  const usedCategories = new Set();
  const newCategories = [];
  let sortBase = (Array.isArray(menu.categories) ? menu.categories : [])
   .reduce((top, category) => Math.max(top, Number.isFinite(category.sort) ? category.sort : 0), 0);
  body.forEach((row, index) => {
   const line = index + (header ? 2 : 1);
   const refuse = (reason, field, value) => {
    result.refused += 1;
    result.rows.push({ row: line, status: 'refused', reason, field: field || null, value: value === undefined ? null : value });
   };
   const categoryText = cellAt(row, map, 'category');
   const nameText = cellAt(row, map, 'name') || LANGS.map((l) => cellAt(row, map, 'name_' + l)).find(Boolean) || '';
   if (!categoryText) { refuse('category-missing'); return; }
   if (!nameText) { refuse('name-missing'); return; }
   const priceText = cellAt(row, map, 'price');
   if (!priceText) { refuse('price-missing'); return; }
   const parsed = money.parseMoneyInput(priceText, currency);
   if (!parsed.ok) { refuse('price', 'price', priceText); return; }
   const hasAllergenColumn = map.allergens !== undefined;
   const hasDietColumn = map.diet !== undefined;
   const hasDescColumn = map.description !== undefined || LANGS.some((lang) => map['description_' + lang] !== undefined);
   const allergenTokens = splitList(cellAt(row, map, 'allergens'));
   const allergens = [];
   for (const token of allergenTokens) {
    const key = tags.allergen(token);
    if (!key) { refuse('allergen', 'allergens', token); return; }
    if (allergens.indexOf(key) === -1) allergens.push(key);
   }
   const dietTokens = splitList(cellAt(row, map, 'diet'));
   const diet = [];
   for (const token of dietTokens) {
    const key = tags.diet(token);
    if (!key) { refuse('diet', 'diet', token); return; }
    if (diet.indexOf(key) === -1) diet.push(key);
   }
   // Category: an existing one by id or any localized name, else a new one.
   // A name two categories share is ambiguous, never last-one-wins (bug 55).
   if (categoryIndex.has(tags.normalize(categoryText)) &&
    categoryIndex.get(tags.normalize(categoryText)) === null) {
    refuse('category-ambiguous', 'category', categoryText); return;
   }
   let categoryId = categoryIndex.get(tags.normalize(categoryText)) || null;
   if (!categoryId) {
    categoryId = slug(categoryText) || 'category-' + (newCategories.length + 1);
    while (categoryIndex.has(tags.normalize(categoryId)) || newCategories.some((c) => c.id === categoryId)) {
     categoryId += '-2';
    }
    sortBase += 1;
    const created = { id: categoryId, sort: sortBase, name: localizedName(categoryText) };
    newCategories.push(created);
    categoryIndex.set(tags.normalize(categoryText), categoryId);
    categoryIndex.set(tags.normalize(categoryId), categoryId);
   }
   const names = {};
   for (const lang of LANGS) {
    const value = cellAt(row, map, 'name_' + lang);
    if (value) names[lang] = value;
   }
   if (!Object.keys(names).length) Object.assign(names, localizedName(nameText) || { en: nameText });
   const desc = {};
   for (const lang of LANGS) {
    const value = cellAt(row, map, 'desc_' + lang) || cellAt(row, map, 'description_' + lang);
    if (value) desc[lang] = value;
   }
   const descText = cellAt(row, map, 'description');
   if (!Object.keys(desc).length && descText) Object.assign(desc, localizedName(descText) || { en: descText });
   let id = cellAt(row, map, 'id') || '';
   if (!id) {
    // Match the dish the owner already has by its name in any language, so
    // re-pasting the same sheet updates the menu instead of duplicating it.
    const wanted = new Set(Object.values(names).map((value) => tags.normalize(value)).filter(Boolean));
    const matches = [];
    for (const [existingId, existingItem] of existing) {
     const existingNames = typeof existingItem.name === 'string' ? { en: existingItem.name } : (existingItem.name || {});
     if (Object.values(existingNames).some((value) => wanted.has(tags.normalize(value)))) matches.push(existingItem);
    }
    // Same name in two categories ("Tea" in Mains and Drinks): only the dish
    // already in the pasted category is the same dish. A name match elsewhere
    // alone is ambiguous, so the row becomes a new dish instead of moving one.
    const inCategory = matches.filter((item) => item.categoryId === categoryId);
    if (inCategory.length > 1) { refuse('duplicate-name', 'name', nameText); return; }
    if (inCategory.length === 1) id = inCategory[0].id;
    else if (matches.length === 1 && !inCategory.length && matches[0].categoryId === categoryId) id = matches[0].id;
   }
   if (!id) id = slug(names.en || Object.values(names)[0] || '') || '';
   if (!id) id = 'item-' + line;
   // A slug that collides with a differently-named existing dish gets a
   // suffix instead of overwriting that dish.
   if (existing.has(id) && !cellAt(row, map, 'id')) {
    const clash = existing.get(id);
    const clashNames = typeof clash.name === 'string' ? { en: clash.name } : (clash.name || {});
    const wanted = new Set(Object.values(names).map((value) => tags.normalize(value)).filter(Boolean));
    if (!Object.values(clashNames).some((value) => wanted.has(tags.normalize(value)))) {
     let n = 2; while (existing.has(id + '-' + n) || seenIds.has(id + '-' + n)) n += 1;
     id = id + '-' + n;
    }
   }
   if (seenIds.has(id)) { refuse('duplicate-row', 'id', id); return; }
   seenIds.add(id);
   const item = {
    id, categoryId, priceMinor: parsed.minor, name: names,
    desc, allergens, diet, available: true, options: [],
   };
   if (!Object.keys(desc).length) delete item.desc;
   const before = existing.get(id);
   if (before) {
    // A paste only replaces what it actually supplies. A name in one language
    // keeps the other languages; a sheet with no description, allergen or diet
    // column leaves those exactly as the owner had them.
    const beforeNames = typeof before.name === 'string' ? { en: before.name } : (before.name || {});
    item.name = { ...beforeNames, ...names };
    const beforeDesc = typeof before.desc === 'string' ? { en: before.desc } : (before.desc || {});
    if (Object.keys(desc).length) item.desc = { ...beforeDesc, ...desc };
    else if (hasDescColumn) item.desc = desc;
    else if (Object.keys(beforeDesc).length) item.desc = beforeDesc;
    if (!hasAllergenColumn) item.allergens = Array.isArray(before.allergens) ? before.allergens.slice() : [];
    if (!hasDietColumn) item.diet = Array.isArray(before.diet) ? before.diet.slice() : [];
   }
   result.acceptedIds.push(id); usedCategories.add(categoryId);
   if (!before) {
    result.adds += 1;
    result.rows.push({ row: line, status: 'new', id });
    result.items.push(item);
    return;
   }
   const changes = [];
   if (before.priceMinor !== item.priceMinor) changes.push('price');
   if (JSON.stringify(before.name || {}) !== JSON.stringify(item.name)) changes.push('name');
   if (JSON.stringify(before.desc || {}) !== JSON.stringify(item.desc || {})) changes.push('description');
   if (JSON.stringify((before.allergens || []).slice().sort()) !== JSON.stringify((item.allergens || []).slice().sort())) changes.push('allergens');
   if (JSON.stringify((before.diet || []).slice().sort()) !== JSON.stringify((item.diet || []).slice().sort())) changes.push('diet');
   if (before.categoryId !== categoryId) changes.push('category');
   if (!changes.length) {
    result.same += 1;
    result.rows.push({ row: line, status: 'same', id });
    return;
   }
   result.changes += 1;
   result.rows.push({ row: line, status: 'changed', id, fields: changes });
   // A pasted row describes the dish, not its photo, stock, availability or
   // options: those stay exactly as the owner had them.
   result.items.push({
    ...before, ...item,
    options: Array.isArray(before.options) ? before.options : [],
    available: before.available !== false,
    photo: before.photo, soldOutOn: before.soldOutOn,
    availableFrom: before.availableFrom, availableTo: before.availableTo,
    stockQty: before.stockQty,
   });
  });
  result.categories = newCategories.filter((c) => usedCategories.has(c.id));
  result.accepted = result.adds + result.changes;
  return result;
 }
 // applyChecked(menu, result, options) -> {ok, doc} | {ok:false, reason}
 // A preview is only valid against the exact menu (and profile) it was
 // computed from: edits or new dishes since preview make it stale, and a
 // stale Replace must never delete that newer work (bug 29).
 function applyChecked(menu, result, options) {
  const given = options || {};
  if (result && result.baseFingerprint && result.baseFingerprint !== fingerprint(menu)) {
   return { ok: false, reason: 'stale-preview', doc: null };
  }
  if (result && result.profileId && given.profileId && result.profileId !== given.profileId) {
   return { ok: false, reason: 'profile-mismatch', doc: null };
  }
  return { ok: true, doc: apply(menu, result, { ...given, _checked: true }) };
 }
 // The new document the console commits as one revision. Throws on a stale
 // preview rather than silently overwriting newer work; applyChecked is
 // the non-throwing form for the console.
 function apply(menu, result, options) {
  const given = options || {};
  if (!given._checked && result && result.baseFingerprint &&
   result.baseFingerprint !== fingerprint(menu)) {
   const error = new Error('stale-preview: the menu changed since this preview; preview again');
   error.code = 'stale-preview';
   throw error;
  }
  if (!given._checked && result && result.profileId && given.profileId &&
   result.profileId !== given.profileId) {
   const error = new Error('profile-mismatch: this preview belongs to another profile');
   error.code = 'profile-mismatch';
   throw error;
  }
  const doc = JSON.parse(JSON.stringify(menu || {}));
  if (!Array.isArray(doc.categories)) doc.categories = [];
  if (!Array.isArray(doc.items)) doc.items = [];
  const known = new Set(doc.categories.map((category) => category.id));
  for (const category of (result && result.categories) || []) {
   if (!known.has(category.id)) { doc.categories.push(category); known.add(category.id); }
  }
  const byId = new Map(doc.items.map((item, index) => [item.id, index]));
  for (const item of (result && result.items) || []) {
   if (byId.has(item.id)) doc.items[byId.get(item.id)] = item;
   else { byId.set(item.id, doc.items.length); doc.items.push(item); }
  }
  if (given.replace === true) {
   const keep = new Set([...((result && result.items) || []).map((i) => i.id), ...((result && result.acceptedIds) || [])]);
   doc.items = doc.items.filter((item) => keep.has(item.id));
  }
  return doc;
 }
 const api = { ALIASES, DEFAULT_COLUMNS, detectDelimiter, parseRows, readHeader, columnKey, preview, apply, applyChecked, fingerprint, slug };
 if (isNode) module.exports = api; root.MenuSpreadsheet = api;
})(typeof window !== 'undefined' ? window : globalThis);
