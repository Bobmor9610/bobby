import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ContractorSettlement from './ContractorSettlement';
import finance from '../../repositories/financeRepository';
import useAwStatus from '../../hooks/useAwStatus';

jest.mock('react-router-dom', () => { const { TextDecoder, TextEncoder } = jest.requireActual('util'); Object.assign(global, { TextDecoder, TextEncoder }); return jest.requireActual('react-router'); });
let mockKey = 0;
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => { mockKey += 1; return `k-${mockKey}`; }, default: {} }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { payables: jest.fn(), batches: jest.fn(), createBatch: jest.fn(),
  transferBatch: jest.fn(), cancelBatch: jest.fn(), receivables: jest.fn(), offsetReceivable: jest.fn(), refunds: jest.fn(), verifyRefund: jest.fn(),
  executeRefund: jest.fn(), bankList: jest.fn(), contractorStatement: jest.fn(), uploadEvidence: jest.fn(), fileUrl: jest.fn() } }));
jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
const setValue = (el, value) => act(async () => { const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); await flush(); });
let container; let root;
const q = (selector) => container.querySelector(selector);
const click = (selector) => act(async () => { q(selector).click(); await flush(); });
const render = (props) => act(async () => { root.render(<MemoryRouter><ContractorSettlement lang="ar" readOnly={false} isSystemOwner={false} {...props} /></MemoryRouter>); await flush(); });
const unavailable = () => Object.assign(new Error('x'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
const conflict = (code) => Object.assign(new Error('x'), { response: { status: 409, data: { code } } });
const invalid = (code) => Object.assign(new Error('x'), { response: { status: 400, data: { code } } });

const payable = (id, amount, contractor = 9, name = 'م. فريق') => ({ id, requestNumber: `AWR-${id}`, contractorTechnicianId: contractor, contractorName: name,
  amount, basisGross: amount, basisVat: '0.00', status: 'ready', rule: 'net_of_vat_v1', version: 1 });
const receivable = { id: 5, requestNumber: 'AWR-0', amount: '100.00', remaining: '100.00', reasonKind: 'full_cancel', status: 'open' };
const draft = { id: 3, status: 'draft', version: 1, contractorTechnicianId: 9, itemsTotal: '300.00', offsetsTotal: '100.00', transferAmount: '200.00',
  items: [{ payableId: 1, requestNumber: 'AWR-1', amount: '200.00', active: true }, { payableId: 2, requestNumber: 'AWR-2', amount: '100.00', active: true }],
  offsets: [{ receivableId: 5, amount: '100.00' }] };
const payoutLine = { id: 70, direction: 'out', purpose: 'contractor_payout', contractorTechnicianId: 9, amount: '200.00', available: null, bankReference: 'PAY-70', valueDate: '2026-12-09' };
const companyRefund = { id: 8, requestNumber: 'AWR-8', scope: 'full', amount: '115.00', payer: 'company', status: 'approved', version: 2, reason: 'إلغاء',
  approvedAt: '2026-12-05T10:00:00Z', proofFileId: null };
const refundLine = { id: 80, direction: 'out', purpose: 'customer_refund', amount: '115.00', available: null, bankReference: 'RF-80', valueDate: '2026-12-06' };

beforeEach(() => {
  mockKey = 0;
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true, isSystemOwner: false });
  finance.payables.mockImplementation((params) => Promise.resolve(params?.status === 'ready'
    ? { items: [payable(1, '200.00'), payable(2, '100.00'), payable(4, '50.00', 12, 'م. آخر')], nextCursor: null }
    : { items: [payable(1, '200.00'), payable(4, '50.00', 12, 'م. آخر')], nextCursor: null }));
  finance.receivables.mockResolvedValue({ items: [receivable] });
  finance.batches.mockResolvedValue({ items: [], nextCursor: null });
  finance.refunds.mockResolvedValue({ items: [], nextCursor: null });
  finance.bankList.mockResolvedValue({ items: [], nextCursor: null });
  finance.contractorStatement.mockResolvedValue({ custodyTotal: '0.00' });
  finance.createBatch.mockResolvedValue({ id: 3, transferAmount: '200.00' });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); jest.restoreAllMocks(); });

const pickBatch = async () => {
  await click('input[data-payable="1"]');
  await click('input[data-payable="2"]');
  await click('input[data-offset="5"]');
};

test('a batch is the exact sum of the chosen payables minus offsets, sent as strings; offsets are read for the chosen contractor only', async () => {
  await render();
  expect(finance.receivables).not.toHaveBeenCalled();
  await pickBatch();
  expect(finance.receivables).toHaveBeenCalledWith({ contractorId: 9, open: '1' });
  expect(finance.receivables.mock.calls.every(([p]) => p.contractorId === 9 && p.open === '1')).toBe(true);
  expect(q('input[data-payable="4"]').disabled).toBe(true); // another contractor cannot join the batch
  expect(q('[data-batch-total]').textContent).toBe('200.00 ر.س');
  expect(container.textContent).toContain('net_of_vat_v1');
  await click('button[data-action="create-batch"]');
  expect(finance.createBatch).toHaveBeenCalledWith({ contractorTechnicianId: 9, payableIds: [1, 2], offsets: [{ receivableId: 5, amount: '100.00' }] }, 'k-1');
  expect(q('input[data-payable="1"]').checked).toBe(false);
});

test('switching to another contractor reads that contractor\'s receivables, never a mixed list', async () => {
  finance.receivables.mockImplementation(({ contractorId }) => Promise.resolve({ items: contractorId === 12
    ? [{ ...receivable, id: 6, requestNumber: 'AWR-X', remaining: '20.00' }] : [receivable] }));
  await render();
  await click('input[data-payable="1"]');
  expect(q('input[data-offset="5"]')).not.toBeNull();
  await click('input[data-payable="1"]'); // untick: no contractor
  await click('input[data-payable="4"]');
  expect(finance.receivables).toHaveBeenLastCalledWith({ contractorId: 12, open: '1' });
  expect(q('input[data-offset="5"]')).toBeNull();
  expect(q('input[data-offset="6"]')).not.toBeNull();
});

