import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import BankReconciliation from './BankReconciliation';
import finance from '../../repositories/financeRepository';
import useAwStatus from '../../hooks/useAwStatus';

let mockKey = 0;
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => { mockKey += 1; return `k-${mockKey}`; }, default: {} }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { bankList: jest.fn(), bankCreate: jest.fn(), remittanceCandidates: jest.fn(),
  matchRemittance: jest.fn(), openInvoices: jest.fn(), allocate: jest.fn(), creditRefund: jest.fn(), uploadEvidence: jest.fn(), statement: jest.fn(),
  customers: jest.fn(), payables: jest.fn() } }));
jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
const setValue = (el, value) => act(() => { const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); });
let container; let root;
const q = (selector) => container.querySelector(selector);
const click = (selector) => act(async () => { q(selector).click(); await flush(); });
const render = (props) => act(async () => { root.render(<BankReconciliation lang="ar" readOnly={false} {...props} />); await flush(); });
const submit = () => act(async () => { q('form[data-form="bank-line"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
const unavailable = () => Object.assign(new Error('x'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
const conflict = (code = 'FIN_SOURCE_ALREADY_USED') => Object.assign(new Error('x'), { response: { status: 409, data: { code } } });

const receipt = { id: 3, direction: 'in', purpose: 'customer_receipt', amount: '345.00', available: '345.00', customerAccountId: 7, bankReference: 'CO-T3', valueDate: '2026-12-09' };
const remit = { id: 4, direction: 'in', purpose: 'contractor_remittance', amount: '230.00', available: '230.00', contractorTechnicianId: 9, bankReference: 'RMT-AGG', valueDate: '2026-12-09' };
const invoices = [{ id: 21, number: 'EXT-115', due: '115.00' }, { id: 22, number: 'EXT-230', due: '230.00' }, { id: 23, number: 'EXT-500', due: '500.00' }];
const account = { id: 7, legalName: 'شركة أ' };

beforeEach(() => {
  mockKey = 0;
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true });
  finance.bankList.mockResolvedValue({ items: [receipt], nextCursor: null });
  finance.openInvoices.mockResolvedValue({ items: invoices });
  finance.statement.mockResolvedValue({ credits: [], invoices: [], totals: {} });
  finance.customers.mockResolvedValue({ items: [account], nextCursor: null });
  finance.payables.mockResolvedValue({ items: [{ id: 1, contractorTechnicianId: 9, contractorName: 'مقاول ط' }], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('R2-5: a 345.00 transfer is suggested against 115.00 + 230.00 and allocated in one call', async () => {
  finance.allocate.mockResolvedValue({ count: 2 });
  await render();
  await click('button[data-bank="3"]');
  expect(q('[data-suggestion="0"]').textContent).toContain('EXT-115');
  await click('button[data-apply-suggestion="0"]');
  expect(q('button[data-action="allocate"]').disabled).toBe(false);
  await click('button[data-action="allocate"]');
  expect(finance.allocate).toHaveBeenCalledWith({ sources: [{ kind: 'bank_transaction', id: 3, amount: '345.00' }],
    invoices: [{ externalInvoiceId: 21, amount: '115.00' }, { externalInvoiceId: 22, amount: '230.00' }] }, 'k-1');
  expect(q('[data-panel="allocation"] table th[scope="col"]')).not.toBeNull();
});

test('the opened line is always the first source; an earlier credit (value date up to the line) covers the rest; the selection cannot exceed what the sources hold', async () => {
  finance.statement.mockResolvedValue({ credits: [{ kind: 'credit_note', id: 40, reference: 'CN-40', date: '2026-12-01', amount: '100.00', available: '100.00' },
    { kind: 'bank_transaction', id: 3, reference: 'CO-T3', date: '2026-12-09', amount: '345.00', available: '345.00' },
    { kind: 'credit_note', id: 41, reference: 'CN-LATE', date: '2026-12-20', amount: '50.00', available: '50.00' }] });
  finance.bankList.mockResolvedValue({ items: [{ ...receipt, amount: '300.00', available: '300.00' }], nextCursor: null });
  finance.allocate.mockResolvedValue({ count: 3 });
  await render();
  await click('button[data-bank="3"]');
  expect(container.textContent).not.toContain('CO-T3 · حوالة'); // the line itself is not offered as its own credit
  const boxes = () => Array.from(container.querySelectorAll('[data-panel="allocation"] tbody input[type="checkbox"]'));
  await act(async () => { boxes()[1].click(); boxes()[2].click(); await flush(); }); // 230 + 500 = 730 > 300
  expect(container.querySelector('[data-hint="allocation-problems"]').textContent).toContain('أكبر من المتاح');
  expect(q('button[data-action="allocate"]').disabled).toBe(true);
  await act(async () => { boxes()[2].click(); boxes()[0].click(); await flush(); }); // 230 + 115 = 345 > 300 without the credit
  expect(q('button[data-action="allocate"]').disabled).toBe(true);
  expect(container.querySelectorAll('fieldset input[type="checkbox"]').length).toBe(1); // CN-LATE (value date after the line) and the line itself are not offered
  expect(container.textContent).not.toContain('CN-LATE');
  await act(async () => { container.querySelector('fieldset input[type="checkbox"]').click(); await flush(); });
  expect(q('button[data-action="allocate"]').disabled).toBe(false);
  await click('button[data-action="allocate"]');
  expect(finance.allocate).toHaveBeenCalledWith({ sources: [{ kind: 'bank_transaction', id: 3, amount: '300.00' }, { kind: 'credit_note', id: 40, amount: '45.00' }],
    invoices: [{ externalInvoiceId: 21, amount: '115.00' }, { externalInvoiceId: 22, amount: '230.00' }] }, 'k-1');
});

test('allocation: a retryable failure keeps the same key and body, Close is locked, an edit starts a new command', async () => {
  finance.allocate.mockRejectedValueOnce(unavailable()).mockRejectedValueOnce(unavailable()).mockResolvedValue({ count: 1 });
  await render();
  await click('button[data-bank="3"]');
  await click('button[data-apply-suggestion="0"]');
  await click('button[data-action="allocate"]');
  expect(q('button[data-action="close-line"]').disabled).toBe(true);
  expect(q('button[data-bank="3"]').disabled).toBe(true);
  await click('button[data-action="allocate"]');
  expect(finance.allocate.mock.calls[1]).toEqual(finance.allocate.mock.calls[0]);
  await act(async () => { q('[data-panel="allocation"] tbody tr:nth-child(1) input').click(); await flush(); }); // untick 115.00
  expect(q('button[data-action="close-line"]').disabled).toBe(false);
  await click('button[data-action="allocate"]');
  expect(finance.allocate.mock.calls[2][1]).toBe('k-2');
  expect(finance.allocate.mock.calls[2][0].invoices).toEqual([{ externalInvoiceId: 22, amount: '230.00' }]);
});

test('allocation 409: reload keeps the ticked invoices that are still open and takes fresh dues', async () => {
  finance.allocate.mockRejectedValueOnce(conflict());
  await render();
  await click('button[data-bank="3"]');
  await click('button[data-apply-suggestion="0"]');
  finance.openInvoices.mockResolvedValue({ items: [{ id: 22, number: 'EXT-230', due: '200.00' }, { id: 23, number: 'EXT-500', due: '500.00' }] });
  await click('button[data-action="allocate"]');
  expect(finance.openInvoices).toHaveBeenCalledTimes(2);
  const ticked = Array.from(container.querySelectorAll('[data-panel="allocation"] tbody input')).map((b) => b.checked);
  expect(ticked).toEqual([true, false]);
  expect(q('[data-total]').textContent).toContain('200.00 ر.س');
  expect(container.textContent).toContain('أُعيد التحميل');
});

test('a combined contractor transfer is explained and cannot be matched', async () => {
  finance.bankList.mockResolvedValue({ items: [remit], nextCursor: null });
  finance.remittanceCandidates.mockResolvedValue({ candidates: [], ambiguous: false, noSingleMatch: true, openCustodyTotal: '230.00' });
  await render();
  await click('button[data-bank="4"]');
  expect(container.textContent).toContain('تحويل مجمّع');
  expect(container.textContent).toContain('مقاول ط');
  expect(q('button[data-action="match"]')).toBeNull();
});

test('an ambiguous remittance needs an explicit radio choice; a retry resends the same key; changing the choice starts over', async () => {
  finance.bankList.mockResolvedValue({ items: [remit], nextCursor: null });
  finance.remittanceCandidates.mockResolvedValue({ candidates: [{ requestId: 11, requestNumber: 'AWR-11', custodyBalance: '230.00' }, { requestId: 12, requestNumber: 'AWR-12', custodyBalance: '230.00' }],
    ambiguous: true, noSingleMatch: false, openCustodyTotal: '460.00' });
  finance.matchRemittance.mockRejectedValueOnce(unavailable()).mockResolvedValue({ remittanceId: 1 });
  await render();
  await click('button[data-bank="4"]');
  expect(q('[data-hint="ambiguous"]')).not.toBeNull();
  expect(container.querySelectorAll('input[name="candidate"]:checked').length).toBe(0);
  expect(q('button[data-action="match"]').disabled).toBe(true);
  await act(async () => { container.querySelectorAll('input[name="candidate"]')[1].click(); await flush(); });
  expect(finance.matchRemittance).not.toHaveBeenCalled(); // choosing never matches
  await click('button[data-action="match"]');
  await click('button[data-action="match"]');
  expect(finance.matchRemittance.mock.calls).toEqual([[{ bankTransactionId: 4, requestId: 12 }, 'k-1'], [{ bankTransactionId: 4, requestId: 12 }, 'k-1']]);
  await act(async () => { container.querySelectorAll('input[name="candidate"]')[0].click(); await flush(); });
  await click('button[data-action="match"]');
  expect(finance.matchRemittance.mock.calls[2]).toEqual([{ bankTransactionId: 4, requestId: 11 }, 'k-2']);
});

test('a single candidate is preselected; readOnly shows candidates but no match button', async () => {
  finance.bankList.mockResolvedValue({ items: [remit], nextCursor: null });
  finance.remittanceCandidates.mockResolvedValue({ candidates: [{ requestId: 11, requestNumber: 'AWR-11', custodyBalance: '230.00' }], ambiguous: false, noSingleMatch: false, openCustodyTotal: '230.00' });
  finance.matchRemittance.mockResolvedValue({ remittanceId: 1 });
  await render();
  await click('button[data-bank="4"]');
  expect(q('input[name="candidate"]').checked).toBe(true);
  await click('button[data-action="match"]');
  expect(finance.matchRemittance).toHaveBeenCalledWith({ bankTransactionId: 4, requestId: 11 }, 'k-1');
  await render({ readOnly: true });
  await click('button[data-bank="4"]');
  expect(q('button[data-action="match"]')).toBeNull();
  expect(q('form[data-form="bank-line"]')).toBeNull();
});

test('the record form mirrors the SQL checks with one Arabic message per field and sends nothing while invalid', async () => {
  await render();
  setValue(q('input[name="amount"]'), '0');
  setValue(q('input[name="bankReference"]'), '-');
  setValue(q('input[name="valueDate"]'), '2999-01-01');
  await submit();
  expect(finance.bankCreate).not.toHaveBeenCalled();
  const text = container.textContent;
  expect(text).toContain('المبلغ يجب أن يكون أكبر من صفر');
  expect(text).toContain('مرجع البنك من حرفين');
  expect(text).toContain('تاريخ القيمة لا يكون في المستقبل');
  setValue(q('input[name="amount"]'), '10000000.01');
  expect(container.textContent).toContain('أكبر من الحد الأعلى');
  setValue(q('select[name="purpose"]'), 'contractor_remittance');
  expect(container.textContent).toContain('اختر المقاول');
  expect(q('select[name="direction"]').value).toBe('in');
  expect(q('select[name="direction"]').disabled).toBe(true);
});

test('records a customer receipt with a picked account and a proof: amount normalized, one key for upload and create, same key on retry', async () => {
  finance.uploadEvidence.mockResolvedValue({ id: 55 });
  finance.bankCreate.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 9, available: '345.00' });
  await render();
  setValue(q('input[name="amount"]'), '٣٤٥');
  setValue(q('input[name="bankReference"]'), 'co-t9');
  setValue(q('input[name="counterparty"]'), 'شركة أ');
  setValue(q('input[name="valueDate"]'), '2026-12-09');
  setValue(q('select[name="customerAccount"]'), '7');
  const proof = new File([new Uint8Array([1, 2, 3])], 'p.png', { type: 'image/png' });
  await act(async () => { Object.defineProperty(q('input[name="proof"]'), 'files', { value: [proof], configurable: true }); q('input[name="proof"]').dispatchEvent(new Event('change', { bubbles: true })); await flush(); });
  await submit();
  await submit();
  const body = { direction: 'in', valueDate: '2026-12-09', amount: '345.00', bankReference: 'co-t9', counterparty: 'شركة أ', purpose: 'customer_receipt', customerAccountId: 7, evidenceFileId: 55 };
  expect(finance.uploadEvidence.mock.calls).toEqual([['bank_proof', proof, 'k-1'], ['bank_proof', proof, 'k-1']]);
  expect(finance.bankCreate.mock.calls).toEqual([[body, 'k-1'], [body, 'k-1']]);
  expect(q('input[name="amount"]').value).toBe('');
});

test('a contractor payout records the picked contractor id and no customer account', async () => {
  finance.bankCreate.mockResolvedValue({ id: 10 });
  await render();
  setValue(q('select[name="purpose"]'), 'contractor_payout');
  expect(q('select[name="direction"]').value).toBe('out');
  expect(q('select[name="customerAccount"]')).toBeNull();
  setValue(q('input[name="amount"]'), '100.5');
  setValue(q('input[name="bankReference"]'), 'PAY 1');
  setValue(q('select[name="contractor"]'), '9');
  await submit();
  expect(finance.bankCreate).toHaveBeenCalledWith({ direction: 'out', valueDate: expect.any(String), amount: '100.50', bankReference: 'PAY 1', purpose: 'contractor_payout', contractorTechnicianId: 9 }, 'k-1');
});

test('lists are fetched by purpose and honour the next-page cursor; a stale page is dropped', async () => {
  let resolveSlow;
  finance.bankList.mockImplementation((params) => {
    if (!params.purpose && !params.cursor) return new Promise((r) => { resolveSlow = () => r({ items: [{ ...receipt, id: 90, bankReference: 'STALE' }], nextCursor: null }); });
    if (params.cursor) return Promise.resolve({ items: [{ ...remit, id: 5, bankReference: 'PAGE2' }], nextCursor: null });
    return Promise.resolve({ items: [remit], nextCursor: 4 });
  });
  await render();
  await act(async () => { setValue(q('select[name="purposeFilter"]'), 'contractor_remittance'); await flush(); });
  expect(finance.bankList).toHaveBeenCalledWith({ open: '1', purpose: 'contractor_remittance' });
  await act(async () => { resolveSlow(); await flush(); });
  expect(container.textContent).not.toContain('STALE');
  expect(container.textContent).toContain('RMT-AGG');
  await click('button[data-action="more-lines"]');
  expect(finance.bankList).toHaveBeenLastCalledWith({ open: '1', purpose: 'contractor_remittance', cursor: 4 });
  expect(container.textContent).toContain('PAGE2');
  expect(container.textContent).toContain('RMT-AGG');
});

test('writes flag off disables every write and says so; admin readOnly has none of them', async () => {
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: false });
  await render();
  expect(q('button[data-action="record-line"]').disabled).toBe(true);
  expect(container.textContent).toContain('الحفظ غير مفعّل حاليًا');
  await click('button[data-bank="3"]');
  expect(q('button[data-apply-suggestion="0"]').disabled).toBe(true);
  expect(q('button[data-action="allocate"]').disabled).toBe(true);
  expect(q('button[data-action="credit-refund"]').disabled).toBe(true);
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true });
  await render({ readOnly: true });
  await click('button[data-bank="3"]');
  expect(q('button[data-action="allocate"]')).toBeNull();
  expect(q('button[data-action="credit-refund"]')).toBeNull();
  expect(q('form[data-form="bank-line"]')).toBeNull();
});

test('the shared credit-refund form approves a refund of the selected customer receipt only, behind a confirm button', async () => {
  finance.bankList.mockResolvedValue({ items: [receipt, { id: 8, direction: 'out', purpose: 'customer_refund', amount: '50.00', bankReference: 'OUT-8', valueDate: '2026-12-09' }], nextCursor: null });
  finance.creditRefund.mockResolvedValue({ id: 1 });
  await render();
  await click('button[data-bank="8"]');
  expect(q('button[data-action="credit-refund"]')).toBeNull();
  await click('button[data-bank="3"]');
  await click('button[data-action="credit-refund"]');
  setValue(q('input[name="refundAmount"]'), '45');
  setValue(q('input[name="refundReason"]'), 'تحويل مكرر');
  await click('button[data-action="credit-refund-review"]');
  expect(finance.creditRefund).not.toHaveBeenCalled();
  await click('button[data-action="credit-refund-confirm"]');
  expect(finance.creditRefund).toHaveBeenCalledWith({ sourceKind: 'bank_transaction', sourceId: 3, amount: '45.00', reason: 'تحويل مكرر' }, 'k-1');
});

test('a receipt without a customer account cannot be allocated or refunded', async () => {
  finance.bankList.mockResolvedValue({ items: [{ ...receipt, customerAccountId: null }], nextCursor: null });
  await render();
  await click('button[data-bank="3"]');
  expect(q('[data-panel="line"] [data-hint="no-account"]')).not.toBeNull();
  expect(q('button[data-action="allocate"]')).toBeNull();
  expect(q('button[data-action="credit-refund"]')).toBeNull();
});

test('the party column shows the typed counterparty, and an account id only when it is empty', async () => {
  finance.bankList.mockResolvedValue({ items: [{ ...receipt, counterparty: 'شركة النور' }, { ...receipt, id: 5, bankReference: 'CO-T5', counterparty: '' }], nextCursor: null });
  await render();
  const rows = container.querySelectorAll('[data-bank]');
  expect(rows[0].closest('tr').textContent).toContain('شركة النور');
  expect(rows[0].closest('tr').textContent).not.toContain('#7');
  expect(rows[1].closest('tr').textContent).toContain('حساب #7');
});

test('a third decimal is rejected with a field message, not rounded', async () => {
  await render();
  setValue(q('input[name="amount"]'), '10.005');
  setValue(q('input[name="bankReference"]'), 'REF 1');
  await submit();
  expect(finance.bankCreate).not.toHaveBeenCalled();
  expect(q('#bank-amount').textContent).toContain('منزلتين عشريتين');
  expect(q('input[name="amount"]').getAttribute('aria-describedby')).toBe('bank-amount');
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

test('create 409 reloads the list, shows the Arabic text, keeps the typed values and the next submit is a new command', async () => {
  finance.bankCreate.mockRejectedValueOnce(conflict('FIN_BANK_TRANSACTION_EXISTS')).mockResolvedValue({ id: 9 });
  await render();
  setValue(q('input[name="amount"]'), '345');
  setValue(q('input[name="bankReference"]'), 'CO-T9');
  await submit();
  expect(finance.bankList).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain('مسجّلة من قبل');
  expect(q('input[name="amount"]').value).toBe('345');
  await submit();
  expect(finance.bankCreate.mock.calls.map((c) => c[1])).toEqual(['k-1', 'k-2']);
});

test('match 409 reloads the candidates and the lines, keeps the pick while still a candidate, and the next click is a new command', async () => {
  finance.bankList.mockResolvedValue({ items: [remit], nextCursor: null });
  const two = { candidates: [{ requestId: 11, requestNumber: 'AWR-11', custodyBalance: '230.00' }, { requestId: 12, requestNumber: 'AWR-12', custodyBalance: '230.00' }], ambiguous: true, noSingleMatch: false, openCustodyTotal: '460.00' };
  finance.remittanceCandidates.mockResolvedValue(two);
  finance.matchRemittance.mockRejectedValueOnce(conflict()).mockResolvedValue({ remittanceId: 1 });
  await render();
  await click('button[data-bank="4"]');
  await act(async () => { container.querySelectorAll('input[name="candidate"]')[1].click(); await flush(); });
  await click('button[data-action="match"]');
  expect(finance.remittanceCandidates).toHaveBeenCalledTimes(2);
  expect(finance.bankList).toHaveBeenCalledTimes(2);
  expect(container.querySelectorAll('input[name="candidate"]')[1].checked).toBe(true);
  await click('button[data-action="match"]');
  expect(finance.matchRemittance.mock.calls.map((c) => c[1])).toEqual(['k-1', 'k-2']);
});

const openRefund = async () => {
  await click('button[data-bank="3"]');
  await click('button[data-action="credit-refund"]');
  setValue(q('input[name="refundAmount"]'), '45');
  setValue(q('input[name="refundReason"]'), 'تحويل مكرر');
  await click('button[data-action="credit-refund-review"]');
};

test('refund retry inside the bank detail: Back keeps the frozen key, and the confirm resends it', async () => {
  finance.creditRefund.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 1 });
  await render();
  await openRefund();
  await click('button[data-action="credit-refund-confirm"]');
  expect(q('button[data-action="close-line"]').disabled).toBe(true);
  await click('button[data-action="credit-refund-back"]');
  await click('button[data-action="credit-refund-review"]');
  await click('button[data-action="credit-refund-confirm"]');
  expect(finance.creditRefund.mock.calls.map((c) => c[1])).toEqual(['k-1', 'k-1']);
  expect(finance.creditRefund.mock.calls[1][0]).toEqual(finance.creditRefund.mock.calls[0][0]);
  expect(q('button[data-action="close-line"]').disabled).toBe(false);
});

test('a frozen refund keeps Close locked even after an edit in the allocation panel; the retry sends the same key', async () => {
  finance.creditRefund.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 1 });
  await render();
  await openRefund();
  await click('button[data-action="credit-refund-confirm"]');
  await act(async () => { q('[data-panel="allocation"] tbody tr:nth-child(1) input').click(); await flush(); });
  expect(q('button[data-action="close-line"]').disabled).toBe(true);
  expect(q('button[data-bank="3"]').disabled).toBe(true);
  expect(q('select[name="purposeFilter"]').disabled).toBe(true);
  await click('button[data-action="credit-refund-confirm"]');
  expect(finance.creditRefund.mock.calls.map((c) => c[1])).toEqual(['k-1', 'k-1']);
  expect(q('button[data-action="close-line"]').disabled).toBe(false);
});

