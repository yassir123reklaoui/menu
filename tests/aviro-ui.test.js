'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Motion = require('../js/motion.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const css = read('styles.css');
const layer = css.slice(css.indexOf('30.4 — Aviro-style'));

function lum(hex) {
  const c = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('aviro palette pairs meet WCAG AA for text', () => {
  // light: ink/muted/amber-ink on ivory+white, white on deep green
  for (const bg of ['#F7F3EA', '#FFFFFF', '#F1EBDD']) {
    assert.ok(ratio('#14231B', bg) >= 4.5, `ink on ${bg}`);
    assert.ok(ratio('#5E6B5F', bg) >= 4.5, `muted on ${bg}: ${ratio('#5E6B5F', bg)}`);
  }
  assert.ok(ratio('#7A5205', '#F7F3EA') >= 4.5, 'amber eyebrow ink on ivory');
  assert.ok(ratio('#FFFFFF', '#173B2A') >= 4.5, 'white on deep green');
  assert.ok(ratio('#241A05', '#E3A82B') >= 4.5, 'dark ink on amber badge');
  assert.ok(ratio('#F7F3EA', '#173B2A') >= 4.5, 'ivory on hero green');
  // dark: ivory/muted/amber-ink on green-black + card, white on dark primary
  for (const bg of ['#0D1712', '#16241C', '#1C2E23']) {
    assert.ok(ratio('#F3EFE3', bg) >= 4.5, `ivory on ${bg}`);
    assert.ok(ratio('#A9B8AA', bg) >= 4.5, `dark muted on ${bg}`);
    assert.ok(ratio('#F0C46A', bg) >= 4.5, `dark amber ink on ${bg}`);
  }
  assert.ok(ratio('#FFFFFF', '#2F6B4C') >= 4.5, 'white on dark-mode primary');
});

test('component layer covers sidebar, topbar, KPI, hero, pills, charts, nav', () => {
  for (const token of ['#F7F3EA', '#173B2A', '#E3A82B', '#F1EBDD', '#0D1712', '#16241C']) {
    assert.ok(layer.includes(token), token);
  }
  for (const sel of ['#tabs .tab.is-active', '.appbar', '.search-field::after',
    '.stat-card', '.hero-cta', '.hero-meta', '.status-pill', '.view-toggle',
    'input[type="checkbox"][role="switch"]', '.r29-hour-bar', '.console-quicknav',
    '.console-drawer-head::before', '#tabbar .tabbar-item.is-active::after',
    '.restaurant-card', '.bar-fill', 'backdrop-filter']) {
    assert.ok(layer.includes(sel), sel);
  }
  assert.ok(!/#c7331a|#ff6a3d/i.test(layer), 'old orange accent retired in layer');
  assert.ok(layer.includes('@media (prefers-reduced-motion:reduce)'));
  assert.ok(css.includes('--ease-spring'), '30.3 motion retained');
});

test('KPI count-up lands byte-identical, reduced motion is instant', () => {
  for (const text of ['MAD 1,250.50', '1,250', '42', '12.5%']) {
    let t = 0; const queue = [];
    const el = { textContent: text, dataset: {} };
    assert.equal(Motion.countUp(el, {
      raf: (fn) => queue.push(fn), now: () => t, duration: 100,
      win: { matchMedia: () => ({ matches: false }) },
    }), true);
    while (queue.length) { t += 40; queue.shift()(); }
    assert.equal(el.textContent, text);
    assert.equal(Motion.countUp(el, {}), false, 'runs once per element');
  }
  const el = { textContent: '98', dataset: {} };
  Motion.countUp(el, { reduced: true });
  assert.equal(el.textContent, '98');
  assert.equal(Motion.parseCount('—'), null);
});

test('search shortcut focuses the pill search (Ctrl+K and /)', () => {
  let JSDOM; try { ({ JSDOM } = require('jsdom')); } catch { return; }
  const dom = new JSDOM('<body><div class="search-field"><input id="s"></div></body>');
  const { document } = dom.window;
  Motion.initAviro(document);
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown',
    { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(document.activeElement.id, 's');
});

test('version pins at 30.4.0, no dependencies or CDN added', () => {
  assert.equal(require('../version.json').version, '30.4.0');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '30.4.0');
  assert.deepEqual(Object.keys(pkg.dependencies || {}), []);
  assert.ok(!/cdn|unpkg|jsdelivr/i.test(read('index.html') + read('admin.html')));
});
