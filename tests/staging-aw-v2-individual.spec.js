// @ts-check
// AW v2 individual flow on the [E2E] AW v2 individual order: list price, exact collection, execution, remittance,
// external invoice, close. Leftovers from an interrupted run are cleared first (prepareFamily, ruling R4).
import { randomUUID } from 'node:crypto';
import { expect, test } from './staging-test.js';
import { api, awSkipReason, bankLine, expectOk, prepareFamily, riyadhToday, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

const skipReason = awSkipReason('technician', 'accountant');

test.describe('AW v2 individual: list price, exact collection, execution, reference, close', () => {
  test.skip(Boolean(skipReason), skipReason);
  let requestId;

  test('technician submits a list item and collects exactly 115.00 once', async ({ page }) => {
    test.setTimeout(150_000);
    const { orderId, item } = await prepareFamily(page, 'individual');
    const submitted = await api(page, 'POST', `/technician/orders/${orderId}/aw-requests`, { buyerKind: 'individual', lines: [{ catalogItemId: item.id, quantity: '1' }] });
    await expectOk(submitted, 201);
    expect(submitted.body).toMatchObject({ status: 'awaiting_payment', grossTotal: '115.00', nextAction: 'collect_full' });
    requestId = submitted.body.id; const version = submitted.body.version;
    for (const wrong of ['100.00', '115.01']) {
      const res = await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, { expectedVersion: version, amount: wrong, receivedAt: new Date().toISOString() });
      expect(res.body.code, JSON.stringify(res.body)).toBe('AW_AMOUNT_MISMATCH');
    }
    const key = randomUUID(); const body = { expectedVersion: version, amount: '115.00', receivedAt: new Date().toISOString() };
    expect((await expectOk(await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, body, key))).status).toBe('ready_to_execute');
    expect((await expectOk(await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, body, key))).replayed).toBe(true);
    const detail = await expectOk(await api(page, 'GET', `/technician/aw-requests/${requestId}`));
    const report = await expectOk(await api(page, 'POST', `/technician/aw-requests/${requestId}/execution-report`,
      { expectedVersion: detail.version, lines: detail.lines.map((l) => ({ lineId: l.id, executedQuantity: l.orderedQuantity })) }));
    expect(report.status).toBe('execution_reported');
  });

  test('accountant matches the remittance, reviews, records the external invoice and closes', async ({ page }) => {
    test.skip(!requestId, 'No request from the previous step.');
    test.setTimeout(120_000);
    await signInAs(page, 'accountant');
    let file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    const bankId = await bankLine(page, { direction: 'in', amount: '115.00', bankReference: `E2E-RMT-${requestId}`, purpose: 'contractor_remittance',
      contractorTechnicianId: file.contractorTechnicianId });
    await expectOk(await api(page, 'POST', '/accounting/contractor-remittances', { bankTransactionId: bankId, requestId }));
    file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    expect(file.payable).toMatchObject({ status: 'ready', amount: '100.00', rule: 'net_of_vat_v1' });
    file = await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/execution-review`, { expectedVersion: file.version, action: 'approve', supplyDate: riyadhToday() }));
    expect(file.status).toBe('execution_approved');
    expect((await api(page, 'POST', `/accounting/aw-requests/${requestId}/close`, { expectedVersion: file.version })).body.code).toBe('AW_EXTERNAL_INVOICE_REQUIRED');
    await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`, { kind: 'invoice', number: `E2E-INV-${requestId}`, issueDate: riyadhToday(), grossAmount: '115.00' }));
    file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    expect((await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/close`, { expectedVersion: file.version }))).status).toBe('closed');
  });
});