test('create batch: a 503 keeps the same key and body; tabs are locked; an edit starts a new command', async () => {
  finance.createBatch.mockRejectedValueOnce(unavailable()).mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 3, transferAmount: '200.00' });
  await render();
  await pickBatch();
  await click('button[data-action="create-batch"]');
  expect(q('button[data-tab="batches"]').disabled).toBe(true);
  await click('button[data-tab="batches"]'); // the attempt does nothing
  expect(q('#settle-panel-ready').hidden).toBe(false);
  expect(q('[data-hint="retry"]')).not.toBeNull();
  await click('button[data-action="create-batch"]');
  expect(finance.createBatch.mock.calls[1]).toEqual(finance.createBatch.mock.calls[0]);
  expect(finance.createBatch.mock.calls[1][1]).toBe('k-1');
  await setValue(q('input[name="offset-amount-5"]'), '50');
  expect(q('button[data-tab="batches"]').disabled).toBe(false);
  await click('button[data-action="create-batch"]');
  expect(finance.createBatch.mock.calls[2]).toEqual([{ contractorTechnicianId: 9, payableIds: [1, 2], offsets: [{ receivableId: 5, amount: '50.00' }] }, 'k-2']);
});

test('more than two decimals is refused with a field error and focus, never rounded', async () => {
  await render();
  await pickBatch();
  await setValue(q('input[name="offset-amount-5"]'), '10.005');
  await click('button[data-action="create-batch"]');
  expect(finance.createBatch).not.toHaveBeenCalled();
  expect(q('#settle-offset-5').textContent).toContain('منزلتين');
  expect(document.activeElement).toBe(q('input[name="offset-amount-5"]'));
  await setValue(q('input[name="offset-amount-5"]'), '150');
  expect(q('#settle-offset-5').textContent).toContain('أكبر من المتبقي');
  await setValue(q('input[name="offset-amount-5"]'), '100');
  await click('input[data-payable="2"]'); // 200 − 100 still > 0
  await setValue(q('input[name="offset-amount-5"]'), '100');
  expect(q('[data-batch-total]').textContent).toBe('100.00 ر.س');
});

test('create batch 409: payables and receivables are re-read; an untouched offset takes the fresh remaining; the next send is a new key', async () => {
  finance.createBatch.mockRejectedValueOnce(conflict('FIN_OFFSET_EXCEEDS_RECEIVABLE'));
  await render();
  await pickBatch();
  finance.receivables.mockResolvedValue({ items: [{ ...receivable, remaining: '60.00' }] });
  await click('button[data-action="create-batch"]');
  expect(container.textContent).toContain('أُعيد التحميل');
  expect(q('input[name="offset-amount-5"]').value).toBe('60.00');
  expect(q('input[data-payable="1"]').checked).toBe(true);
  expect(q('[data-batch-total]').textContent).toBe('240.00 ر.س');
  await click('button[data-action="create-batch"]');
  expect(finance.createBatch.mock.calls[1]).toEqual([{ contractorTechnicianId: 9, payableIds: [1, 2], offsets: [{ receivableId: 5, amount: '60.00' }] }, 'k-2']);
});

test('payout and refund bank lines are read by purpose (open, paged), never from a mixed first page', async () => {
  finance.batches.mockResolvedValue({ items: [draft], nextCursor: null });
  finance.bankList.mockImplementation(({ purpose, cursor }) => Promise.resolve(purpose === 'contractor_payout'
    ? (cursor ? { items: [payoutLine], nextCursor: null } : { items: [{ ...payoutLine, id: 71, amount: '199.99' }, { ...payoutLine, id: 72, contractorTechnicianId: 12 }], nextCursor: 71 })
    : { items: [refundLine], nextCursor: null }));
  await render();
  const purposes = finance.bankList.mock.calls.map(([p]) => p);
  expect(purposes).toEqual(expect.arrayContaining([{ purpose: 'contractor_payout', open: '1' }, { purpose: 'customer_refund', open: '1' }]));
  expect(purposes.every((p) => p.open === '1' && ['contractor_payout', 'customer_refund'].includes(p.purpose))).toBe(true);
  await click('button[data-tab="batches"]');
  const options = () => Array.from(container.querySelectorAll('select[name="payoutLine"] option')).map((o) => o.value).filter(Boolean);
  expect(options()).toEqual([]); // a cent off, or another contractor, is never offered
  await click('button[data-action="more-payout-lines"]');
  expect(finance.bankList).toHaveBeenCalledWith({ purpose: 'contractor_payout', open: '1', cursor: 71 });
  expect(options()).toEqual(['70']);
});

test('transfer confirm: the line choice sends nothing; the button sends the exact line; accountant also sees cancel', async () => {
  finance.batches.mockResolvedValue({ items: [draft], nextCursor: null });
  finance.bankList.mockImplementation(({ purpose }) => Promise.resolve({ items: purpose === 'contractor_payout' ? [payoutLine] : [], nextCursor: null }));
  finance.transferBatch.mockResolvedValue({ id: 3, status: 'transferred' });
  await render();
  await click('button[data-tab="batches"]');
  await click('button[data-action="confirm-transfer"]');
  expect(finance.transferBatch).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(q('select[name="payoutLine"]'));
  await setValue(q('select[name="payoutLine"]'), '70');
  expect(finance.transferBatch).not.toHaveBeenCalled();
  await click('button[data-action="confirm-transfer"]');
  expect(finance.transferBatch).toHaveBeenCalledWith(3, { expectedVersion: 1, bankTransactionId: 70 }, 'k-1');
  expect(q('button[data-action="cancel-batch"]')).not.toBeNull();
});

