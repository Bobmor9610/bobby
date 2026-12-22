import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerAccounts from './CustomerAccounts';
import finance from '../../repositories/financeRepository';
import useAwStatus from '../../hooks/useAwStatus';

let mockKey = 0;
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => { mockKey += 1; return `k-${mockKey}`; }, default: {} }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { customers: jest.fn(), createCustomer: jest.fn(), updateCustomer: jest.fn(),
  statement: jest.fn(), saveBranch: jest.fn(), creditRefund: jest.fn(), downloadReport: jest.fn() } }));
let mockCardProps = null;
jest.mock('./IdentityCard', () => ({ __esModule: true, default: (p) => { if (mockCardProps) mockCardProps.push(p); return <button type="button" data-identity-card-mock={p.accountId} onClick={p.onApproved} />; } }));
jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
const setValue = (el, value) => act(() => { const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); });
let container; let root;
const click = (selector) => act(async () => { container.querySelector(selector).click(); await flush(); });
const render = async (props) => act(async () => { root.render(<CustomerAccounts lang="ar" readOnly={false} {...props} />); await flush(); });
const account = { id: 3, kind: 'company', legalName: 'شركة أ', vatNumber: '300000000000003', status: 'active', identityState: 'needs_decision', version: 1, vatStatus: 'registered',
  invoiceChannel: 'email', address: { city: 'جدة', line: 'شارع' }, paymentTermsDays: 30, branches: [{ id: 8, name: 'فرع الرياض' }] };
const statement = { invoices: [{ id: 1, kind: 'invoice', number: 'EXT-1', issueDate: '2026-12-09', grossAmount: '500.00', due: '0.00', requestNumber: 'AWR-2026-000001' }],
  credits: [{ kind: 'bank_transaction', id: 2, reference: 'CO-T1', date: '2026-12-08', amount: '315.00', available: '200.00', purpose: 'customer_receipt' },
    { kind: 'credit_note', id: 9, reference: 'CN-9', date: '2026-12-08', amount: '10.00', available: '0.00', purpose: 'credit_note' }],
  totals: { invoiced: '500.00', credited: '0.00', outstanding: '0.00', unallocated: '200.00', unclassified: '0.00' } };

beforeEach(() => {
  mockKey = 0;
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true });
  finance.customers.mockResolvedValue({ items: [account], nextCursor: null });
  finance.statement.mockResolvedValue({ ...statement, account });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('creates a company account and shows a consolidated statement with outstanding and unallocated credit', async () => {
  finance.createCustomer.mockResolvedValue({ id: 4 });
  await render();
  await click('button[data-action="new-account"]');
  setValue(container.querySelector('select[name="kind"]'), 'company');
  setValue(container.querySelector('input[name="legalName"]'), 'شركة ب');
  setValue(container.querySelector('select[name="vatStatus"]'), 'registered');
  setValue(container.querySelector('input[name="vatNumber"]'), '٣١١١١١١١١١١١١١٣');
  setValue(container.querySelector('input[name="crNumber"]'), '1010101010');
  setValue(container.querySelector('input[name="city"]'), 'الرياض');
  setValue(container.querySelector('input[name="line"]'), 'شارع الملك');
  await act(async () => { container.querySelector('form[data-form="account"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.createCustomer).toHaveBeenCalledWith(expect.objectContaining({ kind: 'company', legalName: 'شركة ب', vatStatus: 'registered',
    vatNumber: '311111111111113', crNumber: '1010101010', address: { city: 'الرياض', line: 'شارع الملك' }, paymentTermsDays: 30 }), 'k-1');
  await click('button[data-account="3"]');
  expect(finance.statement).toHaveBeenCalledWith(3, null);
  expect(container.textContent).toContain('200.00 ر.س');
  expect(container.querySelectorAll('th[scope="col"]').length).toBeGreaterThan(8);
});

