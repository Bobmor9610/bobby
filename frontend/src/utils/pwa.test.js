import { subscribeBrowserPush } from './pwa';

describe('browser push activation after a VAPID key change', () => {
  const serviceWorkerDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  const pushManagerDescriptor = Object.getOwnPropertyDescriptor(window, 'PushManager');
  let pushManager;

  beforeEach(() => {
    pushManager = { getSubscription: jest.fn(), subscribe: jest.fn().mockResolvedValue({ endpoint: 'new-device' }) };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true, value: { getRegistration: jest.fn().mockResolvedValue({ pushManager, active: {} }) },
    });
    Object.defineProperty(window, 'PushManager', { configurable: true, value: function PushManager() {} });
  });

  afterAll(() => {
    if (serviceWorkerDescriptor) Object.defineProperty(navigator, 'serviceWorker', serviceWorkerDescriptor);
    else delete navigator.serviceWorker;
    if (pushManagerDescriptor) Object.defineProperty(window, 'PushManager', pushManagerDescriptor);
    else delete window.PushManager;
  });

  test('reuses an existing subscription only when its public key matches', async () => {
    const subscription = { options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer }, unsubscribe: jest.fn() };
    pushManager.getSubscription.mockResolvedValue(subscription);
    expect(await subscribeBrowserPush('AQID')).toBe(subscription);
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  test('waits for the service worker to activate on first installation', async () => {
    let activate;
    navigator.serviceWorker.getRegistration.mockResolvedValue({ pushManager, active: null });
    navigator.serviceWorker.ready = new Promise(resolve => { activate = resolve; });
    const subscription = subscribeBrowserPush('AQID');
    await Promise.resolve(); await Promise.resolve();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    activate({ pushManager, active: {} });
    expect(await subscription).toEqual({ endpoint: 'new-device' });
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
  });

  test.each([new Uint8Array([3, 2, 1]).buffer, null])('renews a subscription with a different or unknown key', async (key) => {
    const unsubscribe = jest.fn().mockResolvedValue(true);
    pushManager.getSubscription.mockResolvedValue({ options: { applicationServerKey: key }, unsubscribe });
    pushManager.subscribe.mockImplementation(async (options) => {
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(options.userVisibleOnly).toBe(true);
      expect(Array.from(options.applicationServerKey)).toEqual([1, 2, 3]);
      return { endpoint: 'renewed-device' };
    });
    expect(await subscribeBrowserPush('AQID')).toEqual({ endpoint: 'renewed-device' });
  });

  test('reports a failed renewal instead of returning the unusable subscription', async () => {
    pushManager.getSubscription.mockResolvedValue({ unsubscribe: jest.fn().mockRejectedValue(new Error('renewal failed')) });
    await expect(subscribeBrowserPush('AQID')).rejects.toThrow('renewal failed');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });
});
