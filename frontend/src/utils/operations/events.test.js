import {
  OPERATIONS_DATE_UPDATED_EVENT,
  OPERATIONS_REFRESH_STORAGE_KEY,
  OPERATIONS_UPDATED_EVENT,
  createOperationsEventOriginGuard,
  dispatchOperationsUpdate,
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

  it('bounds remembered mutation origins and expires them', () => {
    let now = 1000;
    const guard = createOperationsEventOriginGuard({ maxEntries: 2, now: () => now, ttlMs: 100 });
    guard.remember('first');
    guard.remember('second');
    guard.remember('third');

    expect(guard.shouldIgnore(new CustomEvent(OPERATIONS_UPDATED_EVENT, { detail: { originToken: 'first' } }))).toBe(false);
    expect(guard.shouldIgnore(new CustomEvent(OPERATIONS_UPDATED_EVENT, { detail: { originToken: 'second' } }))).toBe(true);
    expect(guard.shouldIgnore(new CustomEvent(OPERATIONS_UPDATED_EVENT, { detail: { originToken: 'third' } }))).toBe(true);

    now += 101;
    expect(guard.shouldIgnore(new CustomEvent(OPERATIONS_UPDATED_EVENT, { detail: { originToken: 'third' } }))).toBe(false);
  });

  it('broadcasts an origin token through the shared service event payload', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeToOperationsUpdates(listener);
    dispatchOperationsUpdate('technician-status-updated', { originToken: 'dashboard-41' });
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ detail: expect.objectContaining({ originToken: 'dashboard-41' }) }));
    unsubscribe();
  });
});
