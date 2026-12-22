// Order: build the plain-text WhatsApp message. Pure functions.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports; const money = isNode ? require('./money.js') : root.MenuMoney;
 const i18n = isNode ? require('./i18n.js') : root.MenuI18n;
 // Money lines appear only when they change the figure, so a menu with no
 // discount, no tax and no service produces exactly the round-2 message.
 function buildOrderMessage(input) {
  const { restaurant, lines, table, totalMinor, lang, timing } = input;
  const { subtotalMinor, discountMinor, code } = input;
  const { taxMinor, taxPercent, serviceMinor, servicePercent, pricesIncludeTax } = input;
  const guest = input.guest || null;
  const fulfilment = input.fulfilment || null;
  const deliveryMinor = fulfilment && Number.isInteger(fulfilment.feeMinor) && fulfilment.feeMinor > 0
   ? fulfilment.feeMinor : 0;
  const locale = lang || 'en'; const currency = restaurant.currency;
  const t = (key, vars) => i18n.t(locale, key, vars); const out = [];
  const oneLine = (v) => String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim();
  const fmt = (minor) => money.formatMoney(minor, currency, locale);
  out.push('🍽️ ' + oneLine(i18n.pickName(restaurant.name, locale)));
  if (table) out.push(t('order.table') + ': ' + oneLine(table));
  if (guest && guest.name) out.push(t('order.guest') + ': ' + oneLine(guest.name));
  if (guest && guest.phone) out.push(t('order.phone') + ': ' + oneLine(guest.phone));
  if (fulfilment && fulfilment.mode === 'delivery') {
   out.push(t('order.modeDelivery') + (fulfilment.address ? ': ' + oneLine(fulfilment.address) : ''));
  } else if (fulfilment && fulfilment.mode === 'pickup' && fulfilment.deliveryEnabled) {
   out.push(t('order.modePickup'));
  }
  if (timing) {
   const label = timing.asap ? i18n.t(locale, 'asap') : oneLine(timing.label || '');
   // "Pickup time" is wrong at a table and for a delivery; those take the
   // neutral booking.time ("Time") until order.timeTable/timeDelivery exist.
   const timeKey = table || (fulfilment && fulfilment.mode === 'delivery') ? 'booking.time' : 'order.time';
   if (label) out.push(t(timeKey) + ': ' + label);
  }
  out.push('—'); for (const l of lines) {
   const name = oneLine(l.optionsLabel ? l.name + ' (' + l.optionsLabel + ')' : l.name); out.push(
    l.qty + ' × ' + name + ' — ' + fmt(l.priceMinor * l.qty)
   ); if (l.note) out.push('   ↳ ' + oneLine(l.note));
  }
  out.push('—');
  const hasDiscount = Number.isInteger(discountMinor) && discountMinor > 0;
  const hasTax = Number.isInteger(taxMinor) && taxMinor > 0;
  const hasService = Number.isInteger(serviceMinor) && serviceMinor > 0;
  const hasDelivery = deliveryMinor > 0;
  if ((hasDiscount || hasTax || hasService || hasDelivery) && Number.isInteger(subtotalMinor)) {
   out.push(t('subtotal') + ': ' + fmt(subtotalMinor));
   if (hasDiscount) {
    // An automatic offer has no code; never print "Discount ()".
    const label = code ? t('order.discount', { code }) : t('discount');
    out.push(label + ': −' + fmt(discountMinor));
   }
   if (hasTax) {
    const label = pricesIncludeTax
     ? t('order.taxIncluded', { percent: taxPercent || 0 })
     : t('order.tax', { percent: taxPercent || 0 });
    out.push(label + ': ' + (pricesIncludeTax ? '' : '+') + fmt(taxMinor));
   }
   if (hasService) {
    out.push(t('order.service', { percent: servicePercent || 0 }) + ': +' + fmt(serviceMinor));
   }
   if (hasDelivery) out.push(t('order.deliveryFee') + ': +' + fmt(deliveryMinor));
  }
  out.push(t('order.total') + ': ' + fmt(totalMinor)); return out.join('\n');
 }
 function whatsappUrl(number, message) {
  const digits = String(number || '').replace(/\D/g, ''); if (!digits) return null;
  return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(message);
 }
 const api = { buildOrderMessage, whatsappUrl }; if (isNode) module.exports = api; root.MenuOrder = api;
})(typeof window !== 'undefined' ? window : globalThis);
