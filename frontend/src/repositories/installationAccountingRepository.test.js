import api from '../services/api';
import repository from './installationAccountingRepository';

jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));
const B = '/accounting/installations';
const K = { headers: { 'Idempotency-Key': 'k' } };

beforeEach(() => { jest.clearAllMocks(); [api.get, api.post, api.put].forEach((m) => m.mockResolvedValue({ data: { ok: true } })); });

test('reads use the right path and drop empty params', async () => {
  await repository.lookups();
  expect(api.get).toHaveBeenLastCalledWith(`${B}/lookups`, { params: {} });
  await repository.summary({ from: '2026-12-01', to: '' });
  expect(api.get).toHaveBeenLastCalledWith(`${B}/summary`, { params: { from: '2026-12-01' } });
  await repository.exceptions();
  expect(api.get).toHaveBeenLastCalledWith(`${B}/exceptions`, { params: {} });
  await repository.exceptionGroups();
  expect(api.get).toHaveBeenLastCalledWith(`${B}/exception-groups`, { params: {} });
  await repository.claim(7, { cursor: 'c' });
  expect(api.get).toHaveBeenLastCalledWith(`${B}/claims/7`, { params: { cursor: 'c' } });
  await repository.contractorPay(3);
  expect(api.get).toHaveBeenLastCalledWith(`${B}/contractors/3/pay`, { params: {} });
  await repository.bankReceiptSuggestions(9);
  expect(api.get).toHaveBeenLastCalledWith(`${B}/bank/receipts/9/suggestions`, { params: {} });
});

test('accruals keeps an empty cityCode (no city) and drops other empty params', async () => {
  await repository.accruals({ side: 'claim', status: '', cityCode: '', limit: 500 });
  expect(api.get).toHaveBeenLastCalledWith(`${B}/accruals`, { params: { side: 'claim', limit: 500, cityCode: '' } });
  await repository.accruals({ side: 'pay' });
  expect(api.get).toHaveBeenLastCalledWith(`${B}/accruals`, { params: { side: 'pay' } });
});

test.each([
  ['accrualsApprove', [[{ id: 1, version: 2 }]], `${B}/accruals/approve`, { items: [{ id: 1, version: 2 }] }],
  ['accrualManualPrice', [5, { amount: '1.00' }], `${B}/accruals/5/manual-price`, { amount: '1.00' }],
  ['accrualReleasePay', [5, { reason: 'ok' }], `${B}/accruals/5/release-pay`, { reason: 'ok' }],
  ['priceRuleCreate', [{ side: 'pay' }], `${B}/price-rules`, { rule: { side: 'pay' } }],
  ['priceRuleAction', [4, { action: 'retire' }], `${B}/price-rules/4/actions`, { action: 'retire' }],
  ['entitySourceSave', [{ sourceKey: 'ab' }], `${B}/entity-sources`, { sourceKey: 'ab' }],
  ['claimCycle', [2, { cycle: 'weekly' }], `${B}/claims/accounts/2/cycle`, { cycle: 'weekly' }],
  ['claimIssue', [2, { expectedVersion: 1 }], `${B}/claims/2/issue`, { expectedVersion: 1 }],
  ['claimCorrection', [2, {}], `${B}/claims/2/correction`, {}],
  ['claimInvoice', [2, { invoiceNumber: 'x' }], `${B}/claims/2/invoice`, { invoiceNumber: 'x' }],
  ['claimDelivery', [2, { channel: 'email' }], `${B}/claims/2/delivery`, { channel: 'email' }],
  ['claimLineAdjustment', [8, { kind: 'write_off' }], `${B}/claim-lines/8/adjustments`, { kind: 'write_off' }],
  ['bankProfileSave', [{ name: 'p' }], `${B}/bank/profiles`, { name: 'p' }],
  ['bankAssign', [6, { customerAccountId: 1 }], `${B}/bank/transactions/6/assign`, { customerAccountId: 1 }],
  ['bankAllocate', [6, { statementId: 1 }], `${B}/bank/transactions/6/allocate`, { statementId: 1 }],
  ['settlementCycle', [3, { cycle: 'monthly' }], `${B}/settlements/contractors/3/cycle`, { cycle: 'monthly' }],
  ['settlementReserve', [3, { expectedVersion: 1 }], `${B}/settlements/3/reserve`, { expectedVersion: 1 }],
  ['settlementConfirm', [3, { bankTransactionId: 1 }], `${B}/settlements/3/confirm`, { bankTransactionId: 1 }],
  ['settlementCancel', [3, { reason: 'abc' }], `${B}/settlements/3/cancel`, { reason: 'abc' }],
  ['deductionCreate', [{ amount: '1.00' }], `${B}/deductions`, { amount: '1.00' }],
  ['deductionDecision', [4, { decision: 'approve' }], `${B}/deductions/4/decision`, { decision: 'approve' }],
  ['deductionAdjust', [4, { amount: '2.00' }], `${B}/deductions/4/adjust`, { amount: '2.00' }],
])('%s posts with the idempotency key last', async (name, args, path, body) => {
  await repository[name](...args, 'k');
  expect(api.post).toHaveBeenLastCalledWith(path, body, K);
});

test('settings save is a PUT with the key; the rule preview is a POST without one', async () => {
  await repository.settingsSave({ expectedVersion: 1, settings: { alertReservedDays: 3 } }, 'k');
  expect(api.put).toHaveBeenLastCalledWith(`${B}/settings`, { expectedVersion: 1, settings: { alertReservedDays: 3 } }, K);
  await repository.priceRulePreview({ side: 'claim' });
  expect(api.post).toHaveBeenLastCalledWith(`${B}/price-rules/preview`, { rule: { side: 'claim' } });
});

test('the bank import sends the file as the body with text/csv, profileId and fileName', async () => {
  const file = new File(['a,b'], 'alrajhi.csv', { type: 'text/csv' });
  await repository.bankImport(file, { profileId: 3 }, 'k');
  expect(api.post).toHaveBeenLastCalledWith(`${B}/bank/imports`, file,
    { params: { profileId: 3, fileName: 'alrajhi.csv' }, headers: { 'Content-Type': 'text/csv', 'Idempotency-Key': 'k' } });
  await repository.bankImportPreview(file);
  expect(api.post).toHaveBeenLastCalledWith(`${B}/bank/imports/preview`, file,
    { params: { fileName: 'alrajhi.csv' }, headers: { 'Content-Type': 'text/csv' } });
});

test('the plan names are aliases of the handler-key functions', () => {
  expect(repository.approveAccruals).toBe(repository.accrualsApprove);
  expect(repository.previewPriceRule).toBe(repository.priceRulePreview);
  expect(repository.createPriceRule).toBe(repository.priceRuleCreate);
  expect(repository.importStatement).toBe(repository.bankImport);
});
