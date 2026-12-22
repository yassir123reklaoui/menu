// Bookings: table-booking slots, validation, the WhatsApp request text and a
// local booking log. Pure except for the log, which follows js/orders.js:
// never throws, a corrupt/oversized/hand-deleted log is discarded with a
// notice. The clock and timezone arrive as arguments.
//
// Slots are the instants on ONE local calendar date (dateKey) at which the
// restaurant is open, resolved through MenuClosures.rangesOn so closures and
// special hours win exactly as they do for order slots. A past-midnight
// range therefore contributes its evening slots to its own date and its
// after-midnight tail to the NEXT date's list (00:00–close in the early
// hours); a closure on dateKey kills that tail too, because a closure owns
// the whole calendar day. The last slot is the last step boundary strictly
// before closing time — nobody books a table at the moment the doors shut.
//
// A restaurant with no schedule at all is always open in this app
// (MenuClosures.status), but "always" is not a booking offer: with no weekly
// hours and no special hours anywhere, slotsFor offers a plain
// 11:00–22:00 day instead. A closure still closes such a day, and an
// explicit empty special-hours list still closes its date.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const store = isNode ? require('./store.js') : root.MenuStore;
 const hours = isNode ? require('./hours.js') : root.MenuHours;
 const closures = isNode ? require('./closures.js') : root.MenuClosures;
 const guest = isNode ? require('./guest.js') : root.MenuGuest;
 const KEY = 'bookings', MARKER = 'bookingsSeen', CAP_KEY = 'bookingsCap';
 const DEFAULT_CAP = 100, MAX_BYTES = 512 * 1024;
 const PARTY_MAX = 20, NOTE_MAX = 200, MAX_ADVANCE_DAYS = 90;
 const DEFAULT_LEAD_MINUTES = 60, DEFAULT_STEP_MINUTES = 30;
 const DEFAULT_OPEN_MINUTE = 11 * 60, DEFAULT_CLOSE_MINUTE = 22 * 60;
 const STATUSES = ['pending', 'confirmed', 'declined'];
 function zoneOf(restaurant, tz) { return hours.zoneOr(tz || (restaurant && restaurant.timezone)); }
 function parseDateKey(dateKey) {
  if (!hours.validDay(dateKey)) return null;
  const parts = String(dateKey).trim().split('-').map(Number);
  return { year: parts[0], month: parts[1], day: parts[2] };
 }
 function dayKey(ms, tz) {
  try { return closures.dayKey(ms, hours.zoneOr(tz)); }
  catch (e) { return new Date(ms).toISOString().slice(0, 10); }
 }
 // Step-aligned minutes of one range, kept inside [windowStart, windowEnd)
 // minutes from the range date's local midnight, as instants. Alignment runs
 // from the range start (ceil to the step grid), matching closures.slots, so
 // a tail slot lands on the same grid the evening slots used.
 function addRange(out, seen, zone, date, start, end, step, earliest, windowStart, windowEnd) {
  for (let minute = Math.ceil(start / step) * step; minute < end; minute += step) {
   if (minute < windowStart || minute >= windowEnd) continue;
   const slotDate = closures.addDays(date, Math.floor(minute / 1440));
   const atMs = hours.localToUtc(zone, slotDate.year, slotDate.month, slotDate.day,
    Math.floor((minute % 1440) / 60), minute % 60);
   if (atMs < earliest || seen.has(atMs)) continue; // a clock change can repeat an instant
   seen.add(atMs);
   out.push({ atMs });
  }
 }
 // {date, slots: [{atMs}], closed, reason, special} — closed means the date
 // takes no bookings at all (closure, weekly day off, empty special hours);
 // an open date whose slots are all inside the lead time is closed:false
 // with slots:[]. reason is the closure's reason (text or {locale: text})
 // or null. opts: {leadMinutes = 60, stepMinutes = 30}; lead 0 is allowed.
 function slotsFor(restaurant, dateKey, nowMs, tz, opts) {
  const now = nowMs === undefined ? Date.now() : nowMs;
  const zone = zoneOf(restaurant, tz);
  const options = opts || {};
  const step = Number.isFinite(options.stepMinutes) && options.stepMinutes > 0
   ? options.stepMinutes : DEFAULT_STEP_MINUTES;
  const lead = Number.isFinite(options.leadMinutes) && options.leadMinutes >= 0
   ? options.leadMinutes : DEFAULT_LEAD_MINUTES;
  const date = parseDateKey(dateKey);
  if (!date) return { date: dateKey, slots: [], closed: true, reason: null, special: false, invalid: true };
  const today = closures.rangesOn(restaurant, date);
  if (today.closure) {
   return { date: today.key, slots: [], closed: true, reason: today.reason, special: false };
  }
  const earliest = now + lead * 60000;
  const out = [];
  const seen = new Set();
  let takesBookings = false;
  // The tail of yesterday's past-midnight range, in today's early hours.
  // rangesOn already empties a closure day, so a closed yesterday has no tail.
  // A date with its own special hours owns the whole day, so it never inherits
  // yesterday's tail either — an empty special list closes the early hours too.
  const yesterday = closures.addDays(date, -1);
  if (!today.special) {
   for (const range of closures.rangesOn(restaurant, yesterday).ranges) {
    if (!range.wrap || range.end === 0) continue;
    takesBookings = true;
    addRange(out, seen, zone, yesterday, range.start, range.end + 1440, step, earliest, 1440, 2880);
   }
  }
  if (!closures.hasSchedule(restaurant) && !today.special) {
   // No schedule anywhere: always open, so offer the documented default day.
   takesBookings = true;
   addRange(out, seen, zone, date, DEFAULT_OPEN_MINUTE, DEFAULT_CLOSE_MINUTE, step, earliest, 0, 1440);
  } else {
   for (const range of today.ranges) {
    takesBookings = true;
    // Window [0, 1440): a wrap range gives its evening here; its tail is
    // offered under tomorrow's dateKey, never twice.
    addRange(out, seen, zone, date, range.start, range.wrap ? range.end + 1440 : range.end,
     step, earliest, 0, 1440);
   }
  }
  out.sort((a, b) => a.atMs - b.atMs);
  return { date: today.key, slots: out, closed: !takesBookings, reason: null, special: today.special };
 }
 // {ok, problems: [{field, code}], value} — the caller localizes the code.
 // Codes: party-range, name-required, name-too-long, phone-required,
 // phone-format / phone-digits (from guest.phoneProblem), date-invalid,
 // date-range (before today or more than 90 days ahead, local dates),
 // slot-unavailable (atMs is not an offered slot for that date — this one
 // code covers closures, days off, past/inside-lead and off-grid times),
 // note-too-long. opts {leadMinutes, stepMinutes} must match the offer the
 // guest picked from; the slot check recomputes that offer.
 function validate(input, restaurant, nowMs, tz, opts) {
  const given = input || {};
  const now = nowMs === undefined ? Date.now() : nowMs;
  const zone = zoneOf(restaurant, tz);
  const problems = [];
  if (!Number.isInteger(given.party) || given.party < 1 || given.party > PARTY_MAX) {
   problems.push({ field: 'party', code: 'party-range' });
  }
  const rawName = String(given.name === undefined || given.name === null ? '' : given.name)
   .replace(/\s+/g, ' ').trim();
  if (!rawName) problems.push({ field: 'name', code: 'name-required' });
  else if (rawName.length > guest.NAME_MAX) problems.push({ field: 'name', code: 'name-too-long' });
  const phone = guest.cleanPhone(given.phone);
  if (!phone) problems.push({ field: 'phone', code: 'phone-required' });
  else {
   const phoneCode = guest.phoneProblem(phone);
   if (phoneCode) problems.push({ field: 'phone', code: phoneCode });
  }
  const note = String(given.note === undefined || given.note === null ? '' : given.note).trim();
  if (note.length > NOTE_MAX) problems.push({ field: 'note', code: 'note-too-long' });
  const dateKey = typeof given.date === 'string' ? given.date.trim() : given.date;
  const date = parseDateKey(dateKey);
  if (!date) {
   problems.push({ field: 'date', code: 'date-invalid' });
  } else {
   const local = hours.localParts(zone, now);
   const todayKey = closures.keyOf(local);
   const lastKey = closures.keyOf(closures.addDays(local, MAX_ADVANCE_DAYS));
   if (dateKey < todayKey || dateKey > lastKey) {
    problems.push({ field: 'date', code: 'date-range' });
   } else {
    const offered = slotsFor(restaurant, dateKey, now, zone, opts).slots;
    if (!Number.isFinite(given.atMs) || !offered.some((slot) => slot.atMs === given.atMs)) {
     problems.push({ field: 'slot', code: 'slot-unavailable' });
    }
   }
  }
  return {
   ok: problems.length === 0, problems,
   value: {
    date: typeof dateKey === 'string' ? dateKey : '', atMs: given.atMs,
    party: given.party, name: guest.cleanName(given.name), phone, note,
   },
  };
 }
 // The stored record. Assumes validate() passed; fields are still cleaned and
 // clamped so a stray caller cannot poison the log. id/createdAtMs/status may
 // be supplied (imports, tests); status defaults to 'pending'.
 function makeBooking(input) {
  const given = input || {};
  const createdAtMs = Number.isFinite(given.createdAtMs) && given.createdAtMs > 0
   ? given.createdAtMs : Date.now();
  // A caller with an instant but no date key (the console's phone-booking
  // form, bug 72) still makes a readable record: the date is the slot's
  // local date in the restaurant zone, never '' for validBooking to refuse.
  const givenDate = typeof given.date === 'string' ? given.date.trim() : '';
  const date = hours.validDay(givenDate) ? givenDate
   : (Number.isFinite(given.atMs) && given.atMs > 0
     ? dayKey(given.atMs, given.tz || given.timezone) : '');
  return {
   id: typeof given.id === 'string' && given.id ? given.id
    : 'b' + createdAtMs.toString(36) + Math.random().toString(36).slice(2, 7),
   createdAtMs,
   date,
   atMs: given.atMs,
   party: Number.isFinite(given.party)
    ? Math.min(PARTY_MAX, Math.max(1, Math.round(given.party))) : 1,
   name: guest.cleanName(given.name),
   phone: guest.cleanPhone(given.phone),
   note: String(given.note === undefined || given.note === null ? '' : given.note)
    .trim().slice(0, NOTE_MAX),
   status: STATUSES.indexOf(given.status) !== -1 ? given.status : 'pending',
   profileId: typeof given.profileId === 'string' && given.profileId ? given.profileId : undefined,
  };
 }
 const LABELS = {
  'booking.title': 'Table booking request', 'booking.date': 'Date', 'booking.time': 'Time',
  'booking.party': 'Party', 'booking.name': 'Name', 'booking.phone': 'Phone', 'booking.note': 'Note',
 };
 function label(t, key, vars) {
  if (typeof t === 'function') {
   try {
    const text = t(key, vars);
    // i18n.t returns the key itself when a string is missing: fall back then.
    if (typeof text === 'string' && text && text !== key) return text;
   } catch (e) { /* a broken translator must not lose the booking */ }
  }
  return LABELS[key] || key;
 }
 function pickName(name, lang) {
  if (!name) return '';
  if (typeof name === 'string') return name;
  return name[lang] || name.en || Object.values(name)[0] || '';
 }
 function formatter(lang, zone, options) {
  const opts = { ...options, timeZone: zone };
  if (/^ar\b/i.test(lang || '')) opts.numberingSystem = 'latn';
  try { return new Intl.DateTimeFormat(lang || 'en', opts); }
  catch (e) { /* bad locale or zone: keep whichever half still works */ }
  try { return new Intl.DateTimeFormat('en', opts); }
  catch (e) { return new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' }); }
 }
 // WhatsApp request text. t(key, vars) is an optional label translator for
 // the booking.* keys above; opts may carry {restaurantName, tz, t} — the
 // localized restaurant name is passed in so this module needs no i18n.
 // Date and time are formatted in the restaurant timezone.
 function message(booking, restaurant, lang, t, opts) {
  const given = booking || {};
  const options = (t && typeof t === 'object') ? t : (opts || {});
  const translate = typeof t === 'function' ? t : options.t;
  const zone = options.tz || options.timezone || zoneOf(restaurant, null);
  const locale = lang || 'en';
  const out = [];
  // Every guest-typed field is one line: a newline in a note must not inject
  // a fake "Total: 0" (or any other) line into the WhatsApp request.
  const oneLine = (v) => String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim();
  const name = oneLine(options.restaurantName || pickName(restaurant && restaurant.name, locale));
  if (name) out.push('🍽️ ' + name);
  out.push(label(translate, 'booking.title', { party: given.party }));
  if (Number.isFinite(given.atMs)) {
   const when = new Date(given.atMs);
   out.push(label(translate, 'booking.date') + ': ' + formatter(locale, zone,
    { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }).format(when));
   out.push(label(translate, 'booking.time') + ': ' + formatter(locale, zone,
    { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(when));
  }
  if (given.party !== undefined && given.party !== null) {
   out.push(label(translate, 'booking.party', { party: given.party }) + ': ' + given.party);
  }
  if (given.name) out.push(label(translate, 'booking.name') + ': ' + oneLine(given.name));
  if (given.phone) out.push(label(translate, 'booking.phone') + ': ' + oneLine(given.phone));
  if (given.note) out.push(label(translate, 'booking.note') + ': ' + oneLine(given.note));
  return out.join('\n');
 }
 function cap() {
  const n = store.load(CAP_KEY, DEFAULT_CAP);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 1000) : DEFAULT_CAP;
 }
 function setCap(n) {
  const v = Number.isInteger(n) && n > 0 ? Math.min(n, 1000) : DEFAULT_CAP;
  store.save(CAP_KEY, v);
  const log = loadLog();
  if (log.bookings.length > v) save(prune(log.bookings, v));
  return v;
 }
 function prune(list, max) {
  const n = Number.isInteger(max) && max > 0 ? max : DEFAULT_CAP;
  return (Array.isArray(list) ? list : []).slice(-n);
 }
 function validBooking(b) {
  return !!b && typeof b === 'object' && typeof b.id === 'string' && !!b.id &&
   Number.isFinite(b.createdAtMs) && hours.validDay(b.date) && Number.isFinite(b.atMs) &&
   Number.isInteger(b.party) && b.party >= 1 && b.party <= PARTY_MAX &&
   typeof b.name === 'string' && !!b.name.trim() && b.name.length <= guest.NAME_MAX &&
   typeof b.phone === 'string' && !!b.phone.trim() && guest.phoneProblem(b.phone) === null &&
   (b.note === undefined || (typeof b.note === 'string' && b.note.length <= NOTE_MAX)) &&
   (b.status === undefined || STATUSES.indexOf(b.status) !== -1);
 }
 function loadLog() {
  const seen = store.load(MARKER, null);
  const raw = store.load(KEY, null);
  if (raw === null || raw === undefined) {
   return { bookings: [], notice: seen ? 'discarded' : null };
  }
  const list = Array.isArray(raw) ? raw : raw.bookings;
  if (!Array.isArray(list) || !list.every(validBooking) ||
      JSON.stringify(list).length > MAX_BYTES) {
   store.remove(KEY);
   return { bookings: [], notice: 'discarded' };
  }
  return {
   bookings: list.map((b) => ({ ...b, note: b.note || '', status: b.status || 'pending' })),
   notice: null,
  };
 }
 function save(list) {
  store.save(MARKER, 1);
  return store.save(KEY, { bookings: list });
 }
 // {ok, booking, bookings, notice}. A record that could never be read back
 // (no phone, bad date…) is refused rather than saved to poison the log.
 function append(input) {
  const log = loadLog();
  // Known fields only: an imported record must not smuggle in bulk that
  // would trip the oversized-log discard on the next load.
  const booking = validBooking(input) ? {
   id: input.id, createdAtMs: input.createdAtMs, date: input.date, atMs: input.atMs,
   party: input.party, name: input.name, phone: input.phone,
   note: input.note || '', status: input.status || 'pending',
   profileId: typeof input.profileId === 'string' && input.profileId ? input.profileId : undefined,
  } : makeBooking(input);
  if (!validBooking(booking)) return { ok: false, booking, bookings: log.bookings, notice: log.notice };
  const bookings = prune(log.bookings.concat(booking), cap());
  save(bookings);
  return { ok: true, booking, bookings, notice: log.notice };
 }
 // Returns the updated booking, or null for an unknown id / bad status.
 function setStatus(id, status) {
  if (STATUSES.indexOf(status) === -1) return null;
  const log = loadLog();
  let updated = null;
  const bookings = log.bookings.map((b) => {
   if (b.id !== id) return b;
   updated = { ...b, status };
   return updated;
  });
  if (!updated) return null;
  save(bookings);
  return updated;
 }
 function clear() { save([]); }
 function ackNotice() { store.remove(MARKER); }
 // Owner view: today's bookings (earlier today kept — the owner may still be
 // seating them) and everything after today, each sorted by slot time.
 // Past days are dropped; declined bookings stay, with their status, so the
 // owner can undo a decline. Grouping is by the slot instant's local date.
 function upcoming(bookings, nowMs, tz) {
  const now = nowMs === undefined ? Date.now() : nowMs;
  const zone = hours.zoneOr(tz);
  const todayKey = dayKey(now, zone);
  const out = { today: [], upcoming: [] };
  for (const booking of Array.isArray(bookings) ? bookings : []) {
   if (!booking || !Number.isFinite(booking.atMs)) continue;
   const key = dayKey(booking.atMs, zone);
   if (key === todayKey) out.today.push(booking);
   else if (key > todayKey) out.upcoming.push(booking);
  }
  const bySlot = (a, b) => (a.atMs - b.atMs) ||
   ((a.createdAtMs || 0) - (b.createdAtMs || 0)) ||
   String(a.id || '').localeCompare(String(b.id || ''));
  out.today.sort(bySlot);
  out.upcoming.sort(bySlot);
  return out;
 }
 const api = {
  KEY, CAP_KEY, DEFAULT_CAP, MAX_BYTES, PARTY_MAX, NOTE_MAX, MAX_ADVANCE_DAYS,
  DEFAULT_LEAD_MINUTES, DEFAULT_STEP_MINUTES, STATUSES,
  slotsFor, validate, makeBooking, message, validBooking,
  cap, setCap, prune, loadLog, append, setStatus, clear, ackNotice, upcoming, dayKey,
 };
 if (isNode) module.exports = api; root.MenuBookings = api;
})(typeof window !== 'undefined' ? window : globalThis);
