/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js');

// Firebase web configuration is loaded from URL query params passed during SW registration
// so no project keys are hardcoded in the worker file.
const params = new URL(self.location.href).searchParams;
const config = {
  apiKey: params.get('apiKey') || '',
  authDomain: params.get('authDomain') || '',
  projectId: params.get('projectId') || '',
  storageBucket: params.get('storageBucket') || '',
  messagingSenderId: params.get('messagingSenderId') || '',
  appId: params.get('appId') || '',
};

if (config.apiKey && config.projectId && config.messagingSenderId && config.appId) {
  firebase.initializeApp(config);
  const messaging = firebase.messaging();

  messaging.onBackgroundMessage((payload) => {
    const title = (payload.notification && payload.notification.title) || 'Workledger Update';
    const body = (payload.notification && payload.notification.body) || 'You have a new notification.';
    const targetView = (payload.data && payload.data.targetView) || 'overview';

    self.registration.showNotification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: { targetView },
    });
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetView = (event.notification.data && event.notification.data.targetView) || 'overview';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.postMessage({ type: 'FCM_NOTIFICATION_CLICK', targetView });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(`/?view=${encodeURIComponent(targetView)}`);
      }
      return undefined;
    }),
  );
});
