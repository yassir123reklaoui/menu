// Menu: the live menu document (restaurant + categories + items).
// Seeded from js/data.js on first load, then owned by the owner console and
// persisted through the store. The guest and the admin both read this module,
// so an edit shows up everywhere without touching another module's state.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const store = isNode ? require('./store.js') : root.MenuStore;
  const seed = isNode ? require('./data.js') : root.MenuData;

  const STORAGE_KEY = 'menu';
  const SCHEMA_VERSION = 1;
  const ALLERGENS = ['gluten', 'nuts', 'sesame', 'dairy', 'eggs', 'fish', 'shellfish', 'soy', 'celery', 'mustard'];
  const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

  let state = null;
  const listeners = [];

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function seedMenu() {
    return {
      schemaVersion: SCHEMA_VERSION,
      restaurant: clone(seed.RESTAURANT),
      categories: clone(seed.CATEGORIES),
      items: clone(seed.ITEMS),
    };
  }

  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  // required: at least one non-empty text. Optional fields may be empty but
  // must still be text (a number where a description belongs is a real error).
  function localizedProblem(value, options) {
    const allowEmpty = !!(options && options.allowEmpty);
    if (typeof value === 'string') {
      if (allowEmpty) return null;
      return value.trim() ? null : 'is empty';
    }
    if (!isPlainObject(value)) return 'must be a string or a {locale: text} object';
    const keys = Object.keys(value);
    if (!keys.length) return allowEmpty ? null : 'must have at least one locale';
    for (const key of keys) {
      if (typeof value[key] !== 'string') return 'locale "' + key + '" must be text';
      if (!allowEmpty && !value[key].trim()) return 'locale "' + key + '" is empty';
    }
    return null;
  }

  function isValidTime(value) {
    return typeof value === 'string' && /^([01]?\d|2[0-4]):([0-5]\d)$/.test(value.trim());
  }

  function validateHours(hours, errors) {
    if (hours === undefined || hours === null) return;
    if (!isPlainObject(hours)) { errors.push('restaurant.hours: must be an object keyed mon..sun'); return; }
    for (const key of Object.keys(hours)) {
      if (DAYS.indexOf(key) === -1) { errors.push('restaurant.hours.' + key + ': unknown day'); continue; }
      const ranges = hours[key];
      if (!Array.isArray(ranges)) { errors.push('restaurant.hours.' + key + ': must be an array of [start, end] pairs'); continue; }
      ranges.forEach((range, i) => {
        const at = 'restaurant.hours.' + key + '[' + i + ']';
        if (!Array.isArray(range) || range.length !== 2) { errors.push(at + ': must be [start, end]'); return; }
        if (!isValidTime(range[0])) errors.push(at + '[0]: time must look like 18:00');
        if (!isValidTime(range[1])) errors.push(at + '[1]: time must look like 02:00');
      });
    }
  }

  function validateItem(item, index, categoryIds, errors) {
    const at = 'items[' + index + ']';
    if (!isPlainObject(item)) { errors.push(at + ': must be an object'); return; }
    if (typeof item.id !== 'string' || !item.id.trim()) errors.push(at + '.id: must be a non-empty string');
    const nameProblem = localizedProblem(item.name);
    if (nameProblem) errors.push(at + '.name: ' + nameProblem);
    if (item.desc !== undefined && item.desc !== null && item.desc !== '') {
      const descProblem = localizedProblem(item.desc, { allowEmpty: true });
      if (descProblem) errors.push(at + '.desc: ' + descProblem);
    }
    if (typeof item.categoryId !== 'string' || !categoryIds.has(item.categoryId)) {
      errors.push(at + '.categoryId: unknown category "' + item.categoryId + '"');
    }
    if (!Number.isInteger(item.priceMinor)) errors.push(at + '.priceMinor: must be an integer in minor units');
    else if (item.priceMinor < 0) errors.push(at + '.priceMinor: must not be negative');
    if (item.available !== undefined && typeof item.available !== 'boolean') errors.push(at + '.available: must be true or false');
    if (item.allergens !== undefined) {
      if (!Array.isArray(item.allergens)) errors.push(at + '.allergens: must be an array');
      else {
        item.allergens.forEach((a) => {
          if (ALLERGENS.indexOf(a) === -1) errors.push(at + '.allergens: unknown allergen "' + a + '"');
        });
      }
    }
    if (item.options !== undefined && item.options !== null) {
      if (!Array.isArray(item.options)) { errors.push(at + '.options: must be an array'); return; }
      const groupIds = new Set();
      item.options.forEach((group, gi) => {
        const gat = at + '.options[' + gi + ']';
        if (!isPlainObject(group)) { errors.push(gat + ': must be an object'); return; }
        if (typeof group.id !== 'string' || !group.id.trim()) errors.push(gat + '.id: must be a non-empty string');
        else if (groupIds.has(group.id)) errors.push(gat + '.id: duplicate group id "' + group.id + '"');
        else groupIds.add(group.id);
        const gnameProblem = localizedProblem(group.name);
        if (gnameProblem) errors.push(gat + '.name: ' + gnameProblem);
        if (!Array.isArray(group.choices) || group.choices.length < 2) {
          errors.push(gat + '.choices: needs at least two choices');
          return;
        }
        const choiceIds = new Set();
        group.choices.forEach((choice, ci) => {
          const cat = gat + '.choices[' + ci + ']';
          if (!isPlainObject(choice)) { errors.push(cat + ': must be an object'); return; }
          if (typeof choice.id !== 'string' || !choice.id.trim()) errors.push(cat + '.id: must be a non-empty string');
          else if (choiceIds.has(choice.id)) errors.push(cat + '.id: duplicate choice id "' + choice.id + '"');
          else choiceIds.add(choice.id);
          const cnameProblem = localizedProblem(choice.name);
          if (cnameProblem) errors.push(cat + '.name: ' + cnameProblem);
          if (choice.priceDeltaMinor !== undefined && !Number.isInteger(choice.priceDeltaMinor)) {
            errors.push(cat + '.priceDeltaMinor: must be an integer in minor units');
          }
        });
      });
    }
  }

  // Full document validation. Returns {ok, errors[]}; never mutates its input.
  function validateMenu(menu) {
    const errors = [];
    if (!isPlainObject(menu)) return { ok: false, errors: ['the file must contain a JSON object'] };
    const restaurant = menu.restaurant;
    if (!isPlainObject(restaurant)) errors.push('restaurant: missing');
    else {
      const nameProblem = localizedProblem(restaurant.name);
      if (nameProblem) errors.push('restaurant.name: ' + nameProblem);
      if (typeof restaurant.currency !== 'string' || !/^[A-Za-z]{3}$/.test(restaurant.currency)) {
        errors.push('restaurant.currency: must be a 3-letter ISO code');
      }
      if (typeof restaurant.timezone !== 'string' || !restaurant.timezone.trim()) {
        errors.push('restaurant.timezone: must be an IANA timezone such as Africa/Casablanca');
      } else {
        try { new Intl.DateTimeFormat('en', { timeZone: restaurant.timezone }); } catch (e) {
          errors.push('restaurant.timezone: "' + restaurant.timezone + '" is not a known IANA timezone');
        }
      }
      if (restaurant.whatsapp !== undefined && typeof restaurant.whatsapp !== 'string') {
        errors.push('restaurant.whatsapp: must be a string of digits');
      }
      if (restaurant.locales !== undefined) {
        if (!Array.isArray(restaurant.locales) || !restaurant.locales.length) {
          errors.push('restaurant.locales: must be a non-empty array');
        } else {
          restaurant.locales.forEach((l) => {
            if (typeof l !== 'string' || !/^[a-z]{2}$/i.test(l)) errors.push('restaurant.locales: "' + l + '" is not a language code');
          });
        }
      }
      if (restaurant.tables !== undefined) {
        if (!Array.isArray(restaurant.tables)) errors.push('restaurant.tables: must be an array');
        else restaurant.tables.forEach((tb, i) => {
          if (typeof tb !== 'string' || !tb.trim()) errors.push('restaurant.tables[' + i + ']: must be a non-empty string');
        });
      }
      validateHours(restaurant.hours, errors);
    }

    if (!Array.isArray(menu.categories) || !menu.categories.length) {
      errors.push('categories: must be a non-empty array');
    }
    const categoryIds = new Set();
    if (Array.isArray(menu.categories)) {
      menu.categories.forEach((cat, i) => {
        const at = 'categories[' + i + ']';
        if (!isPlainObject(cat)) { errors.push(at + ': must be an object'); return; }
        if (typeof cat.id !== 'string' || !cat.id.trim()) errors.push(at + '.id: must be a non-empty string');
        else if (categoryIds.has(cat.id)) errors.push(at + '.id: duplicate category id "' + cat.id + '"');
        else categoryIds.add(cat.id);
        const problem = localizedProblem(cat.name);
        if (problem) errors.push(at + '.name: ' + problem);
        if (cat.sort !== undefined && typeof cat.sort !== 'number') errors.push(at + '.sort: must be a number');
      });
    }

    if (!Array.isArray(menu.items) || !menu.items.length) {
      errors.push('items: must be a non-empty array');
    }
    if (Array.isArray(menu.items)) {
      const itemIds = new Set();
      menu.items.forEach((item, i) => {
        validateItem(item, i, categoryIds, errors);
        if (isPlainObject(item) && typeof item.id === 'string') {
          if (itemIds.has(item.id)) errors.push('items[' + i + '].id: duplicate item id "' + item.id + '"');
          itemIds.add(item.id);
        }
      });
    }
    return { ok: errors.length === 0, errors };
  }

  function migrate(menu) {
    if (!isPlainObject(menu)) return null;
    const next = clone(menu);
    next.schemaVersion = SCHEMA_VERSION;
    if (!next.restaurant || typeof next.restaurant !== 'object') return null;
    if (!Array.isArray(next.categories) || !Array.isArray(next.items)) return null;
    // Additive fixes for documents saved by an older round.
    next.items.forEach((item) => {
      if (!Array.isArray(item.allergens)) item.allergens = [];
      if (typeof item.available !== 'boolean') item.available = true;
      if (item.options === undefined) item.options = [];
    });
    next.categories.forEach((cat, i) => { if (typeof cat.sort !== 'number') cat.sort = i + 1; });
    if (!Array.isArray(next.restaurant.locales)) next.restaurant.locales = ['en', 'ar', 'fr', 'es'];
    if (typeof next.restaurant.whatsapp !== 'string') next.restaurant.whatsapp = '';
    if (!Array.isArray(next.restaurant.tables)) next.restaurant.tables = [];
    return next;
  }

  function getMenu() {
    if (state) return state;
    const stored = store.load(STORAGE_KEY, null);
    const migrated = stored ? migrate(stored) : null;
    state = migrated && validateMenu(migrated).ok ? migrated : seedMenu();
    return state;
  }

  function notify() {
    const snapshot = state;
    listeners.forEach((fn) => {
      try { fn(snapshot); } catch (e) { /* a bad listener must not break the app */ }
    });
  }

  function subscribe(fn) {
    listeners.push(fn);
    return function unsubscribe() {
      const i = listeners.indexOf(fn);
      if (i !== -1) listeners.splice(i, 1);
    };
  }

  // Persist + broadcast. The document is validated first: an invalid menu is
  // never written over a good one.
  function setMenu(menu) {
    const check = validateMenu(menu);
    if (!check.ok) return { ok: false, errors: check.errors };
    state = clone(menu);
    state.schemaVersion = SCHEMA_VERSION;
    store.save(STORAGE_KEY, state);
    notify();
    return { ok: true, errors: [] };
  }

  function resetToSeed() {
    state = seedMenu();
    store.save(STORAGE_KEY, state);
    notify();
    return state;
  }

  function itemsById() {
    const map = {};
    for (const item of getMenu().items) map[item.id] = item;
    return map;
  }

  function categoriesSorted() {
    return getMenu().categories.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }

  function allergensInMenu() {
    const seen = new Set();
    for (const item of getMenu().items) {
      for (const a of item.allergens || []) if (ALLERGENS.indexOf(a) !== -1) seen.add(a);
    }
    return ALLERGENS.filter((a) => seen.has(a));
  }

  function exportJSON() {
    const menu = getMenu();
    return JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      restaurant: menu.restaurant,
      categories: menu.categories,
      items: menu.items,
    }, null, 2);
  }

  // Accepts an exported document, or a bare {restaurant, categories, items}.
  // Returns {ok, errors} and leaves the current menu untouched on failure.
  function importJSON(text) {
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) {
      return { ok: false, errors: ['not valid JSON: ' + e.message] };
    }
    const doc = parsed && parsed.restaurant ? parsed : null;
    if (!doc) return { ok: false, errors: ['expected an object with restaurant, categories and items'] };
    const result = setMenu({ schemaVersion: SCHEMA_VERSION, restaurant: doc.restaurant, categories: doc.categories, items: doc.items });
    return { ok: result.ok, errors: result.errors };
  }

  const api = {
    STORAGE_KEY, SCHEMA_VERSION, ALLERGENS, DAYS,
    getMenu, setMenu, subscribe, resetToSeed, validateMenu, exportJSON, importJSON,
    itemsById, categoriesSorted, allergensInMenu,
  };
  if (isNode) module.exports = api;
  root.MenuMenu = api;
})(typeof window !== 'undefined' ? window : globalThis);
