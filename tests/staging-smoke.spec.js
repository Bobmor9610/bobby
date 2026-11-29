// @ts-check
import { expect, test } from './staging-test.js';

const appEnabled = process.env.E2E_APP_ENABLED === 'true';

test.describe('Staging safety and smoke', () => {
  test('serves the hardened Staging frontend', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    const response = await page.goto('/');

    expect(response?.status()).toBe(200);
    await expect(page.locator('main')).toBeVisible();
    expect(new URL(page.url()).hostname).toBe('staging.trkeebpro.app');
    expect(pageErrors).toEqual([]);

    const headers = response?.headers() || {};
    expect(headers['cache-control']).toContain('no-store');
    expect(headers['x-robots-tag']).toContain('noindex');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['content-security-policy']).not.toContain('https://api.trkeebpro.app');

    const proxiedApi = await page.request.get('/api/footer');
    expect(proxiedApi.status()).toBe(appEnabled ? 200 : 503);
  });

  test('proxies the Staging API health endpoint', async ({ request }) => {
    const response = await request.get('/api/health');

    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toContain('no-store');
    await expect(response.json()).resolves.toBeTruthy();
  });

  test(`kill switch is ${appEnabled ? 'open' : 'closed'} as declared`, async ({ request }) => {
    const response = await request.get('/api/footer');

    expect(response.status()).toBe(appEnabled ? 200 : 503);
  });
});
