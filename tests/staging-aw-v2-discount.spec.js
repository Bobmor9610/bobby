// @ts-check
// AW v2 discount and partial quantity on the [E2E] AW v2 discount order (spec examples 103.50 and 31.05 shape,
// times 10). Amounts derive from the seeded [E2E] item price 100.00 (checked in prepareFamily).
import { expect, test } from './staging-test.js';
import { api, awSkipReason, bankLine, expectOk, prepareFamily, riyadhToday, shareText, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

const skipReason = awSkipReason('technician', 'accountant');

test.describe('AW v2 discount and partial quantity (spec examples 103.50 and 31.05 shape)', () => {
  test.skip(Boolean(skipReason), skipReason);
  let requestId; let gross;

  test('discount blocks collection until the accountant approves', async ({ page }) => {
    test.setTimeout(150_000);
    const { orderId, item } = await prepareFamily(page, 'discount');
    const submitted = await api(page, 'POST', `/technician/orders/${orderId}/aw-requests`, { buyerKind: 'individual',
      lines: [{ catalogItemId: item.id, quantity: '10', discountRequested: '100.00', discountReason: '[E2E] عرض' }] });
    await expectOk(submitted, 201);
    requestId = submitted.body.id;
    const blocked = await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, { expectedVersion: submitted.body.version, amount: submitted.body.grossTotal, receivedAt: new Date().toISOString() });
    expect(blocked.body.code, JSON.stringify(blocked.body)).toBe('AW_COLLECTION_BLOCKED_PENDING_DECISION');
  });

  test('accountant approves; technician collects the discounted total and reports 7 of 10', async ({ page }) => {
    test.skip(!requestId, 'No request from the previous step.');
    test.setTimeout(120_000);
    await signInAs(page, 'accountant');
    let file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    file = await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/pricing-decision`, { expectedVersion: file.version, lines: [{ lineId: file.lines[0].id, discount: 'approve' }], note: '' }));
    // 10 x 100.00 - 100.00 = 900.00 net, + 15% VAT = 1035.00.
    expect(file.grossTotal).toBe('1035.00');
    gross = file.grossTotal;
    await signInAs(page, 'technician');
    let detail = await expectOk(await api(page, 'GET', `/technician/aw-requests/${requestId}`));
    detail = await expectOk(await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, { expectedVersion: detail.version, amount: gross, receivedAt: new Date().toISOString() }));
    expect(detail.status).toBe('ready_to_execute');
    detail = await expectOk(await api(page, 'GET', `/technician/aw-requests/${requestId}`));
    const report = await expectOk(await api(page, 'POST', `/technician/aw-requests/${requestId}/execution-report`, { expectedVersion: detail.version,
      lines: [{ lineId: detail.lines[0].id, executedQuantity: '7', shortfallReason: '[E2E] نقص 3' }] }));
    expect(report.status).toBe('execution_reported');
  });

  test('accountant approves the refund share, records invoice and credit note, refunds by transfer and closes', async ({ page }) => {
    test.skip(!requestId || !gross, 'No collected request from the previous steps.');
    test.setTimeout(120_000);
    await signInAs(page, 'accountant');
    let file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    const remit = await bankLine(page, { direction: 'in', amount: gross, bankReference: `E2E-RMT-${requestId}`, purpose: 'contractor_remittance', contractorTechnicianId: file.contractorTechnicianId });
    await expectOk(await api(page, 'POST', '/accounting/contractor-remittances', { bankTransactionId: remit, requestId }));
    file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    file = await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/execution-review`, { expectedVersion: file.version, action: 'approve', supplyDate: riyadhToday() }));
    const refund = file.refund;
    expect(refund, JSON.stringify(file).slice(0, 400)).toBeTruthy();
    // SQL: returned net 3 x 90.00 = 270.00, + round(270.00 x 0.15) = 310.50; equals aw_share(1035.00, 3, 10) for these numbers.
    expect(refund.amount).toBe('310.50');
    expect(refund.amount).toBe(shareText(gross, 3, 10));
    const invoice = await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`, { kind: 'invoice', number: `E2E-INV-${requestId}`, issueDate: riyadhToday(), grossAmount: gross }));
    await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`, { kind: 'credit_note', number: `E2E-CN-${requestId}`, issueDate: riyadhToday(),
      grossAmount: refund.amount, originalInvoiceId: invoice.id, refundId: refund.id }));
    const out = await bankLine(page, { direction: 'out', amount: refund.amount, bankReference: `E2E-RF-${requestId}`, purpose: 'customer_refund' });
    await expectOk(await api(page, 'POST', `/accounting/aw-refunds/${refund.id}/execute`, { expectedVersion: refund.version, bankTransactionId: out }));
    file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    expect((await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/close`, { expectedVersion: file.version }))).status).toBe('closed');
  });
});