test('cancel batch needs a reason of at least 3 characters and a confirm click', async () => {
  finance.batches.mockResolvedValue({ items: [draft], nextCursor: null });
  finance.cancelBatch.mockResolvedValue({ id: 3, status: 'canceled' });
  await render();
  await click('button[data-tab="batches"]');
  await click('button[data-action="cancel-batch"]');
  await click('button[data-action="confirm-cancel"]');
  expect(finance.cancelBatch).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(q('input[name="cancelReason"]'));
  await setValue(q('input[name="cancelReason"]'), ' خطأ في الاختيار ');
  await click('button[data-action="confirm-cancel"]');
  expect(finance.cancelBatch).toHaveBeenCalledWith(3, { expectedVersion: 1, reason: 'خطأ في الاختيار' }, 'k-1');
});

test('an admin who is not the system owner sees no confirm; an admin who is the owner sees only the confirm', async () => {
  finance.batches.mockResolvedValue({ items: [draft], nextCursor: null });
  finance.bankList.mockResolvedValue({ items: [payoutLine], nextCursor: null });
  await render({ readOnly: true, isSystemOwner: false });
  await click('button[data-tab="batches"]');
  expect(q('[data-batch="3"]')).not.toBeNull();
  expect(q('button[data-action="confirm-transfer"]')).toBeNull();
  expect(q('button[data-action="cancel-batch"]')).toBeNull();
  expect(q('button[data-action="create-batch"]')).toBeNull();
  expect(q('input[data-payable]')).toBeNull();
  expect(finance.bankList).not.toHaveBeenCalled();

  await render({ readOnly: true, isSystemOwner: true });
  await click('button[data-tab="batches"]');
  expect(q('button[data-action="confirm-transfer"]')).not.toBeNull();
  expect(q('button[data-action="cancel-batch"]')).toBeNull();
  expect(q('input[data-payable]')).toBeNull();
  expect(q('button[data-action="execute-refund"]')).toBeNull();
  expect(finance.bankList).toHaveBeenCalledWith({ purpose: 'contractor_payout', open: '1' });
});

test('writes off: the owner confirm and accountant buttons are disabled with the off text', async () => {
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: false });
  finance.batches.mockResolvedValue({ items: [draft], nextCursor: null });
  finance.bankList.mockResolvedValue({ items: [payoutLine], nextCursor: null });
  await render({ readOnly: true, isSystemOwner: true });
  expect(q('button[data-action="confirm-transfer"]').disabled).toBe(true);
  expect(q('[data-batch="3"]').textContent).toContain('الحفظ غير مفعّل');
  await render({ readOnly: false });
  expect(q('input[data-payable="1"]').disabled).toBe(true);
  expect(q('button[data-action="cancel-batch"]').disabled).toBe(true);
});

test('refund execute: choosing a line sends nothing; only the confirm click executes', async () => {
  finance.refunds.mockResolvedValue({ items: [companyRefund], nextCursor: null });
  finance.bankList.mockImplementation(({ purpose }) => Promise.resolve({ items: purpose === 'customer_refund'
    ? [refundLine, { ...refundLine, id: 81, valueDate: '2026-12-04' }, { ...refundLine, id: 82, amount: '115.01' }] : [], nextCursor: null }));
  finance.executeRefund.mockResolvedValue({ id: 8, status: 'executed' });
  await render();
  await click('button[data-tab="refunds"]');
  const options = Array.from(container.querySelectorAll('select[name="refundLine"] option')).map((o) => o.value).filter(Boolean);
  expect(options).toEqual(['80']); // before the approval day, or a cent off, is not offered
  await setValue(q('select[name="refundLine"]'), '80');
  expect(finance.executeRefund).not.toHaveBeenCalled();
  await click('button[data-action="execute-refund"]');
  expect(finance.executeRefund).toHaveBeenCalledWith(8, { expectedVersion: 2, bankTransactionId: 80 }, 'k-1');
});

test('refund execute: a 503 keeps the same key after a tab switch attempt; the filter is locked too', async () => {
  finance.refunds.mockResolvedValue({ items: [companyRefund], nextCursor: null });
  finance.bankList.mockImplementation(({ purpose }) => Promise.resolve({ items: purpose === 'customer_refund' ? [refundLine] : [], nextCursor: null }));
  finance.executeRefund.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 8, status: 'executed' });
  await render();
  await click('button[data-tab="refunds"]');
  await setValue(q('select[name="refundLine"]'), '80');
  await click('button[data-action="execute-refund"]');
  expect(q('button[data-tab="ready"]').disabled).toBe(true);
  expect(q('select[name="refundStatus"]').disabled).toBe(true);
  await click('button[data-tab="ready"]');
  expect(q('#settle-panel-refunds').hidden).toBe(false);
  await click('button[data-action="execute-refund"]');
  expect(finance.executeRefund.mock.calls).toEqual([[8, { expectedVersion: 2, bankTransactionId: 80 }, 'k-1'], [8, { expectedVersion: 2, bankTransactionId: 80 }, 'k-1']]);
  expect(q('button[data-tab="ready"]').disabled).toBe(false);
});

test('refund execute 409: the list is re-read and the next confirm uses the fresh version and a new key', async () => {
  finance.refunds.mockResolvedValue({ items: [companyRefund], nextCursor: null });
  finance.bankList.mockImplementation(({ purpose }) => Promise.resolve({ items: purpose === 'customer_refund' ? [refundLine] : [], nextCursor: null }));
  finance.executeRefund.mockRejectedValueOnce(conflict('AW_VERSION_CONFLICT')).mockResolvedValue({ id: 8 });
  await render();
  await click('button[data-tab="refunds"]');
  await setValue(q('select[name="refundLine"]'), '80');
  finance.refunds.mockResolvedValue({ items: [{ ...companyRefund, version: 3 }], nextCursor: null });
  await click('button[data-action="execute-refund"]');
  expect(q('select[name="refundLine"]').value).toBe('80'); // the line is still valid, so the choice survives
  await click('button[data-action="execute-refund"]');
  expect(finance.executeRefund.mock.calls[1]).toEqual([8, { expectedVersion: 3, bankTransactionId: 80 }, 'k-2']);
});

