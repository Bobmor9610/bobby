// @ts-check
import { expect, test } from './staging-test.js';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const adminEmail = String(process.env.E2E_ADMIN_EMAIL || '').trim();
const rawPassword = String(process.env.E2E_ADMIN_PASSWORD || '').trim();
const adminPassword = rawPassword ? buildStagingAuthPassword(rawPassword) : '';

test('renders the deployed planning readiness controls for Staging project 5', async ({ page }) => {
  test.skip(!appEnabled || !adminEmail || !adminPassword, 'An enabled Staging admin session is required.');

  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(adminEmail);
  await page.locator('input[name="password"]').fill(adminPassword);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });

  const [profileResponse, plansResponse] = await Promise.all([
    page.request.get('/api/projects/5/planning-profile'),
    page.request.get('/api/projects/5/plans?page=1&pageSize=20'),
  ]);
  expect(profileResponse.status(), await profileResponse.text()).toBe(200);
  expect(plansResponse.status(), await plansResponse.text()).toBe(200);

  await page.goto('/admin/projects/5?section=planning');
  await expect(page.getByRole('heading', { name: 'Planning assumptions and versions' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Save assumptions' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate proposal' })).toBeVisible();
  await expect(page.getByText('7 window units / team / day')).toBeVisible();
  await expect(page.getByText('4 split units / team / day')).toBeVisible();

  const plansPayload = await plansResponse.json();
  if (Array.isArray(plansPayload.plans) && plansPayload.plans.length) {
    await expect(page.getByText('Plan version').first()).toBeVisible();
    await expect(page.getByText('Source revision').first()).toBeVisible();
    await expect(page.getByText('Assumptions version').first()).toBeVisible();
  }
});
