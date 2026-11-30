// @ts-check
import { randomUUID } from 'node:crypto';
import { expect, test } from './staging-test.js';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

// The two-layer end-of-day report (PR #68, re-wired after the 2026-11-22 merge): the Worker
// builds both layers from read_daily_manager_performance_input, and closing stores an
// immutable versioned snapshot. Each run saves one "[E2E]" snapshot for the Riyadh day.
const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const email = String(process.env.E2E_OPERATIONS_MANAGER_EMAIL || '').trim();
const rawPassword = String(process.env.E2E_OPERATIONS_MANAGER_PASSWORD || '').trim();
const password = rawPassword ? buildStagingAuthPassword(rawPassword) : '';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());

async function signIn(page) {
  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/operations-manager(?:[/?#]|$)/, { timeout: 20_000 });
}

async function readReport(page) {
  const response = await page.request.get(`/api/operations/daily-report?date=${today}&mode=end_of_day&includeOrders=true`);
  const body = await response.json().catch(() => ({}));
  expect(response.status(), JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.report || body;
}

test.describe('End-of-day performance report on Staging', () => {
  test.skip(!appEnabled || !email || !password, 'An enabled Staging operations-manager session is required.');

  test('the API returns both layers and a closure fingerprint', async ({ page }) => {
    await signIn(page);
    const report = await readReport(page);
    expect(report.operationalDate).toBe(today);
    expect(report.summary).toBeTruthy();
    expect(Array.isArray(report.issues?.items)).toBe(true);
    expect(report.executive && typeof report.executive).toBe('object');
    expect(report.workload && typeof report.workload.total).toBe('number');
    expect(Array.isArray(report.managerPerformance)).toBe(true);
    expect(report.policy?.version).toBeTruthy();
    expect(report.reportFingerprint).toMatch(/^[0-9a-f]{64}$/);
    for (const manager of report.managerPerformance) {
      if (manager.score !== null && manager.score !== undefined) {
        expect(manager.score).toBeGreaterThanOrEqual(0);
        expect(manager.score).toBeLessThanOrEqual(100);
      }
    }
  });

  // Policy v3 (docs/superpowers/specs/2026-12-01-daily-scoring-policy-v3-design.md). Read-only.
  test('the report uses scoring policy v3 with day-close fields', async ({ page }) => {
    await signIn(page);
    const report = await readReport(page);
    expect(report.policy?.version).toBe(3);
    const weights = report.policy?.weights || {};
    expect(Object.values(weights).reduce((sum, value) => sum + Number(value), 0)).toBe(100);
    expect(weights.carry_forward_discipline).toBe(20);
    expect(report.policy?.qualityPenaltyRates?.late_closure).toBe(30);
    expect(report.policy?.qualityPenaltyRates?.awaiting_reason).toBeUndefined();
    for (const manager of report.managerPerformance) {
      const carry = (manager.components || []).find((component) => component.key === 'carry_forward_discipline');
      expect(carry, manager.managerKey).toBeTruthy();
      expect(Array.isArray(carry.evidence)).toBe(true);
      for (const item of carry.evidence) expect([0, 0.5, 1, 1.5]).toContain(item.points);
      const quality = (manager.components || []).find((component) => component.key === 'closure_quality');
      expect(Array.isArray(quality?.lateClosures)).toBe(true);
    }
    expect(report.dayCloseError).toBe(false);
    expect(['on_time', 'late', 'not_closed', 'pending']).toContain(report.dayClose?.status);
    if (['on_time', 'late'].includes(report.dayClose.status)) {
      expect(report.dayClose.closedAt).toBeTruthy();
      expect(report.dayClose.closedAtRiyadh?.time).toMatch(/^\d{2}:\d{2}$/);
      expect(report.dayClose.closedBy && typeof report.dayClose.closedBy).toBe('object');
    } else {
      expect(report.dayClose.closedBy).toBeNull();
    }
    const punctuality = report.closePunctuality;
    expect(punctuality?.toDate).toBe(today);
    expect(punctuality?.days).toHaveLength(7);
    expect(typeof punctuality?.notClosedDays).toBe('number');
    for (const closer of punctuality.closers) {
      expect(closer.onTime + closer.late).toBeGreaterThan(0);
      expect(closer.score).toBeGreaterThanOrEqual(0);
      expect(closer.score).toBeLessThanOrEqual(100);
    }
  });

  test('closing stores an immutable snapshot that reads back with the same evidence', async ({ page }) => {
    await signIn(page);
    let report = await readReport(page);
    const key = randomUUID();
    const close = (fingerprint) => page.request.post('/api/operations/end-of-day-snapshots', {
      headers: { 'Idempotency-Key': key },
      data: { operationalDate: today, title: '[E2E] End-of-day gate', reportFingerprint: fingerprint, managementActions: [] },
    });

    let created = await close(report.reportFingerprint);
    if (created.status() === 409) {
      // The day changed between the read and the close: read once more, as the page does.
      report = await readReport(page);
      created = await close(report.reportFingerprint);
    }
    const createdBody = await created.json().catch(() => ({}));
    expect(created.status(), JSON.stringify(createdBody).slice(0, 300)).toBe(201);
    const snapshot = createdBody.snapshot;
    expect(snapshot?.id).toBeTruthy();
    expect(snapshot.reportFingerprint).toBe(report.reportFingerprint);
    expect(snapshot.reportVersion).toBeGreaterThanOrEqual(2);

    // An exact replay with the same key returns the stored snapshot, never a second one.
    const replay = await close(report.reportFingerprint);
    expect([200, 201]).toContain(replay.status());
    expect(String((await replay.json()).snapshot?.id)).toBe(String(snapshot.id));

    // A fingerprint that no longer matches the day is refused before anything is stored.
    const stale = await close('0'.repeat(64));
    expect(stale.status()).toBe(409);
    expect((await stale.json()).code).toBe('DAILY_REPORT_STALE');

    const listed = await page.request.get(`/api/operations/end-of-day-snapshots?date=${today}&limit=12`);
    expect(listed.status()).toBe(200);
    const stored = ((await listed.json()).snapshots || []).find((item) => String(item.id) === String(snapshot.id));
    expect(stored, 'saved snapshot must be listed for the day').toBeTruthy();
    expect(stored.reportFingerprint).toBe(report.reportFingerprint);
    expect(stored.performance?.workload?.total).toBe(report.workload.total);
    expect((stored.performance?.managerPerformance || []).map((m) => [m.managerKey, m.score]))
      .toEqual(report.managerPerformance.map((m) => [m.managerKey, m.score]));
  });

  test('a closing action is followed up on the next report and can be closed', async ({ page }) => {
    await signIn(page);
    const report = await readReport(page);
    expect(Array.isArray(report.history?.points)).toBe(true);
    expect(report.history.points).toHaveLength(6);
    for (const point of report.history.points) expect(['snapshot', 'recalculated', 'unavailable']).toContain(point.source);
    const manager = report.managerPerformance.find((item) => item.managerTechnicianId) || null;
    test.skip(!manager, 'No owned manager on Staging today.');
    // A per-run marker keeps leftover items from earlier runs out of the match.
    const marker = `[E2E] follow up ${randomUUID()}`;
    const closeWith = (fingerprint) => page.request.post('/api/operations/end-of-day-snapshots', {
      headers: { 'Idempotency-Key': randomUUID() },
      data: { operationalDate: today, title: '[E2E] Action follow-up', reportFingerprint: fingerprint,
        managementActions: [{ managerTechnicianId: manager.managerTechnicianId, correctiveAction: marker, followUpDate: today }] },
    });

    let closed = await closeWith(report.reportFingerprint);
    if (closed.status() === 409) {
      // Live Staging orders changed between the read and the close: read once more and retry with a fresh key.
      const fresh = await readReport(page);
      closed = await closeWith(fresh.reportFingerprint);
    }
    expect(closed.status()).toBe(201);
    const after = await readReport(page);
    const item = after.actionItems.find((entry) => entry.correctiveAction === marker && entry.status === 'open');
    expect(item, 'the new action is listed as open').toBeTruthy();
    expect(item.managerKey).toBe(String(manager.managerTechnicianId));
    const done = await page.request.patch(`/api/operations/end-of-day-action-items/${item.id}`, { data: { status: 'done', note: '[E2E]' } });
    expect(done.status()).toBe(200);
    const again = await page.request.patch(`/api/operations/end-of-day-action-items/${item.id}`, { data: { status: 'done' } });
    expect(again.status()).toBe(409);
  });

  test('operations cannot cancel an order without a reason', async ({ page }) => {
    await signIn(page);
    const orders = await page.request.get('/api/operations/orders?page=1&pageSize=20');
    const order = ((await orders.json()).orders || []).find((item) => !['completed', 'canceled'].includes(String(item.status)));
    test.skip(!order, 'No open Staging order.');
    const response = await page.request.put(`/api/operations/orders/${order.numericId || order.id}/status`, { data: { status: 'canceled' } });
    expect(response.status()).toBe(422);
    expect((await response.json()).code).toBe('ORDER_REASON_REQUIRED');
  });

  test('the page shows the management layer without horizontal overflow on desktop, tablet and mobile', async ({ page }) => {
    await signIn(page);
    for (const [width, height] of [[1440, 900], [820, 1180], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`/operations-manager/operations-date?date=${today}`);
      await expect(page.locator('.executive-summary'), `executive layer at ${width}px`).toBeVisible({ timeout: 20_000 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflow, `no horizontal overflow at ${width}px`).toBe(false);
    }
    // The date control and the first management control are reachable with the keyboard.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('#operations-date-control').focus();
    await expect(page.locator('#operations-date-control')).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement && document.activeElement !== document.body)).toBe(true);
  });

  test('the monitoring report opens from the menu and matches the end-of-day totals', async ({ page }) => {
    await signIn(page);
    await page.goto('/operations-manager');
    await page.getByRole('link', { name: /Daily monitoring report/i }).first().click();
    await expect(page).toHaveURL(/\/operations-manager\/daily-monitoring/);
    await expect(page.locator('.reports-ui')).toBeVisible();
    const [monitoringResponse, endOfDayResponse] = await Promise.all([
      page.request.get(`/api/operations/daily-report?date=${today}&mode=monitoring`),
      page.request.get(`/api/operations/daily-report?date=${today}&mode=end_of_day`),
    ]);
    expect(monitoringResponse.status(), 'monitoring layer status').toBe(200);
    expect(endOfDayResponse.status(), 'end-of-day layer status').toBe(200);
    const monitoring = await monitoringResponse.json();
    const endOfDay = await endOfDayResponse.json();
    const m = monitoring.report || monitoring;
    const e = endOfDay.report || endOfDay;
    expect(m.workload.total).toBe(e.workload.total);
    expect(m.workload.outcomes).toEqual(e.workload.outcomes);
    // The rendered monitoring page shows the same total as the end-of-day calculation.
    const renderedTotal = page.locator('[data-testid="workload-total"]');
    await expect(renderedTotal).toBeVisible({ timeout: 20_000 });
    expect(Number((await renderedTotal.textContent()).trim())).toBe(e.workload.total);
    // History recalculation does not run in monitoring mode.
    expect(m.history ?? null).toBeNull();
  });

  test('a keyboard user can move from the date control to a manager card and its action fields', async ({ page }) => {
    await signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/operations-manager/operations-date?date=${today}`);
    await expect(page.locator('.executive-summary')).toBeVisible({ timeout: 20_000 });
    // The page auto-selects the first manager, so Enter is only proven on a card that starts unselected.
    const cards = page.locator('.r-manager-card');
    await cards.first().waitFor({ state: 'attached', timeout: 20_000 }).catch(() => {});
    test.skip((await cards.count()) < 2, 'Need two managers on the Staging day to prove Enter activation.');
    await page.locator('#operations-date-control').focus();
    const focusedCardState = () => page.evaluate(() => {
      const el = document.activeElement;
      return el?.classList.contains('r-manager-card') ? el.getAttribute('aria-pressed') : null;
    });
    let unselectedFocused = false;
    for (let step = 0; step < 60 && !unselectedFocused; step += 1) {
      await page.keyboard.press('Tab');
      unselectedFocused = (await focusedCardState()) === 'false';
    }
    expect(unselectedFocused, 'an unselected manager card is reachable by Tab within 60 steps').toBe(true);
    expect(await focusedCardState()).toBe('false');
    await page.keyboard.press('Enter');
    expect(await focusedCardState(), 'Enter selects the focused manager card').toBe('true');
  });
  // Read-only: opens the inline form but never saves, so no shared Staging order is changed.
  test('awaiting-reason rows offer an add-reason form that opens without saving', async ({ page }) => {
    await signIn(page);
    await page.goto(`/operations-manager/operations-date?date=${today}`);
    await expect(page.locator('.executive-summary')).toBeVisible({ timeout: 20_000 });
    const addReason = page.locator('#awaiting-reason-section').getByRole('button', { name: 'Add reason' }).first();
    test.skip((await addReason.count()) === 0, 'No order is awaiting a reason on the Staging day.');
    await addReason.click();
    await expect(page.locator('.add-reason-form select').first()).toBeVisible();
    await expect(page.locator('.add-reason-form').getByRole('button', { name: 'Save reason' })).toBeVisible();
  });
});
