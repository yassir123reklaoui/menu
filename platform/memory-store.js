// In-memory store: the adapter the platform API is tested and demoed against.
// It enforces the same schema as platform/schema.sql (types, required columns,
// enums, ranges, unique keys, foreign keys, cascade deletes), so a bug that
// would fail on D1 fails here first. No network, no clock of its own.
(function (root) {
 const schema = typeof require === 'function' && typeof module !== 'undefined' && module.exports
  ? require('./schema.js') : root.MenuPlatformSchema;
 const { TABLES, DELETE_ORDER, rowProblem, withDefaults } = schema;

 function createMemoryStore(opts) {
  const options = opts || {};
  const rows = new Map();
  for (const table of Object.keys(TABLES)) rows.set(table, []);
  let idCounter = 0;
  const now = () => (typeof options.now === 'function' ? options.now() : Date.now());
  function table(name) {
   if (!rows.has(name)) throw new Error('unknown table ' + name);
   return rows.get(name);
  }
  function matches(row, where) {
   if (!where) return true;
   for (const key of Object.keys(where)) {
    const want = where[key];
    if (typeof want === 'function') { if (!want(row[key], row)) return false; }
    else if (row[key] !== want) return false;
   }
   return true;
  }
  function uniqueProblem(name, row, skipId) {
   const def = TABLES[name];
   for (const keySet of def.unique || []) {
    const clash = table(name).some((other) => other[def.primary] !== skipId &&
     keySet.every((column) => other[column] === row[column]));
    if (clash) return name + '.' + keySet.join('+') + ': must be unique';
   }
   return null;
  }
  function foreignProblem(name, row) {
   for (const fk of TABLES[name].foreign || []) {
    const value = row[fk.column];
    if (value === undefined || value === null) continue;
    if (!table(fk.table).some((parent) => parent[TABLES[fk.table].primary] === value)) {
     return name + '.' + fk.column + ': refers to a missing ' + fk.table + ' row';
    }
   }
   return null;
  }
  function insert(name, input) {
   const row = withDefaults(name, input || {});
   const problem = rowProblem(name, row) || foreignProblem(name, row) || uniqueProblem(name, row);
   if (problem) return { ok: false, errors: [problem] };
   table(name).push(row);
   return { ok: true, row };
  }
  function get(name, id) {
   return table(name).find((row) => row[TABLES[name].primary] === id) || null;
  }
  function all(name, where) {
   return table(name).filter((row) => matches(row, where)).map((row) => ({ ...row }));
  }
  function first(name, where) {
   const row = table(name).find((candidate) => matches(candidate, where));
   return row ? { ...row } : null;
  }
  function update(name, id, patch) {
   const list = table(name);
   const index = list.findIndex((row) => row[TABLES[name].primary] === id);
   if (index === -1) return { ok: false, errors: [name + ': not found'] };
   const merged = { ...list[index], ...(patch || {}) };
   if (patch && patch[TABLES[name].primary] !== undefined && patch[TABLES[name].primary] !== id) {
    return { ok: false, errors: [name + '.' + TABLES[name].primary + ': cannot be changed'] };
   }
   const problem = rowProblem(name, merged) || foreignProblem(name, merged) || uniqueProblem(name, merged, id);
   if (problem) return { ok: false, errors: [problem] };
   list[index] = merged;
   return { ok: true, row: merged };
  }
  function remove(name, id) {
   const list = table(name);
   const index = list.findIndex((row) => row[TABLES[name].primary] === id);
   if (index === -1) return { ok: false, errors: [name + ': not found'] };
   const [row] = list.splice(index, 1);
   // Cascade: children whose foreign key pointed at this row go too.
   for (const child of DELETE_ORDER) {
    if (child === name) continue;
    for (const fk of TABLES[child].foreign || []) {
     if (fk.table !== name) continue;
     const survivors = table(child).filter((candidate) => candidate[fk.column] !== id);
     if (survivors.length !== table(child).length) rows.set(child, survivors);
    }
   }
   return { ok: true, row };
  }
  function count(name) { return table(name).length; }
  function nextId(prefix) {
   idCounter += 1;
   return String(prefix || 'id') + '_' + now().toString(36) + '_' + idCounter.toString(36);
  }
  // A deep copy for tests that want to try a write and throw it away.
  function snapshot() {
   const copy = new Map();
   for (const [name, list] of rows) copy.set(name, list.map((row) => JSON.parse(JSON.stringify(row))));
   return copy;
  }
  function restore(copy) {
   for (const [name, list] of copy) rows.set(name, list.map((row) => JSON.parse(JSON.stringify(row))));
  }
  return {
   kind: 'memory', insert, get, all, first, update, remove, count, nextId,
   snapshot, restore, now,
   tables: () => Object.fromEntries([...rows].map(([name, list]) => [name, list.length])),
  };
}

const api = { createMemoryStore };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.MenuPlatformStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
