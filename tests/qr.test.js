// QR encoder. The expected matrices in tests/fixtures/qr-vectors.json were
// produced by an independent reference implementation (python-qrcode) for the
// same text, version, EC level and mask, and each one was decoded back to its
// text with zxing-cpp, so a match here means a scannable code, not just a
// stable one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const qr = require('../js/qr.js');

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'qr-vectors.json'), 'utf8'));

test('encoded matrices match the reference implementation module for module', () => {
  for (const vector of vectors) {
    const result = qr.encode(vector.text, vector.opts);
    assert.equal(result.version, vector.version, vector.text);
    assert.equal(result.ecLevel, vector.ecLevel);
    assert.equal(result.mask, vector.mask, 'auto mask selection must match the reference');
    const rows = result.modules.map((row) => row.map((v) => (v ? '1' : '0')).join(''));
    assert.deepEqual(rows, vector.rows, 'matrix mismatch for ' + vector.text);
  }
});

test('every matrix has the right size and finder patterns', () => {
  for (const vector of vectors) {
    const m = qr.encode(vector.text, vector.opts);
    assert.equal(m.size, 17 + 4 * m.version);
    const dark = (x, y) => m.modules[y][x];
    // Top-left finder: 7x7 ring with a 3x3 core.
    assert.equal(dark(0, 0), true);
    assert.equal(dark(6, 6), true);
    assert.equal(dark(1, 1), false);
    assert.equal(dark(3, 3), true);
    // Timing pattern alternates along row 6.
    for (let x = 8; x < m.size - 8; x += 1) assert.equal(dark(x, 6), x % 2 === 0);
    // Always-dark module.
    assert.equal(dark(8, m.size - 8), true);
  }
});

test('version is the smallest one that fits, and overflow is refused', () => {
  assert.equal(qr.chooseVersion(1, 'M'), 1);
  assert.equal(qr.chooseVersion(14, 'M'), 1);
  assert.equal(qr.chooseVersion(15, 'M'), 2);
  assert.throws(() => qr.encode('x'.repeat(3000), { ecLevel: 'M' }), /data too long/);
  assert.throws(() => qr.encode('x'.repeat(20), { ecLevel: 'M', version: 1 }), /data too long/);
});

test('capacity grows with the EC level getting weaker', () => {
  assert.ok(qr.dataCapacityBytes(5, 'L') > qr.dataCapacityBytes(5, 'M'));
  assert.ok(qr.dataCapacityBytes(5, 'M') > qr.dataCapacityBytes(5, 'Q'));
  assert.ok(qr.dataCapacityBytes(5, 'Q') > qr.dataCapacityBytes(5, 'H'));
});

test('utf8 encoding handles Arabic and multi-byte text', () => {
  assert.deepEqual(qr.utf8Bytes('A'), [65]);
  assert.equal(qr.utf8Bytes('أتاي').length, 8);
  const m = qr.encode('https://ex.com/?lang=ar&t=1', { ecLevel: 'M' });
  assert.equal(m.size, 17 + 4 * m.version);
});

test('SVG output is self-contained: no external references, no scripts', () => {
  const svg = qr.toSvgText('https://menu.example.com/index.html?table=4');
  assert.match(svg, /^<svg /);
  assert.ok(!/http(s)?:\/\/(?!www\.w3\.org)/.test(svg), 'no external URL other than the SVG namespace');
  assert.ok(!/<script/i.test(svg));
  assert.ok(!/<image/i.test(svg));
  assert.match(svg, /viewBox="0 0 /);
});

test('the same text always encodes the same way', () => {
  const a = qr.encode('https://menu.example.com/index.html?table=9', { ecLevel: 'M' });
  const b = qr.encode('https://menu.example.com/index.html?table=9', { ecLevel: 'M' });
  assert.deepEqual(a.modules, b.modules);
  assert.equal(a.mask, b.mask);
});
