// @ts-check
import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const envFile = path.resolve(process.env.E2E_ENV_FILE || '.env.e2e');
if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const stagingOrigin = 'https://staging.trkeebpro.app';
const configuredBaseUrl = process.env.E2E_BASE_URL || stagingOrigin;
const target = new URL(configuredBaseUrl);
const hasSmokeWindowHeader = Boolean(String(process.env.STAGING_SMOKE_WINDOW_HEADER || '').trim());

if (target.protocol !== 'https:' || target.hostname !== 'staging.trkeebpro.app') {
  throw new Error(
    `E2E safety gate rejected ${target.origin}. Tests may target only ${stagingOrigin}.`,
  );
}

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: process.env.CI
    ? [['line'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: target.origin,
    // Playwright traces retain request headers, so do not capture the Staging WAF credential.
    trace: hasSmokeWindowHeader ? 'off' : 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    ignoreHTTPSErrors: false,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
