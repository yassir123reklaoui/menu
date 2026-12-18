// Round 8, tasks 1 and 4: recipe plate cost / margin / food cost
// (js/costs.js) and the menu health score (js/health.js). Pure modules:
// integer minor units, missing never costs zero, fixed health weights.
const test = require('node:test');
const assert = require('node:assert/strict');
const costs = require('../js/costs.js');
const health = require('../js/health.js');

const L = (en) => ({ en, ar: en, fr: en, es: en });
const ingredient = (id, unitCostMinor, extra) => Object.assign(
  { id, name: L(id), unit: 'g', unitCostMinor }, extra || {});
const dish = (id, priceMinor, recipe, extra) => Object.assign(
  { id, categoryId: 'mains', name: L(id), priceMinor, recipe }, extra || {});

// --- costs: the acceptance case -------------------------------------------

test('a 65.00 dish costing 22.40 margins 4260 minor at 65.5%', () => {
  const ingredients = [
    ingredient('chicken', 1400), ingredient('lemon', 500), ingredient('spices', 340),
  ];
  const item = dish('tagine', 6500, [
    { ingredientId: 'chicken', qty: 1 },
    { ingredientId: 'lemon', qty: 1 },
    { ingredientId: 'spices', qty: 1 },
  ]);
  const plate = costs.plateCost(item, ingredients);
  assert.equal(plate.complete, true);
  assert.equal(plate.costMinor, 2240);
  assert.deepEqual(plate.missing, []);
  assert.deepEqual(plate.lines.map((line) => line.costMinor), [1400, 500, 340]);
  const result = costs.margin(item, ingredients);
  assert.equal(result.complete, true);
  assert.equal(result.priceMinor, 6500);
  assert.equal(result.costMinor, 2240);
  assert.equal(result.marginMinor, 4260);
  assert.equal(result.marginPct, 65.5); // 4260/6500 = 65.538.. -> 65.5
  assert.equal(result.foodCostPct, 34.5);
});

test('fractional quantities and cost-per-N (bulk price) cost exactly', () => {
  const ingredients = [
    // 50.00 buys 1000 g of flour; 200 g in the plate costs 10.00.
    ingredient('flour', 5000, { perQty: 1000 }),
    // Half an onion at 3.00 each costs 1.50.
    ingredient('onion', 300, { unit: 'piece' }),
    // 12.5 g of saffron priced per gram.
    ingredient('saffron', 40),
  ];
  const item = dish('bread', 2000, [
    { ingredientId: 'flour', qty: 200 },
    { ingredientId: 'onion', qty: 0.5 },
    { ingredientId: 'saffron', qty: 12.5 },
  ]);
  const plate = costs.plateCost(item, ingredients);
  assert.deepEqual(plate.lines.map((line) => line.costMinor), [1000, 150, 500]);
  assert.equal(plate.costMinor, 1650);
});

test('lines round half-up per line and the total is the sum of the lines', () => {
  const ingredients = [ingredient('a', 101), ingredient('b', 101), ingredient('c', 100)];
  const item = dish('x', 1000, [
    { ingredientId: 'a', qty: 0.5 }, // 50.5 -> 51
    { ingredientId: 'b', qty: 0.5 }, // 50.5 -> 51 (per line, not 101 total)
    { ingredientId: 'c', qty: 0.333 }, // 33.3 -> 33
  ]);
  const plate = costs.plateCost(item, ingredients);
  assert.deepEqual(plate.lines.map((line) => line.costMinor), [51, 51, 33]);
  assert.equal(plate.costMinor, 135);
  assert.equal(plate.costMinor,
    plate.lines.reduce((sum, line) => sum + line.costMinor, 0));
});

test('unknown and unpriced ingredients are reported, never costed as zero', () => {
  const ingredients = [ingredient('rice', 400), ingredient('truffle', null)];
  const item = dish('risotto', 9000, [
    { ingredientId: 'rice', qty: 1 },
    { ingredientId: 'truffle', qty: 2 },
    { ingredientId: 'deleted-ingredient', qty: 1 },
    { ingredientId: 'truffle', qty: 1 },
  ]);
  const plate = costs.plateCost(item, ingredients);
  assert.equal(plate.complete, false);
  assert.equal(plate.costMinor, null, 'no partial total dressed as the plate cost');
  assert.deepEqual(plate.missing, ['truffle', 'deleted-ingredient'], 'each id once, recipe order');
  assert.deepEqual(plate.lines.map((line) => line.costMinor), [400, null, null, null]);
  const result = costs.margin(item, ingredients);
  assert.equal(result.complete, false);
  assert.equal(result.marginMinor, null);
  assert.equal(result.marginPct, null);
});

