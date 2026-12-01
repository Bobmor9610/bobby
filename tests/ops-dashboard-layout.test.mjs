// Real-layout check of the operations dashboard (third "do now" item above the fold at 360×640 and
// 1366×768) against a local production build with a mocked Arabic payload. Needs a build
// (CI=false react-scripts build in frontend/) and Playwright's Chromium; skipped otherwise.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { measureDashboardLayout } from '../scripts/ops-dashboard-layout-check.mjs';

const buildDir = process.env.OPS_DASHBOARD_BUILD_DIR || 'frontend/build';
const hasBuild = existsSync(`${buildDir}/index.html`);

test('the third queue item is above the fold on a phone and a desktop', { skip: hasBuild ? false : `no build at ${buildDir}`, timeout: 120000 }, async () => {
  const results = await measureDashboardLayout(buildDir);
  for (const result of results) {
    assert.ok(result.thirdBottom !== null, `${result.name}: third item not rendered`);
    assert.ok(result.thirdBottom <= result.height, `${result.name}: third item bottom ${result.thirdBottom}px > ${result.height}px`);
    assert.ok(result.overflow <= 1, `${result.name}: horizontal overflow ${result.overflow}px`);
  }
});
