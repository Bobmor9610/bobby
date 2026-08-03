// @ts-check
import { expect, test } from '@playwright/test';

test.use({ trace: 'off', video: 'off' });

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const sharedPassword = String(process.env.E2E_STAGING_PASSWORD || process.env.E2E_PASSWORD || '');
const accounts = [
  {
    role: 'admin',
    email: String(
      process.env.E2E_ADMIN_EMAIL ||
        process.env.E2E_STAGING_EMAIL ||
        process.env.E2E_EMAIL ||
        'e2e.admin@staging.kumeelalnahab.com',
    ).trim(),
    password: String(process.env.E2E_ADMIN_PASSWORD || sharedPassword),
    expectedPathPrefix: '/admin',
  },
  {
    role: 'technician',
    email: String(
      process.env.E2E_TECHNICIAN_EMAIL || 'e2e.technician@staging.kumeelalnahab.com',
    ).trim(),
    password: String(process.env.E2E_TECHNICIAN_PASSWORD || sharedPassword),
    expectedPathPrefix: '/technician',
  },
  {
    role: 'customer',
    email: String(
      process.env.E2E_CUSTOMER_EMAIL || 'e2e.customer@staging.kumeelalnahab.com',
    ).trim(),
    password: String(process.env.E2E_CUSTOMER_PASSWORD || sharedPassword),
    expectedPathPrefix: '/customer',
  },
];

test.describe('Staging authenticated journey', () => {
  test.skip(!appEnabled, 'Authentication is tested only while APP_ENABLED=true in Staging.');

  for (const account of accounts) {
    test(`${account.role} can sign in and reach the authorized workspace`, async ({ page }) => {
      test.skip(
        !account.email || !account.password,
        `Set a Staging-only password for the ${account.role} E2E account.`,
      );

      await page.goto('/signin');
      await page.locator('input[name="email"]').fill(account.email);
      const passwordInput = page.locator('input[name="password"]');
      await passwordInput.fill(account.password);
      await page.locator('button[type="submit"]').click();
      await passwordInput.fill('').catch(() => {});

      await expect(page).not.toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });

      const destination = new URL(page.url());
      expect(destination.hostname).toBe('staging.kumeelalnahab.com');
      expect(destination.pathname.startsWith(account.expectedPathPrefix)).toBe(true);

      if (account.role === 'admin') {
        const monitoringResult = await page.evaluate(async () => {
          const token = window.sessionStorage.getItem('authToken');
          const response = await fetch('/api/admin/monitoring/summary', {
            headers: {
              Authorization: `Bearer ${token || ''}`,
              'X-Workspace-Role': 'admin',
            },
          });
          return {
            status: response.status,
            body: await response.json(),
          };
        });

        expect(
          monitoringResult.status,
          `Monitoring summary failed: ${JSON.stringify(monitoringResult.body)}`,
        ).toBe(200);
        expect(monitoringResult.body?.monitoring?.available).toBe(true);
        expect(monitoringResult.body?.monitoring?.counterAvailable).toBe(true);
        expect(monitoringResult.body?.monitoring?.counterSource).toContain('durable_object');
      }
    });
  }
});
