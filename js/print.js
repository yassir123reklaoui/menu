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

 function renderMatrix(model, doc) {
  const d = doc || (typeof document === 'undefined' ? null : document);
  if (!d) return null;
  const t = (key, vars) => i18n.t(model.lang, key, vars);
  const article = el(d, 'article', 'print-matrix-doc');
  article.setAttribute('dir', model.dir); article.setAttribute('lang', model.lang);
  const head = el(d, 'header', 'print-head');
  head.appendChild(el(d, 'h1', '', model.restaurant || ''));
  head.appendChild(el(d, 'p', 'print-tax-note', t('matrixTitle')));
  article.appendChild(head);
  if (model.empty) { article.appendChild(el(d, 'p', 'muted', t('matrixEmpty'))); return article; }
  const table = el(d, 'table', 'matrix-table');
  const thead = el(d, 'thead'); const hrow = el(d, 'tr');
  hrow.appendChild(el(d, 'th', 'matrix-dish', t('matrixDish')));
  for (const col of model.columns) hrow.appendChild(el(d, 'th', 'matrix-col', col.label));
  thead.appendChild(hrow); table.appendChild(thead);
  const tbody = el(d, 'tbody');
  let lastCategory = null;
  for (const row of model.rows) {
   if (row.category && row.category !== lastCategory) {
    lastCategory = row.category;
    const crow = el(d, 'tr', 'matrix-category');
    const cell = el(d, 'th', '', row.category);
    cell.setAttribute('colspan', String(model.columns.length + 1));
    crow.appendChild(cell); tbody.appendChild(crow);
   }
   const tr = el(d, 'tr', 'matrix-row');
   tr.appendChild(el(d, 'th', 'matrix-dish', row.name));
   row.cells.forEach((filled, i) => {
    const cell = el(d, 'td', filled ? 'matrix-cell is-filled' : 'matrix-cell', filled ? '●' : '');
    cell.setAttribute('aria-label', model.columns[i].label + ': ' + (filled ? 'yes' : 'no'));
    tr.appendChild(cell);
   });
   tbody.appendChild(tr);
  }
  table.appendChild(tbody); article.appendChild(table);
  if (model.legend.length) {
   const legend = el(d, 'footer', 'matrix-legend');
   legend.appendChild(el(d, 'strong', '', t('matrixLegend') + ': '));
   legend.appendChild(el(d, 'span', '', t('matrixContains') + ' · ' +
    model.legend.map((entry) => entry.label).join(' · ')));
   article.appendChild(legend);
  }
  return article;
 }
 // The weekly digest on one A4 sheet: the same figures as the console card
 // and the shared text, laid out to read at a glance.
 function buildDigest(digest, opts) {
  const given = opts || {}, lang = given.lang || 'en', restaurant = given.restaurant || {};
  const d = digest || {};
  return {
   restaurant: i18n.pickName(restaurant.name, lang),
   lang, dir: i18n.dirFor(lang), currency: d.currency || restaurant.currency || 'MAD',
   from: d.from || '', to: d.to || '',
   count: d.count || 0, revenueMinor: d.revenueMinor || 0, averageMinor: d.averageMinor || 0,
   busiestDay: d.busiestDay || null, busiestHour: d.busiestHour || null,
   topItems: Array.isArray(d.topItems) ? d.topItems : [],
   bookings: d.bookings || { confirmed: 0, declined: 0, pending: 0 },
   closes: d.closes || { count: 0, totalMinor: 0, lastDay: null },
   translationGaps: d.translationGaps || { total: 0, byLanguage: {} },
   deltas: d.deltas || { baseline: false }, rating: d.rating || { count: 0, average: null },
   empty: d.empty === true,
  };
 }
 function renderDigest(model, doc) {
  const d = doc || (typeof document === 'undefined' ? null : document);
  if (!d) return null;
  const t = (key, vars) => i18n.t(model.lang, key, vars);
  const fmt = (minor) => money.formatMoney(minor, model.currency, model.lang);
  const article = el(d, 'article', 'print-digest-doc');
  article.setAttribute('dir', model.dir);
  article.setAttribute('lang', model.lang);
  const head = el(d, 'header', 'print-head');
  head.appendChild(el(d, 'h1', '', model.restaurant));
  head.appendChild(el(d, 'p', 'print-tax-note', t('digestTitle') + ' · ' + model.from + ' → ' + model.to));
  article.appendChild(head);
  if (model.empty) {
   article.appendChild(el(d, 'p', 'muted', t('digestNoData')));
   return article;
  }
  const grid = el(d, 'div', 'digest-grid');
  const stat = (label, value) => {
   const box = el(d, 'div', 'digest-stat');
   box.append(el(d, 'span', 'digest-label', label), el(d, 'strong', '', value));
   grid.appendChild(box);
  };
  stat(t('digestOrders'), String(model.count));
  stat(t('digestRevenue'), fmt(model.revenueMinor));
  stat(t('digestAverage'), fmt(model.averageMinor));
  stat(t('digestBusiestDay'), model.busiestDay ? model.busiestDay.day + ' · ' + model.busiestDay.count : '—');
  stat(t('digestBusiestHour'), model.busiestHour
   ? String(model.busiestHour.hour).padStart(2, '0') + ':00 · ' + model.busiestHour.count : '—');
  stat(t('digestTranslationGaps'), String(model.translationGaps.total || 0));
  article.appendChild(grid);
  if (model.topItems.length) {
   const box = el(d, 'section', 'digest-section');
   box.appendChild(el(d, 'h2', '', t('digestTopItems')));
   const list = el(d, 'ol', 'digest-list');
   for (const item of model.topItems) {
    const row = el(d, 'li');
    row.append(el(d, 'span', '', item.name), el(d, 'b', '', item.qty + '×'));
    list.appendChild(row);
   }
   box.appendChild(list); article.appendChild(box);
  }
  const facts = el(d, 'section', 'digest-section');
  facts.appendChild(el(d, 'h2', '', t('digestBookings')));
  facts.appendChild(el(d, 'p', '', t('digestConfirmed') + ' ' + model.bookings.confirmed + ' · ' +
   t('digestDeclined') + ' ' + model.bookings.declined + ' · ' + t('digestPending') + ' ' + model.bookings.pending));
  facts.appendChild(el(d, 'h2', '', 'Rating'));
  facts.appendChild(el(d, 'p', '', model.rating.count
   ? model.rating.average.toFixed(1) + ' over ' + model.rating.count : 'no ratings yet'));
  facts.appendChild(el(d, 'h2', '', t('digestCloses')));
  facts.appendChild(el(d, 'p', '', model.closes.count + ' · ' + fmt(model.closes.totalMinor) +
   (model.closes.lastDay ? ' · ' + model.closes.lastDay : '')));
  if (model.deltas.baseline) {
   const pct = (value) => (value === null || value === undefined ? '—' : (value > 0 ? '+' : '') + value + '%');
   facts.appendChild(el(d, 'p', 'digest-deltas', t('digestVsLastWeek') + ': ' +
    t('digestRevenue') + ' ' + pct(model.deltas.revenuePct) + ' · ' +
    t('digestOrders') + ' ' + pct(model.deltas.countPct)));
  } else {
   facts.appendChild(el(d, 'p', 'digest-deltas', t('digestNoBaseline')));
  }
  article.appendChild(facts);
  article.appendChild(el(d, 'p', 'digest-note', t('digestPrintNote')));
  return article;
 }
 // The split receipt (round 10): one line per person, the total, and the
 // no-payment-taken note, on paper. The model takes a saved split
 // (split.js record), a decoded split link, or a bare split result —
 // whichever the caller has — plus opts { restaurant, lang, currency,
 // order, labels }. labels { title, person, total, lines, extras, note }
 // override the i18n strings (splitTitle/splitPerson/total/splitLinesList/
 // splitDevice), which already say no payment is taken in every language.
 function buildSplitReceipt(saved, opts) {
  const given = opts || {}, lang = given.lang || 'en';
  const restaurant = given.restaurant || {};
  const source = saved && typeof saved === 'object' ? saved : {};
  const order = given.order && typeof given.order === 'object' ? given.order : {};
  const labels = given.labels || {};
  const t = (key, vars) => i18n.t(lang, key, vars);
  const mode = source.mode === 'lines' ? 'lines' : 'equal';
  const rows = (Array.isArray(source.shares) ? source.shares : [])
   .filter((share) => share && Number.isInteger(share.person) && Number.isInteger(share.minor))
   .slice().sort((a, b) => a.person - b.person)
   .map((share) => {
    const lines = mode === 'lines' && Array.isArray(share.lines)
     ? share.lines.filter((index) => Number.isInteger(index) && index >= 0) : [];
    return {
     person: share.person, minor: share.minor, lines,
     label: (labels.person || t('splitPerson', { n: '{n}' }))
      .replace('{n}', String(share.person)),
     linesLabel: lines.length
      ? (labels.lines || t('splitLinesList', { list: '{list}' }))
        .replace('{list}', lines.map((index) => index + 1).join(', '))
      : '',
    };
   });
  const totalMinor = Number.isInteger(source.totalMinor) ? source.totalMinor
   : rows.reduce((sum, row) => sum + row.minor, 0);
  const note = labels.note || t('splitDevice');
  return {
   restaurant: i18n.pickName(restaurant.name, lang) || source.restaurantName || '',
   lang, dir: i18n.dirFor(lang),
   currency: given.currency || source.currency || order.currency || restaurant.currency || 'MAD',
   orderId: typeof source.orderId === 'string' ? source.orderId
    : (typeof order.id === 'string' ? order.id : ''),
   table: String(source.table || order.table || ''),
   atMs: Number.isFinite(source.orderAtMs) ? source.orderAtMs
    : (Number.isFinite(order.atMs) ? order.atMs : null),
   mode,
   people: Number.isInteger(source.people) ? source.people : rows.length,
   rows,
   extrasMinor: mode === 'lines' && Number.isInteger(source.extrasMinor) ? source.extrasMinor : 0,
   extrasLabel: labels.extras || 'Shared extras',
   totalMinor,
   title: labels.title || t('splitTitle'),
   totalLabel: labels.total || t('total'),
   tableLabel: labels.table || t('table'),
   // Arithmetic only, never proof of payment — the sheet says so.
   paid: false,
   note: note === 'splitDevice' ? 'Split on this device only — no payment is taken.' : note,
   valid: rows.length > 0 &&
    rows.reduce((sum, row) => sum + row.minor, 0) === totalMinor,
  };
 }
 function renderSplitReceipt(model, doc) {
  const d = doc || (typeof document === 'undefined' ? null : document);
  if (!d) return null;
  const fmt = (minor) => money.formatMoney(minor, model.currency, model.lang);
  const article = el(d, 'article', 'print-split-doc');
  article.setAttribute('dir', model.dir);
  article.setAttribute('lang', model.lang);
  const head = el(d, 'header', 'print-head');
  if (model.restaurant) head.appendChild(el(d, 'h1', '', model.restaurant));
  head.appendChild(el(d, 'p', 'print-tax-note',
   model.title + (model.table ? ' · ' + model.tableLabel + ' ' + model.table : '')));
  article.appendChild(head);
  const list = el(d, 'ul', 'print-items print-split-rows');
  for (const row of model.rows) {
   const item = el(d, 'li', 'print-item print-split-row');
   const main = el(d, 'div', 'print-item-main');
   main.appendChild(el(d, 'span', 'print-item-name', row.label));
   if (row.linesLabel) main.appendChild(el(d, 'span', 'print-item-desc', row.linesLabel));
   item.append(main, el(d, 'span', 'price', fmt(row.minor)));
   list.appendChild(item);
  }
  article.appendChild(list);
  if (model.mode === 'lines' && model.extrasMinor) {
   const extras = el(d, 'p', 'print-split-extras');
   extras.append(el(d, 'span', '', model.extrasLabel),
    el(d, 'span', 'price', fmt(model.extrasMinor)));
   article.appendChild(extras);
  }
  const total = el(d, 'p', 'print-split-total');
  total.append(el(d, 'span', '', model.totalLabel),
   el(d, 'strong', 'price', fmt(model.totalMinor)));
  article.appendChild(total);
  article.appendChild(el(d, 'p', 'print-split-note', model.note));
  return article;
 }
 const api = {
  buildSheet, buildPoster, renderSheet, renderPoster, renderMatrix,
  buildDigest, renderDigest, buildSplitReceipt, renderSplitReceipt,
 };
 if (isNode) module.exports = api; root.MenuPrint = api;
})(typeof window !== 'undefined' ? window : globalThis);
