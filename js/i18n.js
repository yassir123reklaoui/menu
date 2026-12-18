// i18n: UI strings + localized-field picking. Round 1 expands to full coverage.
(function (root) {
  const STRINGS = {
    en: { add: 'Add', cart: 'Your order', total: 'Total', checkout: 'Send order on WhatsApp', empty: 'Your cart is empty', table: 'Table', unavailable: 'Unavailable', setNumber: 'Set the restaurant WhatsApp number in js/data.js to enable checkout.' },
    ar: { add: 'أضف', cart: 'طلبك', total: 'المجموع', checkout: 'أرسل الطلب عبر واتساب', empty: 'سلتك فارغة', table: 'طاولة', unavailable: 'غير متوفر', setNumber: 'ضع رقم واتساب المطعم في js/data.js لتفعيل الطلب.' },
    fr: { add: 'Ajouter', cart: 'Votre commande', total: 'Total', checkout: 'Envoyer via WhatsApp', empty: 'Votre panier est vide', table: 'Table', unavailable: 'Indisponible', setNumber: 'Définissez le numéro WhatsApp du restaurant dans js/data.js.' },
    es: { add: 'Añadir', cart: 'Tu pedido', total: 'Total', checkout: 'Enviar por WhatsApp', empty: 'Tu carrito está vacío', table: 'Mesa', unavailable: 'No disponible', setNumber: 'Define el número de WhatsApp del restaurante en js/data.js.' },
  };

  function t(lang, key) {
    const table = STRINGS[lang] || STRINGS.en;
    return table[key] || STRINGS.en[key] || key;
  }

  function dirFor(lang) { return lang === 'ar' ? 'rtl' : 'ltr'; }

  function pickName(localized, lang) {
    if (!localized) return '';
    if (typeof localized === 'string') return localized;
    return localized[lang] || localized.en || Object.values(localized)[0] || '';
  }

  const api = { t, dirFor, pickName, STRINGS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuI18n = api;
})(typeof window !== 'undefined' ? window : globalThis);
