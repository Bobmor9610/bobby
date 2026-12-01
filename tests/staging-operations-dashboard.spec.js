// @ts-check
import { expect, test } from './staging-test.js';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

// Operations dashboard (docs/superpowers/specs/2026-12-01-operations-dashboard-design.md).
// Read-only: GET requests and page views only; nothing is written.
const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const email = String(process.env.E2E_OPERATIONS_MANAGER_EMAIL || '').trim();
const rawPassword = String(process.env.E2E_OPERATIONS_MANAGER_PASSWORD || '').trim();
const password = rawPassword ? buildStagingAuthPassword(rawPassword) : '';
const COUNTERS = ['at_risk', 'late_execution', 'forgotten', 'zamil_return', 'unassigned_today', 'open_emergency'];

async function signIn(page) {
  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/operations-manager(?:[/?#]|$)/, { timeout: 20_000 });
}

function listQuery(target) {
  const params = new URLSearchParams({ category: target.category, date: target.date, page: '1', pageSize: '1' });
  if (target.team) params.set('team', String(target.team));
  if (target.hour !== undefined && target.hour !== null) params.set('hour', String(target.hour));
  if (target.asOf) params.set('asOf', target.asOf);
  return `/api/operations/orders?${params}`;
}

test.describe('Operations dashboard on Staging', () => {
  test.skip(!appEnabled || !email || !password, 'An enabled Staging operations-manager session is required.');

  test('the operations view returns the six counters, each with a list target', async ({ page }) => {
    await signIn(page);
    const response = await page.request.get('/api/operations/dashboard?view=operations');
    const body = await response.json().catch(() => ({}));
    expect(response.status(), JSON.stringify(body).slice(0, 300)).toBe(200);
    expect(body.schemaVersion).toBe(1);
    expect(body.counters.map((counter) => counter.key)).toEqual(COUNTERS);
    for (const counter of body.counters) {
      expect(counter.target?.kind).toBe('orders');
      if (counter.value !== null) expect(counter.value).toBeGreaterThanOrEqual(0);
    }
    expect(Array.isArray(body.actionQueue)).toBe(true);
    // The full ranked queue (owner feedback 2026-12-01), capped at 200 for safety.
    expect(body.actionQueue.length).toBeLessThanOrEqual(200);
    expect(body.actionQueue.length).toBe(Math.min(body.actionQueueTotal, 200));
    expect(new Set(body.actionQueue.map((item) => item.orderId)).size).toBe(body.actionQueue.length);
    const executive = await page.request.get('/api/operations/dashboard?view=executive');
    expect(executive.status()).toBe(403);
  });

  test('every counter equals the total of the list its target opens', async ({ page }) => {
    await signIn(page);
    const body = await (await page.request.get('/api/operations/dashboard?view=operations')).json();
    expect(body.sectionStatus?.orders).toBe('ok');
    for (const counter of body.counters) {
      const list = await page.request.get(listQuery(counter.target));
      const listBody = await list.json().catch(() => ({}));
      expect(list.status(), `${counter.key}: ${JSON.stringify(listBody).slice(0, 200)}`).toBe(200);
      expect(listBody.total, counter.key).toBe(counter.value);
    }
  });

  test('the dashboard loads as the home page and a counter opens the filtered list with the same count', async ({ page }) => {
    await signIn(page);
    await page.goto('/operations-manager');
    const strip = page.getByTestId('now-strip');
    await expect(strip).toBeVisible({ timeout: 20_000 });
    await expect(strip.locator(':scope > li')).toHaveCount(6);
    for (const key of COUNTERS) await expect(page.getByTestId(`counter-${key}`)).toBeVisible();
    await expect(page.getByTestId('action-queue').or(page.getByText(/Nothing needs intervention/))).toBeVisible();

    const value = (await page.getByTestId('counter-value-forgotten').innerText()).trim();
    await page.getByTestId('counter-forgotten').click();
    await expect(page).toHaveURL(/\/operations-manager\/orders\?category=forgotten/);
    await expect(page.getByTestId('category-filter')).toBeVisible();
    const total = page.getByTestId('category-total');
    await expect(total).toBeVisible({ timeout: 20_000 });
    expect((await total.innerText()).replace(/\D+/g, '')).toBe(value);
  });

  test('the third queue item is visible without scrolling on a 360×640 phone and a 1366×768 desktop', async ({ page }) => {
    await signIn(page);
    for (const viewport of [{ width: 360, height: 640 }, { width: 1366, height: 768 }]) {
      await page.setViewportSize(viewport);
      await page.goto('/operations-manager');
      await expect(page.getByTestId('now-strip')).toBeVisible({ timeout: 20_000 });
      const items = page.locator('[data-testid="action-queue"] > li');
      const count = await items.count();
      if (count >= 3) {
        const box = await items.nth(2).boundingBox();
        expect(box, `${viewport.width}px`).not.toBeNull();
        expect(box.y + box.height, `${viewport.width}px`).toBeLessThanOrEqual(viewport.height);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${viewport.width}px horizontal overflow`).toBeLessThanOrEqual(1);
    }
  });
});
