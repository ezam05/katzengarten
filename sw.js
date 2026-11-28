// sw.js – damit die App auch ohne Internet startet (und sich sauber installieren lässt).
// Netz zuerst: online immer der neuste Stand. Ohne Netz kommt die zuletzt gespeicherte Kopie.
// Anfragen an den Server (api/) werden nie gespeichert.

const CACHE = 'katzengarten-v5';
const ZIEL = 'katzengarten-ziel'; // Seite, die eine Mitteilung auf diesem Gerät öffnet (uhr.html setzt sie)
const START = [
  './', 'index.html', 'uhr.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/arten.js', 'js/katze.js', 'js/regeln.js', 'js/ton.js',
  'bilder/hintergrund.webp', 'bilder/icons/icon-192.png', 'bilder/icons/icon-180.png',
  'ton/miau1.m4a', 'ton/miau2.m4a', 'ton/miau3.m4a', 'ton/miau4.m4a',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(START)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((namen) => Promise.all(namen.filter((n) => n !== CACHE && n !== ZIEL).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.includes('/api/')) return;
  const eigene = url.origin === self.location.origin || url.hostname.endsWith('fonts.googleapis.com') || url.hostname.endsWith('fonts.gstatic.com');
  if (!eigene) return;
  e.respondWith(
    fetch(e.request)
      .then((antwort) => {
        if (antwort.ok) {
          const kopie = antwort.clone();
          caches.open(CACHE).then((c) => c.put(e.request, kopie));
        }
        return antwort;
      })
      .catch(async () => (await caches.match(e.request, { ignoreSearch: true }))
        || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error())),
  );
});

// Mitteilung, wenn eine Freundin anstupst (api/push.js) oder die Katze erinnert (api/erinnern.js)
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data?.json() || {}; } catch { d = { text: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.titel || 'Katzengarten 💧', {
    body: d.text || 'Trink was! Dein Kätzchen wartet auf Milch 🍼',
    icon: 'bilder/icons/icon-192.png',
    badge: 'bilder/icons/icon-192.png',
    tag: d.tag || 'anstupsen',
    renotify: true,
  }));
});

// Antippen der Mitteilung öffnet die App (oder holt sie nach vorne)
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const fenster = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const offen = fenster.find((f) => f.url.startsWith(self.registration.scope));
    if (offen) return offen.focus();
    // auf dem Computer: die Seite mit der Katze vom Handy (uhr.html mit Link), sonst die App
    const ziel = await (await caches.open(ZIEL)).match('ziel');
    return self.clients.openWindow(ziel ? await ziel.text() : './');
  })());
});
