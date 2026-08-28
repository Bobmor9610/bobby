// @ts-check
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import sharp from 'sharp';
import { expect, test } from '@playwright/test';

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

test('regional manager exports a rendered order PDF and can round-trip warehouse receipt', async ({ page }, testInfo) => {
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
  const downloadPromise = page.waitForEvent('download');
  await exportButton.click();
  const download = await downloadPromise;
  const pdfPath = testInfo.outputPath('regional-manager-order.pdf');
  await download.saveAs(pdfPath);
  expect(fs.statSync(pdfPath).size).toBeGreaterThan(10_000);

  const imagePrefix = testInfo.outputPath('regional-manager-order-page');
  execFileSync('pdftoppm', ['-f', '1', '-singlefile', '-png', '-r', '72', pdfPath, imagePrefix]);
  const stats = await sharp(`${imagePrefix}.png`).stats();
  expect(stats.entropy, 'Rendered PDF page must contain visible non-white information').toBeGreaterThan(0.01);
});
