import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/installationAccountingRepository';
import CollectionsSection from './CollectionsSection';
import { byText, change, chooseFile, click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: {
  bankImports: jest.fn(), bankImportPreview: jest.fn(), bankImport: jest.fn(), bankReceipts: jest.fn(), bankReceiptSuggestions: jest.fn(),
  bankAssign: jest.fn(), bankAllocate: jest.fn(), claimCollection: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const IMPORTS = [
  { importId: 2, fileName: 'dec.csv', periodFrom: '2026-12-01', periodTo: '2026-12-15', lineCount: 40, newCount: 30, existingCount: 10, balanceCheck: 'mismatch', balanceDifference: '12.50', createdAt: 'x' },
  { importId: 1, fileName: 'nov.csv', periodFrom: '2026-11-01', periodTo: '2026-11-30', lineCount: 20, newCount: 20, existingCount: 0, balanceCheck: 'ok', balanceDifference: '0.00', createdAt: 'x' },
];
const PREVIEW = { ok: true, errors: [], warnings: [], preview: { lineCount: 7, skipped: 1, totalIn: '900.00', totalOut: '120.50', openingBalance: '1000.00', closingBalance: '1779.50', balanceOrder: 'asc' } };
const RECEIPT = { bankTransactionId: 31, valueDate: '2026-12-10', amount: '300.00', available: '300.00', reference: 'R-31', counterparty: 'ACME', purpose: 'unknown', customerAccountId: null };
const SUGGEST = { bankTransactionId: 31, available: '300.00', customerAccountId: 4, ambiguous: false,
  candidates: [{ statementId: 11, customerAccountId: 4, number: 'CL-11', due: '230.00', numberHit: true, amountHit: false }] };
const COLLECTION = { statementId: 11, number: 'CL-11', status: 'issued', customerAccountId: 4, due: '230.00', lines: [
  { claimLineId: 901, orderReference: 'O1', gross: '115.00', allocated: '0.00', writtenOff: '0.00', due: '115.00', disputed: '0.00', status: 'open' },
  { claimLineId: 902, orderReference: 'O2', gross: '115.00', allocated: '0.00', writtenOff: '0.00', due: '115.00', disputed: '0.00', status: 'open' },
  { claimLineId: 903, orderReference: 'O3', gross: '50.00', allocated: '50.00', writtenOff: '0.00', due: '0.00', disputed: '0.00', status: 'collected' }] };
const lookups = { accounts: [{ id: 4, name: 'شركة أ' }], accountName: (id) => `A${id}`,
  bankProfiles: [{ id: 3, name: 'ملف مخصص', bank: 'other', mapping: {}, version: 1 }] };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.bankImports.mockResolvedValue(IMPORTS);
  repository.bankReceipts.mockResolvedValue([RECEIPT]);
  repository.bankReceiptSuggestions.mockResolvedValue(SUGGEST);
  repository.claimCollection.mockResolvedValue(COLLECTION);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => { await act(async () => root.render(<CollectionsSection lang="ar" lookups={lookups} {...props} />)); await tick(); };
const field = (name) => container.querySelector(`[name="${name}"]`);
const FILE = new File(['a,b'], 'dec.csv', { type: 'text/csv' });

test('the imports list shows period, counts, balance check and difference; a mismatch is highlighted', async () => {
  await show();
  const rows = container.querySelectorAll('[data-testid^="import-row-"]');
  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toContain('2026-12-01');
  expect(rows[0].textContent).toContain('2026-12-15');
  expect(rows[0].textContent).toContain('40');
  expect(rows[0].textContent).toContain('12.50');
  expect(rows[0].getAttribute('data-mismatch')).toBe('true');
  expect(rows[0].className).toContain('aw2-state-bad');
  expect(rows[1].getAttribute('data-mismatch')).toBe('false');
});

test('import: Al Rajhi is the default profile; "معاينة" shows count, totals, balances and the file', async () => {
  repository.bankImportPreview.mockResolvedValue(PREVIEW);
  await show();
  expect(field('profileId').value).toBe('');
  expect(field('profileId').options[0].textContent).toContain('الراجحي');
  expect(byText(container, 'button', 'معاينة').disabled).toBe(true);
  await chooseFile(field('statementFile'), FILE);
  await click(byText(container, 'button', 'معاينة'));
  expect(repository.bankImportPreview).toHaveBeenCalledWith(FILE, { profileId: undefined });
  const out = container.querySelector('[data-testid="import-preview"]').textContent;
  expect(out).toContain('7');
  expect(out).toContain('900.00');
  expect(out).toContain('120.50');
  expect(out).toContain('1,000.00');
  expect(out).toContain('1,779.50');
});

test('preview errors show their row numbers and keep "استيراد" disabled', async () => {
  repository.bankImportPreview.mockResolvedValue({ ...PREVIEW, ok: false, errors: [{ row: 5, code: 'AMOUNT_INVALID' }, { row: 9, code: 'DATE_INVALID' }] });
  await show();
  await chooseFile(field('statementFile'), FILE);
  await click(byText(container, 'button', 'معاينة'));
  const errors = container.querySelectorAll('[data-testid="import-error"]');
  expect(errors).toHaveLength(2);
  expect(errors[0].textContent).toContain('5');
  expect(errors[1].textContent).toContain('9');
  expect(byText(container, 'button', 'استيراد').disabled).toBe(true);
});

test('"استيراد" is enabled only after a clean preview of the same file and profile; then it imports and shows new and existing counts', async () => {
  repository.bankImportPreview.mockResolvedValue(PREVIEW);
  repository.bankImport.mockResolvedValue({ importId: 3, lineCount: 7, newCount: 5, existingCount: 2, balanceCheck: 'ok' });
  await show();
  expect(byText(container, 'button', 'استيراد').disabled).toBe(true);
  await chooseFile(field('statementFile'), FILE);
  expect(byText(container, 'button', 'استيراد').disabled).toBe(true);
  await click(byText(container, 'button', 'معاينة'));
  expect(byText(container, 'button', 'استيراد').disabled).toBe(false);
  await change(field('profileId'), '3');
  expect(byText(container, 'button', 'استيراد').disabled).toBe(true);
  await change(field('profileId'), '');
  await click(byText(container, 'button', 'معاينة'));
  expect(byText(container, 'button', 'استيراد').disabled).toBe(false);
  await chooseFile(field('statementFile'), new File(['x'], 'other.csv'));
  expect(byText(container, 'button', 'استيراد').disabled).toBe(true);
  await chooseFile(field('statementFile'), FILE);
  await click(byText(container, 'button', 'معاينة'));
  await click(byText(container, 'button', 'استيراد'));
  expect(repository.bankImport).toHaveBeenCalledWith(FILE, { profileId: undefined }, 'k-1');
  const result = container.querySelector('[data-testid="import-result"]').textContent;
  expect(result).toContain('5');
  expect(result).toContain('2');
  expect(repository.bankImports).toHaveBeenCalledTimes(2);
});

test('a receipt can be assigned to an account', async () => {
  repository.bankAssign.mockResolvedValue({});
  await show();
  await click(container.querySelector('[data-testid="receipt-31"] [data-action="assign"]'));
  await change(field('assignAccount'), '4');
  await click(container.querySelector('[data-action="assign-submit"]'));
  expect(repository.bankAssign).toHaveBeenCalledWith(31, { customerAccountId: 4 }, 'k-1');
  expect(repository.bankReceipts).toHaveBeenCalledTimes(2);
});

test('suggestions come from bankReceiptSuggestions; allocation is to selected lines of one statement, amount defaults to the smaller of available and selected remaining', async () => {
  repository.bankAllocate.mockResolvedValue({});
  await show();
  await click(container.querySelector('[data-testid="receipt-31"] [data-action="match"]'));
  expect(repository.bankReceiptSuggestions).toHaveBeenCalledWith(31);
  expect(container.querySelector('[data-testid="suggestion-11"]').textContent).toContain('CL-11');
  await click(container.querySelector('[data-testid="suggestion-11"] button'));
  expect(repository.claimCollection).toHaveBeenCalledWith(11);
  // The collected line is not selectable.
  expect(container.querySelector('[data-testid="alloc-line-903"] input[type="checkbox"]')).toBeNull();
  await click(container.querySelector('[data-testid="alloc-line-901"] input'));
  expect(field('allocAmount').value).toBe('115.00');
  await click(container.querySelector('[data-testid="alloc-line-902"] input'));
  expect(field('allocAmount').value).toBe('230.00');
  await click(container.querySelector('[data-action="allocate-submit"]'));
  expect(repository.bankAllocate).toHaveBeenCalledWith(31, { statementId: 11, lineIds: [901, 902], amount: '230.00' }, 'k-1');
});

test('when the available amount is smaller than the selected remaining, it is the default', async () => {
  repository.bankReceipts.mockResolvedValue([{ ...RECEIPT, available: '100.10' }]);
  await show();
  await click(container.querySelector('[data-testid="receipt-31"] [data-action="match"]'));
  await click(container.querySelector('[data-testid="suggestion-11"] button'));
  await click(container.querySelector('[data-testid="alloc-line-901"] input'));
  expect(field('allocAmount').value).toBe('100.10');
});

test('admin: sees imports and receipts but no import form and no action button', async () => {
  await show({ readOnly: true });
  expect(container.querySelectorAll('[data-testid^="import-row-"]')).toHaveLength(2);
  expect(container.querySelector('[data-testid="receipt-31"]')).not.toBeNull();
  expect(container.querySelector('input[type="file"]')).toBeNull();
  expect(container.querySelectorAll('button')).toHaveLength(0);
});

test('a 413 import reply shows the 5 MB limit', async () => {
  repository.bankImportPreview.mockResolvedValue(PREVIEW);
  repository.bankImport.mockRejectedValue({ response: { status: 413, data: { code: 'INST_STATEMENT_TOO_LARGE' } } });
  await show();
  await chooseFile(field('statementFile'), FILE);
  await click(byText(container, 'button', 'معاينة'));
  await click(byText(container, 'button', 'استيراد'));
  expect(container.querySelector('[role="alert"]').textContent).toContain('5 ميجابايت');
});

test('a file above 5 MB is refused before any call', async () => {
  await show();
  const big = new File(['x'], 'big.csv', { type: 'text/csv' });
  Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 });
  await chooseFile(field('statementFile'), big);
  expect(container.querySelector('[role="alert"]').textContent).toContain('5 ميجابايت');
  expect(byText(container, 'button', 'معاينة').disabled).toBe(true);
  expect(repository.bankImportPreview).not.toHaveBeenCalled();
});

