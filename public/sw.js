// Community Connection service worker.
// Caches only the app shell (code, styles, images) so the app opens fast and shows an offline page.
// API responses hold personal data and are never cached.
const CACHE = 'cc-shell-v10';
const SHELL = ['/', '/index.html', '/app.css', '/pilot.css', '/modern.css', '/refresh.css', '/app.js', '/games.js', '/games2.js', '/games3.js', '/puzzles.css', '/icons.js', '/manifest.webmanifest',
  '/offline.html', '/offline.css', '/img/logo-white.png', '/img/logo-navy.png', '/img/mark-white.png', '/img/sun-white.png', '/img/icon-32.png', '/img/icon-192.png',
  '/img/swoosh-soft2.png', '/img/swoosh-faint2.png'];
SHELL.push('/games4.js'); // knowledge games (Name That Branch, Who to Call, Timeline, Product Match)

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // Never touch personal data, the preview, the kiosk, the private Team Hub or photos.
  if (/^\/(api|preview|kiosk|hub)/.test(url.pathname)) return;
  if (req.mode === 'navigate') {
    // Pages: network first so updates show right away; cached shell, then the offline page, when there's no signal.
    e.respondWith(fetch(req).catch(() => caches.match('/').then(m => m || caches.match('/offline.html'))));
    return;
  }
  if (!SHELL.includes(url.pathname)) return;
  // Code and styles: network first so a new release shows on the next open; cached copy when offline.
  e.respondWith(fetch(req).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return r;
  }).catch(() => caches.match(req)));
});
