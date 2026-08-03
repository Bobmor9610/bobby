import axios from 'axios';

const normalizeLocalApiBaseUrl = (value, port, isLocalhost) => {
  if (!isLocalhost || typeof window === 'undefined') {
    return value;
  }

  const fallbackUrl = `http://${window.location.hostname}:${port}/api`;
  if (!value) {
    return fallbackUrl;
  }

  try {
    const parsed = new URL(value);
    if (['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      parsed.hostname = window.location.hostname;
      return parsed.toString().replace(/\/$/, '');
    }
  } catch {
    return value;
  }

  return value;
};

const resolveHostedApiBaseUrl = () => {
  if (typeof window === 'undefined') {
    return '/api';
  }

  const hostname = String(window.location.hostname || '').toLowerCase();
  const proxiedApiHosts = new Set([
    'kumeelalnahab.com',
    'www.kumeelalnahab.com',
  ]);

  return proxiedApiHosts.has(hostname) ? '/api' : '/api';
};

export function createApiClients({
  isLocalhost,
  readActiveWorkspaceRole,
  shouldInvalidateSession,
  notifyInvalidSession,
} = {}) {
  const apiBaseUrl =
    normalizeLocalApiBaseUrl(process.env.REACT_APP_API_URL, 8787, isLocalhost) ||
    (isLocalhost ? `http://${window.location.hostname}:8787/api` : resolveHostedApiBaseUrl());
  const backendApiBaseUrl =
    normalizeLocalApiBaseUrl(process.env.REACT_APP_BACKEND_API_URL, 5000, isLocalhost) ||
    (isLocalhost ? `http://${window.location.hostname}:5000/api` : '');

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
    const isLoginRequest = skipLogin && String(config.url || '').includes('/auth/login');
    const workspaceRole = readActiveWorkspaceRole?.();
    if (workspaceRole && !isLoginRequest) {
      config.headers['X-Workspace-Role'] = workspaceRole;
    }
    return config;
  };

  const handleResponseError = (error) => {
    if (shouldInvalidateSession?.(error)) {
      notifyInvalidSession?.();
    }
    return Promise.reject(error);
  };

  apiClient.interceptors.request.use((config) => addAuthHeaders(config, { skipLogin: true }));
  apiClient.interceptors.response.use((response) => response, handleResponseError);

  if (backendApiClient) {
    backendApiClient.interceptors.request.use((config) => addAuthHeaders(config));
    backendApiClient.interceptors.response.use((response) => response, handleResponseError);
  }

  return {
    API_BASE_URL: apiBaseUrl,
    BACKEND_API_BASE_URL: backendApiBaseUrl,
    apiClient,
    backendApiClient,
  };
}