test('the preview shows the warnings and the skipped count the Worker returns', async () => {
  repository.bankImportPreview.mockResolvedValue({ ...PREVIEW, warnings: [{ row: 0, code: 'BALANCE_CHAIN_BROKEN' }] });
  await show();
  await chooseFile(field('statementFile'), FILE);
  await click(byText(container, 'button', 'معاينة'));
  const out = container.querySelector('[data-testid="import-preview"]');
  expect(out.querySelector('[data-testid="import-warning"]')).not.toBeNull();
  expect(out.textContent).toContain('متجاهَلة');
});

test('allocation: the limit message prints money, and more than 500 selected lines disables the submit with a hint', async () => {
  const lines = Array.from({ length: 501 }, (_, i) => ({ claimLineId: 1000 + i, orderReference: `X${i}`, gross: '1.00', allocated: '0.00', writtenOff: '0.00', due: '1.00', disputed: '0.00', status: 'open' }));
  repository.claimCollection.mockResolvedValue({ ...COLLECTION, lines });
  repository.bankReceipts.mockResolvedValue([{ ...RECEIPT, available: '9999.00' }]);
  await show();
  await click(container.querySelector('[data-testid="receipt-31"] [data-action="match"]'));
  await click(container.querySelector('[data-testid="suggestion-11"] button'));
  const pickLines = (from, to) => act(async () => { for (let i = from; i < to; i += 1) container.querySelector(`[data-testid="alloc-line-${1000 + i}"] input`).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await pickLines(0, 500);
  expect(container.querySelector('[data-action="allocate-submit"]').disabled).toBe(false);
  await pickLines(500, 501);
  expect(container.querySelector('[data-action="allocate-submit"]').disabled).toBe(true);
  expect(container.querySelector('[data-testid="alloc-limit-hint"]').textContent).toContain('500');
}, 60000);

test('allocation: the amount above the limit says the limit in the page money format', async () => {
  repository.bankReceipts.mockResolvedValue([{ ...RECEIPT, available: '1234.50' }]);
  await show();
  await click(container.querySelector('[data-testid="receipt-31"] [data-action="match"]'));
  await click(container.querySelector('[data-testid="suggestion-11"] button'));
  await click(container.querySelector('[data-testid="alloc-line-901"] input'));
  await change(field('allocAmount'), '200');
  const alert = [...container.querySelectorAll('[role="alert"]')].map((e) => e.textContent).join('|');
  expect(alert).toContain('115.00');
  expect(container.querySelector('[data-action="allocate-submit"]').disabled).toBe(true);
});
