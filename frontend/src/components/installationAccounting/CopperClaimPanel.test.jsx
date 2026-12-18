import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/copperClaimsRepository';
import CopperClaimPanel, { decisionError, finalChoices } from './CopperClaimPanel';
import { change, click, tick } from './testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/copperClaimsRepository', () => ({ __esModule: true, default: {
  claims: jest.fn(), claim: jest.fn(), receiptUrl: jest.fn(), submit: jest.fn(), decision: jest.fn(), finalize: jest.fn(), cancel: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const CLAIM = { claimId: 11, version: 3, serviceOrderId: 500, orderReference: 'Z-500', contractorTechnicianId: 7, contractorName: 'Tech Co',
  customerAccountId: 2, meters: '12.50', receiptAmount: '100.00', status: 'recorded', zamilRequestNumber: null, approvedAmount: null,
  outcome: null, reimbursementAmount: null, bearer: null, invoiceId: null, receiptFileId: 44, note: 'extra run', finalReason: '', cancelReason: '',
  events: [{ eventId: 1, kind: 'recorded', zamilRequestNumber: null, amount: null, note: '', actorUserId: 5, createdAt: '2026-12-17T10:20:00Z' },
    { eventId: 2, kind: 'submitted', zamilRequestNumber: 'ZR-1', amount: null, note: '', actorUserId: 6, createdAt: '2026-12-17T22:30:00Z' }] };
const fail = (code, status = 409) => Object.assign(new Error(code), { response: { status, data: { code } } });
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (claim, props = {}) => {
  repository.claim.mockResolvedValue({ ...CLAIM, ...claim });
  await act(async () => root.render(<CopperClaimPanel lang="ar" claimId={11} onBack={() => {}} {...props} />)); await tick();
};
const remount = async () => { await act(async () => root.unmount()); root = createRoot(container); };
const $ = (sel) => container.querySelector(sel);
const actionButtons = () => [...container.querySelectorAll('[data-action]')].map((b) => b.getAttribute('data-action')).filter((a) => a !== 'receipt');

test('the receipt opens through receiptUrl as a blob URL (revoked on unmount) and the events list shows each event', async () => {
  repository.receiptUrl.mockResolvedValue('blob:receipt');
  const open = jest.spyOn(window, 'open').mockImplementation(() => null);
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {};
  const revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  await show({});
  expect($('a[href]')).toBeNull();
  await click($('button[data-action="receipt"]'));
  expect(repository.receiptUrl).toHaveBeenCalledWith(11);
  expect(open).toHaveBeenCalledWith('blob:receipt', '_blank', 'noopener');
  const events = [...container.querySelectorAll('[data-testid="copper-events"] li')].map((li) => li.textContent);
  expect(events).toHaveLength(2);
  expect(events[0]).toContain('تسجيل');
  expect(events[1]).toContain('رفع للزامل');
  expect(events[1]).toContain('ZR-1');
  // Riyadh time (UTC+3): 10:20Z is 13:20, and 22:30Z is already the next day.
  expect(events[0]).toContain('2026-12-17 13:20');
  expect(events[1]).toContain('2026-12-18 01:30');
  expect(events[1]).not.toContain('22:30');
  await act(async () => root.unmount());
  expect(revoke).toHaveBeenCalledWith('blob:receipt');
  root = createRoot(container);
  open.mockRestore(); revoke.mockRestore();
});

test('a missing receipt says the file was not found; an unknown read failure never says «تعذر الحفظ»', async () => {
  repository.receiptUrl.mockRejectedValueOnce({ response: { status: 404, data: { code: 'FIN_FILE_NOT_FOUND' } } })
    .mockRejectedValueOnce({ response: { status: 400, data: { code: 'SOMETHING_NEW' } } });
  await show({});
  await click($('button[data-action="receipt"]'));
  expect($('[role="alert"]').textContent.trim()).toBe('الملف غير موجود.');
  await click($('button[data-action="receipt"]'));
  expect($('[role="alert"]').textContent.trim()).toBe('تعذّر فتح الملف. أعد المحاولة.');
  expect(container.textContent).not.toContain('تعذر الحفظ');
});

test('the final-decision choices are a radio group with a legend', async () => {
  await show({ status: 'zamil_rejected', zamilRequestNumber: 'ZR-1', approvedAmount: '0.00' });
  const group = $('[data-testid="copper-final-choices"]');
  expect(group.tagName).toBe('FIELDSET');
  expect(group.querySelector('legend').textContent).toBe('التعويض ومن يتحمّل الفرق');
  expect(group.querySelectorAll('input[type="radio"][name="choice"]')).toHaveLength(2);
});

test('recorded: submit with a Zamil number and expectedVersion, then the panel reloads', async () => {
  repository.submit.mockResolvedValue({ claimId: 11, status: 'submitted', version: 4 });
  await show({});
  expect(actionButtons().sort()).toEqual(['cancel', 'submit']);
  expect($('button[data-action="submit"]').disabled).toBe(true);
  await change($('input[name="zamilRequestNumber"]'), ' ZR-77 ');
  await click($('button[data-action="submit"]'));
  expect(repository.submit).toHaveBeenCalledWith(11, { expectedVersion: 3, zamilRequestNumber: 'ZR-77' }, 'k-1');
  expect(repository.claim).toHaveBeenCalledTimes(2);
});

test('partial and rejected resubmit; a claim on an active invoice line does not', async () => {
  await show({ status: 'zamil_partial', zamilRequestNumber: 'ZR-1', approvedAmount: '80.00' });
  expect($('button[data-action="submit"]').textContent).toBe('إعادة الرفع');
  await remount();
  await show({ status: 'zamil_rejected', zamilRequestNumber: 'ZR-1', approvedAmount: '0.00' });
  expect($('button[data-action="submit"]').textContent).toBe('إعادة الرفع');
  await remount();
  await show({ status: 'zamil_partial', zamilRequestNumber: 'ZR-1', approvedAmount: '80.00', invoiceId: 5 });
  expect($('button[data-action="submit"]')).toBeNull();
  await remount();
  await show({ status: 'submitted', zamilRequestNumber: 'ZR-1' });
  expect(actionButtons()).toEqual(['decision']);
});

test('decision: approved needs an amount at least the receipt, partial below it, rejected sends no amount', async () => {
  expect(decisionError('approved', '99.99', '100.00', true)).toBe('يجب ألا يقل مبلغ الموافقة الكاملة عن مبلغ الإيصال.');
  expect(decisionError('approved', '100.00', '100.00', true)).toBe('');
  expect(decisionError('partial', '100.00', '100.00', true)).toBe('يجب أن يكون مبلغ الموافقة الجزئية أقل من مبلغ الإيصال.');
  expect(decisionError('partial', '0', '100.00', true)).not.toBe('');
  expect(decisionError('rejected', '', '100.00', true)).toBe('');
  repository.decision.mockResolvedValue({});
  await show({ status: 'submitted', zamilRequestNumber: 'ZR-1' });
  await change($('input[name="approvedAmount"]'), '90.00');
  expect($('[data-testid="decision-error"]').textContent).toBe('يجب ألا يقل مبلغ الموافقة الكاملة عن مبلغ الإيصال.');
  expect($('button[data-action="decision"]').disabled).toBe(true);
  await change($('select[name="decision"]'), 'partial');
  expect($('[data-testid="decision-error"]')).toBeNull();
  await click($('button[data-action="decision"]'));
  expect(repository.decision).toHaveBeenLastCalledWith(11, { expectedVersion: 3, decision: 'partial', approvedAmount: '90.00', note: '' }, 'k-1');
  await change($('select[name="decision"]'), 'rejected');
  expect($('input[name="approvedAmount"]')).toBeNull();
  await change($('input[name="decisionNote"]'), 'no stock photo');
  await click($('button[data-action="decision"]'));
  expect(repository.decision).toHaveBeenLastCalledWith(11, { expectedVersion: 3, decision: 'rejected', note: 'no stock photo' }, 'k-1');
});

test('final decision for zamil_approved: only the receipt choice, the receipt reimbursed, no bearer, no reason', async () => {
  repository.finalize.mockResolvedValue({});
  await show({ status: 'zamil_approved', zamilRequestNumber: 'ZR-1', approvedAmount: '120.00' });
  expect([...container.querySelectorAll('input[name="choice"]')].map((i) => i.value)).toEqual(['receipt']);
  expect($('[data-testid="choice-effect-receipt"]').textContent).toBe('التعويض: 100.00 · المتحمّل: لا أحد');
  expect($('textarea[name="finalReason"]')).toBeNull();
  await click($('button[data-action="finalize"]'));
  expect(repository.finalize).toHaveBeenCalledWith(11, { expectedVersion: 3, choice: 'receipt' }, 'k-1');
});

test('final decision for zamil_partial: receipt (company) or min(approved, receipt) (technician), with a required reason', async () => {
  repository.finalize.mockResolvedValue({});
  await show({ status: 'zamil_partial', zamilRequestNumber: 'ZR-1', approvedAmount: '80.50' });
  expect([...container.querySelectorAll('input[name="choice"]')].map((i) => i.value)).toEqual(['receipt', 'approved']);
  expect($('[data-choice="receipt"]').textContent).toContain('الشركة تتحمّل الفرق – يُعوَّض الفني بمبلغ الإيصال');
  expect($('[data-testid="choice-effect-receipt"]').textContent).toBe('التعويض: 100.00 · المتحمّل: الشركة');
  expect($('[data-choice="approved"]').textContent).toContain('الفني يتحمّل الفرق – يُعوَّض بالمبلغ المعتمد');
  expect($('[data-testid="choice-effect-approved"]').textContent).toBe('التعويض: 80.50 · المتحمّل: الفني');
  await click($('input[value="approved"]'));
  expect($('button[data-action="finalize"]').disabled).toBe(true);
  await change($('textarea[name="finalReason"]'), 'ab');
  expect($('button[data-action="finalize"]').disabled).toBe(true);
  await change($('textarea[name="finalReason"]'), 'technician over-used pipe');
  await click($('button[data-action="finalize"]'));
  expect(repository.finalize).toHaveBeenCalledWith(11, { expectedVersion: 3, choice: 'approved', reason: 'technician over-used pipe' }, 'k-1');
});

test('final decision for zamil_rejected: company (receipt) or technician (0), reason required; the halalas are never rounded', () => {
  const choices = finalChoices({ status: 'zamil_rejected', receiptAmount: '100.01', approvedAmount: '0.00' });
  expect(choices.map((c) => [c.choice, c.reimbursement, c.bearer])).toEqual([['company', 10001, 'company'], ['technician', 0, 'technician']]);
  // An approved amount above the receipt is capped at the receipt.
  expect(finalChoices({ status: 'zamil_partial', receiptAmount: '100.00', approvedAmount: '150.00' })[1].reimbursement).toBe(10000);
  expect(finalChoices({ status: 'submitted', receiptAmount: '1.00' })).toEqual([]);
});

test('zamil_rejected form shows the two choices and their effect', async () => {
  repository.finalize.mockResolvedValue({});
  await show({ status: 'zamil_rejected', zamilRequestNumber: 'ZR-1', approvedAmount: '0.00' });
  expect($('[data-testid="choice-effect-company"]').textContent).toBe('التعويض: 100.00 · المتحمّل: الشركة');
  expect($('[data-testid="choice-effect-technician"]').textContent).toBe('التعويض: 0.00 · المتحمّل: الفني');
  await click($('input[value="company"]'));
  await change($('textarea[name="finalReason"]'), 'Zamil policy');
  await click($('button[data-action="finalize"]'));
  expect(repository.finalize).toHaveBeenCalledWith(11, { expectedVersion: 3, choice: 'company', reason: 'Zamil policy' }, 'k-1');
});

test('cancel is offered only while recorded and needs a reason of 3+ characters', async () => {
  repository.cancel.mockResolvedValue({});
  await show({});
  expect($('button[data-action="cancel"]').disabled).toBe(true);
  await change($('input[name="cancelReason"]'), 'recorded twice');
  await click($('button[data-action="cancel"]'));
  expect(repository.cancel).toHaveBeenCalledWith(11, { expectedVersion: 3, reason: 'recorded twice' }, 'k-1');
  for (const status of ['submitted', 'zamil_partial', 'zamil_rejected', 'zamil_approved', 'final', 'cancelled']) {
    await remount();
    await show({ status, zamilRequestNumber: 'ZR-1', approvedAmount: '50.00' });
    expect($('button[data-action="cancel"]')).toBeNull();
  }
});

test('a 409 reloads the panel and shows the common conflict text', async () => {
  repository.submit.mockRejectedValue(fail('INST_VERSION_CONFLICT'));
  await show({});
  await change($('input[name="zamilRequestNumber"]'), 'ZR-2');
  await click($('button[data-action="submit"]')); await tick();
  expect(repository.claim).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]').textContent).toBe('تغيّرت البيانات وأُعيد تحميلها. راجع ثم أعد المحاولة.');
});

test('read-only (admin, or finance writes off) shows no action, only the receipt and history', async () => {
  for (const status of ['recorded', 'submitted', 'zamil_partial', 'zamil_approved']) {
    await remount();
    await show({ status, zamilRequestNumber: 'ZR-1', approvedAmount: '50.00' }, { readOnly: true });
    expect(actionButtons()).toEqual([]);
    expect($('button[data-action="receipt"]')).not.toBeNull();
  }
});

test('a final claim shows its outcome, reimbursement and bearer, and no action', async () => {
  await show({ status: 'final', zamilRequestNumber: 'ZR-1', approvedAmount: '80.00', outcome: 'partial', reimbursementAmount: '80.00', bearer: 'technician', finalReason: 'overuse' });
  expect($('[data-testid="copper-final"]').textContent).toBe('النتيجة: جزئية · التعويض: 80.00 · المتحمّل: الفني · overuse');
  expect(actionButtons()).toEqual([]);
});

test('the approved amount cannot exceed 100000.00, the aw_parse_money limit of inst_record_copper_decision', async () => {
  expect(decisionError('approved', '100000.00', '100.00', true)).toBe('');
  expect(decisionError('approved', '100000.01', '100.00', true)).toContain('الحد الأعلى');
  expect(decisionError('partial', '100000.01', '200000.00', true)).toContain('الحد الأعلى');
  await show({ status: 'submitted', zamilRequestNumber: 'ZR-1' });
  await change($('input[name="approvedAmount"]'), '100000.01');
  expect($('[data-testid="decision-error"]').textContent).toContain('100000.00');
  expect($('button[data-action="decision"]').disabled).toBe(true);
});

test('while a submit with an uncertain outcome holds its lock, the cancel on the same claim is blocked', async () => {
  repository.submit.mockRejectedValue(fail('AW_V2_UNAVAILABLE', 503));
  await show({});
  await change($('input[name="cancelReason"]'), 'recorded twice');
  expect($('button[data-action="cancel"]').disabled).toBe(false);
  await change($('input[name="zamilRequestNumber"]'), 'ZR-3');
  await click($('button[data-action="submit"]')); await tick();
  expect($('button[data-action="submit"]').disabled).toBe(false); // the held command may retry with the same key
  expect($('button[data-action="cancel"]').disabled).toBe(true);
  await click($('button[data-action="cancel"]'));
  expect(repository.cancel).not.toHaveBeenCalled();
});

test('a rejected claim shows «—» for the approved amount, not 0.00', async () => {
  await show({ status: 'zamil_rejected', zamilRequestNumber: 'ZR-1', approvedAmount: '0.00' });
  expect($('[data-testid="copper-claim-header"]').textContent).toContain('المعتمد: —');
  expect($('[data-testid="copper-claim-header"]').textContent).not.toContain('المعتمد: 0.00');
});
