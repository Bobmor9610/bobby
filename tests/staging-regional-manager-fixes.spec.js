// @ts-check
import { expect, test } from './staging-test.js';

test.use({ trace: 'off', video: 'off' });

const managerEmail = String(process.env.E2E_TECHNICIAN_MANAGER_EMAIL || '').trim();
const managerPassword = String(
  process.env.E2E_TECHNICIAN_MANAGER_PASSWORD || process.env.E2E_TECHNICIAN_PASSWORD || '',
);

async function signIn(page) {
  expect(managerEmail, 'Missing Staging technician-manager email').not.toBe('');
  expect(managerPassword, 'Missing Staging technician-manager password').not.toBe('');
  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(managerEmail);
  await page.locator('input[name="password"]').fill(managerPassword);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/technician(?:[/?#]|$)/, { timeout: 20_000 });
}

test('regional manager opens a selectable printable order and can round-trip warehouse receipt', async ({ page }) => {
  await signIn(page);
  const row = page.locator('.technician-order-row').first();
  await expect(row).toBeVisible();

  const receiptState = row.locator('.warehouse-receipt');
  const initialState = (await receiptState.textContent())?.trim();
  const receiptButton = row.locator('.technician-order-manager-actions button');
  const firstUpdate = page.waitForResponse((response) =>
    response.request().method() === 'PUT'
      && new URL(response.url()).pathname.endsWith('/warehouse-receipt'));
  await receiptButton.click();
  expect((await firstUpdate).status()).toBe(200);
  await expect(receiptState).not.toHaveText(initialState || '');

  const restoreUpdate = page.waitForResponse((response) =>
    response.request().method() === 'PUT'
      && new URL(response.url()).pathname.endsWith('/warehouse-receipt'));
  await receiptButton.click();
  expect((await restoreUpdate).status()).toBe(200);
  await expect(receiptState).toHaveText(initialState || '');
  await expect(page.locator('.technician-order-list > .technician-order-alert')).toHaveCount(0);

  await row.locator('.technician-order-open').click();
  await page.getByRole('button', { name: 'All details' }).click();
  const exportButton = page.getByRole('button', { name: 'Export order' }).first();
  await expect(exportButton).toBeVisible();
  const printablePromise = page.waitForEvent('popup');
  await exportButton.click();
  const printable = await printablePromise;
  await printable.waitForLoadState('domcontentloaded');
  await expect(printable.locator('body')).toContainText('Installation Order / Commissioning Report');
  await expect(printable.locator('body')).toContainText('Device name / model');
  await expect(printable.locator('body')).toContainText('Capacity (tons)');
  expect(await printable.locator('img, canvas').count(), 'Printable order must remain native selectable text').toBe(0);
});
