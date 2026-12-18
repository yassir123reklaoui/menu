// Share: the whole menu in a URL fragment, no backend. Dish photos are left out
// by policy and the link reports how many; an over-long menu is refused with
// its size instead of producing a link that silently drops data.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const PREFIX = 'm=', MAX_LINK = 8000, ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
 function toBytes(text) { return new TextEncoder().encode(text); }
 function fromBytes(bytes) { return new TextDecoder().decode(bytes); }
 function toB64(bytes) {
  let out = '', i = 0;
  for (; i + 2 < bytes.length; i += 3) {
   const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
   out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63] + ALPHABET[(n >> 6) & 63] + ALPHABET[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) { const n = bytes[i] << 16; out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63]; }
  else if (rest === 2) { const n = (bytes[i] << 16) | (bytes[i + 1] << 8); out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63] + ALPHABET[(n >> 6) & 63]; }
  return out;
 }
 function fromB64(text) {
  if (typeof text !== 'string' || /[^A-Za-z0-9_-]/.test(text)) return null;
  const out = []; let buffer = 0, bits = 0;
  for (const ch of text) {
   const value = ALPHABET.indexOf(ch); if (value < 0) return null;
   buffer = (buffer << 6) | value; bits += 6;
   if (bits >= 8) { bits -= 8; out.push((buffer >> bits) & 255); }
  }
  return Uint8Array.from(out);
 }
 async function pipe(bytes, Ctor) {
  const stream = new Blob([bytes]).stream().pipeThrough(new Ctor('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
 }
 function strip(doc) {
  const clean = JSON.parse(JSON.stringify(doc || {})); let photos = 0;
  for (const item of Array.isArray(clean.items) ? clean.items : []) if (item && item.photo) { delete item.photo; photos += 1; }
  return { doc: clean, photos };
 }
 async function encode(doc) {
  const stripped = strip(doc), json = JSON.stringify(stripped.doc), bytes = toBytes(json);
  let fragment = null;
  if (typeof CompressionStream === 'function') {
   try { const packed = await pipe(bytes, CompressionStream); if (packed.length + 2 < bytes.length) fragment = 'z' + toB64(packed); } catch (e) { /* plain below */ }
  }
  if (!fragment) fragment = 'j' + toB64(bytes);
  return { fragment, jsonBytes: bytes.length, photos: stripped.photos, length: fragment.length + PREFIX.length };
 }
 async function decode(text, validate) {
  try {
   const raw = String(text === undefined || text === null ? '' : text).trim();
   const tag = raw.charAt(0), body = raw.slice(1);
   if ((tag !== 'z' && tag !== 'j') || !body) return { ok: false, error: 'format' };
   const bytes = fromB64(body); if (!bytes || !bytes.length) return { ok: false, error: 'format' };
   const json = fromBytes(tag === 'z' ? await pipe(bytes, DecompressionStream) : bytes);
   const doc = JSON.parse(json);
   if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.restaurant) return { ok: false, error: 'format' };
   if (validate && !validate(doc)) return { ok: false, error: 'invalid' };
   return { ok: true, doc };
  } catch (e) { return { ok: false, error: 'format' }; }
 }
 function link(base, fragment) { return String(base || '').replace(/#.*$/, '') + '#' + PREFIX + fragment; }
 function readHash(hash) {
  const text = String(hash || '').replace(/^#/, '');
  return text.slice(0, PREFIX.length) === PREFIX ? text.slice(PREFIX.length) : '';
 }
 const api = { PREFIX, MAX_LINK, toB64, fromB64, strip, encode, decode, link, readHash };
 if (isNode) module.exports = api; root.MenuShare = api;
})(typeof window !== 'undefined' ? window : globalThis);
