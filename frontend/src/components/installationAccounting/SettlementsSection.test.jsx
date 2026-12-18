import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/installationAccountingRepository';
import SettlementsSection from './SettlementsSection';
import { byText, change, click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: {
  settlements: jest.fn(), settlementCycle: jest.fn(), settlement: jest.fn(), contractorPay: jest.fn(), accrualReleasePay: jest.fn(),
  settlementReserve: jest.fn(), settlementConfirm: jest.fn(), settlementCancel: jest.fn(),
  deductionCreate: jest.fn(), deductionDecision: jest.fn(), deductionAdjust: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const OVERVIEW = {
  settlements: [
    { settlementId: 21, contractorTechnicianId: 7, status: 'draft', number: 'ST-21', periodStart: '2026-12-01', periodEnd: '2026-12-07', netTotal: '900.00', version: 2 },
    { settlementId: 22, contractorTechnicianId: 7, status: 'reserved', number: 'ST-22', periodStart: '2026-11-24', periodEnd: '2026-11-30', netTotal: '400.00', version: 5 },
  ],
  suggestedDeductions: 3,
  contractors: [
    { contractorTechnicianId: 7, cycle: 'weekly', awaitingCount: 4, readyCount: 6, copperReadyCount: 2, copperReadyTotal: '120.50' },
    { contractorTechnicianId: 8, cycle: 'monthly', awaitingCount: 0, readyCount: 1 },
  ],
};
const PAY = { contractorTechnicianId: 7, cycle: 'weekly', pay: [
  { accrualId: 101, serviceOrderId: 5, workType: 'Installation', executionDate: '2026-12-02', amount: '300.00', status: 'awaiting_collection', collection: 'open' },
  { accrualId: 102, serviceOrderId: 6, workType: 'Delivery', executionDate: '2026-12-03', amount: '100.00', status: 'ready', collection: 'collected' }],
  deductions: [], awReceivables: [],
  copper: [
    { claimId: 61, serviceOrderId: 5, orderReference: 'SO-1', zamilRequestNumber: 'ZR-501', amount: '75.25', finalizedAt: '2026-12-05T10:00:00Z', settlementId: null, status: 'ready' },
    { claimId: 62, serviceOrderId: 6, orderReference: '', zamilRequestNumber: 'ZR-502', amount: '45.25', finalizedAt: '2026-12-06T10:00:00Z', settlementId: 22, status: 'reserved' }] };
const lookups = { accountName: (id) => `A${id}`, contractorName: (id) => `C${id}`, accounts: [], contractors: [{ id: 7, name: 'C7' }, { id: 8, name: 'C8' }], bankProfiles: [] };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.settlements.mockResolvedValue(OVERVIEW);
  repository.contractorPay.mockResolvedValue(PAY);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => { await act(async () => root.render(<SettlementsSection lang="ar" lookups={lookups} {...props} />)); await tick(); };
const rowOf = (id) => container.querySelector(`[data-testid="settlement-row-${id}"]`);

test('one row per contractor with the cycle select, awaiting and ready counts, and open drafts and reservations', async () => {
  await show();
  expect(container.querySelectorAll('[data-testid^="settlement-row-"]')).toHaveLength(2);
  const a = rowOf(7);
  expect(a.textContent).toContain('C7');
  expect(a.querySelector('select[name="cycle"]').value).toBe('weekly');
  expect(a.querySelector('[data-testid="awaiting"]').textContent).toBe('٤');
  expect(a.querySelector('[data-testid="ready"]').textContent).toBe('٦');
  const open = a.querySelector('[data-testid="open-files"]').textContent;
  expect(open).toContain('ST-21');
  expect(open).toContain('ST-22');
  expect(rowOf(8).querySelector('[data-testid="open-files"]').textContent).toBe('—');
});

test('changing the cycle calls settlementCycle with the contractor id', async () => {
  repository.settlementCycle.mockResolvedValue({});
  await show();
  await change(rowOf(7).querySelector('select[name="cycle"]'), 'monthly');
  expect(repository.settlementCycle).toHaveBeenCalledWith(7, { cycle: 'monthly' }, 'k-1');
  expect(repository.settlements).toHaveBeenCalledTimes(2);
});

test('the suggested-deductions badge opens the deductions panel', async () => {
  repository.contractorPay.mockResolvedValue({ ...PAY, deductions: [] });
  await show();
  const badge = container.querySelector('[data-testid="suggested-badge"]');
  expect(badge.textContent).toContain('٣');
  await click(badge);
  await tick();
  expect(container.querySelector('[data-testid="deductions-panel"]')).not.toBeNull();
});

test('the pay tab lists each accrual status and release needs a reason on awaiting_collection only', async () => {
  repository.accrualReleasePay.mockResolvedValue({});
  await show();
  await click(rowOf(7).querySelector('[data-action="open-pay"]'));
  await tick();
  expect(repository.contractorPay).toHaveBeenCalledWith(7, { limit: 100 });
  const r1 = container.querySelector('[data-testid="pay-row-101"]');
  const r2 = container.querySelector('[data-testid="pay-row-102"]');
  expect(r1.textContent).toContain('بانتظار التحصيل');
  expect(r2.textContent).toContain('جاهز');
  expect(r2.querySelector('[data-action="release"]')).toBeNull();
  await click(r1.querySelector('[data-action="release"]'));
  const submit = container.querySelector('[data-action="release-submit"]');
  expect(submit.disabled).toBe(true);
  await change(container.querySelector('textarea[name="reason"]'), 'ab');
  expect(submit.disabled).toBe(true);
  await change(container.querySelector('textarea[name="reason"]'), 'اتفاق مع العميل');
  await click(submit);
  expect(repository.accrualReleasePay).toHaveBeenCalledWith(101, { reason: 'اتفاق مع العميل' }, 'k-1');
});

test('admin: cycle is text and there are no write buttons, including release', async () => {
  await show({ readOnly: true });
  expect(container.querySelector('select')).toBeNull();
  await click(rowOf(7).querySelector('[data-action="open-pay"]'));
  await tick();
  expect(container.querySelector('[data-action="release"]')).toBeNull();
  expect(rowOf(7)).toBeNull();
});

test('a 409 on the cycle change shows the same conflict text as every other section', async () => {
  repository.settlementCycle.mockRejectedValue({ response: { status: 409, data: { code: 'INST_VERSION_CONFLICT' } } });
  await show();
  await change(rowOf(7).querySelector('select[name="cycle"]'), 'monthly');
  expect(container.querySelector('[role="alert"]').textContent).toContain('تغيّرت البيانات وأُعيد تحميلها');
});

test('the pay tab pages with the last accrualId as the cursor, so later rows are reachable', async () => {
  const page = (from) => Array.from({ length: 100 }, (_, i) => ({ accrualId: from + i, serviceOrderId: 5, workType: 'Installation', executionDate: '2026-12-02', amount: '10.00', status: 'ready' }));
  repository.contractorPay.mockResolvedValueOnce({ ...PAY, pay: page(1) }).mockResolvedValueOnce({ ...PAY, pay: [{ accrualId: 101, serviceOrderId: 9, workType: 'Delivery', executionDate: '2026-12-09', amount: '5.00', status: 'awaiting_collection' }] });
  await show();
  await click(rowOf(7).querySelector('[data-action="open-pay"]'));
  await tick();
  expect(container.querySelectorAll('[data-testid^="pay-row-"]')).toHaveLength(100);
  await click(byText(container, 'button', 'تحميل المزيد'));
  expect(repository.contractorPay).toHaveBeenLastCalledWith(7, { limit: 100, cursor: 100 });
  expect(container.querySelectorAll('[data-testid^="pay-row-"]')).toHaveLength(101);
  expect(container.querySelector('[data-testid="pay-row-101"] [data-action="release"]')).not.toBeNull();
  expect(byText(container, 'button', 'تحميل المزيد')).toBeUndefined();
});

test('the ready column shows the copper ready count next to the pay ready count when the overview has one', async () => {
  await show();
  expect(rowOf(7).querySelector('[data-testid="ready"]').textContent).toBe('٦');
  expect(rowOf(7).querySelector('[data-testid="copper-ready"]').textContent).toBe('نحاس: ٢ · ١٢٠٫٥٠');
  expect(rowOf(8).querySelector('[data-testid="copper-ready"]')).toBeNull();
  expect(rowOf(8).querySelector('[data-testid="ready"]').textContent).toBe('١');
});

test('the pay tab lists copper reimbursements: order or Zamil number, amount, and ready or reserved in a settlement', async () => {
  await show();
  await click(rowOf(7).querySelector('[data-action="open-pay"]'));
  await tick();
  const table = container.querySelector('[data-testid="copper-pay"]');
  expect(table.querySelector('caption').textContent).toBe('تعويضات النحاس');
  const c1 = container.querySelector('[data-testid="copper-row-61"]').textContent;
  expect(c1).toContain('SO-1');
  expect(c1).toContain('ZR-501');
  expect(c1).toContain('٧٥٫٢٥');
  expect(c1).toContain('جاهز للتسوية');
  const c2 = container.querySelector('[data-testid="copper-row-62"]').textContent;
  expect(c2).toContain('#٦');
  expect(c2).toContain('ZR-502');
  expect(c2).toContain('محجوز في تسوية #٢٢');
});

test('the pay tab shows no copper table when the contractor has no copper reimbursement', async () => {
  repository.contractorPay.mockResolvedValue({ ...PAY, copper: [] });
  await show();
  await click(rowOf(7).querySelector('[data-action="open-pay"]'));
  await tick();
  expect(container.querySelector('[data-testid="copper-pay"]')).toBeNull();
});
