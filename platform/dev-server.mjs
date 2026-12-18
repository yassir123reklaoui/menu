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
 let raw = '';
 for await (const chunk of req) raw += chunk;
 let body = null;
 if (raw) { try { body = JSON.parse(raw); } catch (e) { body = null; } }
 const result = await api.handle({
  method: req.method,
  path: req.url,
  body,
  headers: { authorization: req.headers.authorization || '' },
 });
 res.writeHead(result.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
 res.end(JSON.stringify(result.body, null, 2));
});

server.listen(PORT, HOST, () => {
 console.log('Menu platform (in-memory) on http://' + HOST + ':' + PORT);
 console.log('Demo owner: ' + DEMO.email + ' / ' + DEMO.password);
 console.log('Try: curl http://' + HOST + ':' + PORT + '/api/restaurants');
});
