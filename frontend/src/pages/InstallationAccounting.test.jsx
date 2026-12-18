import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import InstallationAccounting from './InstallationAccounting';
import useAwStatus from '../hooks/useAwStatus';
import repository from '../repositories/installationAccountingRepository';
import { money } from '../components/installationAccounting/shared';
import { byText, change, click, tick } from '../components/installationAccounting/testUi';
import { riyadhToday } from '../utils/riyadhDate';
import copperRepository from '../repositories/copperClaimsRepository';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar' }) }));
let mockRole = 'accountant';
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: mockRole } }) }));
jest.mock('../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../repositories/installationAccountingRepository', () => ({ __esModule: true, default: { summary: jest.fn(), lookups: jest.fn(), exceptions: jest.fn(), exceptionGroups: jest.fn(), priceRules: jest.fn(),
  claims: jest.fn(), settlements: jest.fn(), settlement: jest.fn(), bankImports: jest.fn(), bankReceipts: jest.fn() } }));
jest.mock('../repositories/copperClaimsRepository', () => ({ __esModule: true, default: { claims: jest.fn(), claim: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const ON = { loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true, installationHttp: true, isSystemOwner: false };
const SUMMARY = { from: '2026-12-10', to: '2026-12-16', claimed: '12345.50', collected: '0.00', paid: '10.00', deducted: '0.00', unallocated: '5.00',
  bank: { coveredFrom: '2026-11-01', coveredTo: '2026-12-15', gaps: [{ from: '2026-11-20', to: '2026-11-22' }, { from: '2026-12-01', to: '2026-12-02' }], mismatches: [] },
  oldestExceptionAgeDays: 9 };
let container; let root;
// Each render starts a fresh router, so initialEntries applies.
const render = async (path = '/accountant/installations/claims') => {
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/accountant/installations" element={<InstallationAccounting />} />
      <Route path="/accountant/installations/:section" element={<InstallationAccounting />} />
      <Route path="/admin/accounting/installations/:section" element={<InstallationAccounting />} />
    </Routes>
  </MemoryRouter>));
};
beforeEach(() => {
  jest.clearAllMocks();
  mockRole = 'accountant';
  useAwStatus.mockReturnValue(ON);
  repository.summary.mockResolvedValue(SUMMARY);
  repository.lookups.mockResolvedValue({ accounts: [], contractors: [], bankProfiles: [] });
  repository.exceptions.mockResolvedValue({ today: '2026-12-16', categories: [{ kind: 'blocked_accruals', count: 1, oldestDate: null, ageDays: null }] });
  repository.priceRules.mockResolvedValue({ items: [], nextCursor: null });
  repository.claims.mockResolvedValue([]);
  repository.settlements.mockResolvedValue({ settlements: [], contractors: [], suggestedDeductions: 0 });
  repository.bankImports.mockResolvedValue([]);
  repository.bankReceipts.mockResolvedValue([]);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('flag off: says not enabled and calls no API', async () => {
  useAwStatus.mockReturnValue({ ...ON, installationHttp: false });
  await render();
  expect(container.textContent).toContain('هذه الشاشة غير مفعّلة بعد.');
  expect(repository.summary).not.toHaveBeenCalled();
  expect(repository.lookups).not.toHaveBeenCalled();
});

test('admin sees the read-only badge and links under /admin/accounting/installations; accountant does not', async () => {
  await render();
  expect(container.querySelector('.aw2-badge')).toBeNull();
  expect(container.querySelector('nav a').getAttribute('href')).toBe('/accountant/installations/exceptions');
  mockRole = 'admin';
  await render('/admin/accounting/installations/claims');
  expect(container.querySelector('.aw2-badge').textContent).toBe('عرض فقط');
  expect(container.querySelector('nav a').getAttribute('href')).toBe('/admin/accounting/installations/exceptions');
});

test('the summary bar shows coverage, gaps and the oldest age with Arabic digits', async () => {
  await render();
  expect(repository.summary).toHaveBeenCalledTimes(1);
  const text = (id) => container.querySelector(`[data-testid="${id}"]`).textContent;
  expect(text('sum-coverage')).toBe('2026-11-01 — 2026-12-15');
  expect(text('sum-gaps')).toBe('٢');
  expect(text('sum-oldest')).toBe('٩');
  expect(text('sum-claimed')).toBe('١٢٬٣٤٥٫٥٠');
  expect(container.querySelectorAll('[data-testid="sum-gap-list"] li')).toHaveLength(2);
});

test('an unknown section falls back to exceptions; a known one is shown', async () => {
  await render('/accountant/installations/nonsense');
  expect(container.querySelector('[data-testid="section-exceptions"]')).not.toBeNull();
  await render('/accountant/installations/settlements');
  expect(container.querySelector('[data-testid="section-settlements"]')).not.toBeNull();
  await render('/accountant/installations');
  expect(container.querySelector('[data-testid="section-exceptions"]')).not.toBeNull();
});

test('exceptions and rules render their sections with one lookups call; admin opens groups read-only', async () => {
  await render('/accountant/installations/exceptions');
  expect(container.querySelector('[data-testid="exc-card-blocked_accruals"] button')).not.toBeNull();
  await render('/accountant/installations/rules');
  expect(container.querySelector('[data-testid="section-rules"]')).not.toBeNull();
  expect(repository.lookups).toHaveBeenCalledTimes(2); // once per render() (a fresh mount), not once per section component
  mockRole = 'admin';
  await render('/admin/accounting/installations/exceptions');
  expect(container.querySelector('[data-testid="exc-card-blocked_accruals"] button')).not.toBeNull();
  await render('/admin/accounting/installations/rules');
  expect(container.querySelector('[data-testid="section-rules"] button')).toBeNull();
});

test('claims and collections render their sections; admin sees the collections without the import form', async () => {
  await render('/accountant/installations/claims');
  expect(container.querySelector('[data-testid="section-claims"]')).not.toBeNull();
  await render('/accountant/installations/collections');
  expect(container.querySelector('[data-testid="bank-import"]')).not.toBeNull();
  mockRole = 'admin';
  await render('/admin/accounting/installations/collections');
  expect(container.querySelector('[data-testid="section-collections"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="bank-import"]')).toBeNull();
});

test('a failed summary shows an Arabic error and the section still renders', async () => {
  repository.summary.mockRejectedValue(new Error('x'));
  await render();
  expect(container.querySelector('[role="alert"]').textContent).toContain('تعذّر تحميل الملخص');
  expect(container.querySelector('[data-testid="section-claims"]')).not.toBeNull();
});

test('money formats two-decimal strings without Number arithmetic', () => {
  expect(money('1234567.5', 'en')).toBe('1,234,567.50');
  expect(money('-0.00', 'en')).toBe('0.00');
  expect(money('-12.30', 'ar')).toBe('-١٢٫٣٠');
  expect(money('99999999999999999999.99', 'en')).toBe('99,999,999,999,999,999,999.99');
  expect(money(null)).toBe('—');
  expect(money('abc')).toBe('—');
});

test('accountant with financeWrites off sees no write control and the writes-off notice; the admin badge is unchanged', async () => {
  useAwStatus.mockReturnValue({ ...ON, financeWrites: false });
  await render('/accountant/installations/rules');
  expect(byText(container, 'button', 'قاعدة جديدة')).toBeUndefined();
  expect(container.textContent).toContain('الحفظ غير مفعّل حاليًا.');
  expect(container.querySelector('.aw2-badge')).toBeNull();
  useAwStatus.mockReturnValue(ON);
  await render('/accountant/installations/rules');
  expect(byText(container, 'button', 'قاعدة جديدة')).toBeDefined();
  expect(container.textContent).not.toContain('الحفظ غير مفعّل حاليًا.');
});

test('the summary defaults to the last 7 days and the chooser reloads it', async () => {
  await render();
  const today = riyadhToday();
  expect(repository.summary).toHaveBeenLastCalledWith({ from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), to: today });
  const { from } = repository.summary.mock.calls[0][0];
  expect((Date.parse(today) - Date.parse(from)) / 86400000).toBe(6);
  await change(container.querySelector('[name="summaryFrom"]'), '2026-12-01');
  expect(repository.summary).toHaveBeenLastCalledWith({ from: '2026-12-01', to: today });
});

test('copper on: the «النحاس» tab is listed and its section renders', async () => {
  useAwStatus.mockReturnValue({ ...ON, installationCopper: true });
  copperRepository.claims.mockResolvedValue({ items: [], nextCursor: null });
  await render('/accountant/installations/copper');
  const links = [...container.querySelectorAll('nav a')];
  expect(links.map((a) => a.getAttribute('href'))).toContain('/accountant/installations/copper');
  expect(byText(container, 'nav a', 'النحاس').getAttribute('aria-current')).toBe('page');
  expect(container.querySelector('[data-testid="section-copper"]')).not.toBeNull();
  expect(copperRepository.claims).toHaveBeenCalledWith({ status: 'recorded', limit: 50 });
});

test('copper off: no «النحاس» tab, and a copper URL falls back to exceptions', async () => {
  useAwStatus.mockReturnValue({ ...ON, installationCopper: false });
  await render('/accountant/installations/copper');
  expect(byText(container, 'nav a', 'النحاس')).toBeUndefined();
  expect(container.querySelector('[data-testid="section-copper"]')).toBeNull();
  expect(container.querySelector('[data-testid="section-exceptions"]')).not.toBeNull();
  expect(copperRepository.claims).not.toHaveBeenCalled();
});

test('the admin sees the copper claims with no action', async () => {
  mockRole = 'admin';
  useAwStatus.mockReturnValue({ ...ON, installationCopper: true });
  copperRepository.claims.mockResolvedValue({ items: [{ claimId: 3, version: 1, serviceOrderId: 9, orderReference: 'Z-9', contractorTechnicianId: 7,
    contractorName: 'C7', meters: '1.00', receiptAmount: '10.00', status: 'recorded' }], nextCursor: null });
  copperRepository.claim.mockResolvedValue({ claimId: 3, version: 1, serviceOrderId: 9, orderReference: 'Z-9', contractorTechnicianId: 7,
    contractorName: 'C7', meters: '1.00', receiptAmount: '10.00', status: 'recorded', events: [] });
  await render('/admin/accounting/installations/copper');
  await click(container.querySelector('[data-testid="copper-row-3"] button[data-action="open"]'));
  await tick();
  expect(container.querySelector('[data-testid="copper-claim"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="copper-actions"]')).toBeNull();
});

test('an accountant with finance writes off sees the copper claims with no action', async () => {
  useAwStatus.mockReturnValue({ ...ON, installationCopper: true, financeWrites: false });
  const claim = { claimId: 3, version: 1, serviceOrderId: 9, orderReference: 'Z-9', contractorTechnicianId: 7, contractorName: 'C7',
    meters: '1.00', receiptAmount: '10.00', status: 'recorded' };
  copperRepository.claims.mockResolvedValue({ items: [claim], nextCursor: null });
  copperRepository.claim.mockResolvedValue({ ...claim, events: [] });
  await render('/accountant/installations/copper');
  expect(container.textContent).toContain('الحفظ غير مفعّل حاليًا.');
  await click(container.querySelector('[data-testid="copper-row-3"] button[data-action="open"]'));
  await tick();
  expect(container.querySelector('[data-testid="copper-claim"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="copper-actions"]')).toBeNull();
});

describe('settlement confirm for the admin', () => {
  const OVERVIEW = { settlements: [{ settlementId: 21, contractorTechnicianId: 7, status: 'reserved', number: 'ST-21', periodStart: '2026-12-01', periodEnd: '2026-12-07', netTotal: '9.00', version: 5 }],
    suggestedDeductions: 0, contractors: [{ contractorTechnicianId: 7, cycle: 'weekly', awaitingCount: 0, readyCount: 0 }] };
  const FILE = { settlementId: 21, contractorTechnicianId: 7, status: 'reserved', number: 'ST-21', periodStart: '2026-12-01', periodEnd: '2026-12-07', periodOpen: false,
    lineCount: 0, payTotal: '0.00', deductionTotal: '0.00', netTotal: '0.00', version: 5, lines: [], deductions: [], transferCandidates: [] };
  const open = async () => {
    repository.settlements.mockResolvedValue(OVERVIEW);
    repository.settlement.mockResolvedValue(FILE);
    await render('/admin/accounting/installations/settlements');
    await click(container.querySelector('[data-testid="settlement-row-7"] [data-testid="open-files"] button'));
    await tick();
  };
  test('the system owner sees only the confirm action', async () => {
    mockRole = 'admin';
    useAwStatus.mockReturnValue({ ...ON, isSystemOwner: true });
    await open();
    expect(container.querySelector('[data-action="confirm"]')).not.toBeNull();
    expect(container.querySelector('[data-action="cancel"]')).toBeNull();
  });
  test('a non-owner admin, or the owner with finance writes off, sees none', async () => {
    mockRole = 'admin';
    useAwStatus.mockReturnValue({ ...ON, isSystemOwner: false });
    await open();
    expect(container.querySelector('[data-action="confirm"]')).toBeNull();
    useAwStatus.mockReturnValue({ ...ON, isSystemOwner: true, financeWrites: false });
    await open();
    expect(container.querySelector('[data-action="confirm"]')).toBeNull();
  });
});
