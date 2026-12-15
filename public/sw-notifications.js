// Service Worker notification click handler for LAEMA CRM
// Focuses minimized browser/PWA window and navigates to the relevant conversation.

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            client.postMessage({
              type: 'LAEMA_NOTIFICATION_CLICK',
              targetSection: data.targetSection || 'caixa',
              targetId: data.targetId || null,
            });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow('/');
        }
        return undefined;
      })
  );
});
