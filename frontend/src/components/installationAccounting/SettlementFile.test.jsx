import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/installationAccountingRepository';
import SettlementFile from './SettlementFile';
import { change, click, tick } from './testUi';
import { toHalalas } from './shared';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: {
  settlement: jest.fn(), settlementReserve: jest.fn(), settlementConfirm: jest.fn(), settlementCancel: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const line = (o) => ({ accrualId: 1, serviceOrderId: 5, orderReference: 'SO-1', customerAccountId: 4, workType: 'Installation', executionDate: '2026-12-02',
  payAmount: '300.00', deductionAmount: '0.00', netAmount: '300.00', released: false, ...o });
const DRAFT = {
  settlementId: 21, contractorTechnicianId: 7, status: 'draft', number: 'ST-21', periodStart: '2026-12-01', periodEnd: '2026-12-07', periodOpen: false,
  lineCount: 3, payTotal: '700.10', deductionTotal: '50.30', netTotal: '649.80', version: 2, bankTransactionId: null, cancelReason: null,
  lines: [line({ accrualId: 1, orderReference: 'SO-1', payAmount: '300.10', deductionAmount: '50.30', netAmount: '249.80', pricingSource: 'rule', manualReason: '' }),
    line({ accrualId: 2, orderReference: 'SO-2', payAmount: '100.00', netAmount: '100.00', released: true, pricingSource: 'manual', manualReason: 'اتفاق هاتفي' }),
    line({ accrualId: 3, orderReference: 'SO-3', workType: 'Delivery', payAmount: '300.00', netAmount: '300.00' })],
  deductions: [{ accrualId: 1, sourceKind: 'deduction', sourceId: 9, amount: '30.30', reason: 'دفعة مكررة' }, { accrualId: 1, sourceKind: 'aw_receivable', sourceId: 4, amount: '20.00', reason: 'line_cancel' }],
  transferCandidates: [] };
const RESERVED = { ...DRAFT, status: 'reserved', version: 5,
  transferCandidates: [{ bankTransactionId: 31, valueDate: '2026-12-08', bankReference: 'REF-A', purpose: 'unknown', numberHit: false },
    { bankTransactionId: 32, valueDate: '2026-12-09', bankReference: 'ST-21 pay', purpose: 'contractor_payout', numberHit: true }] };
const lookups = { accountName: (id) => `A${id}`, contractorName: (id) => `C${id}`, accounts: [], contractors: [], bankProfiles: [] };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.settlement.mockResolvedValue(DRAFT);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => { await act(async () => root.render(<SettlementFile lang="ar" lookups={lookups} settlementId={21} onBack={() => {}} {...props} />)); await tick(); };
const q = (s) => container.querySelector(s);
const fail = (code, status = 409) => Object.assign(new Error(code), { response: { status, data: { code } } });

test('lines are grouped by work type with reference, pay, collection status, applied deductions with their source, and the net', async () => {
  await show();
  const groups = container.querySelectorAll('[data-testid^="worktype-"]');
  expect(groups).toHaveLength(2);
  expect(q('[data-testid="worktype-Installation"]').textContent).toContain('تركيب');
  expect(q('[data-testid="worktype-Delivery"]').textContent).toContain('SO-3');
  const l1 = q('[data-testid="line-1"]');
  expect(l1.textContent).toContain('SO-1');
  expect(l1.textContent).toContain('٣٠٠٫١٠');
  expect(l1.textContent).toContain('٣٠٫٣٠');
  expect(l1.textContent).toContain('خصم #٩');
  expect(l1.textContent).toContain('مستحق عهدة #٤');
  expect(l1.querySelector('[data-testid="line-net"]').textContent).toBe('٢٤٩٫٨٠');
  expect(q('[data-testid="line-2"]').textContent).toContain('أُفرج قبل التحصيل');
});

test('each line shows its price source (rule or manual with the reason) and each deduction its reason', async () => {
  await show();
  expect(q('[data-testid="line-1"] [data-testid="price-source"]').textContent).toBe('قاعدة');
  expect(q('[data-testid="line-2"] [data-testid="price-source"]').textContent).toBe('يدوي · اتفاق هاتفي');
  const l1 = q('[data-testid="line-1"]').textContent;
  expect(l1).toContain('دفعة مكررة');
  expect(l1).toContain('إلغاء بند');
});

test('the footer is pay total minus deductions and equals the sum of the line nets in halalas', async () => {
  await show();
  const footer = q('[data-testid="footer"]');
  const sum = DRAFT.lines.reduce((s, l) => s + toHalalas(l.netAmount), 0);
  expect(sum).toBe(64980);
  expect(footer.querySelector('[data-testid="footer-pay"]').textContent).toBe('٧٠٠٫١٠');
  expect(footer.querySelector('[data-testid="footer-deductions"]').textContent).toBe('٥٠٫٣٠');
  expect(footer.querySelector('[data-testid="footer-net"]').textContent).toBe('٦٤٩٫٨٠');
});

test('reserve shows the expected count and net, then calls settlementReserve with them', async () => {
  repository.settlementReserve.mockResolvedValue({});
  await show();
  await click(q('[data-action="reserve"]'));
  const panel = q('[data-testid="reserve-confirm"]');
  expect(panel.textContent).toContain('٣');
  expect(panel.textContent).toContain('٦٤٩٫٨٠');
  await click(q('[data-action="reserve-submit"]'));
  expect(repository.settlementReserve).toHaveBeenCalledWith(21, { expectedVersion: 2, expectedLineCount: 3, expectedNet: '649.80' }, 'k-1');
  expect(repository.settlement).toHaveBeenCalledTimes(2);
});

test('reserve is unavailable while the period is still open', async () => {
  repository.settlement.mockResolvedValue({ ...DRAFT, periodOpen: true });
  await show();
  expect(q('[data-action="reserve"]').disabled).toBe(true);
});

test('confirm lists the candidates with number hits first, then calls settlementConfirm with the chosen one', async () => {
  repository.settlement.mockResolvedValue(RESERVED);
  repository.settlementConfirm.mockResolvedValue({});
  await show();
  await click(q('[data-action="confirm"]'));
  const rows = [...container.querySelectorAll('[data-testid^="candidate-"]')];
  expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['candidate-32', 'candidate-31']);
  expect(q('[data-action="confirm-submit"]').disabled).toBe(true);
  await click(rows[0].querySelector('input[type="radio"]'));
  await click(q('[data-action="confirm-submit"]'));
  expect(repository.settlementConfirm).toHaveBeenCalledWith(21, { expectedVersion: 5, bankTransactionId: 32 }, 'k-1');
});

