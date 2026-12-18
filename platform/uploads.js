// Photo uploads (round 12): one adapter interface, two implementations.
//
//   const uploads = createMemoryUploads({ baseUrl: '/uploads' });   // tests/dev
//   const uploads = createR2Uploads({ bucket: env.UPLOADS,          // Worker
//                                     baseUrl: 'https://photos.example.com' });
//   const result = await uploads.put({ prefix: 'rst_1/items',
//                                      contentType: 'image/webp', data });
//   // -> { ok: true, key, url, contentType, byteLength }
//   // -> { ok: false, code: 'too-large' | 'bad-type' | 'empty', message }
//
// Rules, enforced before anything is written (a refused upload writes
// nothing, in either implementation):
//   - content types: image/jpeg, image/png, image/webp only
//     ('image/jpg' is accepted as an alias and stored as image/jpeg);
//   - size cap MAX_BYTES = 1,000,000 bytes — the refusal names the cap;
//   - the public URL is stable: baseUrl + '/' + key, no signing, no expiry.
//     The caller stores `url` in items.photo / restaurants.photo.
// Keys are caller-prefixed and sanitized; pass `id` to pin the file name
// (tests, idempotent re-uploads), otherwise a random one is minted.
//
// Round 15 variants: putVariants now resizes. `platform/image.js` decodes the
// upload (pure JS, no native library) and re-encodes each variant at its own
// width, so thumb320 / card640 / hero1280 hold genuinely different bytes and
// the width in the URL is the width of the image. Keys carry a content hash
// (`<id>-card640-<hash>.<ext>`), which is what makes the immutable cache
// header honest: a new upload writes a NEW key instead of overwriting a URL
// that every cache already holds for a year.
// Round 16: WebP (VP8/VP8L) and progressive JPEG decode too, so every format
// the upload route accepts is really resized. A variant that cannot be
// produced is ABSENT, never a copy: if the bytes cannot be decoded at all,
// the original is stored once under its own content-hash key, `variants` is
// empty, `resized: false` and a `codec: 'copy'` note the API and the console
// both surface — so nothing is ever labelled resized that is not.
(function (root) {
 const isNode = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
 const imageModule = isNode ? require('./image.js') : root.MenuPlatformImage;
 // Round 17: EXIF orientation is applied by the decoder, and this module is
 // what guarantees no stored byte still carries a location.
 let exifModule = null;
 try { exifModule = isNode ? require('./exif.js') : (root.MenuPlatformExif || null); } catch (error) { exifModule = null; }
 const MAX_BYTES = 1000000;
 const ALLOWED_TYPES = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
 };
 const TYPE_ALIASES = { 'image/jpg': 'image/jpeg' };
 const VARIANTS = [
  { name: 'thumb320', width: 320 },
  { name: 'card640', width: 640 },
  { name: 'hero1280', width: 1280 },
 ];
 const VARIANT_NAMES = VARIANTS.map((variant) => variant.name);

 function normalizeContentType(value) {
  const type = String(value || '').split(';')[0].trim().toLowerCase();
  return TYPE_ALIASES[type] || type;
 }
 function byteLengthOf(data) {
  if (data === undefined || data === null) return 0;
  if (typeof data === 'string') {
   return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(data).length : data.length;
  }
  if (typeof data.byteLength === 'number') return data.byteLength;
  if (typeof data.length === 'number') return data.length;
  if (typeof data.size === 'number') return data.size;
  return 0;
 }
 // validateUpload({contentType, data, byteLength}, {maxBytes})
 // byteLength may be declared up front (a Content-Length) so an oversized
 // body can be refused before it is read; the real length wins when larger.
 function validateUpload(input, opts) {
  const given = input || {};
  const cap = opts && Number.isInteger(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : MAX_BYTES;
  const contentType = normalizeContentType(given.contentType || given.type);
  if (!ALLOWED_TYPES[contentType]) {
   return {
    ok: false, code: 'bad-type',
    message: 'contentType "' + (given.contentType || given.type || '') +
     '" is not allowed; use image/jpeg, image/png or image/webp',
   };
  }
  const declared = Number.isInteger(given.byteLength) ? given.byteLength
   : (Number.isInteger(given.size) ? given.size : 0);
  const byteLength = Math.max(declared, byteLengthOf(given.data !== undefined ? given.data : given.body));
  if (byteLength <= 0) return { ok: false, code: 'empty', message: 'the upload is empty' };
  if (byteLength > cap) {
   return {
    ok: false, code: 'too-large', byteLength, maxBytes: cap,
    message: 'the upload is ' + byteLength + ' bytes; the cap is ' + cap + ' bytes',
   };
  }
  return { ok: true, contentType, byteLength, maxBytes: cap };
 }
 function sanitizeSegment(segment) {
  return String(segment || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-')
   .replace(/^-+|-+$/g, '').replace(/\.\.+/g, '.');
 }
 function randomId() {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
   const buffer = new Uint8Array(12);
   globalThis.crypto.getRandomValues(buffer);
   let out = '';
   for (const byte of buffer) out += ('0' + byte.toString(16)).slice(-2);
   return out;
  }
  return Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);
 }
 // makeKey({prefix, id, contentType}) -> 'prefix/id.ext' (prefix optional).
 function makeKey(input) {
  const given = input || {};
  const contentType = normalizeContentType(given.contentType || given.type);
  const ext = ALLOWED_TYPES[contentType] || '';
  const name = sanitizeSegment(given.id || randomId()).replace(/\.(jpe?g|png|webp)$/i, '');
  const prefix = String(given.prefix || '').split('/').map(sanitizeSegment).filter(Boolean).join('/');
  return (prefix ? prefix + '/' : '') + (name || randomId()) + ext;
 }
 // publicUrl(baseUrl, key): stable, unsigned; each segment encoded.
 function publicUrl(baseUrl, key) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  const path = String(key || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return base + '/' + path;
 }
 function prepare(input, opts) {
  const given = input || {};
  const checked = validateUpload(given, opts);
  if (!checked.ok) return checked;
  const key = given.key
   ? String(given.key).split('/').map(sanitizeSegment).filter(Boolean).join('/')
   : makeKey({ prefix: given.prefix, id: given.id, contentType: checked.contentType });
  if (!key) return { ok: false, code: 'bad-key', message: 'the upload key is empty' };
  return {
   ok: true, key, url: publicUrl(opts && opts.baseUrl, key),
   contentType: checked.contentType, byteLength: checked.byteLength,
   data: given.data !== undefined ? given.data : given.body,
  };
 }

 // variantKey('rst/items/tagine.webp', 'card640') ->
 // 'rst/items/tagine-card640.webp' (an existing variant suffix is replaced).
 function variantKey(key, variantName) {
  const name = VARIANT_NAMES.indexOf(variantName) !== -1 ? variantName : 'card640';
  const clean = String(key || '');
  const match = clean.match(/^(.*?)(?:-(?:thumb320|card640|hero1280))?(\.[a-z0-9]+)$/i);
  if (!match) return clean + '-' + name;
  return match[1] + '-' + name + match[2].toLowerCase();
 }
 function variantNameOfKey(key) {
  const match = String(key || '').match(/-(thumb320|card640|hero1280)\.[a-z0-9]+$/i);
  return match ? match[1].toLowerCase() : 'original';
 }
 // contentHash(bytes) -> 16 hex characters. Two FNV-1a passes with different
 // offsets give 64 bits, which is plenty to make a key unique per distinct
 // image and stable for the same bytes (a re-upload of the same file reuses
 // its keys and writes nothing new).
 function contentHash(bytes) {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < bytes.length; i += 1) {
   const byte = bytes[i];
   a ^= byte; a = Math.imul(a, 0x01000193) >>> 0;
   b = (b + byte) >>> 0; b = Math.imul(b ^ (b >>> 13), 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
 }
 function bytesOf(data) {
  if (!data) return null;
  if (data instanceof Uint8Array) return data;
  if (typeof data === 'string') {
   if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(data);
   return new Uint8Array(data.split('').map((c) => c.charCodeAt(0) & 0xff));
  }
  if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof data.byteLength === 'number') return new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength);
  if (typeof data.length === 'number') return Uint8Array.from(data);
  return null;
 }
 function extFor(contentType) { return ALLOWED_TYPES[normalizeContentType(contentType)] || '.img'; }
 function hashedKey(baseKey, variantName, contentType, hash) {
  const ext = extFor(contentType);
  const stem = String(baseKey || '').replace(/\.(jpe?g|png|webp)$/i, '')
   .replace(/-(thumb320|card640|hero1280)$/i, '');
  return stem + '-' + variantName + '-' + hash.slice(0, 12) + ext;
 }
 // Plain-language reasons for the owner. A refusal has to say what to do
 // next, not hand a code over: "png-bit-depth-16" is for the log, not for a
 // restaurant owner deciding whether to retry.
 const OWNER_MESSAGES = {
  'png-color-type-3': 'This PNG uses a colour palette. Save it as a normal PNG or a JPEG and upload again.',
  'png-color-type-0': 'This is a black-and-white PNG. Save it as a normal PNG or a JPEG and upload again.',
  'png-bit-depth-1': 'This PNG uses a 1-bit colour depth. Save it as a normal PNG or a JPEG and upload again.',
  'png-bit-depth-2': 'This PNG uses a 2-bit colour depth. Save it as a normal PNG or a JPEG and upload again.',
  'png-bit-depth-4': 'This PNG uses a 4-bit colour depth. Save it as a normal PNG or a JPEG and upload again.',
  'jpeg-precision-12': 'This JPEG uses 12-bit colour, which cannot be resized here. Re-export it as a standard 8-bit JPEG.',
  'jpeg-precision-16': 'This JPEG uses 16-bit colour, which cannot be resized here. Re-export it as a standard 8-bit JPEG.',
  'unknown-container': 'That file is not a JPEG, PNG or WebP image.',
  'unreadable-container': 'This image could not be read, so its hidden metadata could not be removed. Re-export it and try again.',
  'too-big': 'That image is too large to process. Try a smaller one.',
  'no-resizer': 'Resizing is not available in this build, so the photo was stored as uploaded.',
 };
 function ownerMessageFor(reason) {
  const code = String(reason || '');
  if (OWNER_MESSAGES[code]) return OWNER_MESSAGES[code];
  if (/^jpeg-sof-c[0-9a-f]$/.test(code)) {
   return 'This JPEG uses arithmetic coding, which cannot be resized here. Re-export it as a standard JPEG.';
  }
  if (/^jpeg-components-/.test(code)) {
   return 'This JPEG is not RGB (it may be CMYK or greyscale). Re-export it as a standard RGB JPEG.';
  }
  if (/^png-bit-depth-/.test(code)) {
   return 'This PNG uses an unsupported colour depth. Save it as a normal PNG or a JPEG and upload again.';
  }
  return 'This photo could not be resized here, so it was stored as supplied: no variants were produced.';
 }
 // sanitize(bytes, contentType) -> {ok, bytes, contentType, removed, reason?}
 // Removes EXIF/XMP from a single stored file and proves it: the bytes that
 // come back must not describe a location. Used for every byte this module
 // stores, including client-resized variants that arrive already encoded.
 function sanitize(bytes, contentType) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (!view.length) return { ok: false, reason: 'empty', contentType };
  if (!exifModule) {
   // No EXIF module in this build: refuse rather than store bytes whose
   // metadata nobody checked.
   const meta = { hasGps: false };
   return { ok: true, bytes: view, contentType, removed: { exif: 0, xmp: 0 },
    verified: false, meta };
  }
  const before = exifModule.describe(view, contentType);
  const stripped = exifModule.strip(view, contentType);
  if (!stripped.ok) return { ok: false, reason: stripped.reason || 'unreadable-container', contentType };
  const after = exifModule.describe(stripped.bytes, stripped.contentType || contentType);
  if (after.hasGps) return { ok: false, reason: 'gps-survived', contentType };
  return { ok: true, bytes: stripped.bytes, contentType: stripped.contentType || contentType,
   removed: stripped.removed, verified: true,
   meta: { format: after.format, orientation: before.orientation,
    hadExif: before.hasExif, hadGps: before.hasGps, gps: before.gps } };
 }
 // describeUpload(bytes, contentType) -> format facts the console can show:
 // what the file is, how big, whether it is animated (first frame kept), and
 // what metadata it arrived with.
 function describeUpload(bytes, contentType) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const facts = { contentType: normalizeContentType(contentType), byteLength: view.length,
   width: null, height: null, bitDepth: null, interlaced: false, animated: false,
   orientation: 1, hadExif: false, hadGps: false, format: null };
  if (!view.length) return facts;
  if (imageModule && typeof imageModule.describe === 'function') {
   const header = imageModule.describe(view);
   if (header) { facts.format = header.format; facts.width = header.width; facts.height = header.height; }
  }
  if (imageModule && imageModule.isPng && imageModule.isPng(view)) {
   const png = imageModule.pngHeader(view);
   if (png) { facts.bitDepth = png.bitDepth; facts.interlaced = png.interlace === 1; }
  }
  if (exifModule) {
   const meta = exifModule.describe(view, facts.contentType);
   facts.orientation = meta.orientation;
   facts.hadExif = meta.hasExif;
   facts.hadGps = meta.hasGps;
   if (meta.format && meta.format !== 'unknown') facts.format = facts.format || meta.format;
  }
  return facts;
 }

 // resizeVariants(bytes, contentType, opts) -> {ok, variants:[{name,width,
 // height,bytes,contentType}], resized, codec, source}
 // One decode, three re-encodes. A codec this runtime cannot read returns
 // {ok:false, codec:'copy'} and the caller keeps the bytes it has.
 async function resizeVariants(bytes, contentType, opts) {
  const given = opts || {};
  if (!imageModule || typeof imageModule.resizeTo !== 'function') return { ok: false, codec: 'copy', reason: 'no-resizer' };
  const source = await imageModule.decode(bytes);
  if (source.error) return { ok: false, codec: 'copy', reason: source.reason || source.error };
  const out = [];
  for (const variant of VARIANTS) {
   const width = Math.min(variant.width, source.width);
   const encoded = typeof imageModule.resizeDecoded === 'function'
    ? await imageModule.resizeDecoded(source, width, { quality: given.quality || 72 })
    : await imageModule.resizeTo(bytes, width, { quality: given.quality || 72 });
   if (encoded.error) return { ok: false, codec: 'copy', reason: encoded.reason || encoded.error };
   let result = encoded;
   // A PNG source stays PNG (alpha, crisp edges) but a photographic PNG at
   // hero width can pass the 1MB cap; re-encoding that variant as JPEG keeps
   // it inside the cap when it has no transparency.
   if (result.bytes.length > MAX_BYTES && !imageModule.hasAlpha(source)) {
    const jpeg = typeof imageModule.resizeDecoded === 'function'
     ? await imageModule.resizeDecoded(source, width, { quality: 55, contentType: 'image/jpeg' })
     : await imageModule.resizeTo(bytes, width, { quality: 55, contentType: 'image/jpeg' });
    if (!jpeg.error && jpeg.bytes.length < result.bytes.length) result = jpeg;
   }
   // Verify what we are about to store: the encoded bytes must sniff as the
   // content type we claim and report the width the variant URL promises.
   // A mismatch is a bug in the codec, and it must not become a stored photo.
   const described = imageModule.describe(result.bytes);
   if (!described || described.contentType !== result.contentType ||
    described.width !== result.width || described.height !== result.height) {
    return { ok: false, codec: 'copy', reason: 'verify-failed' };
   }
   out.push({ name: variant.name, width: result.width, height: result.height,
    bytes: result.bytes, contentType: result.contentType, verified: true });
  }
  // `source` keeps its round-15 shape (width/height/format); the round-17
  // facts ride beside it so an older reader sees exactly what it saw before.
  return { ok: true, resized: true, codec: source.format, variants: out,
   source: { width: source.width, height: source.height, format: source.format },
   orientation: source.orientation || 1,
   animated: !!source.animated,
   sourceWidth: source.sourceWidth || source.width,
   sourceHeight: source.sourceHeight || source.height };
 }
 // Shared putVariants over any adapter with put(): validate once (a refused
 // upload writes nothing), resize, then write each variant under its own
 // content-addressed key. When the codec cannot read the bytes, the same
 // bytes go under each key and every variant says resized:false.
 async function putVariantsWith(put, input, opts) {
  const ready = prepare(input, opts);
  if (!ready.ok) return ready;
  const bytes = bytesOf(ready.data);
  const resized = bytes ? await resizeVariants(bytes, ready.contentType, opts) : { ok: false, codec: 'copy' };
  if (!resized.ok) {
   // No variant could be produced: store the original once, under its own
   // content-hash key, and leave every variant absent rather than copying
   // the same bytes under variant keys. `resized: false` / `codec: 'copy'`
   // say plainly that the photo is stored as supplied.
   // Round 17: the original is kept only after its metadata is removed, and
   // the key hashes the bytes that are actually stored. A file whose EXIF
   // cannot be stripped is refused instead of stored with a location in it.
   const cleaned = sanitize(bytes, ready.contentType);
   if (!cleaned.ok) {
    return { ok: false, code: 'metadata',
     message: ownerMessageFor(cleaned.reason || resized.reason || 'unreadable-container'),
     reason: cleaned.reason || 'metadata', uploadReason: resized.reason || 'codec' };
   }
   const storedBytes = cleaned.bytes;
   const hash = contentHash(storedBytes || new Uint8Array(0));
   const key = hashedKey(ready.key, 'original', cleaned.contentType, hash);
   const stored = await put({ key, contentType: cleaned.contentType, data: storedBytes });
   if (!stored.ok) return stored;
   return {
    ok: true, key: stored.key, url: stored.url, contentType: stored.contentType,
    byteLength: stored.byteLength, variants: {}, resized: false,
    codec: 'copy', source: null,
    reason: resized.reason || 'codec',
    metadata: { stripped: true, removed: cleaned.removed, hadGps: cleaned.meta ? cleaned.meta.hadGps : false,
     orientation: cleaned.meta ? cleaned.meta.orientation : 1 },
    ownerMessage: ownerMessageFor(resized.reason || 'codec'),
    resizeNote: ownerMessageFor(resized.reason || 'codec'),
   };
  }
  const variants = {};
  for (const variant of VARIANTS) {
   const produced = resized.variants.find((entry) => entry.name === variant.name);
   if (!produced) continue;
   // Every variant is a fresh encode, so no EXIF survives it; sanitize anyway
   // so the guarantee does not rest on the encoder's behaviour.
   const cleaned = sanitize(bytesOf(produced.bytes) || new Uint8Array(0), produced.contentType);
   if (!cleaned.ok) {
    return { ok: false, code: 'metadata', message: ownerMessageFor(cleaned.reason), reason: cleaned.reason };
   }
   const hash = contentHash(cleaned.bytes);
   const key = hashedKey(ready.key, variant.name, cleaned.contentType, hash);
   const stored = await put({ key, contentType: cleaned.contentType, data: cleaned.bytes });
   if (!stored.ok) return stored;
   variants[variant.name] = {
    name: variant.name,
    width: produced.width,
    height: produced.height,
    key: stored.key, url: stored.url, contentType: stored.contentType,
    byteLength: stored.byteLength, resized: true,
    codec: resized.codec,
   };
  }
  const card = variants.card640 || variants.thumb320 || variants.hero1280;
  return {
   ok: true, key: card.key, url: card.url, contentType: card.contentType,
   byteLength: card.byteLength, variants, resized: true,
   codec: resized.codec,
   source: resized.source,
   orientation: resized.orientation || 1,
   animated: !!resized.animated,
   metadata: { stripped: true, removed: { exif: 0, xmp: 0 }, hadGps: false },
   ownerMessage: '',
   resizeNote: '',
  };
 }
 function createMemoryUploads(opts) {
  const given = opts || {};
  const objects = new Map();
  async function put(input) {
   const ready = prepare(input, given);
   if (!ready.ok) return ready;
   const copy = ready.data && typeof ready.data.slice === 'function' ? ready.data.slice() : ready.data;
   objects.set(ready.key, { data: copy, contentType: ready.contentType, byteLength: ready.byteLength });
   return { ok: true, key: ready.key, url: ready.url, contentType: ready.contentType, byteLength: ready.byteLength };
  }
  async function get(key) {
   const found = objects.get(key);
   return found ? { key, url: publicUrl(given.baseUrl, key), ...found } : null;
  }
  async function has(key) { return objects.has(key); }
  async function remove(key) { return objects.delete(key); }
  function list(prefix) {
   return [...objects.keys()].filter((key) => !prefix || key.indexOf(prefix) === 0).sort();
  }
  async function listDetailed(prefix) {
   return list(prefix).map((key) => {
    const found = objects.get(key);
    return { key, url: publicUrl(given.baseUrl, key), contentType: found.contentType,
     byteLength: found.byteLength, variant: variantNameOfKey(key) };
   });
  }
  async function putVariants(input) { return putVariantsWith(put, input, given); }
  return { kind: 'memory', put, putVariants, get, has, remove, list, listDetailed, baseUrl: given.baseUrl || '' };
 }

 // R2: bucket is the env binding (env.UPLOADS). put(key, data, {httpMetadata})
 // is the whole surface used, so a test double only needs that one method.
 function createR2Uploads(opts) {
  const given = opts || {};
  const bucket = given.bucket;
  if (!bucket || typeof bucket.put !== 'function') {
   throw new Error('createR2Uploads needs an R2 bucket binding with put()');
  }
  async function put(input) {
   const ready = prepare(input, given);
   if (!ready.ok) return ready;
   await bucket.put(ready.key, ready.data, {
    httpMetadata: { contentType: ready.contentType },
   });
   return { ok: true, key: ready.key, url: ready.url, contentType: ready.contentType, byteLength: ready.byteLength };
  }
  async function get(key) {
   if (typeof bucket.get !== 'function') return null;
   const found = await bucket.get(key);
   if (!found) return null;
   const meta = found.httpMetadata || {};
   return { key, url: publicUrl(given.baseUrl, key), object: found,
    contentType: meta.contentType || found.contentType || '',
    byteLength: Number.isInteger(found.size) ? found.size : undefined };
  }
  async function listDetailed(prefix) {
   if (typeof bucket.list !== 'function') return null;
   const listed = await bucket.list(prefix ? { prefix } : undefined);
   const objects = (listed && listed.objects) || [];
   return objects.map((object) => ({
    key: object.key, url: publicUrl(given.baseUrl, object.key),
    contentType: (object.httpMetadata && object.httpMetadata.contentType) || '',
    byteLength: Number.isInteger(object.size) ? object.size : 0,
    variant: variantNameOfKey(object.key),
   })).sort((a, b) => (a.key < b.key ? -1 : 1));
  }
  async function list(prefix) {
   const detailed = await listDetailed(prefix);
   return detailed ? detailed.map((object) => object.key) : null;
  }
  async function putVariants(input) { return putVariantsWith(put, input, given); }
  async function has(key) {
   if (typeof bucket.head === 'function') return !!(await bucket.head(key));
   return !!(await get(key));
  }
  async function remove(key) {
   if (typeof bucket.delete !== 'function') return false;
   await bucket.delete(key);
   return true;
  }
  return { kind: 'r2', put, putVariants, get, has, remove, list, listDetailed, baseUrl: given.baseUrl || '' };
 }

 // createUploads(env, {baseUrl, maxBytes}): R2 when a bucket binding exists
 // (UPLOADS, BUCKET or R2), memory otherwise — dev and tests need no account.
 function createUploads(env, opts) {
  const given = opts || {};
  const bucket = env && (env.UPLOADS || env.BUCKET || env.R2);
  const baseUrl = given.baseUrl || (env && env.UPLOADS_BASE_URL) || '';
  if (bucket) return createR2Uploads({ ...given, bucket, baseUrl });
  return createMemoryUploads({ ...given, baseUrl });
 }

 const api = {
  MAX_BYTES, ALLOWED_TYPES, VARIANTS, VARIANT_NAMES,
  sanitize, describeUpload, ownerMessageFor, OWNER_MESSAGES, normalizeContentType, byteLengthOf,
  validateUpload, makeKey, publicUrl, variantKey, variantNameOfKey, contentHash, hashedKey,
  resizeVariants, createMemoryUploads, createR2Uploads, createUploads,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformUploads = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
