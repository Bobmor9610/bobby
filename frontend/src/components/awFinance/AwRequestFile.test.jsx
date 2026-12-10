import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AwRequestFile from './AwRequestFile';
import repository from '../../repositories/awV2Repository';
import financeRepository from '../../repositories/financeRepository';
import useAwStatus from '../../hooks/useAwStatus';

jest.mock('react-router-dom', () => { const { TextDecoder, TextEncoder } = jest.requireActual('util'); Object.assign(global, { TextDecoder, TextEncoder }); return jest.requireActual('react-router'); });
let mockKey = 0;
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => { mockKey += 1; return `k-${mockKey}`; }, default: {
  getAccounting: jest.fn(), decidePricing: jest.fn(), cancel: jest.fn(), cancellationDecline: jest.fn(), close: jest.fn(), externalInvoice: jest.fn(),
  correction: jest.fn(), executionReview: jest.fn(), downloadAccountingReceipt: jest.fn() } }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { customers: jest.fn(), bankList: jest.fn(), uploadEvidence: jest.fn(), fileUrl: jest.fn() } }));
jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const pending = { id: 5, version: 3, requestNumber: 'AWR-2026-000005', status: 'pricing_pending', buyerKind: 'individual', grossTotal: '115.00',
  lines: [{ id: 51, lineNo: 1, labelAr: 'أنبوب', pricingKind: 'list', listUnitPrice: '100.00', orderedQuantity: '1', discountRequested: '10.00',
    discountStatus: 'pending', discountApproved: '0.00', lineNet: '100.00', lineVat: '15.00', lineGross: '115.00', canceledQuantity: '0' }],
  events: [], refunds: [], externalInvoices: [], corrections: [] };