test('a line opened from a later page stays open through the page-1 reload after recording a line while its refund is frozen', async () => {
  const later = { ...receipt, id: 2, bankReference: 'CO-T2' };
  finance.bankList.mockImplementation((params) => Promise.resolve(params.cursor ? { items: [later], nextCursor: null } : { items: [receipt], nextCursor: 3 }));
  finance.creditRefund.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 1 });
  finance.bankCreate.mockResolvedValue({ id: 9 });
  await render();
  await click('button[data-action="more-lines"]');
  await click('button[data-bank="2"]');
  await click('button[data-action="credit-refund"]');
  setValue(q('input[name="refundAmount"]'), '45');
  setValue(q('input[name="refundReason"]'), 'تحويل مكرر');
  await click('button[data-action="credit-refund-review"]');
  await click('button[data-action="credit-refund-confirm"]');
  setValue(q('input[name="amount"]'), '10');
  setValue(q('input[name="bankReference"]'), 'NEW 1');
  await submit();
  expect(finance.bankCreate).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[data-panel="line"]').textContent).toContain('CO-T2');
  await click('button[data-action="credit-refund-confirm"]');
  expect(finance.creditRefund.mock.calls.map((c) => c[1])).toEqual(['k-1', 'k-1']);
  expect(finance.creditRefund.mock.calls[1][0].sourceId).toBe(2);
});

