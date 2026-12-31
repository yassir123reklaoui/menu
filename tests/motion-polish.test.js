'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Motion = require('../js/motion.js');
const Admin29 = require('../js/admin29.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('bezier easing solver: endpoints, monotonic, spring overshoots', () => {
  const ease = Motion.bezier(0.22, 0.9, 0.28, 1);
  assert.equal(ease(0), 0); assert.equal(ease(1), 1);
  let prev = 0;
  for (let i = 1; i <= 10; i++) { const y = ease(i / 10); assert.ok(y >= prev, 'monotonic'); prev = y; }
  assert.ok(Motion.EASE.spring(0.7) > 1, 'spring overshoots past 1 mid-way');
  assert.equal(Motion.EASE.spring(1), 1);
});

test('number flow lands exactly on the formatted total, reduced motion is instant', () => {
  const money = (m) => 'MAD ' + (m / 100).toFixed(2);
  const el = { textContent: '', dataset: {}, classList: { add() {}, remove() {} } };
  Motion.flowMoney(el, 6500, money, { reduced: true });
  assert.equal(el.textContent, 'MAD 65.00');
  Motion.flowMoney(el, 8000, money, { reduced: true });
  assert.equal(el.textContent, 'MAD 80.00');
  // Animated path with a fake clock/raf finishes exactly on target.
  let t = 0; const queue = [];
  Motion.animateNumber(el, 8000, 9000, money, {
    raf: (fn) => queue.push(fn), now: () => t, duration: 100,
    win: { matchMedia: () => ({ matches: false }) },
  });
  while (queue.length) { t += 50; queue.shift()(); }
  assert.equal(el.textContent, 'MAD 90.00');
  assert.equal(el.dataset.nfValue, '9000');
});

test('word reveal keeps the sentence for screen readers', () => {
  const { JSDOM } = (() => { try { return require('jsdom'); } catch { return {}; } })();
  if (!JSDOM) return;
  const dom = new JSDOM('<h1 id="t"></h1>');
  const el = dom.window.document.getElementById('t');
  Motion.revealWords(el, 'أين ستأكل اليوم؟');
  assert.equal(el.getAttribute('aria-label'), 'أين ستأكل اليوم؟');
  assert.equal(el.querySelectorAll('.rb-word').length, 3);
  assert.ok([...el.querySelectorAll('.rb-word')].every((s) => s.getAttribute('aria-hidden') === 'true'));
});

test('drag reorder pure logic + category move renumbers', () => {
  assert.deepEqual(Motion.moveId(['a', 'b', 'c'], 'a', 2), { ids: ['b', 'c', 'a'], moved: true });
  assert.equal(Motion.moveId(['a'], 'zzz', 0).moved, false);
  const cats = [{ id: 'a', sort: 1 }, { id: 'b', sort: 2 }, { id: 'c', sort: 3 }];
  const moved = Admin29.moveCategoryTo(cats, 'c', 0);
  assert.equal(moved.moved, true);
  assert.deepEqual(moved.categories.map((c) => [c.id, c.sort]), [['c', 1], ['a', 2], ['b', 3]]);
  assert.equal(Admin29.moveCategoryTo(cats, 'b', 1).moved, false);
});

test('sortable rows get drag handlers and report drops', () => {
  const { JSDOM } = (() => { try { return require('jsdom'); } catch { return {}; } })();
  if (!JSDOM) return;
  const dom = new JSDOM('<div id="a"></div><div id="b"></div>');
  const rows = [...dom.window.document.querySelectorAll('div')];
  let drop = null;
  Motion.makeSortable(rows, (from, to) => { drop = [from, to]; });
  assert.equal(rows[0].getAttribute('draggable'), 'true');
  rows[0].dispatchEvent(new dom.window.Event('dragstart'));
  rows[1].dispatchEvent(new dom.window.Event('drop', { cancelable: true }));
  assert.deepEqual(drop, [0, 1]);
});

test('no dependencies added; motion wired and precached; version pins', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(Object.keys(pkg.dependencies || {}), []);
  assert.ok(read('index.html').includes('js/motion.js'));
  assert.ok(read('admin.html').includes('js/motion.js'));
  assert.ok(read('sw.js').includes("'motion'"));
  assert.ok(!/cdn|unpkg|jsdelivr/i.test(read('index.html') + read('admin.html')));
  const css = read('styles.css');
  assert.ok(css.includes('--ease-spring') && css.includes('backdrop-filter'));
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
  assert.equal(require('../version.json').version, '31.2.0');
  assert.equal(pkg.version, '31.2.0');
});
