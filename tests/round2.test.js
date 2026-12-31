// Round 2: photos, order log, revisions, contrast, JS budget.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => { storage.set(k, String(v)); },
  removeItem: (k) => { storage.delete(k); },
};
function fresh(name) {
  for (const m of ['menu', 'orders', 'store']) delete require.cache[require.resolve('../js/' + m + '.js')];
  return require('../js/' + name + '.js');
}
const menu = fresh('menu');
const orders = require('../js/orders.js');
const photo = (bytes) => 'data:image/jpeg;base64,' + Buffer.alloc(bytes, 7).toString('base64');

test('photo validation enforces format and the 120 KB cap, naming the size', () => {
  assert.equal(menu.photoBytes(photo(1000)), 1000);
  assert.equal(menu.photoProblem(photo(menu.PHOTO_MAX_BYTES)), null);
  assert.match(menu.photoProblem(photo(menu.PHOTO_MAX_BYTES + 1024)), /121 KB, over the 120 KB cap/);
  assert.equal(menu.photoProblem('https://example.com/x.jpg'), null, 'R2 https photo URL allowed');
  assert.match(menu.photoProblem('http://example.com/x.jpg'), /JPEG\/WebP|https/);
  assert.match(menu.photoProblem('data:image/png;base64,AAAA'), /JPEG\/WebP/);
  assert.equal(menu.photoProblem(undefined), null);
  const doc = JSON.parse(menu.exportJSON());
  doc.items[0].photo = photo(menu.PHOTO_MAX_BYTES + 1);
  assert.equal(menu.validateMenu(doc).ok, false);
});

test('export keeps photos and a 4-photo menu stays under 1 MB', () => {
  const doc = JSON.parse(menu.exportJSON());
  doc.items = doc.items.slice(0, 4);
  doc.items.forEach((i) => { i.photo = photo(menu.PHOTO_MAX_BYTES); });
  assert.equal(menu.setMenu(doc).ok, true);
  const exported = menu.exportJSON();
  assert.ok(Buffer.byteLength(exported) < 1000000, 'export bytes: ' + Buffer.byteLength(exported));
  storage.delete('menu.v1.menu');
  const reloaded = fresh('menu');
  assert.equal(reloaded.importJSON(exported).ok, true);
  assert.equal(reloaded.getMenu().items[0].photo, doc.items[0].photo);
  reloaded.resetToSeed();
  assert.ok(Buffer.byteLength(reloaded.exportJSON()) < 1000000);
});

test('order log appends, prunes to cap, and CSV has exact columns, no float money', () => {
  storage.clear();
  const o = fresh('orders');
  o.setCap(3);
  for (let i = 0; i < 5; i += 1) {
    o.append({ table: '7', totalMinor: 18300, currency: 'MAD', atMs: 1700000000000 + i,
      lines: [{ itemId: 'tagine', name: 'Tagine, large', optionsLabel: 'Large', note: 'no "olives"', qty: 2, unitMinor: 8000 },
        { itemId: 'tea', name: 'Mint Tea', optionsLabel: 'Pot', note: '', qty: 1, unitMinor: 2300 }] });
  }
  const log = o.loadLog();
  assert.equal(log.orders.length, 3);
  assert.equal(log.orders[2].totalMinor, 18300);
  assert.equal(log.orders[2].lines[0].lineMinor, 16000);
  const csv = o.toCSV(log.orders);
  const rows = csv.trim().split('\n');
  assert.equal(rows[0], 'time,table,status,outbox,item,options,note,qty,unit,line total');
  assert.equal(rows.length, 1 + 3 * 2);
  assert.match(rows[1], /"Tagine, large",Large,"no ""olives""",2,80\.00,160\.00/);
  for (const row of rows.slice(1)) assert.match(row, /,\d+\.\d{2},\d+\.\d{2}$/, 'exact 2-decimal money: ' + row);
});

test('corrupt, oversized or hand-deleted log is discarded with notice, menu unaffected', () => {
  storage.clear();
  const o = fresh('orders');
  assert.equal(o.loadLog().notice, null, 'first run: no notice');
  o.append({ table: '1', totalMinor: 100, currency: 'MAD', lines: [{ name: 'Tea', qty: 1, unitMinor: 100 }] });
  storage.delete('menu.v1.orders'); // acceptance: delete the log key by hand
  assert.equal(o.loadLog().notice, 'discarded');
  assert.deepEqual(o.loadLog().orders, []);
  storage.set('menu.v1.orders', '{not json');
  assert.equal(o.loadLog().notice, 'discarded');
  storage.set('menu.v1.orders', JSON.stringify({ schemaVersion: 1, value: { orders: [{ nope: 1 }] } }));
  assert.equal(o.loadLog().notice, 'discarded');
  const big = { id: 'x', atMs: 1, totalMinor: 1, message: 'y'.repeat(600000),
    lines: [{ name: 'Tea', qty: 1, unitMinor: 1, lineMinor: 1 }] };
  storage.set('menu.v1.orders', JSON.stringify({ schemaVersion: 1, value: { orders: [big] } }));
  assert.equal(o.loadLog().notice, 'discarded');
  assert.equal(fresh('menu').validateMenu(fresh('menu').getMenu()).ok, true);
});

