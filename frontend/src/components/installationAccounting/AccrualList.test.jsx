import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/installationAccountingRepository';
import AccrualList from './AccrualList';
import { byText, change, click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: {
  accruals: jest.fn(), accrualsApprove: jest.fn(), accrualManualPrice: jest.fn(), entitySourceSave: jest.fn(), priceRulePreview: jest.fn(), priceRuleCreate: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const row = (id, extra = {}) => ({ accrualId: id, version: id + 10, side: 'pay', status: 'blocked', blockReason: 'PRICE_MISSING', workType: 'Installation', sourceKey: 'zamil',
  cityCode: 'RUH', contractorTechnicianId: 7, customerAccountId: 4, orderReference: `O${id}`, executionDate: '2026-12-01', quantity: '1', amount: null, pricingSource: null, ...extra });
const GROUP = { side: 'pay', reason: 'PRICE_MISSING', workType: 'Installation', sourceKey: 'zamil', cityCode: 'RUH', contractorTechnicianId: 7, count: 2 };
const lookups = { accounts: [{ id: 4, name: 'شركة أ' }], contractors: [{ id: 7, name: 'مقاول ب' }], accountName: (id) => `A${id}`, contractorName: (id) => `C${id}` };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.accruals.mockResolvedValue({ items: [row(1), row(2)], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => { await act(async () => root.render(<AccrualList lang="ar" lookups={lookups} group={GROUP} onBack={() => {}} {...props} />)); await tick(); };
const field = (name) => container.querySelector(`[name="${name}"]`);

test('"إنشاء قاعدة سعر" opens the rule form pre-filled with the group side, work type, contractor and city', async () => {
  await show();
  await click(byText(container, 'button', 'إنشاء قاعدة سعر'));
  expect(field('side').value).toBe('pay');
  expect(field('workType').value).toBe('Installation');
  expect(field('contractorTechnicianId').value).toBe('7');
  expect(field('cityCode').value).toBe('RUH');
});

test('for a claim group the form is pre-filled with the account the rows share', async () => {
  repository.accruals.mockResolvedValue({ items: [row(1, { side: 'claim', contractorTechnicianId: null })], nextCursor: null });
  await show({ group: { ...GROUP, side: 'claim', contractorTechnicianId: null } });
  await click(byText(container, 'button', 'إنشاء قاعدة سعر'));
  expect(field('side').value).toBe('claim');
  expect(field('customerAccountId').value).toBe('4');
});

test('"تسعير يدوي" needs a reason of at least 3 characters, then sends amount, basis, reason and the row version', async () => {
  repository.accrualManualPrice.mockResolvedValue({ accrualId: 1, status: 'approved' });
  await show();
  await click(container.querySelector('[data-testid="accrual-row-1"] [data-action="manual-price"]'));
  await change(field('amount'), '25.5');
  await change(field('basis'), 'per_order');
  await change(field('reason'), 'ab');
  const submit = container.querySelector('[data-action="manual-price-submit"]');
  expect(submit.disabled).toBe(true);
  await change(field('reason'), 'abc');
  expect(submit.disabled).toBe(false);
  await click(submit);
  expect(repository.accrualManualPrice).toHaveBeenCalledWith(1, { expectedVersion: 11, basis: 'per_order', amount: '25.50', reason: 'abc' }, 'k-1');
  expect(repository.accruals).toHaveBeenCalledTimes(2);
});

test('a refused manual price (INST_ACCRUAL_NOT_PRICEABLE) shows the Arabic reason', async () => {
  repository.accrualManualPrice.mockRejectedValue({ response: { status: 409, data: { code: 'INST_ACCRUAL_NOT_PRICEABLE' } } });
  await show();
  await click(container.querySelector('[data-testid="accrual-row-1"] [data-action="manual-price"]'));
  await change(field('amount'), '250');
  await change(field('basis'), 'per_order');
  await change(field('reason'), 'سعر يدوي');
  await click(container.querySelector('[data-action="manual-price-submit"]'));
  expect(container.textContent).toContain('لا توجد وحدات تركيب عليه');
});

test('"ربط الجهة" appears only for ENTITY_UNMAPPED and calls entitySourceSave', async () => {
  await show();
  expect(byText(container, 'button', 'ربط الجهة')).toBeUndefined();
  repository.accruals.mockResolvedValue({ items: [row(3, { blockReason: 'ENTITY_UNMAPPED', sourceKey: 'acme', side: 'claim' })], nextCursor: null });
  repository.entitySourceSave.mockResolvedValue({ ok: true });
  await show({ group: { ...GROUP, side: 'claim', reason: 'ENTITY_UNMAPPED', sourceKey: 'acme' } });
  await click(byText(container, 'button', 'ربط الجهة'));
  await change(field('mapAccount'), '4');
  await click(container.querySelector('[data-action="entity-submit"]'));
  expect(repository.entitySourceSave).toHaveBeenCalledWith({ sourceKey: 'acme', customerAccountId: 4 }, 'k-1');
});

test('bulk approve (status suggested): select all, approve, then the result lists the count and each skipped id with its reason', async () => {
  repository.accruals.mockResolvedValue({ items: [row(1, { status: 'suggested', blockReason: null, amount: '10.00' }), row(2, { status: 'suggested', blockReason: null, amount: '12.00' })], nextCursor: null });
  repository.accrualsApprove.mockResolvedValue({ approved: 1, skipped: [{ id: 2, reason: 'INST_VERSION_CONFLICT' }] });
  await show({ group: { ...GROUP, status: 'suggested' } });
  expect(repository.accruals).toHaveBeenCalledWith(expect.objectContaining({ status: 'suggested', limit: 500 }));
  await click(container.querySelector('[data-action="select-all"]'));
  await click(byText(container, 'button', 'اعتماد المحدد'));
  expect(repository.accrualsApprove).toHaveBeenCalledWith([{ id: 1, version: 11 }, { id: 2, version: 12 }], 'k-1');
  const result = container.querySelector('[data-testid="approve-result"]');
  expect(result.textContent).toContain('اعتُمد 1');
  expect(result.textContent).toContain('#2');
  expect(result.textContent).toContain('تغيّر السجل');
  // Skipped items stay visible in the reloaded list.
  expect(container.querySelector('[data-testid="accrual-row-2"]')).not.toBeNull();
});

test('no bulk approve for blocked accruals', async () => {
  await show();
  expect(container.querySelector('[data-action="select-all"]')).toBeNull();
});

test('admin: rows show but no action button, checkbox or form entry exists', async () => {
  repository.accruals.mockResolvedValue({ items: [row(1, { status: 'suggested', blockReason: null }), row(3, { blockReason: 'ENTITY_UNMAPPED' })], nextCursor: null });
  await show({ readOnly: true, group: { ...GROUP, status: 'suggested' } });
  expect(container.querySelectorAll('[data-testid^="accrual-row-"]')).toHaveLength(2);
  expect(container.querySelector('input[type="checkbox"]')).toBeNull();
  expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['رجوع']);
});

test('creating a rule from the list shows the same repriceAt notice as the rules screen', async () => {
  repository.priceRulePreview.mockResolvedValue({ duplicate: false, resolves: { count: 1, total: '40.00' }, changes: { count: 0, oldTotal: '0.00', newTotal: '0.00' }, unchanged: 0, sample: [] });
  repository.priceRuleCreate.mockResolvedValue({ ruleId: 9, repriceAt: 'next_sweep' });
  await show();
  await click(byText(container, 'button', 'إنشاء قاعدة سعر'));
  await change(field('amount'), '40');
  await change(field('sourceReference'), 'عقد');
  await click(byText(container, 'button', 'معاينة'));
  await click(container.querySelector('[data-action="rule-save"]'));
  expect(container.querySelector('[role="status"]').textContent).toContain('تُطبّق في الدورة القادمة');
});

test('an accrual waiting for the execution review is labelled in Arabic', async () => {
  repository.accruals.mockResolvedValue({ items: [row(1, { blockReason: 'AWAITING_EXECUTION_REVIEW' })], nextCursor: null });
  await show({ group: { ...GROUP, reason: 'AWAITING_EXECUTION_REVIEW' } });
  expect(container.querySelector('[data-testid="accrual-row-1"]').textContent).toContain('بانتظار مراجعة التنفيذ');
  expect(container.textContent).not.toContain('AWAITING_EXECUTION_REVIEW');
});
