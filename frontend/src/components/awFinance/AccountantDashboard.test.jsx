import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AccountantDashboard, { fromCents, toCents } from './AccountantDashboard';
import finance from '../../repositories/financeRepository';
import daftra from '../../repositories/daftraClientsRepository';
import awV2 from '../../repositories/awV2Repository';
import installation from '../../repositories/installationAccountingRepository';
import useAwStatus from '../../hooks/useAwStatus';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { customers: jest.fn(), report: jest.fn() } }));
jest.mock('../../repositories/daftraClientsRepository', () => ({ __esModule: true, default: { status: jest.fn() } }));
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, default: { counts: jest.fn() } }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: {
  exceptionGroups: jest.fn(), summary: jest.fn(), claims: jest.fn(), bankReceipts: jest.fn(), settlements: jest.fn() } }));
jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
let container; let root;
const tile = (id) => container.querySelector(`[data-tile="${id}"]`);
const tone = (id) => tile(id).getAttribute('data-tone');
const stat = (key) => container.querySelector(`[data-stat="${key}"]`)?.textContent;
const render = async () => act(async () => {
  root.render(<MemoryRouter><AccountantDashboard lang="ar" basePath="/accountant" /></MemoryRouter>); await flush();
});
const ON = { loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true, daftraSync: true, installationHttp: true };

