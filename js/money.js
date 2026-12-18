// Money: integer minor units only. Formatting is the only place decimals appear.
(function (root) {
  const EXPONENTS = {};

  // Number of decimal digits a currency uses (2 for MAD/EUR/USD, 0 for JPY, 3 for KWD).
  // Read from Intl so new currencies need no code change.
  function currencyExponent(currency) {
    const code = String(currency || 'MAD').toUpperCase();
    if (Object.prototype.hasOwnProperty.call(EXPONENTS, code)) return EXPONENTS[code];
    let exp = 2;
    try {
      const resolved = new Intl.NumberFormat('en', {
        style: 'currency',
        currency: code,
      }).resolvedOptions();
      if (typeof resolved.maximumFractionDigits === 'number') {
        exp = resolved.maximumFractionDigits;
      }
    } catch (e) {
      exp = 2;
    }
    EXPONENTS[code] = exp;
    return exp;
  }

  function assertInteger(minor) {
    if (!Number.isInteger(minor)) throw new Error('minor units must be an integer');
  }

  // Arabic keeps Latin digits: prices and quantities stay readable in RTL and
  // match what the restaurant sees in the WhatsApp message.
  function formatterOptions(currency, locale) {
    const opts = { style: 'currency', currency: String(currency || 'MAD').toUpperCase() };
    if (/^ar\b/i.test(locale || '')) opts.numberingSystem = 'latn';
    return opts;
  }

  function formatMoney(minor, currency, locale) {
    assertInteger(minor);
    const lc = locale || 'en';
    return new Intl.NumberFormat(lc, formatterOptions(currency, lc)).format(
      minor / Math.pow(10, currencyExponent(currency))
    );
  }

  // "65", "65.5", "65,50" -> integer minor units. Returns {ok, minor} or {ok:false, error}.
  function parseMoneyInput(text, currency) {
    const exp = currencyExponent(currency);
    const raw = String(text === undefined || text === null ? '' : text).trim();
    if (raw === '') return { ok: false, error: 'empty' };
    if (!/^[0-9.,\s]+$/.test(raw)) return { ok: false, error: 'not-a-number' };
    let normalized = raw.replace(/\s/g, '');
    const lastComma = normalized.lastIndexOf(',');
    const lastDot = normalized.lastIndexOf('.');
    if (lastComma > -1 && lastDot > -1) {
      // Both present: the rightmost one is the decimal separator.
      if (lastComma > lastDot) normalized = normalized.replace(/\./g, '').replace(',', '.');
      else normalized = normalized.replace(/,/g, '');
    } else if (lastComma > -1) {
      normalized = normalized.replace(',', '.');
    }
    const parts = normalized.split('.');
    if (parts.length > 2) return { ok: false, error: 'not-a-number' };
    const whole = parts[0] === '' ? '0' : parts[0];
    const frac = parts[1] || '';
    if (!/^[0-9]+$/.test(whole)) return { ok: false, error: 'not-a-number' };
    if (frac.length > exp) return { ok: false, error: 'too-many-decimals' };
    const minor = Number(whole) * Math.pow(10, exp) + Number((frac + '0'.repeat(exp)).slice(0, exp) || '0');
    if (!Number.isSafeInteger(minor)) return { ok: false, error: 'too-large' };
    return { ok: true, minor };
  }

  // Integer minor units -> plain editable string with the currency's decimals ("65.00").
  function moneyInputValue(minor, currency) {
    assertInteger(minor);
    const exp = currencyExponent(currency);
    if (exp === 0) return String(minor);
    const negative = minor < 0;
    const abs = Math.abs(minor);
    const whole = Math.floor(abs / Math.pow(10, exp));
    const frac = String(abs % Math.pow(10, exp)).padStart(exp, '0');
    return (negative ? '-' : '') + whole + '.' + frac;
  }

  const api = { formatMoney, currencyExponent, parseMoneyInput, moneyInputValue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuMoney = api;
})(typeof window !== 'undefined' ? window : globalThis);
