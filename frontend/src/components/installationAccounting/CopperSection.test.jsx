import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/copperClaimsRepository';
import instRepository from '../../repositories/installationAccountingRepository';
import CopperSection, { canPick, toggleSelection } from './CopperSection';
import { click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/copperClaimsRepository', () => ({ __esModule: true, default: {
  claims: jest.fn(), claim: jest.fn(), receiptUrl: jest.fn(), submit: jest.fn(), decision: jest.fn(), finalize: jest.fn(), cancel: jest.fn(),
  invoices: jest.fn(), invoiceCreate: jest.fn(), invoiceNumber: jest.fn(), invoiceCancel: jest.fn() } }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: { settings: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const row = (claimId, extra = {}) => ({ claimId, version: 1, serviceOrderId: 500 + claimId, orderReference: `Z-${claimId}`, contractorTechnicianId: 7,
  contractorName: 'Row name', customerAccountId: 3, meters: '12.50', receiptAmount: '100.00', status: 'recorded', zamilRequestNumber: null,
  approvedAmount: null, outcome: null, reimbursementAmount: null, bearer: null, invoiceId: null, ...extra });
const lookups = { accountName: (id) => `A${id}`, contractorName: (id) => `C${id}`, accounts: [], contractors: [{ id: 7, name: 'C7' }], bankProfiles: [] };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.claims.mockResolvedValue({ items: [row(1)], nextCursor: null });
  repository.invoices.mockResolvedValue({ items: [], nextCursor: null });
  instRepository.settings.mockResolvedValue({ vatRate: '0.1500', version: 1 });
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
  expect(cells(1).slice(0, 6)).toEqual(['Z-1', 'C7', '12.50', '100.00', '—', '—']);
  // Contractor 9 is not in the page lookups: the row's own name.
  expect(cells(2).slice(0, 6)).toEqual(['Z-2', 'Row name', '12.50', '100.00', 'ZR-9', '80.00']);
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

const billable = (claimId, extra = {}) => row(claimId, { status: 'zamil_approved', approvedAmount: '10.00', zamilRequestNumber: `ZR-${claimId}`, ...extra });
const pick = (id) => click(container.querySelector(`[data-testid="copper-row-${id}"] input[name="select"]`));

test('the billable tab selects claims into the invoice preview and mounts the invoices list', async () => {
  repository.claims.mockResolvedValue({ items: [billable(1), billable(2, { approvedAmount: '5.50' }), billable(3)], nextCursor: null });
  await show();
  expect(container.querySelector('input[name="select"]')).toBeNull();
  await click(tab('billable')); await tick(); await tick();
  expect(container.querySelector('[data-testid="copper-invoices"]')).not.toBeNull();
  expect(container.querySelector('button[data-action="invoice-create"]')).toBeNull();
  await pick(1); await pick(2);
  expect(container.querySelector('[data-testid="preview-count"]').textContent).toBe('2');
  expect(container.querySelector('[data-testid="preview-net"]').textContent).toBe('15.50');
  await pick(1);
  expect(container.querySelector('[data-testid="preview-count"]').textContent).toBe('1');
});

test('selecting claims of two accounts disables «إنشاء فاتورة» with the hint', async () => {
  repository.claims.mockResolvedValue({ items: [billable(1), billable(2, { customerAccountId: 4 })], nextCursor: null });
  await show();
  await click(tab('billable')); await tick(); await tick();
  await pick(1); await pick(2);
  expect(container.querySelector('button[data-action="invoice-create"]').disabled).toBe(true);
  expect(container.querySelector('[data-testid="copper-invoice-hint"]').textContent).toBe('اختر مطالبات حساب واحد');
});

test('up to 200 claims can be selected; a picked claim can always be unpicked', () => {
  let picked = new Map();
  for (let i = 1; i <= 200; i += 1) picked = toggleSelection(picked, billable(i));
  expect(picked.size).toBe(200);
  expect(canPick(picked, 201)).toBe(false);
  expect(toggleSelection(picked, billable(201))).toBe(picked);
  expect(canPick(picked, 1)).toBe(true);
  expect(toggleSelection(picked, billable(1)).size).toBe(199);
});

test('below the limit every select box is enabled', async () => {
  repository.claims.mockResolvedValue({ items: [billable(1), billable(2)], nextCursor: null });
  await show();
  await click(tab('billable')); await tick(); await tick();
  expect(container.querySelector('[data-testid="copper-row-2"] input[name="select"]').disabled).toBe(false);
});

test('a created invoice reloads the billable claims and drops the billed ones from the selection', async () => {
  repository.claims.mockResolvedValueOnce({ items: [row(1)], nextCursor: null })
    .mockResolvedValueOnce({ items: [billable(1), billable(2)], nextCursor: null })
    .mockResolvedValueOnce({ items: [billable(2)], nextCursor: null });
  repository.invoiceCreate.mockResolvedValue({ invoiceId: 5, version: 1 });
  await show();
  await click(tab('billable')); await tick(); await tick();
  await pick(1);
  await click(container.querySelector('button[data-action="invoice-create"]')); await tick(); await tick();
  expect(repository.invoiceCreate).toHaveBeenCalledWith({ claimIds: [1], expectedNet: '10.00' }, 'k-1');
  expect(repository.claims).toHaveBeenCalledTimes(3);
  expect(container.querySelector('[data-testid="copper-row-1"]')).toBeNull();
  expect(container.querySelector('button[data-action="invoice-create"]')).toBeNull();
});

test('a successful create clears the selection and shows no «list changed» notice', async () => {
  repository.claims.mockResolvedValueOnce({ items: [row(1)], nextCursor: null })
    .mockResolvedValueOnce({ items: [billable(1), billable(2), billable(3)], nextCursor: null })
    .mockResolvedValueOnce({ items: [billable(3)], nextCursor: null });
  repository.invoiceCreate.mockResolvedValue({ invoiceId: 5, version: 1 });
  await show();
  await click(tab('billable')); await tick(); await tick();
  await pick(1); await pick(2);
  await click(container.querySelector('button[data-action="invoice-create"]')); await tick(); await tick();
  expect(repository.invoiceCreate).toHaveBeenCalledWith({ claimIds: [1, 2], expectedNet: '20.00' }, 'k-1');
  expect(container.querySelector('[data-testid="copper-selection-notice"]')).toBeNull();
  expect(container.querySelector('[data-testid="copper-invoice-preview"]')).toBeNull();
  expect([...container.querySelectorAll('input[name="select"]')].filter((b) => b.checked)).toHaveLength(0);
});

test('each select box has its own label with the order reference and the Zamil number; the status chips are a labelled group', async () => {
  repository.claims.mockResolvedValue({ items: [billable(1), billable(2)], nextCursor: null });
  await show();
  await click(tab('billable')); await tick(); await tick();
  const labels = [...container.querySelectorAll('input[name="select"]')].map((b) => b.getAttribute('aria-label'));
  expect(labels).toEqual(['اختيار للفاتورة: Z-1 · ZR-1', 'اختيار للفاتورة: Z-2 · ZR-2']);
  await click(tab('decided')); await tick();
  const chips = container.querySelector('[data-testid="copper-decided"]');
  expect(chips.getAttribute('role')).toBe('group');
  expect(chips.getAttribute('aria-label')).toBe('حالات ما بعد قرار الزامل');
  expect(chips.querySelector('button[data-status="zamil_partial"]').getAttribute('aria-pressed')).toBe('true');
});

test('read-only: the billable tab has no selection and no invoice actions', async () => {
  repository.claims.mockResolvedValue({ items: [billable(1)], nextCursor: null });
  await show({ readOnly: true });
  await click(tab('billable')); await tick(); await tick();
  expect(container.querySelector('[data-testid="copper-invoices"]')).not.toBeNull();
  expect(container.querySelector('input[name="select"]')).toBeNull();
  expect(container.querySelector('button[data-action="invoice-create"]')).toBeNull();
});

const conflict = (code) => Object.assign(new Error(code), { response: { status: 409, data: { code } } });

test('after INST_COPPER_CHANGED the reload replaces a picked claim\'s figures; the preview and the next create use them', async () => {
  repository.claims.mockResolvedValueOnce({ items: [row(1)], nextCursor: null })
    .mockResolvedValueOnce({ items: [billable(1)], nextCursor: null })
    .mockResolvedValueOnce({ items: [billable(1, { approvedAmount: '12.00', version: 2 })], nextCursor: null });
  repository.invoiceCreate.mockRejectedValueOnce(conflict('INST_COPPER_CHANGED')).mockResolvedValueOnce({ invoiceId: 6, version: 1 });
  await show();
  await click(tab('billable')); await tick(); await tick();
  await pick(1);
  expect(container.querySelector('[data-testid="preview-net"]').textContent).toBe('10.00');
  await click(container.querySelector('button[data-action="invoice-create"]')); await tick(); await tick();
  expect(repository.invoiceCreate).toHaveBeenLastCalledWith({ claimIds: [1], expectedNet: '10.00' }, 'k-1');
  expect(container.querySelector('[data-testid="preview-net"]').textContent).toBe('12.00');
  expect(container.querySelector('[data-testid="copper-selection-notice"]')).toBeNull();
  await click(container.querySelector('button[data-action="invoice-create"]')); await tick();
  expect(repository.invoiceCreate).toHaveBeenLastCalledWith({ claimIds: [1], expectedNet: '12.00' }, 'k-1');
});

test('a reload that drops picked claims no longer in the list says how many; a new pick clears the notice', async () => {
  repository.claims.mockResolvedValueOnce({ items: [row(1)], nextCursor: null })
    .mockResolvedValueOnce({ items: [billable(3), billable(2)], nextCursor: 2 })
    .mockResolvedValueOnce({ items: [billable(1)], nextCursor: null })
    .mockResolvedValueOnce({ items: [billable(3), billable(2)], nextCursor: 2 });
  repository.invoiceCreate.mockRejectedValueOnce(conflict('INST_COPPER_BILLED'));
  await show();
  await click(tab('billable')); await tick(); await tick();
  await click(container.querySelector('button[data-action="more"]')); await tick();
  await pick(3); await pick(1);
  expect(container.querySelector('[data-testid="copper-selection-notice"]')).toBeNull();
  // Claim 1 came from the second page; the reload fetches the first page only.
  await click(container.querySelector('button[data-action="invoice-create"]')); await tick(); await tick();
  const notice = container.querySelector('[data-testid="copper-selection-notice"]');
  expect(notice.textContent).toBe('تغيّرت القائمة – راجع اختيارك (أُزيلت 1 من المطالبات المختارة)');
  expect(container.querySelector('[data-testid="preview-count"]').textContent).toBe('1');
  await pick(2);
  expect(container.querySelector('[data-testid="copper-selection-notice"]')).toBeNull();
});
