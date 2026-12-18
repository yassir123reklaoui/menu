// Store: versioned localStorage persistence.
(function (root) {
  const PREFIX = 'menu.v1.';
  function load(key, fallback) {
    try {
      const raw = root.localStorage.getItem(PREFIX + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { root.localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (e) { /* private mode */ }
  }
  const api = { load, save };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
