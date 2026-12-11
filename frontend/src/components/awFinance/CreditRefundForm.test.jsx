import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CreditRefundForm from './CreditRefundForm';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { creditRefund: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

let container; let root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

const show = (credit) => act(async () => {
  root.render(<CreditRefundForm credit={credit} lang="ar" canWrite guard={{ current: false }} setMessage={() => {}} onDone={() => {}} onRecheck={() => Promise.resolve()} />);
});
const base = { id: 3, reference: 'CO-T3', available: '345.00' };

test.each([
  ['a customer receipt', { ...base, kind: 'bank_transaction', purpose: 'customer_receipt' }],
  ['a credit note', { ...base, kind: 'credit_note' }],
])('the refund button is offered for %s', async (_name, credit) => {
  await show(credit);
  expect(container.querySelector('button[data-action="credit-refund"]').textContent).toBe('رد الرصيد');
});

test.each([
  ['a remittance line', { ...base, kind: 'bank_transaction', purpose: 'contractor_remittance' }],
  ['a line with no purpose', { ...base, kind: 'bank_transaction' }],
  ['an unknown purpose', { ...base, kind: 'bank_transaction', purpose: 'unknown' }],
  ['an unknown kind', { ...base, kind: 'other', purpose: 'customer_receipt' }],
])('no refund button and no form is rendered for %s', async (_name, credit) => {
  await show(credit);
  expect(container.querySelector('button[data-action="credit-refund"]')).toBeNull();
  expect(container.textContent).not.toContain('رد الرصيد');
  expect(container.innerHTML).toBe('');
});
