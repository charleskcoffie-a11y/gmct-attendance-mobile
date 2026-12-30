// Loaded into the service worker (see vite.config.ts). The push itself carries no text, so
// no names or amounts pass through Google, Apple or Microsoft, or show on a locked phone.
self.addEventListener('push', (event) => {
  event.waitUntil(self.registration.showNotification('Ghana Methodist Church of Toronto', {
    body: 'Thank you for your contribution. We have recorded it. Tap to see it in GMCT Connect.',
    icon: new URL('notification-icon.png', self.registration.scope).href,
    tag: 'contribution',
    renotify: true,
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // The opt-out page for emails is part of the same site but is not the app.
    const app = windows.find((client) => !client.url.includes('/email-preferences'));
    if (app) {
      try {
        await app.focus();
        return;
      } catch { /* open a new window instead */ }
    }
    await self.clients.openWindow(self.registration.scope);
  })());
});
