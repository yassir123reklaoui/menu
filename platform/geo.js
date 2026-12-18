// Geography for the platform: distance between two points on the earth, a
// city filter, and the near-me ordering the guest home uses. Pure: the origin
// arrives as an argument, nothing here asks for permission or reads a clock.
//
// The distance is the haversine formula on a spherical earth of radius
// 6371.0088 km (IUGG mean radius). At restaurant scale (a few km) the error
// against an ellipsoid is under 0.5%, which is far below the accuracy of a
// phone fix, and it is the same formula the Worker runs, so the local list and
// the server list agree.
(function (root) {
 const EARTH_KM = 6371.0088;
 const rad = (deg) => (deg * Math.PI) / 180;
 function validCoord(point) {
  return !!point && typeof point === 'object' &&
   typeof point.lat === 'number' && Number.isFinite(point.lat) &&
   typeof point.lng === 'number' && Number.isFinite(point.lng) &&
   point.lat >= -90 && point.lat <= 90 && point.lng >= -180 && point.lng <= 180;
 }
 function haversineKm(a, b) {
  if (!validCoord(a) || !validCoord(b)) return null;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const lat1 = rad(a.lat);
  const lat2 = rad(b.lat);
  const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
   Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
 }
 // A city is compared the way a person types it: case and accents folded, and
 // surrounding spaces dropped. "Tétouan", "tetouan" and " TETOUAN " are one
 // city; the stored value is never rewritten.
 function cityKey(text) {
  return String(text === undefined || text === null ? '' : text)
   .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
   .trim().toLowerCase().replace(/\s+/g, ' ');
 }
 function filterCity(list, city) {
  const key = cityKey(city);
  if (!key) return (Array.isArray(list) ? list : []).slice();
  return (Array.isArray(list) ? list : []).filter((entry) => cityKey(entry && entry.city) === key);
 }
 // Search matches the name in any language, the city and the slug, so a guest
 // typing "atlas" or "tetouan" finds the same restaurant.
 function search(list, query) {
  const q = cityKey(query);
  if (!q) return (Array.isArray(list) ? list : []).slice();
  return (Array.isArray(list) ? list : []).filter((entry) => {
   if (!entry) return false;
   const names = entry.name && typeof entry.name === 'object' ? Object.values(entry.name) : [entry.name];
   const haystack = names.concat([entry.city, entry.slug]).map(cityKey).join(' ');
   return haystack.indexOf(q) !== -1;
  });
 }
 // Distance-annotated copy, nearest first. Entries with no usable coordinates
 // keep their relative order at the end instead of pretending to be at 0 km.
 function sortByDistance(list, origin) {
  const entries = (Array.isArray(list) ? list : []).map((entry, index) => {
   const km = haversineKm(origin, entry);
   return { entry, index, km };
  });
  entries.sort((a, b) => {
   if (a.km === null && b.km === null) return a.index - b.index;
   if (a.km === null) return 1;
   if (b.km === null) return -1;
   return a.km - b.km || a.index - b.index;
  });
  return entries.map(({ entry, km }) => ({ ...entry, distanceKm: km === null ? null : Math.round(km * 10) / 10 }));
 }
 // nearMe(list, {lat, lng, maxKm}) -> { ok, origin, restaurants, fallback }
 // No origin (permission denied, no fix, an old device) is not an error the
 // guest has to fix: the list comes back name-ordered with fallback naming why.
 function nearMe(list, opts) {
  const given = opts || {};
  const origin = { lat: given.lat, lng: given.lng };
  if (!validCoord(origin)) {
   return {
    ok: false, reason: 'no-origin', origin: null, fallback: true,
    restaurants: byName(list),
   };
  }
  const sorted = sortByDistance(list, origin);
  const maxKm = typeof given.maxKm === 'number' && given.maxKm > 0 ? given.maxKm : null;
  const kept = maxKm === null ? sorted : sorted.filter((entry) => entry.distanceKm === null || entry.distanceKm <= maxKm);
  return { ok: true, reason: null, origin, fallback: false, restaurants: kept, maxKm };
 }
 function byName(list) {
  return (Array.isArray(list) ? list : []).slice().sort((a, b) => {
   const left = cityKey(a && a.slug);
   const right = cityKey(b && b.slug);
   return left < right ? -1 : left > right ? 1 : 0;
  });
 }
 const api = { EARTH_KM, validCoord, haversineKm, distanceKm: haversineKm, cityKey, filterCity, search, sortByDistance, nearMe, byName };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformGeo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
