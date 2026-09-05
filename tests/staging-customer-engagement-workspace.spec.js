// @ts-check
import { expect, test } from '@playwright/test';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const sharedPassword = buildStagingAuthPassword(process.env.E2E_STAGING_PASSWORD || '');
const customerServiceEmail = String(
  process.env.E2E_CUSTOMER_SERVICE_EMAIL || 'e2e.customer-service@staging.kumeelalnahab.com',
);
const customerServicePassword = process.env.E2E_CUSTOMER_SERVICE_PASSWORD
  ? buildStagingAuthPassword(process.env.E2E_CUSTOMER_SERVICE_PASSWORD)
  : sharedPassword;

async function login(request) {
  const response = await request.post('/api/auth/browser/login', {
    data: { email: customerServiceEmail, password: customerServicePassword },
  });
  expect(response.status()).toBe(200);
}

async function assertNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => ({
    body: document.body.scrollWidth - document.body.clientWidth,
    document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
  expect(overflow.body).toBeLessThanOrEqual(1);
  expect(overflow.document).toBeLessThanOrEqual(1);
}

test('customer service opens the real engagement workspace and communication log responsively', async ({ page }) => {
  test.skip(!appEnabled, 'Authenticated Staging workflow runs only while the guarded window is open.');

  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await login(page.context().request);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/customer-service');

  const workspace = page.getByTestId('customer-engagement-workspace');
  await expect(workspace).toBeVisible();
  await expect(page.locator('.ces-hero h1')).toBeVisible();
  await expect(page.locator('.ces-metrics')).toBeVisible();
  await expect(page.locator('.ces-queue-panel')).toBeVisible();
  await expect(page.getByText('Customer file search', { exact: true })).toHaveCount(0);
  await expect(page.getByText('بحث ملف العميل', { exact: true })).toHaveCount(0);
  await assertNoHorizontalOverflow(page);

  const summary = await page.context().request.get('/api/customer-service/engagement/summary');
  expect(summary.status()).toBe(200);
  const followUps = await page.context().request.get('/api/customer-service/engagement/follow-ups?scope=mine&due=today&limit=5');
  expect(followUps.status()).toBe(200);

  await page.locator(`a[href="/customer-service/interactions"]`).first().click();
  await expect(page).toHaveURL(/\/customer-service\/interactions$/);
  await expect(page.locator('.ces-timeline-shell')).toBeVisible();
  await expect(page.locator('.ces-timeline-panel')).toBeVisible();
  await assertNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/customer-service');
  await expect(workspace).toBeVisible();
  await expect(page.locator('.ces-actions-panel')).toBeVisible();
  await assertNoHorizontalOverflow(page);

  expect(consoleErrors).toEqual([]);
});
