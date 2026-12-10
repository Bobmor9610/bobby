import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import FinanceReports from './FinanceReports';
import finance from '../../repositories/financeRepository';
import repository from '../../repositories/awV2Repository';

jest.mock('react-router-dom', () => { const { TextDecoder, TextEncoder } = jest.requireActual('util'); Object.assign(global, { TextDecoder, TextEncoder }); return jest.requireActual('react-router'); });
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { report: jest.fn(), downloadReport: jest.fn() } }));
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, default: { listAccounting: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => new Promise((r) => setTimeout(r, 0));
const section = (count, extra = {}) => ({ count, items: [], ...extra });
const RECON = {
  unverifiedReceipts: section(2, { items: [{ receiptId: 1, requestId: 7, requestNumber: 'AWR-2026-000007', amount: '115.00', receivedAt: '2026-12-09T08:00:00Z' }] }),
  lateRecordings: section(0), pendingRemittances: section(1, { total: '40.00', items: [{ requestId: 8, requestNumber: 'AWR-2026-000008', contractorTechnicianId: 3, custodyBalance: '40.00' }] }),
  unallocatedBankIn: section(0, { total: '0.00' }), approvedRefundsNotExecuted: section(0, { total: '0.00' }), awaitingExternalInvoice: section(150, { items: Array.from({ length: 100 }, (_, i) => ({ requestId: i + 1, requestNumber: `AWR-X-${i + 1}`, status: 'execution_approved' })) }),
  readyToClose: section(0), payablesReady: section(1, { total: '85.50', items: [{ payableId: 4, requestId: 7, contractorTechnicianId: 3, amount: '85.50' }] }), openReceivables: section(0, { total: '0.00' }),
};
const OK = { ok: true, custodyNegative: [], allocationsExceedSource: [], allocationsExceedInvoice: [], refundsExceedPaid: [], payableAboveBasis: [], closedWithoutReferences: [] };
let container; let root;
const render = () => act(async () => { root.render(<MemoryRouter><FinanceReports lang="ar" basePath="/accountant" /></MemoryRouter>); await flush(); });
const click = (selector) => act(async () => { container.querySelector(selector).click(); await flush(); });
beforeEach(() => {
  finance.report.mockImplementation((name) => Promise.resolve(name === 'reconciliation' ? RECON : OK));
  repository.listAccounting.mockResolvedValue({ items: [{ id: 5, requestNumber: 'AWR-2026-000005', status: 'execution_approved', finalGrossTotal: '72.45', grossTotal: '115.00' }], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('reconciliation shows each section with its count and total, and says when only the first 100 are listed', async () => {
  await render();
  expect(finance.report).toHaveBeenCalledWith('reconciliation');
  expect(container.textContent).toContain('تحصيلات لم يُتحقق منها');
  expect(container.textContent).toContain('85.50 ر.س');
  expect(container.textContent).toContain('AWR-2026-000007');
  expect(container.querySelector('a[href="/accountant/requests/7"]')).not.toBeNull();
  expect(container.textContent).toMatch(/أول 100 من 150/);
  expect(container.querySelectorAll('th[scope="col"]').length).toBeGreaterThan(4);
});

test('a clean integrity check says «سليم»', async () => {
  await render();
  expect(container.querySelector('[data-hint="invariants-status"]').textContent).toContain('سليم');
  expect(container.textContent).not.toContain('يوجد خلل');
});

test('a failed check says «يوجد خلل» and lists each failing check in Arabic with its ids', async () => {
  finance.report.mockImplementation((name) => Promise.resolve(name === 'reconciliation' ? RECON
    : { ...OK, ok: false, custodyNegative: [7, 9], allocationsExceedSource: [{ kind: 'bank_transaction', id: 3 }] }));
  await render();
  const status = container.querySelector('[data-hint="invariants-status"]');
  expect(status.textContent).toContain('يوجد خلل');
  expect(status.textContent).not.toContain('سليم');
  const list = container.querySelector('[data-hint="invariants-failures"]');
  expect(list.textContent).toContain('عهدة سالبة');
  expect(list.textContent).toContain('7');
  expect(list.textContent).toContain('حوالة بنكية');
  expect(container.querySelector('pre')).toBeNull();
});

test('an integrity read that fails never claims «سليم»', async () => {
  finance.report.mockImplementation((name) => (name === 'invariants' ? Promise.reject(Object.assign(new Error('x'), { response: { status: 503 } })) : Promise.resolve(RECON)));
  await render();
  expect(container.textContent).not.toContain('سليم');
  expect(container.querySelector('[data-hint="invariants-status"]').textContent).toContain('تعذّر الفحص');
});

test('the awaiting-external-invoice list shows rows and honours the next-page cursor', async () => {
  repository.listAccounting.mockResolvedValueOnce({ items: [{ id: 5, requestNumber: 'AWR-2026-000005', status: 'execution_approved', finalGrossTotal: '72.45', grossTotal: '115.00' }], nextCursor: 5 })
    .mockResolvedValueOnce({ items: [{ id: 4, requestNumber: 'AWR-2026-000004', status: 'ready_to_execute', finalGrossTotal: null, grossTotal: '30.00' }], nextCursor: null });
  await render();
  expect(repository.listAccounting).toHaveBeenCalledWith('awaiting_external_invoice', null);
  expect(container.querySelector('[data-list="awaiting"]').textContent).toContain('72.45 ر.س');
  await click('button[data-action="awaiting-more"]');
  expect(repository.listAccounting).toHaveBeenLastCalledWith('awaiting_external_invoice', 5);
  expect(container.querySelectorAll('[data-list="awaiting"] tbody tr')).toHaveLength(2);
  expect(container.textContent).toContain('30.00 ر.س');
  expect(container.querySelector('button[data-action="awaiting-more"]')).toBeNull();
});

test('each XLSX button goes through downloadReport, is busy while it runs and is released afterwards', async () => {
  let release;
  finance.downloadReport.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  await render();
  const button = () => container.querySelector('button[data-download="reconciliation"]');
  await click('button[data-download="reconciliation"]');
  expect(finance.downloadReport).toHaveBeenCalledWith('reconciliation');
  expect(button().disabled).toBe(true);
  expect(button().getAttribute('aria-busy')).toBe('true');
  await click('button[data-download="reconciliation"]');
  expect(finance.downloadReport).toHaveBeenCalledTimes(1);
  await act(async () => { release(); await flush(); });
  expect(button().disabled).toBe(false);
  finance.downloadReport.mockResolvedValue();
  await click('button[data-download="awaiting-external-invoice"]');
  expect(finance.downloadReport).toHaveBeenLastCalledWith('awaiting-external-invoice');
  await click('button[data-download="invariants"]');
  expect(finance.downloadReport).toHaveBeenLastCalledWith('invariants');
});

test('a failed download shows the mapped message and frees the button', async () => {
  finance.downloadReport.mockRejectedValue(Object.assign(new Error('x'), { response: { status: 413, data: { code: 'AW_EXPORT_LIMIT' } } }));
  await render();
  await click('button[data-download="awaiting-external-invoice"]');
  expect(container.querySelector('[role="alert"]').textContent).toContain('5000');
  expect(container.querySelector('button[data-download="awaiting-external-invoice"]').disabled).toBe(false);
});

test('only a request number links to the request; an id column is plain text', async () => {
  await render();
  const payables = container.querySelector('details[data-section-key="payablesReady"]');
  expect(payables.querySelector('a')).toBeNull();
  expect(payables.textContent).toContain('4');
  const link = container.querySelector('details[data-section-key="unverifiedReceipts"] a');
  expect(link.textContent).toBe('AWR-2026-000007');
  expect(link.getAttribute('href')).toBe('/accountant/requests/7');
});

test('refresh reloads the reconciliation, the checks and the awaiting list', async () => {
  await render();
  const reports = finance.report.mock.calls.length;
  const lists = repository.listAccounting.mock.calls.length;
  await click('button[data-action="reports-refresh"]');
  expect(finance.report.mock.calls.length).toBe(reports + 2);
  expect(repository.listAccounting.mock.calls.length).toBe(lists + 1);
  expect(repository.listAccounting).toHaveBeenLastCalledWith('awaiting_external_invoice', null);
});
