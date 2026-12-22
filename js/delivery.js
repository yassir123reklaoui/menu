// Delivery system (round 24): zones with distance fees, driver assignment,
// guest-visible delivery states. Pure; money integer minor units.
(function (root) {
 const VERSION = 1;
 const STATES = ['placed', 'preparing', 'ready', 'picked-up', 'on-the-way', 'delivered', 'cancelled'];
 const LEGAL = { placed: ['preparing', 'cancelled'], preparing: ['ready', 'cancelled'],
  ready: ['picked-up', 'cancelled'], 'picked-up': ['on-the-way'], 'on-the-way': ['delivered'],
  delivered: [], cancelled: [] };
 const text = (v) => String(v == null ? '' : v).trim();
 // Same money ceiling as js/money.js / js/menu.js (bugs 52/54): 1e21 minor
 // units is past float precision, so it is not money and never a fee.
 const MAX_MINOR = 100000000000;
 // A present-but-unsafe amount is invalid (null), not silently 0: a zone
 // priced at 1e21 must be refused, not quoted free or astronomical.
 // Absent/negative amounts keep the old cleaning (0).
 const minor = (v) => {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < 0) return 0;
  return Number.isSafeInteger(rounded) && rounded <= MAX_MINOR ? rounded : null;
 };
 // null/''/false is "not recorded", never the epoch (bug 48): only a real
 // positive timestamp is kept, anything else means "now".
 const stamp = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : Date.now());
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
  // A zone carrying unsafe money (bug 52's huge fee) is not a usable zone:
  // dropping it makes quote() refuse honestly instead of charging it.
  })).filter((z) => z.feeMinor !== null && z.perKmMinor !== null
   && z.minOrderMinor !== null && z.freeAboveMinor !== null)
   .sort((a, b) => a.maxKm - b.maxKm);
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
  if (subtotal === null) return { ok: false, reason: 'bad-subtotal' };
  const zone = rows.find((z) => km <= z.maxKm);
  if (!zone) return { ok: false, reason: 'outside-zones', maxKm: rows.length ? rows[rows.length - 1].maxKm : 0 };
  if (subtotal < zone.minOrderMinor) return { ok: false, reason: 'below-minimum', zone, missingMinor: zone.minOrderMinor - subtotal };
  let fee = zone.feeMinor + Math.round(Math.max(0, km - 1) * zone.perKmMinor);
  if (zone.freeAboveMinor && subtotal >= zone.freeAboveMinor) fee = 0;
  // Base + per-km can still run past the money ceiling (bug 52): refuse
  // rather than quote a fee no order total can safely carry.
  if (!Number.isSafeInteger(fee) || fee > MAX_MINOR) return { ok: false, reason: 'fee-too-large', zone };
  return { ok: true, zone, distanceKm: Math.round(km * 10) / 10, feeMinor: fee,
   etaMinutes: zone.etaMinutes + Math.round(km * 2), totalMinor: subtotal + fee };
 }
 function cleanDrivers(list) {
  const seenIds = new Set(), seenPeople = new Set(), out = [];
  for (const d of (Array.isArray(list) ? list : []).filter(Boolean).slice(0, 100)) {
   const row = {
    id: text(d.id) || 'driver-' + (out.length + 1), name: text(d.name).slice(0, 40),
    phone: text(d.phone).slice(0, 24), active: d.active !== false,
    capacity: Math.max(1, Math.min(10, Math.round(Number(d.capacity) || 3))),
   };
   if (!row.name) continue;
   // One driver, one row (bug 52): the same id twice, or the same
   // name+phone typed twice, is a duplicate — first row wins. Two
   // drivers who share a name but not a phone are two people.
   const person = row.name.toLowerCase() + '|' + row.phone.replace(/\D/g, '');
   if (seenIds.has(row.id) || seenPeople.has(person)) continue;
   seenIds.add(row.id); seenPeople.add(person); out.push(row);
  }
  return out;
 }
 // The console's add/remove, as pure decisions the card renders (bug 52:
 // adding the same name twice made two drivers and there was no delete).
 function addDriver(drivers, name, id) {
  const rows = cleanDrivers(drivers);
  const clean = text(name).slice(0, 40);
  if (!clean) return { ok: false, reason: 'name', drivers: rows };
  if (rows.some((d) => d.name.toLowerCase() === clean.toLowerCase()))
   return { ok: false, reason: 'duplicate', drivers: rows };
  const base = text(id) || 'driver-' + Date.now().toString(36);
  let newId = base, n = 2;
  while (rows.some((d) => d.id === newId)) { newId = base + '-' + n; n += 1; }
  const driver = { id: newId, name: clean, phone: '', active: true, capacity: 3 };
  return { ok: true, driver, drivers: rows.concat(driver) };
 }
 function removeDriver(drivers, id) {
  const rows = cleanDrivers(drivers);
  const next = rows.filter((d) => d.id !== text(id));
  return { ok: next.length !== rows.length, drivers: next };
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
  const at = stamp(given.atMs);
  return { state: 'placed', driverId: text(given.driverId), driverName: text(given.driverName).slice(0, 40),
   zoneId: text(given.zoneId), zoneName: text(given.zoneName).slice(0, 40),
   distanceKm: num(given.distanceKm) === null || num(given.distanceKm) < 0 ? null : num(given.distanceKm),
   feeMinor: minor(given.feeMinor) || 0, etaMinutes: Math.max(0, Math.round(Number(given.etaMinutes) || 0)),
   assignmentReason: text(given.assignmentReason), history: [{ state: 'placed', atMs: at }] };
 }
 function transition(delivery, next, atMs) {
  const d = delivery || {};
  if (!STATES.includes(d.state) || !(LEGAL[d.state] || []).includes(next))
   return { ok: false, reason: 'illegal', from: d.state || '' };
  const at = stamp(atMs);
  return { ok: true, delivery: { ...d, state: next,
   history: [...(Array.isArray(d.history) ? d.history : []), { state: next, atMs: at }] } };
 }
 // Undoing the kitchen side before pickup rewinds delivery with it (bug 21):
 // ready -> preparing -> placed are the only backward edges, and only while
 // the food is still in the building. Once a rider has it (picked-up and
 // beyond), or the delivery is delivered/cancelled, there is no rewind.
 const REWINDABLE = ['placed', 'preparing', 'ready'];
 function rewind(delivery, next, atMs) {
  const d = delivery || {};
  const from = REWINDABLE.indexOf(d.state), to = REWINDABLE.indexOf(next);
  if (from === -1 || to === -1 || to >= from)
   return { ok: false, reason: 'illegal-rewind', from: d.state || '' };
  const at = stamp(atMs);
  return { ok: true, delivery: { ...d, state: next,
   history: [...(Array.isArray(d.history) ? d.history : []), { state: next, atMs: at }] } };
 }
 const api = { VERSION, STATES, LEGAL, REWINDABLE, MAX_MINOR, cleanZones, cleanDrivers, addDriver, removeDriver, haversineKm, quote, assignDriver, create, transition, rewind };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuDelivery = api;
})(typeof window !== 'undefined' ? window : globalThis);
