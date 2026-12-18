// Order: build the plain-text WhatsApp message. Pure functions.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports; const money = isNode ? require('./money.js') : root.MenuMoney;
 const i18n = isNode ? require('./i18n.js') : root.MenuI18n;
 function buildOrderMessage({ restaurant, lines, table, totalMinor, lang, timing, subtotalMinor, discountMinor, code }) {
  const locale = lang || 'en'; const currency = restaurant.currency;
  const t = (key) => i18n.t(locale, key); const out = []; out.push('🍽️ ' + i18n.pickName(restaurant.name, locale));
  if (table) out.push(t('order.table') + ': ' + table); if (timing) {
   const label = timing.asap ? i18n.t(locale, 'asap') : (timing.label || ''); if (label) out.push(t('order.time') + ': ' + label);
  }
  out.push('—'); for (const l of lines) {
   const name = l.optionsLabel ? l.name + ' (' + l.optionsLabel + ')' : l.name; out.push(
    l.qty + ' × ' + name + ' — ' +
    money.formatMoney(l.priceMinor * l.qty, currency, locale)
   ); if (l.note) out.push('   ↳ ' + l.note);
  }
  out.push('—');
  if (Number.isInteger(discountMinor) && discountMinor > 0 && Number.isInteger(subtotalMinor)) {
   out.push(t('subtotal') + ': ' + money.formatMoney(subtotalMinor, currency, locale));
   out.push(i18n.t(locale, 'order.discount', { code: code || '' }) + ': −' + money.formatMoney(discountMinor, currency, locale));
  }
  out.push(t('order.total') + ': ' + money.formatMoney(totalMinor, currency, locale)); return out.join('\n');
 }
 function whatsappUrl(number, message) {
  const digits = String(number || '').replace(/\D/g, ''); if (!digits) return null;
  return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(message);
 }
 const api = { buildOrderMessage, whatsappUrl }; if (isNode) module.exports = api; root.MenuOrder = api;
})(typeof window !== 'undefined' ? window : globalThis);
