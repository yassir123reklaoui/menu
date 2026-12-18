// Cloudflare Worker entry: the same API, wired to D1. Nothing here runs in the
// static app; deploy it when the platform brief's Cloudflare account exists.
//
//   import worker from './platform/worker.js';
//   wrangler.toml:  main = "platform/worker.js"
//                   [[d1_databases]] binding = "DB" ...
//
// This file deliberately has no build step and no dependency: it is an ES
// module that imports the sibling modules directly, so `wrangler dev` and the
// tests read the same code.
import { createApi } from './api.js';
import { createD1Store } from './d1-store.js';

function jsonResponse(result) {
 const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
 return new Response(JSON.stringify(result.body), { status: result.status, headers });
}

export default {
 async fetch(request, env) {
  const url = new URL(request.url);
  let body = null;
  if (request.method !== 'GET' && request.method !== 'DELETE') {
   try { body = await request.json(); } catch (e) { body = null; }
  }
  const headers = {};
  for (const [key, value] of request.headers.entries()) headers[key.toLowerCase()] = value;
  const store = createD1Store(env.DB);
  // Production by default: reset tokens are never echoed in a response.
  const api = createApi({ store, env: (env && env.ENVIRONMENT) || 'production' });
  const result = await api.handle({
   method: request.method,
   path: url.pathname + url.search,
   body,
   headers,
  });
  return jsonResponse(result);
 },
};
