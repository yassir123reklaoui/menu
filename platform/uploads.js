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
// Round 14 variants: putVariants stores thumb320 / card640 / hero1280 under
// their own stable keys (`<id>-thumb320.ext`, ...). There is no image
// library in this runtime (no canvas/sharp in a Worker or in node --test),
// so each variant key currently holds the SAME bytes as the upload and is
// marked resized:false — the URL contract, storage accounting and console
// choice are real today, and a future resizer (Cloudflare Images / a WASM
// codec) can overwrite the variant keys in place without any URL changing.
(function (root) {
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
 // Shared putVariants over any adapter with put(): validate once (a refused
 // upload writes nothing), then write the same bytes under each variant key.
 async function putVariantsWith(put, input, opts) {
  const ready = prepare(input, opts);
  if (!ready.ok) return ready;
  const variants = {};
  for (const variant of VARIANTS) {
   const key = variantKey(ready.key, variant.name);
   const stored = await put({ key, contentType: ready.contentType, data: ready.data, byteLength: ready.byteLength });
   if (!stored.ok) return stored;
   variants[variant.name] = {
    name: variant.name, width: variant.width, key: stored.key, url: stored.url,
    contentType: stored.contentType, byteLength: stored.byteLength, resized: false,
   };
  }
  const card = variants.card640;
  return {
   ok: true, key: card.key, url: card.url, contentType: ready.contentType,
   byteLength: ready.byteLength, variants, resized: false,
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
  MAX_BYTES, ALLOWED_TYPES, VARIANTS, VARIANT_NAMES, normalizeContentType, byteLengthOf,
  validateUpload, makeKey, publicUrl, variantKey, variantNameOfKey,
  createMemoryUploads, createR2Uploads, createUploads,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformUploads = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
