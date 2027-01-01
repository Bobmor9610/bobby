import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AwQueues from './AwQueues';
import repository from '../../repositories/awV2Repository';

jest.mock('react-router-dom', () => { const { TextDecoder, TextEncoder } = jest.requireActual('util'); Object.assign(global, { TextDecoder, TextEncoder }); return jest.requireActual('react-router'); });
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, default: { listAccounting: jest.fn(), counts: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const render = async () => act(async () => { root.render(<MemoryRouter><AwQueues lang="ar" basePath="/accountant" /></MemoryRouter>); await flush(); });
const row = (id, extra = {}) => ({ id, requestNumber: `AWR-2026-00000${id}`, status: 'execution_approved', grossTotal: '115.00', finalGrossTotal: '72.45', ...extra });
beforeEach(() => {
  jest.clearAllMocks();
  repository.counts.mockResolvedValue({ pricing: 2, awaiting_external_invoice: 3 });
  repository.listAccounting.mockResolvedValue({ items: [], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('tabs show counts and the awaiting-external-invoice queue loads', async () => {
  repository.listAccounting.mockResolvedValue({ items: [row(9)], nextCursor: null });
  await render();
  expect(container.textContent).toContain('بانتظار فاتورة خارجية');
  expect(container.textContent).toContain('3');
  await act(async () => { container.querySelector('button[data-queue="awaiting_external_invoice"]').click(); await flush(); });
  expect(repository.listAccounting).toHaveBeenLastCalledWith('awaiting_external_invoice', null);
  expect(container.querySelector('a[href="/accountant/requests/9"]')).not.toBeNull();
  expect(container.textContent).toContain('72.45 ر.س');
});

test('tabs expose ARIA roles and arrow keys move between them', async () => {
  await render();
  const first = container.querySelector('button[data-queue="pricing"]');
  expect(first.getAttribute('aria-selected')).toBe('true');
  expect(container.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby')).toBe('aw-queue-tab-pricing');
  expect(container.querySelector('th[scope="col"]')).not.toBeNull();
  await act(async () => { first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); await flush(); });
  expect(container.querySelector('button[data-queue="buyer"]').getAttribute('aria-selected')).toBe('true');
});

test('the next page is requested with the cursor and appended', async () => {
  repository.listAccounting.mockResolvedValueOnce({ items: [row(3)], nextCursor: 3 }).mockResolvedValueOnce({ items: [row(2)], nextCursor: null });
  await render();
  await act(async () => { container.querySelector('button[data-action="more"]').click(); await flush(); });
  expect(repository.listAccounting).toHaveBeenLastCalledWith('pricing', 3);
  expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(container.querySelector('button[data-action="more"]')).toBeNull();
});

test('a late answer from a previous tab is ignored', async () => {
  let release;
  repository.listAccounting.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; })).mockResolvedValue({ items: [row(7)], nextCursor: null });
  await render();
  await act(async () => { container.querySelector('button[data-queue="refunds"]').click(); await flush(); });
  await act(async () => { release({ items: [row(1)], nextCursor: null }); await flush(); });
  expect(container.querySelector('a[href="/accountant/requests/1"]')).toBeNull();
  expect(container.querySelector('a[href="/accountant/requests/7"]')).not.toBeNull();
});

test('a failed load shows the Arabic error text', async () => {
  repository.listAccounting.mockRejectedValue({ response: { status: 413, data: { code: 'AW_QUERY_TOO_LARGE' } } });
  await render();
  expect(container.querySelector('[role="alert"]').textContent).toContain('النتائج كثيرة');
});

test('counts are refreshed when the queue reloads', async () => {
  await render();
  expect(repository.counts).toHaveBeenCalledTimes(1);
  await act(async () => { container.querySelector('button[data-queue="refunds"]').click(); await flush(); });
  expect(repository.counts).toHaveBeenCalledTimes(2);
});

test('requests on customer-paid orders are labelled «تركيب مدفوع»', async () => {
  repository.listAccounting.mockResolvedValue({ items: [row(9, { orderSourceCode: 'customer_paid' }), row(8, { orderSourceCode: 'zamil' })], nextCursor: null });
  await render();
  const rows = container.querySelectorAll('tbody tr');
  expect(rows[0].textContent).toContain('تركيب مدفوع');
  expect(rows[1].textContent).not.toContain('تركيب مدفوع');
});