test('an empty or absent recipe is incomplete, not free', () => {
  for (const item of [dish('a', 1000, []), dish('b', 1000, undefined), { id: 'c', priceMinor: 1000 }]) {
    const plate = costs.plateCost(item, []);
    assert.equal(plate.complete, false);
    assert.equal(plate.costMinor, null);
    assert.deepEqual(plate.lines, []);
    assert.deepEqual(plate.missing, []);
  }
});

test('a free dish margins in minor units with null percentages; a losing dish goes negative', () => {
  const ingredients = [ingredient('rice', 400)];
  const free = costs.margin(dish('sample', 0, [{ ingredientId: 'rice', qty: 1 }]), ingredients);
  assert.equal(free.complete, true);
  assert.equal(free.marginMinor, -400);
  assert.equal(free.marginPct, null);
  assert.equal(free.foodCostPct, null);
  const losing = costs.margin(dish('loss', 800, [{ ingredientId: 'rice', qty: 3 }]), ingredients);
  assert.equal(losing.marginMinor, -400);
  assert.equal(losing.marginPct, -50);
  assert.equal(losing.foodCostPct, 150);
  const unpricedDish = costs.margin({ id: 'x', recipe: [{ ingredientId: 'rice', qty: 1 }] }, ingredients);
  assert.equal(unpricedDish.complete, false);
  assert.equal(unpricedDish.priceMinor, null);
  assert.equal(unpricedDish.costMinor, 400, 'the known cost is still reported');
});

test('margin percentage rounds half-up to one decimal', () => {
  const ingredients = [ingredient('base', 0)];
  // margin 1225 on 10000 = 12.25% -> 12.3; margin 1224 = 12.24% -> 12.2.
  const up = costs.margin(dish('a', 10000, [{ ingredientId: 'base', qty: 1 }]),
    [ingredient('base', 8775)]);
  assert.equal(up.marginPct, 12.3);
  const down = costs.margin(dish('b', 10000, [{ ingredientId: 'base', qty: 1 }]),
    [ingredient('base', 8776)]);
  assert.equal(down.marginPct, 12.2);
  assert.equal(ingredients.length, 1);
});

// --- costs: validation ------------------------------------------------------

test('validateIngredients accepts priced, unpriced and per-N; absent is valid', () => {
  assert.deepEqual(costs.validateIngredients(undefined), []);
  assert.deepEqual(costs.validateIngredients(null), []);
  assert.deepEqual(costs.validateIngredients([]), []);
  assert.deepEqual(costs.validateIngredients([
    ingredient('flour', 5000, { perQty: 1000 }),
    ingredient('truffle', null),
    ingredient('free-herb', 0),
    { id: 'plain', name: 'Plain name', unit: 'piece', unitCostMinor: 10 },
  ]), []);
});

test('validateIngredients names every problem with its path', () => {
  const errors = costs.validateIngredients([
    ingredient('flour', 5000),
    ingredient('flour', 100), // duplicate id
    { id: '', name: L('x'), unit: 'g', unitCostMinor: 1 },
    { id: 'noname', name: { en: ' ', ar: '', fr: '', es: '' }, unit: 'g', unitCostMinor: 1 },
    { id: 'nounit', name: L('x'), unit: ' ', unitCostMinor: 1 },
    ingredient('negative', -1),
    ingredient('fractional', 10.5),
    { id: 'absent-cost', name: L('x'), unit: 'g' },
    ingredient('bad-per', 100, { perQty: 0 }),
    ingredient('bad-per-2', 100, { perQty: '1000' }),
    'not-an-object',
  ]);
  const text = errors.join('\n');
  assert.match(text, /ingredients\[1\]\.id: duplicate ingredient id "flour"/);
  assert.match(text, /ingredients\[2\]\.id: must be a non-empty string/);
  assert.match(text, /ingredients\[3\]\.name: must have at least one language filled in/);
  assert.match(text, /ingredients\[4\]\.unit: must be a non-empty string/);
  assert.match(text, /ingredients\[5\]\.unitCostMinor: must be an integer, 0 or more, or null/);
  assert.match(text, /ingredients\[6\]\.unitCostMinor/);
  assert.match(text, /ingredients\[7\]\.unitCostMinor/);
  assert.match(text, /ingredients\[8\]\.perQty: must be a positive number/);
  assert.match(text, /ingredients\[9\]\.perQty/);
  assert.match(text, /ingredients\[10\]: must be an object/);
  assert.match(costs.validateIngredients('nope').join('\n'), /ingredients: must be an array/);
  assert.match(costs.validateIngredients([ingredient('x', -1)], 'menu.ingredients').join('\n'),
    /menu\.ingredients\[0\]\.unitCostMinor/);
});

