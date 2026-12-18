// Ticket: one order as the kitchen sees it. The model and its text form are
// pure; render() builds the DOM that the print stylesheet isolates.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const i18n = isNode ? require('./i18n.js') : root.MenuI18n;
 const money = isNode ? require('./money.js') : root.MenuMoney;
 function whenText(atMs, tz, lang) {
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
  return {
   restaurant: i18n.pickName(restaurant.name, lang), table: String(o.table || ''), when: whenText(o.atMs, given.tz, lang),
   timing, lines, totalMinor: Number.isInteger(o.totalMinor) ? o.totalMinor : 0,
   currency: o.currency || restaurant.currency || 'MAD', queued: o.status === 'queued', lang, dir: i18n.dirFor(lang),
  };
 }
 function text(model) {
  const t = (key, vars) => i18n.t(model.lang, key, vars), out = [model.restaurant];
  if (model.table) out.push(t('table') + ' ' + model.table);
  out.push(model.when + ' · ' + model.timing);
  if (model.queued) out.push(t('ticketQueued'));
  out.push('—');
  for (const line of model.lines) {
   out.push(line.qty + ' × ' + line.name);
   if (line.options) out.push('   ' + line.options);
   if (line.note) out.push('   ↳ ' + line.note);
  }
  out.push('—', t('total') + ': ' + money.formatMoney(model.totalMinor, model.currency, model.lang));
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
  foot.append(el('span', '', t('total')), el('strong', '', money.formatMoney(model.totalMinor, model.currency, model.lang)));
  article.append(head, list, foot);
  return article;
 }
 const api = { build, text, render, whenText };
 if (isNode) module.exports = api; root.MenuTicket = api;
})(typeof window !== 'undefined' ? window : globalThis);
