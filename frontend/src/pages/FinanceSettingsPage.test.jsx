import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import FinanceSettingsPage from './FinanceSettingsPage';
import finance from '../repositories/financeRepository';
import useAwStatus from '../hooks/useAwStatus';

let mockKey = 0;
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar' }) }));
jest.mock('../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => { mockKey += 1; return `k-${mockKey}`; }, default: {} }));
jest.mock('../repositories/financeRepository', () => ({ __esModule: true, default: { supplierProfile: jest.fn(), saveSupplierProfile: jest.fn(), settings: jest.fn(), saveSettings: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => new Promise((r) => setTimeout(r, 0));
const OWNER = { loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true, isSystemOwner: true };
const SETTINGS = { version: 1, payoutOwnerThreshold: '0.00', lateCollectionMinutes: 30 };
const PROFILE = { name: 'شركة التركيب المحترف السريع', en: 'Altarkib Almuharif Alsarie Company' };
const failure = (status, code) => Object.assign(new Error(code || 'x'), { response: { status, data: code ? { code } : {} } });
let container; let root;
const setValue = (name, value) => act(() => {
  const el = container.querySelector(`input[name="${name}"]`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
const submit = (form) => act(async () => { container.querySelector(`form[data-form="${form}"]`).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
const click = (selector) => act(async () => { container.querySelector(selector).click(); await flush(); });
const render = () => act(async () => { root.render(<FinanceSettingsPage />); await flush(); });
const fillProfile = () => {
  setValue('legalNameAr', PROFILE.name); setValue('legalNameEn', PROFILE.en); setValue('vatNumber', '313011062100003'); setValue('crNumber', '7050108765');
  setValue('addressLine', 'حي الغدير، اللؤلؤ'); setValue('city', 'سيهات/القطيف'); setValue('postalCode', '32451');
};
const BODY = { legalNameAr: PROFILE.name, legalNameEn: PROFILE.en, brandNameAr: '', vatNumber: '313011062100003', crNumber: '7050108765',
  addressLine: 'حي الغدير، اللؤلؤ', city: 'سيهات/القطيف', postalCode: '32451', phone: '', email: '' };

beforeEach(() => {
  mockKey = 0;
  useAwStatus.mockReturnValue(OWNER);
  finance.supplierProfile.mockResolvedValue({ configured: false });
  finance.settings.mockResolvedValue(SETTINGS);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('a non-owner sees the owner-only text and the page reads nothing', async () => {
  useAwStatus.mockReturnValue({ ...OWNER, isSystemOwner: false });
  await render();
  expect(container.textContent).toContain('هذه الصفحة لمالك النظام فقط');
  expect(container.querySelector('form')).toBeNull();
  expect(finance.supplierProfile).not.toHaveBeenCalled();
  expect(finance.settings).not.toHaveBeenCalled();
});

test('the owner saves the company identity exactly as entered (nothing seeded), after a review step', async () => {
  finance.saveSupplierProfile.mockResolvedValue({ id: 1, version: 1 });
  await render();
  expect(container.querySelector('input[name="legalNameAr"]').value).toBe('');
  fillProfile();
  await submit('supplier');
  expect(finance.saveSupplierProfile).not.toHaveBeenCalled();
  expect(container.textContent).toContain(PROFILE.name);
  await click('button[data-action="profile-confirm"]');
  expect(finance.saveSupplierProfile).toHaveBeenCalledTimes(1);
  expect(finance.saveSupplierProfile).toHaveBeenCalledWith(BODY, 'k-1');
  expect(container.textContent).toContain('حُفظ الإصدار 1');
});

test('with the finance writes flag off the save buttons are disabled and the text says so', async () => {
  useAwStatus.mockReturnValue({ ...OWNER, financeWrites: false });
  await render();
  expect(container.textContent).toContain('الحفظ غير مفعّل حاليًا');
  expect(container.querySelector('button[data-action="profile-review"]').disabled).toBe(true);
  expect(container.querySelector('button[data-action="settings-save"]').disabled).toBe(true);
  await submit('supplier'); await submit('settings');
  expect(finance.saveSupplierProfile).not.toHaveBeenCalled();
  expect(finance.saveSettings).not.toHaveBeenCalled();
});

test('a failed submit shows a field-specific Arabic error and focuses the first invalid field', async () => {
  await render();
  fillProfile();
  setValue('vatNumber', '313011062100004'); setValue('crNumber', '12');
  await submit('supplier');
  const vat = container.querySelector('input[name="vatNumber"]');
  expect(document.activeElement).toBe(vat);
  expect(vat.getAttribute('aria-invalid')).toBe('true');
  expect(container.querySelector(`#${vat.getAttribute('aria-describedby')}`).textContent).toContain('الرقم الضريبي');
  expect(container.querySelector('input[name="crNumber"]').getAttribute('aria-invalid')).toBe('true');
  expect(container.querySelector('button[data-action="profile-confirm"]')).toBeNull();
  expect(finance.saveSupplierProfile).not.toHaveBeenCalled();
});

test('after an uncertain failure, Back and a second confirm resend the same key and body', async () => {
  finance.saveSupplierProfile.mockRejectedValueOnce(failure(503)).mockResolvedValueOnce({ id: 2, version: 2 });
  await render();
  fillProfile();
  await submit('supplier');
  await click('button[data-action="profile-confirm"]');
  await click('button[data-action="profile-back"]');
  await submit('supplier');
  await click('button[data-action="profile-confirm"]');
  expect(finance.saveSupplierProfile).toHaveBeenCalledTimes(2);
  expect(finance.saveSupplierProfile.mock.calls[1]).toEqual([BODY, 'k-1']);
  expect(container.textContent).toContain('حُفظ الإصدار 2');
});

test('an edit after an uncertain failure re-reads the profile and blocks the review until it succeeds', async () => {
  finance.saveSupplierProfile.mockRejectedValueOnce(failure(503));
  await render();
  fillProfile();
  await submit('supplier');
  await click('button[data-action="profile-confirm"]');
  await click('button[data-action="profile-back"]');
  let release;
  finance.supplierProfile.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const before = finance.supplierProfile.mock.calls.length;
  setValue('city', 'الدمام');
  expect(finance.supplierProfile.mock.calls.length).toBe(before + 1);
  expect(container.querySelector('button[data-action="profile-review"]').disabled).toBe(true);
  await act(async () => { release({ configured: true, version: 3, ...BODY }); await flush(); });
  expect(container.querySelector('button[data-action="profile-review"]').disabled).toBe(false);
  expect(container.textContent).toContain('قد يكون الحفظ السابق تم');
  expect(container.textContent).toContain('3');
});

test('a failed re-read keeps the review blocked and offers a retry', async () => {
  finance.saveSupplierProfile.mockRejectedValueOnce(failure(503));
  await render();
  fillProfile();
  await submit('supplier');
  await click('button[data-action="profile-confirm"]');
  await click('button[data-action="profile-back"]');
  finance.supplierProfile.mockRejectedValueOnce(failure(503));
  setValue('city', 'الدمام');
  await act(async () => { await flush(); });
  expect(container.querySelector('button[data-action="profile-review"]').disabled).toBe(true);
  finance.supplierProfile.mockResolvedValueOnce({ configured: true, version: 1, ...BODY });
  await click('button[data-action="profile-recheck"]');
  expect(container.querySelector('button[data-action="profile-review"]').disabled).toBe(false);
});

test('settings: the threshold is sent as two-decimal text and the minutes as an integer, with the stored version', async () => {
  finance.saveSettings.mockResolvedValue({ version: 2 });
  await render();
  setValue('payoutOwnerThreshold', '5000'); setValue('lateCollectionMinutes', '45');
  await submit('settings');
  expect(finance.saveSettings).toHaveBeenCalledWith({ expectedVersion: 1, payoutOwnerThreshold: '5000.00', lateCollectionMinutes: 45 }, 'k-1');
  expect(container.textContent).toContain('حُفظت الإعدادات');
});

test('settings: more than two decimals and out-of-range minutes are refused, not rounded', async () => {
  await render();
  setValue('payoutOwnerThreshold', '10.005'); setValue('lateCollectionMinutes', '1441');
  await submit('settings');
  expect(finance.saveSettings).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(container.querySelector('input[name="payoutOwnerThreshold"]'));
  expect(container.querySelector('input[name="lateCollectionMinutes"]').getAttribute('aria-invalid')).toBe('true');
  expect(container.querySelector('input[name="payoutOwnerThreshold"]').value).toBe('10.005');
});

test('settings: a 409 rebuilds the form from fresh data and keeps only the fields the user touched', async () => {
  finance.saveSettings.mockRejectedValueOnce(failure(409, 'AW_VERSION_CONFLICT')).mockResolvedValueOnce({ version: 3 });
  await render();
  setValue('payoutOwnerThreshold', '500');
  finance.settings.mockResolvedValue({ version: 2, payoutOwnerThreshold: '0.00', lateCollectionMinutes: 60 });
  await submit('settings');
  expect(container.querySelector('input[name="payoutOwnerThreshold"]').value).toBe('500');
  expect(container.querySelector('input[name="lateCollectionMinutes"]').value).toBe('60');
  await submit('settings');
  expect(finance.saveSettings).toHaveBeenCalledTimes(2);
  expect(finance.saveSettings.mock.calls[1]).toEqual([{ expectedVersion: 2, payoutOwnerThreshold: '500.00', lateCollectionMinutes: 60 }, 'k-2']);
});

test('settings: an unedited retry after an uncertain failure resends the same key and body; an edit re-reads first', async () => {
  finance.saveSettings.mockRejectedValueOnce(failure(503)).mockRejectedValueOnce(failure(503));
  await render();
  setValue('lateCollectionMinutes', '45');
  await submit('settings');
  await submit('settings');
  expect(finance.saveSettings.mock.calls.map((call) => call[1])).toEqual(['k-1', 'k-1']);
  expect(finance.saveSettings.mock.calls[1][0]).toEqual(finance.saveSettings.mock.calls[0][0]);
  let release;
  finance.settings.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  setValue('lateCollectionMinutes', '50');
  expect(container.querySelector('button[data-action="settings-save"]').disabled).toBe(true);
  await act(async () => { release({ version: 2, payoutOwnerThreshold: '0.00', lateCollectionMinutes: 45 }); await flush(); });
  expect(container.querySelector('button[data-action="settings-save"]').disabled).toBe(false);
  expect(container.querySelector('input[name="lateCollectionMinutes"]').value).toBe('50');
});

test('a settings conflict uses the owner-page wording, not the request wording', async () => {
  finance.saveSettings.mockRejectedValueOnce(failure(409, 'AW_VERSION_CONFLICT'));
  await render();
  setValue('lateCollectionMinutes', '45');
  await submit('settings');
  expect(container.textContent).toContain('تغيّرت البيانات من مستخدم آخر');
  expect(container.textContent).not.toContain('تغيّر الطلب');
});

test('a profile conflict rebuilds the form from the stored version and keeps only the touched fields', async () => {
  finance.supplierProfile.mockResolvedValue({ configured: true, version: 1, ...BODY });
  finance.saveSupplierProfile.mockRejectedValueOnce(failure(409, 'AW_VERSION_CONFLICT'));
  await render();
  setValue('city', 'الدمام');
  await submit('supplier');
  finance.supplierProfile.mockResolvedValue({ configured: true, version: 2, ...BODY, legalNameEn: 'Changed By Another Owner', city: 'الخبر' });
  await click('button[data-action="profile-confirm"]');
  expect(container.textContent).toContain('تغيّرت البيانات من مستخدم آخر');
  await click('button[data-action="profile-back"]');
  expect(container.querySelector('input[name="legalNameEn"]').value).toBe('Changed By Another Owner');
  expect(container.querySelector('input[name="city"]').value).toBe('الدمام');
  expect(container.textContent).toContain('2');
});

test('the page shows a loading state while the status loads and reads nothing', async () => {
  useAwStatus.mockReturnValue({ ...OWNER, loading: true });
  await render();
  expect(container.querySelector('[role="status"]').textContent).toContain('جارٍ التحميل');
  expect(container.querySelector('form')).toBeNull();
  expect(finance.supplierProfile).not.toHaveBeenCalled();
});

test('each form has its own in-flight guard: a profile save in flight does not block the settings save', async () => {
  let release;
  finance.saveSupplierProfile.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  finance.saveSettings.mockResolvedValue({ version: 2 });
  await render();
  fillProfile();
  await submit('supplier');
  await click('button[data-action="profile-confirm"]');
  expect(container.querySelector('button[data-action="profile-confirm"]').disabled).toBe(true);
  expect(container.querySelector('button[data-action="settings-save"]').disabled).toBe(false);
  setValue('lateCollectionMinutes', '45');
  await submit('settings');
  expect(finance.saveSettings).toHaveBeenCalledTimes(1);
  await act(async () => { release({ id: 1, version: 1 }); await flush(); });
  expect(container.textContent).toContain('حُفظ الإصدار 1');
});

test('the threshold has an owner help line that says what 0.00 means', async () => {
  await render();
  expect(container.querySelector('form[data-form="settings"]').textContent).toContain('0.00 تعني أن كل دفعة تحتاج تأكيد المالك');
});
