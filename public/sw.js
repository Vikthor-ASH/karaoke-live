// Doar notificări. Coada se citește mereu de pe server, deci nu se păstrează copii vechi.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* fără conținut */ }
  e.waitUntil(self.registration.showNotification(d.title ?? 'Karaoke Live', {
    body: d.body ?? '', icon: '/icon-192.png', badge: '/icon-192.png', tag: d.tag ?? 'rand', renotify: true,
    vibrate: [200, 100, 200], data: { url: d.url ?? '/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = open.find((c) => new URL(c.url).pathname === '/');
    return w ? w.focus() : self.clients.openWindow(e.notification.data.url);
  })());
});
