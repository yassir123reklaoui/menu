// Demo seed; after the first owner edit the live menu lives in localStorage.
(function (root) {
 const L = (en, ar, fr, es) => ({ en, ar, fr, es }); const H = [['11:30', '15:00'], ['18:00', '02:00']]; const RESTAURANT = {
  id: 'demo', name: L('Café Atlas','مقهى الأطلس','Café Atlas','Café Atlas'), whatsapp: '', currency: 'MAD',
  // Round 11: where the restaurant is, for the discovery home. A real owner
  // sets this in the console; the seed sits in Tétouan's medina.
  city: 'Tétouan', country: 'MA', lat: 35.5785, lng: -5.3684, photo: 'photos/categories/tagine.webp',
  cuisines: ['moroccan', 'cafe'], slug: 'cafe-atlas',
  locales: ['en', 'ar', 'fr', 'es'], timezone: 'Africa/Casablanca', baseUrl: '', tables: ['1', '2', '3', '4', '5', '6', '7', '8'],
  hours: { mon: [], tue: H, wed: H, thu: H, fri: H,
   sat: [['11:30', '16:00'], ['18:00', '02:00']], sun: [['11:30', '16:00'], ['18:00', '02:00']] },
 }; // Round 17: each category carries a tile photo from the bundled generated
 // set, with alt text in all four languages and a focal point. An owner who
 // clears the photo falls back to a dish photo, then to the inline icon.
 const CATEGORIES = [
  { id: 'breakfast', sort: 1, name: L('Breakfast','الفطور','Petit-déjeuner','Desayuno'),
   photo: 'photos/categories/breakfast.webp', focal: { x: 0.5, y: 0.55 },
   alt: L('A breakfast bowl with fruit', 'طبق فطور مع الفواكه', 'Un bol de petit-déjeuner aux fruits', 'Un bol de desayuno con fruta') },
  { id: 'mains', sort: 2, name: L('Mains','الأطباق الرئيسية','Plats','Platos'),
   photo: 'photos/categories/mains.webp', focal: { x: 0.5, y: 0.55 },
   alt: L('A warm main dish', 'طبق رئيسي ساخن', 'Un plat chaud', 'Un plato caliente') },
  { id: 'drinks', sort: 3, name: L('Drinks','المشروبات','Boissons','Bebidas'),
   photo: 'photos/categories/drinks.webp', focal: { x: 0.5, y: 0.55 },
   alt: L('A cold drink in a glass', 'مشروب بارد في كأس', 'Une boisson fraîche dans un verre', 'Una bebida fría en un vaso') },
  { id: 'desserts', sort: 4, name: L('Desserts','الحلويات','Desserts','Postres'),
   photo: 'photos/categories/desserts.webp', focal: { x: 0.5, y: 0.55 },
   alt: L('A slice of cake', 'قطعة كعك', 'Une part de gâteau', 'Un trozo de pastel') },
 ]; const ITEMS = [
  { id: 'msemen', categoryId: 'breakfast', priceMinor: 2000, allergens: ['gluten'], available: true, photoUrl: 'photos/dish-msemen.webp',
   name: L('Msemen','مسمن','Msemen','Msemen'), desc: L('Layered flatbread, honey and butter.','فطائر مطوية بالعسل والزبدة.','Crêpe feuilletée, miel et beurre.','Masa hojaldrada, miel y mantequilla.'),
   options: [
    { id: 'size', required: true, name: L('Size','الحجم','Taille','Tamaño'), choices: [
     { id: 'single', name: L('Single','واحد','Un','Uno'), priceDeltaMinor: 0, default: true },
     { id: 'double', name: L('Double','مزدوج','Double','Doble'), priceDeltaMinor: 1200 },
    ] },
   ] },
  { id: 'beghrir', categoryId: 'breakfast', priceMinor: 2200, allergens: ['gluten', 'eggs', 'dairy'], available: true, photoUrl: 'photos/categories/pastries.webp',
   name: L('Beghrir','بغرير','Beghrir','Beghrir'), desc: L('Thousand-hole pancakes with honey.','رقائق بالعسل.','Crêpes mille trous au miel.','Tortitas con miel.'),
   options: [] },
  { id: 'tagine', categoryId: 'mains', priceMinor: 6500, allergens: [], available: true, special: true, photoUrl: 'photos/categories/tagine.webp',
   name: L('Chicken Tagine','طاجين الدجاج','Tajine de poulet','Tajín de pollo'), desc: L('Preserved lemon, olives, saffron.','ليمون مخلل وزيتون وزعفران.','Citron confit, olives, safran.','Limón en conserva, aceitunas, azafrán.'),
   options: [
    { id: 'size', required: true, name: L('Size','الحجم','Taille','Tamaño'), choices: [
     { id: 'normal', name: L('Normal','عادي','Normal','Normal'), priceDeltaMinor: 0, default: true },
     { id: 'large', name: L('Large','كبير','Grand','Grande'), priceDeltaMinor: 1500 },
    ] }, { id: 'spice', required: false, name: L('Spice','الحرارة','Épices','Picante'), choices: [
     { id: 'mild', name: L('Mild','خفيف','Doux','Suave'), priceDeltaMinor: 0 },
     { id: 'hot', name: L('Hot','حار','Fort','Picante'), priceDeltaMinor: 0 },
    ] },
   ] },
  { id: 'couscous', categoryId: 'mains', priceMinor: 7000, allergens: ['gluten'], available: true, special: true, photoUrl: 'photos/dish-tagine.webp',
   name: L('Beef Couscous','كسكس باللحم','Couscous au bœuf','Cuscús de ternera'), desc: L('Seven vegetables, chickpeas.','سبع خضار وحمص.','Sept légumes, pois chiches.','Siete verduras, garbanzos.'),
   options: [
    { id: 'portion', required: true, name: L('Portion','الحصة','Portion','Ración'), choices: [
     { id: 'single', name: L('Single','فردي','Individuel','Individual'), priceDeltaMinor: 0, default: true },
     { id: 'double', name: L('Double','مزدوج','Double','Doble'), priceDeltaMinor: 2500 },
    ] },
   ] },
  { id: 'harira', categoryId: 'mains', priceMinor: 2500, allergens: ['gluten', 'celery'], available: true, photoUrl: 'photos/dish-harira.webp',
   name: L('Harira Soup','حريرة','Soupe harira','Sopa harira'), desc: L('Tomato, lentils, herbs.','طماطم وعدس وأعشاب.','Tomate, lentilles, herbes.','Tomate, lentejas, hierbas.'),
   options: [
    { id: 'size', required: false, name: L('Size','الحجم','Taille','Tamaño'), choices: [
     { id: 'bowl', name: L('Bowl','طبق','Bol','Bol'), priceDeltaMinor: 0 },
     { id: 'large', name: L('Large','كبير','Grand','Grande'), priceDeltaMinor: 1000 },
    ] },
   ] },
  { id: 'mint-tea', categoryId: 'drinks', priceMinor: 1500, allergens: [], available: true, photoUrl: 'photos/categories/coffee.webp',
   name: L('Mint Tea','أتاي بالنعناع','Thé à la menthe','Té de menta'), desc: L('Fresh mint, poured high.','نعناع طازج، يُصب من علو.','Menthe fraîche, versé de haut.','Menta fresca, servido desde lo alto.'),
   options: [
    { id: 'size', required: true, name: L('Size','الحجم','Taille','Tamaño'), choices: [
     { id: 'glass', name: L('Glass','كأس','Verre','Vaso'), priceDeltaMinor: 0, default: true },
     { id: 'pot', name: L('Pot','براد','Théière','Tetera'), priceDeltaMinor: 800 },
    ] }, { id: 'sugar', required: false, name: L('Sugar','السكر','Sucre','Azúcar'), choices: [
     { id: 'none', name: L('No sugar','بدون سكر','Sans sucre','Sin azúcar'), priceDeltaMinor: 0 },
     { id: 'light', name: L('Light','قليل','Léger','Poco'), priceDeltaMinor: 0 },
     { id: 'normal', name: L('Normal','عادي','Normal','Normal'), priceDeltaMinor: 0 },
    ] },
   ] },
  { id: 'orange-juice', categoryId: 'drinks', priceMinor: 2000, allergens: [], available: true, photoUrl: 'photos/categories/drinks.webp',
   name: L('Orange Juice','عصير البرتقال','Jus d\'orange','Zumo de naranja'), desc: L('Freshly squeezed.','معصور طازجاً.','Pressé frais.','Recién exprimido.'),
   options: [
    { id: 'size', required: true, name: L('Size','الحجم','Taille','Tamaño'), choices: [
     { id: 'small', name: L('Small','صغير','Petit','Pequeño'), priceDeltaMinor: 0, default: true },
     { id: 'large', name: L('Large','كبير','Grand','Grande'), priceDeltaMinor: 700 },
    ] },
   ] },
  { id: 'briouat', categoryId: 'desserts', priceMinor: 2400, allergens: ['nuts', 'sesame', 'gluten'], available: true, special: true, photoUrl: 'photos/dish-briouat.webp',
   name: L('Almond Briouat','بريوات باللوز','Briouat aux amandes','Briouat de almendra'), desc: L('Almond paste, honey, sesame.','حشوة اللوز والعسل والسمسم.','Pâte d’amande, miel, sésame.','Pasta de almendra, miel, sésamo.'),
   options: [] },
  { id: 'chebakia', categoryId: 'desserts', priceMinor: 1800, allergens: ['gluten', 'sesame', 'nuts'], available: false, photoUrl: 'photos/dish-chebakia.webp',
   name: L('Chebakia','الشباكية','Chebakia','Chebakia'), desc: L('Sesame, honey, orange blossom.','سمسم وعسل وماء الزهر.','Sésame, miel, fleur d’oranger.','Sésamo, miel, azahar.'),
   options: [] },
 ]; const api = { RESTAURANT, CATEGORIES, ITEMS };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuData = api;
})(typeof window !== 'undefined' ? window : globalThis);
