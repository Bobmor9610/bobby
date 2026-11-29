// @ts-check
import { expect, test } from './staging-test.js';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });
test.setTimeout(180_000);

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const fixtureEnabled = process.env.E2E_ZAMIL_STAGING_FIXTURE === 'true';
const runnerEnabled = process.env.STAGING_ZAMIL_RUNNER_ENABLED === 'true';
const adminEmail = String(process.env.E2E_ADMIN_EMAIL || '').trim();
const rawPassword = String(process.env.E2E_ADMIN_PASSWORD || '').trim();
const adminPassword = rawPassword ? buildStagingAuthPassword(rawPassword) : '';

function zamilSource(payload = {}) {
  return (Array.isArray(payload.sources) ? payload.sources : [])
    .find((source) => source?.sourceId === 'zamil');
}

test('admin Smart refresh reaches the isolated Staging runner and completes as smart', async ({ page }) => {
  test.skip(
    !runnerEnabled,
    'Staging Zamil runner is disabled; Smart refresh acceptance is unverified.',
  );
  test.skip(
    !appEnabled || !fixtureEnabled || !adminEmail || !adminPassword,
    'Enabled Staging, the synthetic runner, and an admin session are required.',
  );

  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(adminEmail);
  await page.locator('input[name="password"]').fill(adminPassword);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });

  const beforeResponse = await page.request.get('/api/admin/order-sources');
  expect(beforeResponse.status(), await beforeResponse.text()).toBe(200);
  const beforePayload = await beforeResponse.json();
  const priorRunIds = new Set(
    (zamilSource(beforePayload)?.syncHealth?.recentRuns || []).map((run) => String(run.id || '')),
  );

  await page.goto('/admin/settings#admin-settings-connections');
  await expect(page.getByRole('heading', { name: 'Order sources' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Full sync' })).toBeVisible();
  const smartButton = page.getByRole('button', { name: 'Smart refresh now' });
  await expect(smartButton).toBeVisible();

  const [syncResponse] = await Promise.all([
    page.waitForResponse((response) => (
      response.request().method() === 'POST'
      && response.url().includes('/api/admin/order-sources/zamil/sync')
    )),
    smartButton.click(),
  ]);
  expect(syncResponse.status(), await syncResponse.text()).toBe(200);
  const syncPayload = await syncResponse.json();
  expect(syncPayload.sync?.syncMode).toBe('smart');

  let completedRunId = '';
  await expect.poll(async () => {
    const response = await page.request.get('/api/admin/order-sources');
    if (response.status() !== 200) return `http-${response.status()}`;
    const payload = await response.json();
    const run = (zamilSource(payload)?.syncHealth?.recentRuns || []).find((candidate) => (
      !priorRunIds.has(String(candidate.id || ''))
      && candidate.syncMode === 'smart'
    ));
    completedRunId = String(run?.id || '');
    return run ? `${run.status}:${run.syncMode}` : 'waiting';
  }, {
    message: 'A new smart Zamil run should be completed by the isolated Staging runner.',
    timeout: 120_000,
    intervals: [2_000, 5_000, 10_000],
  }).toBe('completed:smart');
  expect(completedRunId).not.toBe('');

  await page.reload();
  await expect(page.getByText(/Healthy\s*·\s*Smart/).first()).toBeVisible({ timeout: 30_000 });
});
