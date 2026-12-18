// SW: precache shell for offline reopen. Bump VERSION + version.json per deploy.
const VERSION = '14.0.1'; const CACHE = 'menu-v' + VERSION;
const SHELL = ['./','index.html','admin.html','styles.css','manifest.webmanifest','version.json','icon.svg',
 'photos/hero-1.webp','photos/hero-2.webp','photos/hero-3.webp','platform/order-sync.js','platform/funnel.js','platform/guest-sync.js']
 .concat(['money','i18n','store','data','tags','options','cart','order','hours','closures','availability','pricing','guest','stock','favourites','offers','search','filters','menu','orders','ticket','analytics','share','today','print','spreadsheet','status','kitchen','bookings','translations','matrix','close','profiles','tracking','prep','digest','illustrations','costs','health','service','feedback','outbox','pantry','split','pin','dayparts','backup','receiving','backupstate','photos','discovery','inbox','platform-client','guest-account','reorder','app','qr','admin'].map((n) => 'js/' + n + '.js'));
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
