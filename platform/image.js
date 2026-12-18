// Image decoding, resizing and re-encoding — pure JavaScript, no native
// library, no network, no canvas. Rounds 15-16.
//
// The platform needs real variant bytes: one upload in, three genuinely
// smaller images out, each with the width the URL promises. A Worker has no
// sharp, no ImageMagick and no canvas, so this module carries the two codecs a
// phone or the console actually produces:
//
//   decode(bytes)        -> {format, width, height, data /* RGBA */} | {error}
//   resize(image, w, h)  -> a box-filtered copy (premultiplied alpha)
//   encodePng(image)     -> bytes
//   encodeJpeg(image, {quality}) -> bytes
//   resizeTo(bytes, width, {format, quality}) -> {bytes, width, height, contentType}
//   describe(bytes)      -> {contentType, width, height} without decoding pixels
//
// Supported input: PNG (bit depth 8, colour types 0/2/4/6, no interlace),
// JPEG (8-bit Huffman, baseline and progressive — spectral selection and
// successive approximation, any sampling, restart markers), and WebP via
// platform/webp.js (VP8 lossy, VP8L lossless, VP8X/ALPH, animated first
// frame). Anything else (16-bit or palette PNG, arithmetic-coded JPEG)
// returns {error: 'unsupported-format'} and the caller keeps its old
// behaviour, so a format this module cannot decode is never silently
// served as a "resized" variant. Variants are re-encoded as JPEG, or PNG
// when the source carries alpha (a WebP photo therefore becomes JPEG
// variants; the verified dimensions and content type still match).
//
// zlib work goes through CompressionStream/DecompressionStream (Workers and
// Node 18+ both have them) with a node:zlib fallback, so the same code runs in
// the Worker and under `node --test` with no flags.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const webpModule = isNode ? require('./webp.js') : root.MenuPlatformWebP;
 // Round 17: EXIF orientation and metadata stripping. Optional so a browser
 // build without the module still decodes (it just cannot rotate).
 let exifModule = null;
 try { exifModule = isNode ? require('./exif.js') : (root.MenuPlatformExif || null); } catch (error) { exifModule = null; }
 const MAX_PIXELS = 40 * 1000 * 1000;

 // ---------------------------------------------------------------- zlib
 async function inflate(bytes) {
  if (typeof DecompressionStream === 'function' && typeof Blob === 'function' && typeof Response === 'function') {
   const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
   return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  if (isNode) {
   const zlib = require('node:zlib');
   return new Uint8Array(zlib.inflateSync(Buffer.from(bytes)));
  }
  throw new Error('no inflate available');
 }
 async function deflate(bytes) {
  if (typeof CompressionStream === 'function' && typeof Blob === 'function' && typeof Response === 'function') {
   const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
   return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  if (isNode) {
   const zlib = require('node:zlib');
   return new Uint8Array(zlib.deflateSync(Buffer.from(bytes)));
  }
  throw new Error('no deflate available');
 }

 // ---------------------------------------------------------------- PNG
 const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
   let c = n;
   for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
   table[n] = c >>> 0;
  }
  return table;
 })();
 function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
 }
 function u32(value) {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
 }
 function concatBytes(list) {
  let total = 0;
  for (const part of list) total += part.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of list) { out.set(part, at); at += part.length; }
  return out;
 }
 function readU32(bytes, at) {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
 }
 function ascii(bytes, at, length) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[at + i]);
  return out;
 }
 function isPng(bytes) {
  return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
 }
 function pngChunks(bytes) {
  const chunks = [];
  let at = 8;
  while (at + 8 <= bytes.length) {
   const length = readU32(bytes, at);
   const type = ascii(bytes, at + 4, 4);
   const data = bytes.subarray(at + 8, at + 8 + length);
   chunks.push({ type, data });
   at += 12 + length;
   if (type === 'IEND') break;
  }
  return chunks;
 }
 // PNG header facts without inflating anything (dimensions, colour type).
 function pngHeader(bytes) {
  const chunks = pngChunks(bytes);
  const ihdr = chunks.find((chunk) => chunk.type === 'IHDR');
  if (!ihdr || ihdr.data.length < 13) return null;
  return {
   width: readU32(ihdr.data, 0), height: readU32(ihdr.data, 4),
   bitDepth: ihdr.data[8], colorType: ihdr.data[9],
   interlace: ihdr.data[12],
  };
 }
 async function decodePng(bytes) {
  const header = pngHeader(bytes);
  if (!header) return { error: 'bad-png' };
  // Round 17: 16-bit and interlaced PNG are decoded for real instead of
  // refused. A 16-bit sample keeps its high byte (the encoder's own 8-bit
  // value), and Adam7 is deinterlaced into one canvas.
  if (header.bitDepth !== 8 && header.bitDepth !== 16) {
   return { error: 'unsupported-format', reason: 'png-bit-depth-' + header.bitDepth };
  }
  if (header.interlace !== 0 && header.interlace !== 1) {
   return { error: 'unsupported-format', reason: 'png-interlace-' + header.interlace };
  }
  const channelsFor = { 0: 1, 2: 3, 4: 2, 6: 4 };
  const channels = channelsFor[header.colorType];
  if (!channels) return { error: 'unsupported-format', reason: 'png-color-type-' + header.colorType };
  const { width, height } = header;
  if (!width || !height || width * height > MAX_PIXELS) return { error: 'too-big' };
  const idat = concatBytes(pngChunks(bytes).filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data));
  if (!idat.length) return { error: 'bad-png' };
  let raw;
  try { raw = await inflate(idat); } catch (error) { return { error: 'bad-png', reason: 'inflate' }; }
  const out = new Uint8Array(width * height * 4);
  const bytesPerSample = header.bitDepth === 16 ? 2 : 1;
  const bpp = channels * bytesPerSample;
  // One pass of scanlines: unfilter into `rows`, then write the pixels that
  // belong to this pass into the canvas at (x0 + column * dx, y0 + row * dy).
  function readPass(at, passWidth, passHeight, x0, y0, dx, dy) {
   let cursor = at;
   const stride = passWidth * bpp;
   let prior = new Uint8Array(stride);
   for (let y = 0; y < passHeight; y += 1) {
    if (cursor + 1 + stride > raw.length) return null;
    const filter = raw[cursor];
    cursor += 1;
    const line = raw.subarray(cursor, cursor + stride);
    cursor += stride;
    const row = new Uint8Array(stride);
    for (let x = 0; x < stride; x += 1) {
     const left = x >= bpp ? row[x - bpp] : 0;
     const up = prior[x];
     const upLeft = x >= bpp ? prior[x - bpp] : 0;
     let value = line[x];
     if (filter === 1) value += left;
     else if (filter === 2) value += up;
     else if (filter === 3) value += (left + up) >> 1;
     else if (filter === 4) {
      const p = left + up - upLeft;
      const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
      value += (pa <= pb && pa <= pc) ? left : (pb <= pc ? up : upLeft);
     }
     row[x] = value & 0xff;
    }
    const canvasY = y0 + y * dy;
    for (let x = 0; x < passWidth; x += 1) {
     const src = x * bpp;
     // 16-bit: the high byte is the 8-bit value; low byte is dropped.
     const sample = (index) => row[src + index * bytesPerSample];
     const canvasX = x0 + x * dx;
     const dst = (canvasY * width + canvasX) * 4;
     if (channels === 4) { out[dst] = sample(0); out[dst + 1] = sample(1); out[dst + 2] = sample(2); out[dst + 3] = sample(3); }
     else if (channels === 3) { out[dst] = sample(0); out[dst + 1] = sample(1); out[dst + 2] = sample(2); out[dst + 3] = 255; }
     else if (channels === 2) { out[dst] = out[dst + 1] = out[dst + 2] = sample(0); out[dst + 3] = sample(1); }
     else { out[dst] = out[dst + 1] = out[dst + 2] = sample(0); out[dst + 3] = 255; }
    }
    prior = row;
   }
   return cursor;
  }
  if (header.interlace === 0) {
   const done = readPass(0, width, height, 0, 0, 1, 1);
   if (done === null) return { error: 'bad-png', reason: 'short-idat' };
  } else {
   // Adam7: seven passes, each its own sub-image with its own filtering.
   const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
    [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
   let at = 0;
   for (const [x0, y0, dx, dy] of passes) {
    const passWidth = Math.ceil((width - x0) / dx);
    const passHeight = Math.ceil((height - y0) / dy);
    if (passWidth <= 0 || passHeight <= 0) continue;
    const next = readPass(at, passWidth, passHeight, x0, y0, dx, dy);
    if (next === null) return { error: 'bad-png', reason: 'short-idat' };
    at = next;
   }
  }
  return { format: 'png', width, height, data: out, bitDepth: header.bitDepth,
   interlaced: header.interlace === 1 };
 }