const openLaterLine = async (fetchById) => {
  const later = { ...receipt, id: 2, bankReference: 'CO-T2' };
  finance.bankList.mockImplementation((params) => {
    if (params.limit === 1) return fetchById(params);
    return Promise.resolve(params.cursor ? { items: [later], nextCursor: null } : { items: [receipt], nextCursor: 3 });
  });
  finance.creditRefund.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 1 });
  finance.bankCreate.mockResolvedValue({ id: 9 });
  await render();
  await click('button[data-action="more-lines"]');
  await click('button[data-bank="2"]');
  await click('button[data-action="credit-refund"]');
  setValue(q('input[name="refundAmount"]'), '45');
  setValue(q('input[name="refundReason"]'), 'تحويل مكرر');
  await click('button[data-action="credit-refund-review"]');
  await click('button[data-action="credit-refund-confirm"]');
  await click('button[data-action="credit-refund-back"]');
  setValue(q('input[name="refundAmount"]'), '40'); // a real edit: the refund lock clears
  expect(q('button[data-action="close-line"]').disabled).toBe(false);
  setValue(q('input[name="amount"]'), '10');
  setValue(q('input[name="bankReference"]'), 'NEW 1');
  await submit();
};

test('a line from a later page stays open after the lock clears and a page-1 reload; its row is fetched by id for a fresh balance', async () => {
  await openLaterLine(() => Promise.resolve({ items: [{ ...receipt, id: 2, bankReference: 'CO-T2', available: '300.00' }], nextCursor: null }));
  expect(finance.bankList).toHaveBeenCalledWith({ open: '1', cursor: 3, limit: 1 });
  expect(q('[data-panel="line"]').textContent).toContain('CO-T2');
  expect(q('[data-panel="allocation"]').textContent).toContain('300.00 ر.س');
  expect(q('[data-hint="stale-line"]')).toBeNull();
});

