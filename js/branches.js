// Multi-branch (round 24): branches with per-branch menu overrides, hours and
// stock, plus the guest branch picker (nearest open branch). Pure.
(function (root) {
 const VERSION = 1;
 const text = (v) => String(v == null ? '' : v).trim();
 // null/''/boolean are "not set", never 0: Number(null) === 0 would invent a
 // free price, zero stock, or a point in the Gulf of Guinea.
 const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v
  : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null));
 const coord = (v, limit) => { const n = num(v); return n === null || Math.abs(n) > limit ? null : n; };
 function clean(list) {
  const seen = new Set(), out = [];
  for (const b of (Array.isArray(list) ? list : []).slice(0, 50)) {
   if (!b) continue;
   const id = text(b.id) || text(b.name).toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, '-');
   if (!id || seen.has(id) || !text(b.name)) continue;
   seen.add(id);
   out.push({ id, name: text(b.name).slice(0, 60), city: text(b.city).slice(0, 40),
    address: text(b.address).slice(0, 120), phone: text(b.phone).slice(0, 24),
    lat: coord(b.lat, 90),
    lng: coord(b.lng, 180),
    active: b.active !== false,
    hours: b.hours && typeof b.hours === 'object' ? b.hours : null,
    // Per-branch overrides keyed by dish id: {priceMinor?, available?, stock?}
    overrides: b.overrides && typeof b.overrides === 'object' ? b.overrides : {} });
  }
  return out;
 }
 // The menu a branch actually sells: base dishes with that branch's price,
 // availability and stock applied. A dish hidden at a branch disappears there
 // only; the base menu is never mutated.
 function menuFor(branch, items) {
  const overrides = (branch && branch.overrides) || {};
  return (Array.isArray(items) ? items : []).filter(Boolean).map((item) => {
   const o = overrides[item.id] || {};
   if (o.available === false) return null;
   const price = num(o.priceMinor);
   // The override is stored as `stock`; every reader (availability, stock)
   // reads `stockQty`. Write both so the override actually applies.
   const stock = num(o.stockQty !== undefined ? o.stockQty : o.stock);
   const stockQty = stock === null ? item.stockQty : Math.max(0, Math.round(stock));
   return { ...item,
    priceMinor: price === null ? item.priceMinor : Math.max(0, Math.round(price)),
    stockQty, stock: stockQty,
    branchId: branch ? branch.id : '' };
  }).filter(Boolean);
 }
 function setOverride(branch, dishId, patch) {
  const next = { ...(branch || {}), overrides: { ...((branch && branch.overrides) || {}) } };
  const current = { ...(next.overrides[dishId] || {}) };
  for (const key of ['priceMinor', 'available', 'stock', 'stockQty'])
   if (patch && key in patch) {
    const stored = key === 'stockQty' ? 'stock' : key;
    if (patch[key] === null) delete current[stored]; else current[stored] = patch[key];
   }
  if (Object.keys(current).length) next.overrides[dishId] = current; else delete next.overrides[dishId];
  return next;
 }
 function distanceKm(a, b) {
  if (!a || !b || coord(a.lat, 90) === null || coord(a.lng, 180) === null
   || coord(b.lat, 90) === null || coord(b.lng, 180) === null) return null;
  const rad = (d) => Number(d) * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
   + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
 }
 // Picker order: active branches, open first (when openFn given), then nearest.
 function picker(branches, guestPoint, openFn) {
  return clean(branches).filter((b) => b.active).map((b) => ({
   ...b, distanceKm: distanceKm(guestPoint, b),
   open: openFn ? !!openFn(b) : null,
  })).sort((a, b) => {
   if (a.open !== b.open) return a.open ? -1 : 1;
   const da = a.distanceKm == null ? Infinity : a.distanceKm;
   const db = b.distanceKm == null ? Infinity : b.distanceKm;
   return da - db || (a.name < b.name ? -1 : 1);
  });
 }
 function stats(branches, items) {
  const rows = clean(branches);
  return { branches: rows.length, active: rows.filter((b) => b.active).length,
   cities: [...new Set(rows.map((b) => b.city).filter(Boolean))],
   dishesPerBranch: rows.map((b) => ({ id: b.id, dishes: menuFor(b, items).length })) };
 }
 const api = { VERSION, clean, menuFor, setOverride, distanceKm, picker, stats };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuBranches = api;
})(typeof window !== 'undefined' ? window : globalThis);