test('a contractor refund awaiting verification shows its proof through a blob URL and verifies on click', async () => {
  finance.refunds.mockImplementation((status) => Promise.resolve({ items: status === 'executed_pending_verification'
    ? [{ ...companyRefund, id: 9, payer: 'contractor', status: 'executed_pending_verification', proofFileId: 44, version: 4 }] : [], nextCursor: null }));
  finance.fileUrl.mockResolvedValue('blob:proof');
  finance.verifyRefund.mockResolvedValue({ id: 9 });
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {};
  jest.spyOn(window, 'open').mockImplementation(() => null);
  jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  await render();
  await click('button[data-tab="refunds"]');
  await setValue(q('select[name="refundStatus"]'), 'executed_pending_verification');
  expect(finance.refunds).toHaveBeenLastCalledWith('executed_pending_verification', null);
  await click('[data-refund="9"] button[data-action="evidence"]');
  expect(finance.fileUrl).toHaveBeenCalledWith(44);
  expect(window.open).toHaveBeenCalledWith('blob:proof', '_blank', 'noopener');
  await click('button[data-action="verify-refund"]');
  expect(finance.verifyRefund).toHaveBeenCalledWith(9, { expectedVersion: 4 }, 'k-1');
});

test('a stale refunds page is dropped after the filter changes', async () => {
  let slow;
  finance.refunds.mockImplementation((status) => (status === 'approved' && !slow
    ? new Promise((resolve) => { slow = resolve; }) : Promise.resolve({ items: [], nextCursor: null })));
  await render();
  await setValue(q('select[name="refundStatus"]'), 'executed_pending_verification');
  await act(async () => { slow({ items: [companyRefund], nextCursor: null }); await flush(); });
  expect(q('[data-refund="8"]')).toBeNull();
});

test('offset form: keeps its values after a failure, retries with the same key, and resets only on success', async () => {
  finance.offsetReceivable.mockRejectedValueOnce(unavailable()).mockRejectedValueOnce(invalid('FIN_PAYLOAD_INVALID')).mockResolvedValue({ remaining: '60.00' });
  await render();
  await click('button[data-tab="receivables"]');
  await setValue(q('[data-panel="receivables"] select[name="contractor"]'), '9');
  expect(finance.receivables).toHaveBeenCalledWith({ contractorId: 9, open: '1' });
  expect(finance.contractorStatement).toHaveBeenCalledWith(9);
  await click('button[data-receivable="5"]');
  await setValue(q('input[name="offsetAmount"]'), '40');
  await setValue(q('input[name="offsetReference"]'), 'INST-2026-11');
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(q('button[data-action="close-offset"]').disabled).toBe(true);
  expect(q('button[data-tab="ready"]').disabled).toBe(true);
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.offsetReceivable.mock.calls[1]).toEqual(finance.offsetReceivable.mock.calls[0]);
  expect(finance.offsetReceivable.mock.calls[0]).toEqual([5, { amount: '40.00', externalReference: 'INST-2026-11' }, 'k-1']);
  expect(q('input[name="offsetAmount"]').value).toBe('40'); // an input failure keeps the form as typed
  expect(q('input[name="offsetReference"]').value).toBe('INST-2026-11');
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.offsetReceivable.mock.calls[2][2]).toBe('k-2');
  expect(q('form[data-form="offset"]')).toBeNull();
  expect(container.textContent).toContain('سُجّل الخصم');
  await click('button[data-receivable="5"]');
  expect(q('input[name="offsetReference"]').value).toBe('');
});

test('offset form: a short reference and a third decimal are field errors with focus on the first', async () => {
  await render();
  await click('button[data-tab="receivables"]');
  await setValue(q('[data-panel="receivables"] select[name="contractor"]'), '9');
  await click('button[data-receivable="5"]');
  await setValue(q('input[name="offsetAmount"]'), '1.005');
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.offsetReceivable).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(q('input[name="offsetAmount"]'));
  expect(q('#offset-amount').textContent).toContain('منزلتين');
  expect(q('#offset-reference').textContent).toContain('2 إلى 200');
});

test('offset 409: the receivable is re-read; the untouched amount follows the fresh remaining and the typed reference stays', async () => {
  finance.offsetReceivable.mockRejectedValueOnce(conflict('FIN_OFFSET_EXCEEDS_RECEIVABLE')).mockResolvedValue({ remaining: '0.00' });
  await render();
  await click('button[data-tab="receivables"]');
  await setValue(q('[data-panel="receivables"] select[name="contractor"]'), '9');
  await click('button[data-receivable="5"]');
  await setValue(q('input[name="offsetReference"]'), 'INST-9');
  finance.receivables.mockResolvedValue({ items: [{ ...receivable, remaining: '70.00', status: 'partially_offset' }] });
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(q('input[name="offsetAmount"]').value).toBe('70.00');
  expect(q('input[name="offsetReference"]').value).toBe('INST-9');
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.offsetReceivable.mock.calls[1]).toEqual([5, { amount: '70.00', externalReference: 'INST-9' }, 'k-2']);
});

test('tabs are an ARIA tablist with labelled panels; statuses and payers are Arabic words', async () => {
  finance.refunds.mockResolvedValue({ items: [companyRefund], nextCursor: null });
  await render();
  expect(q('[role="tablist"]')).not.toBeNull();
  expect(q('#settle-panel-batches').getAttribute('aria-labelledby')).toBe('settle-tab-batches');
  expect(q('#settle-tab-ready').getAttribute('aria-controls')).toBe('settle-panel-ready');
  expect(q('[data-refund="8"]').textContent).toContain('معتمد بانتظار التنفيذ');
  expect(q('[data-refund="8"]').textContent).toContain('الشركة');
  expect(q('[data-panel="ready"] thead th[scope="col"]')).not.toBeNull();
});

// ---- Fix round 1 ----

