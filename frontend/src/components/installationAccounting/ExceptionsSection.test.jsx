import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/installationAccountingRepository';
import ExceptionsSection from './ExceptionsSection';
import { byText, click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: {
  exceptions: jest.fn(), exceptionGroups: jest.fn(), accruals: jest.fn(), accrualsApprove: jest.fn(), accrualManualPrice: jest.fn(),
  entitySourceSave: jest.fn(), priceRulePreview: jest.fn(), priceRuleCreate: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const KINDS = ['blocked_accruals', 'suggested_deductions', 'unallocated_receipts', 'unconfirmed_settlements', 'pending_corrections', 'failed_deliveries'];
const BOX = { today: '2026-12-16', categories: KINDS.map((kind, i) => ({ kind, count: i + 1, oldestDate: i === 0 ? '2026-12-11' : null, ageDays: i === 0 ? 5 : null })) };
const GROUPS = [
  { side: 'pay', reason: 'PRICE_MISSING', workType: 'Installation', sourceKey: 'zamil', cityCode: 'RUH', contractorTechnicianId: 7, count: 3, oldestExecutionDate: '2026-12-01' },
  { side: 'claim', reason: 'ENTITY_UNMAPPED', workType: 'Delivery', sourceKey: 'acme', cityCode: null, contractorTechnicianId: null, count: 2, oldestExecutionDate: '2026-12-02' },
];
const lookups = { accounts: [{ id: 4, name: 'شركة أ' }], contractors: [{ id: 7, name: 'مقاول ب' }], accountName: (id) => `A${id}`, contractorName: (id) => `C${id}` };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.exceptions.mockResolvedValue(BOX);
  repository.exceptionGroups.mockResolvedValue(GROUPS);
  repository.accruals.mockResolvedValue({ items: [], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => { await act(async () => root.render(<ExceptionsSection lang="ar" lookups={lookups} {...props} />)); await tick(); };

test('shows six cards, each with its count and its age', async () => {
  await show();
  const cards = container.querySelectorAll('[data-testid^="exc-card-"]');
  expect(cards).toHaveLength(6);
  const blocked = container.querySelector('[data-testid="exc-card-blocked_accruals"]');
  expect(blocked.textContent).toContain('١');
  expect(blocked.textContent).toContain('منذ ٥ يوم');
  expect(container.querySelector('[data-testid="exc-card-failed_deliveries"]').textContent).toContain('٦');
  expect(container.querySelector('[data-testid="exc-card-failed_deliveries"]').textContent).not.toContain('منذ');
});

test('the blocked-accruals card opens the groups; a group opens the accrual list filtered by its scope', async () => {
  await show();
  await click(container.querySelector('[data-testid="exc-card-blocked_accruals"] button'));
  expect(repository.exceptionGroups).toHaveBeenCalledTimes(1);
  const rows = container.querySelectorAll('[data-testid="exc-group"]');
  expect(rows).toHaveLength(2);
  await click(rows[0].querySelector('button'));
  expect(repository.accruals).toHaveBeenLastCalledWith(expect.objectContaining({ side: 'pay', reason: 'PRICE_MISSING', workType: 'Installation',
    sourceKey: 'zamil', cityCode: 'RUH', contractorId: 7, status: 'blocked' }));
  expect(container.querySelector('[data-testid="accrual-list"]')).not.toBeNull();
  // Back to the groups, then open the group without a city: cityCode is sent empty.
  await click(byText(container, 'button', 'رجوع'));
  await click(container.querySelectorAll('[data-testid="exc-group"]')[1].querySelector('button'));
  expect(repository.accruals).toHaveBeenLastCalledWith(expect.objectContaining({ side: 'claim', reason: 'ENTITY_UNMAPPED', cityCode: '' }));
});

test('admin: opens the groups and the accrual list but sees no action button', async () => {
  repository.accruals.mockResolvedValue({ items: [{ accrualId: 1, version: 2, side: 'pay', status: 'blocked', blockReason: 'ENTITY_UNMAPPED', workType: 'Installation',
    sourceKey: 'zamil', cityCode: 'RUH', orderReference: 'O1', executionDate: '2026-12-01', quantity: '1', amount: null }], nextCursor: null });
  await show({ readOnly: true });
  expect(container.querySelectorAll('[data-testid^="exc-card-"]')).toHaveLength(6);
  await click(container.querySelector('[data-testid="exc-card-blocked_accruals"] button'));
  expect(repository.exceptionGroups).toHaveBeenCalledTimes(1);
  await click(container.querySelector('[data-testid="exc-group"] button'));
  expect(container.querySelector('[data-testid="accrual-row-1"]')).not.toBeNull();
  expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['رجوع']);
});
