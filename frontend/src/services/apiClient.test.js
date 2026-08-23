import { createApiClients, resolveApiBaseUrl } from './apiClient';
import apiClient, { getErrorStatus, isExcelPreviewGatewayError } from './api';

describe('API base URL safety', () => {
  test.each([
    'kumeelalnahab.com',
    'www.kumeelalnahab.com',
    'staging.kumeelalnahab.com',
  ])('forces %s through the same-origin Worker gateway', (hostname) => {
    expect(
      resolveApiBaseUrl({
        configuredUrl: 'https://api.kumeelalnahab.com',
        hostname,
        isLocalhost: false,
      })
    ).toBe('/api');
  });

  test('preserves an explicitly configured API for non-first-party previews', () => {
    expect(
      resolveApiBaseUrl({
        configuredUrl: 'https://preview-api.example.test/api',
        hostname: 'preview.example.test',
        isLocalhost: false,
      })
    ).toBe('https://preview-api.example.test/api');
  });

  test('rewrites localhost development to the browser hostname', () => {
    expect(
      resolveApiBaseUrl({
        configuredUrl: 'http://localhost:8787/api',
        hostname: '127.0.0.1',
        isLocalhost: true,
      })
    ).toBe('http://127.0.0.1:8787/api');
  });
});

describe('session invalidation', () => {
  test('allows the session bootstrap to handle its own 401 without broadcasting an invalid session', async () => {
    const notifyInvalidSession = jest.fn();
    const { apiClient } = createApiClients({
      isLocalhost: true,
      shouldInvalidateSession: (error) => error?.response?.status === 401,
      notifyInvalidSession,
    });
    apiClient.defaults.adapter = async (config) => Promise.reject({
      config,
      response: { status: 401 },
    });

    await expect(
      apiClient.get('/auth/session', { skipAuthInvalidation: true })
    ).rejects.toMatchObject({ response: { status: 401 } });

    expect(notifyInvalidSession).not.toHaveBeenCalled();
  });

  test('refreshes an expired access cookie while bootstrapping the session', async () => {
    const notifyInvalidSession = jest.fn();
    const { apiClient: client } = createApiClients({
      isLocalhost: true,
      shouldInvalidateSession: (error) => error?.response?.status === 401,
      notifyInvalidSession,
    });
    let sessionAttempts = 0;
    client.defaults.adapter = async (config) => {
      if (config.url === '/auth/refresh') {
        return { config, data: { ok: true }, headers: {}, status: 200, statusText: 'OK' };
      }
      sessionAttempts += 1;
      if (sessionAttempts === 1) {
        return Promise.reject({ config, response: { status: 401 } });
      }
      return {
        config,
        data: { user: { id: 'user-12', role: 'operations_manager' } },
        headers: {},
        status: 200,
        statusText: 'OK',
      };
    };

    await expect(client.get('/auth/session', {
      skipAuthInvalidation: true,
      allowAuthRefresh: true,
    })).resolves.toMatchObject({ status: 200 });
    expect(sessionAttempts).toBe(2);
    expect(notifyInvalidSession).not.toHaveBeenCalled();
  });

  test('keeps the authenticated browser state when an authorized API returns 403', async () => {
    const originalAdapter = apiClient.defaults.adapter;
    const invalidated = jest.fn();
    window.sessionStorage.setItem('authUser', JSON.stringify({
      id: 'user-12',
      email: 'ops@example.com',
      role: 'operations_manager',
      workspaceRoles: ['operations_manager'],
    }));
    window.addEventListener('auth-invalidated', invalidated);
    apiClient.defaults.adapter = async (config) => {
      if (config.url === '/auth/session') {
        return {
          config,
          data: { user: { id: 'user-12', role: 'operations_manager' } },
          headers: {},
          status: 200,
          statusText: 'OK',
        };
      }
      return Promise.reject({
        config,
        response: { status: 403, data: { message: 'Admin access required' } },
      });
    };

    try {
      await expect(apiClient.get('/admin/users')).rejects.toMatchObject({
        response: { status: 403 },
      });

      expect(invalidated).not.toHaveBeenCalled();
      expect(window.sessionStorage.getItem('authUser')).not.toBeNull();
    } finally {
      apiClient.defaults.adapter = originalAdapter;
      window.removeEventListener('auth-invalidated', invalidated);
      window.sessionStorage.clear();
    }
  });

  test('invalidates an expired session when a legacy protected API reports it as 403', async () => {
    const originalAdapter = apiClient.defaults.adapter;
    const invalidated = jest.fn();
    window.sessionStorage.setItem('authUser', JSON.stringify({
      id: 'user-12',
      email: 'ops@example.com',
      role: 'operations_manager',
      workspaceRoles: ['operations_manager'],
    }));
    window.addEventListener('auth-invalidated', invalidated);
    apiClient.defaults.adapter = async (config) => {
      if (config.url === '/auth/session') {
        return Promise.reject({
          config,
          response: { status: 401, data: { message: 'Authentication required' } },
        });
      }
      return Promise.reject({
        config,
        response: { status: 403, data: { message: 'Operations access required' } },
      });
    };

    try {
      await expect(apiClient.get('/operations/orders')).rejects.toMatchObject({
        response: { status: 403 },
      });
      await new Promise((resolve) => window.setTimeout(resolve, 0));

      expect(invalidated).toHaveBeenCalledTimes(1);
      expect(window.sessionStorage.getItem('authUser')).toBeNull();
    } finally {
      apiClient.defaults.adapter = originalAdapter;
      window.removeEventListener('auth-invalidated', invalidated);
      window.sessionStorage.clear();
    }
  });

  test('shares one session validation across concurrent 403 responses', async () => {
    const originalAdapter = apiClient.defaults.adapter;
    let resolveSession;
    let sessionValidationCount = 0;
    const pendingSessionResponse = new Promise((resolve) => {
      resolveSession = resolve;
    });
    apiClient.defaults.adapter = async (config) => {
      if (config.url === '/auth/session') {
        sessionValidationCount += 1;
        return pendingSessionResponse;
      }
      return Promise.reject({
        config,
        response: { status: 403, data: { message: 'Access required' } },
      });
    };

    try {
      const firstRequest = apiClient.get('/operations/orders').catch((error) => error);
      const secondRequest = apiClient.get('/notifications').catch((error) => error);
      await new Promise((resolve) => window.setTimeout(resolve, 0));

      expect(sessionValidationCount).toBe(1);

      resolveSession({
        config: { url: '/auth/session', skipAuthInvalidation: true },
        data: { user: { id: 'user-12', role: 'operations_manager' } },
        headers: {},
        status: 200,
        statusText: 'OK',
      });
      await Promise.all([firstRequest, secondRequest]);
    } finally {
      apiClient.defaults.adapter = originalAdapter;
    }
  });

  test('does not delay the original 403 response while session validation is pending', async () => {
    const originalAdapter = apiClient.defaults.adapter;
    let resolveSession;
    const pendingSessionResponse = new Promise((resolve) => {
      resolveSession = resolve;
    });
    apiClient.defaults.adapter = async (config) => {
      if (config.url === '/auth/session') {
        return pendingSessionResponse;
      }
      return Promise.reject({
        config,
        response: { status: 403, data: { message: 'Access required' } },
      });
    };

    try {
      let originalRequestRejected = false;
      const originalRequest = apiClient.get('/admin/users').catch(() => {
        originalRequestRejected = true;
      });
      await new Promise((resolve) => window.setTimeout(resolve, 0));

      expect(originalRequestRejected).toBe(true);

      resolveSession({
        config: { url: '/auth/session', skipAuthInvalidation: true },
        data: { user: { id: 'user-12', role: 'operations_manager' } },
        headers: {},
        status: 200,
        statusText: 'OK',
      });
      await originalRequest;
    } finally {
      apiClient.defaults.adapter = originalAdapter;
    }
  });

  test('refreshes once and retries the original request after a 401', async () => {
    const notifyInvalidSession = jest.fn();
    const { apiClient: client } = createApiClients({
      isLocalhost: true,
      shouldInvalidateSession: (error) => error?.response?.status === 401,
      notifyInvalidSession,
    });
    let protectedAttempts = 0;
    let refreshAttempts = 0;
    client.defaults.adapter = async (config) => {
      if (config.url === '/auth/refresh') {
        refreshAttempts += 1;
        return { config, data: { ok: true }, headers: {}, status: 200, statusText: 'OK' };
      }
      protectedAttempts += 1;
      if (protectedAttempts === 1) {
        return Promise.reject({ config, response: { status: 401 } });
      }
      return { config, data: { orders: [] }, headers: {}, status: 200, statusText: 'OK' };
    };

    await expect(client.get('/operations/orders')).resolves.toMatchObject({
      status: 200,
      data: { orders: [] },
    });
    expect(refreshAttempts).toBe(1);
    expect(protectedAttempts).toBe(2);
    expect(notifyInvalidSession).not.toHaveBeenCalled();
  });

  test('shares one refresh across concurrent 401 responses', async () => {
    const { apiClient: client } = createApiClients({
      isLocalhost: true,
      shouldInvalidateSession: (error) => error?.response?.status === 401,
      notifyInvalidSession: jest.fn(),
    });
    let resolveRefresh;
    let refreshAttempts = 0;
    const attempts = new Map();
    const pendingRefresh = new Promise((resolve) => { resolveRefresh = resolve; });
    client.defaults.adapter = async (config) => {
      if (config.url === '/auth/refresh') {
        refreshAttempts += 1;
        return pendingRefresh;
      }
      const nextAttempt = (attempts.get(config.url) || 0) + 1;
      attempts.set(config.url, nextAttempt);
      if (nextAttempt === 1) {
        return Promise.reject({ config, response: { status: 401 } });
      }
      return { config, data: { ok: true }, headers: {}, status: 200, statusText: 'OK' };
    };

    const first = client.get('/operations/orders');
    const second = client.get('/notifications');
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(refreshAttempts).toBe(1);

    resolveRefresh({
      config: { url: '/auth/refresh', skipAuthRefresh: true, skipAuthInvalidation: true },
      data: { ok: true },
      headers: {},
      status: 200,
      statusText: 'OK',
    });
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(attempts.get('/operations/orders')).toBe(2);
    expect(attempts.get('/notifications')).toBe(2);
  });

  test('invalidates the browser session when refresh is rejected', async () => {
    const notifyInvalidSession = jest.fn();
    const { apiClient: client } = createApiClients({
      isLocalhost: true,
      shouldInvalidateSession: (error) => error?.response?.status === 401,
      notifyInvalidSession,
    });
    client.defaults.adapter = async (config) => Promise.reject({
      config,
      response: { status: 401, data: { message: 'Authentication required' } },
    });

    await expect(client.get('/operations/orders')).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(notifyInvalidSession).toHaveBeenCalledTimes(1);
  });

  test('never refreshes or invalidates after browser login rejects credentials', async () => {
    const notifyInvalidSession = jest.fn();
    const { apiClient: client } = createApiClients({
      isLocalhost: true,
      shouldInvalidateSession: (error) => error?.response?.status === 401,
      notifyInvalidSession,
    });
    let refreshAttempts = 0;
    client.defaults.adapter = async (config) => {
      if (config.url === '/auth/refresh') {
        refreshAttempts += 1;
      }
      return Promise.reject({ config, response: { status: 401 } });
    };

    await expect(client.post('/auth/browser/login', {}, {
      skipAuthInvalidation: true,
      skipAuthRefresh: true,
    })).rejects.toMatchObject({ response: { status: 401 } });
    expect(refreshAttempts).toBe(0);
    expect(notifyInvalidSession).not.toHaveBeenCalled();
  });

  test('treats password rotation as an auth lifecycle request', async () => {
    const notifyInvalidSession = jest.fn();
    const { apiClient: client } = createApiClients({
      isLocalhost: true,
      shouldInvalidateSession: (error) => error?.response?.status === 401,
      notifyInvalidSession,
    });
    let refreshAttempts = 0;
    client.defaults.adapter = async (config) => {
      if (config.url === '/auth/refresh') refreshAttempts += 1;
      return Promise.reject({ config, response: { status: 401 } });
    };

    await expect(client.post('/auth/password', {})).rejects.toMatchObject({ response: { status: 401 } });
    expect(refreshAttempts).toBe(0);
    expect(notifyInvalidSession).not.toHaveBeenCalled();
  });
});

describe('error guards', () => {
  test('handles null and missing response objects without dereferencing them', () => {
    expect(getErrorStatus(null)).toBe(0);
    expect(getErrorStatus({ response: null })).toBe(0);
    expect(() => isExcelPreviewGatewayError(null)).not.toThrow();
    expect(isExcelPreviewGatewayError(null)).toBe(true);
  });
});
