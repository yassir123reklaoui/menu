// Till sessions (round 25): a shift's cash drawer, end to end. The payments
// module records what each bill paid; this one records what the drawer held,
// what went in and out of it, what the owner counted at the end, and the
// difference. Money is integer minor units; nothing here invents a figure the
// owner did not enter.
(function (root) {
 const VERSION = 1;
 const KINDS = ['in', 'out'];
 const text = (v) => String(v === undefined || v === null ? '' : v).trim();
 const minor = (v) => Math.max(0, Math.round(Number(v) || 0));
 // null and undefined mean "not entered", which is not zero: Number(null) is 0,
 // and a session with no count must not read as a drawer counted at zero.
 const maybe = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
 // A session is one drawer, from the moment it was opened with a float to the
 // moment it was counted and closed. `movements` are cash in and out that are
 // not sales: a float top-up, a supplier paid from the drawer, a bank drop.
 function clean(session) {
  if (!session || typeof session !== 'object') return null;
  const openedAtMs = Number(session.openedAtMs);
  if (!Number.isFinite(openedAtMs)) return null;
  const movements = (Array.isArray(session.movements) ? session.movements : [])
   .filter((m) => m && KINDS.includes(m.kind) && Number.isFinite(Number(m.atMs)))
   .map((m, i) => ({ id: text(m.id) || 'mv-' + (i + 1), kind: m.kind, amountMinor: minor(m.amountMinor),
    note: text(m.note).slice(0, 60), atMs: Number(m.atMs) }))
   .sort((a, b) => a.atMs - b.atMs);
  return {
   id: text(session.id) || 'till-' + openedAtMs,
   openedAtMs,
   floatMinor: minor(session.floatMinor),
   closedAtMs: maybe(session.closedAtMs),
   countedMinor: (() => { const c = maybe(session.countedMinor); return c === null ? null : minor(c); })(),
   // A closed drawer remembers what was expected of it, so a drift report
   // months later does not have to re-read the payments of that night.
   expectedMinor: (() => { const e = maybe(session.expectedMinor); return e === null ? null : minor(e); })(),
   note: text(session.note).slice(0, 120),
   movements,
  };
 }
 function isOpen(session) { const s = clean(session); return !!s && s.closedAtMs === null; }
 function open(opts) {
  const o = opts || {};
  const at = Number.isFinite(Number(o.atMs)) ? Number(o.atMs) : Date.now();
  // A float the owner mistyped is refused, not rounded up to zero: a drawer
  // that opens short is a variance the owner would chase all shift.
  const raw = o.floatMinor;
  if (raw !== undefined && raw !== null && raw !== '') {
   const n = Number(raw);
   if (!Number.isFinite(n) || n < 0) return null;
  }
  return clean({ id: text(o.id) || 'till-' + at, openedAtMs: at, floatMinor: raw,
   movements: [], note: o.note });
 }
 // Cash in or out. A closed session takes nothing: the drawer it describes is
 // already counted, and a late movement would silently rewrite that count.
 function move(session, kind, amountMinor, opts) {
  const s = clean(session), o = opts || {};
  if (!s) return { ok: false, reason: 'no-session' };
  if (s.closedAtMs !== null) return { ok: false, reason: 'closed', session: s };
  if (!KINDS.includes(kind)) return { ok: false, reason: 'bad-kind', session: s };
  const amount = Math.round(Number(amountMinor));
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, reason: 'bad-amount', session: s };
  const at = Number.isFinite(Number(o.atMs)) ? Number(o.atMs) : Date.now();
  const entry = { id: 'mv-' + (s.movements.length + 1), kind, amountMinor: amount,
   note: text(o.note), atMs: at };
  return { ok: true, session: { ...s, movements: [...s.movements, entry].sort((a, b) => a.atMs - b.atMs) } };
 }
 // What the drawer should hold: the float, plus the cash the payments module
 // recorded, plus cash in, minus cash out. Card sales never enter the drawer.
 function expectedCash(session, totals) {
  const s = clean(session);
  if (!s) return { floatMinor: 0, cashSalesMinor: 0, inMinor: 0, outMinor: 0, expectedMinor: 0 };
  const cashSalesMinor = minor(totals && totals.cashMinor);
  let inMinor = 0, outMinor = 0;
  for (const m of s.movements) { if (m.kind === 'in') inMinor += m.amountMinor; else outMinor += m.amountMinor; }
  return { floatMinor: s.floatMinor, cashSalesMinor, inMinor, outMinor,
   expectedMinor: s.floatMinor + cashSalesMinor + inMinor - outMinor };
 }
 // The shift in one object: what the payments say, what the drawer should hold,
 // what was counted, and the difference. Positive variance means the drawer is
 // over; negative means it is short. Nothing is rounded away silently.
 function summary(session, totals) {
  const s = clean(session);
  if (!s) return null;
  const expected = expectedCash(s, totals);
  const counted = s.countedMinor;
  return {
   id: s.id, openedAtMs: s.openedAtMs, closedAtMs: s.closedAtMs, open: s.closedAtMs === null,
   floatMinor: s.floatMinor, cashSalesMinor: expected.cashSalesMinor,
   cardSalesMinor: minor(totals && totals.cardMinor),
   paidCount: minor(totals && totals.paidCount), unpaidMinor: minor(totals && totals.unpaidMinor),
   inMinor: expected.inMinor, outMinor: expected.outMinor, expectedMinor: expected.expectedMinor,
   countedMinor: counted, varianceMinor: counted === null ? null : counted - expected.expectedMinor,
   movements: s.movements.length,
  };
 }
 // Closing takes the counted figure. The count is what the owner saw in the
 // drawer, so it is required: a close without it would be a guess.
 function close(session, opts) {
  const s = clean(session), o = opts || {};
  if (!s) return { ok: false, reason: 'no-session' };
  if (s.closedAtMs !== null) return { ok: false, reason: 'already-closed', session: s };
  if (!Number.isFinite(Number(o.countedMinor))) return { ok: false, reason: 'no-count', session: s };
  const at = Number.isFinite(Number(o.atMs)) ? Number(o.atMs) : Date.now();
  const expected = expectedCash(s, o.totals).expectedMinor;
  const closed = clean({ ...s, closedAtMs: at, countedMinor: Math.round(Number(o.countedMinor)),
   expectedMinor: expected, note: o.note || s.note });
  const report = summary(closed, o.totals);
  return { ok: true, session: closed, report };
 }
 // An X report reads the shift while it is still running; a Z report is the
 // same figures on a closed shift, and refuses an open one.
 function report(session, totals, kind) {
  const s = clean(session);
  if (!s) return { ok: false, reason: 'no-session' };
  if (kind === 'z' && s.closedAtMs === null) return { ok: false, reason: 'open', summary: summary(s, totals) };
  return { ok: true, kind: kind === 'z' ? 'z' : 'x', summary: summary(s, totals) };
 }
 // The drawer's history: closed sessions, newest last, capped.
 function history(list, session, cap) {
  const rows = (Array.isArray(list) ? list : []).map(clean).filter(Boolean);
  const max = Math.max(1, Math.min(366, Math.round(Number(cap) || 60)));
  if (!session) return rows.slice(-max);
  const s = clean(session);
  if (!s || s.closedAtMs === null) return rows.slice(-max);
  return [...rows.filter((row) => row.id !== s.id), s].slice(-max);
 }
 // How far off the counts have been, over the closed sessions: a drawer that is
 // short every night is a different problem from one bad count.
 function drift(list) {
  const seen = new Set();
  const rows = (Array.isArray(list) ? list : []).map(clean)
   .filter((row) => { if (!row || row.closedAtMs === null || row.countedMinor === null) return false;
    if (seen.has(row.id)) return false; seen.add(row.id); return true; });
  let net = 0, worst = 0, shorts = 0, overs = 0;
  for (const row of rows) {
   const expected = row.expectedMinor === null ? expectedCash(row, { cashMinor: 0 }).expectedMinor : row.expectedMinor;
   const variance = row.countedMinor - expected;
   net += variance;
   if (Math.abs(variance) > Math.abs(worst)) worst = variance;
   if (variance < 0) shorts += 1; else if (variance > 0) overs += 1;
  }
  return { sessions: rows.length, netVarianceMinor: net, worstVarianceMinor: worst, shorts, overs };
 }
 const api = { VERSION, KINDS, clean, isOpen, open, move, expectedCash, summary, close, report, history, drift };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuTill = api;
})(typeof window !== 'undefined' ? window : globalThis);
