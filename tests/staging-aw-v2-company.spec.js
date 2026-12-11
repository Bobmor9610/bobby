// @ts-check
// AW v2 company flow on the [E2E] AW v2 company order with the seeded [E2E] company account:
// approval, partial execution, external invoice, allocation, payable ready, close.
import { expect, test } from './staging-test.js';
import { STAGING_AW_COMPANY_NAME } from '../scripts/seed-staging-e2e.mjs';
import { api, awSkipReason, bankLine, expectOk, prepareFamily, riyadhDatePlusDays, riyadhToday, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

const skipReason = awSkipReason('technician', 'accountant');

// [E2E] item 100.00 x 10 -> approved gross 1150.00; executed 7 -> final gross 1150.00 - round(1150.00 x 3/10, 2) = 805.00,
// final net 700.00.
test.describe('AW v2 company: approval, partial execution, external invoice, allocation, payout', () => {
  test.skip(Boolean(skipReason), skipReason);
  let requestId; let invoiceId; let finalGross; let accountId; let executed = false;

  test('technician submits for a company; accountant assigns buyer and records approval', async ({ page }) => {
    test.setTimeout(150_000);
    const { orderId, item } = await prepareFamily(page, 'company');
    const submitted = await api(page, 'POST', `/technician/orders/${orderId}/aw-requests`, { buyerKind: 'company', lines: [{ catalogItemId: item.id, quantity: '10' }] });
    await expectOk(submitted, 201);
    requestId = submitted.body.id;
    await signInAs(page, 'accountant');
    const accounts = await expectOk(await api(page, 'GET', `/accounting/customer-accounts?q=${encodeURIComponent(STAGING_AW_COMPANY_NAME)}`));
    const account = (accounts.items || []).find((a) => a.legalName === STAGING_AW_COMPANY_NAME);
    expect(account, `${STAGING_AW_COMPANY_NAME} must be seeded by scripts/seed-staging-e2e.mjs`).toBeTruthy();
    accountId = account.id;
    let file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    file = await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/buyer`, { expectedVersion: file.version, customerAccountId: accountId }));
    expect(file.grossTotal).toBe('1150.00');
    file = await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/company-approval`, { expectedVersion: file.version, representativeName: '[E2E] ممثل',
      approvedGross: file.grossTotal, reference: `E2E-PO-${requestId}` }));
    expect(file.status).toBe('ready_to_execute');
  });

  test('technician reports 7 of 10; accountant reviews with a due date and records the invoice', async ({ page }) => {
    test.skip(!requestId || !accountId, 'No approved request from the previous step.');
    test.setTimeout(120_000);
    await signInAs(page, 'technician');
    const detail = await expectOk(await api(page, 'GET', `/technician/aw-requests/${requestId}`));
    const report = await expectOk(await api(page, 'POST', `/technician/aw-requests/${requestId}/execution-report`, { expectedVersion: detail.version,
      lines: [{ lineId: detail.lines[0].id, executedQuantity: '7', shortfallReason: '[E2E] نقص' }] }));
    expect(report.status).toBe('execution_reported');
    executed = true;
    await signInAs(page, 'accountant');
    let file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    file = await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/execution-review`, { expectedVersion: file.version, action: 'approve',
      supplyDate: riyadhToday(), invoiceDueDate: riyadhDatePlusDays(30) }));
    finalGross = file.finalGrossTotal;
    expect(finalGross).toBe('805.00');
    invoiceId = (await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`, { kind: 'invoice', number: `E2E-INV-${requestId}`, issueDate: riyadhToday(), grossAmount: finalGross }))).id;
  });

  test('one transfer settles the invoice; the payable becomes ready; the request closes', async ({ page }) => {
    test.skip(!executed || !invoiceId || !finalGross, 'No invoiced request from the previous step.');
    test.setTimeout(120_000);
    await signInAs(page, 'accountant');
    const bankId = await bankLine(page, { direction: 'in', amount: finalGross, bankReference: `E2E-CO-${requestId}`, purpose: 'customer_receipt', customerAccountId: accountId });
    await expectOk(await api(page, 'POST', '/accounting/allocations', { sources: [{ kind: 'bank_transaction', id: bankId, amount: finalGross }], invoices: [{ externalInvoiceId: invoiceId, amount: finalGross }] }));
    const file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    expect(file.payable).toMatchObject({ status: 'ready', amount: '700.00' });
    expect((await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/close`, { expectedVersion: file.version }))).status).toBe('closed');
  });
});
