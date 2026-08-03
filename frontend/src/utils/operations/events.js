export const OPERATIONS_UPDATED_EVENT = 'operations-updated';
export const OPERATIONS_DATE_UPDATED_EVENT = 'operations-date-updated';
export const OPERATIONS_REFRESH_STORAGE_KEY = 'tarkeeb-pro-operations-refresh-event';

export const subscribeToOperationsUpdates = (listener, options = {}) => {
  const { includeDate = false, includeStorage = false } = options;
  const onStorage = (event) => {
    if (event.key === OPERATIONS_REFRESH_STORAGE_KEY) listener(event);
  };

  window.addEventListener(OPERATIONS_UPDATED_EVENT, listener);
  if (includeDate) window.addEventListener(OPERATIONS_DATE_UPDATED_EVENT, listener);
  if (includeStorage) window.addEventListener('storage', onStorage);

  return () => {
    window.removeEventListener(OPERATIONS_UPDATED_EVENT, listener);
    if (includeDate) window.removeEventListener(OPERATIONS_DATE_UPDATED_EVENT, listener);
    if (includeStorage) window.removeEventListener('storage', onStorage);
  };
};