const render = async (props) => act(async () => { root.render(<MemoryRouter><AwRequestFile requestId="5" lang="ar" basePath="/accountant" {...props} /></MemoryRouter>); await flush(); });
const click = (selector) => act(async () => { container.querySelector(selector).click(); await flush(); });
const typeInto = (el, value) => act(async () => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
beforeEach(() => {
  jest.clearAllMocks(); mockKey = 0;
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true });
  financeRepository.customers.mockResolvedValue({ items: [], nextCursor: null });
  financeRepository.bankList.mockResolvedValue({ items: [], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('shows original price, requested discount, net, VAT and total; approves the discount with a key', async () => {
  repository.getAccounting.mockResolvedValue(pending);
  repository.decidePricing.mockResolvedValue({ ...pending, status: 'awaiting_payment', grossTotal: '103.50' });
  await render({ readOnly: false });
  for (const text of ['100.00 ر.س', '10.00 ر.س', '15.00 ر.س', '115.00 ر.س']) expect(container.textContent).toContain(text);
  expect(container.querySelector('button[data-action="decide"]').disabled).toBe(true);
  await click('input[name="discount-51"][value="approve"]');
  await click('button[data-action="decide"]');
  expect(repository.decidePricing).toHaveBeenCalledWith(5, { expectedVersion: 3, lines: [{ lineId: 51, discount: 'approve' }], note: '' }, 'k-1');
});

const approvedCompany = { ...pending, status: 'execution_approved', buyerKind: 'company', finalGrossTotal: '72.45', receipt: null,
  lines: [{ ...pending.lines[0], executedQuantity: '3.00', correctedQuantity: '0.00' }] };
test('admin sees no decision controls but can request full cancellation, and cannot decline a cancellation request', async () => {
  repository.getAccounting.mockResolvedValue({ ...pending, status: 'ready_to_execute', cancellationRequestedAt: '2026-12-09T10:00:00Z', cancellationRequestReason: 'العميل غيّر رأيه' });
  await render({ readOnly: true });
  expect(container.querySelector('button[data-action="decide"]')).toBeNull();
  expect(container.querySelector('button[data-action="decline-cancellation"]')).toBeNull();
  expect(container.querySelector('button[data-action="cancel"]')).not.toBeNull();
  expect(container.textContent).toContain('العميل غيّر رأيه');
});

const noInvoice = () => ({ ...approvedCompany, refunds: [], externalInvoices: [] });
const invoiced = () => ({ ...approvedCompany, externalInvoices: [{ id: 3, kind: 'invoice', number: 'INV-1', grossAmount: '72.45', due: '0.00' }],
  refunds: [{ id: 8, scope: 'full', amount: '1.00', payer: 'company', status: 'executed' }] });
const remount = async (file, readOnly) => {
  await act(async () => root.unmount()); root = createRoot(container);
  repository.getAccounting.mockResolvedValue(file); await render({ readOnly });
};
const has = (a) => container.querySelector(`button[data-action="${a}"]`) !== null;

test('admin sees none of the accountant buttons on an execution_approved file', async () => {
  repository.getAccounting.mockResolvedValue(noInvoice());
  await render({ readOnly: true });
  expect(has('invoice')).toBe(false); expect(has('close')).toBe(false);
  await remount(invoiced(), true);
  for (const a of ['credit-note', 'correction', 'close']) expect(has(a)).toBe(false);
});

test('the accountant sees the invoice button on a file without an invoice, and the rest on an invoiced file', async () => {
  repository.getAccounting.mockResolvedValue(noInvoice());
  await render({ readOnly: false });
  expect(has('invoice')).toBe(true); expect(has('close')).toBe(true);
  await remount(invoiced(), false);
  for (const a of ['credit-note', 'correction', 'close']) expect(has(a)).toBe(true);
  expect(has('invoice')).toBe(false);
});

test('a version conflict reloads the file and keeps the typed values', async () => {
  repository.getAccounting.mockResolvedValue(pending);
  repository.decidePricing.mockRejectedValue({ response: { status: 409, data: { code: 'AW_VERSION_CONFLICT' } } });
  await render({ readOnly: false });
  await click('input[name="discount-51"][value="reject"]');
  await click('button[data-action="decide"]');
  expect(repository.getAccounting).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]').textContent).toContain('تغيّر الطلب');
  expect(container.querySelector('input[name="discount-51"][value="reject"]').checked).toBe(true);
});

test('a retry after a network failure resends the same key and body; editing an input starts a new command', async () => {
  repository.getAccounting.mockResolvedValue({ ...pending, status: 'ready_to_execute', cancellationRequestedAt: null });
  repository.cancel.mockRejectedValueOnce({ response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } }).mockResolvedValue({});
  await render({ readOnly: false });
  await typeInto(container.querySelector('button[data-action="cancel"]').parentElement.querySelector('textarea'), 'سبب الإلغاء');
  await click('button[data-action="cancel"]');
  await click('button[data-action="cancel"]');
  expect(repository.cancel.mock.calls[0]).toEqual([5, { expectedVersion: 3, reason: 'سبب الإلغاء' }, 'k-1']);
  expect(repository.cancel.mock.calls[1]).toEqual(repository.cancel.mock.calls[0]);
  repository.cancel.mockRejectedValueOnce({ response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
  await typeInto(container.querySelector('textarea'), 'سبب آخر');
  await click('button[data-action="cancel"]');
  expect(repository.cancel.mock.calls[2]).toEqual([5, { expectedVersion: 3, reason: 'سبب آخر' }, 'k-2']);
});

test('write buttons are disabled while the writes flag is off', async () => {
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: false, financeWrites: false });
  repository.getAccounting.mockResolvedValue({ ...pending, status: 'ready_to_execute' });
  await render({ readOnly: false });
  await typeInto(container.querySelector('textarea'), 'سبب الإلغاء');
  expect(container.querySelector('button[data-action="cancel"]').disabled).toBe(true);
  expect(container.textContent).toContain('الحفظ غير مفعّل حاليًا');
});

test('a technician cancellation request is highlighted and the accountant can decline it', async () => {
  repository.getAccounting.mockResolvedValue({ ...pending, status: 'ready_to_execute', cancellationRequestedAt: '2026-12-09T10:00:00Z', cancellationRequestReason: 'تعذر الوصول' });
  repository.cancellationDecline.mockResolvedValue({});
  await render({ readOnly: false });
  expect(container.querySelector('.aw2-state-warn')).not.toBeNull();
  const decline = container.querySelector('button[data-action="decline-cancellation"]');
  expect(decline.disabled).toBe(true);
  await typeInto(decline.parentElement.querySelector('textarea'), 'التنفيذ ممكن');
  await click('button[data-action="decline-cancellation"]');
  expect(repository.cancellationDecline).toHaveBeenCalledWith(5, { expectedVersion: 3, reason: 'التنفيذ ممكن' }, 'k-1');
});

test('an unpriced custom line shows the waiting text and asks for a normalized price', async () => {
  const custom = { ...pending, lines: [{ ...pending.lines[0], pricingKind: 'custom', listUnitPrice: null, customUnitPrice: null, discountStatus: 'none', discountRequested: '0.00' }] };
  repository.getAccounting.mockResolvedValue(custom);
  repository.decidePricing.mockResolvedValue(custom);
  await render({ readOnly: false });
  expect(container.textContent).toContain('بانتظار التسعير');
  await typeInto(container.querySelector('input[name="price-51"]'), '١٢٠٫٥');
  await click('button[data-action="decide"]');
  expect(repository.decidePricing).toHaveBeenCalledWith(5, { expectedVersion: 3, lines: [{ lineId: 51, customUnitPrice: '120.50' }], note: '' }, 'k-1');
});

const approvedIndividual = { ...pending, status: 'execution_approved', finalGrossTotal: '72.45', receipt: { id: 1, amount: '115.00', method: 'contractor_collected', status: 'recorded' },
  lines: [{ ...pending.lines[0], executedQuantity: '1' }] };

test('the invoice panel is pre-filled from the receipt, and an invoice is recorded', async () => {
  repository.getAccounting.mockResolvedValue(approvedIndividual);
  repository.externalInvoice.mockResolvedValue({});
  await render({ readOnly: false });
  const number = container.querySelector('button[data-action="invoice"]').parentElement.querySelector('input');
  expect(container.querySelector('button[data-action="invoice"]').disabled).toBe(true);
  await typeInto(number, 'INV-77');
  await click('button[data-action="invoice"]');
  const [id, body] = repository.externalInvoice.mock.calls[0];
  expect([id, body.kind, body.number, body.grossAmount]).toEqual([5, 'invoice', 'INV-77', '115.00']);
});

test('credit notes are asked only for full or partial refunds and corrections; the close button shows the server text', async () => {
  repository.getAccounting.mockResolvedValue({ ...approvedIndividual,
    externalInvoices: [{ id: 3, kind: 'invoice', number: 'INV-1', grossAmount: '115.00', due: '0.00' }],
    refunds: [{ id: 8, scope: 'partial', amount: '42.55', payer: 'contractor', status: 'executed', proofFileId: 4 }, { id: 9, scope: 'credit_balance', amount: '1.00', payer: 'company', status: 'approved' }] });
  repository.close.mockRejectedValue({ response: { status: 409, data: { code: 'AW_EXTERNAL_INVOICE_TOTAL_MISMATCH' } } });
  await render({ readOnly: false });
  expect(container.querySelectorAll('button[data-action="credit-note"]')).toHaveLength(1);
  expect(container.textContent).toContain('42.55');
  await click('button[data-action="close"]');
  expect(container.querySelector('[role="alert"]').textContent).toContain('مراجع الفواتير والإشعارات لا تساوي المبلغ النهائي');
});

test('receipt download and evidence open through the repositories', async () => {
  repository.getAccounting.mockResolvedValue({ ...approvedIndividual, refunds: [{ id: 8, scope: 'full', amount: '10.00', payer: 'company', status: 'executed', proofFileId: 4 }] });
  repository.downloadAccountingReceipt.mockResolvedValue();
  financeRepository.fileUrl.mockResolvedValue('blob:proof');
  const open = jest.spyOn(window, 'open').mockImplementation(() => null);
  URL.revokeObjectURL = jest.fn();
  await render({ readOnly: false });
  await click('button[data-action="receipt"]');
  expect(repository.downloadAccountingReceipt).toHaveBeenCalledWith(5);
  await click('button[data-action="evidence"]');
  expect(financeRepository.fileUrl).toHaveBeenCalledWith(4);
  expect(open).toHaveBeenCalledWith('blob:proof', '_blank', 'noopener');
  await act(async () => root.unmount());
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:proof');
  root = createRoot(container);
  open.mockRestore();
});

test('a quantity correction normalizes Arabic digits and refuses more than the available quantity', async () => {
  const company = { ...approvedIndividual, buyerKind: 'company', receipt: null,
    externalInvoices: [{ id: 3, kind: 'invoice', number: 'INV-1', grossAmount: '72.45', due: '72.45' }],
    lines: [{ ...pending.lines[0], executedQuantity: '3.00', correctedQuantity: '0.00' }] };
  repository.getAccounting.mockResolvedValue(company);
  repository.correction.mockResolvedValue({});
  await render({ readOnly: false });
  const input = container.querySelector('input[name="correction-51"]');
  await typeInto(container.querySelector('button[data-action="correction"]').parentElement.querySelector('textarea'), 'نقص كمية');
  await typeInto(input, '٤');
  expect(container.querySelector('button[data-action="correction"]').disabled).toBe(true);
  await typeInto(input, '١٫٥');
  await click('button[data-action="correction"]');
  expect(repository.correction).toHaveBeenCalledWith(5, { expectedVersion: 3, reason: 'نقص كمية', lines: [{ lineId: 51, quantity: '1.5' }] }, 'k-1');
});

test('a company execution review needs the due date before it can be approved', async () => {
  repository.getAccounting.mockResolvedValue({ ...pending, status: 'execution_reported', buyerKind: 'company', customerAccount: { id: 1, legalName: 'شركة', branchName: null } });
  repository.executionReview.mockResolvedValue({});
  await render({ readOnly: false });
  expect(container.querySelector('button[data-action="review-approve"]').disabled).toBe(true);
  await typeInto(container.querySelector('input[type="date"]:not([max])'), '2027-01-15');
  await click('button[data-action="review-approve"]');
  const [id, body, key] = repository.executionReview.mock.calls[0];
  expect([id, body.action, body.invoiceDueDate, key]).toEqual([5, 'approve', '2027-01-15', 'k-1']);
});

test('the direct transfer panel offers only open incoming lines of exactly the amount due', async () => {
  repository.getAccounting.mockResolvedValue({ ...pending, status: 'awaiting_payment' });
  financeRepository.bankList.mockResolvedValue({ items: [
    { id: 1, direction: 'in', available: '115.00', bankReference: 'REF-A', valueDate: '2026-12-08', amount: '115.00' },
    { id: 2, direction: 'in', available: '100.00', bankReference: 'REF-B', valueDate: '2026-12-08', amount: '100.00' }], nextCursor: null });
  await render({ readOnly: false });
  expect(financeRepository.bankList).toHaveBeenCalledWith({ purpose: 'customer_receipt', open: '1', cursor: null });
  const options = [...container.querySelectorAll('select option')].map((o) => o.textContent);
  expect(options.some((t) => t.includes('REF-A'))).toBe(true);
  expect(options.some((t) => t.includes('REF-B'))).toBe(false);
});

test('approve failing with a retryable error does not freeze the return action', async () => {
  repository.getAccounting.mockResolvedValue({ ...pending, status: 'execution_reported' });
  repository.executionReview.mockRejectedValueOnce({ response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } }).mockResolvedValue({});
  await render({ readOnly: false });
  expect(container.querySelector('button[data-action="review-return"]').disabled).toBe(true);
  await typeInto(container.querySelector('textarea'), 'أعد القياس');
  await click('button[data-action="review-approve"]');
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await click('button[data-action="review-return"]');
  const [, first] = repository.executionReview.mock.calls[0];
  const [, second, key2] = repository.executionReview.mock.calls[1];
  expect(first.action).toBe('approve');
  const key1 = repository.executionReview.mock.calls[0][2];
  expect([second.action, second.note]).toEqual(['return', 'أعد القياس']);
  expect(key2).not.toBe(key1);
});

