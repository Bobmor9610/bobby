import {
  OPERATIONS_DATE_UPDATED_EVENT,
  OPERATIONS_REFRESH_STORAGE_KEY,
  OPERATIONS_UPDATED_EVENT,
  subscribeToOperationsUpdates,
} from './events';

describe('operations update compatibility events', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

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

  it('coalesces repeated requested events into one callback inside 600 ms', () => {
    jest.useFakeTimers();
    const listener = jest.fn();
    const unsubscribe = subscribeToOperationsUpdates(listener, {
      debounceMs: 600,
      includeDate: true,
      includeStorage: true,
    });

    window.dispatchEvent(new Event(OPERATIONS_UPDATED_EVENT));
    window.dispatchEvent(new Event(OPERATIONS_DATE_UPDATED_EVENT));
    window.dispatchEvent(new StorageEvent('storage', { key: OPERATIONS_REFRESH_STORAGE_KEY }));
    jest.advanceTimersByTime(599);
    expect(listener).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    window.dispatchEvent(new Event(OPERATIONS_UPDATED_EVENT));
    jest.advanceTimersByTime(600);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
