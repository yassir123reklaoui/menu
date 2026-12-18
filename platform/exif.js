// EXIF metadata (round 17, photo pipeline v3): orientation for all eight
// values on JPEG and WebP, and location stripping that can prove it worked.
//
//   const meta = exif.describe(bytes, 'image/jpeg');
//   // { format, hasExif, orientation, hasGps, gps: { lat, lon } | null }
//   const upright = exif.orient(image, meta.orientation);   // RGBA in, RGBA out
//   const clean = exif.strip(bytes, 'image/jpeg');
//   // { ok, bytes, removed: { exif, gps }, contentType }
//
// Rules, stated once:
// - Orientation is applied to decoded pixels, not carried in a tag. Every
//   stored variant is re-encoded without metadata, so a phone photo taken
//   sideways lands upright and the tag that said so is gone.
// - Location is data about the guest's table, not about the dish. Every
//   stored byte (a re-encoded variant, or an original kept because this
//   runtime cannot decode it) leaves without an EXIF GPS block.
// - Stripping is structural: the APP1 Exif segment, the PNG eXIf chunk and
//   the RIFF EXIF/XMP chunks are removed and the container is rebuilt with
//   correct lengths. When the structure cannot be rebuilt the result says
//   `ok:false` and the caller must refuse the upload rather than store it.
// - Pure: no clock, no I/O, no network.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;

 const ORIENTATION_TAG = 0x0112;
 const GPS_IFD_TAG = 0x8825;
 const EXIF_IFD_TAG = 0x8769;

 function ascii(bytes, at, length) {
  let out = '';
  for (let i = 0; i < length && at + i < bytes.length; i += 1) out += String.fromCharCode(bytes[at + i]);
  return out;
 }
 function u16(bytes, at, little) {
  if (at + 2 > bytes.length) return null;
  return little ? (bytes[at] | (bytes[at + 1] << 8)) : ((bytes[at] << 8) | bytes[at + 1]);
 }
 function u32(bytes, at, little) {
  if (at + 4 > bytes.length) return null;
  return little
   ? (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0
   : ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
 }

 // ------------------------------------------------------------ TIFF / IFD ---
 // parseTiff(bytes) -> { little, ifd0: [{tag,type,count,valueOffset}], gps: [] }
 // Only what orientation and location need: the entry tables, read lazily.
 function parseTiff(bytes) {
  if (!bytes || bytes.length < 8) return null;
  const order = ascii(bytes, 0, 2);
  if (order !== 'II' && order !== 'MM') return null;
  const little = order === 'II';
  if (u16(bytes, 2, little) !== 42) return null;
  const ifd0Offset = u32(bytes, 4, little);
  if (ifd0Offset === null || ifd0Offset + 2 > bytes.length) return null;
  const readIfd = (offset) => {
   if (offset === null || offset + 2 > bytes.length) return null;
   const count = u16(bytes, offset, little);
   if (count === null || count > 512) return null;
   const entries = [];
   for (let i = 0; i < count; i += 1) {
    const at = offset + 2 + i * 12;
    if (at + 12 > bytes.length) break;
    entries.push({
     tag: u16(bytes, at, little),
     type: u16(bytes, at + 2, little),
     count: u32(bytes, at + 4, little),
     valueAt: at + 8,
    });
   }
   return entries;
  };
  const valueOf = (entry) => {
   // Types 3 (SHORT) and 4 (LONG) with count 1 live inline; that covers
   // orientation and the GPS pointer, which is all this module reads.
   if (!entry) return null;
   if (entry.type === 3 && entry.count >= 1) return u16(bytes, entry.valueAt, little);
   if (entry.type === 4 && entry.count >= 1) return u32(bytes, entry.valueAt, little);
   return null;
  };
  const rationalAt = (offset) => {
   if (offset === null || offset + 8 > bytes.length) return null;
   const num = u32(bytes, offset, little);
   const den = u32(bytes, offset + 4, little);
   if (!den) return null;
   return num / den;
  };
  // A GPS coordinate is 1..3 rationals (degrees, minutes, seconds), stored
  // out of line; combine them the way the reference is meant to be read.
  const rational = (entry) => {
   if (!entry || entry.type !== 5) return null;
   const offset = u32(bytes, entry.valueAt, little);
   if (offset === null) return null;
   const parts = [];
   for (let i = 0; i < Math.min(3, entry.count || 1); i += 1) {
    const value = rationalAt(offset + i * 8);
    if (value === null) break;
    parts.push(value);
   }
   if (!parts.length) return null;
   let total = parts[0];
   if (parts.length > 1) total += parts[1] / 60;
   if (parts.length > 2) total += parts[2] / 3600;
   return total;
  };
  const ifd0 = readIfd(ifd0Offset) || [];
  const find = (entries, tag) => entries.find((entry) => entry.tag === tag) || null;
  const gpsPointer = valueOf(find(ifd0, GPS_IFD_TAG));
  const gpsEntries = gpsPointer === null ? [] : (readIfd(gpsPointer) || []);
  const gpsFind = (tag) => gpsEntries.find((entry) => entry.tag === tag) || null;
  const typeSize = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
  const refOf = (entry) => {
   if (!entry) return '';
   const size = (typeSize[entry.type] || 1) * (entry.count || 1);
   // A value that fits in the four-byte value field is stored inline; only a
   // longer one is a pointer into the block.
   if (size <= 4) return ascii(bytes, entry.valueAt, 1);
   const offset = u32(bytes, entry.valueAt, little);
   if (offset === null) return '';
   return ascii(bytes, offset, 1);
  };
  const latRef = refOf(gpsFind(1));
  const lonRef = refOf(gpsFind(3));
  const lat = rational(gpsFind(2));
  const lon = rational(gpsFind(4));
  const orientation = valueOf(find(ifd0, ORIENTATION_TAG));
  const hasExifIfd = valueOf(find(ifd0, EXIF_IFD_TAG)) !== null;
  return {
   little,
   orientation: orientation && orientation >= 1 && orientation <= 8 ? orientation : 1,
   hasExif: ifd0.length > 0,
   hasExifIfd,
   gpsEntries: gpsEntries.length,
   gps: lat !== null && lon !== null ? {
    lat: latRef === 'S' ? -lat : lat,
    lon: lonRef === 'W' ? -lon : lon,
   } : null,
  };
 }

 // ------------------------------------------------------------- containers --
 function jpegSegments(bytes) {
  // Walk the marker chain up to SOS. Each entry keeps the marker byte and the
  // segment payload bounds so a rebuild can copy everything it keeps verbatim.
  const segments = [];
  let at = 2;
  while (at + 4 <= bytes.length) {
   if (bytes[at] !== 0xff) return { error: 'bad-jpeg', at };
   const marker = bytes[at + 1];
   if (marker === 0xd9) { segments.push({ marker, start: at, end: at + 2, payload: null }); return { segments, sos: null }; }
   if (marker === 0xda) {
    const length = u16(bytes, at + 2, false);
    if (length === null) return { error: 'bad-jpeg', at };
    segments.push({ marker, start: at, end: at + 2 + length, payload: bytes.subarray(at + 4, at + 2 + length) });
    return { segments, sos: at + 2 + length };
   }
   if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
    segments.push({ marker, start: at, end: at + 2, payload: null });
    at += 2;
    continue;
   }
   const length = u16(bytes, at + 2, false);
   if (length === null || length < 2) return { error: 'bad-jpeg', at };
   segments.push({ marker, start: at, end: at + 2 + length, payload: bytes.subarray(at + 4, at + 2 + length) });
   at += 2 + length;
  }
  return { error: 'bad-jpeg', at };
}
 function isExifApp1(segment) {
  if (!segment || segment.marker !== 0xe1 || !segment.payload || segment.payload.length < 6) return false;
  return ascii(segment.payload, 0, 4) === 'Exif' && segment.payload[4] === 0 && segment.payload[5] === 0;
 }
 function isXmpApp1(segment) {
  if (!segment || segment.marker !== 0xe1 || !segment.payload) return false;
  const head = ascii(segment.payload, 0, 28);
  return head.indexOf('http://ns.adobe.com/xap/1.0/') !== -1;
}
 function riffChunks(bytes) {
  if (bytes.length < 12) return { error: 'bad-riff' };
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return { error: 'bad-riff' };
  const chunks = [];
  let at = 12;
  while (at + 8 <= bytes.length) {
   const type = ascii(bytes, at, 4);
   const size = u32(bytes, at + 4, true);
   if (size === null) return { error: 'bad-riff' };
   const end = at + 8 + size + (size % 2);
   chunks.push({ type, size, start: at, dataStart: at + 8, end: Math.min(end, bytes.length) });
   at = end;
   if (type === 'IEND') break;
  }
  return { chunks };
 }
 function pngChunksOf(bytes) {
  const chunks = [];
  let at = 8;
  while (at + 8 <= bytes.length) {
   const length = u32(bytes, at, false);
   if (length === null) return null;
   const type = ascii(bytes, at + 4, 4);
   const end = at + 12 + length;
   if (end > bytes.length + 4) return null;
   chunks.push({ type, length, start: at, dataStart: at + 8, end: Math.min(end, bytes.length) });
   at = end;
   if (type === 'IEND') break;
  }
  return chunks;
 }

 // describe(bytes, contentType?) -> {format, hasExif, orientation, hasGps, gps}
 function describe(bytes, contentType) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const empty = { format: 'unknown', hasExif: false, orientation: 1, hasGps: false, gps: null };
  if (!view.length) return empty;
  if (view[0] === 0xff && view[1] === 0xd8 && view[2] === 0xff) {
   const walked = jpegSegments(view);
   if (walked.error) return { ...empty, format: 'jpeg' };
   const exifSegment = walked.segments.find(isExifApp1);
   const tiff = exifSegment ? parseTiff(exifSegment.payload.subarray(6)) : null;
   return {
    format: 'jpeg',
    hasExif: !!exifSegment,
    hasXmp: walked.segments.some(isXmpApp1),
    orientation: tiff ? tiff.orientation : 1,
    hasGps: !!(tiff && tiff.gps),
    gps: tiff ? tiff.gps : null,
    gpsEntries: tiff ? tiff.gpsEntries : 0,
   };
  }
  if (view.length > 12 && ascii(view, 0, 4) === 'RIFF' && ascii(view, 8, 4) === 'WEBP') {
   const parsed = riffChunks(view);
   if (parsed.error) return { ...empty, format: 'webp' };
   const exifChunk = parsed.chunks.find((chunk) => chunk.type === 'EXIF');
   let tiff = null;
   if (exifChunk) {
    const payload = view.subarray(exifChunk.dataStart, exifChunk.dataStart + exifChunk.size);
    const hasPrefix = payload.length > 6 && ascii(payload, 0, 4) === 'Exif';
    tiff = parseTiff(hasPrefix ? payload.subarray(6) : payload);
   }
   return {
    format: 'webp',
    hasExif: !!exifChunk,
    hasXmp: parsed.chunks.some((chunk) => chunk.type === 'XMP '),
    orientation: tiff ? tiff.orientation : 1,
    hasGps: !!(tiff && tiff.gps),
    gps: tiff ? tiff.gps : null,
    gpsEntries: tiff ? tiff.gpsEntries : 0,
   };
  }
  if (view.length > 8 && view[0] === 0x89 && view[1] === 0x50 && view[2] === 0x4e && view[3] === 0x47) {
   const chunks = pngChunksOf(view);
   if (!chunks) return { ...empty, format: 'png' };
   const exifChunk = chunks.find((chunk) => chunk.type === 'eXIf');
   const tiff = exifChunk
    ? parseTiff(view.subarray(exifChunk.dataStart, exifChunk.dataStart + exifChunk.length))
    : null;
   return {
    format: 'png',
    hasExif: !!exifChunk,
    orientation: tiff ? tiff.orientation : 1,
    hasGps: !!(tiff && tiff.gps),
    gps: tiff ? tiff.gps : null,
    gpsEntries: tiff ? tiff.gpsEntries : 0,
   };
  }
  return empty;
 }

 // ---------------------------------------------------------------- orient ---
 // orient(image, orientation) -> { width, height, data, orientation, swapped }
 // Applies one of the eight EXIF orientations to decoded RGBA pixels. Values
 // outside 1..8 are treated as 1 (an unknown tag is not a reason to rotate).
 function orient(image, orientation) {
  const value = Number.isInteger(orientation) && orientation >= 1 && orientation <= 8 ? orientation : 1;
  if (!image || !image.data) return image;
  if (value === 1) return { ...image, orientation: 1, swapped: false };
  const { width, height, data } = image;
  const swapped = value >= 5;
  const outWidth = swapped ? height : width;
  const outHeight = swapped ? width : height;
  const out = new Uint8Array(outWidth * outHeight * 4);
  const place = (sx, sy) => {
   let dx; let dy;
   if (value === 2) { dx = width - 1 - sx; dy = sy; }
   else if (value === 3) { dx = width - 1 - sx; dy = height - 1 - sy; }
   else if (value === 4) { dx = sx; dy = height - 1 - sy; }
   else if (value === 5) { dx = sy; dy = sx; }
   else if (value === 6) { dx = height - 1 - sy; dy = sx; }
   else if (value === 7) { dx = height - 1 - sy; dy = width - 1 - sx; }
   else { dx = sy; dy = width - 1 - sx; }
   const src = (sy * width + sx) * 4;
   const dst = (dy * outWidth + dx) * 4;
   out[dst] = data[src];
   out[dst + 1] = data[src + 1];
   out[dst + 2] = data[src + 2];
   out[dst + 3] = data[src + 3];
  };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) place(x, y);
  return { ...image, width: outWidth, height: outHeight, data: out, orientation: value, swapped };
 }

 // ----------------------------------------------------------------- strip ---
 function stripJpeg(bytes) {
  const walked = jpegSegments(bytes);
  if (walked.error) return { ok: false, reason: 'bad-jpeg' };
  const kept = [new Uint8Array([0xff, 0xd8])];
  let removed = { exif: 0, xmp: 0 };
  for (const segment of walked.segments) {
   if (isExifApp1(segment)) { removed.exif += 1; continue; }
   if (isXmpApp1(segment)) { removed.xmp += 1; continue; }
   kept.push(bytes.subarray(segment.start, segment.end));
  }
  if (walked.sos !== null) kept.push(bytes.subarray(walked.sos));
  return { ok: true, bytes: concat(kept), removed };
 }
 function stripPng(bytes) {
  const chunks = pngChunksOf(bytes);
  if (!chunks) return { ok: false, reason: 'bad-png' };
  const kept = [bytes.subarray(0, 8)];
  let removed = { exif: 0, xmp: 0 };
  for (const chunk of chunks) {
   if (chunk.type === 'eXIf') { removed.exif += 1; continue; }
   kept.push(bytes.subarray(chunk.start, chunk.end));
  }
  return { ok: true, bytes: concat(kept), removed };
 }
 function stripWebp(bytes) {
  const parsed = riffChunks(bytes);
  if (parsed.error) return { ok: false, reason: 'bad-riff' };
  let removed = { exif: 0, xmp: 0 };
  const pieces = [];
  for (const chunk of parsed.chunks) {
   if (chunk.type === 'EXIF') { removed.exif += 1; continue; }
   if (chunk.type === 'XMP ') { removed.xmp += 1; continue; }
   let data = bytes.subarray(chunk.dataStart, chunk.dataStart + chunk.size);
   if (chunk.type === 'VP8X' && data.length >= 1) {
    // Clear the EXIF (0x08) and XMP (0x04) flag bits so the container does
    // not claim metadata it no longer carries.
    const flags = data[0] & ~0x0c;
    data = new Uint8Array(data);
    data[0] = flags;
   }
   // A RIFF chunk header is the four-byte type then the little-endian size;
   // odd sizes carry one pad byte. (The outer RIFF/WEBP header is written
   // once, after every chunk is in hand.)
   const size = data.length;
   const header = new Uint8Array(8);
   for (let i = 0; i < 4; i += 1) header[i] = chunk.type.charCodeAt(i);
   header[4] = size & 0xff; header[5] = (size >> 8) & 0xff;
   header[6] = (size >> 16) & 0xff; header[7] = (size >> 24) & 0xff;
   pieces.push(header, data);
   if (size % 2) pieces.push(new Uint8Array([0]));
  }
  const body = concat(pieces);
  const out = new Uint8Array(12 + body.length);
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  const riffSize = 4 + body.length;
  out[4] = riffSize & 0xff; out[5] = (riffSize >> 8) & 0xff;
  out[6] = (riffSize >> 16) & 0xff; out[7] = (riffSize >> 24) & 0xff;
  out.set([0x57, 0x45, 0x42, 0x50], 8);
  out.set(body, 12);
  return { ok: true, bytes: out, removed };
 }
 function concat(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
 }
 // strip(bytes, contentType?) -> {ok, bytes, removed:{exif,xmp}, contentType}
 // Removes the EXIF (and XMP) blocks from a JPEG, PNG or WebP container.
 // A container this module cannot walk comes back `ok:false` so the caller
 // can refuse the upload instead of storing metadata it cannot vouch for.
 function strip(bytes, contentType) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const type = String(contentType || '').toLowerCase();
  if (view.length > 3 && view[0] === 0xff && view[1] === 0xd8) {
   const result = stripJpeg(view);
   return { ...result, contentType: 'image/jpeg' };
  }
  if (view.length > 8 && view[0] === 0x89 && view[1] === 0x50) {
   const result = stripPng(view);
   return { ...result, contentType: 'image/png' };
  }
  if (view.length > 12 && ascii(view, 0, 4) === 'RIFF') {
   const result = stripWebp(view);
   return { ...result, contentType: 'image/webp' };
  }
  if (type === 'image/jpeg' || type === 'image/png' || type === 'image/webp') {
   return { ok: false, reason: 'unreadable-container', contentType: type };
  }
  return { ok: false, reason: 'unknown-container', contentType: type };
 }

 // hasLocation(bytes, contentType?) -> boolean: does any GPS block survive?
 function hasLocation(bytes, contentType) {
  return describe(bytes, contentType).hasGps;
 }

 const api = { describe, orient, strip, hasLocation, parseTiff, jpegSegments, riffChunks, ORIENTATION_TAG };
 if (isNode) module.exports = api;
 root.MenuPlatformExif = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
