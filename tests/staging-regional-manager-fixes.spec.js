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
  // Export now saves a text PDF (downloadTextPdf / jsPDF) instead of opening a printable popup.
  const downloadPromise = page.waitForEvent('download');
  await exportButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const pdf = Buffer.concat(chunks).toString('latin1');
  expect(pdf.startsWith('%PDF-'), 'Export order must produce a PDF').toBe(true);
  expect(pdf, 'Exported order must embed a text font').toMatch(/\/Type\s*\/Font/);
  expect(pdf, 'Exported order must remain native selectable text, not images').not.toMatch(/\/Subtype\s*\/Image/);
});
