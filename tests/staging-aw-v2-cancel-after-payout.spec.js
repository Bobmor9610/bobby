// @ts-check
// AW v2 full cancellation after the contractor was paid (R3-7) on the [E2E] AW v2 cancel order.
// Payout confirmation needs Staging finance settings, which only the system owner enters (owner decision 16):
// on FIN_SETTINGS_MISSING the payout step is annotated, the request is cleared, and the rest is skipped (R9).
import { expect, test } from './staging-test.js';
import { api, awSkipReason, bankLine, clearOpenRequest, expectOk, findReceivable, prepareFamily, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

const skipReason = awSkipReason('technician', 'accountant', 'accountant2');

test.describe('AW v2 full cancellation after the contractor was paid (R3-7)', () => {
  test.skip(Boolean(skipReason), skipReason);
  let requestId; let contractorId; let paidOut = false;

  test('paid, remitted and paid out to the contractor', async ({ page }) => {
    test.setTimeout(180_000);
    const { orderId, item } = await prepareFamily(page, 'cancel');
    const submitted = await api(page, 'POST', `/technician/orders/${orderId}/aw-requests`, { buyerKind: 'individual', lines: [{ catalogItemId: item.id, quantity: '1' }] });
    await expectOk(submitted, 201);
    requestId = submitted.body.id;
    const collected = await expectOk(await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, { expectedVersion: submitted.body.version, amount: '115.00', receivedAt: new Date().toISOString() }));
    expect(collected.status).toBe('ready_to_execute');
    await signInAs(page, 'accountant');
    let file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    contractorId = file.contractorTechnicianId;
    const remit = await bankLine(page, { direction: 'in', amount: '115.00', bankReference: `E2E-RMT-${requestId}`, purpose: 'contractor_remittance', contractorTechnicianId: contractorId });
    await expectOk(await api(page, 'POST', '/accounting/contractor-remittances', { bankTransactionId: remit, requestId }));
    file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    expect(file.payable).toMatchObject({ status: 'ready', amount: '100.00' });
    const batch = await expectOk(await api(page, 'POST', '/accounting/payout-batches', { contractorTechnicianId: contractorId, payableIds: [file.payable.id], offsets: [] }), 201);
    expect(batch.transferAmount).toBe('100.00');
    const out = await bankLine(page, { direction: 'out', amount: '100.00', bankReference: `E2E-PAY-${requestId}`, purpose: 'contractor_payout', contractorTechnicianId: contractorId });
    // Two active accountants: the confirmer must differ from the batch creator (fin_confirm_payout_transfer Rule 7).
    await signInAs(page, 'accountant2');
    const transfer = await api(page, 'POST', `/accounting/payout-batches/${batch.id}/transfer`, { expectedVersion: batch.version, bankTransactionId: out });
    if (transfer.body?.code === 'FIN_SETTINGS_MISSING') {
      test.info().annotations.push({ type: 'skipped-step', description: 'Staging finance settings not entered by system owner' });
      // Leave nothing open for the next run: cancel the draft batch, full-cancel the request, execute its refund.
      await clearOpenRequest(page, requestId);
      test.skip(true, 'Staging finance settings not entered by system owner');
    }
    expect(transfer.status, JSON.stringify(transfer.body)).toBe(200);
    expect(transfer.body.status).toBe('transferred');
    paidOut = true;
  });

  test('full cancel refunds 115.00 and opens a 100.00 receivable on the contractor', async ({ page }) => {
    test.skip(!requestId || !paidOut, 'No paid-out request from the previous step.');
    test.setTimeout(120_000);
    await signInAs(page, 'accountant');
    let file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    file = await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/cancel`, { expectedVersion: file.version, reason: '[E2E] إلغاء بعد الصرف' }));
    expect(file.status).toBe('cancellation_pending_refund');
    expect(file.refund).toMatchObject({ amount: '115.00', payer: 'company' });
    // Keyset paging (limit=1): newest first, so the new receivable is on the first page; the cursor walks older ones.
    const { hit } = await findReceivable(page, contractorId, (r) => r.requestNumber === file.requestNumber && r.amount === '100.00', 1);
    expect(hit, `open 100.00 receivable for ${file.requestNumber}`).toBeTruthy();
    const out = await bankLine(page, { direction: 'out', amount: '115.00', bankReference: `E2E-RF-${requestId}`, purpose: 'customer_refund' });
    await expectOk(await api(page, 'POST', `/accounting/aw-refunds/${file.refund.id}/execute`, { expectedVersion: file.refund.version, bankTransactionId: out }));
    expect((await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`))).status).toBe('canceled_refunded');
  });
});
