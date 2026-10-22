const IOS_DEVICE_REGEX = /iphone|ipad|ipod/i;
let registrationPromise = null;

const serviceWorkerUrl = `${process.env.PUBLIC_URL || ''}/service-worker.js`;

const urlBase64ToUint8Array = (base64String) => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = `${base64String}${padding}`.replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let index = 0; index < rawData.length; index += 1) {
    outputArray[index] = rawData.charCodeAt(index);
  }

  return outputArray;
};

export const isStandaloneApp = () => {
  if (typeof window === 'undefined') {
    return false;
  }

  return Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
      window.navigator?.standalone === true
  );
};

export const isIosInstallableDevice = () => {
  if (typeof navigator === 'undefined') {
    return false;
  }

  return IOS_DEVICE_REGEX.test(String(navigator.userAgent || ''));
};

export const supportsServiceWorker = () =>
  typeof window !== 'undefined' && typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

export const supportsBrowserPush = () =>
  supportsServiceWorker() && typeof window !== 'undefined' && 'PushManager' in window;

export const registerAppServiceWorker = async () => {
  if (!supportsServiceWorker()) {
    return null;
  }

  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker.register(serviceWorkerUrl).catch((error) => {
      registrationPromise = null;
      throw error;
    });
  }

  return registrationPromise;
};

export const unregisterAppServiceWorkers = async () => {
  registrationPromise = null;

  if (!supportsServiceWorker()) {
    return [];
  }

  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((registration) => registration.unregister()));
  return registrations;
};

export const getAppServiceWorkerRegistration = async () => {
  if (!supportsServiceWorker()) {
    return null;
  }

  const existingRegistration = await navigator.serviceWorker.getRegistration();
  if (existingRegistration) {
    return existingRegistration;
  }

  return registerAppServiceWorker();
};

export const subscribeBrowserPush = async (publicKey) => {
  if (!supportsBrowserPush() || !publicKey) {
    return null;
  }

  let registration = await getAppServiceWorkerRegistration();
  if (!registration) {
    return null;
  }

  // First installation can return a registration before its worker is active.
  // PushManager.subscribe requires the active worker, including on iOS PWAs.
  if (!registration.active) registration = await navigator.serviceWorker.ready;

  const existingSubscription = await registration.pushManager.getSubscription();
  const applicationServerKey = urlBase64ToUint8Array(publicKey);
  if (existingSubscription) {
    const existingKey = existingSubscription.options?.applicationServerKey;
    const keyBytes = existingKey ? new Uint8Array(existingKey) : null;
    if (keyBytes?.length === applicationServerKey.length &&
        keyBytes.every((byte, index) => byte === applicationServerKey[index])) {
      return existingSubscription;
    }
    // A subscription is bound to its VAPID key. Reusing an old subscription
    // after key activation/rotation would save an endpoint we cannot deliver to.
    await existingSubscription.unsubscribe();
  }

  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });
};