test('when the line cannot be fetched by id, the last copy stays open with a stale-balance note', async () => {
  await openLaterLine(() => Promise.reject(new Error('x')));
  expect(q('[data-panel="line"]').textContent).toContain('CO-T2');
  expect(q('[data-hint="stale-line"]').textContent).toContain('قد لا يكون الرصيد محدّثًا');
});

test('a failed record submit moves focus to the first invalid field in form order', async () => {
  await render();
  setValue(q('input[name="amount"]'), '');
  setValue(q('input[name="bankReference"]'), 'REF 1');
  await submit();
  expect(document.activeElement).toBe(q('input[name="amount"]'));
  setValue(q('input[name="amount"]'), '10');
  setValue(q('input[name="valueDate"]'), '2999-01-01');
  setValue(q('input[name="bankReference"]'), '-');
  await submit();
  expect(document.activeElement).toBe(q('input[name="valueDate"]'));
});

test('a retryable failure on the record form does not lock Close or line selection', async () => {
  finance.bankCreate.mockRejectedValueOnce(unavailable());
  await render();
  await click('button[data-bank="3"]');
  setValue(q('input[name="amount"]'), '10');
  setValue(q('input[name="bankReference"]'), 'REF 1');
  await submit();
  expect(q('button[data-action="close-line"]').disabled).toBe(false);
  expect(q('button[data-bank="3"]').disabled).toBe(false);
  expect(q('select[name="purposeFilter"]').disabled).toBe(false);
});

