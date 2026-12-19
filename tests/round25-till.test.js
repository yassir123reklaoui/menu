// Round 25, task 1: the till. A shift's drawer is opened with a float, takes
// cash in and out, is expected to hold a figure the payments module can
// justify, and is closed on a counted figure with a stated variance.
const test = require('node:test');
const assert = require('node:assert/strict');
const till = require('../js/till.js');

function shift() {
  let s = till.open({ floatMinor: 20000, atMs: 1000 });
  s = till.move(s, 'in', 5000, { atMs: 2000, note: 'float top-up' }).session;
  s = till.move(s, 'out', 3000, { atMs: 3000, note: 'greengrocer' }).session;
  return s;
}

test('round25 till: the drawer expects the float, the cash taken, in and out', () => {
  const s = shift();
  const totals = { cashMinor: 40000, cardMinor: 9000, paidCount: 3, unpaidMinor: 2500 };
  const sum = till.summary(s, totals);
  assert.equal(sum.floatMinor, 20000);
  assert.equal(sum.cashSalesMinor, 40000);
  assert.equal(sum.cardSalesMinor, 9000, 'card sales are reported but never enter the drawer');
  assert.equal(sum.inMinor, 5000);
  assert.equal(sum.outMinor, 3000);
  assert.equal(sum.expectedMinor, 62000);
  assert.equal(sum.countedMinor, null, 'nothing counted yet');
  assert.equal(sum.varianceMinor, null, 'no count, no variance');
  assert.equal(sum.open, true);
  assert.equal(sum.unpaidMinor, 2500);
});

test('round25 till: closing needs the counted figure and states the variance', () => {
  const s = shift();
  assert.equal(till.close(s, { atMs: 4000 }).reason, 'no-count');
  const short = till.close(s, { countedMinor: 61000, atMs: 4000, totals: { cashMinor: 40000 } });
  assert.equal(short.ok, true);
  assert.equal(short.report.varianceMinor, -1000, 'short by ten dirhams');
  assert.equal(short.report.open, false);
  assert.equal(till.close(short.session, { countedMinor: 61000 }).reason, 'already-closed');
  const over = till.close(s, { countedMinor: 62500, atMs: 4000, totals: { cashMinor: 40000 } });
  assert.equal(over.report.varianceMinor, 500, 'over by five');
});

test('round25 till: a closed drawer takes no movement, an open one refuses a bad amount', () => {
  const s = shift();
  const closed = till.close(s, { countedMinor: 62000, atMs: 4000, totals: { cashMinor: 40000 } }).session;
  assert.equal(till.move(closed, 'in', 1000).reason, 'closed');
  assert.equal(till.move(s, 'in', 0).reason, 'bad-amount');
  assert.equal(till.move(s, 'in', -500).reason, 'bad-amount');
  assert.equal(till.move(s, 'transfer', 500).reason, 'bad-kind');
  assert.equal(till.move(s, 'in', 500).ok, true);
});

test('round25 till: an X report reads an open shift, a Z refuses one', () => {
  const s = shift();
  assert.equal(till.report(s, { cashMinor: 1000 }, 'x').ok, true);
  assert.equal(till.report(s, { cashMinor: 1000 }, 'z').reason, 'open');
  const closed = till.close(s, { countedMinor: 62000, atMs: 4000, totals: { cashMinor: 40000 } }).session;
  assert.equal(till.report(closed, { cashMinor: 40000 }, 'z').ok, true);
});

test('round25 till: the history keeps closed sessions only and the drift adds up', () => {
  const s = shift();
  const closed = till.close(s, { countedMinor: 61000, atMs: 4000, totals: { cashMinor: 40000 } }).session;
  const rows = till.history([], s);
  assert.equal(rows.length, 0, 'an open session is not history');
  const withClosed = till.history(rows, closed);
  assert.equal(withClosed.length, 1);
  const drift = till.drift([...withClosed, closed]);
  assert.equal(drift.sessions, 1, 'the same session twice is still one session');
  assert.equal(drift.shorts, 1);
  assert.equal(drift.netVarianceMinor, -1000);
});

test('round25 till: the console owns the drawer, in four languages', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const i18n = require('../js/i18n.js');
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'admin.js'), 'utf8');
  assert.match(src, /MenuTill\.open\(/);
  assert.match(src, /MenuTill\.close\(/);
  const keys = Object.keys(i18n.STRINGS.en).filter((k) => k.startsWith('admin.r25.till'));
  assert.ok(keys.length >= 10, 'the till panel has its strings, found ' + keys.length);
  for (const key of keys) {
    const en = i18n.STRINGS.en[key];
    const ph = (en.match(/\{\w+\}/g) || []).sort().join(',');
    for (const lang of ['ar', 'fr', 'es']) {
      const value = i18n.STRINGS[lang][key];
      assert.equal(typeof value, 'string', lang + ' has ' + key);
      assert.equal((value.match(/\{\w+\}/g) || []).sort().join(','), ph, lang + ' keeps the placeholders in ' + key);
    }
  }
});
