// @ts-check
import { expect, test } from './staging-test.js';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

// Weekly and monthly performance (docs/superpowers/specs/2026-12-01-weekly-monthly-performance-design.md).
// Read-only: one GET for the current Riyadh week; nothing is written.
const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const email = String(process.env.E2E_OPERATIONS_MANAGER_EMAIL || '').trim();
const rawPassword = String(process.env.E2E_OPERATIONS_MANAGER_PASSWORD || '').trim();
const password = rawPassword ? buildStagingAuthPassword(rawPassword) : '';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());

function weekStart(isoDate) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - date.getUTCDay());
  return date.toISOString().slice(0, 10);
}

async function signIn(page) {
  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/operations-manager(?:[/?#]|$)/, { timeout: 20_000 });
}

test.describe('Weekly and monthly performance on Staging', () => {
  test.skip(!appEnabled || !email || !password, 'An enabled Staging operations-manager session is required.');

  test('the current week returns 200 with the expected shape', async ({ page }) => {
    await signIn(page);
    const start = weekStart(today);
    const response = await page.request.get(`/api/operations/performance-periods?period=week&start=${start}`);
    const body = await response.json().catch(() => ({}));
    expect(response.status(), JSON.stringify(body).slice(0, 300)).toBe(200);
    expect(body.period).toBe('week');
    expect(body.start).toBe(start);
    expect(body.days).toHaveLength(7);
    for (const day of body.days) expect(['closed', 'not_closed', 'pending']).toContain(day.status);
    expect(body.days.find((day) => day.date === today)?.status).not.toBe('not_closed');
    expect(body.team && typeof body.team.closedDays).toBe('number');
    expect(body.team.totalDays).toBe(7);
    expect(Array.isArray(body.managers)).toBe(true);
    for (const manager of body.managers) {
      expect(manager.daily).toHaveLength(7);
      if (manager.score !== null) {
        expect(manager.score).toBeGreaterThanOrEqual(0);
        expect(manager.score).toBeLessThanOrEqual(100);
      }
      if (!manager.sufficient) expect(manager.rank).toBeNull();
    }
    expect(Array.isArray(body.dayClose?.closers)).toBe(true);
    expect(body.previous?.end).toBeTruthy();
    expect(Array.isArray(body.otherPolicyDays)).toBe(true);
  });

  test('a start that is not a Sunday is rejected with 400', async ({ page }) => {
    await signIn(page);
    const start = weekStart(today);
    const monday = new Date(`${start}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() + 1);
    const response = await page.request.get(`/api/operations/performance-periods?period=week&start=${monday.toISOString().slice(0, 10)}`);
    expect(response.status()).toBe(400);
  });
});
