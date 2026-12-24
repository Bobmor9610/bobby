import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AccountantWorkspace, { ADDITIONAL_WORK_QUEUE_TABS } from './AccountantWorkspace';
import repository from '../repositories/additionalWorksRepository';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../components/awFinance/AccountantDashboard', () => ({ __esModule: true, default: ({ basePath }) => <div data-testid="dashboard" data-base={basePath} /> }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar' }) }));
let mockRole = 'accountant';
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: mockRole } }) }));
jest.mock('../repositories/additionalWorksRepository', () => ({ __esModule: true, default: {
  listAccounting: jest.fn(), getAccounting: jest.fn(), decide: jest.fn(), void: jest.fn(),
  catalog: jest.fn(), saveCatalog: jest.fn(), photoUrl: jest.fn(), download: jest.fn(), exportAccounting: jest.fn(),
} }));

global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const setValue = (element, value) => act(() => {
  const prototype = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
  element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
const renderPage = async props => { await act(async () => { root.render(<MemoryRouter><AccountantWorkspace {...props} /></MemoryRouter>); await flush(); }); };
const item = { id: 3, requestNumber: 'AW-2026-000003', orderReference: 'SO-41', customerName: 'Customer', city: 'Riyadh', technicianName: 'Team A', status: 'submitted', proposedTotal: 115, collectedAmount: 100 };
beforeEach(() => {
  mockRole = 'accountant';
  jest.clearAllMocks(); repository.listAccounting.mockResolvedValue({ items: [item], nextCursor: null });
  repository.catalog.mockResolvedValue({ catalogVersion: 4, vatRate: 0.15, items: [] });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('the accountant overview is the dashboard and does not fetch the queue', async () => {
  await renderPage();
  expect(container.querySelector('h1').textContent).toBe('المحاسبة');
  expect(container.querySelector('[data-testid="dashboard"]').getAttribute('data-base')).toBe('/accountant');
  expect(repository.listAccounting).not.toHaveBeenCalled();
});

test('the admin read-only overview keeps the plain card linking to the queue', async () => {
  mockRole = 'admin';
  await renderPage({ readOnly: true });
  expect(container.querySelector('[data-testid="dashboard"]')).toBeNull();
  expect(container.querySelector('a[href="/admin/accounting/additional-works"]')).not.toBeNull();
  expect(repository.listAccounting).not.toHaveBeenCalled();
});

test('loads the real queue and exposes all five stored request states', async () => {
  await renderPage({ view: 'additional-works' });
  expect(repository.listAccounting).toHaveBeenCalledWith(expect.objectContaining({ status: 'submitted', limit: 50 }));
  expect(container.textContent).toContain('AW-2026-000003');
  expect(container.textContent).toContain('الطلبات المحمّلة فقط');
  expect(ADDITIONAL_WORK_QUEUE_TABS.map(tab => tab.key)).toEqual(['submitted', 'returned_for_correction', 'approved', 'rejected', 'voided']);
  const tabs = container.querySelectorAll('[aria-label="حالات الطلبات"] [role="tab"]');
  await act(async () => { tabs[4].click(); await flush(); });
  expect(repository.listAccounting).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'voided' }));
});

test('applies date, technician and city filters on the server and paginates with its exact cursor', async () => {
  repository.listAccounting.mockResolvedValueOnce({ items: [item], nextCursor: { submittedAt: '2026-11-11T08:00:00Z', id: 3 } });
  await renderPage({ view: 'additional-works' });
  await act(async () => { Array.from(container.querySelectorAll('button')).find(button => button.textContent.includes('تحميل المزيد')).click(); await flush(); });
  expect(repository.listAccounting).toHaveBeenLastCalledWith(expect.objectContaining({ cursorSubmittedAt: '2026-11-11T08:00:00Z', cursorId: 3 }));
  setValue(container.querySelector('[name="city"]'), 'Makkah');
  setValue(container.querySelector('[name="technicianId"]'), '38');
  setValue(container.querySelector('[name="from"]'), '2026-11-01');
  await act(async () => { container.querySelector('[data-aw-filters]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(repository.listAccounting).toHaveBeenLastCalledWith(expect.objectContaining({ city: 'Makkah', technicianId: '38', from: '2026-11-01' }));
  expect(repository.listAccounting.mock.calls.at(-1)[0].cursorId).toBeUndefined();
});

test('catalog is empty until accounting enters items; it never seeds Android prices', async () => {
  await renderPage({ view: 'additional-works' });
  await act(async () => { Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'قائمة الأسعار').click(); await flush(); });
  expect(repository.catalog).toHaveBeenCalledWith(true);
  expect(repository.saveCatalog).not.toHaveBeenCalled();
  expect(container.textContent).toContain('لا توجد بنود');
});

const decidable = { id: 3, requestNumber: 'AW-2026-000003', status: 'approved', canDecide: true, proposedTotal: 115, approvedTotal: 115, collectedAmount: 100,
  files: [], events: [], lines: [{ id: 7, labelAr: 'بند', quantity: 1, unitAr: 'قطعة', proposedUnitPrice: 115, referenceUnitPrice: 115, priceSource: 'catalog' }] };
const openReview = async () => {
  await act(async () => { Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'مراجعة الطلب').click(); await flush(); });
};

test('admin under /admin/accounting is read-only: no price catalog tab, no decision or void controls, the queue and request stay readable', async () => {
  mockRole = 'admin';
  repository.getAccounting.mockResolvedValue(decidable);
  await renderPage({ view: 'additional-works', readOnly: true });
  expect(Array.from(container.querySelectorAll('button')).some(button => button.textContent === 'قائمة الأسعار')).toBe(false);
  expect(container.textContent).toContain('AW-2026-000003');
  await openReview();
  expect(repository.getAccounting).toHaveBeenCalledWith(3);
  expect(document.body.querySelector('[data-aw-decision]')).not.toBeNull();
  expect(document.body.querySelector('select[name="decisionAction"]')).toBeNull();
  expect(document.body.querySelector('[data-aw-price="7"]')).toBeNull();
  expect(document.body.textContent).toContain('الإيصال المبدئي');
});

test('the accountant keeps the price catalog tab and the decision controls', async () => {
  repository.getAccounting.mockResolvedValue(decidable);
  await renderPage({ view: 'additional-works' });
  expect(Array.from(container.querySelectorAll('button')).some(button => button.textContent === 'قائمة الأسعار')).toBe(true);
  await openReview();
  expect(document.body.querySelector('select[name="decisionAction"]')).not.toBeNull();
  expect(document.body.querySelector('[data-aw-price="7"]')).not.toBeNull();
});
