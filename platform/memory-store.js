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
   // The primary key is unique too (round 12: it was not checked, so two
   // rows could share an id here while D1 refused the second).
   if (table(name).some((other) => other[def.primary] === row[def.primary] &&
    other[def.primary] !== skipId)) {
    return name + '.' + def.primary + ': must be unique';
   }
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
   return { ok: true, row: { ...row } };
  }
  function get(name, id) {
   // A copy, like all()/first(): mutating the result must not edit the store
   // behind the schema's back (round 12; D1 rows are always fresh objects).
   const row = table(name).find((candidate) => candidate[TABLES[name].primary] === id);
   return row ? { ...row } : null;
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
   return { ok: true, row: { ...merged } };
  }
  function remove(name, id) {
   const list = table(name);
   const index = list.findIndex((row) => row[TABLES[name].primary] === id);
   if (index === -1) return { ok: false, errors: [name + ': not found'] };
   const [row] = list.splice(index, 1);
   // Cascade, recursively: deleting an owner takes its restaurants and, in
   // turn, their categories/items/orders (round 12: the old one-level sweep
   // in DELETE_ORDER orphaned grandchildren, unlike ON DELETE CASCADE).
   const queue = [[name, id]];
   while (queue.length) {
    const [parentTable, parentId] = queue.shift();
    for (const child of DELETE_ORDER) {
     if (child === parentTable) continue;
     for (const fk of TABLES[child].foreign || []) {
      if (fk.table !== parentTable) continue;
      const doomed = table(child).filter((candidate) => candidate[fk.column] === parentId);
      if (!doomed.length) continue;
      rows.set(child, table(child).filter((candidate) => candidate[fk.column] !== parentId));
      for (const gone of doomed) queue.push([child, gone[TABLES[child].primary]]);
     }
    }
   }
   return { ok: true, row: { ...row } };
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
