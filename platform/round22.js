// Round 22 pure rules: digest depth, roster intelligence, bulk dish safety,
// guest ready hand-off, precache integrity and scope-relative push URLs.
// Pure: plain data in, "now" injected, no storage/transport/clock reads.
(function (root) {
 'use strict';
 const round20 = (typeof module !== 'undefined' && module.exports)
  ? require('./round20.js') : root.MenuRound20;
 const HISTORY_CAP = 20;
 const PRICE_JUMP_PCT = 50;
 const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
 const text = (v) => (typeof v === 'string' ? v.trim() : '');
 const validEmail = (v) => {
  const e = text(v).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : '';
 };

 // ------------------------------------------------------------- digest -----
 // Recipients: owner email + optional manager email, deduped, order kept.
 function digestRecipients(settings) {
  const s = isObj(settings) ? settings : {};
  const out = [];
  for (const raw of [s.email, s.managerEmail, s.secondEmail]) {
   const e = validEmail(raw);
   if (e && out.indexOf(e) === -1) out.push(e);
  }
  return out;
 }
 function normalizeDigestSettings(input) {
  const base = round20.normalizeDigestSchedule(input);
  const given = isObj(input) ? input : {};
  return { ...base, managerEmail: validEmail(given.managerEmail || given.secondEmail) };
 }
 // One history row; test sends are labelled and never count as the slot send.
 function digestHistoryEntry(input) {
  const g = isObj(input) ? input : {};
  return {
   atMs: Number.isFinite(g.atMs) ? g.atMs : 0,
   channel: g.channel === 'push' ? 'push' : 'email',
   delivered: g.delivered === true,
   reason: text(g.reason) || (g.delivered ? 'sent' : 'refused'),
   test: g.test === true,
   recipients: Array.isArray(g.recipients) ? g.recipients.map(validEmail).filter(Boolean) : [],
   subject: text(g.subject).slice(0, 200),
  };
 }
 function appendDigestHistory(history, entry) {
  const rows = (Array.isArray(history) ? history : []).map(digestHistoryEntry);
  rows.push(digestHistoryEntry(entry));
  return rows.slice(-HISTORY_CAP);
 }
 function digestHistoryView(history, nextAtMs) {
  const rows = (Array.isArray(history) ? history : []).map(digestHistoryEntry)
   .sort((a, b) => b.atMs - a.atMs);
  const lastReal = rows.find((r) => !r.test && r.delivered) || null;
  return { rows, nextAtMs: Number.isFinite(nextAtMs) ? nextAtMs : null,
   lastSentAtMs: lastReal ? lastReal.atMs : null,
   refusals: rows.filter((r) => !r.delivered).length };
 }
 function digestCsvExport(history) {
  const esc = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
  const lines = ['at_iso,channel,delivered,reason,test,recipients,subject'];
  for (const r of digestHistoryView(history).rows) {
   lines.push([new Date(r.atMs).toISOString(), r.channel, r.delivered, r.reason,
    r.test, r.recipients.join(';'), r.subject].map(esc).join(','));
  }
  return lines.join('\n') + '\n';
 }

 // ------------------------------------------------------------- roster -----
 // comparison rows: {hour, station, planned, neededHands|needed, prepMinutes}
 function rosterTotals(rows) {
  const byStation = {};
  const warnings = [];
  for (const row of Array.isArray(rows) ? rows : []) {
   const station = text(row.station) || 'other';
   const planned = Number.isFinite(row.planned) ? row.planned : (Number.isFinite(row.plannedHands) ? row.plannedHands : 0);
   const needed = Number.isFinite(row.neededHands) ? row.neededHands
    : (Number.isFinite(row.needed) ? row.needed : 0);
   const prep = Number.isFinite(row.prepMinutes) ? row.prepMinutes : 0;
   if (!byStation[station]) byStation[station] = { station, plannedHandsHours: 0, neededHandsHours: 0, prepMinutes: 0 };
   byStation[station].plannedHandsHours += planned;
   byStation[station].neededHandsHours += needed;
   byStation[station].prepMinutes += prep;
   if (planned === 0 && (needed > 0 || prep > 0)) {
    warnings.push({ hour: row.hour, station, neededHands: needed, prepMinutes: prep, code: 'zero-hands-with-load' });
   }
  }
  const stations = Object.values(byStation).sort((a, b) => a.station.localeCompare(b.station));
  return { stations, warnings,
   plannedHandsHours: stations.reduce((s, r) => s + r.plannedHandsHours, 0),
   neededHandsHours: stations.reduce((s, r) => s + r.neededHandsHours, 0) };
 }
 // Copy last week's roster forward: same hours/stations, fresh week stamp.
 function rosterCopyForward(roster, weekStartMs) {
  const plan = round20.normalizeRoster(roster);
  return { ...plan, weekStartMs: Number.isFinite(weekStartMs) ? weekStartMs : null,
   copiedFromWeekStartMs: Number.isFinite(roster && roster.weekStartMs) ? roster.weekStartMs : null };
 }
 function rosterCsv(rows) {
  const lines = ['hour,station,planned_hands,needed_hands,prep_minutes'];
  for (const r of Array.isArray(rows) ? rows : []) {
   lines.push([r.hour, r.station, r.planned || r.plannedHands || 0,
    Number.isFinite(r.neededHands) ? r.neededHands : (r.needed || 0),
    r.prepMinutes || 0].join(','));
  }
  const totals = rosterTotals(rows);
  for (const s of totals.stations) {
   lines.push(['total', s.station, s.plannedHandsHours, s.neededHandsHours, s.prepMinutes].join(','));
  }
  return lines.join('\n') + '\n';
 }

 // --------------------------------------------------------- dish safety ----
 function priceJump(current, next) {
  const from = current && (current.priceMinor !== undefined ? current.priceMinor : current.price_minor);
  const to = next && (next.priceMinor !== undefined ? next.priceMinor : next.price_minor);
  if (!Number.isInteger(from) || from <= 0 || !Number.isInteger(to) || to <= 0) return null;
  const pct = Math.round(((to - from) / from) * 1000) / 10;
  return Math.abs(pct) >= PRICE_JUMP_PCT ? { fromMinor: from, toMinor: to, pct } : null;
 }
 // Bulk/immediate roll-forward safety: same checks as scheduled, per dish,
 // plus price-jump guard. Removal (next null, current present) is a decision
 // already made by selection: warned, not held. New dish checked for
 // category/price only.
 function bulkDishSafety(entries, categories) {
  const held = []; const warned = []; const ok = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
   const current = isObj(entry.currentItem) ? entry.currentItem : null;
   const next = isObj(entry.nextItem) ? entry.nextItem : null;
   const name = text(entry.name) || text(next && (next.name && (next.name.en || next.name)))
    || text(current && (current.name && (current.name.en || current.name))) || text(entry.itemId);
   if (current && !next) { warned.push({ itemId: entry.itemId, name, reasons: ['dish-removed'] }); continue; }
   const verdict = round20.dishScheduleSafety({ currentItem: current, nextItem: next, categories });
   const reasons = verdict.reasons.filter((r) => r !== 'missing-current-item');
   const jump = priceJump(current, next);
   if (jump) reasons.push('price-jump');
   if (reasons.length) {
    held.push({ itemId: entry.itemId, name, reasons,
     droppedAllergens: verdict.droppedAllergens, priceJump: jump });
   } else ok.push({ itemId: entry.itemId, name });
  }
  return { ok: held.length === 0, held, warned, passed: ok };
 }

 // ------------------------------------------------------ guest hand-off ----
 // Short collect code derived from order id (stable, no secret): 4 chars.
 function collectCode(orderId) {
  const s = String(orderId || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) { out += alphabet[h % alphabet.length]; h = Math.floor(h / alphabet.length) + 7; }
  return out;
 }
 const READY_CARD_TTL_MS = 30 * 60000;
 function readyCardState(order, nowMs) {
  const o = isObj(order) ? order : {};
  const status = text(o.status) || 'new';
  const doneAt = Number.isFinite(o.doneAtMs) ? o.doneAtMs
   : (Number.isFinite(o.updatedAtMs) ? o.updatedAtMs : null);
  const expired = (status === 'done' || status === 'cancelled')
   && doneAt !== null && Number.isFinite(nowMs) && nowMs - doneAt > READY_CARD_TTL_MS;
  return {
   status,
   collectCode: status === 'ready' ? collectCode(o.id) : null,
   tableCall: status === 'ready' && o.table ? String(o.table) : null,
   canSayImHere: status === 'ready' && !o.arrivedAtMs,
   arrivedAtMs: Number.isFinite(o.arrivedAtMs) ? o.arrivedAtMs : null,
   expired,
   shouldPoll: !expired && status !== 'done' && status !== 'cancelled',
  };
 }

 // ------------------------------------------------------------ offline -----
 // Precache integrity: every shell entry must be present; holes named.
 function precacheCheck(shell, cachedUrls) {
  const cached = new Set((Array.isArray(cachedUrls) ? cachedUrls : [])
   .map((u) => String(u).replace(/^\.\//, '').split('?')[0]));
  const missing = (Array.isArray(shell) ? shell : [])
   .map((u) => String(u).replace(/^\.\//, ''))
   .filter((u) => u && u !== './' && !cached.has(u) && !cached.has(u.replace(/^\//, '')));
  return { ok: missing.length === 0, missing, checked: (shell || []).length };
 }
 // Scope-relative push URL: never escape the app subpath (/menu/).
 function scopeUrl(scopePath, target) {
  const scope = '/' + String(scopePath || '/').replace(/^\/+|\/+$/g, '') + '/';
  const cleanScope = scope === '//' ? '/' : scope;
  const t = String(target || '').replace(/^\/+/, '');
  if (!t) return cleanScope;
  if (cleanScope !== '/' && t.startsWith(cleanScope.slice(1))) return '/' + t;
  return cleanScope + t;
 }

 const api = { HISTORY_CAP, PRICE_JUMP_PCT, READY_CARD_TTL_MS,
  digestRecipients, normalizeDigestSettings, digestHistoryEntry,
  appendDigestHistory, digestHistoryView, digestCsvExport,
  rosterTotals, rosterCopyForward, rosterCsv,
  priceJump, bulkDishSafety, collectCode, readyCardState,
  precacheCheck, scopeUrl };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuRound22 = api;
})(typeof window !== 'undefined' ? window : globalThis);