test('bank credit refund: after an uncertain failure, an edit re-reads the line by id; Review waits for it, and a failed read offers «إعادة التحقق»', async () => {
  finance.creditRefund.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 1 });
  await render();
  await openRefund();
  await click('button[data-action="credit-refund-confirm"]');
  await click('button[data-action="credit-refund-back"]');
  let fail;
  finance.bankList.mockImplementation((params) => (params.limit === 1
    ? new Promise((_resolve, reject) => { fail = reject; }) : Promise.resolve({ items: [receipt], nextCursor: null })));
  await act(async () => { setValue(q('input[name="refundReason"]'), 'تحويل مكرر ثان'); await flush(); });
  expect(finance.bankList).toHaveBeenCalledWith({ open: '1', cursor: 4, limit: 1 });
  expect(q('button[data-action="credit-refund-review"]').disabled).toBe(true);
  await act(async () => { fail(unavailable()); await flush(); });
  expect(q('button[data-action="credit-refund-review"]').disabled).toBe(true);
  expect(q('[data-hint="refund-recheck-failed"]').textContent).toContain('تعذّر التحقق من الرصيد');
  finance.bankList.mockResolvedValue({ items: [{ ...receipt, available: '300.00' }], nextCursor: null }); // the first refund landed
  await click('button[data-action="credit-refund-recheck"]');
  expect(q('[data-hint="refund-recheck-failed"]')).toBeNull();
  expect(q('button[data-action="credit-refund-review"]').disabled).toBe(false);
  expect(q('[data-hint="refund-uncertain"]').textContent).toContain('300.00 ر.س');
});

