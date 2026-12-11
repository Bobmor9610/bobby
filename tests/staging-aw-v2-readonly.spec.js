// @ts-check
// AW v2 read-only checks on Staging. Runs only in an open gate window with the four Staging AW v2 flags on
// (tests/aw-v2-e2e-helpers.js, ruling R3); otherwise every test is skipped without a network call.
import { expect, test } from './staging-test.js';
import { api, awSkipReason, expectOk, requireDeployedAw, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });

const skipReason = awSkipReason('accountant', 'admin');

test.describe('AW v2 read-only checks on Staging', () => {
  test.describe.configure({ retries: 0 });
  test.skip(Boolean(skipReason), skipReason);

  test('accountant queues, counts, reports and invariants respond', async ({ page }) => {
    test.setTimeout(90_000);
    await signInAs(page, 'accountant');
    await requireDeployedAw(page);
    await expectOk(await api(page, 'GET', '/accounting/aw-requests/counts'));
    const invariants = await expectOk(await api(page, 'GET', '/accounting/aw-reports/invariants'));
    expect(invariants.ok, JSON.stringify(invariants).slice(0, 400)).toBe(true);
    await page.goto('/accountant/requests');
    // The app shell also carries data-section="finance" on /accountant paths: target the workspace itself.
    await expect(page.locator('section.finance-workspace')).toBeVisible();
    // Positive proof that the flags reached the UI: the loaded queues tablist, not just the absence of the notice.
    await expect(page.getByRole('tablist', { name: 'طوابير المحاسبة' })).toBeVisible();
    await expect(page.getByText('هذه الشاشة غير مفعّلة بعد.')).toHaveCount(0);
  });

  test('admin opens /admin/accounting and cannot write accounting records', async ({ page }) => {
    test.setTimeout(90_000);
    await signInAs(page, 'admin');
    await requireDeployedAw(page);
    await page.goto('/admin/accounting');
    await expect(page.getByRole('heading', { name: 'المحاسبة', exact: true })).toBeVisible();
    // Rendered only by AccountantWorkspace, so the FinanceAdminGate fallback cannot satisfy these checks:
    // the overview links to the queue, and the queue page carries the sections tablist.
    await expect(page.getByRole('link', { name: 'فتح طابور الأعمال الإضافية' })).toBeVisible();
    await page.goto('/admin/accounting/additional-works');
    await expect(page.getByRole('tablist', { name: 'أقسام المحاسبة' })).toBeVisible();
    // Refused on role before the body is read, so nothing is written.
    const res = await api(page, 'POST', '/accounting/bank-transactions', { direction: 'in', valueDate: '2026-12-09', amount: '1.00', bankReference: 'E2E-NO', purpose: 'unknown' });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
  });
});
