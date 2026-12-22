// Closures: holiday date ranges and single-date special hours, resolved into the
// day's real ranges before opening hours are evaluated. Pure: the clock arrives
// as an argument, the timezone is the restaurant's.
//
// A closure wins over everything for every date it covers (inclusive, local
// calendar dates in the restaurant timezone). Special hours replace the weekly
// ranges for that single date; an empty list closes the day.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const pad = (n) => String(n).padStart(2, '0');
 const MAX_LOOKAHEAD_DAYS = 400;
 function dayKey(ms, tz) {
  const p = hours.localParts(hours.zoneOr(tz), ms);
  return p.year + '-' + pad(p.month) + '-' + pad(p.day);
 }
 function keyOf(date) { return date.year + '-' + pad(date.month) + '-' + pad(date.day); }
 function weekdayOf(date) { return hours.DAYS[new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()]; }
 function addDays(date, offset) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + offset));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
 }
 function normalizeRanges(list) {
  const out = [];
  for (const range of Array.isArray(list) ? list : []) {
   if (!Array.isArray(range) || range.length !== 2) continue;
   const start = hours.parseTime(range[0]);
   const end = hours.parseTime(range[1]);
   if (start === null || end === null || start === end) continue;
   out.push({ start, end, wrap: end < start });
  }
  return out.sort((a, b) => a.start - b.start);
 }
 function closuresOf(restaurant) {
  return restaurant && Array.isArray(restaurant.closures) ? restaurant.closures : [];
 }
 function specialHoursOf(restaurant) {
  const map = restaurant && restaurant.specialHours;
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
 }
 // Inclusive on both ends, so a one-day closure has from === to.
 function closureFor(restaurant, key) {
  for (const closure of closuresOf(restaurant)) {
   if (!closure || typeof closure.from !== 'string' || typeof closure.to !== 'string') continue;
   if (key >= closure.from && key <= closure.to) return closure;
  }
  return null;
 }
 function hasSpecial(restaurant, key) {
  return Object.prototype.hasOwnProperty.call(specialHoursOf(restaurant), key);
 }
 // The day as it really is: closure first, then special hours, then the week.
 function rangesOn(restaurant, date) {
  const key = keyOf(date);
  const weekday = weekdayOf(date);
  const closure = closureFor(restaurant, key);
  if (closure) {
   return { key, weekday, ranges: [], closed: true, special: false, closure, reason: closure.reason || null };
  }
  if (hasSpecial(restaurant, key)) {
   const ranges = normalizeRanges(specialHoursOf(restaurant)[key]);
   return { key, weekday, ranges, closed: ranges.length === 0, special: true, closure: null, reason: null };
  }
  const ranges = hours.rangesFor(restaurant && restaurant.hours, weekday);
  return { key, weekday, ranges, closed: ranges.length === 0, special: false, closure: null, reason: null };
 }
 function openNow(day, minutes) {
  for (const range of day.ranges) {
   if (range.wrap) {
    if (minutes >= range.start) return { open: true, closesAtMinute: range.end + 1440 };
   } else if (minutes >= range.start && minutes < range.end) {
    return { open: true, closesAtMinute: range.end };
   }
  }
  return { open: false, closesAtMinute: null };
 }
 function hasSchedule(restaurant) {
  if (hours.hasSchedule(restaurant && restaurant.hours)) return true;
  const map = specialHoursOf(restaurant);
  return Object.keys(map).some((key) => normalizeRanges(map[key]).length > 0);
 }
 function closesAt(zone, date, minute) {
  const extra = Math.floor(minute / 1440);
  const closeDate = addDays(date, extra);
  return hours.localToUtc(zone, closeDate.year, closeDate.month, closeDate.day,
   Math.floor((minute % 1440) / 60), minute % 60);
 }
 // {open, hasSchedule, closesAtMs, nextOpenMs, reopensDayKey, closedReason, closure, special}