test.each(['FIN_SECOND_CONFIRMATION_REQUIRED', 'FIN_OWNER_CONFIRMATION_REQUIRED'])('a four-eyes refusal (%s) shows the fixed text', async (code) => {
  repository.settlement.mockResolvedValue(RESERVED);
  repository.settlementConfirm.mockRejectedValue(fail(code));
  await show();
  await click(q('[data-action="confirm"]'));
  await click(q('[data-testid="candidate-32"] input'));
  await click(q('[data-action="confirm-submit"]'));
  expect(q('[role="alert"]').textContent).toBe('يجب أن يؤكد التحويل محاسب آخر أو مالك النظام');
});

test('cancel requires a reason of at least three characters', async () => {
  repository.settlementCancel.mockResolvedValue({});
  await show();
  await click(q('[data-action="cancel"]'));
  const submit = q('[data-action="cancel-submit"]');
  expect(submit.disabled).toBe(true);
  await change(q('textarea[name="reason"]'), 'خط');
  expect(submit.disabled).toBe(true);
  await change(q('textarea[name="reason"]'), 'خطأ في الفترة');
  await click(submit);
  expect(repository.settlementCancel).toHaveBeenCalledWith(21, { expectedVersion: 2, reason: 'خطأ في الفترة' }, 'k-1');
});

test('admin: the file is shown without any action button', async () => {
  repository.settlement.mockResolvedValue(RESERVED);
  await show({ readOnly: true });
  expect(q('[data-action="reserve"]')).toBeNull();
  expect(q('[data-action="confirm"]')).toBeNull();
  expect(q('[data-action="cancel"]')).toBeNull();
  expect(q('[data-testid="footer"]')).not.toBeNull();
});

test('read-only with canConfirm (the system owner): a reserved file shows only the confirm action', async () => {
  repository.settlement.mockResolvedValue(RESERVED);
  await show({ readOnly: true, canConfirm: true });
  expect(q('[data-action="confirm"]')).not.toBeNull();
  expect(q('[data-action="cancel"]')).toBeNull();
  expect(q('[data-action="reserve"]')).toBeNull();
});

test('read-only without canConfirm (a non-owner admin) shows no action at all', async () => {
  repository.settlement.mockResolvedValue(RESERVED);
  await show({ readOnly: true });
  expect(q('[data-testid="settlement-actions"]')).toBeNull();
});

test('read-only with canConfirm still shows nothing on a draft (no confirm exists there)', async () => {
  await show({ readOnly: true, canConfirm: true });
  expect(q('[data-testid="settlement-actions"]')).toBeNull();
});
