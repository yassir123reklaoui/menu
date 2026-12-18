// D1 store: the same interface as platform/memory-store.js, backed by the
// Cloudflare D1 binding (env.DB). It is a thin translation layer — column names
// come from the schema module, never from a request — so the API code above it
// is identical in production and in tests.
//
// Exercised by `node --test` through a fake D1 driver in
// tests/platform-round12.test.js that interprets exactly the SQL shapes this
// file emits, running the same contract assertions as the memory store.
(function (root) {
 const isNode = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
 const schema = isNode ? require('./schema.js') : root.MenuPlatformSchema;
 const { TABLES } = schema;

 function createD1Store(db, opts) {
  if (!db || typeof db.prepare !== 'function') throw new Error('createD1Store needs a D1 binding');
  const options = opts || {};
  const now = () => (typeof options.now === 'function' ? options.now() : Date.now());
  let idCounter = 0;
  const columns = (table) => Object.keys(TABLES[table].columns);
  const primary = (table) => TABLES[table].primary;
  function jsonColumns(table) {
   return columns(table).filter((name) => TABLES[table].columns[name].type === 'json');
  }
  function toDb(table, row) {
   const out = {};
   for (const name of columns(table)) {
    if (row[name] === undefined) continue;
    out[name] = TABLES[table].columns[name].type === 'json' ? JSON.stringify(row[name]) : row[name];
   }
   return out;
  }
  function fromDb(table, row) {
   if (!row) return null;
   const out = {};
   for (const name of columns(table)) {
    if (row[name] === undefined) continue;
    out[name] = TABLES[table].columns[name].type === 'json' ? safeJson(row[name]) : row[name];
   }
   return out;
  }
  function safeJson(value) {
   if (value === null || value === undefined) return null;
   if (typeof value === 'object') return value;
   try { return JSON.parse(value); } catch (e) { return null; }
  }
  async function insert(table, row) {
   const names = Object.keys(toDb(table, row));
   const placeholders = names.map(() => '?').join(', ');
   const values = names.map((name) => toDb(table, row)[name]);
   try {
    await db.prepare('INSERT INTO ' + table + ' (' + names.join(', ') + ') VALUES (' + placeholders + ')')
     .bind(...values).run();
    // Read back so SQL defaults (e.g. cuisines_json '[]') are in the row,
    // matching the memory store, which fills defaults before returning.
    const stored = await get(table, row[primary(table)]);
    return { ok: true, row: stored || fromDb(table, toDb(table, row)) };
   } catch (error) {
    return { ok: false, errors: [table + ': ' + (error && error.message ? error.message : String(error))] };
   }
  }
  async function get(table, id) {
   const result = await db.prepare('SELECT * FROM ' + table + ' WHERE ' + primary(table) + ' = ?').bind(id).first();
   return fromDb(table, result);
  }
  async function all(table, where) {
   const names = where ? Object.keys(where).filter((name) => typeof where[name] !== 'function') : [];
   const sql = 'SELECT * FROM ' + table + (names.length ? ' WHERE ' + names.map((name) => name + ' = ?').join(' AND ') : '');
   const statement = names.length ? db.prepare(sql).bind(...names.map((name) => where[name])) : db.prepare(sql);
   const result = await statement.all();
   let rows = (result.results || []).map((row) => fromDb(table, row));
   // Function predicates cannot go in SQL; apply them here instead of
   // silently dropping them (round 12; the memory store always applied them).
   const predicates = where ? Object.keys(where).filter((name) => typeof where[name] === 'function') : [];
   for (const name of predicates) rows = rows.filter((row) => where[name](row[name], row));
   return rows;
  }
  async function first(table, where) {
   const rows = await all(table, where);
   return rows.length ? rows[0] : null;
  }
  async function update(table, id, patch) {
   const data = toDb(table, patch);
   const names = Object.keys(data).filter((name) => name !== primary(table));
   if (!names.length) {
    const existing = await get(table, id);
    return existing ? { ok: true, row: existing } : { ok: false, errors: [table + ': not found'] };
   }
   try {
    const result = await db.prepare('UPDATE ' + table + ' SET ' + names.map((name) => name + ' = ?').join(', ') +
     ' WHERE ' + primary(table) + ' = ?').bind(...names.map((name) => data[name]), id).run();
    // An UPDATE that touched no row is a not-found, not a success with a
    // null row (round 12; the memory store always refused it).
    if (result && result.meta && result.meta.changes === 0) {
     return { ok: false, errors: [table + ': not found'] };
    }
    const row = await get(table, id);
    return row ? { ok: true, row } : { ok: false, errors: [table + ': not found'] };
   } catch (error) {
    return { ok: false, errors: [table + ': ' + (error && error.message ? error.message : String(error))] };
   }
  }
  async function remove(table, id) {
   const row = await get(table, id);
   if (!row) return { ok: false, errors: [table + ': not found'] };
   await db.prepare('DELETE FROM ' + table + ' WHERE ' + primary(table) + ' = ?').bind(id).run();
   return { ok: true, row };
  }
  async function count(table) {
   const result = await db.prepare('SELECT COUNT(*) AS n FROM ' + table).first();
   return result && Number.isInteger(result.n) ? result.n : 0;
  }
  function nextId(prefix) {
   idCounter += 1;
   return String(prefix || 'id') + '_' + now().toString(36) + '_' + idCounter.toString(36);
  }
  // D1 statements are async; the API awaits store calls through `resolve`, so
  // the same api.js code works with either adapter.
  return { kind: 'd1', insert, get, all, first, update, remove, count, nextId, now };
}

const api = { createD1Store };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.MenuPlatformD1 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