test('record line: an edit after an uncertain failure refreshes the open lines and keeps an Arabic warning until the next save succeeds', async () => {
  finance.bankCreate.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 9 });
  await render();
  setValue(q('input[name="amount"]'), '100');
  setValue(q('input[name="bankReference"]'), 'REF 1');
  setValue(q('input[name="valueDate"]'), '2026-12-09');
  setValue(q('select[name="customerAccount"]'), '7');
  await submit();
  expect(q('[data-hint="record-uncertain"]')).toBeNull();
  const reads = finance.bankList.mock.calls.length;
  await act(async () => { setValue(q('input[name="amount"]'), '110'); await flush(); });
  expect(finance.bankList.mock.calls.length).toBeGreaterThan(reads);
  expect(q('[data-hint="record-uncertain"]').textContent).toContain('قد تكون الحركة السابقة سُجّلت؛ راجع قائمة الحركات قبل الحفظ');
  await act(async () => { setValue(q('input[name="bankReference"]'), 'REF 2'); await flush(); });
  expect(q('[data-hint="record-uncertain"]')).not.toBeNull();
  await submit();
  expect(finance.bankCreate).toHaveBeenCalledTimes(2);
  expect(finance.bankCreate.mock.calls[1][1]).not.toBe(finance.bankCreate.mock.calls[0][1]);
  expect(q('[data-hint="record-uncertain"]')).toBeNull();
});

