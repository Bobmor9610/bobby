import {
  HOMEPAGE_STORAGE_KEY,
  createDefaultHomeSettings,
  normalizeHomeSettings,
} from '../utils/homepageSettings';

const NOTIFICATIONS_STORAGE_KEY = 'tarkeeb-pro-internal-notifications';
const FOOTER_STORAGE_KEY = 'tarkeeb-pro-footer-settings-v2';

const clone = (value) => JSON.parse(JSON.stringify(value));

const safeJson = (value, fallback) => {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};

const dispatchBrowserEvent = (eventName) => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(eventName));
  }
};

const defaultHomeSettings = createDefaultHomeSettings();

const defaultFooter = {
  aboutText:
    'خدمة عملاء احترافية لتنظيم التواصل والمتابعة والتحكم في البرامج المربوطة بهدوء ووضوح.',
  usefulLinks: [
    { label: 'Home', url: '/' },
    { label: 'Login', url: '/signin' },
  ],
  customerServiceLinks: [
    { label: 'Support', url: 'tel:0558232644' },
    { label: 'WhatsApp', url: 'https://wa.me/966558232644' },
    { label: 'Call us', url: 'tel:0558232644' },
  ],
  socialLinks: [
    { platform: 'whatsapp', url: 'https://wa.me/966558232644' },
  ],
  copyrightText: '© 2026 Professional Customer Care',
};

export function createLocalFallbackStorage({ readStorage, writeStorage } = {}) {
  const readStoredHomeSettings = () => {
    const raw = readStorage?.(HOMEPAGE_STORAGE_KEY);
    if (!raw) {
      return clone(defaultHomeSettings);
    }

    try {
      return normalizeHomeSettings(JSON.parse(raw));
    } catch {
      return clone(defaultHomeSettings);
    }
  };

  const writeStoredHomeSettings = (settings) => {
    const nextSettings = normalizeHomeSettings(settings);
    writeStorage?.(HOMEPAGE_STORAGE_KEY, JSON.stringify(nextSettings));
    dispatchBrowserEvent('home-settings-updated');
    return clone(nextSettings);
  };

  const readStoredFooterSettings = () => {
    const raw = readStorage?.(FOOTER_STORAGE_KEY);
    if (!raw) {
      return clone(defaultFooter);
    }

    try {
      return { ...defaultFooter, ...(JSON.parse(raw) || {}) };
    } catch {
      return clone(defaultFooter);
    }
  };

  const writeStoredFooterSettings = (settings) => {
    const nextSettings = { ...defaultFooter, ...(settings || {}) };
    writeStorage?.(FOOTER_STORAGE_KEY, JSON.stringify(nextSettings));
    dispatchBrowserEvent('footer-settings-updated');
    return clone(nextSettings);
  };

  const readStoredNotifications = () => safeJson(readStorage?.(NOTIFICATIONS_STORAGE_KEY), []);

  const writeStoredNotifications = (items) => {
    writeStorage?.(NOTIFICATIONS_STORAGE_KEY, JSON.stringify(items || []));
    dispatchBrowserEvent('operations-updated');
  };

  return {
    readStoredHomeSettings,
    writeStoredHomeSettings,
    readStoredFooterSettings,
    writeStoredFooterSettings,
    readStoredNotifications,
    writeStoredNotifications,
  };
}