test('validateRecipe checks references, quantities and duplicates; empty is valid', () => {
  const ingredients = [ingredient('rice', 400), ingredient('truffle', null)];
  assert.deepEqual(costs.validateRecipe(undefined, ingredients), []);
  assert.deepEqual(costs.validateRecipe([], ingredients), []);
  assert.deepEqual(costs.validateRecipe(
    [{ ingredientId: 'rice', qty: 0.25 }, { ingredientId: 'truffle', qty: 2 }], ingredients), [],
  'an unpriced ingredient is a valid recipe line; it is incomplete, not invalid');
  const errors = costs.validateRecipe([
    { ingredientId: 'ghost', qty: 1 },
    { ingredientId: 'rice', qty: 0 },
    { ingredientId: 'rice', qty: 1 },
    { ingredientId: '', qty: -2 },
    { qty: 1 },
    'junk',
  ], ingredients, 'items[0].recipe');
  const text = errors.join('\n');
  assert.match(text, /items\[0\]\.recipe\[0\]\.ingredientId: unknown ingredient "ghost"/);
  assert.match(text, /items\[0\]\.recipe\[1\]\.qty: must be a positive number/);
  assert.match(text, /items\[0\]\.recipe\[2\]\.ingredientId: duplicate ingredient "rice"/);
  assert.match(text, /items\[0\]\.recipe\[3\]\.ingredientId: must be a non-empty string/);
  assert.match(text, /items\[0\]\.recipe\[3\]\.qty/);
  assert.match(text, /items\[0\]\.recipe\[5\]: must be an object/);
  assert.match(costs.validateRecipe('nope', ingredients).join('\n'), /recipe: must be an array/);
});

// --- costs: food cost and profitability ------------------------------------

const costMenu = () => ({
  ingredients: [ingredient('base', 1000), ingredient('truffle', null)],
  items: [
    dish('tagine', 6500, [{ ingredientId: 'base', qty: 2.24 }]), // cost 2240
    dish('soup', 2500, [{ ingredientId: 'base', qty: 1 }]), // cost 1000
    dish('special', 9000, [{ ingredientId: 'truffle', qty: 1 }]), // unpriced
    dish('plain', 3000, []), // no recipe
    dish('mystery', 3000, undefined), // no recipe field
  ],
});

test('foodCost totals only complete dishes and counts the excluded', () => {
  const menu = costMenu();
  const result = costs.foodCost(menu);
  assert.equal(result.completeCount, 2);
  assert.equal(result.incompleteCount, 3, 'unpriced, empty recipe and absent recipe all count');
  assert.equal(result.totalPriceMinor, 9000);
  assert.equal(result.totalCostMinor, 3240);
  assert.equal(result.pct, 36); // 3240/9000
  // Explicit ingredients argument wins over menu.ingredients.
  const repriced = costs.foodCost(menu, [ingredient('base', 500), ingredient('truffle', 100)]);
  assert.equal(repriced.completeCount, 3);
  assert.equal(repriced.totalCostMinor, 1120 + 500 + 100);
});

test('foodCost is null, not zero, when nothing can be costed', () => {
  assert.deepEqual(costs.foodCost({ items: [] }),
    { pct: null, completeCount: 0, incompleteCount: 0, totalPriceMinor: 0, totalCostMinor: 0 });
  const none = costs.foodCost({ ingredients: [], items: [dish('a', 1000, [])] });
  assert.equal(none.pct, null);
  assert.equal(none.incompleteCount, 1);
  const allFree = costs.foodCost({
    ingredients: [ingredient('base', 100)],
    items: [dish('sample', 0, [{ ingredientId: 'base', qty: 1 }])],
  });
  assert.equal(allFree.completeCount, 1);
  assert.equal(allFree.pct, null, 'no price to divide by');
  assert.equal(allFree.totalCostMinor, 100);
});