test('offset: after an uncertain failure, an edit re-reads the receivable, caps the amount to the fresh remaining and warns', async () => {
  finance.offsetReceivable.mockRejectedValueOnce(unavailable()).mockResolvedValue({ remaining: '0.00' });
  await render();
  await click('button[data-tab="receivables"]');
  await setValue(q('[data-panel="receivables"] select[name="contractor"]'), '9');
  await click('button[data-receivable="5"]');
  await setValue(q('input[name="offsetAmount"]'), '80');
  await setValue(q('input[name="offsetReference"]'), 'INST-1');
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  const reads = finance.receivables.mock.calls.length;
  finance.receivables.mockResolvedValue({ items: [{ ...receivable, remaining: '20.00', status: 'partially_offset' }] }); // the first offset landed
  await setValue(q('input[name="offsetReference"]'), 'INST-12');
  expect(finance.receivables.mock.calls.length).toBeGreaterThan(reads);
  expect(q('[data-hint="offset-uncertain"]').textContent).toContain('قد يكون الخصم السابق سُجّل');
  expect(q('[data-hint="offset-uncertain"]').textContent).toContain('20.00 ر.س');
  expect(q('input[name="offsetAmount"]').value).toBe('20.00');
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.offsetReceivable.mock.calls[1]).toEqual([5, { amount: '20.00', externalReference: 'INST-12' }, 'k-2']);
  expect(q('[data-hint="offset-uncertain"]')).toBeNull();
});

test('a reload that drops ticked payables from a later page says how many left the selection', async () => {
  finance.payables.mockImplementation((params) => Promise.resolve(params?.status === 'ready'
    ? (params.cursor ? { items: [payable(2, '100.00')], nextCursor: null } : { items: [payable(1, '200.00')], nextCursor: 2 })
    : { items: [payable(1, '200.00')], nextCursor: null }));
  finance.createBatch.mockRejectedValueOnce(conflict('FIN_PAYABLE_NOT_READY'));
  await render();
  await click('button[data-action="more-payables"]');
  await click('input[data-payable="1"]');
  await click('input[data-payable="2"]');
  await click('button[data-action="create-batch"]');
  expect(q('input[data-payable="1"]').checked).toBe(true);
  expect(container.textContent).toContain('أُزيل 1 من المستحقات المختارة');
});

test('ready tab with writes off says why its controls are disabled', async () => {
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: false });
  await render();
  expect(q('[data-panel="ready"]').textContent).toContain('الحفظ غير مفعّل حاليًا');
});

test('«تحميل المزيد» is ignored while a page-1 reload is pending', async () => {
  let release;
  let reloads = 0;
  finance.payables.mockImplementation((params) => {
    if (params?.status !== 'ready') return Promise.resolve({ items: [], nextCursor: null });
    if (params.cursor) return Promise.resolve({ items: [payable(2, '100.00')], nextCursor: null });
    reloads += 1;
    if (reloads === 1) return Promise.resolve({ items: [payable(1, '200.00')], nextCursor: 2 });
    return new Promise((resolve) => { release = resolve; });
  });
  finance.createBatch.mockRejectedValueOnce(conflict('FIN_PAYABLE_NOT_READY'));
  await render();
  await click('input[data-payable="1"]');
  await click('button[data-action="create-batch"]'); // 409: page 1 reload starts and hangs
  expect(q('button[data-action="more-payables"]').disabled).toBe(true);
  await act(async () => { release({ items: [payable(1, '200.00')], nextCursor: 2 }); await flush(); });
  expect(q('button[data-action="more-payables"]').disabled).toBe(false);
});

test('the 100-payable cap error moves focus to an enabled control', async () => {
  const many = Array.from({ length: 101 }, (_, i) => payable(100 + i, '1.00'));
  finance.payables.mockImplementation((params) => Promise.resolve(params?.status === 'ready'
    ? { items: [payable(4, '50.00', 12, 'م. آخر'), ...many], nextCursor: null } : { items: [], nextCursor: null }));
  await render();
  await act(async () => { many.forEach((p) => q(`input[data-payable="${p.id}"]`).click()); await flush(); });
  await click('button[data-action="create-batch"]');
  expect(finance.createBatch).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(q('input[data-payable="100"]'));
  expect(container.textContent).toContain('الحد الأعلى 100');
});

const draftWithLine = () => {
  finance.batches.mockResolvedValue({ items: [draft], nextCursor: null });
  finance.bankList.mockImplementation(({ purpose }) => Promise.resolve({ items: purpose === 'contractor_payout' ? [payoutLine] : [], nextCursor: null }));
};

test('transfer: a 503 keeps the same key and body; tabs and cancel are locked until the retry', async () => {
  draftWithLine();
  finance.transferBatch.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 3, status: 'transferred' });
  await render();
  await click('button[data-tab="batches"]');
  await setValue(q('select[name="payoutLine"]'), '70');
  await click('button[data-action="confirm-transfer"]');
  expect(q('button[data-tab="ready"]').disabled).toBe(true);
  expect(q('button[data-action="cancel-batch"]').disabled).toBe(true);
  await click('button[data-tab="ready"]');
  expect(q('#settle-panel-batches').hidden).toBe(false);
  await click('button[data-action="confirm-transfer"]');
  expect(finance.transferBatch.mock.calls).toEqual([[3, { expectedVersion: 1, bankTransactionId: 70 }, 'k-1'], [3, { expectedVersion: 1, bankTransactionId: 70 }, 'k-1']]);
  expect(q('button[data-tab="ready"]').disabled).toBe(false);
});

test('transfer 409: batches and lines are re-read; the next confirm uses the fresh version and a new key', async () => {
  draftWithLine();
  finance.transferBatch.mockRejectedValueOnce(conflict('AW_VERSION_CONFLICT')).mockResolvedValue({ id: 3 });
  await render();
  await click('button[data-tab="batches"]');
  await setValue(q('select[name="payoutLine"]'), '70');
  finance.batches.mockResolvedValue({ items: [{ ...draft, version: 2 }], nextCursor: null });
  await click('button[data-action="confirm-transfer"]');
  expect(container.textContent).toContain('أُعيد تحميله');
  expect(q('select[name="payoutLine"]').value).toBe('70');
  await click('button[data-action="confirm-transfer"]');
  expect(finance.transferBatch.mock.calls[1]).toEqual([3, { expectedVersion: 2, bankTransactionId: 70 }, 'k-2']);
});