function status(restaurant, nowMs, tz) {
  const now = nowMs === undefined ? Date.now() : nowMs;
  const zone = hours.zoneOr(tz || (restaurant && restaurant.timezone));
  const local = hours.localParts(zone, now);
  const today = rangesOn(restaurant, local);
  const scheduled = hasSchedule(restaurant);
  const base = {
   open: false, hasSchedule: scheduled, closesAtMs: null, nextOpenMs: null,
   reopensDayKey: null, closedReason: today.reason, closure: today.closure, special: today.special,
  };
  // No schedule at all and nothing said about today: always open, as in
  // round 1. A special-hours list for today — even an empty one — is the
  // owner speaking about this date, so it wins over "always open".
  if (!scheduled && !today.closure && !today.special) {
   return { ...base, open: true };
  }
  const check = openNow(today, local.minutes);
  if (check.open) {
   return { ...base, open: true, closesAtMs: closesAt(zone, local, check.closesAtMinute) };
  }
  // The tail of yesterday's past-midnight window is still running, unless
  // today is a closure day or carries special hours: both own the whole
  // calendar day, so neither leaves yesterday's window open over them.
  if (!today.closure && !today.special) {
   const yesterday = rangesOn(restaurant, addDays(local, -1));
   for (const range of yesterday.ranges) {
    if (range.wrap && local.minutes < range.end) {
     return { ...base, open: true, closesAtMs: closesAt(zone, local, range.end) };
    }
   }
  }
  let nextOpenMs = null;
  let reopensDayKey = null;
  for (let offset = 0; offset <= MAX_LOOKAHEAD_DAYS; offset += 1) {
   const date = addDays(local, offset);
   const day = rangesOn(restaurant, date);
   for (const range of day.ranges) {
    const candidate = hours.localToUtc(zone, date.year, date.month, date.day,
     Math.floor(range.start / 60), range.start % 60);
    if (candidate > now && (nextOpenMs === null || candidate < nextOpenMs)) {
     nextOpenMs = candidate;
     reopensDayKey = day.key;
    }
   }
   if (nextOpenMs !== null) break;
  }
  return { ...base, open: false, nextOpenMs, reopensDayKey };
}
// Order slots: every date's ranges, closures skipped, special hours honoured,
// past-midnight tails kept, and one entry per instant (a clock change can map
// two wall-clock times onto the same moment).
function slots(restaurant, nowMs, tz, opts) {
  const now = nowMs === undefined ? Date.now() : nowMs;
  const zone = hours.zoneOr(tz || (restaurant && restaurant.timezone));
  const options = opts || {};
  const num = (value, fallback) => (Number.isFinite(value) && value >= 0 ? value : fallback);
  const step = num(options.stepMinutes, 15) || 15;
  const days = num(options.days, 7) || 7;
  const lead = num(options.leadMinutes, 20);
  const limit = num(options.limit, 60) || 60;
  if (!hasSchedule(restaurant)) return [];
  const local = hours.localParts(zone, now);
  const earliest = now + lead * 60000;
  const out = [];
  const seen = new Set();
  // Offset -1 so the tail of yesterday's window is offered while it runs.
  for (let offset = -1; offset < days && out.length < limit; offset += 1) {
   const date = addDays(local, offset);
   const day = rangesOn(restaurant, date);
   if (day.closed) continue;
   for (const range of day.ranges) {
    const end = range.wrap ? range.end + 1440 : range.end;
    for (let minute = Math.ceil(range.start / step) * step; minute < end; minute += step) {
     const extraDay = Math.floor(minute / 1440);
     const slotDate = addDays(date, extraDay);
     const atMs = hours.localToUtc(zone, slotDate.year, slotDate.month, slotDate.day,
      Math.floor((minute % 1440) / 60), minute % 60);
     if (atMs < earliest) continue;
     // A slot that spills onto the next calendar date must not land in a
     // closure, nor in a special-hours day outside that day's own ranges:
     // special hours own the whole calendar day (status() drops yesterday's
     // tail there), so an empty special list closes the spill too (bug 31).
     // A spill minute inside the special ranges is a real slot even when
     // that date's own ranges fall outside the days window.
     if (extraDay > 0) {
      const spillDay = rangesOn(restaurant, slotDate);
      if (spillDay.closure) continue;
      if (spillDay.special && !openNow(spillDay, minute % 1440).open) continue;
     }
     if (seen.has(atMs)) continue;
     seen.add(atMs);
     out.push({ atMs });
     if (out.length >= limit) break;
    }
    if (out.length >= limit) break;
   }
  }
  return out.sort((a, b) => a.atMs - b.atMs);
}
function problems(restaurant) {
  const E = [];
  if (!restaurant || typeof restaurant !== 'object') return E;
  const list = restaurant.closures;
  if (list !== undefined && list !== null) {
   if (!Array.isArray(list)) {
    E.push('restaurant.closures: must be an array of {from, to, reason}');
   } else {
    const ids = new Set();
    list.forEach((closure, i) => {
     const at = 'restaurant.closures[' + i + ']';
     if (!closure || typeof closure !== 'object' || Array.isArray(closure)) {
      E.push(at + ': must be an object'); return;
     }
     if (typeof closure.id !== 'string' || !closure.id.trim()) E.push(at + '.id: must be a non-empty string');
     else if (ids.has(closure.id)) E.push(at + '.id: duplicate closure id "' + closure.id + '"');
     else ids.add(closure.id);
     if (!hours.validDay(closure.from)) E.push(at + '.from: must be a date such as 2026-12-24');
     if (!hours.validDay(closure.to)) E.push(at + '.to: must be a date such as 2026-12-26');
     if (hours.validDay(closure.from) && hours.validDay(closure.to) && closure.from > closure.to) {
      E.push(at + ': "from" is after "to"');
     }
     if (closure.reason !== undefined && closure.reason !== null && closure.reason !== '') {
      if (typeof closure.reason === 'string') { /* a plain string is a valid localized value */ } else if (typeof closure.reason !== 'object' || Array.isArray(closure.reason)) {
       E.push(at + '.reason: must be text or a {locale: text} object');
      } else {
       for (const key of Object.keys(closure.reason)) {
        if (typeof closure.reason[key] !== 'string') E.push(at + '.reason.' + key + ': must be text');
       }
      }
     }
    });
    const valid = list.filter((c) => c && hours.validDay(c.from) && hours.validDay(c.to) && c.from <= c.to)
     .slice().sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
    for (let i = 1; i < valid.length; i += 1) {
     if (valid[i].from <= valid[i - 1].to) {
      E.push('restaurant.closures: "' + valid[i].from + '..' + valid[i].to + '" overlaps "' +
       valid[i - 1].from + '..' + valid[i - 1].to + '"');
     }
    }
   }
  }
  const special = restaurant.specialHours;
  if (special !== undefined && special !== null) {
   if (typeof special !== 'object' || Array.isArray(special)) {
    E.push('restaurant.specialHours: must be an object keyed by date');
   } else {
    for (const key of Object.keys(special)) {
     const at = 'restaurant.specialHours["' + key + '"]';
     if (!hours.validDay(key)) { E.push(at + ': the key must be a date such as 2026-12-31'); continue; }
     const ranges = special[key];
     if (!Array.isArray(ranges)) { E.push(at + ': must be an array of [start, end] pairs'); continue; }
     ranges.forEach((range, i) => {
      if (!Array.isArray(range) || range.length !== 2) { E.push(at + '[' + i + ']: must be [start, end]'); return; }
      const start = hours.parseTime(range[0]);
      const end = hours.parseTime(range[1]);
      if (start === null) E.push(at + '[' + i + '][0]: time must look like 10:00');
      if (end === null) E.push(at + '[' + i + '][1]: time must look like 14:00');
      if (start !== null && end !== null && start === end) {
       E.push(at + '[' + i + ']: starts and ends at the same time');
      }
     });
    }
   }
  }
  return E;
}
const api = {
 MAX_LOOKAHEAD_DAYS, dayKey, keyOf, weekdayOf, addDays, normalizeRanges,
 closureFor, hasSpecial, rangesOn, hasSchedule, status, slots, problems,
}; if (isNode) module.exports = api; root.MenuClosures = api;
})(typeof window !== 'undefined' ? window : globalThis);
