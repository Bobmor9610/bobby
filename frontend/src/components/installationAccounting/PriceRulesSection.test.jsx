import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/installationAccountingRepository';
import PriceRulesSection from './PriceRulesSection';
import { byText, change, click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: {
  priceRules: jest.fn(), priceRulePreview: jest.fn(), priceRuleCreate: jest.fn(), priceRuleAction: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const rule = (id, extra = {}) => ({ ruleId: id, side: 'pay', workType: 'Installation', customerAccountId: null, contractorTechnicianId: 7, cityCode: 'RUH', basis: 'per_unit',
  amount: '40.00', effectiveFrom: '2026-12-01', sourceReference: 'عقد', autoApprove: false, status: 'active', version: 3, usedCount: 2, ...extra });
const SAMPLE = Array.from({ length: 20 }, (_, i) => ({ accrualId: i + 1, orderReference: `S${i + 1}`, status: 'blocked', oldAmount: null, newAmount: '40.00' }));
const PREVIEW = { duplicate: false, resolves: { count: 12, total: '480.00' }, changes: { count: 3, oldTotal: '90.00', newTotal: '120.00' }, unchanged: 5, sample: SAMPLE };
const lookups = { accounts: [{ id: 4, name: 'شركة أ' }], contractors: [{ id: 7, name: 'مقاول ب' }], accountName: (id) => `A${id}`, contractorName: (id) => `C${id}` };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.priceRules.mockResolvedValue({ items: [rule(2), rule(1, { status: 'retired' })], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => { await act(async () => root.render(<PriceRulesSection lang="ar" lookups={lookups} {...props} />)); await tick(); };
const field = (name) => container.querySelector(`[name="${name}"]`);
const fill = async () => {
  await click(byText(container, 'button', 'قاعدة جديدة'));
  await change(field('customerAccountId'), '4');
  await change(field('amount'), '50');
  await change(field('effectiveFrom'), '2026-12-17');
  await change(field('sourceReference'), 'اتفاق');
};
const save = () => container.querySelector('[data-action="rule-save"]');
const previewButton = () => byText(container, 'button', 'معاينة');

test('the list has side and status filters and pages through nextCursor', async () => {
  repository.priceRules.mockResolvedValueOnce({ items: [rule(2)], nextCursor: 2 });
  await show();
  expect(repository.priceRules).toHaveBeenLastCalledWith({ side: '', status: '', cursor: '' });
  await change(field('filterSide'), 'claim');
  expect(repository.priceRules).toHaveBeenLastCalledWith(expect.objectContaining({ side: 'claim', cursor: '' }));
  await change(field('filterStatus'), 'active');
  expect(repository.priceRules).toHaveBeenLastCalledWith(expect.objectContaining({ side: 'claim', status: 'active' }));
  repository.priceRules.mockResolvedValueOnce({ items: [rule(2)], nextCursor: 2 });
  await change(field('filterSide'), '');
  await click(byText(container, 'button', 'التالي'));
  expect(repository.priceRules).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 2 }));
});

test('"معاينة" shows the counts, totals and the 20-row sample', async () => {
  repository.priceRulePreview.mockResolvedValue(PREVIEW);
  await show();
  await fill();
  await click(previewButton());
  expect(repository.priceRulePreview).toHaveBeenCalledWith(expect.objectContaining({ side: 'claim', amount: '50.00', effectiveFrom: '2026-12-17', sourceReference: 'اتفاق' }));
  const panel = container.querySelector('[data-testid="rule-preview"]');
  expect(panel.textContent).toContain('١٢');
  expect(panel.textContent).toContain('٤٨٠٫٠٠');
  expect(panel.textContent).toContain('١٢٠٫٠٠');
  expect(panel.querySelectorAll('tbody tr')).toHaveLength(20);
});

test('"حفظ" is disabled until a preview exists, and editing a field clears the preview', async () => {
  repository.priceRulePreview.mockResolvedValue(PREVIEW);
  await show();
  await fill();
  expect(save().disabled).toBe(true);
  await click(previewButton());
  expect(save().disabled).toBe(false);
  await change(field('amount'), '51');
  expect(save().disabled).toBe(true);
  expect(container.querySelector('[data-testid="rule-preview"]')).toBeNull();
});

test('a duplicate preview says so and keeps "حفظ" disabled', async () => {
  repository.priceRulePreview.mockResolvedValue({ duplicate: true, resolves: null, changes: null, unchanged: null, sample: [] });
  await show();
  await fill();
  await click(previewButton());
  expect(container.textContent).toContain('توجد قاعدة بنفس النطاق والتاريخ');
  expect(save().disabled).toBe(true);
});

test.each([
  ['now', 'يجري التسعير الآن'],
  ['next_sweep', 'تُطبّق في الدورة القادمة'],
])('after saving, repriceAt %s shows its message', async (repriceAt, text) => {
  repository.priceRulePreview.mockResolvedValue(PREVIEW);
  repository.priceRuleCreate.mockResolvedValue({ ruleId: 9, repriceAt });
  await show();
  await fill();
  await click(previewButton());
  await click(save());
  expect(repository.priceRuleCreate).toHaveBeenCalledWith(expect.objectContaining({ amount: '50.00' }), 'k-1');
  expect(container.textContent).toContain(text);
  expect(repository.priceRules).toHaveBeenCalledTimes(2);
});

test('retire and the auto-approve toggle send expectedVersion', async () => {
  repository.priceRuleAction.mockResolvedValue({ ruleId: 2 });
  await show();
  await click(container.querySelector('[data-testid="rule-2"] [data-action="rule-toggle-auto"]'));
  expect(repository.priceRuleAction).toHaveBeenLastCalledWith(2, { expectedVersion: 3, action: 'auto_approve_on' }, 'k-1');
  await click(container.querySelector('[data-testid="rule-2"] [data-action="rule-retire"]'));
  expect(repository.priceRuleAction).toHaveBeenLastCalledWith(2, { expectedVersion: 3, action: 'retire' }, 'k-1');
  // A retired rule has no actions.
  expect(container.querySelector('[data-testid="rule-1"] button')).toBeNull();
});

test('a 409 reply reloads the list and says the data changed', async () => {
  repository.priceRuleAction.mockRejectedValue({ response: { status: 409, data: { code: 'INST_VERSION_CONFLICT' } } });
  await show();
  await click(container.querySelector('[data-testid="rule-2"] [data-action="rule-retire"]'));
  expect(repository.priceRules).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]').textContent).toContain('تغيّرت البيانات وأُعيد تحميلها');
});

test('admin: the list shows but no action button exists', async () => {
  await show({ readOnly: true });
  expect(container.querySelectorAll('[data-testid^="rule-"]').length).toBeGreaterThan(0);
  expect(container.querySelectorAll('button')).toHaveLength(0);
});

test('a failed preview shows the Worker code message (more than 5000 open accruals)', async () => {
  repository.priceRulePreview.mockRejectedValue({ response: { status: 409, data: { code: 'INST_PREVIEW_TOO_LARGE' } } });
  await show();
  await fill();
  await click(previewButton());
  expect(container.querySelector('[role="alert"]').textContent).toContain('5000');
});
