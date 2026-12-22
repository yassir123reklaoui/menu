// Hours: opening hours, open/closed status and order-time slots.
(function (root) {
 const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
 // The restaurant's zone, validated. A missing/invalid zone falls back to the
 // seed home zone (Africa/Casablanca, as discovery already did) — never to
 // the guest device's zone and never silently to UTC, which showed a closed
 // restaurant as open on a UTC device.
 const DEFAULT_ZONE = 'Africa/Casablanca';
 function zoneOr(tz, fallback) {
  const wanted = typeof tz === 'string' ? tz.trim() : '';
  if (wanted) {
   try { new Intl.DateTimeFormat('en', { timeZone: wanted }); return wanted; } catch (e) { /* fall through */ }
  }
  return fallback || DEFAULT_ZONE;
 }
 function parseTime(value) {
  if (typeof value !== 'string') return null; const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null; const h = Number(m[1]); const min = Number(m[2]);
  if (h > 24 || min > 59) return null; if (h === 24 && min !== 0) return null; return h * 60 + min;
 }
 function formatMinutes(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
 }
 function offsetMinutes(tz, utcMs) {
  const dtf = new Intl.DateTimeFormat('en-US', {
   timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }); const parts = {}; for (const p of dtf.formatToParts(new Date(utcMs))) parts[p.type] = p.value;
  const hour = Number(parts.hour) % 24; const asUtc = Date.UTC(
   Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute), Number(parts.second)
  ); return Math.round((asUtc - utcMs) / 60000);
 }
 function localParts(tz, utcMs) {
  const off = offsetMinutes(tz, utcMs); const local = new Date(utcMs + off * 60000); return {
   year: local.getUTCFullYear(), month: local.getUTCMonth() + 1, day: local.getUTCDate(),
   weekday: local.getUTCDay(), dayKey: DAYS[local.getUTCDay()], minutes: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
 }
 function localToUtc(tz, year, month, day, hour, minute) {
  const naive = Date.UTC(year, month - 1, day, hour, minute); let guess = naive; for (let i = 0; i < 3; i += 1) {
   const off = offsetMinutes(tz, guess); const next = naive - off * 60000; if (next === guess) break; guess = next;
  }
  return guess;
 }
 function validDay(text) {
  if (typeof text !== 'string') return false; const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!m) return false; const year = Number(m[1]); const month = Number(m[2]); const day = Number(m[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
 }
 function dayKeyFromDate(year, month, day) {
  return DAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
 }
 function addDays(year, month, day, offset) {
  const d = new Date(Date.UTC(year, month - 1, day + offset));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
 }
 function rangesFor(hours, dayKey) {
  const list = hours && Array.isArray(hours[dayKey]) ? hours[dayKey] : []; const out = []; for (const range of list) {
   if (!Array.isArray(range) || range.length !== 2) continue; const start = parseTime(range[0]);
   const end = parseTime(range[1]); if (start === null || end === null || start === end) continue;
   out.push({ start, end, wrap: end < start });
  }
  return out.sort((a, b) => a.start - b.start);
 }
 function hasSchedule(hours) {
  if (!hours || typeof hours !== 'object') return false; return DAYS.some((d) => rangesFor(hours, d).length > 0);
 }
 function isOpenAt(hours, dayKey, minutes) {
  for (const r of rangesFor(hours, dayKey)) {
   if (r.wrap) {
    if (minutes >= r.start) return { open: true, closesAtMinute: r.end + 1440 };
   } else if (minutes >= r.start && minutes < r.end) {
    return { open: true, closesAtMinute: r.end };
   }
  }
  const idx = DAYS.indexOf(dayKey); const yesterday = DAYS[(idx + 6) % 7]; for (const r of rangesFor(hours, yesterday)) {
   if (r.wrap && minutes < r.end) return { open: true, closesAtMinute: r.end };
  }
  return { open: false, closesAtMinute: null };
 }
 function status(hours, nowMs, tz) {
  const now = nowMs === undefined ? Date.now() : nowMs; const zone = zoneOr(tz); if (!hasSchedule(hours)) {
   return { open: true, hasSchedule: false, closesAtMs: null, nextOpenMs: null };
  }
  const local = localParts(zone, now); const check = isOpenAt(hours, local.dayKey, local.minutes); if (check.open) {
   const closeMinute = check.closesAtMinute; const extraDay = Math.floor(closeMinute / 1440);
   const closeDate = addDays(local.year, local.month, local.day, extraDay); const closesAtMs = localToUtc(
    zone, closeDate.year, closeDate.month, closeDate.day, Math.floor((closeMinute % 1440) / 60), closeMinute % 60
   ); return { open: true, hasSchedule: true, closesAtMs, nextOpenMs: null };
  }
  let nextOpenMs = null; for (let offset = 0; offset <= 8 && nextOpenMs === null; offset += 1) {
   const date = addDays(local.year, local.month, local.day, offset);
   const key = dayKeyFromDate(date.year, date.month, date.day); for (const r of rangesFor(hours, key)) {
    const candidate = localToUtc(
     zone, date.year, date.month, date.day, Math.floor(r.start / 60), r.start % 60
    ); if (candidate > now && (nextOpenMs === null || candidate < nextOpenMs)) nextOpenMs = candidate;
   }
  }
  return { open: false, hasSchedule: true, closesAtMs: null, nextOpenMs };
 }
 function slots(hours, nowMs, tz, opts) {
  const now = nowMs === undefined ? Date.now() : nowMs; const zone = zoneOr(tz);
  const step = (opts && opts.stepMinutes) || 15; const days = (opts && opts.days) || 7;
  const lead = (opts && opts.leadMinutes) || 20; const limit = (opts && opts.limit) || 60;
  if (!hasSchedule(hours)) return []; const local = localParts(zone, now); const earliest = now + lead * 60000; const out = [];
  for (let offset = 0; offset < days && out.length < limit; offset += 1) {
   const date = addDays(local.year, local.month, local.day, offset);
   const key = dayKeyFromDate(date.year, date.month, date.day); for (const r of rangesFor(hours, key)) {
    const end = r.wrap ? r.end + 1440 : r.end; for (let minute = Math.ceil(r.start / step) * step; minute < end; minute += step) {
     const extraDay = Math.floor(minute / 1440); const slotDate = addDays(date.year, date.month, date.day, extraDay);
     const atMs = localToUtc(
      zone, slotDate.year, slotDate.month, slotDate.day, Math.floor((minute % 1440) / 60), minute % 60
     ); if (atMs < earliest) continue; out.push({ atMs }); if (out.length >= limit) break;
    }
    if (out.length >= limit) break;
   }
  }
  return out;
 }
 function timeFormatter(tz, lang) {
  const opts = { timeZone: zoneOr(tz), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  if (/^ar\b/i.test(lang || '')) opts.numberingSystem = 'latn'; return new Intl.DateTimeFormat(lang || 'en', opts);
 }
 function formatTime(tz, ms, lang) {
  if (ms === null || ms === undefined) return ''; return timeFormatter(tz, lang).format(new Date(ms));
 }
 // The weekday on its own, for "reopens Sunday". French and Spanish short
// weekdays carry a trailing dot or comma ("dim.", "dom,"), which a naive
// split on the date-time string used to leak into the sentence.
function formatWeekday(tz, ms, lang) {
  if (ms === null || ms === undefined) return '';
  const opts = { timeZone: zoneOr(tz), weekday: 'short' };
  if (/^ar\b/i.test(lang || '')) opts.numberingSystem = 'latn';
  let text;
  try { text = new Intl.DateTimeFormat(lang || 'en', opts).format(new Date(ms)); }
  catch (e) { text = new Intl.DateTimeFormat('en', opts).format(new Date(ms)); }
  return text.replace(/[.,;\s]+$/u, '');
 }
 function formatDayTime(tz, ms, lang) {
  if (ms === null || ms === undefined) return '';
  const opts = { timeZone: zoneOr(tz), weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  if (/^ar\b/i.test(lang || '')) opts.numberingSystem = 'latn'; return new Intl.DateTimeFormat(lang || 'en', opts).format(new Date(ms));
 }
 const api = {
  DAYS, DEFAULT_ZONE, zoneOr, parseTime, formatMinutes, offsetMinutes, localParts, localToUtc,
  rangesFor, hasSchedule, isOpenAt, status, slots, formatTime, formatDayTime, formatWeekday, validDay,
 }; if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuHours = api;
})(typeof window !== 'undefined' ? window : globalThis);