// ---- Task 39d: allocation sources are credit notes and customer receipts only ----

test('allocation extra sources: a contractor remittance or an unclassified bank credit is not offered; a customer receipt and a credit note are', async () => {
  finance.statement.mockResolvedValue({ credits: [
    { kind: 'credit_note', id: 40, reference: 'CN-40', date: '2026-12-01', amount: '100.00', available: '100.00', purpose: 'credit_note' },
    { kind: 'bank_transaction', id: 41, reference: 'CR-41', date: '2026-12-02', amount: '100.00', available: '100.00', purpose: 'customer_receipt' },
    { kind: 'bank_transaction', id: 42, reference: 'RMT-42', date: '2026-12-02', amount: '100.00', available: '100.00', purpose: 'contractor_remittance' },
    { kind: 'bank_transaction', id: 43, reference: 'NOP-43', date: '2026-12-02', amount: '100.00', available: '100.00' }], invoices: [], totals: {} });
  await render();
  await click('button[data-bank="3"]');
  const text = q('fieldset').textContent;
  expect(text).toContain('CN-40');
  expect(text).toContain('CR-41');
  expect(text).toContain('تحويل من عميل');
  expect(text).not.toContain('RMT-42');
  expect(text).not.toContain('NOP-43');
  expect(q('fieldset').querySelectorAll('input[type="checkbox"]').length).toBe(2);
});

