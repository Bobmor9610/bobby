import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/installationAccountingRepository';
import DeductionsPanel from './DeductionsPanel';
import { change, click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: {
  contractorPay: jest.fn(), deductionCreate: jest.fn(), deductionDecision: jest.fn(), deductionAdjust: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const PAY = { contractorTechnicianId: 7, cycle: 'weekly', pay: [], awReceivables: [{ receivableId: 4, requestId: 8, remaining: '20.00' }], deductions: [
  { deductionId: 9, kind: 'manual', status: 'suggested', serviceOrderId: 5, amount: '40.00', open: '40.00', reason: 'تأخير', reference: 'R1', version: 3 },
  { deductionId: 10, kind: 'manual', status: 'approved', serviceOrderId: null, amount: '60.00', open: '25.00', reason: 'تلف', reference: '', version: 1 }] };
const lookups = { accountName: (id) => `A${id}`, contractorName: (id) => `C${id}`, accounts: [], contractors: [{ id: 7, name: 'C7' }, { id: 8, name: 'C8' }], bankProfiles: [] };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.contractorPay.mockResolvedValue(PAY);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => { await act(async () => root.render(<DeductionsPanel lang="ar" lookups={lookups} contractorId={7} onBack={() => {}} {...props} />)); await tick(); };
const q = (s) => container.querySelector(s);

test('lists the open deductions of the contractor with status, amount, open balance and reason', async () => {
  await show();
  expect(repository.contractorPay).toHaveBeenCalledWith(7);
  const row = q('[data-testid="deduction-9"]');
  expect(row.textContent).toContain('مقترح');
  expect(row.textContent).toContain('40.00');
  expect(row.textContent).toContain('تأخير');
  expect(q('[data-testid="deduction-10"]').textContent).toContain('25.00');
});

test('records a deduction with contractor, optional order id, amount, reason and reference', async () => {
  repository.deductionCreate.mockResolvedValue({});
  await show();
  const submit = q('[data-action="create-submit"]');
  expect(submit.disabled).toBe(true);
  await change(q('select[name="contractor"]'), '8');
  await change(q('input[name="serviceOrderId"]'), '55');
  await change(q('input[name="amount"]'), '12.50');
  await change(q('textarea[name="reason"]'), 'تلف أثاث');
  await change(q('input[name="reference"]'), 'INC-1');
  await click(submit);
  expect(repository.deductionCreate).toHaveBeenCalledWith({ contractorTechnicianId: 8, serviceOrderId: 55, amount: '12.50', reason: 'تلف أثاث', reference: 'INC-1' }, 'k-1');
});

test('the order id is optional', async () => {
  repository.deductionCreate.mockResolvedValue({});
  await show();
  await change(q('input[name="amount"]'), '5');
  await change(q('textarea[name="reason"]'), 'سبب');
  await click(q('[data-action="create-submit"]'));
  expect(repository.deductionCreate).toHaveBeenCalledWith({ contractorTechnicianId: 7, serviceOrderId: undefined, amount: '5.00', reason: 'سبب', reference: '' }, 'k-1');
});

test('approving a suggested deduction sends the decision with its version', async () => {
  repository.deductionDecision.mockResolvedValue({});
  await show();
  await click(q('[data-testid="deduction-9"] [data-action="approve"]'));
  expect(repository.deductionDecision).toHaveBeenCalledWith(9, { expectedVersion: 3, decision: 'approve', note: '' }, 'k-1');
});

test('dismissing needs a note of at least three characters', async () => {
  repository.deductionDecision.mockResolvedValue({});
  await show();
  await click(q('[data-testid="deduction-9"] [data-action="dismiss"]'));
  const submit = q('[data-action="dismiss-submit"]');
  expect(submit.disabled).toBe(true);
  await change(q('textarea[name="note"]'), 'ab');
  expect(submit.disabled).toBe(true);
  await change(q('textarea[name="note"]'), 'مكرر');
  await click(submit);
  expect(repository.deductionDecision).toHaveBeenCalledWith(9, { expectedVersion: 3, decision: 'dismiss', note: 'مكرر' }, 'k-1');
});

test('adjusting takes a positive reduction amount, normalised to two decimals, and a reason', async () => {
  repository.deductionAdjust.mockResolvedValue({});
  await show();
  await click(q('[data-testid="deduction-10"] [data-action="adjust"]'));
  const submit = q('[data-action="adjust-submit"]');
  await change(q('input[name="adjustAmount"]'), '-5.50');
  expect(submit.disabled).toBe(true);
  await change(q('input[name="adjustAmount"]'), '5.5');
  expect(submit.disabled).toBe(true);
  await change(q('textarea[name="reason"]'), 'تخفيض');
  await click(submit);
  expect(repository.deductionAdjust).toHaveBeenCalledWith(10, { amount: '5.50', reason: 'تخفيض' }, 'k-1');
});

test('admin: lists the deductions and shows no form or action', async () => {
  await show({ readOnly: true });
  expect(q('[data-testid="deduction-9"]')).not.toBeNull();
  expect(q('form')).toBeNull();
  expect(container.querySelectorAll('button[data-action]')).toHaveLength(0);
});
