// Demo seed data. This is the starting menu for a fresh browser; after the
// owner edits anything in the owner console, the live menu lives in
// localStorage and this file is only the fallback / "reset to demo" source.
(function (root) {
  const RESTAURANT = {
    id: 'demo',
    name: { en: 'Café Atlas', ar: 'مقهى الأطلس', fr: 'Café Atlas', es: 'Café Atlas' },
    // International format, digits only. Empty = ordering disabled until the
    // owner sets it in the owner console (no real number is shipped here).
    whatsapp: '',
    currency: 'MAD',
    locales: ['en', 'ar', 'fr', 'es'],
    timezone: 'Africa/Casablanca',
    // Optional absolute base URL for printed QR codes, e.g.
    // "https://yassir123reklaoui.github.io/menu/". Empty = derive from the
    // current page when it is served over http(s).
    baseUrl: '',
    tables: ['1', '2', '3', '4', '5', '6', '7', '8'],
    // Split shifts, and a kitchen that closes after midnight (18:00 -> 02:00).
    hours: {
      mon: [],
      tue: [['11:30', '15:00'], ['18:00', '02:00']],
      wed: [['11:30', '15:00'], ['18:00', '02:00']],
      thu: [['11:30', '15:00'], ['18:00', '02:00']],
      fri: [['11:30', '15:00'], ['18:00', '02:00']],
      sat: [['11:30', '16:00'], ['18:00', '02:00']],
      sun: [['11:30', '16:00'], ['18:00', '02:00']],
    },
  };

  const CATEGORIES = [
    { id: 'breakfast', sort: 1, name: { en: 'Breakfast', ar: 'الفطور', fr: 'Petit-déjeuner', es: 'Desayuno' } },
    { id: 'mains', sort: 2, name: { en: 'Mains', ar: 'الأطباق الرئيسية', fr: 'Plats', es: 'Platos' } },
    { id: 'drinks', sort: 3, name: { en: 'Drinks', ar: 'المشروبات', fr: 'Boissons', es: 'Bebidas' } },
    { id: 'desserts', sort: 4, name: { en: 'Desserts', ar: 'الحلويات', fr: 'Desserts', es: 'Postres' } },
  ];

  const ITEMS = [
    {
      id: 'msemen', categoryId: 'breakfast', priceMinor: 2000, allergens: ['gluten'], available: true,
      name: { en: 'Msemen', ar: 'مسمن', fr: 'Msemen', es: 'Msemen' },
      desc: {
        en: 'Layered flatbread, honey and butter.', ar: 'فطائر مطوية بالعسل والزبدة.',
        fr: 'Crêpe feuilletée, miel et beurre.', es: 'Masa hojaldrada, miel y mantequilla.',
      },
      options: [
        {
          id: 'size', required: true, name: { en: 'Size', ar: 'الحجم', fr: 'Taille', es: 'Tamaño' },
          choices: [
            { id: 'single', name: { en: 'Single', ar: 'واحد', fr: 'Un', es: 'Uno' }, priceDeltaMinor: 0 },
            { id: 'double', name: { en: 'Double', ar: 'مزدوج', fr: 'Double', es: 'Doble' }, priceDeltaMinor: 1200 },
          ],
        },
      ],
    },
    {
      id: 'beghrir', categoryId: 'breakfast', priceMinor: 2200, allergens: ['gluten', 'eggs', 'dairy'], available: true,
      name: { en: 'Beghrir', ar: 'بغرير', fr: 'Beghrir', es: 'Beghrir' },
      desc: {
        en: 'Thousand-hole pancakes with honey.', ar: 'رقائق بالعسل.', fr: 'Crêpes mille trous au miel.', es: 'Tortitas con miel.',
      },
      options: [],
    },
    {
      id: 'tagine', categoryId: 'mains', priceMinor: 6500, allergens: [], available: true,
      name: { en: 'Chicken Tagine', ar: 'طاجين الدجاج', fr: 'Tajine de poulet', es: 'Tajín de pollo' },
      desc: {
        en: 'Preserved lemon, olives, saffron.', ar: 'ليمون مخلل وزيتون وزعفران.',
        fr: 'Citron confit, olives, safran.', es: 'Limón en conserva, aceitunas, azafrán.',
      },
      options: [
        {
          id: 'size', required: true, name: { en: 'Size', ar: 'الحجم', fr: 'Taille', es: 'Tamaño' },
          choices: [
            { id: 'normal', name: { en: 'Normal', ar: 'عادي', fr: 'Normal', es: 'Normal' }, priceDeltaMinor: 0 },
            { id: 'large', name: { en: 'Large', ar: 'كبير', fr: 'Grand', es: 'Grande' }, priceDeltaMinor: 1500 },
          ],
        },
        {
          id: 'spice', required: false, name: { en: 'Spice', ar: 'الحرارة', fr: 'Épices', es: 'Picante' },
          choices: [
            { id: 'mild', name: { en: 'Mild', ar: 'خفيف', fr: 'Doux', es: 'Suave' }, priceDeltaMinor: 0 },
            { id: 'hot', name: { en: 'Hot', ar: 'حار', fr: 'Fort', es: 'Picante' }, priceDeltaMinor: 0 },
          ],
        },
      ],
    },
    {
      id: 'couscous', categoryId: 'mains', priceMinor: 7000, allergens: ['gluten'], available: true,
      name: { en: 'Beef Couscous', ar: 'كسكس باللحم', fr: 'Couscous au bœuf', es: 'Cuscús de ternera' },
      desc: {
        en: 'Seven vegetables, chickpeas.', ar: 'سبع خضار وحمص.',
        fr: 'Sept légumes, pois chiches.', es: 'Siete verduras, garbanzos.',
      },
      options: [
        {
          id: 'portion', required: true, name: { en: 'Portion', ar: 'الحصة', fr: 'Portion', es: 'Ración' },
          choices: [
            { id: 'single', name: { en: 'Single', ar: 'فردي', fr: 'Individuel', es: 'Individual' }, priceDeltaMinor: 0 },
            { id: 'double', name: { en: 'Double', ar: 'مزدوج', fr: 'Double', es: 'Doble' }, priceDeltaMinor: 2500 },
          ],
        },
      ],
    },
    {
      id: 'harira', categoryId: 'mains', priceMinor: 2500, allergens: ['gluten', 'celery'], available: true,
      name: { en: 'Harira Soup', ar: 'حريرة', fr: 'Soupe harira', es: 'Sopa harira' },
      desc: {
        en: 'Tomato, lentils, herbs.', ar: 'طماطم وعدس وأعشاب.',
        fr: 'Tomate, lentilles, herbes.', es: 'Tomate, lentejas, hierbas.',
      },
      options: [
        {
          id: 'size', required: false, name: { en: 'Size', ar: 'الحجم', fr: 'Taille', es: 'Tamaño' },
          choices: [
            { id: 'bowl', name: { en: 'Bowl', ar: 'طبق', fr: 'Bol', es: 'Bol' }, priceDeltaMinor: 0 },
            { id: 'large', name: { en: 'Large', ar: 'كبير', fr: 'Grand', es: 'Grande' }, priceDeltaMinor: 1000 },
          ],
        },
      ],
    },
    {
      id: 'mint-tea', categoryId: 'drinks', priceMinor: 1500, allergens: [], available: true,
      name: { en: 'Mint Tea', ar: 'أتاي بالنعناع', fr: 'Thé à la menthe', es: 'Té de menta' },
      desc: {
        en: 'Fresh mint, poured high.', ar: 'نعناع طازج، يُصب من علو.',
        fr: 'Menthe fraîche, versé de haut.', es: 'Menta fresca, servido desde lo alto.',
      },
      options: [
        {
          id: 'size', required: true, name: { en: 'Size', ar: 'الحجم', fr: 'Taille', es: 'Tamaño' },
          choices: [
            { id: 'glass', name: { en: 'Glass', ar: 'كأس', fr: 'Verre', es: 'Vaso' }, priceDeltaMinor: 0 },
            { id: 'pot', name: { en: 'Pot', ar: 'براد', fr: 'Théière', es: 'Tetera' }, priceDeltaMinor: 800 },
          ],
        },
        {
          id: 'sugar', required: false, name: { en: 'Sugar', ar: 'السكر', fr: 'Sucre', es: 'Azúcar' },
          choices: [
            { id: 'none', name: { en: 'No sugar', ar: 'بدون سكر', fr: 'Sans sucre', es: 'Sin azúcar' }, priceDeltaMinor: 0 },
            { id: 'light', name: { en: 'Light', ar: 'قليل', fr: 'Léger', es: 'Poco' }, priceDeltaMinor: 0 },
            { id: 'normal', name: { en: 'Normal', ar: 'عادي', fr: 'Normal', es: 'Normal' }, priceDeltaMinor: 0 },
          ],
        },
      ],
    },
    {
      id: 'orange-juice', categoryId: 'drinks', priceMinor: 2000, allergens: [], available: true,
      name: { en: 'Orange Juice', ar: 'عصير البرتقال', fr: "Jus d'orange", es: 'Zumo de naranja' },
      desc: {
        en: 'Freshly squeezed.', ar: 'معصور طازجاً.', fr: 'Pressé frais.', es: 'Recién exprimido.',
      },
      options: [
        {
          id: 'size', required: true, name: { en: 'Size', ar: 'الحجم', fr: 'Taille', es: 'Tamaño' },
          choices: [
            { id: 'small', name: { en: 'Small', ar: 'صغير', fr: 'Petit', es: 'Pequeño' }, priceDeltaMinor: 0 },
            { id: 'large', name: { en: 'Large', ar: 'كبير', fr: 'Grand', es: 'Grande' }, priceDeltaMinor: 700 },
          ],
        },
      ],
    },
    {
      id: 'briouat', categoryId: 'desserts', priceMinor: 2400, allergens: ['nuts', 'sesame', 'gluten'], available: true,
      name: { en: 'Almond Briouat', ar: 'بريوات باللوز', fr: 'Briouat aux amandes', es: 'Briouat de almendra' },
      desc: {
        en: 'Almond paste, honey, sesame.', ar: 'حشوة اللوز والعسل والسمسم.',
        fr: 'Pâte d’amande, miel, sésame.', es: 'Pasta de almendra, miel, sésamo.',
      },
      options: [],
    },
    {
      id: 'chebakia', categoryId: 'desserts', priceMinor: 1800, allergens: ['gluten', 'sesame', 'nuts'], available: false,
      name: { en: 'Chebakia', ar: 'الشباكية', fr: 'Chebakia', es: 'Chebakia' },
      desc: {
        en: 'Sesame, honey, orange blossom.', ar: 'سمسم وعسل وماء الزهر.',
        fr: 'Sésame, miel, fleur d’oranger.', es: 'Sésamo, miel, azahar.',
      },
      options: [],
    },
  ];

  const api = { RESTAURANT, CATEGORIES, ITEMS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuData = api;
})(typeof window !== 'undefined' ? window : globalThis);
