import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/copperClaimsRepository';
import CopperSection from './CopperSection';
import { click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/copperClaimsRepository', () => ({ __esModule: true, default: {
  claims: jest.fn(), claim: jest.fn(), receiptUrl: jest.fn(), submit: jest.fn(), decision: jest.fn(), finalize: jest.fn(), cancel: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const row = (claimId, extra = {}) => ({ claimId, version: 1, serviceOrderId: 500 + claimId, orderReference: `Z-${claimId}`, contractorTechnicianId: 7,
  contractorName: 'Row name', customerAccountId: 3, meters: '12.50', receiptAmount: '100.00', status: 'recorded', zamilRequestNumber: null,
  approvedAmount: null, outcome: null, reimbursementAmount: null, bearer: null, invoiceId: null, ...extra });
const lookups = { accountName: (id) => `A${id}`, contractorName: (id) => `C${id}`, accounts: [], contractors: [{ id: 7, name: 'C7' }], bankProfiles: [] };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.claims.mockResolvedValue({ items: [row(1)], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => { await act(async () => root.render(<CopperSection lang="ar" lookups={lookups} {...props} />)); await tick(); };
const tab = (t) => container.querySelector(`button[data-tab="${t}"]`);

test('the new tab lists recorded claims with order, contractor (lookups), metres, receipt, Zamil number and approved amount', async () => {
  repository.claims.mockResolvedValue({ items: [row(1), row(2, { contractorTechnicianId: 9, zamilRequestNumber: 'ZR-9', approvedAmount: '80.00' })], nextCursor: null });
  await show();
  expect(repository.claims).toHaveBeenCalledWith({ status: 'recorded', limit: 50 });
  const cells = (id) => [...container.querySelectorAll(`[data-testid="copper-row-${id}"] td`)].map((td) => td.textContent);
  expect(cells(1).slice(0, 6)).toEqual(['Z-1', 'C7', '١٢٫٥٠', '١٠٠٫٠٠', '—', '—']);
  // Contractor 9 is not in the page lookups: the row's own name.
  expect(cells(2).slice(0, 6)).toEqual(['Z-2', 'Row name', '١٢٫٥٠', '١٠٠٫٠٠', 'ZR-9', '٨٠٫٠٠']);
});

test('each status tab asks the Worker for its filter; the decided tab has one chip per decided status', async () => {
  await show();
  await click(tab('submitted')); await tick();
  expect(repository.claims).toHaveBeenLastCalledWith({ status: 'submitted', limit: 50 });
  await click(tab('decided')); await tick();
  expect(repository.claims).toHaveBeenLastCalledWith({ status: 'zamil_partial', limit: 50 });
  await click(container.querySelector('button[data-status="zamil_rejected"]')); await tick();
  expect(repository.claims).toHaveBeenLastCalledWith({ status: 'zamil_rejected', limit: 50 });
  await click(container.querySelector('button[data-status="zamil_approved"]')); await tick();
  expect(repository.claims).toHaveBeenLastCalledWith({ status: 'zamil_approved', limit: 50 });
  await click(tab('final')); await tick();
  expect(repository.claims).toHaveBeenLastCalledWith({ status: 'final', limit: 50 });
  expect(container.querySelector('[data-testid="copper-decided"]')).toBeNull();
});

test('the billable tab uses the Worker billable=true filter and only lists', async () => {
  repository.claims.mockResolvedValue({ items: [row(4, { status: 'zamil_approved', approvedAmount: '100.00', zamilRequestNumber: 'ZR-4' })], nextCursor: null });
  await show();
  await click(tab('billable')); await tick();
  expect(repository.claims).toHaveBeenLastCalledWith({ billable: true, limit: 50 });
  expect(container.querySelector('[data-testid="copper-row-4"]')).not.toBeNull();
});

test('pages through nextCursor, appending rows, until it is null', async () => {
  repository.claims.mockResolvedValueOnce({ items: [row(9), row(8)], nextCursor: 8 }).mockResolvedValueOnce({ items: [row(7)], nextCursor: null });
  await show();
  await click(container.querySelector('button[data-action="more"]')); await tick();
  expect(repository.claims).toHaveBeenLastCalledWith({ status: 'recorded', limit: 50, cursor: 8 });
  expect(container.querySelectorAll('[data-testid^="copper-row-"]')).toHaveLength(3);
  expect(container.querySelector('button[data-action="more"]')).toBeNull();
});

test('a row opens the claim panel and Back returns to a reloaded list', async () => {
  repository.claim.mockResolvedValue({ ...row(1), events: [] });
  await show();
  await click(container.querySelector('[data-testid="copper-row-1"] button[data-action="open"]')); await tick();
  expect(repository.claim).toHaveBeenCalledWith(1);
  expect(container.querySelector('[data-testid="copper-claim"]').textContent).toContain('C7');
  await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'رجوع')); await tick();
  expect(container.querySelector('[data-testid="section-copper"]')).not.toBeNull();
  expect(repository.claims).toHaveBeenCalledTimes(2);
});

test('a failed read shows an Arabic error', async () => {
  repository.claims.mockRejectedValue(new Error('x'));
  await show();
  expect(container.querySelector('[role="alert"]').textContent).toBe('تعذّر تحميل مطالبات النحاس.');
});

test('a double click on «تحميل المزيد» sends one page request and appends no duplicates', async () => {
  let resolveMore;
  repository.claims.mockResolvedValueOnce({ items: [row(9), row(8)], nextCursor: 8 })
    .mockImplementationOnce(() => new Promise((resolve) => { resolveMore = resolve; }));
  await show();
  const button = container.querySelector('button[data-action="more"]');
  await click(button);
  expect(button.disabled).toBe(true);
  await click(button);
  expect(repository.claims).toHaveBeenCalledTimes(2);
  await act(async () => { resolveMore({ items: [row(7)], nextCursor: null }); });
  await tick();
  expect([...container.querySelectorAll('[data-testid^="copper-row-"]')].map((r) => r.dataset.testid)).toEqual(['copper-row-9', 'copper-row-8', 'copper-row-7']);
});

test('a rejected claim shows «—» for the approved amount; the at-Zamil tab and status share one wording', async () => {
  repository.claims.mockResolvedValue({ items: [row(5, { status: 'zamil_rejected', zamilRequestNumber: 'ZR-5', approvedAmount: '0.00' }),
    row(6, { status: 'submitted', zamilRequestNumber: 'ZR-6' })], nextCursor: null });
  await show();
  const cells = (id) => [...container.querySelectorAll(`[data-testid="copper-row-${id}"] td`)].map((td) => td.textContent);
  expect(cells(5)[5]).toBe('—');
  expect(tab('submitted').textContent).toBe(cells(6)[6]);
  expect(cells(6)[6]).toBe('مرفوعة للزامل');
});
