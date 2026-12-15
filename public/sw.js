// Community Connection service worker.
// Caches only the app shell (code, styles, images) so the app opens fast and shows an offline page.
// API responses hold personal data and are never cached.
const CACHE = 'cc-shell-v25';
const SHELL = ['/', '/index.html', '/app.css', '/pilot.css', '/modern.css', '/refresh.css', '/app.js', '/activity-compare.js', '/games.js', '/games2.js', '/games3.js', '/puzzles.css', '/icons.js', '/manifest.webmanifest',
  '/offline.html', '/offline.css', '/img/logo-white.png', '/img/logo-navy.png', '/img/mark-white.png', '/img/sun-white.png', '/img/icon-32.png?v=heart1', '/img/icon-192.png?v=heart1',
  '/img/swoosh-soft2.png', '/img/swoosh-faint2.png'];
SHELL.push('/games4.js', '/dash.js', '/mods.js', '/track.js', '/tables.js'); // knowledge games (Name That Branch, Who to Call, Timeline, Product Match)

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
  if (/^\/(api|preview|kiosk|hub|tv)/.test(url.pathname)) return;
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

// App notifications (web push): shift reminders and messages from the bank.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'Community Connection';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '', icon: '/img/icon-192.png?v=heart1', badge: '/img/icon-192.png?v=heart1', tag: d.tag || undefined,
    data: { url: typeof d.url === 'string' && d.url.startsWith('/') ? d.url : '/#/' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/#/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if (c.url.startsWith(self.location.origin) && 'focus' in c) { c.navigate(url).catch(() => {}); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
