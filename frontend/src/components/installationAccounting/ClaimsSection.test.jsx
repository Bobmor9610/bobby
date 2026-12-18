import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/installationAccountingRepository';
import ClaimsSection from './ClaimsSection';
import { change, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: {
  claims: jest.fn(), claimCycle: jest.fn(), claim: jest.fn(), claimCollection: jest.fn(), claimIssue: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const OVERVIEW = [
  { customerAccountId: 4, cycle: 'weekly', openDraft: { statementId: 11, periodStart: '2026-12-01', periodEnd: '2026-12-07', version: 3 },
    unbilled: { count: 5, netTotal: '1500.00', oldestExecutionDate: '2026-11-20' }, corrections: [{ statementId: 9, number: 'CL-9', lineCount: 2, grossTotal: '115.00' }] },
  { customerAccountId: 5, cycle: 'monthly', openDraft: null, unbilled: { count: 0, netTotal: '0.00', oldestExecutionDate: null }, corrections: [] },
];
const lookups = { accountName: (id) => `A${id}`, contractorName: (id) => `C${id}`, accounts: [], contractors: [], bankProfiles: [] };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.claims.mockResolvedValue(OVERVIEW);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => { await act(async () => root.render(<ClaimsSection lang="ar" lookups={lookups} {...props} />)); await tick(); };
const rowOf = (id) => container.querySelector(`[data-testid="claim-row-${id}"]`);

test('one row per account with its name, cycle, open draft, unbilled total with the oldest date, and corrections', async () => {
  await show();
  expect(container.querySelectorAll('[data-testid^="claim-row-"]')).toHaveLength(2);
  const a = rowOf(4);
  expect(a.textContent).toContain('A4');
  expect(a.querySelector('select[name="cycle"]').value).toBe('weekly');
  expect(a.querySelector('[data-testid="claim-draft"]').textContent).toContain('2026-12-01');
  const unbilled = a.querySelector('[data-testid="claim-unbilled"]').textContent;
  expect(unbilled).toContain('5');
  expect(unbilled).toContain('1,500.00');
  expect(unbilled).toContain('2026-11-20');
  expect(a.querySelector('[data-testid="claim-correction"]').textContent).toContain('CL-9');
  expect(a.querySelector('[data-testid="claim-correction"]').textContent).toContain('115.00');
  expect(rowOf(5).querySelector('[data-testid="claim-draft"]').textContent).toContain('—');
});

test('changing the cycle select calls claimCycle with the account id and the new cycle', async () => {
  repository.claimCycle.mockResolvedValue({});
  await show();
  await change(rowOf(4).querySelector('select[name="cycle"]'), 'monthly');
  expect(repository.claimCycle).toHaveBeenCalledWith(4, { cycle: 'monthly' }, 'k-1');
  expect(repository.claims).toHaveBeenCalledTimes(2);
});

test('admin: sees the cycle as text and no action buttons beyond opening a statement', async () => {
  await show({ readOnly: true });
  expect(container.querySelector('select')).toBeNull();
  expect(rowOf(4).textContent).toContain('أسبوعي');
  expect([...container.querySelectorAll('button')].every((b) => b.getAttribute('data-action') === 'open')).toBe(true);
});