test('cancel batch: a 503 keeps the same key and body and locks Back', async () => {
  finance.batches.mockResolvedValue({ items: [draft], nextCursor: null });
  finance.cancelBatch.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 3, status: 'canceled' });
  await render();
  await click('button[data-tab="batches"]');
  await click('button[data-action="cancel-batch"]');
  await setValue(q('input[name="cancelReason"]'), 'خطأ');
  await click('button[data-action="confirm-cancel"]');
  expect(q('button[data-action="cancel-back"]').disabled).toBe(true);
  await click('button[data-action="confirm-cancel"]');
  expect(finance.cancelBatch.mock.calls).toEqual([[3, { expectedVersion: 1, reason: 'خطأ' }, 'k-1'], [3, { expectedVersion: 1, reason: 'خطأ' }, 'k-1']]);
});

test('verify refund: a 503 keeps the same key and body', async () => {
  finance.refunds.mockImplementation((status) => Promise.resolve({ items: status === 'executed_pending_verification'
    ? [{ ...companyRefund, id: 9, payer: 'contractor', status: 'executed_pending_verification', proofFileId: 44, version: 4 }] : [], nextCursor: null }));
  finance.verifyRefund.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 9 });
  await render();
  await click('button[data-tab="refunds"]');
  await setValue(q('select[name="refundStatus"]'), 'executed_pending_verification');
  await click('button[data-action="verify-refund"]');
  expect(q('button[data-tab="ready"]').disabled).toBe(true);
  await click('button[data-action="verify-refund"]');
  expect(finance.verifyRefund.mock.calls).toEqual([[9, { expectedVersion: 4 }, 'k-1'], [9, { expectedVersion: 4 }, 'k-1']]);
});

// ---- Fix round 3 ----

const failOffsetOnce = async () => {
  finance.offsetReceivable.mockRejectedValueOnce(unavailable()).mockResolvedValue({ remaining: '0.00' });
  await render();
  await click('button[data-tab="receivables"]');
  await setValue(q('[data-panel="receivables"] select[name="contractor"]'), '9');
  await click('button[data-receivable="5"]');
  await setValue(q('input[name="offsetAmount"]'), '80');
  await setValue(q('input[name="offsetReference"]'), 'INST-1');
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
};

test('offset: submit stays disabled while the re-read after an uncertain failure is held open', async () => {
  await failOffsetOnce();
  let release;
  finance.receivables.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  await setValue(q('input[name="offsetReference"]'), 'INST-12');
  expect(q('button[data-action="record-offset"]').disabled).toBe(true);
  expect(q('[data-hint="offset-uncertain"]').textContent).not.toContain('المتبقي الآن');
  await act(async () => { release({ items: [{ ...receivable, remaining: '20.00', status: 'partially_offset' }] }); await flush(); });
  expect(q('button[data-action="record-offset"]').disabled).toBe(false);
});

test('offset: a failed re-read keeps submit disabled, never shows the old balance as current, and offers «إعادة التحقق»; a good retry re-enables with the amount capped', async () => {
  await failOffsetOnce();
  finance.receivables.mockRejectedValue(unavailable());
  await setValue(q('input[name="offsetReference"]'), 'INST-12');
  await act(async () => { await flush(); });
  expect(q('button[data-action="record-offset"]').disabled).toBe(true);
  expect(q('[data-hint="offset-recheck-failed"]').textContent).toContain('تعذّر التحقق من المتبقي');
  expect(container.textContent).not.toContain('المتبقي الآن');
  finance.receivables.mockResolvedValue({ items: [{ ...receivable, remaining: '20.00', status: 'partially_offset' }] });
  await click('button[data-action="offset-recheck"]');
  expect(q('[data-hint="offset-recheck-failed"]')).toBeNull();
  expect(q('button[data-action="record-offset"]').disabled).toBe(false);
  expect(q('input[name="offsetAmount"]').value).toBe('20.00');
  expect(q('[data-hint="offset-uncertain"]').textContent).toContain('المتبقي الآن 20.00 ر.س');
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.offsetReceivable.mock.calls[1]).toEqual([5, { amount: '20.00', externalReference: 'INST-12' }, 'k-2']);
});

// ---- Task 39d: receivables cursor ----

const rec = (id, remaining = '100.00') => ({ ...receivable, id, requestNumber: `AWR-R${id}`, amount: '100.00', remaining });
const openReceivables = async () => {
  await render();
  await click('button[data-tab="receivables"]');
  await setValue(q('[data-panel="receivables"] select[name="contractor"]'), '9');
};

test('receivables: «تحميل المزيد» reads the next page with the cursor and appends it; the button disappears on the last page', async () => {
  finance.receivables.mockImplementation((params) => Promise.resolve(params.cursor ? { items: [rec(4)], nextCursor: null } : { items: [rec(5)], nextCursor: 5 }));
  await openReceivables();
  expect(q('[data-panel="receivables"] button[data-action="more-receivables"]').textContent).toBe('تحميل المزيد');
  expect(q('button[data-receivable="4"]')).toBeNull();
  await click('button[data-action="more-receivables"]');
  expect(finance.receivables).toHaveBeenCalledWith({ contractorId: 9, open: '1', cursor: 5 });
  expect(q('button[data-receivable="5"]')).not.toBeNull();
  expect(q('button[data-receivable="4"]')).not.toBeNull();
  expect(q('button[data-action="more-receivables"]')).toBeNull();
});

