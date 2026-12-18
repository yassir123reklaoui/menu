// A fake D1 driver for `node --test`: it interprets exactly the SQL shapes
// platform/d1-store.js emits and simulates the DDL around them (column
// defaults, NOT NULL, primary and unique keys, foreign keys, recursive
// ON DELETE CASCADE). Every statement is recorded so a test can prove no other
// SQL shape slipped in. Extracted from tests/platform-round12.test.js in round
// 13 so the round-13 platform tests run the same driver.
const schema = require('../../platform/schema.js');

function createFakeD1() {
 const tables = new Map(Object.keys(schema.TABLES).map((name) => [name, []]));
 const statements = [];
 const primaryOf = (table) => schema.TABLES[table].primary;

 function checkRow(table, row, skipId) {
  const def = schema.TABLES[table];
  for (const [name, spec] of Object.entries(def.columns)) {
   if (spec.required && (row[name] === undefined || row[name] === null)) {
    throw new Error('NOT NULL constraint failed: ' + table + '.' + name);
   }
  }
  const keySets = [[def.primary], ...(def.unique || [])];
  for (const keySet of keySets) {
   const clash = tables.get(table).some((other) => other[def.primary] !== skipId &&
    keySet.every((column) => other[column] === row[column]));
   if (clash) throw new Error('UNIQUE constraint failed: ' + table + '.' + keySet.join(', '));
  }
  for (const fk of def.foreign || []) {
   const value = row[fk.column];
   if (value === undefined || value === null) continue;
   if (!tables.get(fk.table).some((parent) => parent[primaryOf(fk.table)] === value)) {
    throw new Error('FOREIGN KEY constraint failed: ' + table + '.' + fk.column);
   }
  }
 }
 function cascade(table, id) {
  for (const child of Object.keys(schema.TABLES)) {
   for (const fk of schema.TABLES[child].foreign || []) {
    if (fk.table !== table) continue;
    const doomed = tables.get(child).filter((row) => row[fk.column] === id);
    tables.set(child, tables.get(child).filter((row) => row[fk.column] !== id));
    for (const row of doomed) cascade(child, row[primaryOf(child)]);
   }
  }
 }
 function execute(sql, values) {
  statements.push(sql);
  let match = sql.match(/^INSERT INTO (\w+) \(([\w, ]+)\) VALUES \(([\?, ]+)\)$/);
  if (match) {
   const [, table, columnList] = match;
   const columns = columnList.split(',').map((name) => name.trim());
   const given = {};
   columns.forEach((column, index) => { given[column] = values[index]; });
   const row = schema.withDefaults(table, given); // SQL DEFAULTs
   for (const column of Object.keys(schema.TABLES[table].columns)) {
    if (row[column] === undefined) row[column] = null;
    if (schema.TABLES[table].columns[column].type === 'json' && typeof row[column] === 'object') {
     row[column] = JSON.stringify(row[column]); // stored as TEXT, like D1
    }
   }
   checkRow(table, row);
   tables.get(table).push(row);
   return { meta: { changes: 1 } };
  }
  match = sql.match(/^SELECT COUNT\(\*\) AS n FROM (\w+)$/);
  if (match) return { first: { n: tables.get(match[1]).length } };
  match = sql.match(/^SELECT \* FROM (\w+)(?: WHERE (.+))?$/);
  if (match) {
   const [, table, where] = match;
   const columns = where ? where.split(' AND ').map((part) => part.replace(/ = \?$/, '')) : [];
   const rows = tables.get(table)
    .filter((row) => columns.every((column, index) => row[column] === values[index]))
    .map((row) => ({ ...row }));
   return { results: rows, first: rows.length ? rows[0] : null };
  }
  match = sql.match(/^UPDATE (\w+) SET (.+) WHERE (\w+) = \?$/);
  if (match) {
   const [, table, setList, pk] = match;
   const columns = setList.split(',').map((part) => part.trim().replace(/ = \?$/, ''));
   const id = values[values.length - 1];
   const row = tables.get(table).find((candidate) => candidate[pk] === id);
   if (!row) return { meta: { changes: 0 } };
   const next = { ...row };
   columns.forEach((column, index) => { next[column] = values[index]; });
   checkRow(table, next, id);
   Object.assign(row, next);
   return { meta: { changes: 1 } };
  }
  match = sql.match(/^DELETE FROM (\w+) WHERE (\w+) = \?$/);
  if (match) {
   const [, table, pk] = match;
   const before = tables.get(table).length;
   tables.set(table, tables.get(table).filter((row) => row[pk] !== values[0]));
   const changes = before - tables.get(table).length;
   if (changes) cascade(table, values[0]);
   return { meta: { changes } };
  }
  throw new Error('fake D1 does not understand: ' + sql);
 }
 return {
  statements,
  prepare(sql) {
   let values = [];
   const statement = {
    bind(...bound) { values = bound; return statement; },
    async run() { return execute(sql, values); },
    async first() { return execute(sql, values).first || null; },
    async all() { return { results: execute(sql, values).results || [] }; },
   };
   return statement;
  },
 };
}


module.exports = { createFakeD1 };
