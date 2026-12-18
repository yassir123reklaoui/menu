// SW: precache shell for offline reopen. Bump VERSION + version.json per deploy.
const VERSION = '18.0.0'; const CACHE = 'menu-v' + VERSION;
const SHELL = ['./','index.html','admin.html','styles.css','manifest.webmanifest','version.json','icon.svg',
 'photos/hero-1.webp','photos/hero-2.webp','photos/hero-3.webp','platform/order-sync.js','platform/funnel.js','platform/guest-sync.js']
 .concat(['money','i18n','store','data','tags','options','cart','order','hours','closures','availability','pricing','guest','stock','favourites','offers','search','filters','menu','orders','ticket','analytics','share','today','print','spreadsheet','status','kitchen','bookings','translations','matrix','close','profiles','tracking','prep','digest','illustrations','costs','health','service','feedback','outbox','pantry','split','pin','dayparts','backup','receiving','backupstate','photos','discovery','inbox','platform-client','guest-account','reorder','offline-queue','focus-trap','app','qr','admin'].map((n) => 'js/' + n + '.js'));
self.addEventListener('install', (e) => {
 e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))));
}); self.addEventListener('activate', (e) => {
 e.waitUntil(caches.keys().then((keys) => Promise.all(
  keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))
 )).then(() => self.clients.claim()));
}); self.addEventListener('message', (e) => {
 if (e.data === 'skip-waiting') self.skipWaiting();
}); self.addEventListener('fetch', (e) => {
 const url = new URL(e.request.url);
 if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('version.json')) return;
 e.respondWith(fetch(e.request).then((res) => {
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
