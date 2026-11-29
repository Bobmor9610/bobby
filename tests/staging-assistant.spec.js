// @ts-check
import { expect, test } from './staging-test.js';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });

// Proves the deployed Staging Worker answers through its configured AI provider
// (env.AI.run for Workers AI). Each run spends one question of the Staging daily
// limit; questions and answers are not stored by the Worker.
const appEnabled = process.env.E2E_APP_ENABLED === 'true';

function credentials(role) {
  const email = String(process.env[`E2E_${role}_EMAIL`] || '').trim();
  const raw = String(process.env[`E2E_${role}_PASSWORD`] || '').trim();
  return { email, password: raw ? buildStagingAuthPassword(raw) : '' };
}

async function signIn(page, { email, password }) {
  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });
}

test('admin gets a grounded assistant answer from the deployed Staging Worker', async ({ page }) => {
  const admin = credentials('ADMIN');
  test.skip(!appEnabled || !admin.email || !admin.password, 'An enabled Staging admin session is required.');
  await signIn(page, admin);

  const status = await page.request.get('/api/assistant/status');
  expect(status.status()).toBe(200);
  expect((await status.json()).enabled, 'ASSISTANT_HTTP_ENABLED must be "true" on Staging').toBe(true);

  const asked = await page.request.post('/api/assistant/ask', {
    data: { question: 'How do I review the orders list?', locale: 'en' },
  });
  const body = await asked.json().catch(() => ({}));
  // ASSISTANT_DISABLED here means assistant_settings.enabled is still false on Staging.
  expect(asked.status(), JSON.stringify(body)).toBe(200);
  expect(typeof body.answer).toBe('string');
  expect(body.answer.trim().length).toBeGreaterThan(0);
  expect(body.locale).toBe('en');
  expect(Array.isArray(body.sources)).toBe(true);
});

test('customers cannot use the assistant', async ({ page }) => {
  const customer = credentials('CUSTOMER');
  test.skip(!appEnabled || !customer.email || !customer.password, 'An enabled Staging customer session is required.');
  await signIn(page, customer);

  const status = await page.request.get('/api/assistant/status');
  expect(status.status()).toBe(200);
  expect((await status.json()).enabled).toBe(false);

  const asked = await page.request.post('/api/assistant/ask', {
    data: { question: 'How do I review the orders list?', locale: 'en' },
  });
  expect(asked.status()).not.toBe(200);
});
