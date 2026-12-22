// QR: a small QR Code encoder (byte mode, versions 1-40, all EC levels).
 // Block and alignment tables are the standard QR tables (ISO/IEC 18004);
 // tests/fixtures/qr-vectors.json proves the matrices against python-qrcode.
(function (root) {
 const BLOCKS = {
  1:{ L:[7,[[1,19]]],M:[10,[[1,16]]],Q:[13,[[1,13]]],H:[17,[[1,9]]] },
  2:{ L:[10,[[1,34]]],M:[16,[[1,28]]],Q:[22,[[1,22]]],H:[28,[[1,16]]] },
  3:{ L:[15,[[1,55]]],M:[26,[[1,44]]],Q:[18,[[2,17]]],H:[22,[[2,13]]] },
  4:{ L:[20,[[1,80]]],M:[18,[[2,32]]],Q:[26,[[2,24]]],H:[16,[[4,9]]] },
  5:{ L:[26,[[1,108]]],M:[24,[[2,43]]],Q:[18,[[2,15],[2,16]]],H:[22,[[2,11],[2,12]]] },
  6:{ L:[18,[[2,68]]],M:[16,[[4,27]]],Q:[24,[[4,19]]],H:[28,[[4,15]]] },
  7:{ L:[20,[[2,78]]],M:[18,[[4,31]]],Q:[18,[[2,14],[4,15]]],H:[26,[[4,13],[1,14]]] },
  8:{ L:[24,[[2,97]]],M:[22,[[2,38],[2,39]]],Q:[22,[[4,18],[2,19]]],H:[26,[[4,14],[2,15]]] },
  9:{ L:[30,[[2,116]]],M:[22,[[3,36],[2,37]]],Q:[20,[[4,16],[4,17]]],H:[24,[[4,12],[4,13]]] },
  10:{ L:[18,[[2,68],[2,69]]],M:[26,[[4,43],[1,44]]],Q:[24,[[6,19],[2,20]]],H:[28,[[6,15],[2,16]]] },
  11:{ L:[20,[[4,81]]],M:[30,[[1,50],[4,51]]],Q:[28,[[4,22],[4,23]]],H:[24,[[3,12],[8,13]]] },
  12:{ L:[24,[[2,92],[2,93]]],M:[22,[[6,36],[2,37]]],Q:[26,[[4,20],[6,21]]],H:[28,[[7,14],[4,15]]] },
  13:{ L:[26,[[4,107]]],M:[22,[[8,37],[1,38]]],Q:[24,[[8,20],[4,21]]],H:[22,[[12,11],[4,12]]] },
  14:{ L:[30,[[3,115],[1,116]]],M:[24,[[4,40],[5,41]]],Q:[20,[[11,16],[5,17]]],H:[24,[[11,12],[5,13]]] },
  15:{ L:[22,[[5,87],[1,88]]],M:[24,[[5,41],[5,42]]],Q:[30,[[5,24],[7,25]]],H:[24,[[11,12],[7,13]]] },
  16:{ L:[24,[[5,98],[1,99]]],M:[28,[[7,45],[3,46]]],Q:[24,[[15,19],[2,20]]],H:[30,[[3,15],[13,16]]] },
  17:{ L:[28,[[1,107],[5,108]]],M:[28,[[10,46],[1,47]]],Q:[28,[[1,22],[15,23]]],H:[28,[[2,14],[17,15]]] },
  18:{ L:[30,[[5,120],[1,121]]],M:[26,[[9,43],[4,44]]],Q:[28,[[17,22],[1,23]]],H:[28,[[2,14],[19,15]]] },
  19:{ L:[28,[[3,113],[4,114]]],M:[26,[[3,44],[11,45]]],Q:[26,[[17,21],[4,22]]],H:[26,[[9,13],[16,14]]] },
  20:{ L:[28,[[3,107],[5,108]]],M:[26,[[3,41],[13,42]]],Q:[30,[[15,24],[5,25]]],H:[28,[[15,15],[10,16]]] },
  21:{ L:[28,[[4,116],[4,117]]],M:[26,[[17,42]]],Q:[28,[[17,22],[6,23]]],H:[30,[[19,16],[6,17]]] },
  22:{ L:[28,[[2,111],[7,112]]],M:[28,[[17,46]]],Q:[30,[[7,24],[16,25]]],H:[24,[[34,13]]] },
  23:{ L:[30,[[4,121],[5,122]]],M:[28,[[4,47],[14,48]]],Q:[30,[[11,24],[14,25]]],H:[30,[[16,15],[14,16]]] },
  24:{ L:[30,[[6,117],[4,118]]],M:[28,[[6,45],[14,46]]],Q:[30,[[11,24],[16,25]]],H:[30,[[30,16],[2,17]]] },
  25:{ L:[26,[[8,106],[4,107]]],M:[28,[[8,47],[13,48]]],Q:[30,[[7,24],[22,25]]],H:[30,[[22,15],[13,16]]] },
  26:{ L:[28,[[10,114],[2,115]]],M:[28,[[19,46],[4,47]]],Q:[28,[[28,22],[6,23]]],H:[30,[[33,16],[4,17]]] },
  27:{ L:[30,[[8,122],[4,123]]],M:[28,[[22,45],[3,46]]],Q:[30,[[8,23],[26,24]]],H:[30,[[12,15],[28,16]]] },
  28:{ L:[30,[[3,117],[10,118]]],M:[28,[[3,45],[23,46]]],Q:[30,[[4,24],[31,25]]],H:[30,[[11,15],[31,16]]] },
  29:{ L:[30,[[7,116],[7,117]]],M:[28,[[21,45],[7,46]]],Q:[30,[[1,23],[37,24]]],H:[30,[[19,15],[26,16]]] },
  30:{ L:[30,[[5,115],[10,116]]],M:[28,[[19,47],[10,48]]],Q:[30,[[15,24],[25,25]]],H:[30,[[23,15],[25,16]]] },
  31:{ L:[30,[[13,115],[3,116]]],M:[28,[[2,46],[29,47]]],Q:[30,[[42,24],[1,25]]],H:[30,[[23,15],[28,16]]] },
  32:{ L:[30,[[17,115]]],M:[28,[[10,46],[23,47]]],Q:[30,[[10,24],[35,25]]],H:[30,[[19,15],[35,16]]] },
  33:{ L:[30,[[17,115],[1,116]]],M:[28,[[14,46],[21,47]]],Q:[30,[[29,24],[19,25]]],H:[30,[[11,15],[46,16]]] },
  34:{ L:[30,[[13,115],[6,116]]],M:[28,[[14,46],[23,47]]],Q:[30,[[44,24],[7,25]]],H:[30,[[59,16],[1,17]]] },
  35:{ L:[30,[[12,121],[7,122]]],M:[28,[[12,47],[26,48]]],Q:[30,[[39,24],[14,25]]],H:[30,[[22,15],[41,16]]] },
  36:{ L:[30,[[6,121],[14,122]]],M:[28,[[6,47],[34,48]]],Q:[30,[[46,24],[10,25]]],H:[30,[[2,15],[64,16]]] },
  37:{ L:[30,[[17,122],[4,123]]],M:[28,[[29,46],[14,47]]],Q:[30,[[49,24],[10,25]]],H:[30,[[24,15],[46,16]]] },
  38:{ L:[30,[[4,122],[18,123]]],M:[28,[[13,46],[32,47]]],Q:[30,[[48,24],[14,25]]],H:[30,[[42,15],[32,16]]] },
  39:{ L:[30,[[20,117],[4,118]]],M:[28,[[40,47],[7,48]]],Q:[30,[[43,24],[22,25]]],H:[30,[[10,15],[67,16]]] },
  40:{ L:[30,[[19,118],[6,119]]],M:[28,[[18,47],[31,48]]],Q:[30,[[34,24],[34,25]]],H:[30,[[20,15],[61,16]]] },
 }; const ALIGNMENT = {
  1:[],2:[6,18],3:[6,22],4:[6,26],
  5:[6,30],6:[6,34],7:[6,22,38],8:[6,24,42],
  9:[6,26,46],10:[6,28,50],11:[6,30,54],12:[6,32,58],
  13:[6,34,62],14:[6,26,46,66],15:[6,26,48,70],16:[6,26,50,74],
  17:[6,30,54,78],18:[6,30,56,82],19:[6,30,58,86],20:[6,34,62,90],
  21:[6,28,50,72,94],22:[6,26,50,74,98],23:[6,30,54,78,102],24:[6,28,54,80,106],
  25:[6,32,58,84,110],26:[6,30,58,86,114],27:[6,34,62,90,118],28:[6,26,50,74,98,122],
  29:[6,30,54,78,102,126],30:[6,26,52,78,104,130],31:[6,30,56,82,108,134],32:[6,34,60,86,112,138],
  33:[6,30,58,86,114,142],34:[6,34,62,90,118,146],35:[6,30,54,78,102,126,150],36:[6,24,50,76,102,128,154],
  37:[6,28,54,80,106,132,158],38:[6,32,58,84,110,136,162],39:[6,26,54,82,110,138,166],40:[6,30,58,86,114,142,170],
 }; const EC_BITS = { L:1,M:0,Q:3,H:2 }; const MAX_VERSION = 40;
 const EXP = new Array(512); const LOG = new Array(256); (function initGf() {
  let x = 1; for (let i = 0; i < 255; i += 1) {
   EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
 })(); function gfMul(a, b) {
  if (a === 0 || b === 0) return 0; return EXP[LOG[a] + LOG[b]];
 }
 function rsDivisor(degree) {
  const result = new Array(degree).fill(0); result[degree - 1] = 1; let root = 1; for (let i = 0; i < degree; i += 1) {
   for (let j = 0; j < degree; j += 1) {
    result[j] = gfMul(result[j], root); if (j + 1 < degree) result[j] ^= result[j + 1];
   }
   root = gfMul(root, 0x02);
  }
  return result;
 }
 function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0); for (const b of data) {
   const factor = b ^ result.shift(); result.push(0); for (let i = 0; i < divisor.length; i += 1) {
    result[i] ^= gfMul(divisor[i], factor);
   }
  }
  return result;
 }
 function utf8Bytes(text) {
  const out = []; const str = String(text); for (let i = 0; i < str.length; i += 1) {
   let code = str.codePointAt(i); if (code > 0xffff) i += 1; if (code < 0x80) out.push(code);
   else if (code < 0x800) {
    out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
   } else if (code < 0x10000) {
    out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
   } else {
    out.push(
     0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f)
    );
   }
  }
  return out;
 }
 function dataCapacityBytes(version, level) {
  const spec = BLOCKS[version][level]; const totalData = spec[1].reduce((sum, g) => sum + g[0] * g[1], 0);
  const countBits = version < 10 ? 8 : 16; return Math.floor((totalData * 8 - 4 - countBits) / 8);
 }
 function chooseVersion(byteLength, level) {
  for (let v = 1; v <= MAX_VERSION; v += 1) {
   if (byteLength <= dataCapacityBytes(v, level)) return v;
  }
  throw new Error('data too long for QR versions 1-' + MAX_VERSION);
 }
 function buildDataCodewords(bytes, version, level) {
  const bits = []; const push = (value, len) => {
   for (let i = len - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  }; push(0x4, 4); // byte mode
  push(bytes.length, version < 10 ? 8 : 16); for (const b of bytes) push(b, 8); const spec = BLOCKS[version][level];
  const totalData = spec[1].reduce((sum, g) => sum + g[0] * g[1], 0);
  const capacityBits = totalData * 8; push(0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0); const codewords = []; for (let i = 0; i < bits.length; i += 8) {
   let byte = 0; for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j]; codewords.push(byte);
  }
  for (let pad = 0xec; codewords.length < totalData; pad ^= 0xec ^ 0x11) codewords.push(pad); return codewords;
 }
 function interleave(dataCodewords, version, level) {
  const spec = BLOCKS[version][level]; const ecPerBlock = spec[0];
  const groups = []; let offset = 0; for (const [count, dataPerBlock] of spec[1]) {
   for (let i = 0; i < count; i += 1) {
    groups.push(dataCodewords.slice(offset, offset + dataPerBlock)); offset += dataPerBlock;
   }
  }
  const divisor = rsDivisor(ecPerBlock); const ecBlocks = groups.map((block) => rsRemainder(block, divisor));
  const out = []; const maxData = Math.max(...groups.map((g) => g.length)); for (let i = 0; i < maxData; i += 1) {
   for (const block of groups) if (i < block.length) out.push(block[i]);
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
   for (const block of ecBlocks) out.push(block[i]);
  }
  return out;
 }
 function createMatrix(size) {
  const modules = []; const isFunction = []; for (let y = 0; y < size; y += 1) {
   modules.push(new Array(size).fill(false)); isFunction.push(new Array(size).fill(false));
  }
  return { size, modules, isFunction };
 }
 function setFunction(m, x, y, dark) {
  if (x < 0 || y < 0 || x >= m.size || y >= m.size) return; m.modules[y][x] = dark; m.isFunction[y][x] = true;
 }
 function drawFinder(m, left, top) {
  for (let dy = -1; dy <= 7; dy += 1) {
   for (let dx = -1; dx <= 7; dx += 1) {
    const x = left + dx; const y = top + dy; if (x < 0 || y < 0 || x >= m.size || y >= m.size) continue;
    const inside = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6; const dark = inside && (
     dx === 0 || dx === 6 || dy === 0 || dy === 6 ||
     (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4)
    ); setFunction(m, x, y, dark);
   }
  }
 }
 function drawAlignment(m, cx, cy) {
  for (let dy = -2; dy <= 2; dy += 1) {
   for (let dx = -2; dx <= 2; dx += 1) {
    const dark = Math.max(Math.abs(dx), Math.abs(dy)) !== 1; setFunction(m, cx + dx, cy + dy, dark);
   }
  }
 }
 function drawFunctionPatterns(m, version) {
  const size = m.size; drawFinder(m, 0, 0); drawFinder(m, size - 7, 0); drawFinder(m, 0, size - 7); for (let i = 0; i < size; i += 1) {
   if (!m.isFunction[6][i]) setFunction(m, i, 6, i % 2 === 0); if (!m.isFunction[i][6]) setFunction(m, 6, i, i % 2 === 0);
  }
  const pos = ALIGNMENT[version]; for (let i = 0; i < pos.length; i += 1) {
   for (let j = 0; j < pos.length; j += 1) {
    const corner = (i === 0 && j === 0) ||
     (i === 0 && j === pos.length - 1) ||
     (i === pos.length - 1 && j === 0);
    if (!corner) drawAlignment(m, pos[i], pos[j]);
   }
  }
  for (let i = 0; i < 9; i += 1) {
   if (!m.isFunction[i][8]) setFunction(m, 8, i, false); if (!m.isFunction[8][i]) setFunction(m, i, 8, false);
  }
  for (let i = 0; i < 8; i += 1) {
   if (!m.isFunction[8][size - 1 - i]) setFunction(m, size - 1 - i, 8, false);
   if (!m.isFunction[size - 1 - i][8]) setFunction(m, 8, size - 1 - i, false);
  }
  setFunction(m, 8, size - 8, true); // always-dark module
  if (version >= 7) {
   let rem = version; for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
   const bits = (version << 12) | rem; for (let i = 0; i < 18; i += 1) {
    const dark = ((bits >>> i) & 1) !== 0; const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3); setFunction(m, a, b, dark); setFunction(m, b, a, dark);
   }
  }
 }
 function placeData(m, codewords) {
  const size = m.size; let bitIndex = 0; const totalBits = codewords.length * 8; for (let right = size - 1; right >= 1; right -= 2) {
   if (right === 6) right = 5; for (let vert = 0; vert < size; vert += 1) {
    for (let j = 0; j < 2; j += 1) {
     const x = right - j; const upward = ((right + 1) & 2) === 0;
     const y = upward ? size - 1 - vert : vert; if (m.isFunction[y][x]) continue; if (bitIndex < totalBits) {
      const byte = codewords[bitIndex >>> 3]; m.modules[y][x] = ((byte >>> (7 - (bitIndex & 7))) & 1) !== 0; bitIndex += 1;
     }
    }
   }
  }
 }
 const MASK_FUNCS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
 ]; function applyMask(m, mask) {
  const fn = MASK_FUNCS[mask]; for (let y = 0; y < m.size; y += 1) {
   for (let x = 0; x < m.size; x += 1) {
    if (!m.isFunction[y][x] && fn(x, y)) m.modules[y][x] = !m.modules[y][x];
   }
  }
 }
 function drawFormatBits(m, level, mask) {
  const data = (EC_BITS[level] << 3) | mask; let rem = data; for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412; const bit = (i) => ((bits >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i += 1) setFunction(m, 8, i, bit(i)); setFunction(m, 8, 7, bit(6)); setFunction(m, 8, 8, bit(7));
  setFunction(m, 7, 8, bit(8)); for (let i = 9; i < 15; i += 1) setFunction(m, 14 - i, 8, bit(i));
  const size = m.size; for (let i = 0; i < 8; i += 1) setFunction(m, size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i += 1) setFunction(m, 8, size - 15 + i, bit(i)); setFunction(m, 8, size - 8, true);
 }
 function penaltyScore(m) {
  const size = m.length; let score = 0; const line = (get) => {
   for (let a = 0; a < size; a += 1) {
    let run = 1; for (let b = 1; b < size; b += 1) {
     if (get(a, b) === get(a, b - 1)) {
      run += 1; if (run === 5) score += 3;
      else if (run > 5) score += 1;
     } else {
      run = 1;
     }
    }
   }
  }; line((a, b) => m[a][b]); line((a, b) => m[b][a]);
  const P1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0]; const P2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1]; const scan = (get) => {
   for (let a = 0; a < size; a += 1) {
    for (let from = 0; from + 11 <= size; from += 1) {
     let ok1 = true; let ok2 = true; for (let k = 0; k < 11; k += 1) {
      const v = get(a, from + k) ? 1 : 0; if (v !== P1[k]) ok1 = false; if (v !== P2[k]) ok2 = false; if (!ok1 && !ok2) break;
     }
     if (ok1) score += 40; if (ok2) score += 40;
    }
   }
  }; scan((a, b) => m[a][b]); scan((a, b) => m[b][a]); for (let y = 0; y < size - 1; y += 1) {
   for (let x = 0; x < size - 1; x += 1) {
    const c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
   }
  }
  let dark = 0; for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (m[y][x]) dark += 1;
  const total = size * size; const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1; score += Math.max(0, k) * 10; return score;
 }
 function cloneMatrix(m) {
  return {
   size: m.size, modules: m.modules.map((row) => row.slice()), isFunction: m.isFunction.map((row) => row.slice()),
  };
 }
 function encode(text, opts) {
  const options = opts || {}; const level = String(options.ecLevel || 'M').toUpperCase();
  if (!BLOCKS[1][level]) throw new Error('unknown EC level: ' + level); const bytes = utf8Bytes(text);
  const version = options.version || chooseVersion(bytes.length, level);
  if (version < 1 || version > MAX_VERSION) throw new Error('unsupported QR version: ' + version);
  if (bytes.length > dataCapacityBytes(version, level)) {
   throw new Error('data too long for version ' + version + ' at level ' + level);
  }
  const codewords = interleave(buildDataCodewords(bytes, version, level), version, level);
  const base = createMatrix(version * 4 + 17); drawFunctionPatterns(base, version); placeData(base, codewords);
  const masks = options.mask === undefined || options.mask === null
   ? [0, 1, 2, 3, 4, 5, 6, 7]
   : [options.mask];
  let best = null; for (const mask of masks) {
   const candidate = cloneMatrix(base); applyMask(candidate, mask);
   drawFormatBits(candidate, level, mask); const score = penaltyScore(candidate.modules);
   if (best === null || score < best.score) best = { matrix: candidate, mask, score };
  }
  return {
   size: best.matrix.size, version, ecLevel: level, mask: best.mask, modules: best.matrix.modules, text: String(text),
  };
 }
 function toSvg(qr, opts) {
  const options = opts || {}; const margin = options.margin === undefined ? 4 : options.margin;
  const dim = qr.size + margin * 2; const dark = options.dark || '#000000';
  const light = options.light || '#ffffff'; let path = ''; for (let y = 0; y < qr.size; y += 1) {
   let x = 0; while (x < qr.size) {
    if (!qr.modules[y][x]) { x += 1; continue; }
    let run = 1; while (x + run < qr.size && qr.modules[y][x + run]) run += 1;
    path += 'M' + (x + margin) + ' ' + (y + margin) + 'h' + run + 'v1h-' + run + 'z'; x += run;
   }
  }
  // Bug 60: an SVG with role="img" and no name is a silent picture to a
  // screen reader, and a downloaded QR file had no title at all. Callers
  // pass a localized title; the plain default names the graphic without
  // embedding the encoded URL in the file.
  const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
   .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const title = esc(options.title || 'QR code');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim +
   '" width="100%" height="100%" role="img" aria-label="' + title +
   '" shape-rendering="crispEdges"><title>' + title + '</title>' +
   '<rect width="' + dim + '" height="' + dim + '" fill="' + light + '"/>' +
   '<path d="' + path + '" fill="' + dark + '"/></svg>';
 }
 function toSvgText(text, opts) {
  return toSvg(encode(text, opts), opts);
 }
 const api = {
  encode, toSvg, toSvgText, dataCapacityBytes, chooseVersion, utf8Bytes, MAX_VERSION, BLOCKS, ALIGNMENT,
 }; if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuQr = api;
})(typeof window !== 'undefined' ? window : globalThis);
