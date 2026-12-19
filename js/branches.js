// Multi-branch (round 24): branches with per-branch menu overrides, hours and
// stock, plus the guest branch picker (nearest open branch). Pure.
(function (root) {
 const VERSION = 1;
 const text = (v) => String(v == null ? '' : v).trim();
 function clean(list) {
  const seen = new Set(), out = [];
  for (const b of (Array.isArray(list) ? list : []).slice(0, 50)) {
   if (!b) continue;
   const id = text(b.id) || text(b.name).toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, '-');
   if (!id || seen.has(id) || !text(b.name)) continue;
   seen.add(id);
   out.push({ id, name: text(b.name).slice(0, 60), city: text(b.city).slice(0, 40),
    address: text(b.address).slice(0, 120), phone: text(b.phone).slice(0, 24),
    lat: Number.isFinite(Number(b.lat)) ? Number(b.lat) : null,
    lng: Number.isFinite(Number(b.lng)) ? Number(b.lng) : null,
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
   return { ...item,
    priceMinor: Number.isFinite(Number(o.priceMinor)) ? Math.max(0, Math.round(Number(o.priceMinor))) : item.priceMinor,
    stock: Number.isFinite(Number(o.stock)) ? Math.max(0, Math.round(Number(o.stock))) : item.stock,
    branchId: branch ? branch.id : '' };
  }).filter(Boolean);
 }
 function setOverride(branch, dishId, patch) {
  const next = { ...(branch || {}), overrides: { ...((branch && branch.overrides) || {}) } };
  const current = { ...(next.overrides[dishId] || {}) };
  for (const key of ['priceMinor', 'available', 'stock'])
   if (patch && key in patch) { if (patch[key] === null) delete current[key]; else current[key] = patch[key]; }
  if (Object.keys(current).length) next.overrides[dishId] = current; else delete next.overrides[dishId];
  return next;
 }
 function distanceKm(a, b) {
  if (!a || !b || ![a.lat, a.lng, b.lat, b.lng].every((n) => n != null && Number.isFinite(Number(n)))) return null;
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
