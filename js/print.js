// Print: the paper menu sheet and the table poster. The models are pure;
// render() builds the DOM the print stylesheet isolates, in the same visual
// language as the screen (accent, soft accent, allergen pills). Photos are
// left off the sheet by default: paper menus stay readable and cheap to print.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const i18n = isNode ? require('./i18n.js') : root.MenuI18n;
 const money = isNode ? require('./money.js') : root.MenuMoney;
 function buildSheet(menu, lang) {
  const doc = menu || {};
  const restaurant = doc.restaurant || {};
  const categories = (Array.isArray(doc.categories) ? doc.categories : [])
   .slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
  const sections = [];
  for (const category of categories) {
   const items = (Array.isArray(doc.items) ? doc.items : [])
    .filter((item) => item.categoryId === category.id && item.available !== false)
    .map((item) => ({
     id: item.id,
     name: i18n.pickName(item.name, lang),
     desc: i18n.pickName(item.desc, lang),
     priceMinor: Number.isInteger(item.priceMinor) ? item.priceMinor : 0,
     allergens: Array.isArray(item.allergens) ? item.allergens.slice() : [],
     diet: Array.isArray(item.diet) ? item.diet.slice() : [],
    }));
   if (items.length) sections.push({ id: category.id, name: i18n.pickName(category.name, lang), items });
  }
  return {
   restaurant: i18n.pickName(restaurant.name, lang),
   currency: restaurant.currency || 'MAD',
   pricesIncludeTax: restaurant.pricesIncludeTax === true,
   taxPercent: Number.isInteger(restaurant.taxPercent) ? restaurant.taxPercent : 0,
   sections,
   lang: lang || 'en',
   dir: i18n.dirFor(lang),
  };
 }
 function buildPoster(input) {
  const given = input || {};
  const restaurant = given.restaurant || {};
  const lang = given.lang || 'en';
  return {
   restaurant: i18n.pickName(restaurant.name, lang),
   table: String(given.table || ''),
   tableUrl: String(given.tableUrl || ''),
   shareUrl: String(given.shareUrl || ''),
   lang,
   dir: i18n.dirFor(lang),
  };
 }
 function el(doc, tag, cls, text) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
 }
 function renderSheet(model, doc) {
  const d = doc || (typeof document === 'undefined' ? null : document);
  if (!d) return null;
  const t = (key, vars) => i18n.t(model.lang, key, vars);
  const article = el(d, 'article', 'print-sheet-doc');
  article.setAttribute('dir', model.dir);
  article.setAttribute('lang', model.lang);
  const head = el(d, 'header', 'print-head');
  head.appendChild(el(d, 'h1', '', model.restaurant));
  if (model.taxPercent > 0) {
   head.appendChild(el(d, 'p', 'print-tax-note',
    t(model.pricesIncludeTax ? 'pricesIncludeTax' : 'pricesExcludeTax')));
  }
  article.appendChild(head);
  for (const section of model.sections) {
   const box = el(d, 'section', 'print-section');
   box.appendChild(el(d, 'h2', '', section.name));
   const list = el(d, 'ul', 'print-items');
   for (const item of section.items) {
    const row = el(d, 'li', 'print-item');
    const main = el(d, 'div', 'print-item-main');
    main.appendChild(el(d, 'span', 'print-item-name', item.name));
    if (item.desc) main.appendChild(el(d, 'span', 'print-item-desc', item.desc));
    if (item.allergens.length || (item.diet && item.diet.length)) {
     const tags = el(d, 'span', 'print-tags');
     for (const allergen of item.allergens) {
      tags.appendChild(el(d, 'span', 'allergen-tag', t('allergen.' + allergen)));
     }
     for (const tag of item.diet || []) {
      tags.appendChild(el(d, 'span', 'allergen-tag diet-tag', t('diet.' + tag)));
     }
     main.appendChild(tags);
    }
    row.append(main, el(d, 'span', 'price',
     money.formatMoney(item.priceMinor, model.currency, model.lang)));
    list.appendChild(row);
   }
   box.appendChild(list);
   article.appendChild(box);
  }
  return article;
 }
 // qrSvgs: {table: svgString, share: svgString|null, shareNote: string}
 function renderPoster(model, qrSvgs, doc) {
  const d = doc || (typeof document === 'undefined' ? null : document);
  if (!d) return null;
  const svgs = qrSvgs || {};
  const t = (key, vars) => i18n.t(model.lang, key, vars);
  const article = el(d, 'article', 'print-poster-doc');
  article.setAttribute('dir', model.dir);
  article.setAttribute('lang', model.lang);
  article.appendChild(el(d, 'h1', 'poster-restaurant', model.restaurant));
  article.appendChild(el(d, 'p', 'poster-scan', t('scanToOrder')));
  const codes = el(d, 'div', 'poster-codes');
  const tableBox = el(d, 'figure', 'poster-code');
  const tableQr = el(d, 'div', 'qr poster-qr');
  if (svgs.table) tableQr.innerHTML = svgs.table;
  tableBox.append(tableQr, el(d, 'figcaption', '',
   model.table ? t('table') + ' ' + model.table : t('menu')));
  codes.appendChild(tableBox);
  const shareBox = el(d, 'figure', 'poster-code');
  if (svgs.share) {
   const shareQr = el(d, 'div', 'qr poster-qr');
   shareQr.innerHTML = svgs.share;
   shareBox.append(shareQr, el(d, 'figcaption', '', t('share')));
  } else {
   shareBox.appendChild(el(d, 'figcaption', 'poster-note',
    svgs.shareNote || t('shareNoQr')));
  }
  codes.appendChild(shareBox);
  article.appendChild(codes);
  return article;
 }
 const api = { buildSheet, buildPoster, renderSheet, renderPoster };
 if (isNode) module.exports = api; root.MenuPrint = api;
})(typeof window !== 'undefined' ? window : globalThis);