test('writes flag off disables create, edit and branch save, and says so', async () => {
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: false });
  await render();
  expect(container.querySelector('button[data-action="new-account"]').disabled).toBe(true);
  expect(container.textContent).toContain('الحفظ غير مفعّل حاليًا');
  await click('button[data-account="3"]');
  expect(container.querySelector('button[data-action="edit-account"]').disabled).toBe(true);
  expect(container.querySelector('button[data-action="credit-refund"]').disabled).toBe(true);
  setValue(container.querySelector('input[name="branchName"]'), 'فرع جدة');
  expect(container.querySelector('button[data-action="add-branch"]').disabled).toBe(true);
});

test('admin (readOnly) sees no write controls but can download the statement', async () => {
  await render({ readOnly: true });
  expect(container.querySelector('button[data-action="new-account"]')).toBeNull();
  await click('button[data-account="3"]');
  for (const sel of ['button[data-action="edit-account"]', 'input[name="branchName"]', 'button[data-action="credit-refund"]']) expect(container.querySelector(sel)).toBeNull();
  finance.downloadReport.mockResolvedValue();
  await click('button[data-action="download-statement"]');
  expect(finance.downloadReport).toHaveBeenCalledWith('customer-statement', { accountId: 3, branchId: null });
});

test('edits an account with its version and refreshes the selected account', async () => {
  finance.updateCustomer.mockResolvedValue({ ...account, legalName: 'شركة أ المحدّثة', version: 2 });
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="edit-account"]');
  setValue(container.querySelector('input[name="legalName"]'), 'شركة أ المحدّثة');
  await act(async () => { container.querySelector('form[data-form="account"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.updateCustomer).toHaveBeenCalledWith(3, 1, expect.objectContaining({ legalName: 'شركة أ المحدّثة' }), 'k-1');
  expect(container.querySelector('h3').textContent).toBe('شركة أ المحدّثة');
});

test('a version conflict reloads the account from the statement and keeps the typed values; the retry uses a new key and the new version', async () => {
  const conflict = Object.assign(new Error('x'), { response: { status: 409, data: { code: 'AW_VERSION_CONFLICT' } } });
  finance.updateCustomer.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ ...account, version: 3 });
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="edit-account"]');
  setValue(container.querySelector('input[name="legalName"]'), 'اسم جديد');
  finance.statement.mockResolvedValue({ ...statement, account: { ...account, legalName: 'اسم آخر من مستخدم', version: 2 } });
  await act(async () => { container.querySelector('form[data-form="account"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(container.querySelector('input[name="legalName"]').value).toBe('اسم جديد');
  expect([...container.querySelectorAll('h3')].map((h) => h.textContent)).toContain('اسم آخر من مستخدم');
  await act(async () => { container.querySelector('form[data-form="account"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.updateCustomer).toHaveBeenLastCalledWith(3, 2, expect.objectContaining({ legalName: 'اسم جديد' }), 'k-2');
});

test('a network failure retries the same key and body for a credit refund; confirm step comes first; amount is normalised and capped', async () => {
  const down = Object.assign(new Error('net'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
  finance.creditRefund.mockRejectedValueOnce(down).mockResolvedValueOnce({ id: 1 });
  await render();
  await click('button[data-account="3"]');
  expect(container.querySelectorAll('button[data-action="credit-refund"]').length).toBe(1);
  await click('button[data-action="credit-refund"]');
  const review = () => container.querySelector('button[data-action="credit-refund-review"]');
  expect(review().disabled).toBe(true);
  setValue(container.querySelector('input[name="refundAmount"]'), '٢٠٠٫٥');
  setValue(container.querySelector('input[name="refundReason"]'), 'تحويل زائد');
  expect(review().disabled).toBe(true);
  setValue(container.querySelector('input[name="refundAmount"]'), '١٢٠٫٥');
  expect(review().disabled).toBe(false);
  await click('button[data-action="credit-refund-review"]');
  expect(finance.creditRefund).not.toHaveBeenCalled();
  expect(container.textContent).toContain('120.50 ر.س');
  await click('button[data-action="credit-refund-confirm"]');
  expect(finance.creditRefund).toHaveBeenCalledTimes(1);
  await click('button[data-action="credit-refund-confirm"]');
  expect(finance.creditRefund).toHaveBeenCalledTimes(2);
  const body = { sourceKind: 'bank_transaction', sourceId: 2, amount: '120.50', reason: 'تحويل زائد' };
  expect(finance.creditRefund).toHaveBeenNthCalledWith(1, body, 'k-1');
  expect(finance.creditRefund).toHaveBeenNthCalledWith(2, body, 'k-1');
  expect(finance.statement).toHaveBeenCalledTimes(2);
});

test('adds a branch and honours the next-page cursor of the account list', async () => {
  finance.customers.mockResolvedValueOnce({ items: [account], nextCursor: 3 }).mockResolvedValueOnce({ items: [{ ...account, id: 5, legalName: 'شركة ج' }], nextCursor: null });
  finance.saveBranch.mockResolvedValue({ id: 9, accountId: 3, name: 'فرع جدة', status: 'active', version: 1 });
  await render();
  await click('button[data-action="more-accounts"]');
  expect(finance.customers).toHaveBeenLastCalledWith('', 3);
  expect(container.querySelector('button[data-account="5"]')).not.toBeNull();
  expect(container.querySelector('button[data-account="3"]')).not.toBeNull();
  await click('button[data-account="3"]');
  setValue(container.querySelector('input[name="branchName"]'), 'فرع جدة');
  await click('button[data-action="add-branch"]');
  expect(finance.saveBranch).toHaveBeenCalledWith(3, { name: 'فرع جدة' }, 'k-1');
  expect(container.querySelector('[role="tab"][id="customer-branch-tab-9"]')).not.toBeNull();
});

const submit = () => act(async () => { container.querySelector('form[data-form="account"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });

test('clearing optional fields on edit sends null for them and merges the stored address', async () => {
  const full = { ...account, legalNameEn: 'Co', crNumber: '1010101010', taxGroupVatNumber: '300000000000003', phone: '0500000000', address: { city: 'جدة', line: 'شارع', zip: '1' } };
  finance.customers.mockResolvedValue({ items: [full], nextCursor: null });
  finance.statement.mockResolvedValue({ ...statement, account: full });
  finance.updateCustomer.mockResolvedValue(full);
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="edit-account"]');
  for (const n of ['legalNameEn', 'crNumber', 'taxGroupVatNumber', 'phone']) setValue(container.querySelector(`input[name="${n}"]`), '');
  setValue(container.querySelector('select[name="vatStatus"]'), 'not_registered');
  setValue(container.querySelector('input[name="vatNumber"]'), '');
  await submit();
  const payload = finance.updateCustomer.mock.calls[0][2];
  expect(payload).toEqual(expect.objectContaining({ legalNameEn: null, crNumber: null, taxGroupVatNumber: null, phone: null, vatNumber: null }));
  expect(payload.address).toEqual({ city: 'جدة', line: 'شارع', zip: '1' });
});

test('an empty stored payment-terms value stays empty and a field that was never stored is not sent', async () => {
  const bare = { ...account, paymentTermsDays: null, vatStatus: 'unknown', vatNumber: null };
  finance.customers.mockResolvedValue({ items: [bare], nextCursor: null });
  finance.statement.mockResolvedValue({ ...statement, account: bare });
  finance.updateCustomer.mockResolvedValue(bare);
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="edit-account"]');
  expect(container.querySelector('input[name="paymentTermsDays"]').value).toBe('');
  await submit();
  const payload = finance.updateCustomer.mock.calls[0][2];
  expect(payload.paymentTermsDays).toBeUndefined();
  expect(payload.vatNumber).toBeUndefined();
});

test('field validation mirrors the table checks, with a message per field', async () => {
  await render();
  await click('button[data-action="new-account"]');
  const save = () => container.querySelector('button[data-action="save-account"]');
  setValue(container.querySelector('input[name="legalName"]'), 'ب');
  expect(container.textContent).toContain('حرفان على الأقل');
  setValue(container.querySelector('input[name="legalName"]'), 'شركة ب');
  setValue(container.querySelector('input[name="city"]'), 'الرياض');
  setValue(container.querySelector('input[name="line"]'), 'شارع');
  expect(save().disabled).toBe(false);
  setValue(container.querySelector('select[name="vatStatus"]'), 'registered');
  expect(container.textContent).toContain('يحتاج رقمًا ضريبيًا');
  expect(save().disabled).toBe(true);
  setValue(container.querySelector('input[name="vatNumber"]'), '411111111111114');
  expect(container.textContent).toContain('يبدأ وينتهي بالرقم 3');
  setValue(container.querySelector('input[name="vatNumber"]'), '311111111111113');
  expect(save().disabled).toBe(false);
  setValue(container.querySelector('input[name="crNumber"]'), '12345');
  expect(container.textContent).toContain('السجل التجاري 10 أرقام');
  expect(save().disabled).toBe(true);
  setValue(container.querySelector('input[name="crNumber"]'), '');
  setValue(container.querySelector('input[name="taxGroupVatNumber"]'), '123');
  expect(save().disabled).toBe(true);
  setValue(container.querySelector('input[name="taxGroupVatNumber"]'), '');
  setValue(container.querySelector('input[name="city"]'), '');
  expect(save().disabled).toBe(true);
});

test('after a retryable failure on create, Cancel is disabled and the same key is resent', async () => {
  const down = Object.assign(new Error('net'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
  finance.createCustomer.mockRejectedValueOnce(down).mockResolvedValueOnce({ id: 4 });
  await render();
  await click('button[data-action="new-account"]');
  setValue(container.querySelector('input[name="legalName"]'), 'شركة ب');
  setValue(container.querySelector('input[name="city"]'), 'الرياض');
  setValue(container.querySelector('input[name="line"]'), 'شارع');
  await submit();
  const cancel = [...container.querySelectorAll('form[data-form="account"] button[type="button"]')].find((b) => b.textContent === 'إلغاء');
  expect(cancel.disabled).toBe(true);
  expect(container.querySelector('button[data-action="new-account"]').disabled).toBe(true);
  await submit();
  expect(finance.createCustomer).toHaveBeenNthCalledWith(2, finance.createCustomer.mock.calls[0][0], 'k-1');
  expect(container.querySelector('form[data-form="account"]')).toBeNull();
});

test('selecting another account closes the edit form', async () => {
  finance.customers.mockResolvedValue({ items: [account, { ...account, id: 5, legalName: 'شركة ج' }], nextCursor: null });
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="edit-account"]');
  expect(container.querySelector('form[data-form="account"]')).not.toBeNull();
  await click('button[data-account="5"]');
  expect(container.querySelector('form[data-form="account"]')).toBeNull();
});

test('Back after a retryable refund failure resends the same key; Confirm is disabled once the reload lowers the available amount', async () => {
  const down = Object.assign(new Error('net'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
  const conflict = Object.assign(new Error('x'), { response: { status: 409, data: { code: 'FIN_REFUND_EXCEEDS_AVAILABLE' } } });
  finance.creditRefund.mockRejectedValueOnce(down).mockRejectedValueOnce(conflict);
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="credit-refund"]');
  setValue(container.querySelector('input[name="refundAmount"]'), '120.50');
  setValue(container.querySelector('input[name="refundReason"]'), 'تحويل زائد');
  await click('button[data-action="credit-refund-review"]');
  await click('button[data-action="credit-refund-confirm"]');
  await click('button[data-action="credit-refund-back"]');
  await click('button[data-action="credit-refund-review"]');
  finance.statement.mockResolvedValue({ ...statement, account, credits: [{ ...statement.credits[0], available: '50.00' }] });
  await click('button[data-action="credit-refund-confirm"]');
  expect(finance.creditRefund).toHaveBeenCalledTimes(2);
  expect(finance.creditRefund.mock.calls[1][1]).toBe(finance.creditRefund.mock.calls[0][1]);
  expect(container.querySelector('button[data-action="credit-refund-confirm"]').disabled).toBe(true);
});

test('download button is disabled while the download runs; readOnly view has no action column', async () => {
  let done;
  finance.downloadReport.mockReturnValue(new Promise((r) => { done = r; }));
  await render({ readOnly: true });
  await click('button[data-account="3"]');
  expect(container.textContent).not.toContain('إجراء');
  await click('button[data-action="download-statement"]');
  expect(container.querySelector('button[data-action="download-statement"]').disabled).toBe(true);
  await act(async () => { done(); await flush(); });
  expect(container.querySelector('button[data-action="download-statement"]').disabled).toBe(false);
});

test('after a 409 only the touched fields are laid over the fresh account: the other user\'s VAT and phone survive, no null for VAT', async () => {
  const bare = { ...account, vatNumber: null, vatStatus: 'unknown', phone: '' };
  const conflict = Object.assign(new Error('x'), { response: { status: 409, data: { code: 'AW_VERSION_CONFLICT' } } });
  finance.customers.mockResolvedValue({ items: [bare], nextCursor: null });
  finance.statement.mockResolvedValue({ ...statement, account: bare });
  finance.updateCustomer.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ ...bare, version: 3 });
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="edit-account"]');
  setValue(container.querySelector('input[name="legalName"]'), 'اسم جديد');
  finance.statement.mockResolvedValue({ ...statement, account: { ...bare, version: 2, vatNumber: '300000000000003', vatStatus: 'registered', phone: '0555' } });
  await submit();
  expect(container.querySelector('input[name="vatNumber"]').value).toBe('300000000000003');
  await submit();
  const [, version, payload] = finance.updateCustomer.mock.calls[1];
  expect(version).toBe(2);
  expect(payload).toEqual(expect.objectContaining({ legalName: 'اسم جديد', vatNumber: '300000000000003', phone: '0555', vatStatus: 'registered' }));
  expect(payload.vatNumber).not.toBeNull();
});

test('when the statement read fails after a 409 the version still moves from the list; if the list misses, an Arabic hint says to reopen', async () => {
  const conflict = Object.assign(new Error('x'), { response: { status: 409, data: { code: 'AW_VERSION_CONFLICT' } } });
  const tooLarge = Object.assign(new Error('big'), { response: { status: 413, data: { code: 'AW_QUERY_TOO_LARGE' } } });
  finance.updateCustomer.mockRejectedValue(conflict);
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="edit-account"]');
  setValue(container.querySelector('input[name="legalName"]'), 'اسم جديد');
  finance.statement.mockRejectedValue(tooLarge);
  finance.customers.mockResolvedValue({ items: [{ ...account, version: 2 }], nextCursor: null });
  await submit();
  await submit();
  expect(finance.updateCustomer.mock.calls[1][1]).toBe(2);
  finance.customers.mockResolvedValue({ items: [], nextCursor: null });
  await submit();
  expect(container.querySelector('[role="alert"]').textContent).toContain('افتح الحساب من جديد');
});

test('retry hint is shown, account selection is disabled while a retry is pending; a company needs a city but not an address line, and the reason is visible', async () => {
  const down = Object.assign(new Error('net'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
  finance.createCustomer.mockRejectedValueOnce(down);
  finance.customers.mockResolvedValue({ items: [account], nextCursor: null });
  await render();
  await click('button[data-action="new-account"]');
  expect(container.querySelector('button[data-action="save-account"]').disabled).toBe(true);
  expect(container.querySelector('[data-hint="why-disabled"]').textContent).toContain('حرفان على الأقل');
  setValue(container.querySelector('input[name="legalName"]'), 'شركة ب');
  expect(container.querySelector('[data-hint="why-disabled"]').textContent).toContain('المدينة مطلوبة');
  setValue(container.querySelector('input[name="city"]'), 'الرياض');
  expect(container.querySelector('button[data-action="save-account"]').disabled).toBe(false);
  await submit();
  expect(container.querySelector('[data-hint="retry"]').textContent).toContain('لإعادة المحاولة');
  expect(container.querySelector('button[data-account="3"]').disabled).toBe(true);
});

test('credit refund: after an uncertain failure, an edit re-reads the statement, caps the amount to the fresh available and warns', async () => {
  const down = Object.assign(new Error('net'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
  finance.creditRefund.mockRejectedValueOnce(down).mockResolvedValue({ id: 1 });
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="credit-refund"]');
  setValue(container.querySelector('input[name="refundAmount"]'), '150');
  setValue(container.querySelector('input[name="refundReason"]'), 'تحويل زائد');
  await click('button[data-action="credit-refund-review"]');
  await click('button[data-action="credit-refund-confirm"]');
  const reads = finance.statement.mock.calls.length;
  // The first refund landed: only 50.00 is left on the credit.
  finance.statement.mockResolvedValue({ ...statement, account, credits: [{ ...statement.credits[0], available: '50.00' }] });
  await click('button[data-action="credit-refund-back"]');
  await act(async () => { setValue(container.querySelector('input[name="refundReason"]'), 'تحويل زائد ثان'); await flush(); });
  await act(async () => { await flush(); });
  expect(finance.statement.mock.calls.length).toBeGreaterThan(reads);
  const hint = container.querySelector('[data-hint="refund-uncertain"]');
  expect(hint.textContent).toContain('قد يكون الرد السابق سُجّل');
  expect(hint.textContent).toContain('50.00 ر.س');
  expect(container.querySelector('input[name="refundAmount"]').value).toBe('50.00');
});

const failRefundOnce = async () => {
  const down = Object.assign(new Error('net'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
  finance.creditRefund.mockRejectedValueOnce(down).mockResolvedValue({ id: 1 });
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="credit-refund"]');
  setValue(container.querySelector('input[name="refundAmount"]'), '40');
  setValue(container.querySelector('input[name="refundReason"]'), 'تحويل زائد');
  await click('button[data-action="credit-refund-review"]');
  await click('button[data-action="credit-refund-confirm"]');
  await click('button[data-action="credit-refund-back"]');
};

test('credit refund: Review stays disabled until the re-read after an uncertain failure has finished', async () => {
  await failRefundOnce();
  let release;
  finance.statement.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  await act(async () => { setValue(container.querySelector('input[name="refundReason"]'), 'تحويل زائد ثان'); await flush(); });
  expect(container.querySelector('button[data-action="credit-refund-review"]').disabled).toBe(true);
  await act(async () => { release({ ...statement, account, credits: [{ ...statement.credits[0], available: '160.00' }] }); await flush(); });
  expect(container.querySelector('button[data-action="credit-refund-review"]').disabled).toBe(false);
});

test('credit refund: a failed re-read keeps Review disabled, says the balance could not be checked, and offers «إعادة التحقق»', async () => {
  await failRefundOnce();
  finance.statement.mockRejectedValue(Object.assign(new Error('net'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } }));
  await act(async () => { setValue(container.querySelector('input[name="refundReason"]'), 'تحويل زائد ثان'); await flush(); });
  await act(async () => { await flush(); });
  expect(container.querySelector('button[data-action="credit-refund-review"]').disabled).toBe(true);
  expect(container.querySelector('[data-hint="refund-recheck-failed"]').textContent).toContain('تعذّر التحقق من الرصيد');
  finance.statement.mockResolvedValue({ ...statement, account, credits: [{ ...statement.credits[0], available: '160.00' }] });
  await click('button[data-action="credit-refund-recheck"]');
  expect(container.querySelector('[data-hint="refund-recheck-failed"]')).toBeNull();
  expect(container.querySelector('button[data-action="credit-refund-review"]').disabled).toBe(false);
});

test('credit refund: after a 503 on confirm, branch tabs, account selection, edit and new account are locked and the retry reuses the key', async () => {
  const down = Object.assign(new Error('net'), { response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
  finance.creditRefund.mockRejectedValueOnce(down).mockResolvedValueOnce({ id: 1 });
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="credit-refund"]');
  setValue(container.querySelector('input[name="refundAmount"]'), '40');
  setValue(container.querySelector('input[name="refundReason"]'), 'تحويل زائد');
  await click('button[data-action="credit-refund-review"]');
  await click('button[data-action="credit-refund-confirm"]');
  const tabs = [...container.querySelectorAll('button[role="tab"]')];
  expect(tabs.length).toBe(2);
  tabs.forEach((tab) => expect(tab.disabled).toBe(true));
  expect(container.querySelector('button[data-account="3"]').disabled).toBe(true);
  expect(container.querySelector('button[data-action="edit-account"]').disabled).toBe(true);
  expect(container.querySelector('button[data-action="new-account"]').disabled).toBe(true);
  const reads = finance.statement.mock.calls.length;
  await click('#customer-branch-tab-8');
  await click('button[data-account="3"]');
  expect(finance.statement.mock.calls.length).toBe(reads);
  expect(container.querySelector('button[data-action="credit-refund-confirm"]')).not.toBeNull();
  await click('button[data-action="credit-refund-confirm"]');
  expect(finance.creditRefund).toHaveBeenCalledTimes(2);
  expect(finance.creditRefund.mock.calls[1]).toEqual(finance.creditRefund.mock.calls[0]);
  expect(finance.creditRefund.mock.calls[1][1]).toBe('k-1');
  expect(container.querySelector('#customer-branch-tab-8').disabled).toBe(false);
  expect(container.querySelector('button[data-account="3"]').disabled).toBe(false);
});

test('credit refund: the lock stays through the uncertain re-read after an edit and lifts after a success', async () => {
  await failRefundOnce();
  finance.statement.mockResolvedValue({ ...statement, account, credits: [{ ...statement.credits[0], available: '160.00' }] });
  await act(async () => { setValue(container.querySelector('input[name="refundReason"]'), 'تحويل زائد ثان'); await flush(); });
  await act(async () => { await flush(); });
  expect(container.querySelector('[data-hint="refund-uncertain"]')).not.toBeNull();
  expect(container.querySelector('#customer-branch-tab-8').disabled).toBe(true);
  expect(container.querySelector('button[data-account="3"]').disabled).toBe(true);
  await click('button[data-action="credit-refund-review"]');
  await click('button[data-action="credit-refund-confirm"]');
  expect(finance.creditRefund).toHaveBeenCalledTimes(2);
  expect(container.querySelector('#customer-branch-tab-8').disabled).toBe(false);
});

// ---- Task 39d: statement credit purpose ----

test('refund is offered only for credit notes and customer receipts; other lines are labelled by their purpose, never «غير مصنّفة» for a known one', async () => {
  finance.statement.mockResolvedValue({ ...statement, account, credits: [
    { ...statement.credits[0] },
    { kind: 'credit_note', id: 11, reference: 'CN-11', date: '2026-12-08', amount: '60.00', available: '60.00', purpose: 'credit_note' },
    { kind: 'bank_transaction', id: 12, reference: 'RMT-12', date: '2026-12-08', amount: '70.00', available: '70.00', purpose: 'contractor_remittance' },
    { kind: 'bank_transaction', id: 13, reference: 'NOP-13', date: '2026-12-08', amount: '80.00', available: '80.00' },
    { kind: 'bank_transaction', id: 14, reference: 'UNK-14', date: '2026-12-08', amount: '90.00', available: '90.00', purpose: 'unknown' }],
  totals: { ...statement.totals, unallocated: '260.00', unclassified: '240.00' } });
  await render();
  await click('button[data-account="3"]');
  const refunds = Array.from(container.querySelectorAll('button[data-action="credit-refund"]')).map((b) => b.getAttribute('data-credit'));
  expect(refunds).toEqual(['bank_transaction-2', 'credit_note-11']);
  const row = (ref) => Array.from(container.querySelectorAll('tbody tr')).find((tr) => tr.textContent.includes(ref)).textContent;
  expect(row('RMT-12')).toContain('توريد من مقاول');
  expect(row('RMT-12')).not.toContain('غير مصنّفة');
  expect(row('NOP-13')).toContain('غير مصنّفة');
  expect(row('UNK-14')).toContain('غير مصنّفة');
  expect(row('CO-T1')).toContain('تحويل من عميل');
  expect(row('CN-11')).toContain('إشعار دائن');
  const totals = container.querySelector('dl').textContent;
  expect(totals).toContain('رصيد دائن غير مخصص');
  expect(totals).toContain('260.00 ر.س');
  expect(totals).toContain('مبالغ بنكية غير قابلة للرد أو التخصيص');
  expect(totals).toContain('240.00 ر.س');
});

test('the account list shows the identity badge and a company account mounts the identity card', async () => {
  await render();
  expect(container.querySelector('[data-account="3"] [data-identity-badge="needs_decision"]').textContent).toBe('يحتاج قرارًا');
  await click('[data-account="3"]');
  expect(container.querySelector('[data-identity-card-mock="3"]')).not.toBeNull();
});

test('an individual account shows no identity badge and no identity card', async () => {
  const person = { ...account, kind: 'individual', identityState: 'incomplete' };
  finance.customers.mockResolvedValue({ items: [person], nextCursor: null });
  finance.statement.mockResolvedValue({ ...statement, account: person });
  await render();
  expect(container.querySelector('[data-identity-badge]')).toBeNull();
  await click('[data-account="3"]');
  expect(container.querySelector('[data-identity-card-mock]')).toBeNull();
});

test('after the identity card reports an approval the account list is fetched again', async () => {
  await render();
  await click('[data-account="3"]');
  const before = finance.customers.mock.calls.length;
  await click('[data-identity-card-mock="3"]');
  expect(finance.customers.mock.calls.length).toBeGreaterThan(before);
});

const approvedAccount = { ...account, identityState: 'approved', identityVersionId: 12, legalNameEn: 'Co', crNumber: '7010000011', taxGroupVatNumber: '300000000000003' };
const openEdit = async (acc) => {
  finance.customers.mockResolvedValue({ items: [acc], nextCursor: null });
  finance.statement.mockResolvedValue({ ...statement, account: acc });
  finance.updateCustomer.mockResolvedValue(acc);
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="edit-account"]');
};

test('an account with an approved identity locks the identity fields in the edit form and keeps the others editable', async () => {
  await openEdit(approvedAccount);
  for (const n of ['legalName', 'legalNameEn', 'vatNumber', 'crNumber', 'taxGroupVatNumber', 'city', 'line']) expect(container.querySelector(`input[name="${n}"]`).disabled).toBe(true);
  expect(container.querySelector('select[name="vatStatus"]').disabled).toBe(true);
  for (const n of ['invoiceRecipient', 'phone', 'paymentTermsDays']) expect(container.querySelector(`input[name="${n}"]`).disabled).toBe(false);
  for (const n of ['invoiceChannel', 'status']) expect(container.querySelector(`select[name="${n}"]`).disabled).toBe(false);
  expect(container.querySelector('[data-hint="identity-locked"]').textContent).toContain('بطاقة هوية الفوترة');
  setValue(container.querySelector('input[name="invoiceRecipient"]'), 'ap@example.test');
  await submit();
  const payload = finance.updateCustomer.mock.calls[0][2];
  expect(payload).toMatchObject({ legalName: 'شركة أ', legalNameEn: 'Co', vatStatus: 'registered', vatNumber: '300000000000003', crNumber: '7010000011',
    taxGroupVatNumber: '300000000000003', invoiceRecipient: 'ap@example.test' });
  expect(payload.address).toEqual({ city: 'جدة', line: 'شارع' });
});

test('an account without an approved identity keeps every edit field open', async () => {
  await openEdit(account);
  expect(container.querySelector('input[name="legalName"]').disabled).toBe(false);
  expect(container.querySelector('[data-hint="identity-locked"]')).toBeNull();
});

test('admin (readOnly) gets the identity card in read-only mode and no edit button', async () => {
  const cardProps = [];
  mockCardProps = cardProps;
  await render({ readOnly: true });
  await click('button[data-account="3"]');
  expect(container.querySelector('[data-identity-card-mock="3"]')).not.toBeNull();
  expect(cardProps[cardProps.length - 1].readOnly).toBe(true);
  expect(container.querySelector('button[data-action="edit-account"]')).toBeNull();
});

test('a name typed before an approval does not survive the refresh once the identity is locked', async () => {
  await openEdit(account);
  setValue(container.querySelector('input[name="legalName"]'), 'اسم مكتوب قبل الاعتماد');
  setValue(container.querySelector('input[name="invoiceRecipient"]'), 'ap@example.test');
  finance.statement.mockResolvedValue({ ...statement, account: { ...approvedAccount, version: 2 } });
  await click('[data-identity-card-mock="3"]');
  expect(container.querySelector('input[name="legalName"]').value).toBe('شركة أ');
  expect(container.querySelector('input[name="legalName"]').disabled).toBe(true);
  expect(container.querySelector('input[name="invoiceRecipient"]').value).toBe('ap@example.test');
});