test('profitability sorts by margin percent, unrankable dishes last in both directions', () => {
  const menu = costMenu();
  const desc = costs.profitability(menu, menu.ingredients);
  assert.deepEqual(desc.map((row) => row.itemId),
    ['tagine', 'soup', 'mystery', 'plain', 'special']);
  assert.equal(desc[0].marginPct, 65.5);
  assert.equal(desc[1].marginPct, 60);
  assert.equal(desc[2].complete, false);
  assert.deepEqual(desc[4].missing, ['truffle']);
  const asc = costs.profitability(menu, menu.ingredients, 'asc');
  assert.deepEqual(asc.map((row) => row.itemId),
    ['soup', 'tagine', 'mystery', 'plain', 'special'],
    'worst ranked first; unknown margins are never presented as worst');
  // Ingredients may be omitted (menu.ingredients) and dir passed second.
  assert.deepEqual(costs.profitability(menu).map((row) => row.itemId),
    desc.map((row) => row.itemId));
  assert.deepEqual(costs.profitability(menu, 'asc').map((row) => row.itemId),
    asc.map((row) => row.itemId));
});

test('profitability ties break by margin then itemId, deterministically', () => {
  const menu = {
    ingredients: [ingredient('base', 500)],
    items: [
      dish('b-small', 1000, [{ ingredientId: 'base', qty: 1 }]), // 50%, margin 500
      dish('a-big', 2000, [{ ingredientId: 'base', qty: 2 }]), // 50%, margin 1000
      dish('c-small', 1000, [{ ingredientId: 'base', qty: 1 }]), // 50%, margin 500
    ],
  };
  assert.deepEqual(costs.profitability(menu).map((row) => row.itemId),
    ['a-big', 'b-small', 'c-small']);
  assert.deepEqual(costs.profitability(menu, 'asc').map((row) => row.itemId),
    ['b-small', 'c-small', 'a-big']);
});

// --- health -----------------------------------------------------------------

const fullDish = (id, extra) => Object.assign({
  id, categoryId: 'mains', name: L(id), desc: L('Tasty ' + id),
  priceMinor: 5000, allergens: ['gluten'], photo: 'data:image/jpeg;base64,AAAA',
  options: [],
}, extra || {});
const fullMenu = (items, restaurantExtra, categories) => ({
  restaurant: Object.assign({
    name: L('Café'), whatsapp: '+212600000000', locales: ['en', 'ar', 'fr', 'es'],
    hours: { mon: [['11:00', '23:00']] },
    offers: [{ id: 'o1', kind: 'percent', value: 10, active: true }],
  }, restaurantExtra || {}),
  categories: categories || [{ id: 'mains', name: L('Mains'), prepMinutes: 20 }],
  items,
});
const byKey = (result) => Object.fromEntries(result.deductions.map((d) => [d.key, d]));

test('health weights are the fixed nine and sum to 100', () => {
  assert.deepEqual(health.WEIGHTS.map((w) => [w.key, w.weight]), [
    ['photos', 15], ['descriptions', 15], ['translations', 15], ['allergens', 10],
    ['prep', 10], ['priced', 10], ['offer', 5], ['hours', 10], ['whatsapp', 10],
  ]);
  assert.equal(health.WEIGHTS.reduce((sum, w) => sum + w.weight, 0), 100);
});

test('a finished menu scores 100 with no deductions', () => {
  const result = health.score(fullMenu([fullDish('a'), fullDish('b')]));
  assert.equal(result.score, 100);
  assert.deepEqual(result.deductions, []);
});

test('dish-level deductions are proportional to affected dishes', () => {
  const items = [fullDish('a'), fullDish('b'), fullDish('c'), fullDish('d', { photo: undefined })];
  const result = health.score(fullMenu(items));
  assert.equal(result.score, 96); // 15 * 1/4 = 3.75 -> 100 - 3.75 = 96.25 -> 96
  assert.deepEqual(result.deductions, [
    { key: 'photos', weight: 15, points: 3.8, count: 1, total: 4, tab: 'items' },
  ]);
  const half = health.score(fullMenu([
    fullDish('a', { priceMinor: 0 }), fullDish('b', { priceMinor: 0 }),
    fullDish('c'), fullDish('d'),
  ]));
  assert.equal(byKey(half).priced.points, 5);
  assert.equal(byKey(half).priced.count, 2);
  assert.equal(half.score, 95);
});

test('binary categories deduct in full or not at all, with their tabs', () => {
  const result = health.score(fullMenu([fullDish('a')], {
    offers: [], hours: {}, whatsapp: '',
  }));
  assert.equal(result.score, 75);
  assert.deepEqual(result.deductions, [
    { key: 'offer', weight: 5, points: 5, count: 1, total: 1, tab: 'offers' },
    { key: 'hours', weight: 10, points: 10, count: 1, total: 1, tab: 'settings' },
    { key: 'whatsapp', weight: 10, points: 10, count: 1, total: 1, tab: 'settings' },
  ]);
});

