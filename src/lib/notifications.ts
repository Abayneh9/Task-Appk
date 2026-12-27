import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { addDoc, collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, db } from './firebase';
import type { AppView, NotificationType } from '../types';

export interface ForegroundPushPayload {
  title: string;
  body: string;
  targetView: AppView;
}

function hashTokenId(token: string): string {
  // Deterministic safe Firestore doc ID matching ^[a-zA-Z0-9_\-]+$
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < token.length; i++) {
    const ch = token.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `tok_${part1}${part2}_${token.length}`;
}

async function saveFcmToken(
  uid: string,
  token: string,
  platform: 'web' | 'android' | 'ios',
): Promise<void> {
  if (!token || token.length < 10) return;
  const docId = hashTokenId(`${uid}_${token}`);
  await setDoc(doc(db, 'fcmTokens', docId), {
    uid,
    token: token.slice(0, 512),
    platform,
    deviceLabel: (typeof navigator !== 'undefined' ? navigator.userAgent : platform).slice(0, 120),
    updatedAt: serverTimestamp(),
  });
}

export async function registerPushNotifications(
  uid: string,
  onForegroundMessage: (payload: ForegroundPushPayload) => void,
  onNotificationClick?: (targetView: AppView) => void,
): Promise<{ status: 'granted' | 'denied' | 'unsupported' | 'needs_vapid'; message: string }> {
  // Native Android / iOS via Capacitor PushNotifications plugin
  if (Capacitor.isNativePlatform()) {
    try {
      let perm = await PushNotifications.checkPermissions();
      if (perm.receive === 'prompt') {
        perm = await PushNotifications.requestPermissions();
      }
      if (perm.receive !== 'granted') {
        return {
          status: 'denied',
          message: 'Notification permission was denied on this device.',
        };
      }

      await PushNotifications.removeAllListeners();

      await PushNotifications.addListener('registration', async (tokenObj) => {
        const platform = Capacitor.getPlatform() === 'ios' ? 'ios' : 'android';
        await saveFcmToken(uid, tokenObj.value, platform);
      });

      await PushNotifications.addListener('pushNotificationReceived', (notification) => {
        const targetView = (notification.data?.targetView as AppView) || 'overview';
        onForegroundMessage({
          title: notification.title || 'Workledger Update',
          body: notification.body || 'You have a new update.',
          targetView,
        });
      });

      await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        const targetView =
          (action.notification.data?.targetView as AppView) || 'overview';
        if (onNotificationClick) {
          onNotificationClick(targetView);
        } else {
          onForegroundMessage({
            title: action.notification.title || 'Workledger',
            body: action.notification.body || '',
            targetView,
          });
        }
      });

      await PushNotifications.register();
      return {
        status: 'granted',
        message: 'Native push notifications enabled for this device.',
      };
    } catch (error) {
      return {
        status: 'unsupported',
        message:
          error instanceof Error ? error.message : 'Native push registration failed.',
      };
    }
  }

  // Web Browser FCM Push
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return {
      status: 'unsupported',
      message: 'This browser does not support push notifications.',
    };
  }

  const supported = await isSupported().catch(() => false);
  if (!supported) {
    return {
      status: 'unsupported',
      message: 'Firebase Cloud Messaging is not supported in this browser context.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      status: 'denied',
      message: 'Browser notification permission was denied.',
    };
  }

  const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined)?.trim();
  if (!vapidKey) {
    return {
      status: 'needs_vapid',
      message:
        'Browser alerts enabled while open. Add VITE_FIREBASE_VAPID_KEY in .env to activate background FCM push tokens.',
    };
  }

  try {
    const queryParams = new URLSearchParams({
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      projectId: firebaseConfig.projectId,
      storageBucket: firebaseConfig.storageBucket,
      messagingSenderId: firebaseConfig.messagingSenderId,
      appId: firebaseConfig.appId,
    });

    const swReg = await navigator.serviceWorker.register(
      `/firebase-messaging-sw.js?${queryParams.toString()}`,
    );

    const messaging = getMessaging();
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swReg,
    });

    if (token) {
      await saveFcmToken(uid, token, 'web');
    }

    onMessage(messaging, (payload) => {
      const targetView = (payload.data?.targetView as AppView) || 'overview';
      onForegroundMessage({
        title: payload.notification?.title || 'Workledger Update',
        body: payload.notification?.body || 'You have a new update.',
        targetView,
      });
    });

    return {
      status: 'granted',
      message: 'Foreground and background FCM push notifications enabled.',
    };
  } catch (error) {
    return {
      status: 'unsupported',
      message:
        error instanceof Error ? error.message : 'Unable to register FCM service worker.',
    };
  }
}

export function showBrowserNotification(
  title: string,
  body: string,
  targetView: AppView = 'overview',
): void {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted' ||
    document.visibilityState !== 'hidden'
  ) {
    return;
  }

  // Android Chrome requires ServiceWorkerRegistration.showNotification()
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (reg) {
          return reg.showNotification(title, {
            body,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            data: { targetView },
          });
        }
        new Notification(title, { body, icon: '/pwa-192x192.png' });
        return undefined;
      })
      .catch(() => {
        try {
          new Notification(title, { body, icon: '/pwa-192x192.png' });
        } catch {
          // Ignore environments blocking direct Notification constructor
        }
      });
    return;
  }

  try {
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
    });
  } catch {
    // Ignore environments requiring ServiceWorker showNotification
  }
}

export async function isPushPermissionAlreadyGranted(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const perm = await PushNotifications.checkPermissions();
      return perm.receive === 'granted';
    } catch {
      return false;
    }
  }
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    Notification.permission === 'granted'
  );
}

export async function dispatchNotificationEvent(params: {
  recipientId: string;
  senderName: string;
  type: NotificationType;
  title: string;
  body: string;
  targetView: AppView;
  entityId?: string;
}): Promise<void> {
  const currentUid = auth.currentUser?.uid;
  if (!currentUid || !params.recipientId) return;

  try {
    await addDoc(collection(db, 'notifications'), {
      recipientId: params.recipientId,
      senderId: currentUid,
      senderName: (params.senderName || 'Workledger').slice(0, 120),
      type: params.type,
      title: params.title.slice(0, 160),
      body: params.body.slice(0, 500),
      targetView: params.targetView,
      entityId: (params.entityId || '').slice(0, 128),
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking: notification writes never break core task/chat/payment mutations
  }
}
