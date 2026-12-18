// Money: integer minor units only. Formatting is the only place decimals appear.
(function (root) {
  function formatMoney(minor, currency, locale) {
    if (!Number.isInteger(minor)) throw new Error('minor units must be an integer');
    return new Intl.NumberFormat(locale || 'en', {
      style: 'currency',
      currency: currency || 'MAD',
    }).format(minor / 100);
  }
  const api = { formatMoney };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuMoney = api;
})(typeof window !== 'undefined' ? window : globalThis);