test('an empty menu deducts every dish category in full', () => {
  const withRestaurant = health.score(fullMenu([]));
  assert.equal(withRestaurant.score, 25, 'only the binary 25 can be earned with no dishes');
  assert.deepEqual(withRestaurant.deductions.map((d) => [d.key, d.points, d.count, d.total]), [
    ['photos', 15, 0, 0], ['descriptions', 15, 0, 0], ['translations', 15, 0, 0],
    ['allergens', 10, 0, 0], ['prep', 10, 0, 0], ['priced', 10, 0, 0],
  ]);
  assert.equal(health.score({}).score, 0);
  assert.equal(health.score().score, 0);
  assert.equal(health.score({ restaurant: {}, categories: [], items: [] }).score, 0);
});

test('no double-count: missing description is not also a missing translation', () => {
  const noDesc = health.score(fullMenu([fullDish('a', { desc: { en: '', ar: '', fr: '', es: '' } })]));
  assert.deepEqual(Object.keys(byKey(noDesc)), ['descriptions']);
  assert.equal(noDesc.score, 85);
  // English-only description: described, but untranslated.
  const englishOnly = health.score(fullMenu([fullDish('a', { desc: { en: 'Tasty' } })]));
  assert.deepEqual(Object.keys(byKey(englishOnly)), ['translations']);
  assert.equal(englishOnly.score, 85);
  // A dish missing several different things loses each category once.
  const bare = health.score(fullMenu([fullDish('a', {
    photo: undefined, desc: undefined, allergens: [], priceMinor: 0,
  })], {}, [{ id: 'mains', name: L('Mains') }]));
  assert.deepEqual(bare.deductions.map((d) => d.key),
    ['photos', 'descriptions', 'allergens', 'prep', 'priced']);
  assert.equal(bare.score, 100 - 15 - 15 - 10 - 10 - 10);
});

test('translations follow the served locales and option names count for their dish', () => {
  // Arabic-only restaurant, Arabic name: nothing missing.
  const arabic = health.score(fullMenu(
    [fullDish('a', { name: { ar: 'طاجين' }, desc: { ar: 'لذيذ' } })],
    { locales: ['ar'] }));
  assert.equal(arabic.score, 100);
  // English name on an Arabic-only menu is missing Arabic.
  const englishOnArabic = health.score(fullMenu(
    [fullDish('a', { name: { en: 'Tagine' }, desc: { ar: 'لذيذ' } })],
    { locales: ['ar'] }));
  assert.equal(byKey(englishOnArabic).translations.count, 1);
  // An untranslated option choice makes its dish the affected one, once.
  const optionGap = health.score(fullMenu([fullDish('a', {
    options: [{ id: 'size', name: L('Size'), choices: [
      { id: 's', name: { en: 'Small' } }, { id: 'l', name: { en: 'Large' } },
    ] }],
  }), fullDish('b')]));
  assert.equal(byKey(optionGap).translations.count, 1);
  assert.equal(byKey(optionGap).translations.points, 7.5);
});

test('an injected translation count overrides the internal one', () => {
  const menu = fullMenu([fullDish('a'), fullDish('b'), fullDish('c'), fullDish('d')]);
  const counted = health.score(menu, { missingTranslationDishes: 2 });
  assert.equal(byKey(counted).translations.count, 2);
  assert.equal(byKey(counted).translations.points, 7.5);
  assert.equal(counted.score, 93); // 100 - 7.5 = 92.5 -> 93 half-up
  // A translations.missing() result: distinct dishes, fields not double-counted.
  const report = { total: 3, fields: [
    { itemId: 'a', path: 'items[a].name.ar' },
    { itemId: 'a', path: 'items[a].desc.ar' },
    { itemId: 'b', path: 'items[b].name.fr' },
    { path: 'restaurant.name.ar' },
  ] };
  const fromReport = health.score(menu, { missingTranslations: report });
  assert.equal(byKey(fromReport).translations.count, 2);
  // Clamped to the menu size.
  assert.equal(byKey(health.score(menu, { missingTranslations: 99 })).translations.count, 4);
});

