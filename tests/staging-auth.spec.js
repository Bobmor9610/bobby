// @ts-check
import { expect, test } from '@playwright/test';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const sharedPassword = buildStagingAuthPassword(
  process.env.E2E_STAGING_PASSWORD || process.env.E2E_PASSWORD || '',
);
const accounts = [
  {
    role: 'admin',
    email: String(
      process.env.E2E_ADMIN_EMAIL ||
        process.env.E2E_STAGING_EMAIL ||
        process.env.E2E_EMAIL ||
        'e2e.admin@staging.kumeelalnahab.com',
    ).trim(),
    password: process.env.E2E_ADMIN_PASSWORD
      ? buildStagingAuthPassword(process.env.E2E_ADMIN_PASSWORD)
      : sharedPassword,
    expectedPathPrefix: '/admin',
  },
  {
    role: 'technician',
    email: String(
      process.env.E2E_TECHNICIAN_EMAIL || 'e2e.technician@staging.kumeelalnahab.com',
    ).trim(),
    password: process.env.E2E_TECHNICIAN_PASSWORD
      ? buildStagingAuthPassword(process.env.E2E_TECHNICIAN_PASSWORD)
      : sharedPassword,
    expectedPathPrefix: '/technician',
  },
  {
    role: 'customer',
    email: String(
      process.env.E2E_CUSTOMER_EMAIL || 'e2e.customer@staging.kumeelalnahab.com',
    ).trim(),
    password: process.env.E2E_CUSTOMER_PASSWORD
      ? buildStagingAuthPassword(process.env.E2E_CUSTOMER_PASSWORD)
      : sharedPassword,
    expectedPathPrefix: '/customer',
  },
];

const authCookieNames = new Set(['tarkeeb_session', 'tarkeeb_refresh']);

async function signIn(page, account) {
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
}

test.describe('Staging authenticated journey', () => {
  test.skip(!appEnabled, 'Authentication is tested only while APP_ENABLED=true in Staging.');

  for (const account of accounts) {
    test(`${account.role} can sign in and reach the authorized workspace`, async ({ page }) => {
      test.skip(
        !account.email || !account.password,
        `Set a Staging-only password for the ${account.role} E2E account.`,
      );

      await signIn(page, account);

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

  test('browser session survives reload, refreshes an expired access token, and logs out', async ({
    context,
    page,
  }) => {
    const account = accounts[0];
    test.skip(!account.email || !account.password, 'Set a Staging-only password for the admin E2E account.');

    await signIn(page, account);

    const initialCookies = await context.cookies();
    expect(initialCookies.some((cookie) => cookie.name === 'tarkeeb_session')).toBe(true);
    expect(initialCookies.some((cookie) => cookie.name === 'tarkeeb_refresh')).toBe(true);

    await context.clearCookies({ name: 'tarkeeb_session' });
    expect((await context.cookies()).some((cookie) => cookie.name === 'tarkeeb_session')).toBe(false);

    await page.reload();
    await expect(page).toHaveURL(new RegExp(`${account.expectedPathPrefix}(?:[/?#]|$)`), {
      timeout: 20_000,
    });
    await expect
      .poll(async () => (await context.cookies()).some((cookie) => cookie.name === 'tarkeeb_session'))
      .toBe(true);

    await page.getByRole('button', { name: /تسجيل الخروج|Logout/i }).first().click();
    await expect(page).toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });
    await expect
      .poll(async () => (await context.cookies()).filter((cookie) => authCookieNames.has(cookie.name)))
      .toHaveLength(0);

    const sessionStatus = await page.evaluate(async () => (await fetch('/api/auth/session')).status);
    expect(sessionStatus).toBe(401);
  });

  test('mobile session rotates tokens and rejects refresh after logout', async ({ request }) => {
    const account = accounts.find(({ role }) => role === 'technician');
    test.skip(
      !account?.email || !account?.password,
      'Set a Staging-only password for the technician E2E account.',
    );

    const loginResponse = await request.post('/api/mobile/auth/login', {
      data: {
        email: account.email,
        password: account.password,
        workspaceRole: account.role,
      },
    });
    expect(loginResponse.status()).toBe(200);
    const loginBody = await loginResponse.json();
    expect(loginBody.accessToken).toEqual(expect.any(String));
    expect(loginBody.accessToken.length).toBeGreaterThan(20);
    expect(loginBody.refreshToken).toEqual(expect.any(String));
    expect(loginBody.refreshToken.length).toBeGreaterThan(20);
    expect(Number(loginBody.expiresAt)).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(loginBody.user?.workspaceRoles).toContain(account.role);

    const refreshResponse = await request.post('/api/mobile/auth/refresh', {
      data: { refreshToken: loginBody.refreshToken },
    });
    expect(refreshResponse.status()).toBe(200);
    const refreshed = await refreshResponse.json();
    expect(refreshed.accessToken).toEqual(expect.any(String));
    expect(refreshed.accessToken.length).toBeGreaterThan(20);
    expect(refreshed.refreshToken).toEqual(expect.any(String));
    expect(refreshed.refreshToken.length).toBeGreaterThan(20);
    expect(Number(refreshed.expiresAt)).toBeGreaterThan(Math.floor(Date.now() / 1000));

    const logoutResponse = await request.post('/api/mobile/auth/logout', {
      headers: {
        Authorization: `Bearer ${refreshed.accessToken}`,
        'X-Workspace-Role': account.role,
      },
      data: { refreshToken: refreshed.refreshToken },
    });
    expect(logoutResponse.status()).toBe(200);
    expect(await logoutResponse.json()).toMatchObject({ ok: true });

    const rejectedRefresh = await request.post('/api/mobile/auth/refresh', {
      data: { refreshToken: refreshed.refreshToken },
    });
    expect(rejectedRefresh.status()).toBe(401);
    expect(rejectedRefresh.headers()['x-auth-invalidated']).toBe('true');
  });
});
