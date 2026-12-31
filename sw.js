// SW: precache shell for offline reopen. Bump VERSION + version.json per deploy.
const VERSION = '31.4.1'; const CACHE = 'menu-v' + VERSION;
const SHELL = ['./','index.html','admin.html','styles.css','manifest.webmanifest','version.json','icon.svg',
 'photos/dish-tagine.webp','photos/dish-harira.webp','photos/dish-chebakia.webp','photos/dish-mint-tea.webp','platform/order-sync.js','platform/funnel.js','platform/guest-sync.js',
 'platform/live-board.js','platform/kitchen-analytics.js','platform/dish-history.js','platform/round20.js','platform/round22.js',
 'assets/premium-icons/all.svg','assets/premium-icons/burger.svg','assets/premium-icons/pizza.svg',
 'assets/premium-icons/pasta.svg','assets/premium-icons/salad.svg','assets/premium-icons/dessert.svg',
 'assets/premium-icons/coffee.svg','assets/premium-icons/cart.svg']
 .concat(['money','i18n','ui-state','tables','reservations','payments','customers','store','data','tags','options','cart','order','hours','closures','availability','pricing','guest','stock','favourites','offers','search','filters','menu','orders','ticket','analytics','share','today','print','spreadsheet','status','kitchen','bookings','translations','matrix','close','profiles','tracking','prep','digest','illustrations','render-chunks','costs','health','service','feedback','outbox','pantry','split','pin','dayparts','backup','receiving','backupstate','photos','discovery','inbox','platform-client','guest-account','reorder','offline-queue','focus-trap','delivery','loyalty','branches','menu-import','till','waitlist','round24','premium-assets','motion','app','qr','admin29','admin'].map((n) => 'js/' + n + '.js'));

self.addEventListener('install', (e) => {
 // 31.4.1: precache bypassing the HTTP cache (cache:'reload') so a deploy
 // never fills the new cache with the previous build's files, then activate
 // immediately instead of waiting for every tab to close — that wait was
 // what left returning visitors (and QA) stuck on the old shell + banner.
 e.waitUntil(caches.open(CACHE).then(async (c) => {
  const results = await Promise.allSettled(SHELL.map(async (u) => {
   const res = await fetch(u, { cache: 'reload' });
   if (!res.ok) throw new Error(u + ' ' + res.status);
   await c.put(u, res);
  }));
  const missing = SHELL.filter((u, i) => results[i].status !== 'fulfilled');
  if (missing.length) { const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }); for (const client of clients) client.postMessage({ type: 'precache-holes', missing }); throw new Error('precache holes: ' + missing.join(',')); }
 }).then(() => self.skipWaiting()));
}); self.addEventListener('activate', (e) => {
 e.waitUntil(caches.keys().then((keys) => Promise.all(
  keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))
 )).then(() => self.clients.claim()));
}); self.addEventListener('message', (e) => {
 if (e.data === 'skip-waiting') self.skipWaiting();
 if (e.data === 'clear-caches') e.waitUntil(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))));
});
// Round 19: background sync for the guest's queued offline actions. The worker
// cannot read localStorage, so it wakes every open client and lets the page do
// the replay; a closed page is woken by the browser on its next visit, where
// the online listener replays it. Same tag as app.js's QUEUE_SYNC_TAG.
const QUEUE_SYNC_TAG = 'menu-offline-queue';
self.addEventListener('sync', (e) => {
 if (e.tag !== QUEUE_SYNC_TAG) return;
 e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  .then((list) => {
   for (const client of list) client.postMessage({ type: 'offline-queue', tag: QUEUE_SYNC_TAG });
  }));
}); self.addEventListener('fetch', (e) => {
 const url = new URL(e.request.url);
 if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('version.json') || url.pathname.includes('/api/')) return;
 e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((res) => {
  if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
  return res;
 }).catch(() => caches.match(e.request, { ignoreSearch: true })
  .then((hit) => hit || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
// Round 16: web-push display. Payload shape is notify.js's push object
// ({title, body, tag, data, url}); a malformed payload still shows something
// honest rather than swallowing the buzz.
self.addEventListener('push', (e) => {
 let payload = {};
 try { payload = e.data ? e.data.json() : {}; } catch (err) {
  payload = { title: 'Menu', body: e.data ? e.data.text() : '' };
 }
 const title = payload.title || 'Menu';
 e.waitUntil(self.registration.showNotification(title, {
  body: payload.body || '',
  tag: payload.tag || undefined,
  renotify: false,
  icon: 'icon.svg',
  data: { url: payload.url || (payload.data && payload.data.url) || './', ...(payload.data || {}) },
 }));
});
self.addEventListener('notificationclick', (e) => {
 e.notification.close();
 const url = (e.notification.data && e.notification.data.url) || './';
 e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
  for (const client of list) {
   if ('focus' in client) { client.navigate(url); return client.focus(); }
  }
  return clients.openWindow(url);
 }));
});
