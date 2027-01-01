import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AwRequestForm from './AwRequestForm';
import repository from '../../repositories/awV2Repository';

let mockKeyCounter = 0;
jest.mock('../../repositories/awV2Repository', () => ({
  __esModule: true,
  newCommandKey: () => { mockKeyCounter += 1; return `key-${mockKeyCounter}`; },
  default: { quoteContext: jest.fn(), submit: jest.fn(), getTechnician: jest.fn() },
}));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const setValue = (element, value) => act(() => {
  const proto = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
  element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
const submit = () => act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
const render = async (props = {}) => act(async () => { root.render(<AwRequestForm orderId="41" lang="ar" {...props} />); await flush(); });
const q = (sel) => container.querySelector(sel);
const ITEMS = [
  { id: 4, labelAr: 'تمديد نحاس', unitAr: 'متر', unitPrice: '10.00', quantityKind: 'decimal', maxQuantity: '50.00' },
  { id: 5, labelAr: 'قاعدة', unitAr: 'قطعة', unitPrice: '25.00', quantityKind: 'integer', maxQuantity: '5.00' },
];
const fail = (status, code) => Object.assign(new Error(code), { response: { status, data: { code } } });

beforeEach(() => {
  mockKeyCounter = 0;
  repository.quoteContext.mockResolvedValue({ catalogVersion: 3, vatRate: '0.1500', items: ITEMS, requests: [], openRootRequestId: null });
  repository.submit.mockResolvedValue({ id: 9, status: 'pricing_pending', nextAction: 'await_decision', replayed: false });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('list price is read-only; a discount needs a reason; custom lines have no price; strings are sent', async () => {
  const onSubmitted = jest.fn();
  await render({ onSubmitted });
  expect(q('input[name="unitPrice"]')).toBeNull();
  expect(container.textContent).toContain('اختر بندًا لعرض سعره');
  setValue(q('select[name="catalogItemId"]'), '4');
  expect(container.textContent).toContain('10.00 ر.س');
  setValue(q('input[name="quantity"]'), '10');
  const toggle = q('button[data-action="toggle-discount"]');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await act(async () => toggle.click());
  expect(q('button[data-action="toggle-discount"]').getAttribute('aria-expanded')).toBe('true');
  setValue(q('input[name="discountRequested"]'), '10');
  await submit();
  expect(repository.submit).not.toHaveBeenCalled();
  expect(q('[role="alert"]').textContent).toContain('سبب');
  setValue(q('textarea[name="discountReason"]'), 'عميل دائم');
  await act(async () => q('button[data-action="add-custom"]').click());
  expect(q('[data-line="custom"] input[name="unitPrice"]')).toBeNull();
  setValue(q('[data-line="custom"] input[name="labelAr"]'), 'فك مكيف قديم');
  setValue(q('[data-line="custom"] input[name="unitAr"]'), 'قطعة');
  setValue(q('[data-line="custom"] input[name="quantity"]'), '١');
  await submit();
  expect(repository.submit).toHaveBeenCalledWith('41', { buyerKind: 'individual', lines: [
    { catalogItemId: 4, quantity: '10', discountRequested: '10.00', discountReason: 'عميل دائم' },
    { labelAr: 'فك مكيف قديم', unitAr: 'قطعة', quantity: '1' }] }, 'key-1');
  expect(onSubmitted).toHaveBeenCalledWith(expect.objectContaining({ id: 9 }));
});

test('integer kind and maxQuantity come from the quote context; Arabic-Indic digits are normalized', async () => {
  await render();
  setValue(q('select[name="catalogItemId"]'), '5');
  setValue(q('input[name="quantity"]'), '2.5');
  await submit();
  expect(q('[role="alert"]').textContent).toContain('عدد صحيح');
  setValue(q('input[name="quantity"]'), '٦');
  await submit();
  expect(q('[role="alert"]').textContent).toContain('الحد الأقصى');
  setValue(q('input[name="quantity"]'), '٣');
  await submit();
  expect(repository.submit).toHaveBeenCalledWith('41', { buyerKind: 'individual', lines: [{ catalogItemId: 5, quantity: '3' }] }, 'key-1');
});

test('a retryable failure resends the same key and body; changing an input makes a new command', async () => {
  repository.submit.mockRejectedValueOnce(fail(503, 'AW_V2_UNAVAILABLE'));
  await render();
  setValue(q('select[name="catalogItemId"]'), '4');
  setValue(q('input[name="quantity"]'), '2');
  await submit();
  expect(q('[role="alert"]').textContent).toContain('لن تتكرر');
  await submit();
  expect(repository.submit).toHaveBeenNthCalledWith(2, '41', repository.submit.mock.calls[0][1], 'key-1');
  expect(mockKeyCounter).toBe(1);
});

test('input change after a failure creates a new key and body', async () => {
  repository.submit.mockRejectedValueOnce(fail(503, 'AW_V2_UNAVAILABLE'));
  await render();
  setValue(q('select[name="catalogItemId"]'), '4');
  setValue(q('input[name="quantity"]'), '2');
  await submit();
  setValue(q('input[name="quantity"]'), '3');
  await submit();
  expect(repository.submit.mock.calls[1][2]).toBe('key-2');
  expect(repository.submit.mock.calls[1][1].lines[0].quantity).toBe('3');
});

test('a 4xx refusal clears the key and shows an input text; a 409 reloads the context', async () => {
  repository.submit.mockRejectedValueOnce(fail(400, 'AW_PAYLOAD_INVALID')).mockRejectedValueOnce(fail(409, 'AW_OPEN_REQUEST_EXISTS'));
  await render();
  setValue(q('select[name="catalogItemId"]'), '4');
  setValue(q('input[name="quantity"]'), '2');
  await submit();
  expect(q('[role="alert"]').textContent).toContain('راجع البيانات');
  await submit();
  expect(repository.submit.mock.calls[1][2]).toBe('key-2');
  expect(repository.quoteContext).toHaveBeenCalledTimes(2);
});

test('order not eligible shows its own text', async () => {
  repository.submit.mockRejectedValueOnce(fail(422, 'AW_ORDER_NOT_ELIGIBLE'));
  await render();
  setValue(q('select[name="catalogItemId"]'), '4');
  setValue(q('input[name="quantity"]'), '2');
  await submit();
  expect(q('[role="alert"]').textContent).toContain('حالة أمر الخدمة لا تسمح');
});

test('an unpaid open root replaces the form with a notice and an open button', async () => {
  repository.quoteContext.mockResolvedValue({ items: ITEMS, requests: [{ id: 3, requestNumber: 'AWR-3', paid: false }], openRootRequestId: 3 });
  const onOpenRequest = jest.fn();
  await render({ onOpenRequest });
  expect(container.textContent).toContain('يوجد طلب مفتوح لهذا الأمر');
  expect(q('form')).toBeNull();
  await act(async () => q('button[data-action="open-root"]').click());
  expect(onOpenRequest).toHaveBeenCalledWith(3);
});

test('a paid open root makes an increase: parent sent, buyer locked to the root buyerKind', async () => {
  repository.quoteContext.mockResolvedValue({ items: ITEMS, requests: [{ id: 3, paid: true }], openRootRequestId: 3 });
  repository.getTechnician.mockResolvedValue({ id: 3, buyerKind: 'company', cancellationRequestedAt: null });
  await render();
  expect(repository.getTechnician).toHaveBeenCalledWith(3);
  expect(q('input[name="buyerKind"][value="company"]').checked).toBe(true);
  expect(q('fieldset.aw2-buyer').disabled).toBe(true);
  setValue(q('select[name="catalogItemId"]'), '4');
  setValue(q('input[name="quantity"]'), '2');
  await submit();
  expect(repository.submit).toHaveBeenCalledWith('41', { buyerKind: 'company', parentRequestId: 3, lines: [{ catalogItemId: 4, quantity: '2' }] }, 'key-1');
});

test('the form is disabled while the root has a cancellation request', async () => {
  repository.quoteContext.mockResolvedValue({ items: ITEMS, requests: [{ id: 3, paid: true }], openRootRequestId: 3 });
  repository.getTechnician.mockResolvedValue({ id: 3, buyerKind: 'individual', cancellationRequestedAt: '2026-12-09T10:00:00Z' });
  await render();
  expect(q('button[type="submit"]').disabled).toBe(true);
  await submit();
  expect(repository.submit).not.toHaveBeenCalled();
});

test('the form is disabled while the root is canceled or pending refund', async () => {
  for (const status of ['cancellation_pending_refund', 'canceled_refunded']) {
    repository.quoteContext.mockResolvedValue({ items: ITEMS, requests: [{ id: 3, paid: true }], openRootRequestId: 3 });
    repository.getTechnician.mockResolvedValue({ id: 3, buyerKind: 'individual', status, cancellationRequestedAt: null });
    await render();
    expect(q('button[type="submit"]').disabled).toBe(true);
    expect(container.textContent).toContain('ملغى أو قيد الإلغاء');
    await submit();
    expect(repository.submit).not.toHaveBeenCalled();
  }
});

test('the quote context is read once and the mode is reported', async () => {
  const onMode = jest.fn();
  repository.quoteContext.mockResolvedValue({ items: ITEMS, requests: [{ id: 3, paid: true }], openRootRequestId: 3 });
  repository.getTechnician.mockResolvedValue({ id: 3, buyerKind: 'individual', status: 'ready_to_execute' });
  await render({ onMode });
  expect(repository.quoteContext).toHaveBeenCalledTimes(1);
  expect(onMode).toHaveBeenLastCalledWith({ increase: true });
});

test('lines can be removed and duplicate catalog items are refused', async () => {
  await render();
  await act(async () => q('button[data-action="add-list"]').click());
  const selects = container.querySelectorAll('select[name="catalogItemId"]');
  setValue(selects[0], '4'); setValue(selects[1], '4');
  container.querySelectorAll('input[name="quantity"]').forEach((el) => setValue(el, '1'));
  await submit();
  expect(q('[role="alert"]').textContent).toContain('لا تكرر');
  await act(async () => q('button[data-action="remove-line"]').click());
  expect(container.querySelectorAll('[data-line]').length).toBe(1);
});

test('inputs are locked while a command is in flight', async () => {
  let release;
  repository.submit.mockReturnValue(new Promise((resolve) => { release = resolve; }));
  await render();
  setValue(q('select[name="catalogItemId"]'), '4');
  setValue(q('input[name="quantity"]'), '2');
  await submit();
  expect(q('fieldset.aw2-body').disabled).toBe(true);
  await act(async () => { release({ id: 9 }); await flush(); });
});

test('a failed quote-context read shows the error and a retry button that re-reads', async () => {
  repository.quoteContext.mockRejectedValueOnce(fail(503, 'AW_V2_UNAVAILABLE'));
  await render();
  expect(q('[role="alert"]').textContent).toContain('لن تتكرر');
  await act(async () => { q('button[data-action="reread"]').click(); await flush(); });
  expect(repository.quoteContext).toHaveBeenCalledTimes(2);
  expect(q('button[data-action="reread"]')).toBeNull();
  expect(q('[role="alert"]')).toBeNull();
});

test('a failed root read offers retry', async () => {
  repository.quoteContext.mockResolvedValue({ items: ITEMS, requests: [{ id: 3, paid: true }], openRootRequestId: 3 });
  repository.getTechnician.mockRejectedValueOnce(fail(503, 'AW_V2_UNAVAILABLE')).mockResolvedValue({ id: 3, buyerKind: 'company' });
  await render();
  await act(async () => { q('button[data-action="reread"]').click(); await flush(); });
  expect(repository.getTechnician).toHaveBeenCalledTimes(2);
  expect(q('input[name="buyerKind"][value="company"]').checked).toBe(true);
});

test('a zero discount without a reason is treated as no discount', async () => {
  await render();
  setValue(q('select[name="catalogItemId"]'), '4');
  setValue(q('input[name="quantity"]'), '2');
  await act(async () => q('button[data-action="toggle-discount"]').click());
  setValue(q('input[name="discountRequested"]'), '0');
  await submit();
  expect(repository.submit).toHaveBeenCalledWith('41', { buyerKind: 'individual', lines: [{ catalogItemId: 4, quantity: '2' }] }, 'key-1');
});

test('a network error (no response) keeps the key and body for the retry; a replay ends in the sent state', async () => {
  repository.submit.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({ id: 9, replayed: true });
  const onSubmitted = jest.fn();
  await render({ onSubmitted });
  setValue(q('select[name="catalogItemId"]'), '4');
  setValue(q('input[name="quantity"]'), '2');
  await submit();
  await submit();
  expect(repository.submit.mock.calls[1]).toEqual(repository.submit.mock.calls[0]);
  expect(repository.submit.mock.calls[1][2]).toBe('key-1');
  expect(container.textContent).toContain('أُرسل الطلب');
  expect(onSubmitted).toHaveBeenCalledWith(expect.objectContaining({ replayed: true }));
});

test('the discount panel stays mounted so aria-controls always resolves', async () => {
  await render();
  const toggle = q('button[data-action="toggle-discount"]');
  expect(container.querySelector(`#${toggle.getAttribute('aria-controls')}`).hidden).toBe(true);
});

test('installation items are not offered as extra work', async () => {
  repository.quoteContext.mockResolvedValue({ items: [...ITEMS, { id: 7, labelAr: 'تركيب سبليت', unitAr: 'وحدة', unitPrice: '150.00', quantityKind: 'integer', maxQuantity: '5', kind: 'installation' }], requests: [], openRootRequestId: null });
  await render();
  const labels = Array.from(q('select[name="catalogItemId"]').options).map((option) => option.textContent);
  expect(labels).toContain('تمديد نحاس');
  expect(labels).not.toContain('تركيب سبليت');
});
