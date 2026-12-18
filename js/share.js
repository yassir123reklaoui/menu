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
 // A 32-bit FNV-1a over the payload bytes. The fragment carries it so a
 // single changed character is refused deterministically instead of hoping the
 // JSON happens to break: a deflate stream can decode to the same text after a
 // harmless-looking edit, and a link that silently shows a different menu is
 // worse than one that refuses to open.
 function checksum(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
   hash ^= bytes[i];
   hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
 }
 function withChecksum(bytes) {
  const sum = checksum(bytes), out = new Uint8Array(bytes.length + 4);
  out[0] = (sum >>> 24) & 255; out[1] = (sum >>> 16) & 255;
  out[2] = (sum >>> 8) & 255; out[3] = sum & 255;
  out.set(bytes, 4);
  return out;
 }
 // {ok, bytes} — verifies the leading checksum and returns the payload.
 function verifyChecksum(payload) {
  if (payload.length < 5) return { ok: false };
  const sum = ((payload[0] << 24) | (payload[1] << 16) | (payload[2] << 8) | payload[3]) >>> 0;
  const body = payload.subarray(4);
  if (checksum(body) !== sum) return { ok: false };
  return { ok: true, bytes: body };
 }
 function strip(doc) {
  const clean = JSON.parse(JSON.stringify(doc || {})); let photos = 0;
  for (const item of Array.isArray(clean.items) ? clean.items : []) if (item && item.photo) { delete item.photo; photos += 1; }
  return { doc: clean, photos };
 }
 // Any text in the checksummed envelope: 'J' plain, 'Z' deflated. One
 // implementation for share links and order tracking links, so both refuse a
 // tampered payload the same way.
 async function packText(text) {
  const bytes = toBytes(text), payload = withChecksum(bytes);
  if (typeof CompressionStream === 'function') {
   try {
    const packed = await pipe(payload, CompressionStream);
    if (packed.length + 2 < payload.length) return { fragment: 'Z' + toB64(packed), bytes: payload.length };
   } catch (e) { /* plain below */ }
  }
  return { fragment: 'J' + toB64(payload), bytes: payload.length };
 }
 async function unpackText(fragment) {
  try {
   const raw = String(fragment === undefined || fragment === null ? '' : fragment).trim();
   const tag = raw.charAt(0), body = raw.slice(1);
   if (!body) return { ok: false, error: 'format' };
   if (tag === 'j' || tag === 'z') {
    // Round-3/4 links carry no checksum: still readable, still validated by
    // the caller's validator.
    const bytes = fromB64(body);
    if (!bytes || !bytes.length) return { ok: false, error: 'format' };
    return { ok: true, text: fromBytes(tag === 'z' ? await pipe(bytes, DecompressionStream) : bytes), legacy: true };
   }
   if (tag !== 'J' && tag !== 'Z') return { ok: false, error: 'format' };
   const payload = fromB64(body);
   if (!payload || !payload.length) return { ok: false, error: 'format' };
   const inflated = tag === 'Z' ? await pipe(payload, DecompressionStream) : payload;
   const checked = verifyChecksum(inflated);
   if (!checked.ok) return { ok: false, error: 'checksum' };
   return { ok: true, text: fromBytes(checked.bytes) };
  } catch (e) { return { ok: false, error: 'format' }; }
 }
 async function encode(doc) {
  const stripped = strip(doc), json = JSON.stringify(stripped.doc), bytes = toBytes(json);
  const packed = await packText(json);
  return { fragment: packed.fragment, jsonBytes: bytes.length, photos: stripped.photos,
   length: packed.fragment.length + PREFIX.length };
 }
 async function decode(text, validate) {
  const unpacked = await unpackText(text);
  if (!unpacked.ok) return { ok: false, error: unpacked.error === 'checksum' ? 'tampered' : 'format' };
  try {
   const doc = JSON.parse(unpacked.text);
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
 const api = { PREFIX, MAX_LINK, toB64, fromB64, checksum, packText, unpackText, strip, encode, decode, link, readHash };
 if (isNode) module.exports = api; root.MenuShare = api;
})(typeof window !== 'undefined' ? window : globalThis);
