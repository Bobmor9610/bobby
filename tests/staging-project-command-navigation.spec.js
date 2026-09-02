// @ts-check
import { expect, test } from '@playwright/test';
import {
  buildStagingAuthPassword,
  STAGING_PROJECT_DOMAIN_CODE,
} from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const adminEmail = String(
  process.env.E2E_ADMIN_EMAIL
    || process.env.E2E_STAGING_EMAIL
    || process.env.E2E_EMAIL
    || 'e2e.admin@staging.kumeelalnahab.com',
).trim();
const rawPassword = String(
  process.env.E2E_ADMIN_PASSWORD
    || process.env.E2E_STAGING_PASSWORD
    || process.env.E2E_PASSWORD
    || '',
).trim();
const adminPassword = rawPassword ? buildStagingAuthPassword(rawPassword) : '';

test('shows the school project command workspace and persisted execution controls', async ({ page }) => {
  test.skip(!appEnabled || !adminEmail || !adminPassword, 'An enabled Staging admin session is required.');

  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(adminEmail);
  await page.locator('input[name="password"]').fill(adminPassword);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });

  const workspaceSidebar = page.locator('aside.workspace-sidebar');
  const ownerProjectEntry = workspaceSidebar.getByRole('link', {
    name: 'School project control',
    exact: true,
  });
  await expect(ownerProjectEntry).toBeVisible();
  await expect(ownerProjectEntry).toHaveAttribute('href', '/admin/projects');

  const projectsResponse = await page.request.get('/api/projects');
  expect(projectsResponse.status()).toBe(200);
  const projectsPayload = await projectsResponse.json();
  const project = (projectsPayload?.projects || []).find((item) => (
    String(item.projectCode || item.project_code) === STAGING_PROJECT_DOMAIN_CODE
  ));
  const projectId = Number(project?.id);
  expect(Number.isInteger(projectId) && projectId > 0).toBe(true);

  await page.goto(`/admin/projects/${projectId}?section=command`);
  await expect(page.getByRole('heading', { name: 'Project command center' })).toBeVisible({ timeout: 30_000 });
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
    await expect(workspaceSidebar.locator(`a[href="/admin/projects/${projectId}?section=${destination}"]`)).toHaveCount(1);
  }
  const projectTabs = page.getByRole('navigation', { name: 'Project workspace sections' });
  await expect(projectTabs.getByRole('link', { name: 'Configuration and versions', exact: true })).toBeVisible();
  await expect(projectTabs.getByRole('link', { name: 'School registry', exact: true })).toBeVisible();
  await expect(projectTabs.getByRole('link', { name: 'Execution and closure', exact: true })).toBeVisible();

  const executionResponsePromise = page.waitForResponse((response) => response.url().includes(`/api/projects/${projectId}/execution`));
  await projectTabs.getByRole('link', { name: 'Execution and closure', exact: true }).click();
  const executionResponse = await executionResponsePromise;
  expect(executionResponse.status(), await executionResponse.text()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`/admin/projects/${projectId}\\?section=execution$`));
  await expect(page.getByRole('heading', { name: 'School assignment queue' })).toBeVisible();
  await expect(page.getByText('Closure rate')).toBeVisible();
  await expect(page.getByText('100% closed')).toHaveCount(0);
});
