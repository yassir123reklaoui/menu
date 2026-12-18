// Cloudflare Worker entry: the same API, wired to D1 and R2. Nothing here runs
// in the static app; deploy it when the platform brief's Cloudflare account
// exists.
//
//   wrangler.toml:  main = "platform/worker.js"
//                   [[d1_databases]] binding = "DB" ...
//                   [[r2_buckets]]  binding = "UPLOADS"
//                   vars: UPLOADS_BASE_URL = "https://<worker-host>/api/photos"
//
// Round 13 fixes two round-12 defects in this file:
//   1. It imported `{ createApi }` as a named binding from a CommonJS module,
//      which Node and esbuild both refuse ("Named export 'createApi' not
//      found"), so the Worker entry could not load at all. The modules are
//      imported as namespaces now.
//   2. It read every non-GET body as JSON, so a photo upload (raw bytes) could
//      never arrive. A JSON content type is parsed; anything else is handed
//      over as an ArrayBuffer in `rawBody`.
import apiModule from './api.js';
import d1Module from './d1-store.js';

const { createApi } = apiModule;
const { createD1Store } = d1Module;

function jsonResponse(result) {
 const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(result.headers || {}) };
 return new Response(JSON.stringify(result.body), { status: result.status, headers });
}

function binaryResponse(result) {
 const headers = { 'cache-control': 'public, max-age=31536000, immutable', ...(result.headers || {}) };
 const payload = result.body;
 // An R2 object body carries its own stream; a memory adapter carries bytes.
 if (payload && typeof payload === 'object' && payload.body && typeof payload.body.getReader === 'function') {
  return new Response(payload.body, { status: result.status, headers });
 }
 return new Response(payload, { status: result.status, headers });
}

export default {
 async fetch(request, env) {
  const url = new URL(request.url);
  let body = null;
  let rawBody;
  // DELETE carries a body too (guest delete confirmation), so only the
  // body-less methods skip parsing.
  if (request.method !== 'GET' && request.method !== 'HEAD') {
   const type = (request.headers.get('content-type') || '').toLowerCase();
   if (type.indexOf('application/json') === 0) {
    try { body = await request.json(); } catch (e) { body = null; }
   } else {
    try { rawBody = await request.arrayBuffer(); } catch (e) { rawBody = undefined; }
   }
  }
  const headers = {};
  for (const [key, value] of request.headers.entries()) headers[key.toLowerCase()] = value;
  const store = createD1Store(env.DB);
  // Production by default: reset tokens are never echoed in a response.
  const api = createApi({
   store,
   env,
   uploadsBaseUrl: (env && env.UPLOADS_BASE_URL) || (url.origin + '/api/photos'),
  });
  const result = await api.handle({
   method: request.method,
   path: url.pathname + url.search,
   body,
   rawBody,
   headers,
  });
  if (result && result.binary) return binaryResponse(result);
  if (result && result.status === 204) {
   return new Response(null, { status: 204, headers: result.headers || {} });
  }
  return jsonResponse(result);
 },
};