// ---- Task 39d: N-1, the record-line re-read can fail ----

test('record line: a failed re-read after an uncertain failure keeps «تسجيل» disabled and offers «إعادة التحقق»; a good retry re-enables it', async () => {
  finance.bankCreate.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 9 });
  await render();
  setValue(q('input[name="amount"]'), '100');
  setValue(q('input[name="bankReference"]'), 'REF 1');
  setValue(q('input[name="valueDate"]'), '2026-12-09');
  setValue(q('select[name="customerAccount"]'), '7');
  await submit();
  finance.bankList.mockRejectedValue(unavailable());
  await act(async () => { setValue(q('input[name="amount"]'), '110'); await flush(); });
  await act(async () => { await flush(); });
  expect(q('button[data-action="record-line"]').disabled).toBe(true);
  expect(q('[data-hint="record-recheck-failed"]').textContent).toContain('تعذّر التحقق من قائمة الحركات');
  await submit();
  expect(finance.bankCreate).toHaveBeenCalledTimes(1); // the blocked submit sends nothing
  finance.bankList.mockResolvedValue({ items: [receipt], nextCursor: null });
  await click('button[data-action="record-recheck"]');
  expect(q('[data-hint="record-recheck-failed"]')).toBeNull();
  expect(q('button[data-action="record-line"]').disabled).toBe(false);
  await submit();
  expect(finance.bankCreate).toHaveBeenCalledTimes(2);
});
