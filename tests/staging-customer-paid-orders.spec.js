// @ts-check
// Customer-paid installation order on Staging (CUSTOMER_PAID_ORDERS_HTTP_ENABLED="true" in [env.staging.vars]):
// customer service creates it from the seeded completed delivery, the operations manager assigns the [E2E] technician
// manager (manual assignment takes top-level managers only), customer service sends it for payment, the technician
// cannot complete it before collecting the cash, and the accountant sees a payable of the extra line only.
// Every run makes its own paid order and leaves it completed, with a ready 40.00 payable on the [E2E] contractor
// (E2E data, not real money); scripts/seed-staging-e2e.mjs replaces the source once its units are used up.
// No installation pay rule exists on Staging, so nothing here asserts a pay accrual.
import { randomUUID } from 'node:crypto';
import { expect, test } from './staging-test.js';
import { api, awSkipReason, bankLine, expectOk, requireDeployedAw, riyadhToday, signInAs } from './aw-v2-e2e-helpers.js';
import { STAGING_CPO_CATALOG_ITEMS, STAGING_CPO_SOURCE_PHONE, STAGING_CPO_SOURCE_REFERENCE } from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

const skipReason = awSkipReason('customerService', 'operationsManager', 'technician', 'accountant');
const RUN = `${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
const CUSTOMER_NAME = `[E2E] تركيب مدفوع ${RUN}`;
// Not the source's phone, so a search by that phone lists sources only.
const CUSTOMER_PHONE = '0500990006';
const MANAGER_NAME = '[E2E] Staging Technician Manager';
const [INSTALL_ITEM, EXTRA_ITEM] = STAGING_CPO_CATALOG_ITEMS;
// 150.00 installation + 40.00 extra, VAT 15%.
const GROSS = '218.50';
const EXTRA_NET = '40.00';

const numericId = (order) => Number(String(order.numericId || order.id).replace(/^ORD-/i, ''));

test.describe('Customer-paid installation: create, assign, pay on arrival, complete, account', () => {
  test.skip(Boolean(skipReason), skipReason);
  let orderId;
  let requestId;
  let requestNumber;

  const panel = (page) => page.getByTestId('cpo-panel');
  const officePath = (role) => `/${role}/orders/ORD-${orderId}`;

  test('customer service creates the paid order from the completed delivery', async ({ page }) => {
    test.setTimeout(120_000);
    // /api/aw/status refuses customer service, so the accountant confirms the deployment first.
    await signInAs(page, 'accountant');
    await requireDeployedAw(page);
    await signInAs(page, 'customerService');
    expect(await expectOk(await api(page, 'GET', '/customer-paid-orders/status'))).toMatchObject({ enabled: true });

    const found = await expectOk(await api(page, 'GET', `/operations/orders?page=1&pageSize=50&search=${STAGING_CPO_SOURCE_PHONE}`));
    const sources = (found.orders || []).filter((o) => o.requestNumber === STAGING_CPO_SOURCE_REFERENCE && o.status === 'completed');
    expect(sources.length, `${STAGING_CPO_SOURCE_REFERENCE} must be seeded by scripts/seed-staging-e2e.mjs`).toBeGreaterThan(0);
    const sourceId = Math.max(...sources.map(numericId));

    await page.goto(`/customer-service/orders/ORD-${sourceId}`);
    await panel(page).getByRole('link', { name: 'طلب تركيب مدفوع' }).click();
    await expect(page).toHaveURL(new RegExp(`/customer-service/paid-installation/new\\?source=(ORD-)?${sourceId}$`));
    await page.locator('input[name="name"]').fill(CUSTOMER_NAME);
    await page.locator('input[name="phone"]').fill(CUSTOMER_PHONE);
    // Today: an internal order may be completed on or after its scheduled date only.
    await page.locator('input[name="preferredDate"]').fill(riyadhToday());
    const choose = async (index, item) => {
      const select = page.locator(`select[name="line-${index}-item"]`);
      const value = await select.locator('option', { hasText: item.labelAr }).getAttribute('value');
      await select.selectOption(String(value));
    };
    await choose(0, INSTALL_ITEM);
    await page.getByRole('button', { name: 'إضافة بند من القائمة' }).click();
    await choose(1, EXTRA_ITEM);
    await expect(page.getByTestId('cpo-total')).toContainText(GROSS);
    await page.getByRole('button', { name: 'حفظ الطلب' }).click();

    await expect(page).toHaveURL(/\/customer-service\/orders\/ORD-\d+$/);
    orderId = Number(page.url().match(/ORD-(\d+)$/)?.[1]);
    expect(orderId).not.toBe(sourceId);
    await expect(panel(page)).toContainText('تركيب مدفوع · CPO-');
    await expect(panel(page)).toContainText('أسند الطلب إلى فني قبل إرساله للدفع.');
  });

  test('operations manager assigns the technician and customer service sends it for payment', async ({ page }) => {
    test.skip(!orderId, 'No order from the previous step.');
    test.setTimeout(150_000);
    await signInAs(page, 'operationsManager');
    await page.goto(officePath('operations-manager'));
    const assignment = page.locator('.ops-order-assignment-panel');
    await assignment.getByRole('button', { name: 'تغيير التعيين' }).click();
    await assignment.locator('select[data-assignment-select]').selectOption({ label: MANAGER_NAME });
    await assignment.locator('select[data-assignment-reason]').selectOption({ index: 1 });
    await assignment.getByRole('button', { name: 'حفظ التعيين' }).click();
    // The current-team line; the open form's options also hold the name.
    await expect(assignment.locator('.task-detail-head strong')).toHaveText(MANAGER_NAME);

    await signInAs(page, 'customerService');
    await page.goto(officePath('customer-service'));
    await panel(page).getByRole('button', { name: 'إرسال للدفع' }).click();
    await expect(panel(page)).toContainText('طلب الدفع AWR-');
    // The request status (the order line says «بانتظار الدفع» even before submit).
    await expect(panel(page)).toContainText('بانتظار التحصيل');
    const paid = await expectOk(await api(page, 'GET', `/customer-paid-orders/${orderId}`));
    expect(paid).toMatchObject({ paymentCleared: false, needsPricing: false, totals: { gross: GROSS },
      request: { status: 'awaiting_payment', grossTotal: GROSS } });
    ({ id: requestId, requestNumber } = paid.request);
  });

  test('technician starts unpaid, cannot complete, records the cash, then completes', async ({ page }) => {
    test.skip(!requestId, 'No request from the previous step.');
    test.setTimeout(150_000);
    await signInAs(page, 'technician');
    await page.goto(`/technician/orders/ORD-${orderId}`);
    const blocked = page.getByText('يتاح إنهاء الطلب بعد الدفع.');
    await expect(blocked).toBeVisible();
    const early = await api(page, 'POST', `/operations/orders/${orderId}/complete-internal`);
    expect(early.status, JSON.stringify(early.body)).toBe(409);
    expect(early.body.code).toBe('CPO_PAYMENT_REQUIRED');

    // Starting the route needs no payment: the cash is collected on arrival.
    const start = page.locator('.task-quick-grid').getByRole('button', { name: 'في الطريق' });
    await start.click();
    await expect(start).toBeHidden();
    await expect(blocked).toBeVisible();

    await page.locator('button[data-action="collect"]').click();
    await expect(page.locator('[data-status="ready_to_execute"]')).toBeVisible();
    await expect(blocked).toBeHidden();

    await page.goto('/technician/closure');
    const row = page.locator('article.closure-center-row').filter({ hasText: CUSTOMER_NAME });
    await row.getByRole('button', { name: 'إغلاق مباشر' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'تأكيد وإغلاق الطلب' }).click();
    await dialog.getByRole('button', { name: 'تم', exact: true }).click();
    await expect(dialog).toBeHidden();
  });

  test('accountant sees the paid installation request with a payable of the extra line net', async ({ page }) => {
    test.skip(!requestId, 'No request from the previous step.');
    test.setTimeout(120_000);
    await signInAs(page, 'accountant');
    const paid = await expectOk(await api(page, 'GET', `/customer-paid-orders/${orderId}`));
    expect(paid).toMatchObject({ paymentCleared: true, order: { status: 'completed' } });

    await page.goto('/accountant/requests');
    await page.locator('[data-queue="all"]').click();
    const row = page.locator('tr').filter({ hasText: requestNumber });
    await expect(row).toContainText('تركيب مدفوع');
    await row.getByRole('link', { name: 'فتح' }).click();
    await expect(page.getByText(`مستحق المقاول (صافي بدون ضريبة): ${EXTRA_NET}`)).toBeVisible();
    const file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    expect(file.payable).toMatchObject({ amount: EXTRA_NET, rule: 'net_of_vat_v1' });
  });

  // Leaves no custody or open request behind on the [E2E] contractor for the other accounting specs.
  test('the request is executed, remitted, invoiced and closed', async ({ page }) => {
    test.skip(!requestId, 'No request from the previous step.');
    test.setTimeout(150_000);
    await signInAs(page, 'technician');
    const detail = await expectOk(await api(page, 'GET', `/technician/aw-requests/${requestId}`));
    await expectOk(await api(page, 'POST', `/technician/aw-requests/${requestId}/execution-report`,
      { expectedVersion: detail.version, lines: detail.lines.map((l) => ({ lineId: l.id, executedQuantity: l.orderedQuantity })) }));

    await signInAs(page, 'accountant');
    let file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    const bankId = await bankLine(page, { direction: 'in', amount: GROSS, bankReference: `E2E-CPO-RMT-${requestId}`,
      purpose: 'contractor_remittance', contractorTechnicianId: file.contractorTechnicianId });
    await expectOk(await api(page, 'POST', '/accounting/contractor-remittances', { bankTransactionId: bankId, requestId: Number(requestId) }));
    file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    file = await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/execution-review`,
      { expectedVersion: file.version, action: 'approve', supplyDate: riyadhToday() }));
    await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`,
      { kind: 'invoice', number: `E2E-CPO-INV-${requestId}`, issueDate: riyadhToday(), grossAmount: GROSS }));
    file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    expect((await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/close`, { expectedVersion: file.version }))).status).toBe('closed');
  });
});