beforeEach(() => {
  jest.clearAllMocks();
  useAwStatus.mockReturnValue(ON);
  awV2.counts.mockResolvedValue({ pricing: 2, execution_review: 1, awaiting_external_invoice: 0, ready_to_close: 3 });
  finance.report.mockImplementation((name) => Promise.resolve(name === 'invariants' ? { ok: true }
    : { unverifiedReceipts: { count: 0, items: [] }, payablesReady: { count: 4, total: '10.00', items: [] }, generatedAt: '2026-12-24' }));
  finance.customers.mockResolvedValue({ items: [{ id: 1, kind: 'company', identityState: 'incomplete' }, { id: 2, kind: 'individual' }] });
  daftra.status.mockResolvedValue({ configured: true, counts: { needsReview: 1, suggested: 0, conflict: 0 }, lastCompleteAt: '2026-12-24T01:00:00Z' });
  installation.exceptionGroups.mockResolvedValue([
    { side: 'claim', reason: 'ENTITY_UNMAPPED', count: 124 }, { side: 'pay', reason: 'PRICE_MISSING', count: 124 },
    { side: 'pay', reason: 'QUANTITY_INVALID', count: 2 }]);
  installation.summary.mockResolvedValue({ from: '2026-12-18', to: '2026-12-24', claimed: '0.00', collected: '0.00', paid: '0.00',
    bank: { coveredFrom: null, coveredTo: null, gaps: [], mismatches: [] }, oldestExceptionAgeDays: 9 });
  installation.claims.mockResolvedValue([
    { customerAccountId: 1, openDraft: { statementId: 5 }, unbilled: { count: 3, netTotal: '100.10' }, corrections: [] },
    { customerAccountId: 2, openDraft: null, unbilled: { count: 1, netTotal: '0.95' }, corrections: [{ statementId: 6 }] }]);
  installation.bankReceipts.mockResolvedValue([{ bankTransactionId: 1, available: '50.50' }, { bankTransactionId: 2, available: '0.50' }]);
  installation.settlements.mockResolvedValue({ contractors: [{ contractorTechnicianId: 7, readyCount: 2, awaitingCount: 5 }], settlements: [], suggestedDeductions: 0 });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('money sums are exact in halalas', () => {
  expect(toCents('100.10') + toCents('0.95')).toBe(10105);
  expect(fromCents(10105)).toBe('101.05');
  expect(fromCents(-5)).toBe('-0.05');
  expect(toCents('bad')).toBe(0);
});

test('every tile reads its endpoint and shows its figures and state', async () => {
  await render();
  expect(installation.bankReceipts).toHaveBeenCalledWith({ limit: 100 });
  expect(tone('aw')).toBe('warn');
  expect(stat('aw-pricing')).toBe('2');
  expect(stat('aw-close')).toBe('3');
  expect(tone('blocked')).toBe('warn');
  expect(stat('blocked-all')).toBe('250');
  expect(stat('blocked-unmapped')).toBe('124');
  expect(stat('blocked-price')).toBe('124');
  expect(stat('blocked-other')).toBe('2');
  expect(stat('claims-drafts')).toBe('1');
  expect(stat('claims-unbilled')).toBe('4');
  expect(stat('claims-corrections')).toBe('1');
  expect(stat('receipts-count')).toBe('2');
  expect(stat('settle-ready')).toBe('2');
  expect(stat('settle-awaiting')).toBe('5');
  expect(tone('period')).toBe('info');
  expect(stat('period-oldest')).toBe('9');
  expect(tone('daftra')).toBe('warn');
  expect(stat('daftra-review')).toBe('1');
  expect(tone('integrity')).toBe('warn');
  expect(stat('integrity-recon')).toBe('4');
  expect(tone('setup')).toBe('warn');
  expect(stat('setup-done')).toBe('0 / 3');
  expect(stat('setup-identity')).toBe('1');
  expect(tile('blocked').querySelector('a').getAttribute('href')).toBe('/accountant/installations/exceptions');
  expect(tile('aw').querySelector('a').getAttribute('href')).toBe('/accountant/requests');
  expect(tile('legacy-aw').querySelector('a').getAttribute('href')).toBe('/accountant/additional-works');
});

test('a failed read marks only its own tile unknown', async () => {
  installation.claims.mockRejectedValue(new Error('down'));
  await render();
  expect(tone('claims')).toBe('unknown');
  expect(stat('claims-drafts')).toBeUndefined();
  expect(tone('blocked')).toBe('warn');
  expect(tone('aw')).toBe('warn');
});

test('a failing integrity check is a defect', async () => {
  finance.report.mockImplementation((name) => Promise.resolve(name === 'invariants' ? { ok: false, custodyNegative: [3] } : {}));
  await render();
  expect(tone('integrity')).toBe('bad');
  expect(stat('integrity-checks')).toContain('1');
});

test('switched-off areas are not read and say so', async () => {
  useAwStatus.mockReturnValue({ ...ON, installationHttp: false, daftraSync: false });
  await render();
  expect(installation.exceptionGroups).not.toHaveBeenCalled();
  expect(installation.summary).not.toHaveBeenCalled();
  expect(installation.claims).not.toHaveBeenCalled();
  expect(installation.bankReceipts).not.toHaveBeenCalled();
  expect(installation.settlements).not.toHaveBeenCalled();
  expect(daftra.status).not.toHaveBeenCalled();
  ['blocked', 'claims', 'receipts', 'settlements', 'period', 'daftra'].forEach((id) => {
    expect(tone(id)).toBe('off');
    expect(tile(id).querySelector('a')).toBeNull();
  });
  expect(tone('aw')).toBe('warn');
  expect(stat('setup-done')).toBe('0 / 1');
});

test('nothing waiting reads as ok', async () => {
  awV2.counts.mockResolvedValue({});
  installation.exceptionGroups.mockResolvedValue([]);
  installation.claims.mockResolvedValue([]);
  installation.bankReceipts.mockResolvedValue([]);
  installation.settlements.mockResolvedValue({ contractors: [], settlements: [], suggestedDeductions: 0 });
  daftra.status.mockResolvedValue({ configured: true, counts: {} });
  finance.customers.mockResolvedValue({ items: [{ id: 1, kind: 'company', identityState: 'approved' }] });
  finance.report.mockImplementation((name) => Promise.resolve(name === 'invariants' ? { ok: true } : {}));
  await render();
  ['aw', 'blocked', 'claims', 'receipts', 'settlements', 'daftra', 'integrity', 'setup'].forEach((id) => expect(tone(id)).toBe('ok'));
  expect(stat('setup-done')).toBe('3 / 3');
});

test('a full receipts page shows 100+ and refresh reads again', async () => {
  installation.bankReceipts.mockResolvedValue(Array.from({ length: 100 }, (_, i) => ({ bankTransactionId: i + 1, available: '1.00' })));
  await render();
  expect(stat('receipts-count')).toBe('100+');
  await act(async () => { container.querySelector('[data-action="refresh"]').click(); await flush(); });
  expect(installation.bankReceipts).toHaveBeenCalledTimes(2);
  expect(awV2.counts).toHaveBeenCalledTimes(2);
});