test('choosing a bank line prefills and constrains the received time; only amount and available both exact are listed', async () => {
  repository.getAccounting.mockResolvedValue({ ...pending, status: 'awaiting_payment' });
  financeRepository.bankList.mockResolvedValue({ items: [
    { id: 1, direction: 'in', available: '115.00', amount: '115.00', bankReference: 'REF-A', valueDate: '2026-12-08' },
    { id: 2, direction: 'in', available: '115.00', amount: '200.00', bankReference: 'REF-C', valueDate: '2026-12-08' }], nextCursor: null });
  await render({ readOnly: false });
  expect([...container.querySelectorAll('select option')].some((o) => o.textContent.includes('REF-C'))).toBe(false);
  await act(async () => {
    const select = container.querySelector('select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '1');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const date = container.querySelector('input[type="date"]');
  const time = container.querySelector('input[type="time"]');
  expect([date.value, date.min, date.max, time.value]).toEqual(['2026-12-08', '2026-12-08', '2026-12-08', '']);
  expect(container.querySelector('button[data-action="direct-transfer"]').disabled).toBe(true);
  await typeInto(time, '14:30');
  expect(container.querySelector('button[data-action="direct-transfer"]').disabled).toBe(false);
});

test('payable and refund words in the request file are the shared settlement words', async () => {
  repository.getAccounting.mockResolvedValue({ ...pending, status: 'execution_approved',
    refunds: [{ id: 8, scope: 'partial', amount: '1.00', payer: 'contractor', status: 'approved' }], payable: { amount: '50.00', status: 'in_batch' } });
  await render();
  expect(container.textContent).toContain('يدفعه: المقاول');
  expect(container.textContent).toContain('معتمد بانتظار التنفيذ');
  expect(container.textContent).toContain('ضمن دفعة صرف');
});

const amounts = () => [...container.querySelectorAll('.aw2-amount')].map((el) => el.textContent);
test('panel amounts go through formatSar: requested discount, the exact transfer amount and the credit-note amount', async () => {
  repository.getAccounting.mockResolvedValue({ ...pending, lines: [{ ...pending.lines[0], discountRequested: undefined }] });
  await render({ readOnly: false });
  expect(container.querySelector('fieldset legend').textContent).toContain('خصم —');
  await act(async () => root.unmount());
  root = createRoot(container);
  repository.getAccounting.mockResolvedValue({ ...pending, status: 'awaiting_payment' });
  await render({ readOnly: false });
  expect(amounts()).toContain('115.00 ر.س');
  await act(async () => root.unmount());
  root = createRoot(container);
  repository.getAccounting.mockResolvedValue({ ...approvedIndividual,
    externalInvoices: [{ id: 3, kind: 'invoice', number: 'INV-1', grossAmount: '115.00', due: '0.00' }],
    refunds: [{ id: 8, scope: 'partial', amount: '42.55', payer: 'contractor', status: 'executed', proofFileId: 4 }] });
  await render({ readOnly: false });
  expect(amounts()).toContain('42.55 ر.س');
});