const failOffsetOnPageTwo = async () => {
  finance.receivables.mockImplementation((params) => Promise.resolve(params.cursor ? { items: [rec(4)], nextCursor: null } : { items: [rec(5)], nextCursor: 5 }));
  finance.offsetReceivable.mockRejectedValueOnce(unavailable()).mockResolvedValue({ remaining: '0.00' });
  await openReceivables();
  await click('button[data-action="more-receivables"]');
  await click('button[data-receivable="4"]');
  await setValue(q('input[name="offsetAmount"]'), '80');
  await setValue(q('input[name="offsetReference"]'), 'INST-1');
  await act(async () => { q('form[data-form="offset"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
};

test('offset on a receivable from page 2: the re-read after an uncertain failure follows the cursor, finds it, and caps the amount', async () => {
  await failOffsetOnPageTwo();
  finance.receivables.mockImplementation((params) => Promise.resolve(params.cursor ? { items: [rec(4, '20.00')], nextCursor: null } : { items: [rec(5)], nextCursor: 5 }));
  await setValue(q('input[name="offsetReference"]'), 'INST-12');
  expect(q('form[data-form="offset"]')).not.toBeNull();
  expect(q('[data-hint="offset-recheck-failed"]')).toBeNull();
  expect(q('input[name="offsetAmount"]').value).toBe('20.00');
  expect(q('button[data-action="record-offset"]').disabled).toBe(false);
  expect(q('[data-hint="offset-uncertain"]').textContent).toContain('20.00 ر.س');
});

test('offset on a receivable from page 2: when the re-read cannot reach its page the form fails closed with «إعادة التحقق»', async () => {
  await failOffsetOnPageTwo();
  finance.receivables.mockImplementation((params) => (params.cursor ? Promise.reject(unavailable()) : Promise.resolve({ items: [rec(5)], nextCursor: 5 })));
  await setValue(q('input[name="offsetReference"]'), 'INST-12');
  await act(async () => { await flush(); });
  expect(q('form[data-form="offset"]')).not.toBeNull();
  expect(q('button[data-action="record-offset"]').disabled).toBe(true);
  expect(q('[data-hint="offset-recheck-failed"]')).not.toBeNull();
  expect(q('button[data-action="offset-recheck"]')).not.toBeNull();
});

// ---- Task 39d: batch offsets and canceled batches ----

const renderRouted = (props) => act(async () => {
  root.render(<MemoryRouter><ContractorSettlement lang="ar" readOnly={false} isSystemOwner={false} basePath="/accountant" {...props} /></MemoryRouter>); await flush();
});

test('batch offset: shows the request number as a link to the request file; an old replay without it falls back to «خصم ذمة #id»', async () => {
  finance.batches.mockResolvedValue({ items: [{ ...draft, offsets: [{ receivableId: 5, requestId: 77, requestNumber: 'AWR-77', amount: '60.00' }, { receivableId: 6, amount: '40.00' }] }], nextCursor: null });
  await renderRouted();
  await click('button[data-tab="batches"]');
  const link = q('[data-batch="3"] a[href="/accountant/requests/77"]');
  expect(link.textContent).toBe('AWR-77');
  const rows = Array.from(container.querySelectorAll('[data-batch="3"] tbody tr')).map((tr) => tr.textContent);
  expect(rows.some((r) => r.includes('خصم ذمة') && r.includes('AWR-77'))).toBe(true);
  expect(rows.some((r) => r.includes('خصم ذمة #6'))).toBe(true);
});

test('batch offset without a basePath (no access to the request file) shows the request number as text', async () => {
  finance.batches.mockResolvedValue({ items: [{ ...draft, offsets: [{ receivableId: 5, requestId: 77, requestNumber: 'AWR-77', amount: '100.00' }] }], nextCursor: null });
  await render();
  await click('button[data-tab="batches"]');
  expect(q('[data-batch="3"] a')).toBeNull();
  expect(q('[data-batch="3"]').textContent).toContain('AWR-77');
});

test('canceled batch: lists every item marked «أُزيلت بالإلغاء» and offsets «أُفرج عنها», with the stored totals and no recomputation', async () => {
  finance.batches.mockResolvedValue({ items: [{ id: 4, status: 'canceled', version: 3, contractorTechnicianId: 9, itemsTotal: '321.00', offsetsTotal: '12.00', transferAmount: '777.00',
    cancelReason: 'خطأ في الدفعة',
    items: [{ payableId: 1, requestNumber: 'AWR-1', amount: '200.00', active: false, removedByCancel: true }, { payableId: 2, requestNumber: 'AWR-2', amount: '100.00', active: false, removedByCancel: true }],
    offsets: [{ receivableId: 5, requestId: 77, requestNumber: 'AWR-77', amount: '100.00', releasedByCancel: true }] }], nextCursor: null });
  await renderRouted();
  await click('button[data-tab="batches"]');
  const card = q('[data-batch="4"]');
  const rows = Array.from(card.querySelectorAll('tbody tr')).map((tr) => tr.textContent);
  expect(rows.length).toBe(3);
  expect(rows.filter((r) => r.includes('أُزيلت بالإلغاء')).length).toBe(2);
  expect(rows.filter((r) => r.includes('أُفرج عنها')).length).toBe(1);
  // The stored totals are shown as they are, although the rows add up to 300 and 100 (transfer 200) and none of them is active.
  const totals = Array.from(card.querySelectorAll('.finance-totals dd')).map((dd) => dd.textContent);
  expect(totals).toEqual(['321.00 ر.س', '12.00 ر.س', '777.00 ر.س']);
  expect(card.querySelector('[data-hint="total-mismatch"]')).toBeNull();
  expect(card.textContent).toContain('خطأ في الدفعة');
});

test('a draft batch does not mark its rows as removed or released', async () => {
  finance.batches.mockResolvedValue({ items: [draft], nextCursor: null });
  await render();
  await click('button[data-tab="batches"]');
  expect(q('[data-batch="3"]').textContent).not.toContain('أُزيلت بالإلغاء');
  expect(q('[data-batch="3"]').textContent).not.toContain('أُفرج عنها');
});

// ---- Task 39e: tests carried over from the 39d review ----

test('batch offset: while a transfer retry is pending the request number is plain text, not a link; it is a link again after the retry', async () => {
  finance.batches.mockResolvedValue({ items: [{ ...draft, offsets: [{ receivableId: 5, requestId: 77, requestNumber: 'AWR-77', amount: '100.00' }] }], nextCursor: null });
  finance.bankList.mockImplementation(({ purpose }) => Promise.resolve({ items: purpose === 'contractor_payout' ? [payoutLine] : [], nextCursor: null }));
  finance.transferBatch.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 3, status: 'transferred' });
  await renderRouted();
  await click('button[data-tab="batches"]');
  expect(q('[data-batch="3"] a[href="/accountant/requests/77"]')).not.toBeNull();
  await setValue(q('select[name="payoutLine"]'), '70');
  await click('button[data-action="confirm-transfer"]');
  expect(q('[data-hint="retry"]')).not.toBeNull();
  expect(q('[data-batch="3"] a')).toBeNull();
  expect(q('[data-batch="3"]').textContent).toContain('AWR-77');
  await click('button[data-action="confirm-transfer"]');
  expect(q('[data-hint="retry"]')).toBeNull();
  expect(q('[data-batch="3"] a[href="/accountant/requests/77"]')).not.toBeNull();
});

const pageOfReceivables = () => finance.receivables.mockImplementation((params) => Promise.resolve(params.cursor
  ? { items: [rec(4)], nextCursor: null } : { items: [rec(5)], nextCursor: 5 }));

test('ready: «تحميل المزيد من الذمم» reads the next page with the cursor and appends it; the button disappears on the last page', async () => {
  pageOfReceivables();
  await render();
  await click('input[data-payable="1"]');
  expect(q('button[data-action="more-ready-receivables"]').textContent).toBe('تحميل المزيد من الذمم');
  expect(q('input[data-offset="4"]')).toBeNull();
  await click('button[data-action="more-ready-receivables"]');
  expect(finance.receivables).toHaveBeenLastCalledWith({ contractorId: 9, open: '1', cursor: 5 });
  expect(q('input[data-offset="5"]')).not.toBeNull();
  expect(q('input[data-offset="4"]')).not.toBeNull();
  expect(q('button[data-action="more-ready-receivables"]')).toBeNull();
});

test('ready: an offset ticked on a later page is dropped when the receivables are reloaded (accepted); loading more shows it unticked', async () => {
  pageOfReceivables();
  finance.createBatch.mockRejectedValueOnce(conflict('FIN_OFFSET_EXCEEDS_RECEIVABLE'));
  await render();
  await click('input[data-payable="1"]');
  await click('input[data-payable="2"]');
  await click('button[data-action="more-ready-receivables"]');
  await click('input[data-offset="4"]');
  expect(q('input[data-offset="4"]').checked).toBe(true);
  await click('button[data-action="create-batch"]');
  expect(finance.createBatch).toHaveBeenCalledTimes(1);
  expect(finance.createBatch.mock.calls[0][0].offsets).toEqual([{ receivableId: 4, amount: '100.00' }]);
  expect(q('input[data-offset="4"]')).toBeNull(); // the reload read page 1 only
  expect(q('input[data-payable="1"]').checked).toBe(true);
  await click('button[data-action="more-ready-receivables"]');
  expect(q('input[data-offset="4"]').checked).toBe(false);
  expect(q('[data-batch-total]').textContent).toBe('300.00 ر.س');
});

const startRecheckOnPageTwo = async () => {
  await failOffsetOnPageTwo();
  finance.receivables.mockClear();
};
const hasOpenSubmit = () => { const b = q('button[data-action="record-offset"]'); return Boolean(b) && !b.disabled; };

test('offset re-read walk: a manual «تحميل المزيد» that overtakes the walk makes it fail closed', async () => {
  await startRecheckOnPageTwo();
  const held = [];
  finance.receivables.mockImplementation((params) => (params.cursor
    ? new Promise((resolve) => { held.push(resolve); })
    : Promise.resolve({ items: [rec(5)], nextCursor: 5 })));
  await setValue(q('input[name="offsetReference"]'), 'INST-12');
  expect(held.length).toBe(1); // the walk is waiting for page 2
  await click('button[data-action="more-receivables"]'); // overtakes it
  expect(held.length).toBe(2);
  await act(async () => { held[1]({ items: [rec(4, '20.00')], nextCursor: null }); held[0]({ items: [rec(4, '20.00')], nextCursor: null }); await flush(); });
  expect(q('[data-hint="offset-recheck-failed"]')).not.toBeNull();
  expect(hasOpenSubmit()).toBe(false);
  expect(finance.offsetReceivable).toHaveBeenCalledTimes(1);
});

test('offset re-read walk: a receivable missing after the last page closes the form and sends nothing', async () => {
  await startRecheckOnPageTwo();
  finance.receivables.mockImplementation((params) => Promise.resolve(params.cursor ? { items: [rec(6)], nextCursor: null } : { items: [rec(5)], nextCursor: 5 }));
  await setValue(q('input[name="offsetReference"]'), 'INST-12');
  expect(finance.receivables).toHaveBeenCalledTimes(2); // page 1, then page 2, then the end
  expect(q('form[data-form="offset"]')).toBeNull();
  expect(q('button[data-action="record-offset"]')).toBeNull();
  expect(finance.offsetReceivable).toHaveBeenCalledTimes(1);
});

test('offset re-read walk: a receivable never found stops at 50 pages and fails closed', async () => {
  await startRecheckOnPageTwo();
  finance.receivables.mockImplementation((params) => Promise.resolve(params.cursor
    ? { items: [rec(1000 + params.cursor)], nextCursor: params.cursor + 1 } : { items: [rec(5)], nextCursor: 5 }));
  await setValue(q('input[name="offsetReference"]'), 'INST-12');
  await act(async () => { await flush(); });
  expect(finance.receivables).toHaveBeenCalledTimes(50);
  expect(q('[data-hint="offset-recheck-failed"]')).not.toBeNull();
  expect(q('form[data-form="offset"]')).not.toBeNull();
  expect(hasOpenSubmit()).toBe(false);
  expect(finance.offsetReceivable).toHaveBeenCalledTimes(1);
});
