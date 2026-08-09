export const OPERATIONS_UPDATED_EVENT = 'operations-updated';
export const OPERATIONS_DATE_UPDATED_EVENT = 'operations-date-updated';
export const OPERATIONS_REFRESH_STORAGE_KEY = 'tarkeeb-pro-operations-refresh-event';

export const subscribeToOperationsUpdates = (listener, options = {}) => {
  const { debounceMs = 0, includeDate = false, includeStorage = false } = options;
  let timerId = null;
  let latestEvent = null;
  const notify = (event) => {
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
