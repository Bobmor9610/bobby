import axios from 'axios';

const FIRST_PARTY_FRONTEND_HOSTS = new Set([
  'kumeelalnahab.com',
  'www.kumeelalnahab.com',
  'staging.kumeelalnahab.com',
]);

const normalizeLocalApiBaseUrl = (value, port, isLocalhost, hostname) => {
  if (!isLocalhost || !hostname) {
    return value;
  }

  const fallbackUrl = `http://${hostname}:${port}/api`;
  if (!value) {
    return fallbackUrl;
  }

  try {
    const parsed = new URL(value);
    if (['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      parsed.hostname = hostname;
      return parsed.toString().replace(/\/$/, '');
    }
  } catch {
    return value;
  }

  return value;
};

const isFirstPartyFrontendHost = (hostname) =>
  FIRST_PARTY_FRONTEND_HOSTS.has(String(hostname || '').toLowerCase());

export const resolveApiBaseUrl = ({ configuredUrl, hostname, isLocalhost }) => {
  const normalizedHostname = String(hostname || '').toLowerCase();
  if (isFirstPartyFrontendHost(normalizedHostname)) {
    return '/api';
  }

  return (
    normalizeLocalApiBaseUrl(configuredUrl, 8787, isLocalhost, normalizedHostname) ||
    (isLocalhost ? `http://${normalizedHostname}:8787/api` : '/api')
  );
};

export function createApiClients({
  isLocalhost,
  readActiveWorkspaceRole,
  shouldInvalidateSession,
  notifyInvalidSession,
} = {}) {
  const hostname = typeof window === 'undefined' ? '' : window.location.hostname;
  const apiBaseUrl = resolveApiBaseUrl({
    configuredUrl: process.env.REACT_APP_API_URL,
    hostname,
    isLocalhost,
  });
  const backendApiBaseUrl = isFirstPartyFrontendHost(hostname)
    ? ''
    : normalizeLocalApiBaseUrl(process.env.REACT_APP_BACKEND_API_URL, 5000, isLocalhost, hostname) ||
      (isLocalhost ? `http://${hostname}:5000/api` : '');

  const apiClient = axios.create({
    baseURL: apiBaseUrl,
    withCredentials: true,
    headers: {
      'Content-Type': 'application/json',
    },
  });
  const backendApiClient = backendApiBaseUrl
    ? axios.create({
        baseURL: backendApiBaseUrl,
        withCredentials: true,
        headers: {
          'Content-Type': 'application/json',
        },
      })
    : null;

  const addAuthHeaders = (config, { skipLogin = false } = {}) => {
    const requestPath = String(config.url || '');
    const isLoginRequest = skipLogin && ['/auth/login', '/auth/browser/login']
      .some((endpoint) => requestPath.includes(endpoint));
    const workspaceRole = readActiveWorkspaceRole?.();
    if (workspaceRole && !isLoginRequest) {
      config.headers['X-Workspace-Role'] = workspaceRole;
    }
    return config;
  };

  let sessionValidationPromise = null;
  let sessionRefreshPromise = null;

  const isAuthLifecycleRequest = (config = {}) => {
    const path = String(config.url || '');
    return ['/auth/login', '/auth/browser/login', '/auth/logout', '/auth/session', '/auth/refresh', '/auth/password']
      .some((endpoint) => path.includes(endpoint));
  };

  const canRefreshAfterUnauthorized = (error) => {
    const config = error?.config;
    const explicitlyAllowed = Boolean(config?.allowAuthRefresh);
    return Boolean(
      config &&
      Number(error?.response?.status || 0) === 401 &&
      !config.skipAuthRefresh &&
      !config._authRetry &&
      (explicitlyAllowed || (!config.skipAuthInvalidation && !isAuthLifecycleRequest(config)))
    );
  };

  const refreshSession = () => {
    if (!sessionRefreshPromise) {
      sessionRefreshPromise = apiClient
        .post('/auth/refresh', undefined, {
          skipAuthInvalidation: true,
          skipAuthRefresh: true,
        })
        .catch((refreshError) => {
          if (shouldInvalidateSession?.(refreshError)) {
            notifyInvalidSession?.();
          }
          throw refreshError;
        })
        .finally(() => {
          sessionRefreshPromise = null;
        });
    }

    return sessionRefreshPromise;
  };

  const validateSessionAfterForbidden = () => {
    if (!sessionValidationPromise) {
      sessionValidationPromise = apiClient
        .get('/auth/session', { skipAuthInvalidation: true })
        .catch((sessionError) => {
          if (shouldInvalidateSession?.(sessionError)) {
            notifyInvalidSession?.();
          }
        })
        .finally(() => {
          sessionValidationPromise = null;
        });
    }

    return sessionValidationPromise;
  };

  const handleResponseError = async (error, client) => {
    if (canRefreshAfterUnauthorized(error)) {
      error.config._authRetry = true;
      await refreshSession();
      return client.request(error.config);
    }

    if (!error?.config?.skipAuthInvalidation && !isAuthLifecycleRequest(error?.config)) {
      if (shouldInvalidateSession?.(error)) {
        notifyInvalidSession?.();
      } else if (Number(error?.response?.status || 0) === 403) {
        void validateSessionAfterForbidden();
      }
    }

    throw error;
  };

  apiClient.interceptors.request.use((config) => addAuthHeaders(config, { skipLogin: true }));
  apiClient.interceptors.response.use((response) => response, (error) => handleResponseError(error, apiClient));

  if (backendApiClient) {
    backendApiClient.interceptors.request.use((config) => addAuthHeaders(config));
    backendApiClient.interceptors.response.use(
      (response) => response,
      (error) => handleResponseError(error, backendApiClient)
    );
  }

  return {
    API_BASE_URL: apiBaseUrl,
    BACKEND_API_BASE_URL: backendApiBaseUrl,
    apiClient,
    backendApiClient,
  };
}
