import {
  OPERATIONS_DATE_UPDATED_EVENT,
  OPERATIONS_REFRESH_STORAGE_KEY,
  OPERATIONS_UPDATED_EVENT,
  subscribeToOperationsUpdates,
} from './events';

describe('operations update compatibility events', () => {
  it('subscribes to requested channels and removes all listeners', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeToOperationsUpdates(listener, { includeDate: true, includeStorage: true });

    window.dispatchEvent(new Event(OPERATIONS_UPDATED_EVENT));
    window.dispatchEvent(new Event(OPERATIONS_DATE_UPDATED_EVENT));
    window.dispatchEvent(new StorageEvent('storage', { key: OPERATIONS_REFRESH_STORAGE_KEY }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }));
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribe();
    window.dispatchEvent(new Event(OPERATIONS_UPDATED_EVENT));
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
