import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/copperClaimsRepository';
import instRepository from '../../repositories/installationAccountingRepository';
import CopperInvoicePanel, { invoicePreview } from './CopperInvoicePanel';
import { change, click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/copperClaimsRepository', () => ({ __esModule: true, default: {
  invoices: jest.fn(), invoice: jest.fn(), invoiceCreate: jest.fn(), invoiceNumber: jest.fn(), invoiceCancel: jest.fn() } }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: { settings: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const claim = (claimId, approvedAmount, extra = {}) => ({ claimId, version: 1, customerAccountId: 3, status: 'zamil_approved', approvedAmount, ...extra });
const invoice = (invoiceId, extra = {}) => ({ invoiceId, customerAccountId: 3, status: 'draft', lineCount: 2, netTotal: '200.00', vatRate: '0.1500',
  vatTotal: '30.00', grossTotal: '230.00', invoiceNumber: null, createdAt: '2026-12-17T22:30:00Z', cancelReason: '', version: 1, ...extra });
const conflict = (code) => Object.assign(new Error(code), { response: { status: 409, data: { code } } });
let container; let root; let onChanged;
beforeEach(() => {
  jest.clearAllMocks();
  onChanged = jest.fn();
  instRepository.settings.mockResolvedValue({ startDate: '2026-12-01', vatRate: '0.1500', version: 1 });
  repository.invoices.mockResolvedValue({ items: [], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => {
  await act(async () => root.render(<CopperInvoicePanel lang="ar" selected={[]} selectionVersion={0} accountName={(id) => `A${id}`}
    onChanged={onChanged} {...props} />));
  await tick(); await tick();
};
const q = (s) => container.querySelector(s);
const preview = () => q('[data-testid="copper-invoice-preview"]');

test('the preview computes each line VAT in halalas (round half up) and sums the lines', () => {
  expect(invoicePreview([claim(1, '0.10'), claim(2, '0.10'), claim(3, '0.10')], '0.15'))
    .toEqual({ count: 3, net: '0.30', vat: '0.06', gross: '0.36' });
  // 33.33 x 0.15 = 4.9995 -> 5.00; the invoice total would round to 4.99 instead.
  expect(invoicePreview([claim(1, '100.00'), claim(2, '33.33')], '0.15')).toEqual({ count: 2, net: '133.33', vat: '20.00', gross: '153.33' });
  expect(invoicePreview([claim(1, '100.00')], null)).toEqual({ count: 1, net: '100.00', vat: null, gross: null });
});

test('three claims of 0.10 at 15% show VAT 0.06, not 0.05, with the count, net and gross', async () => {
  await show({ selected: [claim(1, '0.10'), claim(2, '0.10'), claim(3, '0.10')] });
  expect(instRepository.settings).toHaveBeenCalledTimes(1);
  expect(q('[data-testid="preview-count"]').textContent).toBe('3');
  expect(q('[data-testid="preview-net"]').textContent).toBe('0.30');
  expect(q('[data-testid="preview-vat"]').textContent).toBe('0.06');
  expect(q('[data-testid="preview-gross"]').textContent).toBe('0.36');
  expect(preview().textContent).toContain('A3');
});

test('the settings vatRate drives the VAT; with no rate (or a failed settings read) the VAT waits for the server and create stays possible', async () => {
  instRepository.settings.mockResolvedValue({ vatRate: '0.1000', version: 1 });
  await show({ selected: [claim(1, '10.00')] });
  expect(q('[data-testid="preview-vat"]').textContent).toBe('1.00');
  await act(async () => root.unmount());
  root = createRoot(container);
  instRepository.settings.mockResolvedValue({ startDate: '2026-12-01', version: 1 });
  await show({ selected: [claim(1, '10.00')] });
  expect(q('[data-testid="preview-vat"]').textContent).toBe('تُحسب عند الإنشاء');
  expect(q('[data-testid="preview-gross"]').textContent).toBe('تُحسب عند الإنشاء');
  expect(q('button[data-action="invoice-create"]').disabled).toBe(false);
  await act(async () => root.unmount());
  root = createRoot(container);
  instRepository.settings.mockRejectedValue(new Error('down'));
  await show({ selected: [claim(1, '10.00')] });
  expect(q('[data-testid="preview-vat"]').textContent).toBe('تُحسب عند الإنشاء');
  expect(q('[data-testid="preview-net"]').textContent).toBe('10.00');
});

test('«إنشاء فاتورة» sends claimIds and expectedNet with a key, then reloads the claims and the invoices', async () => {
  repository.invoiceCreate.mockResolvedValue({ invoiceId: 11, status: 'draft', version: 1 });
  await show({ selected: [claim(4, '100.00'), claim(2, '33.33')] });
  const button = q('button[data-action="invoice-create"]');
  expect(button.textContent).toBe('إنشاء فاتورة');
  await click(button); await tick();
  expect(repository.invoiceCreate).toHaveBeenCalledWith({ claimIds: [4, 2], expectedNet: '133.33' }, 'k-1');
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(repository.invoices).toHaveBeenCalledTimes(2);
});

test.each(['INST_COPPER_CHANGED', 'INST_COPPER_BILLED'])('a 409 %s reloads the claims and the invoices and shows the message', async (code) => {
  repository.invoiceCreate.mockRejectedValue(conflict(code));
  await show({ selected: [claim(1, '10.00')] });
  await click(q('button[data-action="invoice-create"]')); await tick();
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(repository.invoices).toHaveBeenCalledTimes(2);
  const text = code === 'INST_COPPER_CHANGED' ? 'تغيّر صافي فاتورة النحاس' : 'مدرجة في فاتورة نحاس قائمة';
  expect(q('[data-testid="copper-invoice-message"]').textContent).toContain(text);
});

test('claims of two accounts disable «إنشاء فاتورة» with the hint «اختر مطالبات حساب واحد»', async () => {
  await show({ selected: [claim(1, '10.00'), claim(2, '10.00', { customerAccountId: 4 })] });
  expect(q('button[data-action="invoice-create"]').disabled).toBe(true);
  expect(q('[data-testid="copper-invoice-hint"]').textContent).toBe('اختر مطالبات حساب واحد');
  await click(q('button[data-action="invoice-create"]'));
  expect(repository.invoiceCreate).not.toHaveBeenCalled();
});

test('no selection: no create button', async () => {
  await show();
  expect(q('button[data-action="invoice-create"]')).toBeNull();
});

test('a new selection after a failed create starts a new command body', async () => {
  repository.invoiceCreate.mockRejectedValueOnce(Object.assign(new Error('x'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } }))
    .mockResolvedValueOnce({ invoiceId: 12, version: 1 });
  await show({ selected: [claim(1, '10.00')], selectionVersion: 1 });
  await click(q('button[data-action="invoice-create"]')); await tick();
  await show({ selected: [claim(1, '10.00'), claim(2, '5.00')], selectionVersion: 2 });
  await click(q('button[data-action="invoice-create"]')); await tick();
  expect(repository.invoiceCreate).toHaveBeenLastCalledWith({ claimIds: [1, 2], expectedNet: '15.00' }, 'k-1');
});

test('the invoices list: a draft offers «رقم فاتورة دفترة» and «إلغاء»; an issued invoice shows only its number', async () => {
  repository.invoices.mockResolvedValue({ items: [invoice(2), invoice(1, { status: 'issued', invoiceNumber: 'INV-77', version: 2 })], nextCursor: null });
  await show();
  expect(repository.invoices).toHaveBeenCalledWith({ limit: 50 });
  const draft = q('[data-testid="copper-invoice-2"]');
  expect(draft.textContent).toContain('A3');
  expect(draft.textContent).toContain('230.00');
  expect(draft.textContent).toContain('2026-12-18 01:30');
  expect(draft.querySelector('button[data-action="invoice-number"]').textContent).toBe('رقم فاتورة دفترة');
  expect(draft.querySelector('button[data-action="invoice-cancel"]').textContent).toBe('إلغاء');
  const issued = q('[data-testid="copper-invoice-1"]');
  expect(issued.textContent).toContain('INV-77');
  expect(issued.querySelector('button')).toBeNull();
  expect(issued.querySelector('input')).toBeNull();
});

test('recording the Daftra number sends expectedVersion and the trimmed number, then reloads', async () => {
  repository.invoices.mockResolvedValue({ items: [invoice(2, { version: 3 })], nextCursor: null });
  repository.invoiceNumber.mockResolvedValue({ invoiceId: 2, status: 'issued', version: 4 });
  await show();
  const button = q('button[data-action="invoice-number"]');
  expect(button.disabled).toBe(true);
  await change(q('input[name="invoiceNumber"]'), '  INV-9 ');
  await click(button); await tick();
  expect(repository.invoiceNumber).toHaveBeenCalledWith(2, { expectedVersion: 3, invoiceNumber: 'INV-9' }, 'k-1');
  expect(repository.invoices).toHaveBeenCalledTimes(2);
});

test('a duplicate invoice number shows the INST_INVOICE_DUPLICATE message', async () => {
  repository.invoices.mockResolvedValue({ items: [invoice(2)], nextCursor: null });
  repository.invoiceNumber.mockRejectedValue(conflict('INST_INVOICE_DUPLICATE'));
  await show();
  await change(q('input[name="invoiceNumber"]'), 'INV-1');
  await click(q('button[data-action="invoice-number"]')); await tick();
  expect(q('[data-testid="copper-invoice-message"]').textContent).toBe('رقم الفاتورة مستخدم من قبل.');
});

test('cancel needs a reason of at least 3 characters and sends expectedVersion; it reloads claims and invoices', async () => {
  repository.invoices.mockResolvedValue({ items: [invoice(2, { version: 5 })], nextCursor: null });
  repository.invoiceCancel.mockResolvedValue({ invoiceId: 2, status: 'cancelled', version: 6 });
  await show();
  const button = q('button[data-action="invoice-cancel"]');
  await change(q('input[name="invoiceCancelReason"]'), 'ab');
  expect(button.disabled).toBe(true);
  await change(q('input[name="invoiceCancelReason"]'), ' wrong account ');
  await click(button); await tick();
  expect(repository.invoiceCancel).toHaveBeenCalledWith(2, { expectedVersion: 5, reason: 'wrong account' }, 'k-1');
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(repository.invoices).toHaveBeenCalledTimes(2);
});

test('a cancel retry that meets INST_VERSION_CONFLICT reloads and shows the conflict text', async () => {
  repository.invoices.mockResolvedValue({ items: [invoice(2)], nextCursor: null });
  repository.invoiceCancel.mockRejectedValue(conflict('INST_VERSION_CONFLICT'));
  await show();
  await change(q('input[name="invoiceCancelReason"]'), 'wrong account');
  await click(q('button[data-action="invoice-cancel"]')); await tick();
  expect(repository.invoices).toHaveBeenCalledTimes(2);
  expect(q('[data-testid="copper-invoice-message"]').textContent).toContain('تغيّرت البيانات');
});

test('a cancelled invoice shows its reason and no action', async () => {
  repository.invoices.mockResolvedValue({ items: [invoice(2, { status: 'cancelled', cancelReason: 'wrong account' })], nextCursor: null });
  await show();
  const row = q('[data-testid="copper-invoice-2"]');
  expect(row.textContent).toContain('wrong account');
  expect(row.querySelector('button')).toBeNull();
});

test('the invoices page through nextCursor', async () => {
  repository.invoices.mockResolvedValueOnce({ items: [invoice(9), invoice(8)], nextCursor: 8 }).mockResolvedValueOnce({ items: [invoice(7)], nextCursor: null });
  await show();
  await click(q('button[data-action="invoices-more"]')); await tick();
  expect(repository.invoices).toHaveBeenLastCalledWith({ limit: 50, cursor: 8 });
  expect(container.querySelectorAll('[data-testid^="copper-invoice-"][data-invoice]')).toHaveLength(3);
  expect(q('button[data-action="invoices-more"]')).toBeNull();
});

test('read-only (admin, or writes off): the invoices are listed with no create, number or cancel action', async () => {
  repository.invoices.mockResolvedValue({ items: [invoice(2)], nextCursor: null });
  await show({ readOnly: true, selected: [claim(1, '10.00')] });
  expect(q('[data-testid="copper-invoice-2"]')).not.toBeNull();
  expect(q('button[data-action="invoice-create"]')).toBeNull();
  expect(q('button[data-action="invoice-number"]')).toBeNull();
  expect(q('button[data-action="invoice-cancel"]')).toBeNull();
  expect(q('input')).toBeNull();
});
