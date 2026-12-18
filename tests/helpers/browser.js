// Headless-Chrome harness for the round-20 review fixes.
//
// One static + API server on an ephemeral loopback port (the same
// createApi/seed the platform tests use, with a fake mailer), and one fresh
// Chrome profile per test so localStorage and the service worker start clean.
// A test that needs a browser skips when no Chrome binary is installed: the
// app has no browser dependency, this harness only proves what a guest or an
// owner actually sees.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createMemoryStore } = require('../../platform/memory-store.js');
const { createApi } = require('../../platform/api.js');
const { seedDemo } = require('../../platform/seed.js');
const mail = require('../../platform/mail.js');

const ROOT = path.join(__dirname, '..', '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function chromeBinary() {
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    const found = spawnSync('which', [name], { encoding: 'utf8' });
    if (found.status === 0 && String(found.stdout).trim()) return String(found.stdout).trim();
  }
  return '';
}

function staticFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  const wanted = clean === '/' ? '/index.html' : clean;
  const full = path.join(ROOT, path.normalize(wanted).replace(/^(\.\.[/\\])+/, ''));
  if (!full.startsWith(ROOT)) return null;
  try {
    if (!fs.statSync(full).isFile()) return null;
    return full;
  } catch (e) {
    return null;
  }
}

// startServer() -> {origin, api, store, sent, close()}
async function startServer(opts) {
  const given = opts || {};
  let now = given.nowMs || Date.now();
  const store = createMemoryStore({ now: () => now });
  await seedDemo(store, { nowMs: now });
  const sent = [];
  const mailer = mail.createMailer({ send: async (message) => { sent.push(message); return { id: 'm' + sent.length }; } });
  const api = createApi({ store, now: () => now, local: true, env: {}, mailer });
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    const headers = {};
    for (const [key, value] of Object.entries(req.headers)) headers[key.toLowerCase()] = value;
    if (req.url.split('?')[0].indexOf('/api/') === 0) {
      let body = null;
      if (raw) { try { body = JSON.parse(raw); } catch (e) { body = null; } }
      const result = await api.handle({ method: req.method, path: req.url, body, rawBody: Buffer.concat(chunks), headers });
      if (result && result.binary) {
        res.writeHead(result.status, result.headers || {});
        res.end(Buffer.isBuffer(result.body) ? result.body : Buffer.from(result.body));
        return;
      }
      res.writeHead(result.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(result.headers || {}) });
      res.end(JSON.stringify(result.body));
      return;
    }
    const file = staticFile(req.url);
    if (!file) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    origin: 'http://127.0.0.1:' + port,
    api, store, sent,
    advance: (ms) => { now += ms; },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

// openBrowser() -> page | null (null when Chrome is not installed)
async function openBrowser(opts) {
  const given = opts || {};
  const binary = chromeBinary();
  if (!binary) return null;
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-chrome-'));
  const proc = spawn(binary, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + userDir,
    '--window-size=' + (given.width || 390) + ',' + (given.height || 844),
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('chrome did not start in 20s')), 20000);
    proc.stderr.on('data', (chunk) => {
      buffer += String(chunk);
      const match = buffer.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
    proc.on('exit', () => { clearTimeout(timer); reject(new Error('chrome exited before DevTools was ready')); });
  });
  let target = null;
  for (let i = 0; i < 100 && !target; i += 1) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      target = list.find((entry) => entry.type === 'page') || null;
    } catch (e) { /* not listening yet */ }
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('chrome exposed no page target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
      else entry.resolve(message.result);
    } else if (message.method) {
      events.push(message);
    }
  };
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: given.width || 390, height: given.height || 844, deviceScaleFactor: 1, mobile: (given.width || 390) < 600,
  });
  const page = {
    events,
    send,
    async goto(url, waitMs) {
      await send('Page.navigate', { url });
      await sleep(waitMs === undefined ? 1500 : waitMs);
    },
    async evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception ? result.exceptionDetails.exception.description : 'evaluate failed');
      return result.result.value;
    },
    async waitFor(expression, timeoutMs) {
      const deadline = Date.now() + (timeoutMs || 8000);
      while (Date.now() < deadline) {
        const value = await page.evaluate(expression);
        if (value) return value;
        await sleep(100);
      }
      return page.evaluate(expression);
    },
    requests() {
      return events.filter((entry) => entry.method === 'Network.requestWillBeSent')
        .map((entry) => ({ method: entry.params.request.method, url: entry.params.request.url, postData: entry.params.request.postData || '' }));
    },
    async screenshot(file) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
      return file;
    },
    async close() {
      try { ws.close(); } catch (e) { /* already closed */ }
      try { proc.kill('SIGKILL'); } catch (e) { /* already gone */ }
      // Chrome writes its profile as it exits; give it a moment and tolerate a
      // profile that is still settling rather than failing a passing test.
      await sleep(150);
      try { fs.rmSync(userDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* temp dir */ }
    },
  };
  return page;
}

module.exports = { chromeBinary, startServer, openBrowser, sleep };
