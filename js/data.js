// Demo seed data. Replace whatsapp with the restaurant's real number
// (international format, digits only) to enable checkout.
(function (root) {
  const RESTAURANT = {
    id: 'demo',
    name: 'Café Atlas',
    whatsapp: '',
    currency: 'MAD',
    locales: ['en', 'ar', 'fr', 'es'],
    timezone: 'Africa/Casablanca',
  };

  const CATEGORIES = [
    { id: 'mains', sort: 1, name: { en: 'Mains', ar: 'الأطباق الرئيسية', fr: 'Plats', es: 'Platos' } },
    { id: 'drinks', sort: 2, name: { en: 'Drinks', ar: 'المشروبات', fr: 'Boissons', es: 'Bebidas' } },
    { id: 'desserts', sort: 3, name: { en: 'Desserts', ar: 'الحلويات', fr: 'Desserts', es: 'Postres' } },
  ];

  const ITEMS = [
    { id: 'tagine', categoryId: 'mains', priceMinor: 6500, allergens: [], available: true,
      name: { en: 'Chicken Tagine', ar: 'طاجين الدجاج', fr: 'Tajine de poulet', es: 'Tajín de pollo' },
      desc: { en: 'Preserved lemon, olives, saffron.', ar: 'ليمون مخلل وزيتون وزعفران.', fr: 'Citron confit, olives, safran.', es: 'Limón en conserva, aceitunas, azafrán.' } },
    { id: 'couscous', categoryId: 'mains', priceMinor: 7000, allergens: ['gluten'], available: true,
      name: { en: 'Beef Couscous', ar: 'كسكس باللحم', fr: 'Couscous au bœuf', es: 'Cuscús de ternera' },
      desc: { en: 'Seven vegetables, chickpeas.', ar: 'سبع خضار وحمص.', fr: 'Sept légumes, pois chiches.', es: 'Siete verduras, garbanzos.' } },
    { id: 'harira', categoryId: 'mains', priceMinor: 2500, allergens: ['gluten', 'celery'], available: true,
      name: { en: 'Harira Soup', ar: 'حريرة', fr: 'Soupe harira', es: 'Sopa harira' },
      desc: { en: 'Tomato, lentils, herbs.', ar: 'طماطم وعدس وأعشاب.', fr: 'Tomate, lentilles, herbes.', es: 'Tomate, lentejas, hierbas.' } },
    { id: 'mint-tea', categoryId: 'drinks', priceMinor: 1500, allergens: [], available: true,
      name: { en: 'Mint Tea', ar: 'أتاي بالنعناع', fr: 'Thé à la menthe', es: 'Té de menta' },
      desc: { en: 'Fresh mint, poured high.', ar: 'نعناع طازج.', fr: 'Menthe fraîche.', es: 'Menta fresca.' } },
    { id: 'orange-juice', categoryId: 'drinks', priceMinor: 2000, allergens: [], available: true,
      name: { en: 'Orange Juice', ar: 'عصير البرتقال', fr: "Jus d'orange", es: 'Zumo de naranja' },
      desc: { en: 'Freshly squeezed.', ar: 'معصور طازجاً.', fr: 'Pressé frais.', es: 'Recién exprimido.' } },
    { id: 'chebakia', categoryId: 'desserts', priceMinor: 1800, allergens: ['gluten', 'sesame', 'nuts'], available: false,
      name: { en: 'Chebakia', ar: 'الشباكية', fr: 'Chebakia', es: 'Chebakia' },
      desc: { en: 'Sesame, honey, orange blossom.', ar: 'سمسم وعسل وماء الزهر.', fr: 'Sésame, miel, fleur d’oranger.', es: 'Sésamo, miel, azahar.' } },
  ];

  const api = { RESTAURANT, CATEGORIES, ITEMS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuData = api;
})(typeof window !== 'undefined' ? window : globalThis);
