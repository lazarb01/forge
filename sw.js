// Disciplina service worker. Bump VERSION with every release (must match APP_VERSION in app.js).
// It only manages the app-shell cache; it never touches localStorage (your records).
const VERSION = '2.3.0';
const CACHE = 'forge-shell-' + VERSION;
const FILES = ['./', './index.html', './style.css?v=' + VERSION, './app.js?v=' + VERSION, './manifest.webmanifest', './icon.svg', './apple-touch-icon.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())
));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('forge-shell-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));
// Network first (always the newest version online), cache as offline fallback.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    // a navigation request cannot be re-created with options, so fetch its URL instead
    const net = req.mode === 'navigate' ? new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : new Request(req, { cache: 'no-cache' });
    try {
      const r = await fetch(net);
      if (r.ok) { await c.put(req, r.clone()); return r; }
      return (await c.match(req, { ignoreSearch: req.mode === 'navigate' })) || (req.mode === 'navigate' && await c.match('./index.html')) || r;
    } catch {
      return (await c.match(req, { ignoreSearch: req.mode === 'navigate' })) || (req.mode === 'navigate' && await c.match('./index.html')) || Response.error();
    }
  })());
});
