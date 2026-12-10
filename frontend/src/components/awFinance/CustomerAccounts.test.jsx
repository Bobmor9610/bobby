import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerAccounts from './CustomerAccounts';
import finance from '../../repositories/financeRepository';
import useAwStatus from '../../hooks/useAwStatus';

let mockKey = 0;
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => { mockKey += 1; return `k-${mockKey}`; }, default: {} }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { customers: jest.fn(), createCustomer: jest.fn(), updateCustomer: jest.fn(),
  statement: jest.fn(), saveBranch: jest.fn(), creditRefund: jest.fn(), downloadReport: jest.fn() } }));
jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
const setValue = (el, value) => act(() => { const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); });
let container; let root;
const click = (selector) => act(async () => { container.querySelector(selector).click(); await flush(); });
const render = async (props) => act(async () => { root.render(<CustomerAccounts lang="ar" readOnly={false} {...props} />); await flush(); });
const account = { id: 3, kind: 'company', legalName: 'شركة أ', vatNumber: '300000000000003', status: 'active', version: 1, vatStatus: 'registered',
  invoiceChannel: 'email', address: { city: 'جدة', line: 'شارع' }, paymentTermsDays: 30, branches: [{ id: 8, name: 'فرع الرياض' }] };
const statement = { invoices: [{ id: 1, kind: 'invoice', number: 'EXT-1', issueDate: '2026-12-09', grossAmount: '500.00', due: '0.00', requestNumber: 'AWR-2026-000001' }],
  credits: [{ kind: 'bank_transaction', id: 2, reference: 'CO-T1', date: '2026-12-08', amount: '315.00', available: '200.00' },
    { kind: 'credit_note', id: 9, reference: 'CN-9', date: '2026-12-08', amount: '10.00', available: '0.00' }],
  totals: { invoiced: '500.00', credited: '0.00', outstanding: '0.00', unallocated: '200.00' } };

beforeEach(() => {
  mockKey = 0;
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true });
  finance.customers.mockResolvedValue({ items: [account], nextCursor: null });
  finance.statement.mockResolvedValue(statement);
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
  await act(async () => { container.querySelector('form[data-form="account"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.createCustomer).toHaveBeenCalledWith(expect.objectContaining({ kind: 'company', legalName: 'شركة ب', vatStatus: 'registered',
    vatNumber: '311111111111113', crNumber: '1010101010', address: { city: 'الرياض', line: '' }, paymentTermsDays: 30 }), 'k-1');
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

test('a version conflict reloads the account and keeps the typed values; the retry uses a new key and the new version', async () => {
  const conflict = Object.assign(new Error('x'), { response: { status: 409, data: { code: 'AW_VERSION_CONFLICT' } } });
  finance.updateCustomer.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ ...account, version: 3 });
  await render();
  await click('button[data-account="3"]');
  await click('button[data-action="edit-account"]');
  setValue(container.querySelector('input[name="legalName"]'), 'اسم جديد');
  finance.customers.mockResolvedValue({ items: [{ ...account, version: 2 }], nextCursor: null });
  await act(async () => { container.querySelector('form[data-form="account"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(container.querySelector('input[name="legalName"]').value).toBe('اسم جديد');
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
