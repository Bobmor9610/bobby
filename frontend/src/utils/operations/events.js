export const OPERATIONS_UPDATED_EVENT = 'operations-updated';
export const OPERATIONS_DATE_UPDATED_EVENT = 'operations-date-updated';
export const OPERATIONS_REFRESH_STORAGE_KEY = 'tarkeeb-pro-operations-refresh-event';

const ORIGIN_TTL_MS = 15 * 1000;
const ORIGIN_GUARD_MAX = 32;
let originSequence = 0;

export const createOperationsEventOrigin = () => {
  originSequence = (originSequence + 1) % Number.MAX_SAFE_INTEGER;
  const randomPart = Math.random().toString(36).slice(2);
  return `operations-${Date.now().toString(36)}-${originSequence.toString(36)}-${randomPart}`;
};

const readEventOrigin = (event) => {
  if (event?.detail?.originToken) return String(event.detail.originToken);
  if (event?.key !== OPERATIONS_REFRESH_STORAGE_KEY || !event?.newValue) return '';
  try {
    return String(JSON.parse(event.newValue)?.originToken || '');
  } catch {
    return '';
  }
};

export const createOperationsEventOriginGuard = ({
  maxEntries = ORIGIN_GUARD_MAX,
  now = Date.now,
  ttlMs = ORIGIN_TTL_MS,
} = {}) => {
  const origins = new Map();
  const prune = () => {
    const currentTime = Number(now());
    origins.forEach((expiresAt, token) => {
      if (expiresAt <= currentTime) origins.delete(token);
    });
    while (origins.size > Math.max(1, Number(maxEntries) || ORIGIN_GUARD_MAX)) {
      origins.delete(origins.keys().next().value);
    }
  };
  return {
    remember(token) {
      const normalized = String(token || '').trim();
      if (!normalized) return false;
      prune();
      origins.delete(normalized);
      origins.set(normalized, Number(now()) + Math.max(1, Number(ttlMs) || ORIGIN_TTL_MS));
      prune();
      return true;
    },
    shouldIgnore(event) {
      prune();
      const token = readEventOrigin(event);
      return Boolean(token && origins.has(token));
    },
  };
};

export const dispatchOperationsUpdate = (reason = OPERATIONS_UPDATED_EVENT, { originToken = '' } = {}) => {
  if (typeof window === 'undefined') return;
  const payload = {
    reason,
    at: new Date().toISOString(),
    ...(originToken ? { originToken: String(originToken) } : {}),
  };
  window.dispatchEvent(new CustomEvent(OPERATIONS_UPDATED_EVENT, { detail: payload }));
  try {
    window.localStorage.setItem(OPERATIONS_REFRESH_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    return;
  }
};

export const subscribeToOperationsUpdates = (listener, options = {}) => {
  const { debounceMs = 0, includeDate = false, includeStorage = false, shouldIgnoreEvent } = options;
  let timerId = null;
  let latestEvent = null;
  const notify = (event) => {
    if (shouldIgnoreEvent?.(event)) return;
    if (!(Number(debounceMs) > 0)) {
      listener(event);
      return;
    }
    latestEvent = event;
    if (timerId !== null) window.clearTimeout(timerId);
    timerId = window.setTimeout(() => {
      timerId = null;
      const eventToDeliver = latestEvent;
      latestEvent = null;
      listener(eventToDeliver);
    }, Number(debounceMs));
  };
  const onStorage = (event) => {
    if (event.key === OPERATIONS_REFRESH_STORAGE_KEY) notify(event);
  };

  window.addEventListener(OPERATIONS_UPDATED_EVENT, notify);
  if (includeDate) window.addEventListener(OPERATIONS_DATE_UPDATED_EVENT, notify);
  if (includeStorage) window.addEventListener('storage', onStorage);

  return () => {
    window.removeEventListener(OPERATIONS_UPDATED_EVENT, notify);
    if (includeDate) window.removeEventListener(OPERATIONS_DATE_UPDATED_EVENT, notify);
    if (includeStorage) window.removeEventListener('storage', onStorage);
    if (timerId !== null) window.clearTimeout(timerId);
    timerId = null;
    latestEvent = null;
  };
};
