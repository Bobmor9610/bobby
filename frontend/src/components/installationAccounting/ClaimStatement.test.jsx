import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/installationAccountingRepository';
import ClaimStatement from './ClaimStatement';
import { byText, change, click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: {
  claim: jest.fn(), claimCollection: jest.fn(), claimIssue: jest.fn(), claimInvoice: jest.fn(), claimDelivery: jest.fn(),
  claimCorrection: jest.fn(), claimLineAdjustment: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const charge = (accrualId, extra = {}) => ({ kind: 'charge', accrualId, orderReference: `O${accrualId}`, workType: 'Installation', executionDate: '2026-12-01',
  quantity: '1', basis: 'per_unit', unitAmount: '100.00', netAmount: '100.00', vatAmount: '15.00', grossAmount: '115.00', ...extra });
const DRAFT = { statementId: 11, customerAccountId: 4, kind: 'regular', status: 'draft', version: 3, number: null, invoiceNumber: null, periodStart: '2026-12-01', periodEnd: '2026-12-07',
  totals: { lineCount: 2, netTotal: '200.00', vatTotal: '30.00', grossTotal: '230.00', vatRate: '0.15' }, lines: [charge(101), charge(102)], deliveries: [], pendingCorrection: null };
const ISSUED = { ...DRAFT, status: 'issued', number: 'CL-11', version: 5, lines: [charge(101, { lineId: 901 }), charge(102, { lineId: 902 })],
  pendingCorrection: { lineCount: 1, grossTotal: '115.00' } };
const COLLECTION = { statementId: 11, number: 'CL-11', status: 'issued', customerAccountId: 4, due: '230.00',
  lines: [{ claimLineId: 901, orderReference: 'O101', due: '115.00', allocated: '0.00', writtenOff: '0.00', disputed: '0.00', gross: '115.00', status: 'open' }] };
const lookups = { accountName: (id) => `A${id}` };
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  repository.claim.mockResolvedValue(DRAFT);
  repository.claimCollection.mockResolvedValue(COLLECTION);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (props = {}) => { await act(async () => root.render(<ClaimStatement lang="ar" lookups={lookups} statementId={11} onBack={() => {}} {...props} />)); await tick(); };
const field = (name) => container.querySelector(`[name="${name}"]`);

test('header shows the count, net, VAT and gross; lines load in pages', async () => {
  const page = Array.from({ length: 50 }, (_, i) => charge(i + 1));
  repository.claim.mockResolvedValueOnce({ ...DRAFT, lines: page }).mockResolvedValueOnce({ ...DRAFT, lines: [charge(51)] });
  await show();
  const header = container.querySelector('[data-testid="stmt-header"]').textContent;
  expect(header).toContain('2');
  expect(header).toContain('200.00');
  expect(header).toContain('30.00');
  expect(header).toContain('230.00');
  expect(repository.claim).toHaveBeenLastCalledWith(11, { limit: 50 });
  expect(container.querySelectorAll('[data-testid^="stmt-line-"]')).toHaveLength(50);
  await click(byText(container, 'button', 'تحميل المزيد'));
  expect(repository.claim).toHaveBeenLastCalledWith(11, { limit: 50, cursor: 50 });
  expect(container.querySelectorAll('[data-testid^="stmt-line-"]')).toHaveLength(51);
  expect(byText(container, 'button', 'تحميل المزيد')).toBeUndefined();
});

test('"إصدار" asks for confirmation with the expected count and gross, then sends version, count and gross from the loaded statement', async () => {
  repository.claimIssue.mockResolvedValue({});
  await show();
  await click(byText(container, 'button', 'إصدار'));
  expect(repository.claimIssue).not.toHaveBeenCalled();
  const confirm = container.querySelector('[data-testid="issue-confirm"]');
  expect(confirm.textContent).toContain('2');
  expect(confirm.textContent).toContain('230.00');
  await click(confirm.querySelector('[data-action="issue-confirm"]'));
  expect(repository.claimIssue).toHaveBeenCalledWith(11, { expectedVersion: 3, expectedLineCount: 2, expectedGross: '230.00' }, 'k-1');
  expect(repository.claim).toHaveBeenCalledTimes(2);
});

test('on 409 INST_STATEMENT_CHANGED the statement is reloaded and the conflict text shows', async () => {
  repository.claimIssue.mockRejectedValue({ response: { status: 409, data: { code: 'INST_STATEMENT_CHANGED' } } });
  await show();
  await click(byText(container, 'button', 'إصدار'));
  await click(container.querySelector('[data-action="issue-confirm"]'));
  expect(repository.claim).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]').textContent).toContain('تغيّرت البيانات وأُعيد تحميلها');
});

test('issued statement: invoice number is sent with the version', async () => {
  repository.claim.mockResolvedValue(ISSUED);
  repository.claimInvoice.mockResolvedValue({});
  await show();
  expect(byText(container, 'button', 'إصدار')).toBeUndefined();
  await change(field('invoiceNumber'), 'INV-77');
  await click(container.querySelector('[data-action="invoice-submit"]'));
  expect(repository.claimInvoice).toHaveBeenCalledWith(11, { expectedVersion: 5, invoiceNumber: 'INV-77' }, 'k-1');
});

test('issued statement: delivery sends channel, recipient, outcome and note', async () => {
  repository.claim.mockResolvedValue(ISSUED);
  repository.claimDelivery.mockResolvedValue({});
  await show();
  await change(field('channel'), 'whatsapp');
  await change(field('recipient'), '0500000000');
  await change(field('outcome'), 'failed');
  await change(field('note'), 'no answer');
  await click(container.querySelector('[data-action="delivery-submit"]'));
  expect(repository.claimDelivery).toHaveBeenCalledWith(11, { channel: 'whatsapp', recipient: '0500000000', outcome: 'failed', note: 'no answer' }, 'k-1');
});

test('issued statement: correction issue sends the pending count and gross', async () => {
  repository.claim.mockResolvedValue(ISSUED);
  repository.claimCorrection.mockResolvedValue({});
  await show();
  await click(container.querySelector('[data-action="correction-submit"]'));
  expect(repository.claimCorrection).toHaveBeenCalledWith(11, { expectedLineCount: 1, expectedGross: '115.00' }, 'k-1');
});

test('line adjustment: kind, amount and reason; dispute_cleared sends no amount', async () => {
  repository.claim.mockResolvedValue(ISSUED);
  repository.claimLineAdjustment.mockResolvedValue({});
  await show();
  await click(container.querySelector('[data-testid="stmt-line-101"] [data-action="adjust"]'));
  await change(field('adjKind'), 'write_off');
  await change(field('adjAmount'), '10.5');
  await change(field('adjReason'), 'goodwill');
  await click(container.querySelector('[data-action="adjust-submit"]'));
  expect(repository.claimLineAdjustment).toHaveBeenLastCalledWith(901, { kind: 'write_off', amount: '10.50', reason: 'goodwill' }, 'k-1');
  await click(container.querySelector('[data-testid="stmt-line-101"] [data-action="adjust"]'));
  await change(field('adjKind'), 'dispute_cleared');
  expect(field('adjAmount')).toBeNull();
  await change(field('adjReason'), 'resolved');
  await click(container.querySelector('[data-action="adjust-submit"]'));
  expect(repository.claimLineAdjustment).toHaveBeenLastCalledWith(901, { kind: 'dispute_cleared', reason: 'resolved' }, 'k-1');
});

test('the collection panel shows what is due and the status of each line', async () => {
  repository.claim.mockResolvedValue(ISSUED);
  await show();
  expect(repository.claimCollection).toHaveBeenCalledWith(11);
  const panel = container.querySelector('[data-testid="stmt-collection"]').textContent;
  expect(panel).toContain('230.00');
  expect(panel).toContain('O101');
});

test('a draft does not load the collection panel', async () => {
  await show();
  expect(repository.claimCollection).not.toHaveBeenCalled();
});

test('admin: reads the statement and the collection panel but sees no action button', async () => {
  repository.claim.mockResolvedValue(ISSUED);
  await show({ readOnly: true });
  expect(container.querySelector('[data-testid="stmt-collection"]')).not.toBeNull();
  expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['رجوع']);
});

test('the delivery and invoice inputs carry the Worker length limits', async () => {
  repository.claim.mockResolvedValue(ISSUED);
  await show();
  expect(field('invoiceNumber').maxLength).toBe(60);
  expect(field('recipient').maxLength).toBe(300);
  expect(field('note').maxLength).toBe(500);
});

test('an issued statement shows the approved buyer, not the live account name', async () => {
  repository.claim.mockResolvedValue({ ...ISSUED, buyer: { legalName: 'اسم معتمد', vatNumber: '399990000000113', crNumber: '7010000011', snapshot: true } });
  await show({ lookups: { accountName: () => 'اسم حي' } });
  const header = container.querySelector('[data-testid="stmt-header"]').textContent;
  expect(header).toContain('اسم معتمد');
  expect(header).not.toContain('اسم حي');
  expect(header).toContain('399990000000113');
  expect(header).toContain('7010000011');
});

test('a statement with no buyer falls back to the live account name', async () => {
  await show();
  expect(container.querySelector('[data-testid="stmt-header"]').textContent).toContain('A4');
});
