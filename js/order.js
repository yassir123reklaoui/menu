// Order: build the plain-text WhatsApp message. Pure functions.
(function (root) {
  const money = typeof module !== 'undefined' && module.exports
    ? require('./money.js')
    : root.MenuMoney;

  // lines: [{ name, qty, priceMinor }], table: string|null
  function buildOrderMessage({ restaurant, lines, table, totalMinor, lang }) {
    const locale = lang || 'en';
    const out = [];
    out.push('🍽️ ' + restaurant.name);
    if (table) out.push('Table: ' + table);
    out.push('—');
    for (const l of lines) {
      out.push(
        l.qty + ' × ' + l.name + ' — ' +
        money.formatMoney(l.priceMinor * l.qty, restaurant.currency, locale)
      );
      if (l.note) out.push('   ↳ ' + l.note);
    }
    out.push('—');
    out.push('Total: ' + money.formatMoney(totalMinor, restaurant.currency, locale));
    return out.join('\n');
  }

  function whatsappUrl(number, message) {
    const digits = String(number || '').replace(/\D/g, '');
    if (!digits) return null;
    return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(message);
  }

  const api = { buildOrderMessage, whatsappUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuOrder = api;
})(typeof window !== 'undefined' ? window : globalThis);
