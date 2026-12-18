// Round 5 review: the QR encoder, checked from the matrix back. Every version
// (1–40) at every error-correction level is encoded, the codewords are read
// back out of the module matrix, de-interleaved, and the Reed-Solomon syndromes
// must be zero and the payload must decode to the original text. No external
// library: the check is the inverse of the encoder's own placement.
const test = require('node:test');
const assert = require('node:assert/strict');
const qr = require('../js/qr.js');

const MASK = [
 (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
 (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
 (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];
const EXP = new Array(512); const LOG = new Array(256);
(function init() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
})();
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
function syndromes(block, ecCount) {
  const out = [];
  for (let i = 0; i < ecCount; i += 1) {
   let s = 0;
   for (const byte of block) s = mul(s, EXP[i]) ^ byte;
   out.push(s);
  }
  return out;
}
// The function-module map for a version, rebuilt from the standard geometry.
function functionMap(size, version) {
  const map = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) map[y][x] = true; };
  const finder = (left, top) => {
   for (let dy = -1; dy <= 7; dy += 1) for (let dx = -1; dx <= 7; dx += 1) set(left + dx, top + dy);
  };
  finder(0, 0); finder(size - 7, 0); finder(0, size - 7);
  for (let i = 0; i < size; i += 1) { set(i, 6); set(6, i); }
  const table = qr.ALIGNMENT[version];
  for (let i = 0; i < table.length; i += 1) {
   for (let j = 0; j < table.length; j += 1) {
    const corner = (i === 0 && j === 0) || (i === 0 && j === table.length - 1) || (i === table.length - 1 && j === 0);
    if (corner) continue;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) set(table[i] + dx, table[j] + dy);
   }
  }
  for (let i = 0; i < 9; i += 1) { set(8, i); set(i, 8); }
  for (let i = 0; i < 8; i += 1) { set(size - 1 - i, 8); set(8, size - 1 - i); }
  if (version >= 7) {
   for (let i = 0; i < 18; i += 1) { const a = size - 11 + (i % 3); const b = Math.floor(i / 3); set(a, b); set(b, a); }
  }
  return map;
}
function readBack(code) {
  const size = code.size;
  const isFunction = functionMap(size, code.version);
  const spec = qr.BLOCKS[code.version][code.ecLevel];
  const dataTotal = spec[1].reduce((sum, group) => sum + group[0] * group[1], 0);
  const blocks = spec[1].reduce((sum, group) => sum + group[0], 0);
  const total = dataTotal + spec[0] * blocks;
  const sequence = [];
  for (let right = size - 1; right >= 1; right -= 2) {
   if (right === 6) right = 5;
   for (let vert = 0; vert < size; vert += 1) {
    for (let j = 0; j < 2; j += 1) {
     const x = right - j; const upward = ((right + 1) & 2) === 0;
     const y = upward ? size - 1 - vert : vert;
     if (!isFunction[y][x]) sequence.push([x, y]);
    }
   }
  }
  const codewords = [];
  for (let i = 0; i < total; i += 1) {
   let byte = 0;
   for (let j = 0; j < 8; j += 1) {
    const [x, y] = sequence[i * 8 + j];
    const bit = code.modules[y][x] !== MASK[code.mask](x, y);
    byte = (byte << 1) | (bit ? 1 : 0);
   }
   codewords.push(byte);
  }
  const groups = [];
  for (const [count, size2] of spec[1]) for (let i = 0; i < count; i += 1) groups.push(new Array(size2).fill(0));
  const maxData = Math.max(...groups.map((group) => group.length));
  let at = 0;
  for (let i = 0; i < maxData; i += 1) for (const group of groups) if (i < group.length) group[i] = codewords[at++];
  const ec = groups.map(() => new Array(spec[0]).fill(0));
  for (let i = 0; i < spec[0]; i += 1) for (const block of ec) block[i] = codewords[at++];
  const bits = [];
  for (const group of groups) for (const byte of group) for (let j = 7; j >= 0; j -= 1) bits.push((byte >>> j) & 1);
  const read = (from, length) => { let value = 0; for (let i = 0; i < length; i += 1) value = (value << 1) | bits[from + i]; return value; };
  const countBits = code.version < 10 ? 8 : 16;
  const mode = read(0, 4);
  const length = read(4, countBits);
  let text = '';
  for (let i = 0; i < length; i += 1) text += String.fromCharCode(read(4 + countBits + i * 8, 8));
  return { codewords: codewords.length, total, groups, ec, mode, text };
}

test('every version and level is a valid Reed-Solomon codeword that decodes back', () => {
  let checked = 0;
  for (let version = 1; version <= 40; version += 1) {
   for (const level of ['L', 'M', 'Q', 'H']) {
    const capacity = qr.dataCapacityBytes(version, level);
    const text = 'A'.repeat(Math.min(capacity, 8 + version));
    const code = qr.encode(text, { version, ecLevel: level });
    const back = readBack(code);
    assert.equal(back.codewords, back.total, 'v' + version + level + ': every codeword is placed');
    for (let i = 0; i < back.groups.length; i += 1) {
     const s = syndromes(back.groups[i].concat(back.ec[i]), qr.BLOCKS[version][level][0]);
     assert.deepEqual(s, new Array(qr.BLOCKS[version][level][0]).fill(0), 'v' + version + level + ' block ' + i);
    }
    assert.equal(back.mode, 4, 'byte mode');
    assert.equal(back.text, text, 'v' + version + level + ' payload decodes back');
    checked += 1;
   }
  }
  assert.equal(checked, 160);
});

test('version 40 is the documented capacity at every level', () => {
  assert.equal(qr.dataCapacityBytes(40, 'L'), 2953);
  assert.equal(qr.dataCapacityBytes(40, 'M'), 2331);
  assert.equal(qr.dataCapacityBytes(40, 'Q'), 1663);
  assert.equal(qr.dataCapacityBytes(40, 'H'), 1273);
  assert.equal(qr.chooseVersion(2953, 'L'), 40);
  assert.throws(() => qr.chooseVersion(2954, 'L'), /data too long/);
});
