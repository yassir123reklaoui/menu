// Ticket: one order as the kitchen sees it. The model and its text form are
// pure; render() builds the DOM that the print stylesheet isolates.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const i18n = isNode ? require('./i18n.js') : root.MenuI18n;
 const money = isNode ? require('./money.js') : root.MenuMoney;
 function whenText(atMs, tz, lang) {
  if (!Number.isFinite(atMs)) return '';
  const opts = { timeZone: tz || 'UTC', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  if (/^ar\b/i.test(lang || '')) opts.numberingSystem = 'latn';
  const locale = lang === 'en' ? 'en-GB' : (lang || 'en');
  try { return new Intl.DateTimeFormat(locale, opts).format(new Date(atMs)); } catch (e) { return new Date(atMs).toISOString().slice(0, 16).replace('T', ' '); }
 }
 function build(order, opts) {
  const o = order || {}, given = opts || {}, lang = given.lang || 'en', restaurant = given.restaurant || {};
  const lines = (Array.isArray(o.lines) ? o.lines : []).map((line) => ({
   qty: Number.isInteger(line && line.qty) ? line.qty : 0, name: String((line && line.name) || ''),
   options: String((line && line.optionsLabel) || ''), note: String((line && line.note) || ''),
  }));
  const timing = o.timing && o.timing.asap ? i18n.t(lang, 'asap') : String((o.timing && o.timing.label) || i18n.t(lang, 'asap'));
  const moneyRows = [];
  const hasDiscount = Number.isInteger(o.discountMinor) && o.discountMinor > 0;
  const hasTax = Number.isInteger(o.taxMinor) && o.taxMinor > 0;
  const hasService = Number.isInteger(o.serviceMinor) && o.serviceMinor > 0;
  const hasDelivery = Number.isInteger(o.deliveryMinor) && o.deliveryMinor > 0;
  if ((hasDiscount || hasTax || hasService || hasDelivery) && Number.isInteger(o.subtotalMinor)) {
   moneyRows.push({ label: i18n.t(lang, 'subtotal'), minor: o.subtotalMinor, sign: '' });
   if (hasDiscount) {
    moneyRows.push({
     label: o.code ? i18n.t(lang, 'order.discount', { code: o.code }) : i18n.t(lang, 'discount'),
     minor: o.discountMinor, sign: '−',
    });
   }
   if (hasTax) {
    moneyRows.push({
     label: i18n.t(lang, o.pricesIncludeTax ? 'order.taxIncluded' : 'order.tax', { percent: o.taxPercent || 0 }),
     minor: o.taxMinor, sign: o.pricesIncludeTax ? '' : '+',
    });
   }
   if (hasService) {
    moneyRows.push({
     label: i18n.t(lang, 'order.service', { percent: o.servicePercent || 0 }),
     minor: o.serviceMinor, sign: '+',
    });
   }
   if (hasDelivery) {
    moneyRows.push({ label: i18n.t(lang, 'order.deliveryFee'), minor: o.deliveryMinor, sign: '+' });
   }
  }
  return {
   restaurant: i18n.pickName(restaurant.name, lang), table: String(o.table || ''), when: whenText(o.atMs, given.tz, lang),
   guest: String(o.guestName || ''), phone: String(o.guestPhone || ''),
   mode: o.mode === 'delivery' ? 'delivery' : 'pickup', address: String(o.address || ''),
   timing, lines, moneyRows, totalMinor: Number.isInteger(o.totalMinor) ? o.totalMinor : 0,
   currency: o.currency || restaurant.currency || 'MAD', queued: o.status === 'queued', lang, dir: i18n.dirFor(lang),
  };
 }
 function text(model) {
  const t = (key, vars) => i18n.t(model.lang, key, vars), out = [model.restaurant];
  if (model.table) out.push(t('table') + ' ' + model.table);
  if (model.guest) out.push(t('order.guest') + ': ' + model.guest);
  if (model.phone) out.push(t('order.phone') + ': ' + model.phone);
  if (model.mode === 'delivery') out.push(t('order.modeDelivery') + (model.address ? ': ' + model.address : ''));
  out.push(model.when + ' · ' + model.timing);
  if (model.queued) out.push(t('ticketQueued'));
  out.push('—');
  for (const line of model.lines) {
   out.push(line.qty + ' × ' + line.name);
   if (line.options) out.push('   ' + line.options);
   if (line.note) out.push('   ↳ ' + line.note);
  }
  out.push('—');
  for (const row of model.moneyRows || []) {
   out.push(row.label + ': ' + row.sign + money.formatMoney(row.minor, model.currency, model.lang));
  }
  out.push(t('total') + ': ' + money.formatMoney(model.totalMinor, model.currency, model.lang));
  return out.join('\n');
 }
 function render(model, doc) {
  const d = doc || (typeof document === 'undefined' ? null : document); if (!d) return null;
  const t = (key) => i18n.t(model.lang, key);
  const el = (tag, cls, txt) => { const node = d.createElement(tag); if (cls) node.className = cls; if (txt !== undefined) node.textContent = txt; return node; };
  const article = el('article', 'ticket'); article.setAttribute('dir', model.dir);
  const head = el('header', 'ticket-head');
  head.append(el('h1', '', model.restaurant));
  if (model.table) head.append(el('p', 'ticket-meta', t('table') + ' ' + model.table));
  if (model.guest) head.append(el('p', 'ticket-meta', t('order.guest') + ': ' + model.guest));
  if (model.phone) head.append(el('p', 'ticket-meta', t('order.phone') + ': ' + model.phone));
  if (model.mode === 'delivery') {
   head.append(el('p', 'ticket-meta', t('order.modeDelivery') + (model.address ? ': ' + model.address : '')));
  }
  head.append(el('p', 'ticket-meta', model.when + ' · ' + model.timing));
  if (model.queued) head.append(el('p', 'ticket-queued', t('ticketQueued')));
  const list = el('ul', 'ticket-lines');
  for (const line of model.lines) {
   const item = el('li'); item.append(el('b', 'ticket-qty', line.qty + '×'), el('span', 'ticket-name', line.name));
   if (line.options) item.append(el('span', 'ticket-options', line.options));
   if (line.note) item.append(el('em', 'ticket-note', '↳ ' + line.note));
   list.append(item);
  }
  const foot = el('footer', 'ticket-foot');
  for (const row of model.moneyRows || []) {
   const line = el('p', 'ticket-money');
   line.append(el('span', '', row.label),
    el('span', '', row.sign + money.formatMoney(row.minor, model.currency, model.lang)));
   foot.appendChild(line);
  }
  const total = el('p', 'ticket-total');
  total.append(el('span', '', t('total')), el('strong', '', money.formatMoney(model.totalMinor, model.currency, model.lang)));
  foot.appendChild(total);
  article.append(head, list, foot);
  return article;
 }
 const api = { build, text, render, whenText };
 if (isNode) module.exports = api; root.MenuTicket = api;
})(typeof window !== 'undefined' ? window : globalThis);
