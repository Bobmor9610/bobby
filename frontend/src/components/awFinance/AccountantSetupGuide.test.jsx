import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AccountantSetupGuide from './AccountantSetupGuide';
import finance from '../../repositories/financeRepository';
import daftra from '../../repositories/daftraClientsRepository';
import installation from '../../repositories/installationAccountingRepository';
import useAwStatus from '../../hooks/useAwStatus';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { customers: jest.fn() } }));
jest.mock('../../repositories/daftraClientsRepository', () => ({ __esModule: true, default: { status: jest.fn() } }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: { exceptionGroups: jest.fn() } }));
jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
let container; let root;
const $ = (s) => container.querySelector(s);
const step = (n) => $(`[data-setup-step="${n}"]`);
const stateOf = (n) => step(n).querySelector('[data-step-state]').getAttribute('data-step-state');
const render = async (props = {}) => act(async () => {
  root.render(<MemoryRouter><AccountantSetupGuide lang="ar" basePath="/accountant" {...props} /></MemoryRouter>); await flush();
});
const ON = { loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true, daftraSync: true, installationHttp: true };
const GROUPS = [
  { side: 'claim', reason: 'ENTITY_UNMAPPED', workType: 'Installation', sourceKey: 'zamil', cityCode: 'jeddah', count: 25 },
  { side: 'claim', reason: 'ENTITY_UNMAPPED', workType: 'Delivery', sourceKey: 'zamil', cityCode: 'riyadh', count: 1 },
  { side: 'pay', reason: 'PRICE_MISSING', workType: 'Installation', sourceKey: 'zamil', cityCode: 'jeddah', count: 25 },
  { side: 'pay', reason: 'QUANTITY_INVALID', workType: 'Installation', sourceKey: 'zamil', cityCode: 'riyadh', count: 2 },
];

beforeEach(() => {
  jest.clearAllMocks();
  useAwStatus.mockReturnValue(ON);
  finance.customers.mockResolvedValue({ items: [
    { id: 1, kind: 'company', legalName: 'شركة الزامل', identityState: 'incomplete' },
    { id: 2, kind: 'company', legalName: 'شركة معتمدة', identityState: 'approved' },
    { id: 3, kind: 'individual', legalName: 'فرد' },
  ], nextCursor: null });
  daftra.status.mockResolvedValue({ counts: { needsReview: 1, suggested: 0, conflict: 0, linked: 1 } });
  installation.exceptionGroups.mockResolvedValue(GROUPS);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('shows the live state of each step from the existing reads', async () => {
  await render();
  expect(stateOf(1)).toBe('todo');
  expect(step(1).textContent).toContain('متبقٍ: 1');
  expect(stateOf(2)).toBe('todo');
  expect($('[data-pending-identity]').textContent).toContain('شركة الزامل');
  expect($('[data-pending-identity]').textContent).not.toContain('شركة معتمدة');
  expect($('[data-unmapped-keys]').textContent).toContain('zamil');
  expect(step(2).textContent).toContain('26 مستحقًا محظورًا');
  expect(stateOf(3)).toBe('todo');
  expect($('[data-price-missing]').textContent).toContain('jeddah');
  expect($('[data-other-blocked]').textContent).toContain('2');
  expect(stateOf(4)).toBe('info');
  expect(step(2).querySelector('a').getAttribute('href')).toBe('/accountant/customers');
  expect(step(3).querySelector('a').getAttribute('href')).toBe('/accountant/installations/rules');
});

test('marks steps done when nothing is left', async () => {
  finance.customers.mockResolvedValue({ items: [{ id: 2, kind: 'company', identityState: 'approved' }] });
  daftra.status.mockResolvedValue({ counts: { needsReview: 0, suggested: 0, conflict: 0 } });
  installation.exceptionGroups.mockResolvedValue([]);
  await render();
  expect([1, 2, 3].map(stateOf)).toEqual(['done', 'done', 'done']);
  expect($('[data-unmapped-keys]')).toBeNull();
});

test('a failed read shows the state as unknown, never as done', async () => {
  daftra.status.mockRejectedValue(new Error('boom'));
  installation.exceptionGroups.mockRejectedValue(new Error('boom'));
  await render();
  expect(stateOf(1)).toBe('unknown');
  expect(stateOf(3)).toBe('unknown');
  expect(stateOf(2)).toBe('todo');
});

test('switched-off areas are not read and say so', async () => {
  useAwStatus.mockReturnValue({ ...ON, daftraSync: false, installationHttp: false });
  await render();
  expect(daftra.status).not.toHaveBeenCalled();
  expect(installation.exceptionGroups).not.toHaveBeenCalled();
  expect(stateOf(1)).toBe('off');
  expect(stateOf(3)).toBe('off');
  expect(step(1).querySelector('a')).toBeNull();
});

test('English labels', async () => {
  await render({ lang: 'en' });
  expect(step(2).textContent).toContain('Approve the billing identity');
  expect(container.querySelector('[data-screen="accountant-setup"]').getAttribute('dir')).toBe('ltr');
});
