/* eslint-disable no-restricted-globals */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

const parsePushPayload = (event) => {
  if (!event.data) {
    return {};
  }

  try {
    return event.data.json();
  } catch {
    return { body: event.data.text() };
  }
};

const resolveNotificationUrl = (payload = {}) => {
  if (payload.url) {
    return payload.url;
  }

  const rolePaths = {
    admin: '/admin',
    operations_manager: '/operations-manager',
    excel_uploader: '/excel-uploader',
    accountant: '/accountant',
    technician: '/technician',
    customer_service: '/customer-service',
  };

  const role = String(payload.role || '').trim();
  const basePath = rolePaths[role] || '/signin';
  const relatedOrderId = Number(payload.relatedOrderId || 0);

  if (relatedOrderId > 0 && role === 'technician') {
    return `${basePath}?focusOrder=${relatedOrderId}`;
  }

  if (relatedOrderId > 0 && (role === 'operations_manager' || role === 'admin')) {
    return `${basePath}?focusOrder=${relatedOrderId}`;
  }

  return basePath;
};

self.addEventListener('push', (event) => {
  const payload = parsePushPayload(event);
  const title = payload.title || 'Professional Customer Care';
  const targetUrl = resolveNotificationUrl(payload);
  const options = {
    body: payload.body || payload.message || 'You have a new update.',
    icon: '/meta-app-icon-1024.png',
    badge: '/favicon.svg',
    tag: payload.tag || 'tarkeeb-notification',
    data: {
      url: targetUrl,
      relatedOrderId: payload.relatedOrderId || null,
      role: payload.role || '',
    },
    vibrate: [140, 60, 140],
    renotify: true,
    requireInteraction: false,
    silent: false,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || '/signin', self.location.origin).toString();

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          return client.focus().then(() => {
            if ('navigate' in client) {
              return client.navigate(targetUrl);
            }
            return client;
          });
        }
      }

      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }

      return null;
    })
  );
});
