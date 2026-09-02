// @ts-check
import { expect, test } from '@playwright/test';
import {
  buildStagingAuthPassword,
  STAGING_PROJECT_DOMAIN_CODE,
} from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const ownerExpected = process.env.E2E_EXPECT_SYSTEM_OWNER === 'true';
const ownerEmail = String(
  process.env.E2E_SYSTEM_OWNER_EMAIL
    || (ownerExpected ? process.env.E2E_ADMIN_EMAIL : '')
    || '',
).trim();
const rawOwnerPassword = String(
  process.env.E2E_SYSTEM_OWNER_PASSWORD
    || (ownerExpected ? process.env.E2E_ADMIN_PASSWORD : '')
    || '',
).trim();
const ownerPassword = rawOwnerPassword ? buildStagingAuthPassword(rawOwnerPassword) : '';

test('system owner sees the school project control entry and every administrative destination', async ({ page }) => {
  test.skip(!appEnabled || !ownerEmail || !ownerPassword, 'Dedicated Staging system-owner credentials are required.');

  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(ownerEmail);
  await page.locator('input[name="password"]').fill(ownerPassword);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });

  const sidebar = page.locator('aside.workspace-sidebar');
  const projectEntry = sidebar.getByRole('link', { name: 'School project control', exact: true });
  await expect(projectEntry).toBeVisible();
  await expect(projectEntry).toHaveAttribute('href', '/admin/projects');

  const projectsResponse = await page.request.get('/api/projects');
  expect(projectsResponse.status()).toBe(200);
  const projectsPayload = await projectsResponse.json();
  const project = (projectsPayload?.projects || []).find((item) => (
    String(item.projectCode || item.project_code) === STAGING_PROJECT_DOMAIN_CODE
  ));
  const projectId = Number(project?.id);
  expect(Number.isInteger(projectId) && projectId > 0).toBe(true);

  await page.goto(`/admin/projects/${projectId}?section=overview`);
  for (const destination of [
    'overview',
    'configuration',
    'registry',
    'execution',
    'inspection',
    'changes',
    'reports',
    'customers-audit',
  ]) {
    await expect(sidebar.locator(`a[href="/admin/projects/${projectId}?section=${destination}"]`)).toHaveCount(1);
  }
});
