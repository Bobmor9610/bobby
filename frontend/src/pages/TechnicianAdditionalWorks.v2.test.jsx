import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import TechnicianAdditionalWorks from './TechnicianAdditionalWorks';
import useAwStatus, { resetAwStatusCache } from '../hooks/useAwStatus';
import repository from '../repositories/awV2Repository';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util'); Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar' }) }));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 7, role: 'technician' } }) }));
jest.mock('../hooks/useAwStatus', () => { const actual = jest.requireActual('../hooks/useAwStatus'); return { __esModule: true, ...actual, default: jest.fn() }; });
jest.mock('../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k', default: {
  status: jest.fn(), listTechnician: jest.fn(), getTechnician: jest.fn(), quoteContext: jest.fn(), submit: jest.fn(), custody: jest.fn() } }));
const mockLegacyList = jest.fn();
const mockLegacyGet = jest.fn();
jest.mock('../repositories/additionalWorksRepository', () => ({ __esModule: true, default: {
  listTechnician: (...args) => mockLegacyList(...args), getTechnician: (...args) => mockLegacyGet(...args), photoUrl: jest.fn(), download: jest.fn(),
  catalog: jest.fn().mockResolvedValue({ items: [] }) } }));
jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { technicians: { getOrderById: jest.fn().mockResolvedValue(null) } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const ALL_OFF = { loading: false, awHttp: false, awWrites: false, financeHttp: false, financeWrites: false, isSystemOwner: false };
const renderList = async () => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={['/technician/additional-works']}><Routes><Route path="/technician/additional-works" element={<TechnicianAdditionalWorks />} /></Routes></MemoryRouter>);
    await flush();
  });
};
beforeEach(() => {
  resetAwStatusCache();
  mockLegacyList.mockResolvedValue({ items: [], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

const v2Calls = () => [repository.status, repository.listTechnician, repository.getTechnician, repository.quoteContext, repository.submit, repository.custody];

test('v2 list renders when the cut-over flags are on, with the read-only November section', async () => {
  useAwStatus.mockReturnValue({ ...ALL_OFF, awHttp: true, awWrites: true });
  repository.custody.mockResolvedValue({ custody: [], custodyTotal: '0.00' });
  repository.listTechnician.mockResolvedValue({ items: [{ id: 3, requestNumber: 'AWR-2026-000003', status: 'awaiting_payment', grossTotal: '115.00', nextAction: 'collect_full' }], nextCursor: null });
  mockLegacyList.mockResolvedValue({ items: [{ id: 9, requestNumber: 'AW-2026-000009', status: 'returned_for_correction', proposedTotal: 10 }], nextCursor: null });
  mockLegacyGet.mockResolvedValue({ id: 9, requestNumber: 'AW-2026-000009', status: 'returned_for_correction', lines: [], events: [], files: [], proposedTotal: 10, collectedAmount: 0 });
  await renderList();
  expect(container.textContent).toContain('AWR-2026-000003');
  expect(container.textContent).toContain('حصّل المبلغ كاملًا');
  expect(container.textContent).toContain('ورّد كل طلب بتحويل مستقل');
  expect(container.textContent).toContain('طلبات سابقة (النظام السابق)');
  expect(container.textContent).toContain('AW-2026-000009');
  const open = [...container.querySelectorAll('button')].filter((b) => b.textContent === 'فتح الطلب')[0];
  await act(async () => { open.click(); await flush(); });
  expect(container.textContent).toContain('تحميل إيصال مبدئي');
  expect(container.textContent).not.toContain('تصحيح وإعادة إرسال');
});

test('custody panel shows the contractor total as a two-decimal string', async () => {
  useAwStatus.mockReturnValue({ ...ALL_OFF, awHttp: true, awWrites: true });
  repository.custody.mockResolvedValue({ custody: [{ requestId: 3, requestNumber: 'AWR-2026-000003', balance: '115.00' }], custodyTotal: '115.00' });
  repository.listTechnician.mockResolvedValue({ items: [], nextCursor: null });
  await renderList();
  expect(container.textContent).toContain('العهدة لدى المقاول');
  expect(container.textContent).toContain('115.00');
});

test('custody panel stays hidden when the technician is not a manager', async () => {
  useAwStatus.mockReturnValue({ ...ALL_OFF, awHttp: true, awWrites: true });
  repository.custody.mockRejectedValue({ response: { status: 404, data: { code: 'AW_REQUEST_NOT_FOUND' } } });
  repository.listTechnician.mockResolvedValue({ items: [], nextCursor: null });
  await renderList();
  expect(container.textContent).not.toContain('العهدة لدى المقاول');
});

describe('Production is unchanged: November page and no v2 request', () => {
  test('all flags off', async () => {
    useAwStatus.mockReturnValue(ALL_OFF);
    await renderList();
    expect(mockLegacyList).toHaveBeenCalledTimes(1);
    v2Calls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    expect(container.textContent).not.toContain('طلبات سابقة (النظام السابق)');
    expect(container.textContent).not.toContain('كيف تعمل الأعمال الإضافية');
  });

  test('awHttp on but writes off still shows November', async () => {
    useAwStatus.mockReturnValue({ ...ALL_OFF, awHttp: true });
    await renderList();
    expect(mockLegacyList).toHaveBeenCalledTimes(1);
    [repository.listTechnician, repository.custody].forEach((fn) => expect(fn).not.toHaveBeenCalled());
  });

  test('while loading nothing is requested and nothing renders from either flow', async () => {
    useAwStatus.mockReturnValue({ ...ALL_OFF, loading: true });
    await renderList();
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(mockLegacyList).not.toHaveBeenCalled();
    v2Calls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
  });

  test('status request fails: all off, November renders, only the status call is made', async () => {
    useAwStatus.mockImplementation(jest.requireActual('../hooks/useAwStatus').default);
    repository.status.mockRejectedValue({ response: { status: 404 } });
    await renderList();
    expect(repository.status).toHaveBeenCalledTimes(1);
    expect(mockLegacyList).toHaveBeenCalledTimes(1);
    [repository.listTechnician, repository.getTechnician, repository.quoteContext, repository.submit, repository.custody].forEach((fn) => expect(fn).not.toHaveBeenCalled());
  });
});

test('an unpriced pricing_pending row shows awaiting-price text, not 0.00; empty list says so; no double h1; back link', async () => {
  useAwStatus.mockReturnValue({ ...ALL_OFF, awHttp: true, awWrites: true });
  repository.custody.mockRejectedValue(new Error('x'));
  repository.listTechnician.mockResolvedValue({ items: [{ id: 5, requestNumber: 'AWR-2026-000005', status: 'pricing_pending', grossTotal: '0.00', nextAction: 'await_decision' }], nextCursor: null });
  await renderList();
  expect(container.textContent).toContain('بانتظار التسعير');
  expect(container.textContent).not.toContain('0.00 ر.س');
  expect(container.querySelectorAll('h1')).toHaveLength(1);
  expect([...container.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/technician')).toBe(true);
});

test('empty v2 list shows the empty state; load more is disabled while loading and hidden without a cursor', async () => {
  useAwStatus.mockReturnValue({ ...ALL_OFF, awHttp: true, awWrites: true });
  repository.custody.mockRejectedValue(new Error('x'));
  repository.listTechnician.mockResolvedValue({ items: [], nextCursor: null });
  await renderList();
  expect(container.querySelector('[data-empty]')).not.toBeNull();
  expect(container.querySelector('[data-action="load-more"]')).toBeNull();
  repository.listTechnician.mockReset();
  let release;
  repository.listTechnician.mockResolvedValueOnce({ items: [{ id: 1, requestNumber: 'A1', status: 'closed', grossTotal: '1.00' }], nextCursor: { id: 1 } })
    .mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
  await act(async () => { root.unmount(); }); root = createRoot(container); resetAwStatusCache();
  await renderList();
  const more = () => container.querySelector('[data-action="load-more"]');
  await act(async () => { more().click(); await flush(); });
  expect(more().disabled).toBe(true);
  await act(async () => { more().click(); await flush(); });
  expect(repository.listTechnician).toHaveBeenCalledTimes(2);
  await act(async () => { release({ items: [], nextCursor: null }); await flush(); });
  expect(more()).toBeNull();
});
