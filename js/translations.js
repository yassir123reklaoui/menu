// Translations: which localized fields are still missing a language, and the
// "copy from English" fix. Pure selector over the menu document: no storage,
// no DOM. English is the source language; a field counts as missing for a
// language when English is written and that language is empty. When English
// itself is empty but another language is written, only English counts (it is
// the blocker; the rest surface once it exists). Optional text (descriptions,
// closure reasons) only counts when the English text exists at all.
(function (root) {
 const LANGUAGES = ['en', 'ar', 'fr', 'es'];
 const clone = (value) => JSON.parse(JSON.stringify(value));
 const list = (value) => (Array.isArray(value) ? value : []);
 const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
 // Every language the document touches, English first when it is used at all:
// it is the copy source, so copy operations need it even on a menu that does
// not serve it.
function languages(doc) {
  const locales = doc && doc.restaurant && list(doc.restaurant.locales)
   .filter((code) => typeof code === 'string' && code.trim()).map((code) => code.trim());
  const langs = [...new Set(locales && locales.length ? locales : LANGUAGES)];
  if (langs.indexOf('en') === -1) langs.unshift('en');
  return langs;
 }
 // The languages a gap can be reported in: the ones the restaurant actually
 // serves. A café that runs Arabic and French is not "missing English" on
 // every field — English is only the copy source there, and telling the owner
 // otherwise gives him a count he can never clear.
 function reportedLanguages(doc) {
  const locales = doc && doc.restaurant && list(doc.restaurant.locales)
   .filter((code) => typeof code === 'string' && code.trim()).map((code) => code.trim());
  if (!locales.length) return languages(doc);
  const langs = languages(doc);
  const reported = langs.filter((lang) => locales.indexOf(lang) !== -1);
  return reported.length ? reported : languages(doc);
 }
 // A plain string is a valid localized value meaning English (menu.js
 // normalizes it on the way in, but a raw document may still carry one).
 function valuesOf(value) {
  if (typeof value === 'string') return { en: value };
  return object(value) || {};
 }
 const has = (values, lang) => typeof values[lang] === 'string' && values[lang].trim() !== '';
 function labelOf(values, langs, fallback) {
  for (const lang of langs) if (has(values, lang)) return values[lang];
  for (const lang of Object.keys(values)) if (has(values, lang)) return values[lang];
  return fallback || '';
 }
 // Every localized field in the document, in reading order. `holder` is the
 // object owning the field, so copy operations can set holder[field][lang].
 function entries(doc) {
  const langs = languages(doc);
  const restaurant = object(doc && doc.restaurant) || {};
  const out = [];
  const add = (kind, id, holder, field, path, extra) => {
   if (!holder) return;
   const values = valuesOf(holder[field]);
   const { label, forceLabel, ...rest } = extra || {};
   out.push({ kind, id, holder, field, path, values,
    label: forceLabel || labelOf(values, langs, label || id), ...rest });
  };
  add('restaurant', restaurant.id || 'restaurant', restaurant, 'name', 'restaurant.name');
  for (const category of list(doc && doc.categories)) {
   if (object(category)) add('category', category.id, category, 'name', 'categories[' + category.id + '].name');
  }
  for (const item of list(doc && doc.items)) {
   if (!object(item)) continue;
   const at = 'items[' + item.id + ']';
   const itemLabel = labelOf(valuesOf(item.name), langs, item.id);
   add('item', item.id, item, 'name', at + '.name', { itemId: item.id, categoryId: item.categoryId });
   // The label is the dish name: the description text itself is the gap.
   add('description', item.id, item, 'desc', at + '.desc',
    { itemId: item.id, categoryId: item.categoryId, forceLabel: itemLabel, optional: true });
   for (const group of list(item.options)) {
    if (!object(group)) continue;
    const gat = at + '.options[' + group.id + ']';
    add('option-group', group.id, group, 'name', gat + '.name', { itemId: item.id, groupId: group.id });
    for (const choice of list(group.choices)) {
     if (!object(choice)) continue;
     add('option-choice', choice.id, choice, 'name', gat + '.choices[' + choice.id + '].name',
      { itemId: item.id, groupId: group.id });
    }
   }
  }
  for (const offer of list(restaurant.offers)) {
   if (object(offer)) {
    add('offer', offer.id, offer, 'name', 'restaurant.offers[' + offer.id + '].name',
     { label: offer.code || offer.id });
   }
  }
  for (const closure of list(restaurant.closures)) {
   if (object(closure)) {
    add('closure', closure.id, closure, 'reason', 'restaurant.closures[' + closure.id + '].reason',
     { label: closure.id, optional: true });
   }
  }
  return out;
 }
 function missing(doc) {
  const langs = languages(doc);
  const reported = reportedLanguages(doc);
  const byLanguage = {};
  for (const lang of reported) byLanguage[lang] = 0;
  const fields = [];
  for (const entry of entries(doc)) {
   const gaps = [];
   if (has(entry.values, 'en')) {
    for (const lang of reported) if (lang !== 'en' && !has(entry.values, lang)) gaps.push(lang);
   } else if (!entry.optional && reported.indexOf('en') !== -1 &&
    reported.some((lang) => has(entry.values, lang))) {
    gaps.push('en');
   }
   for (const language of gaps) {
    byLanguage[language] += 1;
    const field = { kind: entry.kind, id: entry.id, label: entry.label, field: entry.field,
     language, path: entry.path + '.' + language };
    if (entry.itemId !== undefined) field.itemId = entry.itemId;
    if (entry.groupId !== undefined) field.groupId = entry.groupId;
    if (entry.categoryId !== undefined) field.categoryId = entry.categoryId;
    fields.push(field);
   }
  }
  return { total: fields.length, byLanguage, fields, languages: langs, reported };
 }
 function firstOffenders(doc, n) {
  const limit = Number.isInteger(n) && n >= 0 ? n : 5;
  return missing(doc).fields.slice(0, limit);
 }
 // Find the holder a field reference points at, by kind and ids, in any copy
 // of the document. Option choices fall back to searching every group when
 // the reference carries no groupId.
 function locate(doc, ref) {
  if (!doc || !ref) return null;
  const restaurant = object(doc.restaurant) || {};
  const items = list(doc.items).filter(object);
  const item = items.find((entry) => entry.id === (ref.itemId || ref.id));
  if (ref.kind === 'restaurant') return restaurant;
  if (ref.kind === 'category') return list(doc.categories).find((c) => c && c.id === ref.id) || null;
  if (ref.kind === 'item' || ref.kind === 'description') return item || null;
  if (ref.kind === 'offer') return list(restaurant.offers).find((o) => o && o.id === ref.id) || null;
  if (ref.kind === 'closure') return list(restaurant.closures).find((c) => c && c.id === ref.id) || null;
  if (!item) return null;
  const groups = list(item.options).filter(object);
  if (ref.kind === 'option-group') return groups.find((g) => g.id === ref.id) || null;
  if (ref.kind === 'option-choice') {
   const scoped = ref.groupId ? groups.filter((g) => g.id === ref.groupId) : groups;
   for (const group of scoped) {
    const choice = list(group.choices).find((c) => c && c.id === ref.id);
    if (choice) return choice;
   }
  }
  return null;
 }
 // Fill holder[field][language] from English (or, when English is the gap,
 // from the first written language). Returns 1 when something was filled.
 function fill(holder, field, language, langs) {
  if (!holder || !field || !language) return 0;
  const values = valuesOf(holder[field]);
  if (has(values, language)) return 0;
  let source = '';
  if (language !== 'en' && has(values, 'en')) source = values.en;
  else if (language === 'en') {
   for (const lang of langs.concat(Object.keys(values))) {
    if (lang !== 'en' && has(values, lang)) { source = values[lang]; break; }
   }
  }
  if (!source) return 0;
  if (!object(holder[field])) holder[field] = values;
  holder[field][language] = source;
  return 1;
 }
 function copyField(doc, fieldRef) {
  const next = clone(doc || {});
  const ref = fieldRef || {};
  const holder = locate(next, ref);
  const filled = holder ? fill(holder, ref.field, ref.language, languages(next)) : 0;
  return { doc: next, filled };
 }
 // Works for any language code, even one outside restaurant.locales.
 function copyAll(doc, language) {
  const next = clone(doc || {});
  const langs = languages(next);
  let filled = 0;
  for (const entry of entries(next)) filled += fill(entry.holder, entry.field, language, langs);
  return { doc: next, filled };
 }
 const api = { LANGUAGES, languages, missing, firstOffenders, copyField, copyAll };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuTranslations = api;
})(typeof window !== 'undefined' ? window : globalThis);
