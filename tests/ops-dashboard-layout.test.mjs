// Real-layout check of the operations dashboard (third "do now" item above the fold at 360×640 and
// 1366×768) and of page-level horizontal overflow on the main operations pages, against a local production build with a mocked Arabic payload. Needs a build
// (CI=false react-scripts build in frontend/) and Playwright's Chromium; skipped otherwise.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { measureDashboardLayout, measureGuideOverlap, measurePageOverflow, OVERFLOW_PAGES, OVERFLOW_VIEWPORTS } from '../scripts/ops-dashboard-layout-check.mjs';

const buildDir = process.env.OPS_DASHBOARD_BUILD_DIR || 'frontend/build';
const hasBuild = existsSync(`${buildDir}/index.html`);

test('the third queue item is above the fold on a phone and a desktop', { skip: hasBuild ? false : `no build at ${buildDir}`, timeout: 120000 }, async () => {
  const results = await measureDashboardLayout(buildDir);
  for (const result of results) {
    assert.ok(result.thirdBottom !== null, `${result.name}: third item not rendered`);
    assert.ok(result.thirdBottom <= result.limit, `${result.name}: third item bottom ${result.thirdBottom}px > ${result.limit}px`);
    assert.ok(result.overflow <= 1, `${result.name}: horizontal overflow ${result.overflow}px`);
  }
});

test('the guide launcher never overlaps the header, menu, workspace switcher or command bar at 360x640', { skip: hasBuild ? false : `no build at ${buildDir}`, timeout: 180000 }, async () => {
  const results = await measureGuideOverlap(buildDir, { screenshotDir: process.env.OPS_GUIDE_SHOTS || '' });
  assert.ok(results.length >= 6);
  for (const result of results) {
    assert.ok(result.trigger, `${result.route}: guide launcher not visible`);
    assert.ok(result.inViewport, `${result.route}: launcher outside the viewport`);
    assert.ok(result.label, `${result.route}: launcher has no label`);
    assert.deepEqual(result.overlaps, [], `${result.route} hint=${result.hint}: ${result.overlaps.join('; ')}`);
  }
});

test('no operations page overflows horizontally (5 sizes, light and dark, Arabic and English)', { skip: hasBuild ? false : `no build at ${buildDir}`, timeout: 1200000 }, async () => {
  const results = await measurePageOverflow(buildDir);
  assert.equal(results.length, OVERFLOW_PAGES.length * OVERFLOW_VIEWPORTS.length * 4);
  const failures = results.filter((result) => !result.ok)
    .map((result) => `${result.name} ${result.lang} ${result.scheme} ${result.width}x${result.height}: ${result.overflow}px ${result.offenders.map((o) => o.label).join(', ')}`);
  assert.deepEqual(failures, []);
});
