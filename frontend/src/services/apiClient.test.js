import { resolveApiBaseUrl } from './apiClient';
import { getErrorStatus, isExcelPreviewGatewayError, shouldInvalidateSession } from './api';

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

describe('error guards', () => {
  test('invalidates only expired authentication and preserves the session on role/business denials', () => {
    expect(shouldInvalidateSession({ response: { status: 401 } })).toBe(true);
    expect(shouldInvalidateSession({ response: { status: 403 } })).toBe(false);
    expect(shouldInvalidateSession({ response: { status: 409 } })).toBe(false);
  });

  test('handles null and missing response objects without dereferencing them', () => {
    expect(getErrorStatus(null)).toBe(0);
    expect(getErrorStatus({ response: null })).toBe(0);
    expect(() => isExcelPreviewGatewayError(null)).not.toThrow();
    expect(isExcelPreviewGatewayError(null)).toBe(true);
  });
});
