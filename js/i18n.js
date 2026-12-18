// i18n: UI strings + localized-field picking. English is the fallback for any
// missing key, so a gap shows English rather than "undefined".
(function (root) {
  const STRINGS = {
    en: {
      lang: 'Language', menu: 'Menu', table: 'Table',
      open: 'Open now', closed: 'Closed now',
      closesAt: 'Closes {time}', opensAt: 'Opens {time}', opensDay: 'Opens {day} at {time}',
      closedNotice: 'The restaurant is closed right now. Orders resume {when}.',
      filterAllergens: 'Filter allergens', clear: 'Clear', hiddenCount: '{n} hidden',
      add: 'Add', unavailable: 'Unavailable', customize: 'Customize',
      options: 'Options', note: 'Note (optional)',
      notePlaceholder: 'E.g. no onions, extra spicy', qty: 'Quantity',
      addToOrder: 'Add to order', cancel: 'Cancel',
      cart: 'Your order', empty: 'Your cart is empty', emptyHint: 'Tap a dish to add it.',
      subtotal: 'Subtotal', total: 'Total', checkout: 'Send order on WhatsApp',
      setNumber: 'Add the restaurant WhatsApp number in the owner console to enable ordering.',
      when: 'When?', asap: 'As soon as possible', chooseTime: 'Choose a time', pickupTime: 'Pickup time',
      remove: 'Remove', ownerConsole: 'Owner console',
      previewOrder: 'Preview order message', copy: 'Copy', copied: 'Copied',
      'order.table': 'Table', 'order.time': 'Pickup time', 'order.total': 'Total',
      'day.mon': 'Monday', 'day.tue': 'Tuesday', 'day.wed': 'Wednesday', 'day.thu': 'Thursday',
      'day.fri': 'Friday', 'day.sat': 'Saturday', 'day.sun': 'Sunday',
      'allergen.nuts': 'Nuts', 'allergen.gluten': 'Gluten', 'allergen.sesame': 'Sesame',
      'allergen.dairy': 'Dairy', 'allergen.eggs': 'Eggs', 'allergen.fish': 'Fish',
      'allergen.shellfish': 'Shellfish', 'allergen.soy': 'Soy', 'allergen.celery': 'Celery',
      'allergen.mustard': 'Mustard',
    },
    ar: {
      lang: 'اللغة', menu: 'القائمة', table: 'طاولة',
      open: 'مفتوح الآن', closed: 'مغلق الآن',
      closesAt: 'يُغلق {time}', opensAt: 'يفتح {time}', opensDay: 'يفتح {day} {time}',
      closedNotice: 'المطعم مغلق الآن. نستقبل الطلبات {when}.',
      filterAllergens: 'تصفية مسببات الحساسية', clear: 'مسح', hiddenCount: 'مخفي: {n}',
      add: 'أضف', unavailable: 'غير متوفر', customize: 'تخصيص',
      options: 'الخيارات', note: 'ملاحظة (اختياري)',
      notePlaceholder: 'مثلاً: بدون بصل، حار زيادة', qty: 'الكمية',
      addToOrder: 'أضف إلى الطلب', cancel: 'إلغاء',
      cart: 'طلبك', empty: 'سلتك فارغة', emptyHint: 'اضغط على طبق لإضافته.',
      subtotal: 'المجموع الفرعي', total: 'المجموع', checkout: 'أرسل الطلب عبر واتساب',
      setNumber: 'أضف رقم واتساب المطعم من لوحة المالك لتفعيل الطلب.',
      when: 'متى؟', asap: 'في أقرب وقت', chooseTime: 'اختر وقتاً', pickupTime: 'وقت الاستلام',
      remove: 'حذف', ownerConsole: 'لوحة المالك',
      previewOrder: 'معاينة رسالة الطلب', copy: 'نسخ', copied: 'تم النسخ',
      'order.table': 'طاولة', 'order.time': 'وقت الاستلام', 'order.total': 'المجموع',
      'day.mon': 'الاثنين', 'day.tue': 'الثلاثاء', 'day.wed': 'الأربعاء', 'day.thu': 'الخميس',
      'day.fri': 'الجمعة', 'day.sat': 'السبت', 'day.sun': 'الأحد',
      'allergen.nuts': 'المكسرات', 'allergen.gluten': 'الغلوتين', 'allergen.sesame': 'السمسم',
      'allergen.dairy': 'الحليب ومشتقاته', 'allergen.eggs': 'البيض', 'allergen.fish': 'السمك',
      'allergen.shellfish': 'المحار', 'allergen.soy': 'الصويا', 'allergen.celery': 'الكرفس',
      'allergen.mustard': 'الخردل',
    },
    fr: {
      lang: 'Langue', menu: 'Carte', table: 'Table',
      open: 'Ouvert', closed: 'Fermé',
      closesAt: 'Ferme à {time}', opensAt: 'Ouvre à {time}', opensDay: 'Ouvre {day} à {time}',
      closedNotice: 'Le restaurant est fermé. Les commandes reprennent {when}.',
      filterAllergens: 'Filtrer les allergènes', clear: 'Effacer', hiddenCount: 'masqués : {n}',
      add: 'Ajouter', unavailable: 'Indisponible', customize: 'Personnaliser',
      options: 'Options', note: 'Note (facultatif)',
      notePlaceholder: 'Ex. : sans oignons, bien épicé', qty: 'Quantité',
      addToOrder: 'Ajouter à la commande', cancel: 'Annuler',
      cart: 'Votre commande', empty: 'Votre panier est vide', emptyHint: 'Touchez un plat pour l’ajouter.',
      subtotal: 'Sous-total', total: 'Total', checkout: 'Envoyer via WhatsApp',
      setNumber: 'Ajoutez le numéro WhatsApp du restaurant dans la console du restaurateur.',
      when: 'Quand ?', asap: 'Dès que possible', chooseTime: 'Choisir une heure', pickupTime: 'Heure de retrait',
      remove: 'Retirer', ownerConsole: 'Console du restaurateur',
      previewOrder: 'Aperçu du message', copy: 'Copier', copied: 'Copié',
      'order.table': 'Table', 'order.time': 'Heure de retrait', 'order.total': 'Total',
      'day.mon': 'lundi', 'day.tue': 'mardi', 'day.wed': 'mercredi', 'day.thu': 'jeudi',
      'day.fri': 'vendredi', 'day.sat': 'samedi', 'day.sun': 'dimanche',
      'allergen.nuts': 'Fruits à coque', 'allergen.gluten': 'Gluten', 'allergen.sesame': 'Sésame',
      'allergen.dairy': 'Laitier', 'allergen.eggs': 'Œufs', 'allergen.fish': 'Poisson',
      'allergen.shellfish': 'Crustacés', 'allergen.soy': 'Soja', 'allergen.celery': 'Céleri',
      'allergen.mustard': 'Moutarde',
    },
    es: {
      lang: 'Idioma', menu: 'Carta', table: 'Mesa',
      open: 'Abierto', closed: 'Cerrado',
      closesAt: 'Cierra a las {time}', opensAt: 'Abre a las {time}', opensDay: 'Abre {day} a las {time}',
      closedNotice: 'El restaurante está cerrado. Los pedidos se reanudan {when}.',
      filterAllergens: 'Filtrar alérgenos', clear: 'Borrar', hiddenCount: 'ocultos: {n}',
      add: 'Añadir', unavailable: 'No disponible', customize: 'Personalizar',
      options: 'Opciones', note: 'Nota (opcional)',
      notePlaceholder: 'Ej.: sin cebolla, muy picante', qty: 'Cantidad',
      addToOrder: 'Añadir al pedido', cancel: 'Cancelar',
      cart: 'Tu pedido', empty: 'Tu carrito está vacío', emptyHint: 'Toca un plato para añadirlo.',
      subtotal: 'Subtotal', total: 'Total', checkout: 'Enviar por WhatsApp',
      setNumber: 'Añade el número de WhatsApp del restaurante en la consola del propietario.',
      when: '¿Cuándo?', asap: 'Lo antes posible', chooseTime: 'Elegir una hora', pickupTime: 'Hora de recogida',
      remove: 'Quitar', ownerConsole: 'Consola del propietario',
      previewOrder: 'Ver el mensaje del pedido', copy: 'Copiar', copied: 'Copiado',
      'order.table': 'Mesa', 'order.time': 'Hora de recogida', 'order.total': 'Total',
      'day.mon': 'lunes', 'day.tue': 'martes', 'day.wed': 'miércoles', 'day.thu': 'jueves',
      'day.fri': 'viernes', 'day.sat': 'sábado', 'day.sun': 'domingo',
      'allergen.nuts': 'Frutos secos', 'allergen.gluten': 'Gluten', 'allergen.sesame': 'Sésamo',
      'allergen.dairy': 'Lácteos', 'allergen.eggs': 'Huevos', 'allergen.fish': 'Pescado',
      'allergen.shellfish': 'Marisco', 'allergen.soy': 'Soja', 'allergen.celery': 'Apio',
      'allergen.mustard': 'Mostaza',
    },
  };

  const LOCALES = ['en', 'ar', 'fr', 'es'];

  function t(lang, key, vars) {
    const table = STRINGS[lang] || STRINGS.en;
    let text = table[key];
    if (text === undefined || text === '') text = STRINGS.en[key];
    if (text === undefined) text = key;
    if (vars) {
      text = text.replace(/\{(\w+)\}/g, (match, name) =>
        Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
      );
    }
    return text;
  }

  function dirFor(lang) { return lang === 'ar' ? 'rtl' : 'ltr'; }

  function pickName(localized, lang) {
    if (!localized) return '';
    if (typeof localized === 'string') return localized;
    return localized[lang] || localized.en || Object.values(localized)[0] || '';
  }

  function isLocale(lang) { return LOCALES.indexOf(lang) !== -1; }

  const api = { t, dirFor, pickName, isLocale, STRINGS, LOCALES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuI18n = api;
})(typeof window !== 'undefined' ? window : globalThis);
