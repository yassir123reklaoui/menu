// Loyalty program (round 24): points earn/redeem, tiers, guest card state.
// Pure; points are integers, money integer minor units. Ledger is append-only
// so a balance can always be re-derived and audited.
(function (root) {
 const VERSION = 1;
 const TIERS = [
  { id: 'bronze', minLifetime: 0, earnMultiplier: 1 },
  { id: 'silver', minLifetime: 500, earnMultiplier: 1.25 },
  { id: 'gold', minLifetime: 1500, earnMultiplier: 1.5 },
  { id: 'platinum', minLifetime: 4000, earnMultiplier: 2 },
 ];
 const DEFAULTS = { pointsPerMajor: 1, pointValueMinor: 10, minRedeemPoints: 100,
  maxRedeemShare: 0.5, expiryDays: 365, currencyExponent: 2 };
 function exponentFor(order, cfg) {
  const raw = order && order.currencyExponent !== undefined ? order.currencyExponent
   : order && order.currency ? null
   : cfg && cfg.currencyExponent !== undefined ? cfg.currencyExponent : null;
  if (Number.isInteger(raw) && raw >= 0 && raw <= 3) return raw;
  try {
   const code = String((order && order.currency) || (cfg && cfg.currency) || 'MAD').toUpperCase();
   const resolved = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions();
   if (Number.isInteger(resolved.maximumFractionDigits)) return resolved.maximumFractionDigits;
  } catch (e) { /* fall through to two-decimal money */ }
  return 2;
 }
 function config(value) {
  const v = value || {};
  return { pointsPerMajor: Math.max(0, Number(v.pointsPerMajor) || DEFAULTS.pointsPerMajor),
   pointValueMinor: Math.max(1, Math.round(Number(v.pointValueMinor) || DEFAULTS.pointValueMinor)),
   minRedeemPoints: Math.max(1, Math.round(Number(v.minRedeemPoints) || DEFAULTS.minRedeemPoints)),
   maxRedeemShare: Math.min(1, Math.max(0, Number.isFinite(Number(v.maxRedeemShare)) ? Number(v.maxRedeemShare) : DEFAULTS.maxRedeemShare)),
   expiryDays: Math.max(0, Math.round(Number(v.expiryDays) || DEFAULTS.expiryDays)),
   currency: String(v.currency || 'MAD').toUpperCase(), currencyExponent: exponentFor(null, v) };
 }
 function tierFor(lifetimePoints) {
  let tier = TIERS[0];
  for (const t of TIERS) if (lifetimePoints >= t.minLifetime) tier = t;
  const next = TIERS[TIERS.indexOf(tier) + 1] || null;
  return { ...tier, next: next ? { ...next, missing: next.minLifetime - lifetimePoints } : null };
 }
 function cleanLedger(list) {
  return (Array.isArray(list) ? list : []).filter((e) => e && ['earn', 'redeem', 'expire', 'adjust'].includes(e.kind)
   && Number.isFinite(Number(e.points)) && Number.isFinite(Number(e.atMs)))
   .map((e) => ({ id: String(e.id || ''), kind: e.kind, points: Math.round(Number(e.points)),
    atMs: Number(e.atMs), orderId: String(e.orderId || ''), note: String(e.note || '').slice(0, 80) }))
   .sort((a, b) => a.atMs - b.atMs);
 }
 function balance(ledger, nowMs, cfg) {
  const c = config(cfg), now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  let points = 0, lifetime = 0;
  for (const e of cleanLedger(ledger)) {
   if (e.kind === 'earn') {
    lifetime += Math.max(0, e.points);
    if (!c.expiryDays || now - e.atMs <= c.expiryDays * 86400000) points += e.points;
   } else points += e.points; // redeem/expire stored negative, adjust signed
  }
  return { points: Math.max(0, points), lifetime, tier: tierFor(lifetime) };
 }
 function earn(ledger, order, cfg, atMs) {
  const c = config(cfg), rows = cleanLedger(ledger);
  const orderId = String((order && order.id) || '');
  if (orderId && rows.some((e) => e.kind === 'earn' && e.orderId === orderId))
   return { ok: false, reason: 'already-earned', ledger: rows };
  const totalMinor = Math.max(0, Math.round(Number(order && order.totalMinor) || 0));
  const before = balance(rows, atMs, c);
  const points = Math.floor(totalMinor / Math.pow(10, exponentFor(order, c)) * c.pointsPerMajor * before.tier.earnMultiplier);
  if (!points) return { ok: false, reason: 'too-small', ledger: rows };
  const entry = { id: 'earn-' + (orderId || rows.length + 1), kind: 'earn', points,
   atMs: Number.isFinite(Number(atMs)) ? Number(atMs) : Date.now(), orderId, note: '' };
  return { ok: true, points, ledger: [...rows, entry] };
 }
 // Redeem quote never exceeds balance, the share cap, or the bill itself.
 function redeemQuote(ledger, totalMinor, cfg, nowMs) {
  const c = config(cfg), bal = balance(ledger, nowMs, c);
  const total = Math.max(0, Math.round(Number(totalMinor) || 0));
  const capMinor = Math.floor(total * c.maxRedeemShare);
  const maxPoints = Math.min(bal.points, Math.floor(capMinor / c.pointValueMinor));
  if (bal.points < c.minRedeemPoints) return { ok: false, reason: 'below-minimum', balance: bal.points, missing: c.minRedeemPoints - bal.points };
  if (maxPoints < 1) return { ok: false, reason: 'nothing-to-redeem', balance: bal.points };
  return { ok: true, points: maxPoints, discountMinor: maxPoints * c.pointValueMinor, balance: bal.points };
 }
 function redeem(ledger, pointsWanted, totalMinor, cfg, atMs, orderId) {
  const clean = cleanLedger(ledger);
  if (orderId && clean.some((e) => e.kind === 'redeem' && e.orderId === String(orderId))) {
   const prior = clean.find((e) => e.kind === 'redeem' && e.orderId === String(orderId));
   return { ok: false, reason: 'already-redeemed', points: Math.abs(prior.points),
    discountMinor: Math.abs(prior.points) * config(cfg).pointValueMinor, ledger: clean };
  }
  const quote = redeemQuote(ledger, totalMinor, cfg, atMs);
  if (!quote.ok) return { ...quote, ledger: cleanLedger(ledger) };
  const points = Math.min(quote.points, Math.max(0, Math.round(Number(pointsWanted) || quote.points)));
  if (!points) return { ok: false, reason: 'nothing-to-redeem', ledger: cleanLedger(ledger) };
  const c = config(cfg);
  const entry = { id: 'redeem-' + (cleanLedger(ledger).length + 1), kind: 'redeem', points: -points,
   atMs: Number.isFinite(Number(atMs)) ? Number(atMs) : Date.now(), orderId: String(orderId || ''), note: '' };
  return { ok: true, points, discountMinor: points * c.pointValueMinor, ledger: [...cleanLedger(ledger), entry] };
 }
 const api = { VERSION, TIERS, DEFAULTS, config, tierFor, cleanLedger, balance, earn, redeemQuote, redeem };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuLoyalty = api;
})(typeof window !== 'undefined' ? window : globalThis);
