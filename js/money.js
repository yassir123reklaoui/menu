// Money: integer minor units only. Formatting is the only place decimals appear.
(function (root) {
 const EXPONENTS = {}; const MAX_MINOR = 100000000000; // 1e11 minor: far above any dish, far below unsafe integers (bug 56)
 function currencyExponent(currency) {
  const code = String(currency || 'MAD').toUpperCase(); if (Object.prototype.hasOwnProperty.call(EXPONENTS, code)) return EXPONENTS[code];
  let exp = 2; try {
   const resolved = new Intl.NumberFormat('en', {
    style: 'currency', currency: code,
   }).resolvedOptions(); if (typeof resolved.maximumFractionDigits === 'number') {
    exp = resolved.maximumFractionDigits;
   }
  } catch (e) {
   exp = 2;
  }
  EXPONENTS[code] = exp; return exp;
 }
 function assertInteger(minor) {
  if (!Number.isInteger(minor)) throw new Error('minor units must be an integer');
 }
 function formatterOptions(currency, locale) {
  const opts = { style: 'currency', currency: String(currency || 'MAD').toUpperCase() };
  if (/^ar\b/i.test(locale || '')) opts.numberingSystem = 'latn'; return opts;
 }
 function formatMoney(minor, currency, locale) {
  assertInteger(minor); const lc = locale || 'en'; return new Intl.NumberFormat(lc, formatterOptions(currency, lc)).format(
   minor / Math.pow(10, currencyExponent(currency))
  );
 }
 function parseMoneyInput(text, currency) {
  const exp = currencyExponent(currency); const raw = String(text === undefined || text === null ? '' : text).trim();
  if (raw === '') return { ok: false, error: 'empty' };
  if (!/^[0-9.,\s\u00a0\u202f']+$/.test(raw)) return { ok: false, error: 'not-a-number' };
  // Spaces/apostrophes are thousands separators only in proper groups
  // ("1 234,50"); "1 2" is two numbers, not twelve (bug 53).
  let normalized = raw.replace(/[\u00a0\u202f]/g, ' ');
  if (/[\s']/.test(normalized)) {
   const grouped = /^\d{1,3}(?:[\s']\d{3})+(?:[.,]\d+)?$/.test(normalized);
   if (!grouped) return { ok: false, error: 'not-a-number' };
   normalized = normalized.replace(/[\s']/g, '');
  }
  const lastComma = normalized.lastIndexOf(',');
  const lastDot = normalized.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
   if (lastComma > lastDot) {
    if (!/^\d{1,3}(?:\.\d{3})+,\d+$/.test(normalized) && (normalized.match(/\./g) || []).length > 1) {
     return { ok: false, error: 'not-a-number' };
    }
    normalized = normalized.replace(/\./g, '').replace(',', '.');
   } else {
    if (!/^\d{1,3}(?:,\d{3})+\.\d+$/.test(normalized) && (normalized.match(/,/g) || []).length > 1) {
     return { ok: false, error: 'not-a-number' };
    }
    normalized = normalized.replace(/,/g, '');
   }
  } else if (lastComma > -1) {
   // "1,234" is a thousands group (MAD and JPY alike, bug 53); "65,50" is a
   // decimal comma. A lone comma followed by exactly three digits in a
   // 1-3 digit head is grouping, unless the currency takes 3 decimals and
   // the value could be a fraction (KWD "1,234" = 1.234) -- there the
   // decimal reading wins, matching moneyInputValue's own output.
   if (/^\d{1,3}(?:,\d{3})+$/.test(normalized) && exp !== 3) normalized = normalized.replace(/,/g, '');
   else if ((normalized.match(/,/g) || []).length > 1) return { ok: false, error: 'not-a-number' };
   else normalized = normalized.replace(',', '.');
  } else if (lastDot > -1 && /^\d{1,3}(?:\.\d{3})+$/.test(normalized) && exp === 0) {
   normalized = normalized.replace(/\./g, ''); // JPY "1.234" grouping
  } else if ((normalized.match(/\./g) || []).length > 1) {
   return { ok: false, error: 'not-a-number' };
  }
  const parts = normalized.split('.'); if (parts.length > 2) return { ok: false, error: 'not-a-number' };
  const whole = parts[0] === '' ? '0' : parts[0]; const frac = parts[1] || '';
  if (!/^[0-9]+$/.test(whole) || (frac && !/^[0-9]+$/.test(frac))) return { ok: false, error: 'not-a-number' };
  if (frac.length > exp) return { ok: false, error: 'too-many-decimals' };
  const minor = Number(whole) * Math.pow(10, exp) + Number((frac + '0'.repeat(exp)).slice(0, exp) || '0');
  if (!Number.isSafeInteger(minor) || minor > MAX_MINOR) return { ok: false, error: 'too-large' };
  return { ok: true, minor };
 }
 // Bulk price percent (bug 36): the bounds live here so the UI can refuse
 // before announcing success instead of silently returning dishes unchanged.
 function applyPercent(minor, percent) {
  const pct = Number(percent);
  if (!Number.isInteger(minor) || minor < 0) return { ok: false, reason: 'price' };
  if (!Number.isFinite(pct) || pct <= -100 || pct > 1000) return { ok: false, reason: 'percent-range' };
  const next = Math.max(0, Math.floor((minor * (100 + pct)) / 100 + 0.5));
  if (!Number.isSafeInteger(next) || next > MAX_MINOR) return { ok: false, reason: 'too-large' };
  return { ok: true, minor: next };
 }
 function validateBulkOp(op, categoryIds) {
  const given = op || {};
  if (given.kind === 'price-percent') {
   const pct = Number(given.percent);
   if (!Number.isFinite(pct) || pct <= -100 || pct > 1000) return { ok: false, reason: 'percent-range' };
   return { ok: true };
  }
  if (given.kind === 'price-fixed') {
   if (!Number.isInteger(given.deltaMinor) || Math.abs(given.deltaMinor) > MAX_MINOR) {
    return { ok: false, reason: 'delta' };
   }
   return { ok: true };
  }
  if (given.kind === 'available') return { ok: true };
  if (given.kind === 'category') {
   const known = new Set((Array.isArray(categoryIds) ? categoryIds : []).map(String));
   if (!given.categoryId || (known.size && !known.has(String(given.categoryId)))) {
    return { ok: false, reason: 'unknown-category' };
   }
   return { ok: true };
  }
  return { ok: false, reason: 'unknown-op' };
 }
 function moneyInputValue(minor, currency) {
  assertInteger(minor); const exp = currencyExponent(currency); if (exp === 0) return String(minor); const negative = minor < 0;
  const abs = Math.abs(minor); const whole = Math.floor(abs / Math.pow(10, exp));
  const frac = String(abs % Math.pow(10, exp)).padStart(exp, '0'); return (negative ? '-' : '') + whole + '.' + frac;
 }
 const api = { formatMoney, currencyExponent, parseMoneyInput, moneyInputValue, MAX_MINOR, applyPercent, validateBulkOp };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuMoney = api;
})(typeof window !== 'undefined' ? window : globalThis);
