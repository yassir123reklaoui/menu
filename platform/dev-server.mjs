// Local platform server: the API over the in-memory store, on node:http, with
// the demo restaurant seeded. `npm run platform` then:
//   curl http://localhost:8787/api/restaurants
//   curl -X POST http://localhost:8787/api/sessions -d '{"email":"owner@cafe-atlas.test","password":"atlas-demo-2026"}'
// It listens on loopback only and talks to nothing else.
import http from 'node:http';
import { createRequire } from 'node:module';
// The platform modules are CommonJS so `node --test` can require them
// directly; this loader is how an ES module reaches the same code.
const require = createRequire(import.meta.url);
const { createApi } = require('./api.js');
const { createMemoryStore } = require('./memory-store.js');
const { seedDemo, DEMO } = require('./seed.js');

const PORT = Number(process.env.PORT || 8787);
const HOST = '127.0.0.1';

const store = createMemoryStore();
await seedDemo(store);
// local:true — password-reset tokens are returned in the response here,
// because no email is sent; the Worker never enables this.
const api = createApi({ store, seeded: true, local: true });

const server = http.createServer(async (req, res) => {
 const chunks = [];
 for await (const chunk of req) chunks.push(chunk);
 const raw = Buffer.concat(chunks).toString('utf8');
 let body = null;
 if (raw) { try { body = JSON.parse(raw); } catch (e) { body = null; } }
 const headers = {};
 for (const [key, value] of Object.entries(req.headers)) headers[key.toLowerCase()] = value;
 // Round 13: every header goes through (CORS preflight reads origin), a
 // non-JSON body arrives as bytes (photo upload), and a binary answer (the
 // served photo) is written as bytes rather than JSON.
 let rawBody;
 if (!/^application\/json/i.test(String(req.headers['content-type'] || ''))) {
  rawBody = Buffer.concat(chunks);
 }
 const result = await api.handle({ method: req.method, path: req.url, body, rawBody, headers });
 if (result && result.binary) {
  res.writeHead(result.status, result.headers || {});
  res.end(Buffer.isBuffer(result.body) ? result.body : Buffer.from(result.body));
  return;
 }
 if (result && result.status === 204) { res.writeHead(204, result.headers || {}); res.end(); return; }
 res.writeHead(result.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(result.headers || {}) });
 res.end(JSON.stringify(result.body, null, 2));
});

server.listen(PORT, HOST, () => {
 console.log('Menu platform (in-memory) on http://' + HOST + ':' + PORT);
 console.log('Demo owner: ' + DEMO.email + ' / ' + DEMO.password);
 console.log('Try: curl http://' + HOST + ':' + PORT + '/api/restaurants');
});
