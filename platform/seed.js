// Seed: one owner and the Café Atlas demo restaurant, taken from js/data.js so
// the platform's demo menu is the same document the static app ships. Used by
// the tests and by the local dev server; no network, no credentials.
(function (root) {
 const isNode = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
 const auth = isNode ? require('./auth.js') : root.MenuPlatformAuth;
 const data = isNode ? require('../js/data.js') : root.MenuData;

 const DEMO = {
  email: 'owner@cafe-atlas.test',
  password: 'atlas-demo-2026',
  name: 'Yassir (demo owner)',
  slug: 'cafe-atlas',
  city: 'Tétouan',
  country: 'MA',
  lat: 35.5785,
  lng: -5.3684,
 };

 // seedDemo(store, {nowMs, id}) -> {owner, restaurant, categories, items}
 async function seedDemo(store, opts) {
  const given = opts || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const existing = await store.first('owners', { email: DEMO.email });
  if (existing) {
   const restaurant = await store.first('restaurants', { owner_id: existing.id });
   return { ok: true, existing: true, owner: existing, restaurant, categories: [], items: [] };
  }
  const hashed = await auth.createPassword(DEMO.password, { iterations: 2000 });
  if (!hashed.ok) return { ok: false, errors: [hashed.reason] };
  const owner = await store.insert('owners', {
   id: given.ownerId || store.nextId('own'), name: DEMO.name, email: DEMO.email,
   password_hash: hashed.record.passwordHash, salt: hashed.record.salt,
   iterations: hashed.record.iterations, role: 'owner', created_at: nowMs,
  });
  if (!owner.ok) return { ok: false, errors: owner.errors };
  const restaurantRow = data.RESTAURANT;
  const restaurant = await store.insert('restaurants', {
   id: given.restaurantId || store.nextId('rst'), owner_id: owner.row.id, slug: DEMO.slug,
   name_json: restaurantRow.name, city: restaurantRow.city || DEMO.city,
   country: restaurantRow.country || DEMO.country,
   lat: Number.isFinite(restaurantRow.lat) ? restaurantRow.lat : DEMO.lat,
   lng: Number.isFinite(restaurantRow.lng) ? restaurantRow.lng : DEMO.lng,
   currency: restaurantRow.currency, timezone: restaurantRow.timezone,
   whatsapp: String(restaurantRow.whatsapp || '').replace(/[^0-9]/g, ''),
   hours_json: restaurantRow.hours || {}, hero_item_id: null, photo: 'photos/hero-1.webp',
   published: 1, created_at: nowMs, updated_at: nowMs,
  });
  if (!restaurant.ok) return { ok: false, errors: restaurant.errors };
  const categories = [];
  for (const category of data.CATEGORIES) {
   const row = await store.insert('categories', {
    id: restaurant.row.id + ':' + category.id, restaurant_id: restaurant.row.id,
    name_json: category.name, sort: category.sort,
   });
   if (row.ok) categories.push(row.row);
  }
  const items = [];
  for (const item of data.ITEMS) {
   const row = await store.insert('items', {
    id: restaurant.row.id + ':' + item.id, restaurant_id: restaurant.row.id,
    category_id: restaurant.row.id + ':' + item.categoryId, name_json: item.name,
    desc_json: item.desc || {}, price_minor: item.priceMinor,
    available: item.available === false ? 0 : 1, special: item.special === true ? 1 : 0,
    photo: item.photoUrl || '', focal_x: null, focal_y: null, alt_json: item.alt || {},
    allergens_json: item.allergens || [], sort: 0,
   });
   if (row.ok) items.push(row.row);
  }
  return { ok: true, existing: false, owner: owner.row, restaurant: restaurant.row, categories, items };
}

const api = { seedDemo, DEMO };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.MenuPlatformSeed = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
