// Delivery system (round 24): zones with distance fees, driver assignment,
// guest-visible delivery states. Pure; money integer minor units.
(function (root) {
 const VERSION = 1;
 const STATES = ['placed', 'preparing', 'ready', 'picked-up', 'on-the-way', 'delivered', 'cancelled'];
 const LEGAL = { placed: ['preparing', 'cancelled'], preparing: ['ready', 'cancelled'],
  ready: ['picked-up', 'cancelled'], 'picked-up': ['on-the-way'], 'on-the-way': ['delivered'],
  delivered: [], cancelled: [] };
 const text = (v) => String(v == null ? '' : v).trim();
 const minor = (v) => Math.max(0, Math.round(Number(v) || 0));
 const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v
  : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null));
 const coord = (v, limit) => { const n = num(v); return n === null || Math.abs(n) > limit ? null : n; };
 function cleanZones(list) {
  return (Array.isArray(list) ? list : []).filter(Boolean).slice(0, 50).map((z, i) => ({
   id: text(z.id) || 'zone-' + (i + 1), name: text(z.name).slice(0, 40) || 'Zone ' + (i + 1),
   maxKm: Math.max(0.1, Math.min(100, Number(z.maxKm) || 1)),
   feeMinor: minor(z.feeMinor), perKmMinor: minor(z.perKmMinor),
   minOrderMinor: minor(z.minOrderMinor), etaMinutes: Math.max(5, Math.min(240, Math.round(Number(z.etaMinutes) || 35))),
   freeAboveMinor: minor(z.freeAboveMinor),
  })).sort((a, b) => a.maxKm - b.maxKm);
 }
 function haversineKm(a, b) {
  if (!a || !b || coord(a.lat, 90) === null || coord(a.lng, 180) === null
   || coord(b.lat, 90) === null || coord(b.lng, 180) === null) return null;
  const rad = (d) => Number(d) * Math.PI / 180, R = 6371;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
 }
 // Quote: first zone whose radius covers the distance; fee = base + per-km
 // beyond 1km, waived above the zone's free threshold. Honest refusal outside.
 function quote(zones, distanceKm, subtotalMinor) {
  const rows = cleanZones(zones), km = distanceKm == null || distanceKm === '' ? NaN : Number(distanceKm), subtotal = minor(subtotalMinor);
  if (!Number.isFinite(km) || km < 0) return { ok: false, reason: 'no-distance' };
  const zone = rows.find((z) => km <= z.maxKm);
  if (!zone) return { ok: false, reason: 'outside-zones', maxKm: rows.length ? rows[rows.length - 1].maxKm : 0 };
  if (subtotal < zone.minOrderMinor) return { ok: false, reason: 'below-minimum', zone, missingMinor: zone.minOrderMinor - subtotal };
  let fee = zone.feeMinor + Math.round(Math.max(0, km - 1) * zone.perKmMinor);
  if (zone.freeAboveMinor && subtotal >= zone.freeAboveMinor) fee = 0;
  return { ok: true, zone, distanceKm: Math.round(km * 10) / 10, feeMinor: fee,
   etaMinutes: zone.etaMinutes + Math.round(km * 2), totalMinor: subtotal + fee };
 }
 function cleanDrivers(list) {
  return (Array.isArray(list) ? list : []).filter(Boolean).slice(0, 100).map((d, i) => ({
   id: text(d.id) || 'driver-' + (i + 1), name: text(d.name).slice(0, 40),
   phone: text(d.phone).slice(0, 24), active: d.active !== false,
   capacity: Math.max(1, Math.min(10, Math.round(Number(d.capacity) || 3))),
  })).filter((d) => d.name);
 }
 // Least-loaded active driver under capacity; refusal is stated, never silent.
 function assignDriver(drivers, deliveries) {
  const load = new Map();
  for (const d of Array.isArray(deliveries) ? deliveries : [])
   if (d && d.driverId && ['placed', 'preparing', 'ready', 'picked-up', 'on-the-way'].includes(d.state))
    load.set(d.driverId, (load.get(d.driverId) || 0) + 1);
  const candidates = cleanDrivers(drivers).filter((d) => d.active && (load.get(d.id) || 0) < d.capacity)
   .sort((a, b) => (load.get(a.id) || 0) - (load.get(b.id) || 0));
  return candidates.length ? { ok: true, driver: candidates[0], load: load.get(candidates[0].id) || 0 }
   : { ok: false, reason: 'no-driver' };
 }
 function create(input) {
  const given = input || {};
  const at = Number.isFinite(Number(given.atMs)) ? Number(given.atMs) : Date.now();
  return { state: 'placed', driverId: text(given.driverId), driverName: text(given.driverName).slice(0, 40),
   zoneId: text(given.zoneId), zoneName: text(given.zoneName).slice(0, 40),
   distanceKm: num(given.distanceKm) === null || num(given.distanceKm) < 0 ? null : num(given.distanceKm),
   feeMinor: minor(given.feeMinor), etaMinutes: Math.max(0, Math.round(Number(given.etaMinutes) || 0)),
   assignmentReason: text(given.assignmentReason), history: [{ state: 'placed', atMs: at }] };
 }
 function transition(delivery, next, atMs) {
  const d = delivery || {};
  if (!STATES.includes(d.state) || !(LEGAL[d.state] || []).includes(next))
   return { ok: false, reason: 'illegal', from: d.state || '' };
  const at = Number.isFinite(Number(atMs)) ? Number(atMs) : Date.now();
  return { ok: true, delivery: { ...d, state: next,
   history: [...(Array.isArray(d.history) ? d.history : []), { state: next, atMs: at }] } };
 }
 const api = { VERSION, STATES, LEGAL, cleanZones, cleanDrivers, haversineKm, quote, assignDriver, create, transition };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuDelivery = api;
})(typeof window !== 'undefined' ? window : globalThis);