function pngChunk(type, data) {
  const head = new Uint8Array(8);
  head.set([(data.length >>> 24) & 0xff, (data.length >>> 16) & 0xff, (data.length >>> 8) & 0xff, data.length & 0xff], 0);
  for (let i = 0; i < 4; i += 1) head[4 + i] = type.charCodeAt(i);
  const crcInput = concatBytes([head.subarray(4), data]);
  return concatBytes([head, data, u32(crc32(crcInput))]);
 }
 // PNG encode: 8-bit RGBA, filter 1 (Sub) on every row — cheap, and it makes
 // photographic gradients compress far better than raw rows.
 async function encodePng(image) {
  const { width, height, data } = image;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  let at = 0;
  for (let y = 0; y < height; y += 1) {
   raw[at] = 1;
   at += 1;
   const base = y * stride;
   for (let x = 0; x < stride; x += 1) {
    const left = x >= 4 ? data[base + x - 4] : 0;
    raw[at] = (data[base + x] - left) & 0xff;
    at += 1;
   }
  }
  const ihdr = new Uint8Array(13);
  ihdr.set(u32(width), 0);
  ihdr.set(u32(height), 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = await deflate(raw);
  return concatBytes([
   new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
   pngChunk('IHDR', ihdr),
   pngChunk('IDAT', idat),
   pngChunk('IEND', new Uint8Array(0)),
  ]);
 }

 // ---------------------------------------------------------------- JPEG decode
 function isJpeg(bytes) {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
 }
 const ZIGZAG = new Int32Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
 ]);
 // JPEG header facts (SOF) without decoding: what `describe` reports.
 function jpegHeader(bytes) {
  let at = 2;
  while (at + 4 < bytes.length) {
   if (bytes[at] !== 0xff) { at += 1; continue; }
   let marker = bytes[at + 1];
   while (marker === 0xff) { at += 1; marker = bytes[at + 1]; }
   if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
   if (marker === 0xd9) break;
   const length = (bytes[at + 2] << 8) | bytes[at + 3];
   const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
   if (isSof) {
    return {
     width: (bytes[at + 7] << 8) | bytes[at + 8],
     height: (bytes[at + 5] << 8) | bytes[at + 6],
     precision: bytes[at + 4], components: bytes[at + 9], progressive: marker === 0xc2,
    };
   }
   at += 2 + length;
  }
  return null;
 }
 function buildHuffman(counts, symbols) {
  const codes = new Int32Array(256);
  const sizes = new Int32Array(256);
  let code = 0, k = 0;
  for (let length = 1; length <= 16; length += 1) {
   for (let i = 0; i < counts[length - 1]; i += 1) {
    codes[symbols[k]] = code; sizes[symbols[k]] = length; k += 1; code += 1;
   }
   code <<= 1;
  }
  return { codes, sizes };
 }
 // Canonical Huffman decoder: min/max code and first-symbol index per length,
 // so a symbol costs one comparison per bit instead of a table scan.
 function huffmanDecoder(counts, symbols) {
  const minCode = new Int32Array(17), maxCode = new Int32Array(17);
  const valPtr = new Int32Array(17);
  let code = 0, index = 0;
  for (let length = 1; length <= 16; length += 1) {
   valPtr[length] = index;
   minCode[length] = code;
   index += counts[length - 1];
   code += counts[length - 1];
   maxCode[length] = counts[length - 1] ? code - 1 : -1;
   code <<= 1;
  }
  return { counts, symbols, minCode, maxCode, valPtr };
 }
 function createBitReader(bytes, at) {
  return { bytes, at, bit: 0 };
 }
 function readBit(reader) {
  if (reader.at >= reader.bytes.length) return 0;
  const bit = (reader.bytes[reader.at] >> (7 - reader.bit)) & 1;
  reader.bit += 1;
  if (reader.bit === 8) {
   const finished = reader.bytes[reader.at];
   reader.bit = 0;
   reader.at += 1;
   // Entropy-coded data stuffs a 0x00 after every 0xFF byte; that byte
   // carries no bits and must be skipped, or everything after it decodes
   // from the wrong bit position.
   if (finished === 0xff && reader.bytes[reader.at] === 0x00) reader.at += 1;
  }
  return bit;
 }
 function readBits(reader, count) {
  let value = 0;
  for (let i = 0; i < count; i += 1) value = (value << 1) | readBit(reader);
  return value;
 }
 function decodeHuffman(reader, table) {
  if (!table) return -1;
  let code = 0;
  for (let length = 1; length <= 16; length += 1) {
   code = (code << 1) | readBit(reader);
   if (table.maxCode[length] >= 0 && code <= table.maxCode[length]) {
    return table.symbols[table.valPtr[length] + code - table.minCode[length]];
   }
  }
  return -1;
 }
 function extend(value, bits) {
  if (!bits) return 0;
  return value < (1 << (bits - 1)) ? value - (1 << bits) + 1 : value;
 }
 // Separable float IDCT (1-D 8-point twice), the textbook version: accurate
 // enough for a photo variant and short enough to keep this file readable.
 const COS = (() => {
  const table = new Float64Array(64);
  for (let x = 0; x < 8; x += 1) {
   for (let u = 0; u < 8; u += 1) {
    table[x * 8 + u] = Math.cos(((2 * x + 1) * u * Math.PI) / 16) * (u === 0 ? Math.SQRT1_2 : 1);
   }
  }
  return table;
 })();
 function idctBlock(block, out) {
  // The inverse of forwardDct: undo the horizontal frequency u for every
  // vertical frequency v, then undo v for every column. COS is indexed
  // [spatial * 8 + frequency] in both passes.
  const temp = new Float64Array(64);
  for (let v = 0; v < 8; v += 1) {
   for (let x = 0; x < 8; x += 1) {
    let sum = 0;
    for (let u = 0; u < 8; u += 1) sum += block[v * 8 + u] * COS[x * 8 + u];
    temp[v * 8 + x] = sum * 0.5;
   }
  }
  for (let x = 0; x < 8; x += 1) {
   for (let y = 0; y < 8; y += 1) {
    let sum = 0;
    for (let v = 0; v < 8; v += 1) sum += temp[v * 8 + x] * COS[y * 8 + v];
    out[y * 8 + x] = sum * 0.5;
   }
  }
 }
 // Bilinear read of a component plane: a 4:2:0 chroma plane is half the
 // frame's resolution, and nearest-neighbour upsampling puts visible stair
 // steps on every edge, so the sample is interpolated between the four
 // neighbouring chroma values instead.
 function samplePlane(component, fx, fy) {
  const maxX = component.width - 1, maxY = component.height - 1;
  const x0 = Math.max(0, Math.min(maxX, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(maxY, Math.floor(fy)));
  const x1 = Math.max(0, Math.min(maxX, x0 + 1));
  const y1 = Math.max(0, Math.min(maxY, y0 + 1));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));
  const p = component.blocks;
  const top = p[y0 * component.width + x0] * (1 - tx) + p[y0 * component.width + x1] * tx;
  const bottom = p[y1 * component.width + x0] * (1 - tx) + p[y1 * component.width + x1] * tx;
  return top * (1 - ty) + bottom * ty;
 }
 // JPEG decode: baseline (SOF0/SOF1) and progressive (SOF2, spectral
 // selection and successive approximation), 8-bit Huffman, any sampling
 // factors, restart markers, tables redefined between scans. Coefficients
 // accumulate per component across scans; the IDCT runs once at the end.
 // Arithmetic-coded (SOF9+) and lossless (SOF3) files are refused by name.
 function decodeJpeg(bytes) {
  const quant = {};
  const huffman = { dc: {}, ac: {} };
  let components = [];
  let frameWidth = 0, frameHeight = 0, progressive = false, precision = 8;
  let restartInterval = 0, adobeTransform = -1, scans = 0;
  let hMax = 1, vMax = 1, mcusX = 0, mcusY = 0;
  const block = new Float64Array(64);
  const pixels = new Float64Array(64);

  function allocateComponents() {
   hMax = Math.max(...components.map((c) => c.h));
   vMax = Math.max(...components.map((c) => c.v));
   mcusX = Math.ceil(frameWidth / (8 * hMax));
   mcusY = Math.ceil(frameHeight / (8 * vMax));
   for (const component of components) {
    component.blocksX = mcusX * component.h;
    component.blocksY = mcusY * component.v;
    component.width = component.blocksX * 8;
    component.height = component.blocksY * 8;
    component.coeffs = new Int32Array(component.blocksX * component.blocksY * 64);
    component.dcPred = 0;
    component.quant = quant[component.tq] || quant[0];
   }
  }
  // After a scan's last block, the entropy data ends at a byte boundary and
  // the next marker follows. Stuffed FF00 pairs are not markers.
  function nextMarker(reader) {
   let pos = reader.at + (reader.bit ? 1 : 0);
   while (pos + 1 < bytes.length) {
    if (bytes[pos] === 0xff && bytes[pos + 1] !== 0x00 && bytes[pos + 1] !== 0xff) {
     return pos;
    }
    pos += 1;
   }
   return bytes.length;
  }
  function consumeRestart(reader) {
   const pos = nextMarker(reader);
   if (pos + 1 >= bytes.length || bytes[pos + 1] < 0xd0 || bytes[pos + 1] > 0xd7) {
    return false;
   }
   reader.at = pos + 2;
   reader.bit = 0;
   for (const component of components) component.dcPred = 0;
   return true;
  }
  // One baseline block (DC difference + AC run/size) into the coeff array.
  function decodeBaselineBlock(reader, component, coeffs, base) {
   const dcLength = decodeHuffman(reader, component.dcTable);
   if (dcLength < 0 || dcLength > 15) return false;
   const diff = dcLength ? extend(readBits(reader, dcLength), dcLength) : 0;
   component.dcPred += diff;
   coeffs[base] = component.dcPred;
   for (let k = 1; k < 64; k += 1) {
    const symbol = decodeHuffman(reader, component.acTable);
    if (symbol < 0) return false;
    if (symbol === 0) break;
    const run = symbol >> 4, size = symbol & 15;
    if (size === 0) {
     if (run === 15) { k += 15; continue; }
     break;
    }
    k += run;
    if (k > 63) break;
    coeffs[base + ZIGZAG[k]] = extend(readBits(reader, size), size);
   }
   return true;
  }
  // Progressive DC scan: first (differential, shifted by Al) or refinement
  // (one bit per block).
  function decodeDcBlock(reader, component, coeffs, base, ah, al) {
   if (ah === 0) {
    const dcLength = decodeHuffman(reader, component.dcTable);
    if (dcLength < 0 || dcLength > 15) return false;
    const diff = dcLength ? extend(readBits(reader, dcLength), dcLength) : 0;
    component.dcPred += diff;
    coeffs[base] = component.dcPred << al;
   } else if (readBit(reader)) {
    coeffs[base] |= (1 << al);
   }
   return true;
  }
  // Progressive AC first scan for one block; state.eobrun carries the
  // end-of-block run across blocks (and resets at restart markers).
  function decodeAcFirstBlock(reader, component, coeffs, base, ss, se, al, state) {
   if (state.eobrun > 0) { state.eobrun -= 1; return true; }
   for (let k = ss; k <= se; k += 1) {
    const symbol = decodeHuffman(reader, component.acTable);
    if (symbol < 0) return false;
    const run = symbol >> 4, size = symbol & 15;
    if (size === 0) {
     if (run < 15) {
      state.eobrun = (1 << run) + (run ? readBits(reader, run) : 0);
      state.eobrun -= 1;
      return true;
     }
     k += 15;
     continue;
    }
    // The first scan carries the coefficient shifted down by Al, with the
    // usual run/size categories; refinement scans add the lower bits.
    const value = extend(readBits(reader, size), size) << al;
    k += run;
    if (k > se) return false;
    coeffs[base + ZIGZAG[k]] = value;
   }
   return true;
  }
  // Progressive AC refinement scan for one block (T.81 F.13): nonzero
  // coefficients gain their next magnitude bit, new coefficients appear
  // after runs of still-zero positions.
  function decodeAcRefineBlock(reader, component, coeffs, base, ss, se, al, state) {
   const p1 = 1 << al, m1 = -p1;
   const refine = (index) => {
    if (readBit(reader) && (coeffs[index] & p1) === 0) {
     coeffs[index] += coeffs[index] > 0 ? p1 : m1;
    }
   };
   if (state.eobrun > 0) {
    for (let k = ss; k <= se; k += 1) {
     const index = base + ZIGZAG[k];
     if (coeffs[index] !== 0) refine(index);
    }
    state.eobrun -= 1;
    return true;
   }
   let k = ss;
   while (k <= se) {
    const symbol = decodeHuffman(reader, component.acTable);
    if (symbol < 0) return false;
    let run = symbol >> 4;
    const size = symbol & 15;
    let newValue = 0;
    if (size === 0) {
     if (run < 15) {
      state.eobrun = (1 << run) + (run ? readBits(reader, run) : 0);
      for (; k <= se; k += 1) {
       const index = base + ZIGZAG[k];
       if (coeffs[index] !== 0) refine(index);
      }
      state.eobrun -= 1;
      return true;
     }
     // run === 15 is ZRL: sixteen still-zero positions, refining the
     // nonzero coefficients passed on the way.
    } else if (size === 1) {
     newValue = readBit(reader) ? p1 : m1;
    } else {
     return false;
    }
    // Advance over `run` still-zero coefficients (the break position is
    // where a new coefficient lands, or the sixteenth zero of a ZRL).
    while (k <= se) {
     const index = base + ZIGZAG[k];
     if (coeffs[index] !== 0) {
      refine(index);
     } else if (run === 0) {
      break;
     } else {
      run -= 1;
     }
     k += 1;
    }
    if (k > se) return size === 0;
    if (size === 1) coeffs[base + ZIGZAG[k]] = newValue;
    k += 1;
   }
   return true;
  }
  // Decode one SOS scan. Returns the offset of the next marker, or an
  // {error} object.
  function decodeScan(start, scanComponents, ss, se, ah, al) {
   const reader = createBitReader(bytes, start);
   const state = { eobrun: 0 };
   for (const component of components) component.dcPred = 0;
   const decodeBlockFor = (component, blockX, blockY) => {
    const base = (blockY * component.blocksX + blockX) * 64;
    if (!progressive) return decodeBaselineBlock(reader, component, component.coeffs, base);
    if (ss === 0) return decodeDcBlock(reader, component, component.coeffs, base, ah, al);
    if (ah === 0) {
     return decodeAcFirstBlock(reader, component, component.coeffs, base, ss, se, al, state);
    }
    return decodeAcRefineBlock(reader, component, component.coeffs, base, ss, se, al, state);
   };
   let mcuIndex = 0;
   const restartDue = (total) => restartInterval && mcuIndex > 0 &&
    mcuIndex % restartInterval === 0 && mcuIndex < total;
   if (scanComponents.length === 1) {
    const component = scanComponents[0];
    const scanBlocksX = Math.ceil(Math.ceil((frameWidth * component.h) / hMax) / 8);
    const scanBlocksY = Math.ceil(Math.ceil((frameHeight * component.v) / vMax) / 8);
    const total = scanBlocksX * scanBlocksY;
    for (let by = 0; by < scanBlocksY; by += 1) {
     for (let bx = 0; bx < scanBlocksX; bx += 1) {
      if (restartDue(total)) {
       if (!consumeRestart(reader)) return { error: 'bad-jpeg', reason: 'restart-marker' };
       state.eobrun = 0;
      }
      mcuIndex += 1;
      if (!decodeBlockFor(component, bx, by)) {
       return { error: 'bad-jpeg', reason: 'truncated-scan' };
      }
     }
    }
   } else {
    const total = mcusX * mcusY;
    for (let my = 0; my < mcusY; my += 1) {
     for (let mx = 0; mx < mcusX; mx += 1) {
      if (restartDue(total)) {
       if (!consumeRestart(reader)) return { error: 'bad-jpeg', reason: 'restart-marker' };
       state.eobrun = 0;
      }
      mcuIndex += 1;
      for (const component of scanComponents) {
       for (let by = 0; by < component.v; by += 1) {
        for (let bx = 0; bx < component.h; bx += 1) {
         if (!decodeBlockFor(component, mx * component.h + bx, my * component.v + by)) {
          return { error: 'bad-jpeg', reason: 'truncated-scan' };
         }
        }
       }
      }
     }
    }
   }
   return nextMarker(reader);
  }

  let at = 2;
  while (at + 1 < bytes.length) {
   if (bytes[at] !== 0xff) { at += 1; continue; }
   let marker = bytes[at + 1];
   while (marker === 0xff && at + 2 < bytes.length) { at += 1; marker = bytes[at + 1]; }
   if (marker === 0xd9) break;
   if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
    at += 2;
    continue;
   }
   if (at + 4 > bytes.length) return { error: 'bad-jpeg', reason: 'truncated-marker' };
   const length = (bytes[at + 2] << 8) | bytes[at + 3];
   if (length < 2 || at + 2 + length > bytes.length + 2) {
    // A segment may run to the exact end of file; anything beyond is broken.
    if (at + 2 + length > bytes.length) return { error: 'bad-jpeg', reason: 'truncated-segment' };
   }
   const start = at + 4;
   const end = Math.min(bytes.length, at + 2 + length);
   if (marker === 0xdb) {
    let p = start;
    while (p < end) {
     const pq = bytes[p] >> 4, tq = bytes[p] & 15;
     p += 1;
     const table = new Float64Array(64);
     for (let i = 0; i < 64; i += 1) {
      table[ZIGZAG[i]] = pq ? (bytes[p] << 8) | bytes[p + 1] : bytes[p];
      p += pq ? 2 : 1;
     }
     quant[tq] = table;
     for (const component of components) {
      if (component.tq === tq) component.quant = table;
     }
    }
   } else if (marker === 0xc4) {
    let p = start;
    while (p < end) {
     const tc = bytes[p] >> 4, th = bytes[p] & 15;
     p += 1;
     const counts = new Array(16);
     let total = 0;
     for (let i = 0; i < 16; i += 1) { counts[i] = bytes[p + i]; total += counts[i]; }
     p += 16;
     if (total > 256 || p + total > end) return { error: 'bad-jpeg', reason: 'huffman-table' };
     const symbols = new Array(total);
     for (let i = 0; i < total; i += 1) symbols[i] = bytes[p + i];
     p += total;
     huffman[tc === 0 ? 'dc' : 'ac'][th] = huffmanDecoder(counts, symbols);
    }
   } else if (marker === 0xdd) {
    restartInterval = (bytes[start] << 8) | bytes[start + 1];
   } else if (marker === 0xee && length >= 14 &&
    ascii(bytes, start, 5) === 'Adobe') {
    adobeTransform = bytes[start + 11];
   } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 &&
    marker !== 0xc8 && marker !== 0xcc) {
    if (marker !== 0xc0 && marker !== 0xc1 && marker !== 0xc2) {
     return { error: 'unsupported-format', reason: 'jpeg-sof-' + marker.toString(16) };
    }
    progressive = marker === 0xc2;
    precision = bytes[start];
    frameHeight = (bytes[start + 1] << 8) | bytes[start + 2];
    frameWidth = (bytes[start + 3] << 8) | bytes[start + 4];
    const count = bytes[start + 5];
    if (precision !== 8) {
     return { error: 'unsupported-format', reason: 'jpeg-precision-' + precision };
    }
    if (!frameWidth || !frameHeight || frameWidth * frameHeight > MAX_PIXELS) {
     return { error: 'too-big' };
    }
    if (count < 1 || count > 4) {
     return { error: 'unsupported-format', reason: 'jpeg-components-' + count };
    }
    components = [];
    for (let i = 0; i < count; i += 1) {
     const base = start + 6 + i * 3;
     components.push({ id: bytes[base], h: bytes[base + 1] >> 4,
      v: bytes[base + 1] & 15, tq: bytes[base + 2] });
    }
    allocateComponents();
   } else if (marker === 0xda) {
    if (!components.length) return { error: 'bad-jpeg', reason: 'scan-before-frame' };
    const count = bytes[start];
    const scanComponents = [];
    for (let i = 0; i < count; i += 1) {
     const base = start + 1 + i * 2;
     const component = components.find((entry) => entry.id === bytes[base]);
     if (!component) return { error: 'bad-jpeg', reason: 'scan-component' };
     component.dcTable = huffman.dc[bytes[base + 1] >> 4];
     component.acTable = huffman.ac[bytes[base + 1] & 15];
     if ((progressive && bytes[start + 1 + count * 2] === 0 && !component.dcTable) ||
      (!progressive && (!component.dcTable || !component.acTable))) {
      return { error: 'bad-jpeg', reason: 'scan-tables' };
     }
     scanComponents.push(component);
    }
    const spectral = start + 1 + count * 2;
    const ss = bytes[spectral], se = bytes[spectral + 1];
    const ah = bytes[spectral + 2] >> 4, al = bytes[spectral + 2] & 15;
    if (progressive && ss > 0 && scanComponents.length !== 1) {
     return { error: 'bad-jpeg', reason: 'ac-scan-components' };
    }
    if (progressive && (ss > se || se > 63 || ah > 13 || al > 13)) {
     return { error: 'bad-jpeg', reason: 'scan-spectral' };
    }
    const next = decodeScan(at + 2 + length, scanComponents, ss, se, ah, al);
    if (typeof next !== 'number') return next;
    scans += 1;
    at = next;
    continue;
   }
   at += 2 + length;
  }
  if (!components.length || !scans) return { error: 'bad-jpeg', reason: 'no-scan' };
  // Dequantise + IDCT each component into its sample plane.
  for (const component of components) {
   const table = component.quant || quant[0];
   if (!table) return { error: 'bad-jpeg', reason: 'no-quant-table' };
   component.blocks = new Float64Array(component.width * component.height);
   for (let by = 0; by < component.blocksY; by += 1) {
    for (let bx = 0; bx < component.blocksX; bx += 1) {
     const base = (by * component.blocksX + bx) * 64;
     for (let i = 0; i < 64; i += 1) {
      block[i] = component.coeffs[base + i] * table[i];
     }
     idctBlock(block, pixels);
     for (let y = 0; y < 8; y += 1) {
      const rowBase = (by * 8 + y) * component.width + bx * 8;
      for (let x = 0; x < 8; x += 1) {
       component.blocks[rowBase + x] = pixels[y * 8 + x] + 128;
      }
     }
    }
   }
  }
  const out = new Uint8Array(frameWidth * frameHeight * 4);
  const planes = components.map((component) => ({
   component,
   scaleX: (component.h * 8) / (8 * hMax),
   scaleY: (component.v * 8) / (8 * vMax),
  }));
  const isRgb = components.length === 3 && components[0].id === 82 &&
   components[1].id === 71 && components[2].id === 66;
  const clampByte = (value) => Math.max(0, Math.min(255, Math.round(value)));
  for (let y = 0; y < frameHeight; y += 1) {
   for (let x = 0; x < frameWidth; x += 1) {
    const values = planes.map((plane) => samplePlane(plane.component,
     (x + 0.5) * plane.scaleX - 0.5, (y + 0.5) * plane.scaleY - 0.5));
    const dst = (y * frameWidth + x) * 4;
    if (values.length === 1) {
     const grey = clampByte(values[0]);
     out[dst] = out[dst + 1] = out[dst + 2] = grey;
     out[dst + 3] = 255;
    } else if (values.length === 2) {
     const grey = clampByte(values[0]);
     out[dst] = out[dst + 1] = out[dst + 2] = grey;
     out[dst + 3] = clampByte(values[1]);
    } else if (isRgb) {
     out[dst] = clampByte(values[0]);
     out[dst + 1] = clampByte(values[1]);
     out[dst + 2] = clampByte(values[2]);
     out[dst + 3] = 255;
    } else {
     const Y = values[0], Cb = values[1] - 128, Cr = values[2] - 128;
     let r = Y + 1.402 * Cr;
     let g = Y - 0.344136 * Cb - 0.714136 * Cr;
     let b = Y + 1.772 * Cb;
     if (values.length === 4) {
      // Adobe YCCK (transform 2) stores inverted K; plain CMYK JPEGs store
      // inverted samples. Either way the fourth sample scales the result.
      if (adobeTransform === 2) {
       const k = values[3] / 255;
       r *= k; g *= k; b *= k;
      } else {
       const k = values[3] / 255;
       r = values[0] * k; g = values[1] * k; b = values[2] * k;
      }
     }
     out[dst] = clampByte(r);
     out[dst + 1] = clampByte(g);
     out[dst + 2] = clampByte(b);
     out[dst + 3] = 255;
    }
   }
  }
  return { format: 'jpeg', width: frameWidth, height: frameHeight, data: out,
   progressive };
 }

 // ---------------------------------------------------------------- JPEG encode
 // Standard Annex K tables, quality-scaled. Baseline, Huffman, 4:2:0.
 const LUMA_Q = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
 ];
 const CHROMA_Q = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
 ];
 const DC_LUMA_COUNTS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
 const DC_LUMA_SYMBOLS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
 const DC_CHROMA_COUNTS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
 const DC_CHROMA_SYMBOLS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
 const AC_LUMA_COUNTS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
 const AC_LUMA_SYMBOLS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
 ];
 const AC_CHROMA_COUNTS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
 const AC_CHROMA_SYMBOLS = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
 ];
 const DC_LUMA_TABLE = buildHuffman(DC_LUMA_COUNTS, DC_LUMA_SYMBOLS);
 const DC_CHROMA_TABLE = buildHuffman(DC_CHROMA_COUNTS, DC_CHROMA_SYMBOLS);
 const AC_LUMA_TABLE = buildHuffman(AC_LUMA_COUNTS, AC_LUMA_SYMBOLS);
 const AC_CHROMA_TABLE = buildHuffman(AC_CHROMA_COUNTS, AC_CHROMA_SYMBOLS);
 function scaledQuant(base, quality) {
  const q = Math.max(1, Math.min(100, Math.round(Number.isFinite(quality) ? quality : 72)));
  const scale = q < 50 ? 5000 / q : 200 - q * 2;
  const out = new Int32Array(64);
  for (let i = 0; i < 64; i += 1) out[i] = Math.max(1, Math.min(255, Math.floor((base[i] * scale + 50) / 100)));
  return out;
 }
 function forwardDct(block, out) {
  const temp = new Float64Array(64);
  // Rows first (x spatial, u frequency), then columns (y spatial, v
  // frequency). COS is indexed [spatial * 8 + frequency] in both passes.
  for (let y = 0; y < 8; y += 1) {
   for (let u = 0; u < 8; u += 1) {
    let sum = 0;
    for (let x = 0; x < 8; x += 1) sum += block[y * 8 + x] * COS[x * 8 + u];
    temp[y * 8 + u] = sum * 0.5;
   }
  }
  for (let u = 0; u < 8; u += 1) {
   for (let v = 0; v < 8; v += 1) {
    let sum = 0;
    for (let y = 0; y < 8; y += 1) sum += temp[y * 8 + u] * COS[y * 8 + v];
    out[v * 8 + u] = sum * 0.5;
   }
  }
 }
 function category(value) {
  let magnitude = Math.abs(value), bits = 0;
  while (magnitude) { magnitude >>= 1; bits += 1; }
  return bits;
 }
 function createBitWriter() {
  return { out: [], buffer: 0, count: 0 };
 }
 function writeBits(writer, value, count) {
  for (let i = count - 1; i >= 0; i -= 1) {
   writer.buffer = (writer.buffer << 1) | ((value >> i) & 1);
   writer.count += 1;
   if (writer.count === 8) {
    writer.out.push(writer.buffer & 0xff);
    if ((writer.buffer & 0xff) === 0xff) writer.out.push(0);
    writer.buffer = 0; writer.count = 0;
   }
  }
 }
 function writeSymbol(writer, table, symbol) {
  writeBits(writer, table.codes[symbol], table.sizes[symbol]);
 }
 function flushBits(writer) {
  if (writer.count > 0) {
   writeBits(writer, (1 << (8 - writer.count)) - 1, 8 - writer.count);
  }
 }
 function encodeBlock(writer, block, quant, prior, dcTable, acTable) {
  const coefficients = new Float64Array(64);
  forwardDct(block, coefficients);
  const values = new Int32Array(64);
  for (let i = 0; i < 64; i += 1) values[i] = Math.round(coefficients[i] / quant[i]);
  const diff = values[0] - prior.value;
  const dcSize = category(diff);
  writeSymbol(writer, dcTable, dcSize);
  if (dcSize) writeBits(writer, diff < 0 ? diff - 1 : diff, dcSize);
  prior.value = values[0];
  let run = 0;
  for (let k = 1; k < 64; k += 1) {
   const value = values[ZIGZAG[k]];
   if (value === 0) { run += 1; continue; }
   while (run > 15) { writeSymbol(writer, acTable, 0xf0); run -= 16; }
   const size = category(value);
   writeSymbol(writer, acTable, (run << 4) | size);
   writeBits(writer, value < 0 ? value - 1 : value, size);
   run = 0;
  }
  if (run > 0) writeSymbol(writer, acTable, 0x00);
 }
 function marker(out, code) { out.push(0xff, code); }
 function segment(out, code, payload) {
  marker(out, code);
  const length = payload.length + 2;
  out.push((length >> 8) & 0xff, length & 0xff);
  for (const byte of payload) out.push(byte);
 }
 function encodeJpeg(image, opts) {
  const given = opts || {};
  const { width, height, data } = image;
  const lumaQ = scaledQuant(LUMA_Q, given.quality);
  const chromaQ = scaledQuant(CHROMA_Q, given.quality);
  const out = [];
  marker(out, 0xd8);
  // JFIF APP0
  segment(out, 0xe0, [0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  // DQT entries are stored in zigzag order; the tables above are row-major.
  const zig = (table) => { const list = []; for (let i = 0; i < 64; i += 1) list.push(table[ZIGZAG[i]]); return list; };
  segment(out, 0xdb, [0x00, ...zig(lumaQ)]);
  segment(out, 0xdb, [0x01, ...zig(chromaQ)]);
  segment(out, 0xc0, [8, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff,
   3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  segment(out, 0xc4, [0x00, ...DC_LUMA_COUNTS, ...DC_LUMA_SYMBOLS]);
  segment(out, 0xc4, [0x10, ...AC_LUMA_COUNTS, ...AC_LUMA_SYMBOLS]);
  segment(out, 0xc4, [0x01, ...DC_CHROMA_COUNTS, ...DC_CHROMA_SYMBOLS]);
  segment(out, 0xc4, [0x11, ...AC_CHROMA_COUNTS, ...AC_CHROMA_SYMBOLS]);
  segment(out, 0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);
  const writer = createBitWriter();
  const yBlock = new Float64Array(64);
  const cbBlock = new Float64Array(64);
  const crBlock = new Float64Array(64);
  const yPrior = { value: 0 }, cbPrior = { value: 0 }, crPrior = { value: 0 };
  const mcusX = Math.ceil(width / 16), mcusY = Math.ceil(height / 16);
  const sample = (x, y, channel) => {
   const cx = Math.min(width - 1, Math.max(0, x));
   const cy = Math.min(height - 1, Math.max(0, y));
   const at = (cy * width + cx) * 4;
   return data[at + channel];
  };
  for (let my = 0; my < mcusY; my += 1) {
   for (let mx = 0; mx < mcusX; mx += 1) {
    for (let by = 0; by < 2; by += 1) {
     for (let bx = 0; bx < 2; bx += 1) {
      for (let y = 0; y < 8; y += 1) {
       for (let x = 0; x < 8; x += 1) {
        const px = mx * 16 + bx * 8 + x, py = my * 16 + by * 8 + y;
        const r = sample(px, py, 0), g = sample(px, py, 1), b = sample(px, py, 2);
        yBlock[y * 8 + x] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
       }
      }
      encodeBlock(writer, yBlock, lumaQ, yPrior, DC_LUMA_TABLE, AC_LUMA_TABLE);
     }
    }
    // Chroma: one 8x8 block per MCU, averaged over the 2x2 luma samples.
    for (let y = 0; y < 8; y += 1) {
     for (let x = 0; x < 8; x += 1) {
      let sumCb = 0, sumCr = 0;
      for (let dy = 0; dy < 2; dy += 1) {
       for (let dx = 0; dx < 2; dx += 1) {
        const px = mx * 16 + x * 2 + dx, py = my * 16 + y * 2 + dy;
        const r = sample(px, py, 0), g = sample(px, py, 1), b = sample(px, py, 2);
        sumCb += -0.168736 * r - 0.331264 * g + 0.5 * b;
        sumCr += 0.5 * r - 0.418688 * g - 0.081312 * b;
       }
      }
      cbBlock[y * 8 + x] = sumCb / 4;
      crBlock[y * 8 + x] = sumCr / 4;
     }
    }
    encodeBlock(writer, cbBlock, chromaQ, cbPrior, DC_CHROMA_TABLE, AC_CHROMA_TABLE);
    encodeBlock(writer, crBlock, chromaQ, crPrior, DC_CHROMA_TABLE, AC_CHROMA_TABLE);
   }
  }
  flushBits(writer);
  out.push(...writer.out);
  marker(out, 0xd9);
  return new Uint8Array(out);
 }

 // ---------------------------------------------------------------- resize
 // Area-average (box) downscale in premultiplied alpha, so edges of a
 // transparent PNG do not darken and a photo downscale does not alias.
 function resize(image, targetWidth, targetHeight) {
  const { width, height, data } = image;
  const outWidth = Math.max(1, Math.round(targetWidth));
  const outHeight = Math.max(1, Math.round(targetHeight || (height * outWidth) / width));
  const out = new Uint8Array(outWidth * outHeight * 4);
  const xRatio = width / outWidth;
  const yRatio = height / outHeight;
  for (let oy = 0; oy < outHeight; oy += 1) {
   const sy0 = oy * yRatio, sy1 = Math.min(height, sy0 + yRatio);
   const y0 = Math.floor(sy0), y1 = Math.max(y0 + 1, Math.ceil(sy1));
   for (let ox = 0; ox < outWidth; ox += 1) {
    const sx0 = ox * xRatio, sx1 = Math.min(width, sx0 + xRatio);
    const x0 = Math.floor(sx0), x1 = Math.max(x0 + 1, Math.ceil(sx1));
    let r = 0, g = 0, b = 0, a = 0, weight = 0;
    for (let sy = y0; sy < y1; sy += 1) {
     const coverY = Math.min(sy1, sy + 1) - Math.max(sy0, sy);
     if (coverY <= 0) continue;
     for (let sx = x0; sx < x1; sx += 1) {
      const coverX = Math.min(sx1, sx + 1) - Math.max(sx0, sx);
      if (coverX <= 0) continue;
      const w = coverX * coverY;
      const at = (sy * width + sx) * 4;
      const alpha = data[at + 3] / 255;
      r += data[at] * alpha * w;
      g += data[at + 1] * alpha * w;
      b += data[at + 2] * alpha * w;
      a += data[at + 3] * w;
      weight += w;
     }
    }
    const dst = (oy * outWidth + ox) * 4;
    if (!weight) { out[dst + 3] = 0; continue; }
    const alphaOut = a / weight;
    const alphaNorm = alphaOut / 255;
    out[dst] = alphaNorm > 0 ? Math.max(0, Math.min(255, Math.round(r / weight / alphaNorm))) : 0;
    out[dst + 1] = alphaNorm > 0 ? Math.max(0, Math.min(255, Math.round(g / weight / alphaNorm))) : 0;
    out[dst + 2] = alphaNorm > 0 ? Math.min(255, Math.round(b / weight / alphaNorm)) : 0;
    out[dst + 3] = Math.max(0, Math.min(255, Math.round(alphaOut)));
   }
  }
  return { format: image.format, width: outWidth, height: outHeight, data: out };
 }
 function hasAlpha(image) {
  if (!image || !image.data) return false;
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] !== 255) return true;
  return false;
 }

 // ---------------------------------------------------------------- public
 async function decode(bytes) {
  if (!bytes || !bytes.length) return { error: 'empty' };
  const decoded = await decodeRaw(bytes);
  if (decoded.error) return decoded;
  // Round 17: EXIF orientation is applied to the pixels here, once, so every
  // variant produced from this decode is upright and no tag has to survive.
  const meta = exifModule ? exifModule.describe(bytes) : null;
  const orientation = meta && meta.orientation ? meta.orientation : 1;
  if (orientation === 1) return { ...decoded, orientation: 1 };
  const turned = exifModule.orient(decoded, orientation);
  return { ...turned, format: decoded.format, orientation,
   sourceWidth: decoded.width, sourceHeight: decoded.height };
 }
 async function decodeRaw(bytes) {
  if (isPng(bytes)) return await decodePng(bytes);
  if (isJpeg(bytes)) return decodeJpeg(bytes);
  if (webpModule && webpModule.isWebP(bytes)) return webpModule.decode(bytes);
  return { error: 'unsupported-format', reason: 'unknown-container' };
 }
 // describe(bytes) -> {contentType, width, height, format} or null. Header
 // only: this is the check that a stored variant really is the image it
 // claims to be, at the size its URL promises.
 function describe(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (isPng(bytes)) {
   const header = pngHeader(bytes);
   if (!header) return null;
   return { format: 'png', contentType: 'image/png', width: header.width, height: header.height };
  }
  if (isJpeg(bytes)) {
   const header = jpegHeader(bytes);
   if (!header) return null;
   return { format: 'jpeg', contentType: 'image/jpeg', width: header.width, height: header.height };
  }
  if (webpModule && webpModule.isWebP(bytes)) {
   const described = webpModule.describe(bytes);
   if (!described) return null;
   return { format: 'webp', contentType: 'image/webp',
    width: described.width, height: described.height };
  }
  return null;
 }
 function outputTypeFor(image, wanted) {
  if (wanted === 'image/png' || wanted === 'image/jpeg') return wanted;
  // Keep the container the owner supplied: a photo (JPEG) stays JPEG so a
  // 1280px variant is tens of kilobytes, and a PNG stays PNG so a logo's
  // sharp edges and alpha survive. A PNG that is really a photo is the
  // owner's choice to keep lossless. WebP has no encoder here, so a WebP
  // photo becomes JPEG variants and a WebP with alpha becomes PNG, which
  // is the only way to keep the transparency.
  if (image.format === 'png') return 'image/png';
  if (image.format === 'webp' && hasAlpha(image)) return 'image/png';
  return 'image/jpeg';
 }
 // resizeTo(bytes, width, {format, quality}) -> {ok, bytes, contentType,
 // width, height, source:{width, height, format}} | {error}
 // resizeDecoded(source, width, opts): resizeTo for an already-decoded
 // image, so producing three variants decodes the upload once, not 4 times.
 async function resizeDecoded(source, targetWidth, opts) {
  const given = opts || {};
  const wanted = Math.max(16, Math.round(targetWidth));
  const outHeight = Math.max(1, Math.round((source.height * wanted) / source.width));
  const contentType = outputTypeFor(source, given.contentType || given.format);
  // Never upscale: a 480px original has no 1280px variant to give.
  const width = Math.min(wanted, source.width);
  const height = Math.min(outHeight, source.height);
  const resized = (width === source.width && height === source.height) ? source : resize(source, width, height);
  const encoded = contentType === 'image/png'
   ? await encodePng(resized)
   : encodeJpeg(resized, { quality: given.quality });
  return {
   ok: true, bytes: encoded, contentType, width: resized.width, height: resized.height,
   source: { width: source.width, height: source.height, format: source.format },
  };
 }
 async function resizeTo(bytes, targetWidth, opts) {
  const source = await decode(bytes);
  if (source.error) return { error: source.error, reason: source.reason };
  return resizeDecoded(source, targetWidth, opts);
 }

 const api = {
  decode, describe, resize, resizeTo, resizeDecoded, encodePng, encodeJpeg, hasAlpha,
  isPng, isJpeg, isWebP: webpModule ? webpModule.isWebP : () => false,
  pngHeader, jpegHeader, MAX_PIXELS,
 };
 if (isNode) module.exports = api;
 root.MenuPlatformImage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