test('allergens: declared list or confirmed-none counts, empty does not', () => {
  const menu = fullMenu([
    fullDish('a', { allergens: ['nuts'] }),
    fullDish('b', { allergens: [], allergensDeclared: true }),
    fullDish('c', { allergens: [] }),
    fullDish('d', { allergens: undefined }),
  ]);
  const result = health.score(menu);
  assert.equal(byKey(result).allergens.count, 2);
  assert.equal(byKey(result).allergens.points, 5);
  assert.equal(byKey(result).allergens.tab, 'items');
});

test('prep is inherited from the category; its tab is categories', () => {
  const noPrep = health.score(fullMenu([fullDish('a'), fullDish('b')],
    {}, [{ id: 'mains', name: L('Mains') }]));
  assert.deepEqual(byKey(noPrep).prep,
    { key: 'prep', weight: 10, points: 10, count: 2, total: 2, tab: 'categories' });
  // A per-dish prepMinutes, when present, satisfies its own dish.
  const ownPrep = health.score(fullMenu([fullDish('a', { prepMinutes: 15 }), fullDish('b')],
    {}, [{ id: 'mains', name: L('Mains') }]));
  assert.equal(byKey(ownPrep).prep.count, 1);
  // Out-of-range category prep is not prep.
  const badPrep = health.score(fullMenu([fullDish('a')],
    {}, [{ id: 'mains', name: L('Mains'), prepMinutes: 999 }]));
  assert.equal(byKey(badPrep).prep.count, 1);
});

test('offer: inactive, worthless and out-of-window offers do not count', () => {
  const menuWith = (offers) => fullMenu([fullDish('a')], { offers });
  assert.equal(byKey(health.score(menuWith(
    [{ id: 'o', kind: 'percent', value: 10, active: false }]))).offer.points, 5);
  assert.equal(byKey(health.score(menuWith(
    [{ id: 'o', kind: 'fixed', value: 0, active: true }]))).offer.points, 5);
  const windowed = [{ id: 'o', kind: 'percent', value: 10, active: true, from: '2026-12-01', to: '2026-12-31' }];
  assert.equal(health.score(menuWith(windowed), { day: '2026-12-18' }).score, 100);
  assert.equal(byKey(health.score(menuWith(windowed), { day: '2027-01-05' })).offer.points, 5);
  assert.equal(byKey(health.score(menuWith(windowed), { day: '2026-11-30' })).offer.points, 5);
  // Without a day the window is not judged (pure: no clock of its own).
  assert.equal(health.score(menuWith(windowed)).score, 100);
  // A minimum subtotal does not stop an offer running.
  assert.equal(health.score(menuWith(
    [{ id: 'o', kind: 'fixed', value: 500, minSubtotalMinor: 10000 }])).score, 100);
});

test('hours need a real weekly range; whatsapp needs a plausible number', () => {
  const menuWith = (extra) => fullMenu([fullDish('a')], extra);
  assert.equal(byKey(health.score(menuWith({ hours: { mon: [] } }))).hours.points, 10);
  assert.equal(byKey(health.score(menuWith({ hours: { mon: [['11:00', '11:00']] } }))).hours.points, 10);
  assert.equal(byKey(health.score(menuWith({ hours: { mon: [['soon', 'late']] } }))).hours.points, 10);
  assert.equal(health.score(menuWith({ hours: { fri: [['18:00', '02:00']] } })).score, 100,
    'past-midnight ranges are a schedule');
  assert.equal(byKey(health.score(menuWith({ whatsapp: '12345' }))).whatsapp.points, 10);
  assert.equal(byKey(health.score(menuWith({ whatsapp: '+212 600 000 000 0000' }))).whatsapp.points, 10,
    'more than 15 digits is not a phone number');
  assert.equal(health.score(menuWith({ whatsapp: '212600000000' })).score, 100);
});

test('score is a whole number in 0..100 and deductions name real admin tabs', () => {
  const tabs = new Set(['settings', 'categories', 'items', 'tables', 'orders', 'bookings',
    'offers', 'analytics', 'digest', 'share', 'print', 'revisions', 'data']);
  const menus = [
    fullMenu([fullDish('a', { photo: undefined }), fullDish('b'), fullDish('c')]),
    fullMenu([]), {}, fullMenu([fullDish('a', { priceMinor: -5 })], { whatsapp: 'x' }),
  ];
  for (const menu of menus) {
    const result = health.score(menu);
    assert.ok(Number.isInteger(result.score) && result.score >= 0 && result.score <= 100);
    for (const deduction of result.deductions) assert.ok(tabs.has(deduction.tab), deduction.tab);
  }
});
