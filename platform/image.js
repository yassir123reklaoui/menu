// Image decoding, resizing and re-encoding — pure JavaScript, no native
// library, no network, no canvas. Round 15.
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
// Supported input: PNG (bit depth 8, colour types 0/2/4/6, no interlace) and
// baseline JPEG (8-bit, Huffman, 4:4:4 / 4:2:2 / 4:2:0, restart markers).
// Anything else (WebP, progressive JPEG, 16-bit PNG, palette PNG) returns
// {error: 'unsupported-format'} and the caller keeps its old behaviour, so a
// format this module cannot decode is never silently served as a "resized"
// variant.
//
// zlib work goes through CompressionStream/DecompressionStream (Workers and
// Node 18+ both have them) with a node:zlib fallback, so the same code runs in
// the Worker and under `node --test` with no flags.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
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
  if (header.bitDepth !== 8) return { error: 'unsupported-format', reason: 'png-bit-depth-' + header.bitDepth };
  if (header.interlace !== 0) return { error: 'unsupported-format', reason: 'png-interlaced' };
  const channelsFor = { 0: 1, 2: 3, 4: 2, 6: 4 };
  const channels = channelsFor[header.colorType];
  if (!channels) return { error: 'unsupported-format', reason: 'png-color-type-' + header.colorType };
  const { width, height } = header;
  if (!width || !height || width * height > MAX_PIXELS) return { error: 'too-big' };
  const idat = concatBytes(pngChunks(bytes).filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data));
  if (!idat.length) return { error: 'bad-png' };
  let raw;
  try { raw = await inflate(idat); } catch (error) { return { error: 'bad-png', reason: 'inflate' }; }
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  let prior = new Uint8Array(stride);
  let at = 0;
  for (let y = 0; y < height; y += 1) {
   if (at + 1 + stride > raw.length) return { error: 'bad-png', reason: 'short-idat' };
   const filter = raw[at];
   at += 1;
   const line = raw.subarray(at, at + stride);
   at += stride;
   const row = new Uint8Array(stride);
   for (let x = 0; x < stride; x += 1) {
    const left = x >= channels ? row[x - channels] : 0;
    const up = prior[x];
    const upLeft = x >= channels ? prior[x - channels] : 0;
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
   const base = y * width * 4;
   for (let x = 0; x < width; x += 1) {
    const src = x * channels;
    const dst = base + x * 4;
    if (channels === 4) { out[dst] = row[src]; out[dst + 1] = row[src + 1]; out[dst + 2] = row[src + 2]; out[dst + 3] = row[src + 3]; }
    else if (channels === 3) { out[dst] = row[src]; out[dst + 1] = row[src + 1]; out[dst + 2] = row[src + 2]; out[dst + 3] = 255; }
    else if (channels === 2) { out[dst] = out[dst + 1] = out[dst + 2] = row[src]; out[dst + 3] = row[src + 1]; }
    else { out[dst] = out[dst + 1] = out[dst + 2] = row[src]; out[dst + 3] = 255; }
   }
   prior = row;
  }
  return { format: 'png', width, height, data: out };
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
 // Fast path: a 9-bit lookup of (length, symbol) pairs, then bit-by-bit.
 function huffmanDecoder(counts, symbols) {
  const { codes, sizes } = buildHuffman(counts, symbols);
  return { codes, sizes };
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
  let code = 0;
  for (let length = 1; length <= 16; length += 1) {
   code = (code << 1) | readBit(reader);
   for (let symbol = 0; symbol < 256; symbol += 1) {
    if (table.sizes[symbol] === length && table.codes[symbol] === code) return symbol;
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
 function decodeJpeg(bytes) {
  const header = jpegHeader(bytes);
  if (!header) return { error: 'bad-jpeg' };
  if (header.progressive) return { error: 'unsupported-format', reason: 'jpeg-progressive' };
  if (header.precision !== 8) return { error: 'unsupported-format', reason: 'jpeg-precision-' + header.precision };
  const { width, height } = header;
  if (!width || !height || width * height > MAX_PIXELS) return { error: 'too-big' };
  const quant = {};
  const huffman = { dc: {}, ac: {} };
  const components = [];
  let restartInterval = 0;
  let frameWidth = width, frameHeight = height;
  let at = 2;
  let scanStart = -1;
  let scanComponents = null;
  while (at + 4 <= bytes.length) {
   if (bytes[at] !== 0xff) { at += 1; continue; }
   let marker = bytes[at + 1];
   while (marker === 0xff) { at += 1; marker = bytes[at + 1]; }
   if (marker === 0xd8 || marker === 0x01) { at += 2; continue; }
   if (marker === 0xd9) break;
   const length = (bytes[at + 2] << 8) | bytes[at + 3];
   const start = at + 4;
   if (marker === 0xdb) {
    let p = start;
    while (p < start + length - 2) {
     const pq = bytes[p] >> 4, tq = bytes[p] & 15;
     p += 1;
     const table = new Float64Array(64);
     for (let i = 0; i < 64; i += 1) {
      table[ZIGZAG[i]] = pq ? (bytes[p] << 8) | bytes[p + 1] : bytes[p];
      p += pq ? 2 : 1;
     }
     quant[tq] = table;
    }
   } else if (marker === 0xc4) {
    let p = start;
    while (p < start + length - 2) {
     const tc = bytes[p] >> 4, th = bytes[p] & 15;
     p += 1;
     const counts = new Array(16);
     let total = 0;
     for (let i = 0; i < 16; i += 1) { counts[i] = bytes[p + i]; total += counts[i]; }
     p += 16;
     const symbols = new Array(total);
     for (let i = 0; i < total; i += 1) symbols[i] = bytes[p + i];
     p += total;
     const key = (tc === 0 ? 'dc' : 'ac');
     huffman[key][th] = huffmanDecoder(counts, symbols);
    }
   } else if (marker === 0xdd) {
    restartInterval = (bytes[start] << 8) | bytes[start + 1];
   } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
    frameHeight = (bytes[start + 1] << 8) | bytes[start + 2];
    frameWidth = (bytes[start + 3] << 8) | bytes[start + 4];
    const count = bytes[start + 5];
    for (let i = 0; i < count; i += 1) {
     const base = start + 6 + i * 3;
     components.push({ id: bytes[base], h: bytes[base + 1] >> 4, v: bytes[base + 1] & 15, tq: bytes[base + 2],
      dc: 0, blocks: null, width: 0, height: 0 });
    }
   } else if (marker === 0xda) {
    const count = bytes[start];
    scanComponents = [];
    for (let i = 0; i < count; i += 1) {
     const base = start + 1 + i * 2;
     const id = bytes[base];
     const tables = bytes[base + 1];
     const component = components.find((entry) => entry.id === id);
     if (!component) return { error: 'bad-jpeg' };
     component.dcTable = huffman.dc[tables >> 4];
     component.acTable = huffman.ac[tables & 15];
     scanComponents.push(component);
    }
    scanStart = at + 2 + length;
    break;
   }
   at += 2 + length;
  }
  if (!scanComponents || scanStart < 0) return { error: 'bad-jpeg' };
  const hMax = Math.max(...components.map((c) => c.h));
  const vMax = Math.max(...components.map((c) => c.v));
  const mcuWidth = 8 * hMax, mcuHeight = 8 * vMax;
  const mcusX = Math.ceil(frameWidth / mcuWidth), mcusY = Math.ceil(frameHeight / mcuHeight);
  for (const component of components) {
   component.width = mcusX * component.h * 8;
   component.height = mcusY * component.v * 8;
   component.blocks = new Float64Array(component.width * component.height);
   component.quant = quant[component.tq] || quant[0];
  }
  const reader = createBitReader(bytes, scanStart);
  const block = new Float64Array(64);
  const pixels = new Float64Array(64);
  let predicted = components.map(() => 0);
  let mcuIndex = 0;
  const decodeBlock = (component, index) => {
   const dcTable = component.dcTable, acTable = component.acTable;
   block.fill(0);
   const dcLength = decodeHuffman(reader, dcTable);
   if (dcLength < 0) return false;
   const dcValue = dcLength ? extend(readBits(reader, dcLength), dcLength) : 0;
   predicted[index] += dcValue;
   block[0] = predicted[index] * component.quant[0];
   for (let k = 1; k < 64; k += 1) {
    const symbol = decodeHuffman(reader, acTable);
    if (symbol < 0) return false;
    if (symbol === 0) break;
    const run = symbol >> 4, size = symbol & 15;
    if (size === 0) { if (run === 15) { k += 15; continue; } break; }
    k += run;
    if (k > 63) break;
    block[ZIGZAG[k]] = extend(readBits(reader, size), size) * component.quant[ZIGZAG[k]];
   }
   idctBlock(block, pixels);
   return true;
  };
  // MCU walk: every component's h*v blocks per MCU, in scan order.
  for (let my = 0; my < mcusY; my += 1) {
   for (let mx = 0; mx < mcusX; mx += 1) {
    if (restartInterval && mcuIndex && mcuIndex % restartInterval === 0) {
     reader.bit = 0;
     while (reader.at < bytes.length && !(bytes[reader.at] === 0xff && bytes[reader.at + 1] >= 0xd0 && bytes[reader.at + 1] <= 0xd7)) reader.at += 1;
     reader.at += 2;
     predicted = components.map(() => 0);
    }
    mcuIndex += 1;
    for (let ci = 0; ci < scanComponents.length; ci += 1) {
     const component = scanComponents[ci];
     for (let by = 0; by < component.v; by += 1) {
      for (let bx = 0; bx < component.h; bx += 1) {
       if (!decodeBlock(component, ci)) return { error: 'bad-jpeg', reason: 'truncated-scan',
        debug: { mcu: mcuIndex, ci, at: reader.at, bit: reader.bit, blocks: (component.blocks || []).length } };
       const blockX = (mx * component.h + bx) * 8;
       const blockY = (my * component.v + by) * 8;
       for (let y = 0; y < 8; y += 1) {
        const rowBase = (blockY + y) * component.width + blockX;
        for (let x = 0; x < 8; x += 1) {
         component.blocks[rowBase + x] = pixels[y * 8 + x] + 128;
        }
       }
      }
     }
    }
   }
  }
  // Upsample each component to the frame size and convert to RGBA.
  const out = new Uint8Array(frameWidth * frameHeight * 4);
  const planes = components.map((component) => ({
   component,
   scaleX: (component.h * 8) / mcuWidth,
   scaleY: (component.v * 8) / mcuHeight,
  }));
  for (let y = 0; y < frameHeight; y += 1) {
   for (let x = 0; x < frameWidth; x += 1) {
    const values = [];
    for (const plane of planes) {
     const component = plane.component;
     values.push(samplePlane(component, (x + 0.5) * plane.scaleX - 0.5, (y + 0.5) * plane.scaleY - 0.5));
    }
    const dst = (y * frameWidth + x) * 4;
    if (values.length === 1) {
     const grey = Math.max(0, Math.min(255, Math.round(values[0])));
     out[dst] = out[dst + 1] = out[dst + 2] = grey; out[dst + 3] = 255;
    } else {
     const Y = values[0], Cb = values[1] - 128, Cr = values[2] - 128;
     out[dst] = Math.max(0, Math.min(255, Math.round(Y + 1.402 * Cr)));
     out[dst + 1] = Math.max(0, Math.min(255, Math.round(Y - 0.344136 * Cb - 0.714136 * Cr)));
     out[dst + 2] = Math.max(0, Math.min(255, Math.round(Y + 1.772 * Cb)));
     out[dst + 3] = 255;
    }
   }
  }
  return { format: 'jpeg', width: frameWidth, height: frameHeight, data: out };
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
  if (isPng(bytes)) return await decodePng(bytes);
  if (isJpeg(bytes)) return decodeJpeg(bytes);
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
  return null;
 }
 function outputTypeFor(image, wanted) {
  if (wanted === 'image/png' || wanted === 'image/jpeg') return wanted;
  // Keep the container the owner supplied: a photo (JPEG) stays JPEG so a
  // 1280px variant is tens of kilobytes, and a PNG stays PNG so a logo's
  // sharp edges and alpha survive. A PNG that is really a photo is the
  // owner's choice to keep lossless.
  return image.format === 'png' ? 'image/png' : 'image/jpeg';
 }
 // resizeTo(bytes, width, {format, quality}) -> {ok, bytes, contentType,
 // width, height, source:{width, height, format}} | {error}
 async function resizeTo(bytes, targetWidth, opts) {
  const given = opts || {};
  const source = await decode(bytes);
  if (source.error) return { error: source.error, reason: source.reason };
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

 const api = {
  decode, describe, resize, resizeTo, encodePng, encodeJpeg, hasAlpha,
  isPng, isJpeg, pngHeader, jpegHeader, MAX_PIXELS,
 };
 if (isNode) module.exports = api;
 root.MenuPlatformImage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
