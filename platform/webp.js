// WebP decoding — pure JavaScript, no native library, no canvas. Round 16.
//
// platform/image.js delegates WebP here so the upload pipeline can really
// resize every container it accepts instead of storing copies:
//
//   decode(bytes)   -> {format:'webp', codec:'vp8'|'vp8l', width, height,
//                       data /* RGBA */, alpha} | {error, reason}
//   describe(bytes) -> {format:'webp', contentType:'image/webp', width,
//                       height, codec} | null   (header only)
//   isWebP(bytes)   -> boolean
//
// Covered: VP8L lossless (all four transforms, meta prefix codes, LZ77,
// colour cache), VP8 lossy key frames (segmentation, token partitions,
// B_PRED sub-block modes, simple and normal loop filters), the extended
// VP8X container, ALPH alpha (raw filtered or VP8L-coded), and animated
// files (the first frame, composited on the canvas — a menu photo is a
// still, so later frames are not decoded). Chroma is upsampled bilinearly
// rather than with libwebp's "fancy" upsampling; that is a presentation
// choice the VP8 spec allows, and it is the only deliberate deviation.
// Anything malformed or outside that set returns {error} — never a guess.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const MAX_PIXELS = 40 * 1000 * 1000;

 function fail(reason) { return { error: 'bad-webp', reason }; }
 function unsupported(reason) { return { error: 'unsupported-format', reason }; }
 function ascii(bytes, at, length) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[at + i]);
  return out;
 }
 function u24le(bytes, at) { return bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16); }
 function u32le(bytes, at) {
  return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
 }
 function isWebP(bytes) {
  return !!bytes && bytes.length >= 12 &&
   ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP';
 }
 // RIFF chunks as {type, data} views. A chunk that runs past the end of the
 // file is truncated input, reported as such rather than read short.
 function riffChunks(bytes) {
  const chunks = [];
  let at = 12;
  while (at + 8 <= bytes.length) {
   const type = ascii(bytes, at, 4);
   const size = u32le(bytes, at + 4);
   if (at + 8 + size > bytes.length) return { error: 'bad-webp', reason: 'truncated-chunk-' + type };
   chunks.push({ type, data: bytes.subarray(at + 8, at + 8 + size) });
   at += 8 + size + (size & 1);
  }
  return { chunks };
 }
 function subChunks(data, start) {
  const chunks = [];
  let at = start;
  while (at + 8 <= data.length) {
   const type = ascii(data, at, 4);
   const size = u32le(data, at + 4);
   if (at + 8 + size > data.length) return { error: 'bad-webp', reason: 'truncated-subchunk-' + type };
   chunks.push({ type, data: data.subarray(at + 8, at + 8 + size) });
   at += 8 + size + (size & 1);
  }
  return { chunks };
 }

 // ------------------------------------------------------------- VP8L bits
 // LSB-first bit reader with a small buffer, so Huffman codes can be peeked
 // (and looked up) without consuming them first.
 function vp8lReader(bytes, at) {
  return { bytes, at: at || 0, start: at || 0, buffer: 0, bits: 0, consumed: 0 };
 }
 function vp8lFill(reader, want) {
  while (reader.bits < want) {
   if (reader.at >= reader.bytes.length) return;
   reader.buffer |= reader.bytes[reader.at] << reader.bits;
   reader.at += 1;
   reader.bits += 8;
  }
 }
 function vp8lRead(reader, count) {
  if (!count) return 0;
  vp8lFill(reader, count);
  const value = reader.buffer & ((1 << count) - 1);
  reader.buffer >>>= count;
  reader.bits -= count;
  reader.consumed += count;
  return value;
 }
 function vp8lPeek(reader, count) {
  vp8lFill(reader, count);
  return reader.buffer & ((1 << count) - 1);
 }

 // Canonical prefix code with a 9-bit primary lookup. Code bits arrive
 // most-significant first while the reader is LSB-first, so lookup keys are
 // the bit-reversal of each code. A code with a single symbol consumes no
 // bits at all (the spec marks that leaf with length 1 regardless).
 const HUFF_LOOKUP_BITS = 9;
 function reverseBits(value, count) {
  let out = 0;
  for (let i = 0; i < count; i += 1) { out = (out << 1) | ((value >> i) & 1); }
  return out;
 }
 function buildHuffman(lengths) {
  const counts = new Int32Array(16);
  let symbols = 0, single = -1, maxLength = 0;
  for (let i = 0; i < lengths.length; i += 1) {
   if (lengths[i]) { counts[lengths[i]] += 1; symbols += 1; single = i; maxLength = Math.max(maxLength, lengths[i]); }
  }
  if (symbols === 0) return { single: 0, lookup: null, counts, maxLength: 0, sorted: [] };
  if (symbols === 1) return { single, lookup: null, counts, maxLength: 0, sorted: [single] };
  // A usable code is a full tree: sum of 2^-length is exactly 1.
  let space = 0;
  for (let len = 1; len <= 15; len += 1) space += counts[len] << (15 - len);
  if (space !== (1 << 15)) return null;
  const offsets = new Int32Array(16);
  for (let len = 1; len < 15; len += 1) offsets[len + 1] = offsets[len] + counts[len];
  const sorted = new Int32Array(symbols);
  const next = Int32Array.from(offsets);
  for (let i = 0; i < lengths.length; i += 1) {
   if (lengths[i]) { sorted[next[lengths[i]]] = i; next[lengths[i]] += 1; }
  }
  const lookup = new Int32Array(1 << HUFF_LOOKUP_BITS).fill(-1);
  let code = 0, index = 0;
  for (let len = 1; len <= 15; len += 1) {
   for (let i = 0; i < counts[len]; i += 1) {
    const symbol = sorted[index];
    index += 1;
    if (len <= HUFF_LOOKUP_BITS) {
     const base = reverseBits(code, len);
     const step = 1 << len;
     for (let key = base; key < lookup.length; key += step) {
      lookup[key] = (symbol << 5) | len;
     }
    }
    code += 1;
   }
   code <<= 1;
  }
  // Canonical bounds for codes longer than the lookup.
  const minCode = new Int32Array(16), maxCode = new Int32Array(16), valPtr = new Int32Array(16);
  code = 0; index = 0;
  for (let len = 1; len <= 15; len += 1) {
   valPtr[len] = index;
   minCode[len] = code;
   index += counts[len];
   code += counts[len];
   maxCode[len] = counts[len] ? code - 1 : -1;
   code <<= 1;
  }
  return { single: -1, lookup, counts, maxLength, sorted, minCode, maxCode, valPtr };
 }
 function readSymbol(reader, table) {
  if (!table) return -1;
  if (table.single >= 0) return table.single;
  const entry = table.lookup[vp8lPeek(reader, HUFF_LOOKUP_BITS)];
  if (entry >= 0) {
   vp8lRead(reader, entry & 31);
   return entry >> 5;
  }
  let code = 0;
  for (let len = 1; len <= 15; len += 1) {
   code = (code << 1) | vp8lRead(reader, 1);
   if (table.counts[len] && code <= table.maxCode[len]) {
    return table.sorted[table.valPtr[len] + code - table.minCode[len]];
   }
  }
  return -1;
 }
 const CODE_LENGTH_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
 // One prefix code from the stream (simple or normal form).
 function readHuffmanCode(reader, alphabetSize) {
  const lengths = new Int32Array(alphabetSize);
  if (vp8lRead(reader, 1)) {
   const numSymbols = vp8lRead(reader, 1) + 1;
   const first8 = vp8lRead(reader, 1);
   const symbol0 = vp8lRead(reader, first8 ? 8 : 1);
   if (symbol0 >= alphabetSize) return null;
   lengths[symbol0] = 1;
   if (numSymbols === 2) {
    const symbol1 = vp8lRead(reader, 8);
    if (symbol1 >= alphabetSize) return null;
    lengths[symbol1] = 1;
   }
   return buildHuffman(lengths);
  }
  const numCodeLengths = 4 + vp8lRead(reader, 4);
  const codeLengthLengths = new Int32Array(19);
  for (let i = 0; i < numCodeLengths; i += 1) {
   codeLengthLengths[CODE_LENGTH_ORDER[i]] = vp8lRead(reader, 3);
  }
  const codeLengthTable = buildHuffman(codeLengthLengths);
  if (!codeLengthTable) return null;
  let maxSymbol = alphabetSize;
  if (vp8lRead(reader, 1)) {
   const lengthNbits = 2 + 2 * vp8lRead(reader, 3);
   maxSymbol = 2 + vp8lRead(reader, lengthNbits);
   if (maxSymbol > alphabetSize) return null;
  }
  let symbol = 0, previous = 8;
  while (symbol < maxSymbol) {
   const code = readSymbol(reader, codeLengthTable);
   if (code < 0) return null;
   if (code < 16) {
    lengths[symbol] = code;
    symbol += 1;
    if (code) previous = code;
   } else if (code === 16) {
    const repeat = 3 + vp8lRead(reader, 2);
    if (symbol + repeat > alphabetSize) return null;
    for (let i = 0; i < repeat; i += 1) { lengths[symbol] = previous; symbol += 1; }
   } else if (code === 17) {
    symbol += 3 + vp8lRead(reader, 3);
   } else {
    symbol += 11 + vp8lRead(reader, 7);
   }
   if (symbol > alphabetSize) return null;
  }
  return buildHuffman(lengths);
 }
 // LZ77 length/distance prefix value (spec section 5.2.2).
 function prefixValue(reader, code) {
  if (code < 4) return code + 1;
  const extraBits = (code - 2) >> 1;
  const offset = (2 + (code & 1)) << extraBits;
  return offset + vp8lRead(reader, extraBits) + 1;
 }
 const DISTANCE_MAP = [
  [0, 1], [1, 0], [1, 1], [-1, 1], [0, 2], [2, 0], [1, 2], [-1, 2], [2, 1], [-2, 1],
  [2, 2], [-2, 2], [0, 3], [3, 0], [1, 3], [-1, 3], [3, 1], [-3, 1], [2, 3], [-2, 3],
  [3, 2], [-3, 2], [0, 4], [4, 0], [1, 4], [-1, 4], [4, 1], [-4, 1], [3, 3], [-3, 3],
  [2, 4], [-2, 4], [4, 2], [-4, 2], [0, 5], [3, 4], [-3, 4], [4, 3], [-4, 3], [5, 0],
  [1, 5], [-1, 5], [5, 1], [-5, 1], [2, 5], [-2, 5], [5, 2], [-5, 2], [4, 4], [-4, 4],
  [3, 5], [-3, 5], [5, 3], [-5, 3], [0, 6], [6, 0], [1, 6], [-1, 6], [6, 1], [-6, 1],
  [2, 6], [-2, 6], [6, 2], [-6, 2], [4, 5], [-4, 5], [5, 4], [-5, 4], [3, 6], [-3, 6],
  [6, 3], [-6, 3], [0, 7], [7, 0], [1, 7], [-1, 7], [5, 5], [-5, 5], [7, 1], [-7, 1],
  [4, 6], [-4, 6], [6, 4], [-6, 4], [2, 7], [-2, 7], [7, 2], [-7, 2], [3, 7], [-3, 7],
  [7, 3], [-7, 3], [5, 6], [-5, 6], [6, 5], [-6, 5], [8, 0], [4, 7], [-4, 7], [7, 4],
  [-7, 4], [8, 1], [8, 2], [6, 6], [-6, 6], [8, 3], [5, 7], [-5, 7], [7, 5], [-7, 5],
  [8, 4], [6, 7], [-6, 7], [7, 6], [-7, 6], [8, 5], [7, 7], [-7, 7], [8, 6], [8, 7],
 ];
 // Entropy-coded image (spec section 5/6): colour-cache info, optional meta
 // prefix codes (main image only), prefix code groups, then literals / LZ77
 // copies / cache hits in scan-line order. Returns ARGB pixels.
 function decodeEntropyImage(reader, width, height, allowMeta) {
  if (!width || !height || width * height > MAX_PIXELS) return fail('vp8l-size');
  let cacheBits = 0;
  if (vp8lRead(reader, 1)) {
   cacheBits = vp8lRead(reader, 4);
   if (cacheBits < 1 || cacheBits > 11) return fail('vp8l-cache-bits');
  }
  const cacheSize = cacheBits ? (1 << cacheBits) : 0;
  let meta = null, groupCount = 1;
  if (allowMeta && vp8lRead(reader, 1)) {
   const prefixBits = vp8lRead(reader, 3) + 2;
   const entropyWidth = Math.ceil(width / (1 << prefixBits));
   const entropyHeight = Math.ceil(height / (1 << prefixBits));
   const entropy = decodeEntropyImage(reader, entropyWidth, entropyHeight, false);
   if (entropy.error) return entropy;
   meta = { prefixBits, width: entropyWidth, image: entropy.pixels };
   groupCount = 0;
   for (const pixel of meta.image) {
    groupCount = Math.max(groupCount, ((pixel >>> 8) & 0xffff) + 1);
   }
   if (!groupCount || groupCount > 4096) return fail('vp8l-meta-groups');
  }
  const groups = [];
  const alphabets = [256 + 24 + cacheSize, 256, 256, 256, 40];
  for (let g = 0; g < groupCount; g += 1) {
   const group = [];
   for (let i = 0; i < 5; i += 1) {
    const table = readHuffmanCode(reader, alphabets[i]);
    if (!table) return fail('vp8l-huffman');
    group.push(table);
   }
   groups.push(group);
  }
  const pixels = new Uint32Array(width * height);
  const cache = cacheBits ? new Uint32Array(cacheSize) : null;
  const cacheInsert = (pixel) => {
   if (cache) cache[(Math.imul(0x1e35a7bd, pixel) >>> (32 - cacheBits))] = pixel;
  };
  let pos = 0;
  const total = width * height;
  while (pos < total) {
   let group = groups[0];
   if (meta) {
    const x = pos % width, y = (pos / width) | 0;
    const tile = meta.image[(y >> meta.prefixBits) * meta.width + (x >> meta.prefixBits)];
    group = groups[(tile >>> 8) & 0xffff];
    if (!group) return fail('vp8l-meta-index');
   }
   const symbol = readSymbol(reader, group[0]);
   if (symbol < 0) return fail('vp8l-symbol');
   if (symbol < 256) {
    const red = readSymbol(reader, group[1]);
    const blue = readSymbol(reader, group[2]);
    const alpha = readSymbol(reader, group[3]);
    if (red < 0 || blue < 0 || alpha < 0) return fail('vp8l-symbol');
    const pixel = ((alpha << 24) | (red << 16) | (symbol << 8) | blue) >>> 0;
    pixels[pos] = pixel;
    pos += 1;
    cacheInsert(pixel);
   } else if (symbol < 256 + 24) {
    const length = prefixValue(reader, symbol - 256);
    const distanceSymbol = readSymbol(reader, group[4]);
    if (distanceSymbol < 0) return fail('vp8l-symbol');
    const distanceCode = prefixValue(reader, distanceSymbol);
    let distance;
    if (distanceCode <= 120) {
     const offset = DISTANCE_MAP[distanceCode - 1];
     distance = offset[0] + offset[1] * width;
     if (distance < 1) distance = 1;
    } else {
     distance = distanceCode - 120;
    }
    if (distance > pos || pos + length > total) return fail('vp8l-back-reference');
    for (let i = 0; i < length; i += 1) {
     const pixel = pixels[pos - distance];
     pixels[pos] = pixel;
     pos += 1;
     cacheInsert(pixel);
    }
   } else {
    const index = symbol - 256 - 24;
    if (!cache || index >= cacheSize) return fail('vp8l-cache-index');
    const pixel = cache[index];
    pixels[pos] = pixel;
    pos += 1;
    cacheInsert(pixel);
   }
   // Peeking pads with zeros at end of stream, so truncation is judged
   // by bits actually consumed, not by lookahead.
   if (reader.consumed > (reader.bytes.length - reader.start) * 8 + 32) {
    return fail('vp8l-truncated');
   }
  }
  return { pixels };
 }
 function argbChannels(pixel) {
  return [(pixel >>> 24) & 0xff, (pixel >>> 16) & 0xff, (pixel >>> 8) & 0xff, pixel & 0xff];
 }
 function packArgb(a, r, g, b) {
  return (((a & 0xff) << 24) | ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff)) >>> 0;
 }
 function average2(a, b) { return (a + b) >> 1; }
 function predictPixel(mode, left, top, topLeft, topRight) {
  const L = argbChannels(left), T = argbChannels(top);
  const TL = argbChannels(topLeft), TR = argbChannels(topRight);
  const out = [0, 0, 0, 0];
  for (let c = 0; c < 4; c += 1) {
   if (mode === 0) out[c] = c === 0 ? 255 : 0;
   else if (mode === 1) out[c] = L[c];
   else if (mode === 2) out[c] = T[c];
   else if (mode === 3) out[c] = TR[c];
   else if (mode === 4) out[c] = TL[c];
   else if (mode === 5) out[c] = average2(average2(L[c], TR[c]), T[c]);
   else if (mode === 6) out[c] = average2(L[c], TL[c]);
   else if (mode === 7) out[c] = average2(L[c], T[c]);
   else if (mode === 8) out[c] = average2(TL[c], T[c]);
   else if (mode === 9) out[c] = average2(T[c], TR[c]);
   else if (mode === 10) out[c] = average2(average2(L[c], TL[c]), average2(T[c], TR[c]));
   else if (mode === 12) out[c] = Math.max(0, Math.min(255, L[c] + T[c] - TL[c]));
   else if (mode === 13) {
    const avg = average2(L[c], T[c]);
    out[c] = Math.max(0, Math.min(255, avg + Math.trunc((avg - TL[c]) / 2)));
   }
  }
  if (mode === 11) {
   let distanceL = 0, distanceT = 0;
   for (let c = 0; c < 4; c += 1) {
    const estimate = L[c] + T[c] - TL[c];
    distanceL += Math.abs(estimate - L[c]);
    distanceT += Math.abs(estimate - T[c]);
   }
   return distanceL < distanceT ? left : top;
  }
  return packArgb(out[0], out[1], out[2], out[3]);
 }
 function signed8(value) { return value > 127 ? value - 256 : value; }
 // VP8L image stream with known dimensions (no signature/header): used for
 // the VP8L chunk after its header and for VP8L-coded ALPH alpha.
 function decodeVp8lStream(reader, width, height) {
  const transforms = [];
  const seen = new Set();
  let currentWidth = width;
  while (vp8lRead(reader, 1)) {
   const type = vp8lRead(reader, 2);
   if (seen.has(type)) return fail('vp8l-transform-repeat');
   seen.add(type);
   if (type === 0 || type === 1) {
    const sizeBits = vp8lRead(reader, 3) + 2;
    const tileWidth = Math.ceil(currentWidth / (1 << sizeBits));
    const tileHeight = Math.ceil(height / (1 << sizeBits));
    const data = decodeEntropyImage(reader, tileWidth, tileHeight, false);
    if (data.error) return data;
    transforms.push({ type, sizeBits, tileWidth, data: data.pixels });
   } else if (type === 2) {
    transforms.push({ type });
   } else {
    const numColors = vp8lRead(reader, 8) + 1;
    const table = decodeEntropyImage(reader, numColors, 1, false);
    if (table.error) return table;
    const palette = new Uint32Array(numColors);
    let previous = 0;
    for (let i = 0; i < numColors; i += 1) {
     const delta = argbChannels(table.pixels[i]);
     const before = argbChannels(previous);
     previous = packArgb(before[0] + delta[0], before[1] + delta[1],
      before[2] + delta[2], before[3] + delta[3]);
     palette[i] = previous;
    }
    const widthBits = numColors <= 2 ? 3 : (numColors <= 4 ? 2 : (numColors <= 16 ? 1 : 0));
    transforms.push({ type, palette, widthBits, widthBefore: currentWidth });
    currentWidth = Math.ceil(currentWidth / (1 << widthBits));
   }
  }
  const main = decodeEntropyImage(reader, currentWidth, height, true);
  if (main.error) return main;
  let pixels = main.pixels;
  // Inverse transforms, last-read first; the colour-indexing inverse is the
  // one that changes the width back.
  for (let t = transforms.length - 1; t >= 0; t -= 1) {
   const transform = transforms[t];
   if (transform.type === 3) {
    const expanded = new Uint32Array(transform.widthBefore * height);
    const perPixel = 1 << transform.widthBits;
    const mask = transform.widthBits === 3 ? 1 : (transform.widthBits === 2 ? 3 : 15);
    for (let y = 0; y < height; y += 1) {
     for (let x = 0; x < transform.widthBefore; x += 1) {
      const packed = pixels[y * currentWidth + ((x / perPixel) | 0)];
      const index = transform.widthBits === 0
       ? ((packed >>> 8) & 0xff)
       : (((packed >>> 8) >> ((x % perPixel) * (8 / perPixel))) & mask);
      expanded[y * transform.widthBefore + x] =
       index < transform.palette.length ? transform.palette[index] : 0;
     }
    }
    pixels = expanded;
    currentWidth = transform.widthBefore;
   } else if (transform.type === 2) {
    for (let i = 0; i < pixels.length; i += 1) {
     const [a, r, g, b] = argbChannels(pixels[i]);
     pixels[i] = packArgb(a, r + g, g, b + g);
    }
   } else if (transform.type === 1) {
    for (let y = 0; y < height; y += 1) {
     for (let x = 0; x < currentWidth; x += 1) {
      const tile = transform.data[(y >> transform.sizeBits) * transform.tileWidth +
       (x >> transform.sizeBits)];
      const [, redToBlue, greenToBlue, greenToRed] = argbChannels(tile);
      const at = y * currentWidth + x;
      const [a, r, g, b] = argbChannels(pixels[at]);
      const delta = (factor, channel) => (signed8(factor) * signed8(channel)) >> 5;
      const newRed = (r + delta(greenToRed, g)) & 0xff;
      const newBlue = b + delta(greenToBlue, g) + delta(redToBlue, newRed);
      pixels[at] = packArgb(a, newRed, g, newBlue);
     }
    }
   } else {
    for (let y = 0; y < height; y += 1) {
     for (let x = 0; x < currentWidth; x += 1) {
      const at = y * currentWidth + x;
      let predicted;
      if (x === 0 && y === 0) predicted = 0xff000000;
      else if (y === 0) predicted = pixels[at - 1];
      else if (x === 0) predicted = pixels[at - currentWidth];
      else {
       const tile = transform.data[(y >> transform.sizeBits) * transform.tileWidth +
        (x >> transform.sizeBits)];
       const mode = (tile >>> 8) & 0xff;
       if (mode > 13) return fail('vp8l-predictor-mode');
       const topRight = x === currentWidth - 1
        ? pixels[y * currentWidth - currentWidth]
        : pixels[at - currentWidth + 1];
       predicted = predictPixel(mode, pixels[at - 1], pixels[at - currentWidth],
        pixels[at - currentWidth - 1], topRight);
      }
      const residual = argbChannels(pixels[at]);
      const base = argbChannels(predicted);
      pixels[at] = packArgb(base[0] + residual[0], base[1] + residual[1],
       base[2] + residual[2], base[3] + residual[3]);
     }
    }
   }
  }
  if (currentWidth !== width) return fail('vp8l-width');
  return { pixels };
 }
 function vp8lHeader(data) {
  if (!data || data.length < 5 || data[0] !== 0x2f) return null;
  const reader = vp8lReader(data, 1);
  const width = vp8lRead(reader, 14) + 1;
  const height = vp8lRead(reader, 14) + 1;
  const alpha = vp8lRead(reader, 1) === 1;
  const version = vp8lRead(reader, 3);
  return { width, height, alpha, version };
 }
 function argbToRgba(pixels, width, height) {
  const data = new Uint8Array(width * height * 4);
  let alpha = false;
  for (let i = 0; i < pixels.length; i += 1) {
   const pixel = pixels[i];
   data[i * 4] = (pixel >>> 16) & 0xff;
   data[i * 4 + 1] = (pixel >>> 8) & 0xff;
   data[i * 4 + 2] = pixel & 0xff;
   data[i * 4 + 3] = (pixel >>> 24) & 0xff;
   if (data[i * 4 + 3] !== 255) alpha = true;
  }
  return { data, alpha };
 }
 function decodeVp8l(data) {
  const header = vp8lHeader(data);
  if (!header) return fail('vp8l-signature');
  if (header.version !== 0) return unsupported('vp8l-version-' + header.version);
  if (header.width * header.height > MAX_PIXELS) return { error: 'too-big' };
  const reader = vp8lReader(data, 1);
  vp8lRead(reader, 14); vp8lRead(reader, 14); vp8lRead(reader, 4);
  const decoded = decodeVp8lStream(reader, header.width, header.height);
  if (decoded.error) return decoded;
  const { data: rgba, alpha } = argbToRgba(decoded.pixels, header.width, header.height);
  return { format: 'webp', codec: 'vp8l', width: header.width, height: header.height,
   data: rgba, alpha };
 }

 // ------------------------------------------------------------------- VP8
 // Boolean arithmetic decoder (RFC 6386 section 7). prob is the probability
 // (out of 256) that the bit is 0. A partition that runs out reads zeros.
 function boolDecoder(bytes, start, end) {
  const decoder = { bytes, at: start, end, value: 0, range: 255, bitCount: 0 };
  decoder.value = ((start < end ? bytes[start] : 0) << 8) |
   (start + 1 < end ? bytes[start + 1] : 0);
  decoder.at = start + 2;
  return decoder;
 }
 function readBool(decoder, prob) {
  const split = 1 + (((decoder.range - 1) * prob) >> 8);
  let bit;
  if (decoder.value >= (split << 8)) {
   bit = 1;
   decoder.range -= split;
   decoder.value -= split << 8;
  } else {
   bit = 0;
   decoder.range = split;
  }
  while (decoder.range < 128) {
   decoder.value = (decoder.value << 1) & 0xffff;
   decoder.range <<= 1;
   decoder.bitCount += 1;
   if (decoder.bitCount === 8) {
    decoder.bitCount = 0;
    if (decoder.at < decoder.end) decoder.value |= decoder.bytes[decoder.at];
    decoder.at += 1;
   }
  }
  return bit;
 }
 function readLiteral(decoder, count) {
  let value = 0;
  for (let i = 0; i < count; i += 1) value = (value << 1) | readBool(decoder, 128);
  return value;
 }
 function readSigned(decoder, count) {
  const value = readLiteral(decoder, count);
  return readLiteral(decoder, 1) ? -value : value;
 }
 function readTree(decoder, tree, probs, startNode) {
  let node = startNode || 0;
  for (;;) {
   const bit = readBool(decoder, probs[node >> 1]);
   node = tree[node + bit];
   if (node <= 0) return -node;
  }
 }
 const DC_TABLE = [
  4, 5, 6, 7, 8, 9, 10, 10, 11, 12, 13, 14, 15, 16, 17, 17, 18, 19, 20, 20, 21, 21, 22, 22,
  23, 23, 24, 25, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 37, 38, 39, 40, 41, 42,
  43, 44, 45, 46, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64,
  65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86,
  87, 88, 89, 91, 93, 95, 96, 98, 100, 101, 102, 104, 106, 108, 110, 112, 114, 116, 118, 122,
  124, 126, 128, 130, 132, 134, 136, 138, 140, 143, 145, 148, 151, 154, 157,
 ];
 const AC_TABLE = [
  4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27,
  28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
  51, 52, 53, 54, 55, 56, 57, 58, 60, 62, 64, 66, 68, 70, 72, 74, 76, 78, 80, 82, 84, 86, 88,
  90, 92, 94, 96, 98, 100, 102, 104, 106, 108, 110, 112, 114, 116, 119, 122, 125, 128, 131,
  134, 137, 140, 143, 146, 149, 152, 155, 158, 161, 164, 167, 170, 173, 177, 181, 185, 189,
  193, 197, 201, 205, 209, 213, 217, 221, 225, 229, 234, 239, 245, 249, 254, 259, 264, 269,
  274, 279, 284,
 ];
 const VP8_ZIGZAG = [0, 1, 4, 8, 5, 2, 3, 6, 9, 12, 13, 10, 7, 11, 14, 15];
 const VP8_BANDS = [0, 1, 2, 3, 6, 4, 5, 6, 6, 6, 6, 6, 6, 6, 6, 7];
 // Token ids: 0 EOB, 1 ZERO, 2 ONE, 3 TWO, 4 THREE, 5 FOUR, 6..11 CAT1..6.
 const COEFF_TREE = [0, 2, -1, 4, -2, 6, 8, 12, -3, 10, -4, -5, 14, 16, -6, -7, 18, 20,
  -8, -9, -10, -11];
 const CAT_BASE = [5, 7, 11, 19, 35, 67];
 const CAT_PROBS = [
  [159], [165, 145], [173, 148, 140], [176, 155, 140, 135],
  [180, 157, 141, 134, 130],
  [254, 254, 243, 230, 196, 177, 153, 140, 133, 130, 129],
 ];
 // Luma modes DC/V/H/TM/B_PRED, chroma DC/V/H/TM, sub-block modes 0..9
 // (B_DC, B_TM, B_VE, B_HE, B_RD, B_VR, B_LD, B_VL, B_HD, B_HU — the order
 // the kf_bmode_prob table below is indexed by).
 const Y_MODE_TREE = [-4, 2, 4, 6, 0, -1, -2, -3];
 const Y_MODE_PROBS = [145, 156, 163, 128];
 const UV_MODE_TREE = [0, 2, -1, 4, -2, -3];
 const UV_MODE_PROBS = [142, 114, 183];
 const B_MODE_TREE = [0, 2, -1, 4, -2, 6, 8, 12, -3, 10, -4, -5, -6, 14, -7, 16, -8, -9];
 const SEGMENT_TREE = [2, 4, 0, -1, -2, -3];
 // The three large probability tables (RFC 6386 sections 11.2, 13.4, 13.5),
 // each row one entry: coeff tables are [type][band][context] x 11 nodes,
 // the sub-block table is [above][left] x 9 nodes.
 const COEFF_PROBS_DEFAULT = new Uint8Array([
 128,128,128,128,128,128,128,128,128,128,128,
 128,128,128,128,128,128,128,128,128,128,128,
 128,128,128,128,128,128,128,128,128,128,128,
 253,136,254,255,228,219,128,128,128,128,128,
 189,129,242,255,227,213,255,219,128,128,128,
 106,126,227,252,214,209,255,255,128,128,128,
 1,98,248,255,236,226,255,255,128,128,128,
 181,133,238,254,221,234,255,154,128,128,128,
 78,134,202,247,198,180,255,219,128,128,128,
 1,185,249,255,243,255,128,128,128,128,128,
 184,150,247,255,236,224,128,128,128,128,128,
 77,110,216,255,236,230,128,128,128,128,128,
 1,101,251,255,241,255,128,128,128,128,128,
 170,139,241,252,236,209,255,255,128,128,128,
 37,116,196,243,228,255,255,255,128,128,128,
 1,204,254,255,245,255,128,128,128,128,128,
 207,160,250,255,238,128,128,128,128,128,128,
 102,103,231,255,211,171,128,128,128,128,128,
 1,152,252,255,240,255,128,128,128,128,128,
 177,135,243,255,234,225,128,128,128,128,128,
 80,129,211,255,194,224,128,128,128,128,128,
 1,1,255,128,128,128,128,128,128,128,128,
 246,1,255,128,128,128,128,128,128,128,128,
 255,128,128,128,128,128,128,128,128,128,128,
 198,35,237,223,193,187,162,160,145,155,62,
 131,45,198,221,172,176,220,157,252,221,1,
 68,47,146,208,149,167,221,162,255,223,128,
 1,149,241,255,221,224,255,255,128,128,128,
 184,141,234,253,222,220,255,199,128,128,128,
 81,99,181,242,176,190,249,202,255,255,128,
 1,129,232,253,214,197,242,196,255,255,128,
 99,121,210,250,201,198,255,202,128,128,128,
 23,91,163,242,170,187,247,210,255,255,128,
 1,200,246,255,234,255,128,128,128,128,128,
 109,178,241,255,231,245,255,255,128,128,128,
 44,130,201,253,205,192,255,255,128,128,128,
 1,132,239,251,219,209,255,165,128,128,128,
 94,136,225,251,218,190,255,255,128,128,128,
 22,100,174,245,186,161,255,199,128,128,128,
 1,182,249,255,232,235,128,128,128,128,128,
 124,143,241,255,227,234,128,128,128,128,128,
 35,77,181,251,193,211,255,205,128,128,128,
 1,157,247,255,236,231,255,255,128,128,128,
 121,141,235,255,225,227,255,255,128,128,128,
 45,99,188,251,195,217,255,224,128,128,128,
 1,1,251,255,213,255,128,128,128,128,128,
 203,1,248,255,255,128,128,128,128,128,128,
 137,1,177,255,224,255,128,128,128,128,128,
 253,9,248,251,207,208,255,192,128,128,128,
 175,13,224,243,193,185,249,198,255,255,128,
 73,17,171,221,161,179,236,167,255,234,128,
 1,95,247,253,212,183,255,255,128,128,128,
 239,90,244,250,211,209,255,255,128,128,128,
 155,77,195,248,188,195,255,255,128,128,128,
 1,24,239,251,218,219,255,205,128,128,128,
 201,51,219,255,196,186,128,128,128,128,128,
 69,46,190,239,201,218,255,228,128,128,128,
 1,191,251,255,255,128,128,128,128,128,128,
 223,165,249,255,213,255,128,128,128,128,128,
 141,124,248,255,255,128,128,128,128,128,128,
 1,16,248,255,255,128,128,128,128,128,128,
 190,36,230,255,236,255,128,128,128,128,128,
 149,1,255,128,128,128,128,128,128,128,128,
 1,226,255,128,128,128,128,128,128,128,128,
 247,192,255,128,128,128,128,128,128,128,128,
 240,128,255,128,128,128,128,128,128,128,128,
 1,134,252,255,255,128,128,128,128,128,128,
 213,62,250,255,255,128,128,128,128,128,128,
 55,93,255,128,128,128,128,128,128,128,128,
 128,128,128,128,128,128,128,128,128,128,128,
 128,128,128,128,128,128,128,128,128,128,128,
 128,128,128,128,128,128,128,128,128,128,128,
 202,24,213,235,186,191,220,160,240,175,255,
 126,38,182,232,169,184,228,174,255,187,128,
 61,46,138,219,151,178,240,170,255,216,128,
 1,112,230,250,199,191,247,159,255,255,128,
 166,109,228,252,211,215,255,174,128,128,128,
 39,77,162,232,172,180,245,178,255,255,128,
 1,52,220,246,198,199,249,220,255,255,128,
 124,74,191,243,183,193,250,221,255,255,128,
 24,71,130,219,154,170,243,182,255,255,128,
 1,182,225,249,219,240,255,224,128,128,128,
 149,150,226,252,216,205,255,171,128,128,128,
 28,108,170,242,183,194,254,223,255,255,128,
 1,81,230,252,204,203,255,192,128,128,128,
 123,102,209,247,188,196,255,233,128,128,128,
 20,95,153,243,164,173,255,203,128,128,128,
 1,222,248,255,216,213,128,128,128,128,128,
 168,175,246,252,235,205,255,255,128,128,128,
 47,116,215,255,211,212,255,255,128,128,128,
 1,121,236,253,212,214,255,255,128,128,128,
 141,84,213,252,201,202,255,219,128,128,128,
 42,80,160,240,162,185,255,205,128,128,128,
 1,1,255,128,128,128,128,128,128,128,128,
 244,1,255,128,128,128,128,128,128,128,128,
 238,1,255,128,128,128,128,128,128,128,128,
 ]);
 const COEFF_UPDATE_PROBS = new Uint8Array([
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 176,246,255,255,255,255,255,255,255,255,255,
 223,241,252,255,255,255,255,255,255,255,255,
 249,253,253,255,255,255,255,255,255,255,255,
 255,244,252,255,255,255,255,255,255,255,255,
 234,254,254,255,255,255,255,255,255,255,255,
 253,255,255,255,255,255,255,255,255,255,255,
 255,246,254,255,255,255,255,255,255,255,255,
 239,253,254,255,255,255,255,255,255,255,255,
 254,255,254,255,255,255,255,255,255,255,255,
 255,248,254,255,255,255,255,255,255,255,255,
 251,255,254,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,253,254,255,255,255,255,255,255,255,255,
 251,254,254,255,255,255,255,255,255,255,255,
 254,255,254,255,255,255,255,255,255,255,255,
 255,254,253,255,254,255,255,255,255,255,255,
 250,255,254,255,254,255,255,255,255,255,255,
 254,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 217,255,255,255,255,255,255,255,255,255,255,
 225,252,241,253,255,255,254,255,255,255,255,
 234,250,241,250,253,255,253,254,255,255,255,
 255,254,255,255,255,255,255,255,255,255,255,
 223,254,254,255,255,255,255,255,255,255,255,
 238,253,254,254,255,255,255,255,255,255,255,
 255,248,254,255,255,255,255,255,255,255,255,
 249,254,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,253,255,255,255,255,255,255,255,255,255,
 247,254,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,253,254,255,255,255,255,255,255,255,255,
 252,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,254,254,255,255,255,255,255,255,255,255,
 253,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,254,253,255,255,255,255,255,255,255,255,
 250,255,255,255,255,255,255,255,255,255,255,
 254,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 186,251,250,255,255,255,255,255,255,255,255,
 234,251,244,254,255,255,255,255,255,255,255,
 251,251,243,253,254,255,254,255,255,255,255,
 255,253,254,255,255,255,255,255,255,255,255,
 236,253,254,255,255,255,255,255,255,255,255,
 251,253,253,254,254,255,255,255,255,255,255,
 255,254,254,255,255,255,255,255,255,255,255,
 254,254,254,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,254,255,255,255,255,255,255,255,255,255,
 254,254,255,255,255,255,255,255,255,255,255,
 254,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 254,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 248,255,255,255,255,255,255,255,255,255,255,
 250,254,252,254,255,255,255,255,255,255,255,
 248,254,249,253,255,255,255,255,255,255,255,
 255,253,253,255,255,255,255,255,255,255,255,
 246,253,253,255,255,255,255,255,255,255,255,
 252,254,251,254,254,255,255,255,255,255,255,
 255,254,252,255,255,255,255,255,255,255,255,
 248,254,253,255,255,255,255,255,255,255,255,
 253,255,254,254,255,255,255,255,255,255,255,
 255,251,254,255,255,255,255,255,255,255,255,
 245,251,254,255,255,255,255,255,255,255,255,
 253,253,254,255,255,255,255,255,255,255,255,
 255,251,253,255,255,255,255,255,255,255,255,
 252,253,254,255,255,255,255,255,255,255,255,
 255,254,255,255,255,255,255,255,255,255,255,
 255,252,255,255,255,255,255,255,255,255,255,
 249,255,254,255,255,255,255,255,255,255,255,
 255,255,254,255,255,255,255,255,255,255,255,
 255,255,253,255,255,255,255,255,255,255,255,
 250,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 254,255,255,255,255,255,255,255,255,255,255,
 255,255,255,255,255,255,255,255,255,255,255,
 ]);
 const KF_BMODE_PROBS = new Uint8Array([
 231,120,48,89,115,113,120,152,112,
 152,179,64,126,170,118,46,70,95,
 175,69,143,80,85,82,72,155,103,
 56,58,10,171,218,189,17,13,152,
 114,26,17,163,44,195,21,10,173,
 121,24,80,195,26,62,44,64,85,
 144,71,10,38,171,213,144,34,26,
 170,46,55,19,136,160,33,206,71,
 63,20,8,114,114,208,12,9,226,
 81,40,11,96,182,84,29,16,36,
 134,183,89,137,98,101,106,165,148,
 72,187,100,130,157,111,32,75,80,
 66,102,167,99,74,62,40,234,128,
 41,53,9,178,241,141,26,8,107,
 74,43,26,146,73,166,49,23,157,
 65,38,105,160,51,52,31,115,128,
 104,79,12,27,217,255,87,17,7,
 87,68,71,44,114,51,15,186,23,
 47,41,14,110,182,183,21,17,194,
 66,45,25,102,197,189,23,18,22,
 88,88,147,150,42,46,45,196,205,
 43,97,183,117,85,38,35,179,61,
 39,53,200,87,26,21,43,232,171,
 56,34,51,104,114,102,29,93,77,
 39,28,85,171,58,165,90,98,64,
 34,22,116,206,23,34,43,166,73,
 107,54,32,26,51,1,81,43,31,
 68,25,106,22,64,171,36,225,114,
 34,19,21,102,132,188,16,76,124,
 62,18,78,95,85,57,50,48,51,
 193,101,35,159,215,111,89,46,111,
 60,148,31,172,219,228,21,18,111,
 112,113,77,85,179,255,38,120,114,
 40,42,1,196,245,209,10,25,109,
 88,43,29,140,166,213,37,43,154,
 61,63,30,155,67,45,68,1,209,
 100,80,8,43,154,1,51,26,71,
 142,78,78,16,255,128,34,197,171,
 41,40,5,102,211,183,4,1,221,
 51,50,17,168,209,192,23,25,82,
 138,31,36,171,27,166,38,44,229,
 67,87,58,169,82,115,26,59,179,
 63,59,90,180,59,166,93,73,154,
 40,40,21,116,143,209,34,39,175,
 47,15,16,183,34,223,49,45,183,
 46,17,33,183,6,98,15,32,183,
 57,46,22,24,128,1,54,17,37,
 65,32,73,115,28,128,23,128,205,
 40,3,9,115,51,192,18,6,223,
 87,37,9,115,59,77,64,21,47,
 104,55,44,218,9,54,53,130,226,
 64,90,70,205,40,41,23,26,57,
 54,57,112,184,5,41,38,166,213,
 30,34,26,133,152,116,10,32,134,
 39,19,53,221,26,114,32,73,255,
 31,9,65,234,2,15,1,118,73,
 75,32,12,51,192,255,160,43,51,
 88,31,35,67,102,85,55,186,85,
 56,21,23,111,59,205,45,37,192,
 55,38,70,124,73,102,1,34,98,
 125,98,42,88,104,85,117,175,82,
 95,84,53,89,128,100,113,101,45,
 75,79,123,47,51,128,81,171,1,
 57,17,5,71,102,57,53,41,49,
 38,33,13,121,57,73,26,1,85,
 41,10,67,138,77,110,90,47,114,
 115,21,2,10,102,255,166,23,6,
 101,29,16,10,85,128,101,196,26,
 57,18,10,102,102,213,34,20,43,
 117,20,15,36,163,128,68,1,26,
 102,61,71,37,34,53,31,243,192,
 69,60,71,38,73,119,28,222,37,
 68,45,128,34,1,47,11,245,171,
 62,17,19,70,146,85,55,62,70,
 37,43,37,154,100,163,85,160,1,
 63,9,92,136,28,64,32,201,85,
 75,15,9,9,64,255,184,119,16,
 86,6,28,5,64,255,25,248,1,
 56,8,17,132,137,255,55,116,128,
 58,15,20,82,135,57,26,121,40,
 164,50,31,137,154,133,25,35,218,
 51,103,44,131,131,123,31,6,158,
 86,40,64,135,148,224,45,183,128,
 22,26,17,131,240,154,14,1,209,
 45,16,21,91,64,222,7,1,197,
 56,21,39,155,60,138,23,102,213,
 83,12,13,54,192,255,68,47,28,
 85,26,85,85,128,128,32,146,171,
 18,11,7,63,144,171,4,4,246,
 35,27,10,146,174,171,12,26,128,
 190,80,35,99,180,80,126,54,45,
 85,126,47,87,176,51,41,20,32,
 101,75,128,139,118,146,116,128,85,
 56,41,15,176,236,85,37,9,62,
 71,30,17,119,118,255,17,18,138,
 101,38,60,138,55,70,43,26,142,
 146,36,19,30,171,255,97,27,20,
 138,45,61,62,219,1,81,188,64,
 32,41,20,117,151,142,20,21,163,
 112,19,12,61,195,128,48,4,24,
 ]);
 function vp8Header(data) {
  if (!data || data.length < 10) return null;
  const tag = data[0] | (data[1] << 8) | (data[2] << 16);
  if ((tag & 1) !== 0) return { interframe: true };
  if (data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a) return null;
  return {
   version: (tag >> 1) & 7,
   showFrame: (tag >> 4) & 1,
   firstPartSize: tag >>> 5,
   width: (data[6] | (data[7] << 8)) & 0x3fff,
   height: (data[8] | (data[9] << 8)) & 0x3fff,
  };
 }
 function clamp255(value) { return value < 0 ? 0 : (value > 255 ? 255 : value); }
 function clamp128(value) { return value < -128 ? -128 : (value > 127 ? 127 : value); }
 function inverseWht(input, out) {
  const temp = new Int32Array(16);
  for (let i = 0; i < 4; i += 1) {
   const a0 = input[i] + input[12 + i], a1 = input[4 + i] + input[8 + i];
   const a2 = input[4 + i] - input[8 + i], a3 = input[i] - input[12 + i];
   temp[i] = a0 + a1; temp[8 + i] = a0 - a1;
   temp[4 + i] = a3 + a2; temp[12 + i] = a3 - a2;
  }
  for (let i = 0; i < 4; i += 1) {
   const dc = temp[4 * i] + 3;
   const a0 = dc + temp[4 * i + 3], a1 = temp[4 * i + 1] + temp[4 * i + 2];
   const a2 = temp[4 * i + 1] - temp[4 * i + 2], a3 = dc - temp[4 * i + 3];
   out[4 * i] = (a0 + a1) >> 3;
   out[4 * i + 1] = (a3 + a2) >> 3;
   out[4 * i + 2] = (a0 - a1) >> 3;
   out[4 * i + 3] = (a3 - a2) >> 3;
  }
 }
 function inverseDctAdd(input, plane, stride, at) {
  const temp = new Int32Array(16);
  const mul1 = (x) => ((x * 20091) >> 16) + x;
  const mul2 = (x) => (x * 35468) >> 16;
  for (let i = 0; i < 4; i += 1) {
   const a = input[i] + input[8 + i], b = input[i] - input[8 + i];
   const c = mul2(input[4 + i]) - mul1(input[12 + i]);
   const d = mul1(input[4 + i]) + mul2(input[12 + i]);
   temp[4 * i] = a + d; temp[4 * i + 1] = b + c;
   temp[4 * i + 2] = b - c; temp[4 * i + 3] = a - d;
  }
  for (let i = 0; i < 4; i += 1) {
   const dc = temp[i] + 4;
   const a = dc + temp[8 + i], b = dc - temp[8 + i];
   const c = mul2(temp[4 + i]) - mul1(temp[12 + i]);
   const d = mul1(temp[4 + i]) + mul2(temp[12 + i]);
   const row = at + i * stride;
   plane[row] = clamp255(plane[row] + ((a + d) >> 3));
   plane[row + 1] = clamp255(plane[row + 1] + ((b + c) >> 3));
   plane[row + 2] = clamp255(plane[row + 2] + ((b - c) >> 3));
   plane[row + 3] = clamp255(plane[row + 3] + ((a - d) >> 3));
  }
 }
 // 16x16 luma / 8x8 chroma prediction into the plane (before residuals).
 function predictBlock(plane, stride, x, y, size, mode) {
  const above = [], left = [];
  for (let i = 0; i < size; i += 1) {
   above.push(y > 0 ? plane[(y - 1) * stride + x + i] : 127);
   left.push(x > 0 ? plane[(y + i) * stride + x - 1] : 129);
  }
  const aboveLeft = x > 0 && y > 0 ? plane[(y - 1) * stride + x - 1] : (y === 0 ? 127 : 129);
  let dc = 128;
  if (mode === 0) {
   let sum = 0, count = 0;
   if (y > 0) { for (const value of above) sum += value; count += size; }
   if (x > 0) { for (const value of left) sum += value; count += size; }
   if (count) dc = (sum + (count >> 1)) >> (count === size * 2 ? (size === 16 ? 5 : 4) : (size === 16 ? 4 : 3));
  }
  for (let j = 0; j < size; j += 1) {
   for (let i = 0; i < size; i += 1) {
    let value;
    if (mode === 0) value = dc;
    else if (mode === 1) value = above[i];
    else if (mode === 2) value = left[j];
    else value = clamp255(left[j] + above[i] - aboveLeft);
    plane[(y + j) * stride + x + i] = value;
   }
  }
 }
 // 4x4 sub-block prediction (B_PRED). above[] is A..H, left[] is I..L.
 function predictSubBlock(plane, stride, x, y, mode, above, left, corner) {
  const avg2 = (a, b) => (a + b + 1) >> 1;
  const avg3 = (a, b, c) => (a + 2 * b + c + 2) >> 2;
  const A = above[0], B = above[1], C = above[2], D = above[3];
  const E = above[4], F = above[5], G = above[6], H = above[7];
  const I = left[0], J = left[1], K = left[2], L = left[3], X = corner;
  let rows;
  if (mode === 0) {
   const dc = (A + B + C + D + I + J + K + L + 4) >> 3;
   rows = [[dc, dc, dc, dc], [dc, dc, dc, dc], [dc, dc, dc, dc], [dc, dc, dc, dc]];
  } else if (mode === 1) {
   rows = [];
   for (let j = 0; j < 4; j += 1) {
    rows.push([0, 1, 2, 3].map((i) => clamp255(left[j] + above[i] - X)));
   }
  } else if (mode === 2) {
   const row = [avg3(X, A, B), avg3(A, B, C), avg3(B, C, D), avg3(C, D, E)];
   rows = [row, row, row, row];
  } else if (mode === 3) {
   rows = [avg3(X, I, J), avg3(I, J, K), avg3(J, K, L), avg3(K, L, L)]
    .map((value) => [value, value, value, value]);
  } else if (mode === 6) {
   const d = [avg3(A, B, C), avg3(B, C, D), avg3(C, D, E), avg3(D, E, F),
    avg3(E, F, G), avg3(F, G, H), avg3(G, H, H)];
   rows = [0, 1, 2, 3].map((j) => [0, 1, 2, 3].map((i) => d[i + j]));
  } else if (mode === 4) {
   const d = {
    '-3': avg3(J, K, L), '-2': avg3(I, J, K), '-1': avg3(X, I, J), 0: avg3(A, X, I),
    1: avg3(B, A, X), 2: avg3(C, B, A), 3: avg3(D, C, B),
   };
   rows = [0, 1, 2, 3].map((j) => [0, 1, 2, 3].map((i) => d[i - j]));
  } else if (mode === 5) {
   rows = [
    [avg2(X, A), avg2(A, B), avg2(B, C), avg2(C, D)],
    [avg3(I, X, A), avg3(X, A, B), avg3(A, B, C), avg3(B, C, D)],
    [avg3(J, I, X), avg2(X, A), avg2(A, B), avg2(B, C)],
    [avg3(K, J, I), avg3(I, X, A), avg3(X, A, B), avg3(A, B, C)],
   ];
  } else if (mode === 7) {
   rows = [
    [avg2(A, B), avg2(B, C), avg2(C, D), avg2(D, E)],
    [avg3(A, B, C), avg3(B, C, D), avg3(C, D, E), avg3(D, E, F)],
    [avg2(B, C), avg2(C, D), avg2(D, E), avg3(E, F, G)],
    [avg3(B, C, D), avg3(C, D, E), avg3(D, E, F), avg3(F, G, H)],
   ];
  } else if (mode === 8) {
   rows = [
    [avg2(I, X), avg3(I, X, A), avg3(X, A, B), avg3(A, B, C)],
    [avg2(J, I), avg3(J, I, X), avg2(I, X), avg3(I, X, A)],
    [avg2(K, J), avg3(K, J, I), avg2(J, I), avg3(J, I, X)],
    [avg2(L, K), avg3(L, K, J), avg2(K, J), avg3(K, J, I)],
   ];
  } else {
   rows = [
    [avg2(I, J), avg3(I, J, K), avg2(J, K), avg3(J, K, L)],
    [avg2(J, K), avg3(J, K, L), avg2(K, L), avg3(K, L, L)],
    [avg2(K, L), avg3(K, L, L), L, L],
    [L, L, L, L],
   ];
  }
  for (let j = 0; j < 4; j += 1) {
   for (let i = 0; i < 4; i += 1) plane[(y + j) * stride + x + i] = rows[j][i];
  }
 }
 // One 4x4 coefficient block from a token partition. Returns the dequantised
 // coefficients and whether any token other than EOB was read (the context
 // definition neighbouring blocks use).
 function decodeCoeffBlock(decoder, probs, type, firstCoeff, context, dcFactor, acFactor) {
  const coeffs = new Int32Array(16);
  let ctx = context;
  let hasCoeffs = false;
  let previousWasZero = false;
  for (let i = firstCoeff; i < 16; i += 1) {
   const band = VP8_BANDS[i];
   const at = ((type * 8 + band) * 3 + ctx) * 11;
   const token = readTree(decoder, COEFF_TREE,
    probs.subarray(at, at + 11), previousWasZero ? 2 : 0);
   if (token === 0) break;
   hasCoeffs = true;
   let value = 0;
   if (token === 1) {
    value = 0;
   } else if (token <= 5) {
    value = token - 1;
   } else {
    const cat = token - 6;
    // Extra bits are most-significant first, each with its own probability.
    value = CAT_BASE[cat];
    const extra = CAT_PROBS[cat];
    let extraValue = 0;
    for (const prob of extra) extraValue = (extraValue << 1) | readBool(decoder, prob);
    value += extraValue;
   }
   if (value !== 0 && readLiteral(decoder, 1)) value = -value;
   const factor = i === 0 ? dcFactor : acFactor;
   const product = value * factor;
   coeffs[VP8_ZIGZAG[i]] = (product << 16) >> 16;
   ctx = value === 0 ? 0 : (Math.abs(value) === 1 ? 1 : 2);
   previousWasZero = value === 0;
  }
  return { coeffs, hasCoeffs };
 }
 function decodeVp8(data) {
  const header = vp8Header(data);
  if (!header) return fail('vp8-header');
  if (header.interframe) return unsupported('vp8-interframe');
  const { width, height } = header;
  if (!width || !height || width * height > MAX_PIXELS) return { error: 'too-big' };
  const firstStart = 10;
  const firstEnd = Math.min(data.length, firstStart + header.firstPartSize);
  const decoder = boolDecoder(data, firstStart, firstEnd);
  readLiteral(decoder, 1); // colour space (0 = BT.601-like)
  readLiteral(decoder, 1); // clamping type (values are clamped regardless)
  const segmentationEnabled = readLiteral(decoder, 1);
  let updateMap = false, segmentFeatureMode = 0;
  const segmentQuant = [0, 0, 0, 0], segmentFilter = [0, 0, 0, 0];
  const segmentProbs = [255, 255, 255];
  if (segmentationEnabled) {
   updateMap = readLiteral(decoder, 1) === 1;
   const updateFeatureData = readLiteral(decoder, 1);
   if (updateFeatureData) {
    segmentFeatureMode = readLiteral(decoder, 1);
    for (let i = 0; i < 4; i += 1) {
     if (readLiteral(decoder, 1)) segmentQuant[i] = readSigned(decoder, 7);
    }
    for (let i = 0; i < 4; i += 1) {
     if (readLiteral(decoder, 1)) segmentFilter[i] = readSigned(decoder, 6);
    }
   }
   if (updateMap) {
    for (let i = 0; i < 3; i += 1) {
     if (readLiteral(decoder, 1)) segmentProbs[i] = readLiteral(decoder, 8);
    }
   }
  }
  const filterType = readLiteral(decoder, 1);
  const filterLevel = readLiteral(decoder, 6);
  const sharpness = readLiteral(decoder, 3);
  let lfDeltaEnabled = false;
  const refLfDelta = [0, 0, 0, 0], modeLfDelta = [0, 0, 0, 0];
  if (readLiteral(decoder, 1)) {
   lfDeltaEnabled = true;
   if (readLiteral(decoder, 1)) {
    for (let i = 0; i < 4; i += 1) {
     if (readLiteral(decoder, 1)) refLfDelta[i] = readSigned(decoder, 6);
    }
    for (let i = 0; i < 4; i += 1) {
     if (readLiteral(decoder, 1)) modeLfDelta[i] = readSigned(decoder, 6);
    }
   }
  }
  const partitionCount = 1 << readLiteral(decoder, 2);
  const baseQuant = readLiteral(decoder, 7);
  const quantDelta = () => (readLiteral(decoder, 1) ? readSigned(decoder, 4) : 0);
  const yDcDelta = quantDelta(), y2DcDelta = quantDelta(), y2AcDelta = quantDelta();
  const uvDcDelta = quantDelta(), uvAcDelta = quantDelta();
  readLiteral(decoder, 1); // refresh entropy probs (single frame: no effect)
  const coeffProbs = Uint8Array.from(COEFF_PROBS_DEFAULT);
  for (let i = 0; i < coeffProbs.length; i += 1) {
   if (readBool(decoder, COEFF_UPDATE_PROBS[i])) coeffProbs[i] = readLiteral(decoder, 8);
  }
  const mbNoSkip = readLiteral(decoder, 1);
  const probSkipFalse = mbNoSkip ? readLiteral(decoder, 8) : 0;
  // Token partitions follow the first partition, sizes first when >1.
  const partitions = [];
  let at = firstEnd;
  const sizes = [];
  for (let i = 0; i < partitionCount - 1; i += 1) {
   sizes.push(at + 3 <= data.length ? u24le(data, at) : 0);
   at += 3;
  }
  for (let i = 0; i < partitionCount; i += 1) {
   const end = i < sizes.length ? Math.min(data.length, at + sizes[i]) : data.length;
   partitions.push(boolDecoder(data, at, end));
   at = end;
  }
  const mbCols = Math.ceil(width / 16), mbRows = Math.ceil(height / 16);
  // Macroblock headers, in raster order, from the first partition.
  const derivedBMode = [0, 2, 3, 1];
  const bModeGrid = new Int32Array(mbCols * 4 * mbRows * 4);
  const macroblocks = [];
  for (let mby = 0; mby < mbRows; mby += 1) {
   for (let mbx = 0; mbx < mbCols; mbx += 1) {
    const segment = updateMap ? readTree(decoder, SEGMENT_TREE, segmentProbs) : 0;
    const skip = mbNoSkip ? readBool(decoder, probSkipFalse) === 1 : false;
    const yMode = readTree(decoder, Y_MODE_TREE, Y_MODE_PROBS);
    const bModes = new Int32Array(16);
    if (yMode === 4) {
     for (let by = 0; by < 4; by += 1) {
      for (let bx = 0; bx < 4; bx += 1) {
       const gx = mbx * 4 + bx, gy = mby * 4 + by;
       const above = gy > 0 ? bModeGrid[(gy - 1) * mbCols * 4 + gx] : 0;
       const left = gx > 0 ? bModeGrid[gy * mbCols * 4 + gx - 1] : 0;
       const probsAt = (above * 10 + left) * 9;
       bModes[by * 4 + bx] = readTree(decoder, B_MODE_TREE,
        KF_BMODE_PROBS.subarray(probsAt, probsAt + 9));
       bModeGrid[gy * mbCols * 4 + gx] = bModes[by * 4 + bx];
      }
     }
    } else {
     for (let by = 0; by < 4; by += 1) {
      for (let bx = 0; bx < 4; bx += 1) {
       bModeGrid[(mby * 4 + by) * mbCols * 4 + mbx * 4 + bx] = derivedBMode[yMode];
      }
     }
    }
    const uvMode = readTree(decoder, UV_MODE_TREE, UV_MODE_PROBS);
    macroblocks.push({ segment, skip, yMode, bModes, uvMode, hasCoeffs: false });
   }
  }
  const quantFactors = (segment) => {
   const q = segmentationEnabled
    ? (segmentFeatureMode ? segmentQuant[segment] : baseQuant + segmentQuant[segment])
    : baseQuant;
   const index = (delta) => Math.max(0, Math.min(127, q + delta));
   return {
    yDc: DC_TABLE[index(yDcDelta)], yAc: AC_TABLE[index(0)],
    y2Dc: DC_TABLE[index(y2DcDelta)] * 2,
    y2Ac: Math.max(8, Math.floor(AC_TABLE[index(y2AcDelta)] * 155 / 100)),
    uvDc: Math.min(132, DC_TABLE[index(uvDcDelta)]), uvAc: AC_TABLE[index(uvAcDelta)],
   };
  };
  const yStride = mbCols * 16, uvStride = mbCols * 8;
  const yPlane = new Uint8Array(yStride * mbRows * 16);
  const uPlane = new Uint8Array(uvStride * mbRows * 8);
  const vPlane = new Uint8Array(uvStride * mbRows * 8);
  const topY = new Int32Array(mbCols * 4), topU = new Int32Array(mbCols * 2);
  const topV = new Int32Array(mbCols * 2), topY2 = new Int32Array(mbCols);
  for (let mby = 0; mby < mbRows; mby += 1) {
   const tokens = partitions[mby % partitionCount];
   const leftY = new Int32Array(4), leftU = new Int32Array(2);
   const leftV = new Int32Array(2);
   let leftY2 = 0;
   for (let mbx = 0; mbx < mbCols; mbx += 1) {
    const mb = macroblocks[mby * mbCols + mbx];
    const factors = quantFactors(mb.segment);
    const yBlocks = [], uBlocks = [], vBlocks = [];
    let y2Coeffs = null;
    if (!mb.skip) {
     if (mb.yMode !== 4) {
      const block = decodeCoeffBlock(tokens, coeffProbs, 1, 0,
       topY2[mbx] + leftY2, factors.y2Dc, factors.y2Ac);
      y2Coeffs = block.coeffs;
      topY2[mbx] = block.hasCoeffs ? 1 : 0;
      leftY2 = block.hasCoeffs ? 1 : 0;
      if (block.hasCoeffs) mb.hasCoeffs = true;
     }
     for (let by = 0; by < 4; by += 1) {
      for (let bx = 0; bx < 4; bx += 1) {
       const block = decodeCoeffBlock(tokens, coeffProbs, mb.yMode === 4 ? 3 : 0,
        mb.yMode === 4 ? 0 : 1, topY[mbx * 4 + bx] + leftY[by],
        factors.yDc, factors.yAc);
       yBlocks.push(block.coeffs);
       topY[mbx * 4 + bx] = block.hasCoeffs ? 1 : 0;
       leftY[by] = block.hasCoeffs ? 1 : 0;
       if (block.hasCoeffs) mb.hasCoeffs = true;
      }
     }
     for (const [blocks, top, left] of [[uBlocks, topU, leftU], [vBlocks, topV, leftV]]) {
      for (let by = 0; by < 2; by += 1) {
       for (let bx = 0; bx < 2; bx += 1) {
        const block = decodeCoeffBlock(tokens, coeffProbs, 2, 0,
         top[mbx * 2 + bx] + left[by], factors.uvDc, factors.uvAc);
        blocks.push(block.coeffs);
        top[mbx * 2 + bx] = block.hasCoeffs ? 1 : 0;
        left[by] = block.hasCoeffs ? 1 : 0;
        if (block.hasCoeffs) mb.hasCoeffs = true;
       }
      }
     }
    } else {
     for (let i = 0; i < 4; i += 1) { topY[mbx * 4 + i] = 0; leftY[i] = 0; }
     for (let i = 0; i < 2; i += 1) {
      topU[mbx * 2 + i] = 0; leftU[i] = 0; topV[mbx * 2 + i] = 0; leftV[i] = 0;
     }
     if (mb.yMode !== 4) { topY2[mbx] = 0; leftY2 = 0; }
     for (let i = 0; i < 16; i += 1) yBlocks.push(new Int32Array(16));
     for (let i = 0; i < 4; i += 1) { uBlocks.push(new Int32Array(16)); vBlocks.push(new Int32Array(16)); }
    }
    if (y2Coeffs) {
     const dcs = new Int32Array(16);
     inverseWht(y2Coeffs, dcs);
     for (let i = 0; i < 16; i += 1) yBlocks[i][0] = dcs[i];
    }
    // Reconstruct luma.
    const x0 = mbx * 16, y0 = mby * 16;
    if (mb.yMode === 4) {
     for (let by = 0; by < 4; by += 1) {
      for (let bx = 0; bx < 4; bx += 1) {
       const gx = x0 + bx * 4, gy = y0 + by * 4;
       const above = [];
       for (let i = 0; i < 8; i += 1) {
        if (gy === 0) above.push(127);
        else if (i < 4) above.push(yPlane[(gy - 1) * yStride + gx + i]);
        else if (bx === 3 && by > 0) {
         above.push(mby === 0 ? 127
          : yPlane[(y0 - 1) * yStride + Math.min(gx + i, yStride - 1)]);
        } else {
         above.push(yPlane[(gy - 1) * yStride + Math.min(gx + i, yStride - 1)]);
        }
       }
       const left = [];
       for (let j = 0; j < 4; j += 1) {
        left.push(gx > 0 ? yPlane[(gy + j) * yStride + gx - 1] : 129);
       }
       const corner = gx > 0 && gy > 0 ? yPlane[(gy - 1) * yStride + gx - 1]
        : (gy === 0 ? 127 : 129);
       predictSubBlock(yPlane, yStride, gx, gy, mb.bModes[by * 4 + bx], above, left, corner);
       inverseDctAdd(yBlocks[by * 4 + bx], yPlane, yStride, gy * yStride + gx);
      }
     }
    } else {
     predictBlock(yPlane, yStride, x0, y0, 16, mb.yMode);
     for (let by = 0; by < 4; by += 1) {
      for (let bx = 0; bx < 4; bx += 1) {
       inverseDctAdd(yBlocks[by * 4 + bx], yPlane, yStride,
        (y0 + by * 4) * yStride + x0 + bx * 4);
      }
     }
    }
    // Reconstruct chroma.
    for (const [plane, blocks] of [[uPlane, uBlocks], [vPlane, vBlocks]]) {
     predictBlock(plane, uvStride, mbx * 8, mby * 8, 8, mb.uvMode);
     for (let by = 0; by < 2; by += 1) {
      for (let bx = 0; bx < 2; bx += 1) {
       inverseDctAdd(blocks[by * 2 + bx], plane, uvStride,
        (mby * 8 + by * 4) * uvStride + mbx * 8 + bx * 4);
      }
     }
    }
   }
  }
  // Loop filter, macroblock by macroblock in raster order.
  if (filterLevel > 0 || segmentationEnabled) {
   const filterEdge = (plane, stride, x, y, vertical, length, limit,
    interior, hev, mbEdge) => {
    for (let i = 0; i < length; i += 1) {
     const at = vertical ? (y + i) * stride + x : y * stride + x + i;
     const step = vertical ? 1 : stride;
     const p3 = plane[at - 4 * step], p2 = plane[at - 3 * step];
     const p1 = plane[at - 2 * step], p0 = plane[at - step];
     const q0 = plane[at], q1 = plane[at + step];
     const q2 = plane[at + 2 * step], q3 = plane[at + 3 * step];
     if (4 * Math.abs(p0 - q0) + Math.abs(p1 - q1) > 2 * limit + 1) continue;
     if (filterType === 0) {
      if (Math.abs(p3 - p2) > interior || Math.abs(p2 - p1) > interior ||
       Math.abs(p1 - p0) > interior || Math.abs(q1 - q0) > interior ||
       Math.abs(q2 - q1) > interior || Math.abs(q3 - q2) > interior) continue;
      const highVariance = Math.abs(p1 - p0) > hev || Math.abs(q1 - q0) > hev;
      if (!highVariance && mbEdge) {
       const a = clamp128(3 * (q0 - p0) + clamp128(p1 - q1));
       const a1 = (27 * a + 63) >> 7, a2 = (18 * a + 63) >> 7, a3 = (9 * a + 63) >> 7;
       plane[at - 3 * step] = clamp255(p2 + a3);
       plane[at - 2 * step] = clamp255(p1 + a2);
       plane[at - step] = clamp255(p0 + a1);
       plane[at] = clamp255(q0 - a1);
       plane[at + step] = clamp255(q1 - a2);
       plane[at + 2 * step] = clamp255(q2 - a3);
       continue;
      }
      if (!highVariance) {
       const a = 3 * (q0 - p0);
       const a1 = clamp128(a + 4) >> 3, a2 = clamp128(a + 3) >> 3;
       const a3 = (a1 + 1) >> 1;
       plane[at - 2 * step] = clamp255(p1 + a3);
       plane[at - step] = clamp255(p0 + a2);
       plane[at] = clamp255(q0 - a1);
       plane[at + step] = clamp255(q1 - a3);
       continue;
      }
     }
     const a = 3 * (q0 - p0) + clamp128(p1 - q1);
     const a1 = clamp128(a + 4) >> 3, a2 = clamp128(a + 3) >> 3;
     plane[at - step] = clamp255(p0 + a2);
     plane[at] = clamp255(q0 - a1);
    }
   };
   for (let mby = 0; mby < mbRows; mby += 1) {
    for (let mbx = 0; mbx < mbCols; mbx += 1) {
     const mb = macroblocks[mby * mbCols + mbx];
     let level = segmentationEnabled
      ? (segmentFeatureMode ? segmentFilter[mb.segment]
        : filterLevel + segmentFilter[mb.segment])
      : filterLevel;
     if (lfDeltaEnabled) {
      level += refLfDelta[0];
      if (mb.yMode === 4) level += modeLfDelta[0];
     }
     level = Math.max(0, Math.min(63, level));
     if (!level) continue;
     let interior = level;
     if (sharpness > 0) {
      interior >>= sharpness > 4 ? 2 : 1;
      interior = Math.min(interior, 9 - sharpness);
     }
     interior = Math.max(interior, 1);
     const mbLimit = (level + 2) * 2 + interior;
     const innerLimit = level * 2 + interior;
     const hev = level >= 40 ? 2 : (level >= 15 ? 1 : 0);
     const inner = mb.yMode === 4 || mb.hasCoeffs;
     const x0 = mbx * 16, y0 = mby * 16;
     if (mbx > 0) {
      filterEdge(yPlane, yStride, x0, y0, true, 16, mbLimit, interior, hev, true);
      if (filterType === 0) {
       filterEdge(uPlane, uvStride, mbx * 8, mby * 8, true, 8, mbLimit, interior, hev, true);
       filterEdge(vPlane, uvStride, mbx * 8, mby * 8, true, 8, mbLimit, interior, hev, true);
      }
     }
     if (inner) {
      for (const offset of [4, 8, 12]) {
       filterEdge(yPlane, yStride, x0 + offset, y0, true, 16, innerLimit, interior, hev, false);
      }
      if (filterType === 0) {
       filterEdge(uPlane, uvStride, mbx * 8 + 4, mby * 8, true, 8, innerLimit, interior, hev, false);
       filterEdge(vPlane, uvStride, mbx * 8 + 4, mby * 8, true, 8, innerLimit, interior, hev, false);
      }
     }
     if (mby > 0) {
      filterEdge(yPlane, yStride, x0, y0, false, 16, mbLimit, interior, hev, true);
      if (filterType === 0) {
       filterEdge(uPlane, uvStride, mbx * 8, mby * 8, false, 8, mbLimit, interior, hev, true);
       filterEdge(vPlane, uvStride, mbx * 8, mby * 8, false, 8, mbLimit, interior, hev, true);
      }
     }
     if (inner) {
      for (const offset of [4, 8, 12]) {
       filterEdge(yPlane, yStride, x0, y0 + offset, false, 16, innerLimit, interior, hev, false);
      }
      if (filterType === 0) {
       filterEdge(uPlane, uvStride, mbx * 8, mby * 8 + 4, false, 8, innerLimit, interior, hev, false);
       filterEdge(vPlane, uvStride, mbx * 8, mby * 8 + 4, false, 8, innerLimit, interior, hev, false);
      }
     }
    }
   }
  }
  // YUV -> RGB, bilinear chroma upsampling, BT.601 studio range.
  const rgba = new Uint8Array(width * height * 4);
  const sampleChroma = (plane, x, y) => {
   const fx = x / 2 - 0.25, fy = y / 2 - 0.25;
   const x0 = Math.max(0, Math.min(uvStride - 1, Math.floor(fx)));
   const y0 = Math.max(0, Math.min(mbRows * 8 - 1, Math.floor(fy)));
   const x1 = Math.min(uvStride - 1, x0 + 1), y1 = Math.min(mbRows * 8 - 1, y0 + 1);
   const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0));
   const top = plane[y0 * uvStride + x0] * (1 - tx) + plane[y0 * uvStride + x1] * tx;
   const bottom = plane[y1 * uvStride + x0] * (1 - tx) + plane[y1 * uvStride + x1] * tx;
   return top * (1 - ty) + bottom * ty;
  };
  const clip = (value) => clamp255(value >> 6);
  for (let y = 0; y < height; y += 1) {
   for (let x = 0; x < width; x += 1) {
    const luma = yPlane[y * yStride + x];
    const cb = sampleChroma(uPlane, x, y), cr = sampleChroma(vPlane, x, y);
    const at = (y * width + x) * 4;
    rgba[at] = clip(((luma * 19077) >> 8) + ((cr * 26149) >> 8) - 14234);
    rgba[at + 1] = clip(((luma * 19077) >> 8) - ((cb * 6419) >> 8) -
     ((cr * 13320) >> 8) + 8708);
    rgba[at + 2] = clip(((luma * 19077) >> 8) + ((cb * 33050) >> 8) - 17685);
    rgba[at + 3] = 255;
   }
  }
  return { format: 'webp', codec: 'vp8', width, height, data: rgba, alpha: false };
 }

 // -------------------------------------------------------------- container
 // ALPH chunk: one header byte (compression 0/1, filter 0..3), then either
 // filtered raw alpha bytes or a VP8L stream whose green channel is alpha.
 function decodeAlpha(data, width, height) {
  if (!data.length) return fail('alph-empty');
  const compression = data[0] & 3;
  const filter = (data[0] >> 2) & 3;
  const alpha = new Uint8Array(width * height);
  if (compression === 1) {
   const reader = vp8lReader(data, 1);
   const decoded = decodeVp8lStream(reader, width, height);
   if (decoded.error) return decoded;
   for (let i = 0; i < alpha.length; i += 1) alpha[i] = (decoded.pixels[i] >>> 8) & 0xff;
   return { alpha };
  }
  if (compression !== 0) return unsupported('alph-compression-' + compression);
  if (data.length - 1 < width * height) return fail('alph-truncated');
  for (let y = 0; y < height; y += 1) {
   for (let x = 0; x < width; x += 1) {
    const at = y * width + x;
    const raw = data[1 + at];
    const left = x > 0 ? alpha[at - 1] : 0;
    const top = y > 0 ? alpha[at - width] : 0;
    const topLeft = x > 0 && y > 0 ? alpha[at - width - 1] : 0;
    let predicted = 0;
    if (filter === 1) predicted = left;
    else if (filter === 2) predicted = top;
    else if (filter === 3) predicted = Math.max(0, Math.min(255, left + top - topLeft));
    alpha[at] = (raw + predicted) & 0xff;
   }
  }
  return { alpha };
 }
 function applyAlpha(image, alpha) {
  let hasAlpha = false;
  for (let i = 0; i < alpha.length; i += 1) {
   image.data[i * 4 + 3] = alpha[i];
   if (alpha[i] !== 255) hasAlpha = true;
  }
  image.alpha = hasAlpha;
  return image;
 }
 // Decode one still image from its chunks (VP8/VP8L plus optional ALPH).
 function decodeStill(chunks, canvasWidth, canvasHeight) {
  const alph = chunks.find((chunk) => chunk.type === 'ALPH');
  const lossy = chunks.find((chunk) => chunk.type === 'VP8 ');
  const lossless = chunks.find((chunk) => chunk.type === 'VP8L');
  let image;
  if (lossless) image = decodeVp8l(lossless.data);
  else if (lossy) image = decodeVp8(lossy.data);
  else return unsupported('webp-no-image-chunk');
  if (image.error) return image;
  if (alph && lossy) {
   const decoded = decodeAlpha(alph.data, image.width, image.height);
   if (decoded.error) return decoded;
   applyAlpha(image, decoded.alpha);
  }
  if (canvasWidth && (image.width !== canvasWidth || image.height !== canvasHeight)) {
   // The canvas is authoritative in VP8X; a still that disagrees is broken.
   return fail('webp-canvas-mismatch');
  }
  return image;
 }
 function decodeWebP(bytes) {
  if (!isWebP(bytes)) return unsupported('unknown-container');
  const parsed = riffChunks(bytes);
  if (parsed.error) return parsed;
  const chunks = parsed.chunks;
  const extended = chunks.find((chunk) => chunk.type === 'VP8X');
  if (!extended) return decodeStill(chunks, 0, 0);
  if (extended.data.length < 10) return fail('vp8x-short');
  const flags = extended.data[0];
  const canvasWidth = u24le(extended.data, 4) + 1;
  const canvasHeight = u24le(extended.data, 7) + 1;
  if (canvasWidth * canvasHeight > MAX_PIXELS) return { error: 'too-big' };
  const animated = (flags & 0x02) !== 0;
  if (!animated) return decodeStill(chunks, canvasWidth, canvasHeight);
  // Animated: the first frame on a transparent canvas (a menu photo is a
  // still; later frames are intentionally not decoded).
  const frame = chunks.find((chunk) => chunk.type === 'ANMF');
  if (!frame || frame.data.length < 16) return fail('anmf-missing');
  const frameX = u24le(frame.data, 0) * 2, frameY = u24le(frame.data, 3) * 2;
  const frameWidth = u24le(frame.data, 6) + 1, frameHeight = u24le(frame.data, 9) + 1;
  const sub = subChunks(frame.data, 16);
  if (sub.error) return sub;
  const image = decodeStill(sub.chunks, frameWidth, frameHeight);
  if (image.error) return image;
  if (frameX === 0 && frameY === 0 && frameWidth === canvasWidth &&
   frameHeight === canvasHeight) {
   image.animated = true;
   return image;
  }
  const data = new Uint8Array(canvasWidth * canvasHeight * 4);
  for (let y = 0; y < frameHeight && frameY + y < canvasHeight; y += 1) {
   for (let x = 0; x < frameWidth && frameX + x < canvasWidth; x += 1) {
    const src = (y * frameWidth + x) * 4;
    const dst = ((frameY + y) * canvasWidth + frameX + x) * 4;
    data.set(image.data.subarray(src, src + 4), dst);
   }
  }
  return { format: 'webp', codec: image.codec, width: canvasWidth,
   height: canvasHeight, data, alpha: true, animated: true };
 }
 function describeWebP(bytes) {
  if (!isWebP(bytes)) return null;
  const parsed = riffChunks(bytes);
  if (parsed.error) return null;
  const chunks = parsed.chunks;
  const extended = chunks.find((chunk) => chunk.type === 'VP8X');
  if (extended && extended.data.length >= 10) {
   const animated = (extended.data[0] & 0x02) !== 0;
   return { format: 'webp', contentType: 'image/webp', codec: animated ? 'anim' : 'vp8x',
    width: u24le(extended.data, 4) + 1, height: u24le(extended.data, 7) + 1 };
  }
  const lossless = chunks.find((chunk) => chunk.type === 'VP8L');
  if (lossless) {
   const header = vp8lHeader(lossless.data);
   if (!header) return null;
   return { format: 'webp', contentType: 'image/webp', codec: 'vp8l',
    width: header.width, height: header.height };
  }
  const lossy = chunks.find((chunk) => chunk.type === 'VP8 ');
  if (lossy) {
   const header = vp8Header(lossy.data);
   if (!header || header.interframe || !header.width) return null;
   return { format: 'webp', contentType: 'image/webp', codec: 'vp8',
    width: header.width, height: header.height };
  }
  return null;
 }

 const api = {
  isWebP, describe: describeWebP, decode: decodeWebP,
  decodeVp8, decodeVp8l, vp8Header, vp8lHeader, MAX_PIXELS,
 };
 if (isNode) module.exports = api;
 root.MenuPlatformWebP = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
