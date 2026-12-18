import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/copperClaimsRepository';
import useAwStatus from '../../hooks/useAwStatus';
import TechnicianCopperSection, { COPPER_STATUS, isZamilOrder } from './TechnicianCopperSection';
import { COPPER_STATUS_WORDS as COPPER_WORDS } from '../installationAccounting/CopperClaimPanel';
import { byText, change, chooseFile, click, tick } from '../installationAccounting/testUi';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {} }));
jest.mock('../../repositories/copperClaimsRepository', () => ({ __esModule: true, default: {
  techList: jest.fn(), techRecord: jest.fn(), techCancel: jest.fn() } }));
jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const ZAMIL = { id: 42, providerId: 'zamil', orderSourceCode: '' };
const ON = { loading: false, awHttp: true, awWrites: true, financeHttp: true, installationHttp: true, installationCopper: true, financeWrites: true };
const claim = (over) => ({ claimId: 1, version: 2, status: 'recorded', meters: '3.50', receiptAmount: '120.00', reimbursementAmount: '0.00', ...over });
let container; let root;
beforeEach(() => {
  jest.clearAllMocks();
  useAwStatus.mockReturnValue(ON);
  repository.techList.mockResolvedValue({ items: [] });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const show = async (order = ZAMIL, lang = 'ar') => { await act(async () => root.render(<TechnicianCopperSection order={order} lang={lang} />)); await tick(); };
const q = (s) => container.querySelector(s);
const image = (size = 1000, type = 'image/jpeg') => { const f = new File(['x'], 'r.jpg', { type }); Object.defineProperty(f, 'size', { value: size }); return f; };
const fill = async ({ meters = '3.5', amount = '120', file = image(), note = '' } = {}) => {
  await change(q('input[name="copperMeters"]'), meters);
  await change(q('input[name="copperAmount"]'), amount);
  if (file) await chooseFile(q('input[name="copperFile"]'), file);
  if (note) await change(q('textarea[name="copperNote"]'), note);
};

test('an order is Zamil by provider id or order source code, as the SQL rule', () => {
  expect(isZamilOrder({ providerId: 'zamil' })).toBe(true);
  expect(isZamilOrder({ orderSourceCode: ' Zamil ' })).toBe(true);
  expect(isZamilOrder({ providerId: '', orderSourceCode: 'customer_service' })).toBe(false);
  expect(isZamilOrder(null)).toBe(false);
});

test('renders nothing while the status loads, when the copper flag is off, or when the order is not Zamil', async () => {
  useAwStatus.mockReturnValue({ loading: true, installationCopper: false });
  await show();
  expect(container.innerHTML).toBe('');
  useAwStatus.mockReturnValue({ ...ON, installationCopper: false });
  await show();
  expect(container.innerHTML).toBe('');
  useAwStatus.mockReturnValue(ON);
  await show({ id: 9, providerId: '', orderSourceCode: 'customer_service' });
  expect(container.innerHTML).toBe('');
  expect(repository.techList).not.toHaveBeenCalled();
  await show();
  expect(q('[data-section="copper"]')).not.toBeNull();
  expect(repository.techList).toHaveBeenCalledWith(42);
});

test('submit stays disabled until metres, amount and a valid receipt are given; on success the list reloads', async () => {
  repository.techRecord.mockResolvedValue({ claimId: 5 });
  await show();
  const submit = q('[data-action="copper-record"]');
  expect(submit.disabled).toBe(true);
  await fill({ file: null });
  expect(submit.disabled).toBe(true);
  await chooseFile(q('input[name="copperFile"]'), image(1000, 'image/gif'));
  expect(submit.disabled).toBe(true);
  await chooseFile(q('input[name="copperFile"]'), image(11 * 1024 * 1024));
  expect(submit.disabled).toBe(true);
  await change(q('input[name="copperMeters"]'), '600');
  const file = image();
  await chooseFile(q('input[name="copperFile"]'), file);
  expect(submit.disabled).toBe(true);
  await change(q('input[name="copperMeters"]'), '03.5');
  await change(q('textarea[name="copperNote"]'), 'مسافة إضافية');
  expect(submit.disabled).toBe(false);
  await click(submit);
  expect(repository.techRecord).toHaveBeenCalledWith(42, { file, meters: '3.50', receiptAmount: '120.00', note: 'مسافة إضافية' }, 'k-1');
  expect(repository.techList).toHaveBeenCalledTimes(2);
  expect(q('input[name="copperMeters"]').value).toBe('');
});

test('writes off: the form shows the off text and cannot be sent', async () => {
  useAwStatus.mockReturnValue({ ...ON, financeWrites: false });
  await show();
  await fill();
  expect(q('[data-action="copper-record"]').disabled).toBe(true);
  expect(container.textContent).toContain('الحفظ غير مفعّل حاليًا.');
});

test('the list shows each status in Arabic; final claims show the reimbursement amount', async () => {
  const statuses = ['recorded', 'submitted', 'zamil_approved', 'zamil_partial', 'zamil_rejected', 'final', 'cancelled'];
  repository.techList.mockResolvedValue({ items: statuses.map((status, i) => claim({ claimId: i + 1, status, reimbursementAmount: status === 'final' ? '95.50' : '0.00' })) });
  await show();
  const words = ['مسجّلة', 'مرفوعة للزامل – بانتظار القرار', 'موافقة الزامل – بانتظار القرار النهائي',
    'موافقة جزئية – بانتظار القرار النهائي', 'مرفوضة – بانتظار القرار النهائي', 'نهائية', 'ملغاة'];
  words.forEach((w, i) => expect(q(`[data-claim="${i + 1}"] [data-status]`).textContent).toBe(w));
  expect(q('[data-claim="6"]').textContent).toContain('95.50');
  expect(q('[data-claim="1"] [data-reimbursement]')).toBeNull();
  expect(q('[data-claim="1"] [data-meters]').textContent).toBe('3.50 م');
});

test('a recorded claim has «إلغاء» with a reason of at least 3 characters; other statuses have none', async () => {
  repository.techList.mockResolvedValue({ items: [claim(), claim({ claimId: 2, status: 'submitted' })] });
  repository.techCancel.mockResolvedValue({});
  await show();
  expect(byText(q('[data-claim="2"]'), 'button', 'إلغاء')).toBeUndefined();
  await click(byText(q('[data-claim="1"]'), 'button', 'إلغاء'));
  const confirm = q('[data-action="copper-cancel-confirm"]');
  await change(q('textarea[name="copperCancelReason"]'), 'خط');
  expect(confirm.disabled).toBe(true);
  await change(q('textarea[name="copperCancelReason"]'), 'خطأ في القياس');
  expect(confirm.disabled).toBe(false);
  await click(confirm);
  expect(repository.techCancel).toHaveBeenCalledWith(1, { expectedVersion: 2, reason: 'خطأ في القياس' }, 'k-1');
  expect(repository.techList).toHaveBeenCalledTimes(2);
});

test('a 409 on cancel shows the message and reloads the list', async () => {
  repository.techList.mockResolvedValue({ items: [claim()] });
  repository.techCancel.mockRejectedValue({ response: { status: 409, data: { code: 'INST_VERSION_CONFLICT' } } });
  await show();
  await click(byText(q('[data-claim="1"]'), 'button', 'إلغاء'));
  await change(q('textarea[name="copperCancelReason"]'), 'خطأ');
  await click(q('[data-action="copper-cancel-confirm"]'));
  expect(repository.techList).toHaveBeenCalledTimes(2);
  expect(q('[role="alert"]').textContent).toBe('تغيّرت البيانات وأُعيد تحميلها. راجع ثم أعد المحاولة.');
});

test('a refused record shows the copper error text from awV2Message', async () => {
  repository.techRecord.mockRejectedValue({ response: { status: 409, data: { code: 'INST_COPPER_NOT_ZAMIL' } } });
  await show();
  await fill();
  await click(q('[data-action="copper-record"]'));
  expect(q('[role="alert"]').textContent).toBe('مطالبة النحاس لطلبات الزامل فقط.');
});

test('in English the metres carry the unit m', async () => {
  repository.techList.mockResolvedValue({ items: [claim()] });
  await show(ZAMIL, 'en');
  expect(q('[data-claim="1"] [data-meters]').textContent).toBe('3.50 m');
});

test('any of the four copper read flags off hides the section (the Worker copper area, ruling C23)', async () => {
  for (const flag of ['awHttp', 'financeHttp', 'installationHttp', 'installationCopper']) {
    useAwStatus.mockReturnValue({ ...ON, [flag]: false });
    await show();
    expect(container.innerHTML).toBe('');
  }
  expect(repository.techList).not.toHaveBeenCalled();
});

test('AW writes off with finance writes on: the section is shown and writable', async () => {
  useAwStatus.mockReturnValue({ ...ON, awWrites: false });
  await show();
  expect(q('[data-section="copper"]')).not.toBeNull();
  await fill();
  expect(q('[data-action="copper-record"]').disabled).toBe(false);
  expect(container.textContent).not.toContain('الحفظ غير مفعّل حاليًا.');
});

test('finance writes off: the section is shown read-only with the saving-off text', async () => {
  useAwStatus.mockReturnValue({ ...ON, financeWrites: false });
  repository.techList.mockResolvedValue({ items: [claim()] });
  await show();
  expect(q('[data-section="copper"]')).not.toBeNull();
  await fill();
  expect(q('[data-action="copper-record"]').disabled).toBe(true);
  expect(byText(q('[data-claim="1"]'), 'button', 'إلغاء').disabled).toBe(true);
  expect(container.textContent).toContain('الحفظ غير مفعّل حاليًا.');
});

test('every status before final says the claim waits for the decision, in one grammatical form with the accountant side', () => {
  ['submitted', 'zamil_approved', 'zamil_partial', 'zamil_rejected'].forEach((s) => expect(COPPER_STATUS[s][0]).toContain('بانتظار'));
  expect(COPPER_STATUS.final[0]).toBe(COPPER_WORDS.final[0]);
  expect(COPPER_STATUS.cancelled[0]).toBe(COPPER_WORDS.cancelled[0]);
  expect(COPPER_STATUS.submitted[0].startsWith(COPPER_WORDS.submitted[0])).toBe(true);
  expect(COPPER_STATUS.zamil_approved[0]).toBe(COPPER_WORDS.zamil_approved[0]);
});

test('the receipt amount is capped at 100000.00 (aw_parse_money in inst_record_copper_claim); the error is announced', async () => {
  await show();
  await fill({ amount: '100000.01' });
  expect(q('[data-action="copper-record"]').disabled).toBe(true);
  const error = q('[data-field-error]');
  expect(error.getAttribute('role')).toBe('alert');
  expect(error.textContent).toBe('المبلغ أكبر من الحد الأعلى (100000.00 ر.س).');
  await change(q('input[name="copperAmount"]'), '100000.00');
  expect(q('[data-field-error]')).toBeNull();
  expect(q('[data-action="copper-record"]').disabled).toBe(false);
});
