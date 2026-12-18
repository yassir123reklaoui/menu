// Store: versioned persistence. Every saved value is wrapped as
// { schemaVersion, value } so a future round can migrate instead of guessing.
// Values written by round 0 (bare JSON, no wrapper) still load unchanged.
(function (root) {
  const PREFIX = 'menu.v1.';
  const SCHEMA_VERSION = 1;
  const memory = new Map();

  function backend() {
    try {
      if (root.localStorage) return root.localStorage;
    } catch (e) { /* access can throw in private mode */ }
    return null;
  }

  function rawGet(fullKey) {
    const b = backend();
    if (b) {
      try { return b.getItem(fullKey); } catch (e) { /* fall through */ }
    }
    return memory.has(fullKey) ? memory.get(fullKey) : null;
  }

  function rawSet(fullKey, text) {
    const b = backend();
    if (b) {
      try { b.setItem(fullKey, text); return true; } catch (e) { /* quota / private mode */ }
    }
    memory.set(fullKey, text);
    return false;
  }

  function rawRemove(fullKey) {
    const b = backend();
    if (b) {
      try { b.removeItem(fullKey); } catch (e) { /* ignore */ }
    }
    memory.delete(fullKey);
  }

  function load(key, fallback) {
    const raw = rawGet(PREFIX + key);
    if (raw === null || raw === undefined) return fallback;
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return fallback; }
    const isWrapped = parsed && typeof parsed === 'object' &&
      Object.prototype.hasOwnProperty.call(parsed, 'schemaVersion') &&
      Object.prototype.hasOwnProperty.call(parsed, 'value');
    if (!isWrapped) return parsed; // round-0 shape: no version, read as-is
    if (typeof parsed.schemaVersion !== 'number' || parsed.schemaVersion > SCHEMA_VERSION) {
      return fallback; // written by a newer build: do not guess
    }
    return parsed.value;
  }

  function save(key, value) {
    return rawSet(PREFIX + key, JSON.stringify({ schemaVersion: SCHEMA_VERSION, value }));
  }

  function remove(key) {
    rawRemove(PREFIX + key);
  }

  const api = { load, save, remove, PREFIX, SCHEMA_VERSION };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