test('order summary splits today/yesterday in the restaurant timezone', () => {
  const now = Date.UTC(2026, 11, 18, 12, 0); // 13:00 in Casablanca (UTC+1)
  const list = [
    { atMs: Date.UTC(2026, 11, 18, 0, 30), totalMinor: 1000 }, // 01:30 local today
    { atMs: Date.UTC(2026, 11, 17, 22, 30), totalMinor: 2000 }, // 23:30 local yesterday
    { atMs: Date.UTC(2026, 11, 10, 12, 0), totalMinor: 4000 },
  ];
  const sum = orders.summarize(list, now, 'Africa/Casablanca');
  assert.deepEqual(sum.today, { count: 1, revenueMinor: 1000 });
  assert.deepEqual(sum.yesterday, { count: 1, revenueMinor: 2000 });
});

test('revisions: three edits, restore records a fourth, ring keeps exactly 20', () => {
  storage.clear();
  const m = fresh('menu');
  const edit = (price) => {
    const doc = JSON.parse(m.exportJSON());
    doc.items.find((i) => i.id === 'tagine').priceMinor = price;
    assert.equal(m.setMenu(doc).ok, true);
  };
  edit(6600); edit(6700); edit(6800);
  let revs = m.listRevisions();
  assert.equal(revs.length, 3);
  assert.match(revs[0].summary, /Price Chicken Tagine 6700→6800/);
  assert.equal(revs[0].items, m.getMenu().items.length);
  const first = revs[2];
  assert.equal(m.restoreRevision(first.id).ok, true);
  assert.equal(m.getMenu().items.find((i) => i.id === 'tagine').priceMinor, 6600);
  revs = m.listRevisions();
  assert.equal(revs.length, 4);
  assert.match(revs[0].summary, /^Restored revision/);
  for (let i = 0; i < 25; i += 1) edit(7000 + i);
  revs = m.listRevisions();
  assert.equal(revs.length, 20);
  assert.match(revs[0].summary, /7023→7024/);
  const reloaded = fresh('menu');
  assert.equal(reloaded.listRevisions().length, 20, 'revisions survive reload');
});

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('guest UI colour pairs meet WCAG AA from the CSS variables', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  const vars = {};
  const aviro = css.slice(css.indexOf('30.4 — Aviro-style'));
  const lightBlock = aviro.slice(0, aviro.indexOf('html[data-theme="dark"]'));
  for (const m of lightBlock.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)) if (!(m[1] in vars)) vars[m[1]] = m[2];
  Object.assign(vars, { ink: vars['av-ink'], bg: vars['av-bg'], card: vars['av-card'],
    muted: vars['av-muted'], accent: vars['av-green'], 'accent-ink': '#FFFFFF' });
  vars['accent-soft'] = '#E4EDE2'; vars['ok-soft'] = '#E1F0E4'; vars['warn-soft'] = '#FBEFD2';
  const pairs = [
    ['ink', 'bg'], ['ink', 'card'], ['muted', 'bg'], ['muted', 'card'],
    ['accent', 'bg'], ['accent', 'card'], ['accent', 'accent-soft'],
    ['accent-ink', 'accent'], ['ok', 'ok-soft'], ['warn', 'warn-soft'],
    ['danger', 'card'], ['ink', 'accent-soft'], ['ink', 'warn-soft'],
  ];
  for (const [fg, bg] of pairs) {
    assert.ok(vars[fg] && vars[bg], fg + '/' + bg + ' variables exist');
    const ratio = contrast(vars[fg], vars[bg]);
    assert.ok(ratio >= 4.5, fg + ' on ' + bg + ' = ' + ratio.toFixed(2) + ':1, needs 4.5:1');
  }
  assert.match(css, /prefers-reduced-motion/);
});

// The owner cancelled the 120 KB JavaScript budget in round 3 ("لا واخا يفوت
// 120kb لغي هد شرط"). The size is still measured and reported in ROUND-3.md,
// but it is no longer a cap; this test only guards against a runaway total.
test('total JS (js/*.js plus root sw.js) is measured, and the 120 KB cap is retired', () => {
  const root = path.join(__dirname, '..');
  let total = fs.statSync(path.join(root, 'sw.js')).size;
  for (const f of fs.readdirSync(path.join(root, 'js'))) {
    if (f.endsWith('.js')) total += fs.statSync(path.join(root, 'js', f)).size;
  }
  // Round 21 added the four-language translations the console was missing,
  // which is prose in js/i18n.js; the ceiling moves with it and stays a
  // runaway guard, not a budget. Round 29: 1.75 -> 1.85 MB; fix65/83 (v29.2.0, measured 1,913,080) -> 2.0 MB runaway guard for five admin
  // systems plus 110 strings x4 languages.
  assert.ok(total < 2050000, 'total JS bytes (runaway guard only; owner cancelled the cap; v29.2.0 bug-79 strings): ' + total);
});
