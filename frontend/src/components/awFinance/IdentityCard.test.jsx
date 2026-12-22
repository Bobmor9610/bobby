import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import IdentityCard from './IdentityCard';
import finance from '../../repositories/financeRepository';
import { fieldError } from './identityRules';

let mockKey = 0;
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => { mockKey += 1; return `k-${mockKey}`; }, default: {} }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { identity: jest.fn(), previewIdentity: jest.fn(),
  approveIdentity: jest.fn(), retryIdentityWrite: jest.fn(), uploadEvidence: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
let container; let root;
const q = (s) => container.querySelector(s);
const setValue = (el, value) => act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true })); });
const click = (s) => act(async () => { q(s).click(); await flush(); });

const READ = { account: { id: 3, kind: 'company', version: 4, legalName: 'شركة أ', vatNumber: '399990000000113', crNumber: null, nationalAddress: null },
  state: 'needs_decision', current: null, history: [], sourceKeys: [], outbox: [], daftraConfigured: true,
  sources: [{ linkId: 1, linkStatus: 'linked', role: 'primary', client: { daftraClientId: 5, businessName: 'شركة أ - دفترة', vatNumber: '399990000000113' } },
    { linkId: 2, linkStatus: 'needs_review', role: 'primary', client: { daftraClientId: 76, businessName: 'شركة ب', vatNumber: '399990000000113' } }] };

beforeEach(async () => {
  mockKey = 0;
  Object.values(finance).forEach((f) => f.mockReset());
  finance.identity.mockResolvedValue(READ);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(<IdentityCard lang="ar" accountId={3} readOnly={false} canWrite />); await flush(); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

test('shows one row per field; differing sources are amber and missing required fields are red', () => {
  expect(container.querySelectorAll('[data-identity-row]').length).toBe(13);
  expect(q('[data-identity-row="legalName"]').dataset.state).toBe('choose');
  expect(q('[data-identity-row="vatNumber"]').dataset.state).toBe('agreed');
  expect(q('[data-identity-row="crNumber"]').dataset.state).toBe('missing');
});

test('approve stays disabled until fields, evidence and reason are complete; preview then approve sends one command', async () => {
  expect(q('[data-action="identity-preview"]').disabled).toBe(true);
  await click('[data-identity-row="legalName"] [data-option="rentit"]');
  const fill = { crNumber: '7010000011', 'nationalAddress.buildingNumber': '4416', 'nationalAddress.street': 'شارع 11',
    'nationalAddress.district': 'الصناعية', 'nationalAddress.city': 'الدمام', 'nationalAddress.postalCode': '32234', 'nationalAddress.additionalNumber': '7590' };
  for (const [k, v] of Object.entries(fill)) setValue(q(`[data-identity-row="${k}"] input[data-manual]`), v);
  await click('[data-daftra-primary="5"]');
  await click('[data-daftra-duplicate="76"]');
  setValue(q('input[data-source-keys]'), 'zamil');
  finance.previewIdentity.mockResolvedValue({ fieldErrors: {}, rentit: { changes: [{ field: 'crNumber', from: '', to: '7010000011' }] },
    daftra: { clientId: 5, before: {}, after: {}, changes: [{ field: 'bn2', from: '', to: '7010000011' }], previewToken: 'a'.repeat(64) }, duplicates: [] });
  await click('[data-action="identity-preview"]');
  expect(finance.previewIdentity).toHaveBeenCalledTimes(1);
  expect(q('[data-identity-preview]').textContent).toContain('السجل التجاري');
  expect(q('[data-action="identity-approve"]').disabled).toBe(true);
  const file = new File(['x'], 'po.pdf', { type: 'application/pdf' });
  await act(async () => { Object.defineProperty(q('input[data-evidence]'), 'files', { value: [file] });
    q('input[data-evidence]').dispatchEvent(new Event('change', { bubbles: true })); await flush(); });
  setValue(q('input[data-reason]'), 'أمر شراء 123');
  finance.uploadEvidence.mockResolvedValue({ fileId: 55 });
  finance.approveIdentity.mockResolvedValue({ ...READ, state: 'approved', replayed: false });
  await click('[data-action="identity-approve"]');
  expect(finance.uploadEvidence).toHaveBeenCalledWith('identity_evidence', file, 'k-1');
  const [id, body, key] = finance.approveIdentity.mock.calls[0];
  expect([id, key]).toEqual([3, 'k-1']);
  expect(body).toMatchObject({ daftraClientId: 5, duplicateDaftraClientIds: [76], sourceKeys: ['zamil'], evidenceFileId: 55,
    reason: 'أمر شراء 123', expectedVersion: 4, previewToken: 'a'.repeat(64) });
  expect(body.identity.crNumber).toBe('7010000011');
});

test('choosing a source fills the field and marks the choice', async () => {
  await click('[data-identity-row="legalName"] [data-option="rentit"]');
  expect(q('[data-identity-row="legalName"] input[data-manual]').value).toBe('شركة أ');
  expect(q('[data-identity-row="legalName"]').dataset.state).toBe('chosen');
  expect(q('[data-identity-row="legalName"] [data-option="rentit"]').getAttribute('aria-pressed')).toBe('true');
});

test('shows the Daftra write status and offers retry from needs_attention', async () => {
  finance.identity.mockResolvedValue({ ...READ, state: 'approved', current: { versionNo: 1, reason: 'PO', approvedByName: 'محاسب',
    approvedAt: '2026-12-19T10:00:00Z', evidenceFileName: 'po.pdf', daftraClientId: 5 },
    history: [{ id: 1, versionNo: 1, reason: 'PO', approvedByName: 'محاسب', approvedAt: '2026-12-19T10:00:00Z', evidenceFileName: 'po.pdf' }],
    outbox: [{ id: 9, status: 'needs_attention', lastError: 'DAFTRA_CHANGED_IN_DAFTRA', version: 3, before: { business_name: 'A' },
      daftraAfter: { business_name: 'B' }, payload: { business_name: 'C' } }] });
  await act(async () => { root.render(<IdentityCard lang="ar" accountId={3} readOnly={false} canWrite key="2" />); await flush(); });
  expect(q('[data-outbox-status="needs_attention"]')).not.toBeNull();
  expect(q('[data-identity-history]').textContent).toContain('po.pdf');
  finance.retryIdentityWrite.mockResolvedValue({ id: 9, status: 'queued' });
  await click('[data-action="identity-retry-accept"]');
  expect(finance.retryIdentityWrite).toHaveBeenCalledWith(3, 9, { expectedVersion: 3, acceptCurrentDaftra: true }, 'k-1');
});

test('read-only users see the card without any command', async () => {
  await act(async () => { root.render(<IdentityCard lang="ar" accountId={3} readOnly canWrite={false} key="ro" />); await flush(); });
  expect(q('[data-action="identity-preview"]')).toBeNull();
  expect(q('[data-action="identity-approve"]')).toBeNull();
});

test('when Daftra is off the card says so, offers no Daftra selection and previews RentIT only', async () => {
  finance.identity.mockResolvedValue({ ...READ, daftraConfigured: false });
  await act(async () => { root.render(<IdentityCard lang="en" accountId={3} readOnly={false} canWrite key="off" />); await flush(); });
  expect(q('[data-daftra-off]')).not.toBeNull();
  expect(q('[data-daftra-primary]')).toBeNull();
  const fill = { legalName: 'شركة أ', crNumber: '7010000011', 'nationalAddress.buildingNumber': '4416', 'nationalAddress.street': 's',
    'nationalAddress.district': 'd', 'nationalAddress.city': 'c', 'nationalAddress.postalCode': '32234', 'nationalAddress.additionalNumber': '7590' };
  for (const [k, v] of Object.entries(fill)) setValue(q(`[data-identity-row="${k}"] input[data-manual]`), v);
  finance.previewIdentity.mockResolvedValue({ fieldErrors: {}, rentit: { changes: [] }, daftra: null, duplicates: [] });
  await click('[data-action="identity-preview"]');
  expect(finance.previewIdentity.mock.calls[0][1]).toMatchObject({ daftraClientId: null, duplicateDaftraClientIds: [] });
  expect(q('[data-identity-preview]')).not.toBeNull();
});

test('a server error code is shown with the shared message text', async () => {
  finance.previewIdentity.mockRejectedValue({ response: { status: 409, data: { code: 'DAFTRA_CHANGED_SINCE_PREVIEW' } } });
  const fill = { crNumber: '7010000011', 'nationalAddress.buildingNumber': '4416', 'nationalAddress.street': 's',
    'nationalAddress.district': 'd', 'nationalAddress.city': 'c', 'nationalAddress.postalCode': '32234', 'nationalAddress.additionalNumber': '7590' };
  await click('[data-identity-row="legalName"] [data-option="rentit"]');
  for (const [k, v] of Object.entries(fill)) setValue(q(`[data-identity-row="${k}"] input[data-manual]`), v);
  await click('[data-action="identity-preview"]');
  expect(q('[role="alert"]').textContent).toContain('معاينة');
});

test('field rules match the server: Arabic digits, zero-width characters, upper-case short address', () => {
  expect(fieldError('vatNumber', [...'399990000000013'].map((d) => String.fromCharCode(0x0660 + Number(d))).join(''))).toBe('');
  expect(fieldError('crNumber', '70100\u200B00011')).toBe('');
  expect(fieldError('crNumber', '701-000-0011')).toBe('');
  expect(fieldError('nationalAddress.shortAddress', 'abcd1234')).toBe('');
  expect(fieldError('vatNumber', '299990000000013')).toBe('invalid');
  expect(fieldError('legalName', '  ')).toBe('required');
  expect(fieldError('legalName', 'ا')).toBe('invalid');
});

async function reachApprovable() {
  await click('[data-identity-row="legalName"] [data-option="rentit"]');
  const fill = { crNumber: '7010000011', 'nationalAddress.buildingNumber': '4416', 'nationalAddress.street': 's',
    'nationalAddress.district': 'd', 'nationalAddress.city': 'c', 'nationalAddress.postalCode': '32234', 'nationalAddress.additionalNumber': '7590' };
  for (const [k, v] of Object.entries(fill)) setValue(q(`[data-identity-row="${k}"] input[data-manual]`), v);
  setValue(q('input[data-source-keys]'), 'keya');
  finance.previewIdentity.mockResolvedValue({ fieldErrors: {}, rentit: { changes: [] }, daftra: { clientId: 5, before: {}, after: {}, changes: [],
    previewToken: 'b'.repeat(64) }, duplicates: [] });
  await click('[data-action="identity-preview"]');
  const file = new File(['x'], 'po.pdf', { type: 'application/pdf' });
  await act(async () => { Object.defineProperty(q('input[data-evidence]'), 'files', { value: [file] });
    q('input[data-evidence]').dispatchEvent(new Event('change', { bubbles: true })); await flush(); });
  setValue(q('input[data-reason]'), 'أمر شراء 456');
  finance.uploadEvidence.mockResolvedValue({ fileId: 7 });
}

test.each([
  ['DAFTRA_CHANGED_SINCE_PREVIEW', 'تغيّر سجل دفترة منذ المعاينة. اضغط «معاينة» من جديد.'],
  ['FIN_SOURCE_KEY_TAKEN', 'أحد مفاتيح مصدر الطلبات مستخدم في حساب آخر.'],
])('a 409 %s on approve keeps the typed form and requires a new preview', async (code, text) => {
  await reachApprovable();
  setValue(q('[data-identity-row="legalName"] input[data-manual]'), 'اسم مكتوب يدويا');
  finance.previewIdentity.mockClear();
  finance.approveIdentity.mockRejectedValue({ response: { status: 409, data: { code } } });
  // the typed name changed after the preview, so preview again before approving
  await click('[data-action="identity-preview"]');
  await click('[data-action="identity-approve"]');
  expect(q('[role="alert"]').textContent).toBe(text);
  expect(q('[data-identity-row="legalName"] input[data-manual]').value).toBe('اسم مكتوب يدويا');
  expect(q('input[data-reason]').value).toBe('أمر شراء 456');
  expect(q('input[data-source-keys]').value).toBe('keya');
  expect(q('[data-identity-row="crNumber"] input[data-manual]').value).toBe('7010000011');
  expect(finance.identity.mock.calls.length).toBeGreaterThan(1);
  expect(q('[data-identity-preview]')).toBeNull();
  expect(q('[data-action="identity-approve"]').disabled).toBe(true);
});

// ---- final review fixes ----
const ATTENTION = { ...READ, state: 'approved', current: { versionNo: 1, reason: 'PO', approvedByName: 'م', approvedAt: '2026-12-19T10:00:00Z', evidenceFileName: 'po.pdf', daftraClientId: 5 },
  outbox: [{ id: 9, status: 'needs_attention', lastError: 'DAFTRA_CHANGED_IN_DAFTRA', version: 3, daftraClientId: 5,
    before: { business_name: 'A', bn1: '399990000000013' },
    daftraAfter: { business_name: 'اسم يدوي', bn1: '399990000000013', address1: 'Manual Street' },
    payload: { business_name: 'شركة أ', bn1: '399990000000013', address1: '4416 شارع 11' } }] };
const renderWith = async (read, props = {}, lang = 'ar') => {
  finance.identity.mockResolvedValue(read);
  await act(async () => { root.render(<IdentityCard lang={lang} accountId={3} readOnly={false} canWrite key={`r${Math.random()}`} {...props} />); await flush(); });
};
const networkError = () => Object.assign(new Error('Network Error'), { response: undefined });

test('"RentIT only, no Daftra record" sends daftraClientId null and the preview has no Daftra part', async () => {
  await click('[data-identity-row="legalName"] [data-option="rentit"]');
  const fill = { crNumber: '7010000011', 'nationalAddress.buildingNumber': '4416', 'nationalAddress.street': 's',
    'nationalAddress.district': 'd', 'nationalAddress.city': 'c', 'nationalAddress.postalCode': '32234', 'nationalAddress.additionalNumber': '7590' };
  for (const [k, v] of Object.entries(fill)) setValue(q(`[data-identity-row="${k}"] input[data-manual]`), v);
  expect(q('[data-daftra-primary="5"]').getAttribute('aria-pressed')).toBe('true');
  expect(q('[data-daftra-none]').getAttribute('aria-pressed')).toBe('false');
  await click('[data-daftra-none]');
  expect(q('[data-daftra-none]').getAttribute('aria-pressed')).toBe('true');
  expect(q('[data-daftra-primary="5"]').getAttribute('aria-pressed')).toBe('false');
  finance.previewIdentity.mockResolvedValue({ fieldErrors: {}, rentit: { changes: [{ field: 'crNumber', from: '', to: '7010000011' }] }, daftra: null, duplicates: [] });
  await click('[data-action="identity-preview"]');
  expect(finance.previewIdentity.mock.calls[0][1]).toMatchObject({ daftraClientId: null });
  expect(q('[data-identity-preview]')).not.toBeNull();
  expect(q('[data-daftra-preview]')).toBeNull();
  const file = new File(['x'], 'po.pdf', { type: 'application/pdf' });
  await act(async () => { Object.defineProperty(q('input[data-evidence]'), 'files', { value: [file] });
    q('input[data-evidence]').dispatchEvent(new Event('change', { bubbles: true })); await flush(); });
  setValue(q('input[data-reason]'), 'أمر شراء 789');
  finance.uploadEvidence.mockResolvedValue({ fileId: 8 });
  finance.approveIdentity.mockResolvedValue({ ...READ, replayed: false });
  await click('[data-action="identity-approve"]');
  expect(finance.approveIdentity.mock.calls[0][1]).toMatchObject({ daftraClientId: null, previewToken: null });
});

test('a failed retry-accept does not freeze the plain Retry: it sends acceptCurrentDaftra false with a new key', async () => {
  await renderWith(ATTENTION);
  finance.retryIdentityWrite.mockRejectedValueOnce(networkError());
  await click('[data-action="identity-retry-accept"]');
  expect(finance.retryIdentityWrite.mock.calls[0]).toEqual([3, 9, { expectedVersion: 3, acceptCurrentDaftra: true }, 'k-1']);
  finance.retryIdentityWrite.mockResolvedValue({ id: 9, status: 'queued' });
  await click('[data-action="identity-retry"]');
  expect(finance.retryIdentityWrite.mock.calls[1]).toEqual([3, 9, { expectedVersion: 3, acceptCurrentDaftra: false }, 'k-2']);
});

test('needs_attention shows a mapped reason and a field-by-field comparison, never raw codes or JSON', async () => {
  await renderWith(ATTENTION);
  const text = q('[data-outbox-status="needs_attention"]').textContent;
  expect(text).toContain('عُدّل سجل دفترة يدويًا');
  expect(text).not.toContain('DAFTRA_CHANGED_IN_DAFTRA');
  expect(text).not.toMatch(/[{}"]/);
  expect(text).not.toMatch(/business_name|bn1|address1/);
  const rows = [...container.querySelectorAll('[data-compare-row]')];
  expect(rows.map((r) => r.dataset.compareRow)).toEqual(['business_name', 'bn1', 'address1']);
  const name = q('[data-compare-row="business_name"]').textContent;
  expect(name).toContain('اسم العميل');
  expect(name).toContain('اسم يدوي');
  expect(name).toContain('شركة أ');
  expect(q('[data-compare-row="bn1"]').dataset.same).toBe('true');
  expect(text).toContain('في دفترة الآن');
  expect(text).toContain('سيُكتب');
  expect(q('[data-action="identity-retry-accept"]').textContent).toBe('استبدال التعديل اليدوي في دفترة بالهوية المعتمدة');
});

test('the accept action and the comparison are worded in English too', async () => {
  await renderWith(ATTENTION, {}, 'en');
  expect(q('[data-action="identity-retry-accept"]').textContent).toBe('Replace the manual Daftra edit with the approved identity');
  expect(q('[data-outbox-status]').textContent).toContain('edited by hand');
  expect(q('[data-compare-row="bn1"]').textContent).toContain('VAT number');
});

test('preview lists use labels, bidi-safe values and an arrow that points the right way in each language', async () => {
  const preview = { fieldErrors: {}, rentit: { changes: [{ field: 'nationalAddress.city', from: 'Old', to: 'الدمام' }] },
    daftra: { clientId: 5, before: {}, after: {}, changes: [{ field: 'bn2', from: '', to: '7010000011' }], previewToken: 'c'.repeat(64) }, duplicates: [] };
  const fill = { legalName: 'شركة أ', crNumber: '7010000011', 'nationalAddress.buildingNumber': '4416', 'nationalAddress.street': 's',
    'nationalAddress.district': 'd', 'nationalAddress.city': 'c', 'nationalAddress.postalCode': '32234', 'nationalAddress.additionalNumber': '7590' };
  for (const lang of ['ar', 'en']) {
    await renderWith(READ, {}, lang);
    for (const [k, v] of Object.entries(fill)) setValue(q(`[data-identity-row="${k}"] input[data-manual]`), v);
    finance.previewIdentity.mockResolvedValue(preview);
    await click('[data-action="identity-preview"]');
    const text = q('[data-identity-preview]').textContent;
    expect(text).toContain(lang === 'ar' ? 'المدينة' : 'City');
    expect(text).toContain(lang === 'ar' ? 'السجل التجاري' : 'CR');
    expect(text).not.toContain('nationalAddress.city');
    expect(text).not.toContain('bn2');
    expect(text).toContain(lang === 'ar' ? '←' : '→');
    expect(text).not.toContain(lang === 'ar' ? '→' : '←');
    expect(q('[data-identity-preview] bdi[dir="auto"]')).not.toBeNull();
  }
});

test('a duplicate source cannot be made primary; an unconfirmed primary candidate points to the Daftra clients screen; sources are labelled in English', async () => {
  const dup = { ...READ, sources: [...READ.sources, { linkId: 3, linkStatus: 'needs_review', role: 'duplicate', client: { daftraClientId: 77, businessName: 'شركة ج', vatNumber: '399990000000113' } }] };
  await renderWith(dup, {}, 'en');
  expect(q('[data-daftra-primary="77"]').disabled).toBe(true);
  expect(q('[data-daftra-primary="76"]').disabled).toBe(true);
  expect(q('[data-link-hint="76"]').textContent).toContain('Daftra clients');
  expect(q('[data-link-hint="77"]')).toBeNull();
  expect(q('[data-link-hint="5"]')).toBeNull();
  expect(q('[data-identity-row="legalName"] [data-option="daftra-5"]').textContent).toContain('Daftra 5');
});

test('refresh after a conflict shows a failed read and still drops the preview', async () => {
  await reachApprovable();
  finance.approveIdentity.mockRejectedValue({ response: { status: 409, data: { code: 'AW_VERSION_CONFLICT' } } });
  finance.identity.mockRejectedValue({ response: { status: 503, data: {} } });
  await click('[data-action="identity-approve"]');
  expect(q('[data-identity-preview]')).toBeNull();
  expect(q('[role="alert"]').textContent.length).toBeGreaterThan(0);
  expect(q('[role="alert"]').textContent).toMatch(/دفترة|تعذّر|حاول|المحاولة/);
});

test('the Daftra client gone message does not claim a reload', () => {
  const { awV2Message } = require('../../utils/awV2');
  expect(awV2Message({ response: { status: 409, data: { code: 'DAFTRA_CLIENT_GONE' } } }, 'en')).not.toMatch(/reload/i);
  for (const code of ['DAFTRA_DUPLICATE_INVALID', 'DAFTRA_OUTBOX_NOT_RETRYABLE', 'DAFTRA_OUTBOX_NOT_FOUND', 'FIN_NOT_COMPANY', 'FIN_BRANCH_INVALID', 'DAFTRA_BEFORE_REQUIRED']) {
    const e = { response: { status: 409, data: { code } } };
    expect(awV2Message(e, 'ar')).not.toBe(awV2Message({ response: { status: 409, data: { code: 'NOPE' } } }, 'ar'));
    expect(awV2Message(e, 'en')).not.toBe(awV2Message({ response: { status: 409, data: { code: 'NOPE' } } }, 'en'));
  }
});

test('the outbox panel shows Daftra\'s own message after the mapped reason', async () => {
  const row = { ...ATTENTION.outbox[0], lastError: 'DAFTRA_HTTP_422', lastErrorDetail: 'The bn1 field is invalid' };
  await renderWith({ ...ATTENTION, outbox: [row] });
  const text = q('[data-outbox-status="needs_attention"]').textContent;
  expect(text).toContain('رفضت دفترة الطلب');
  expect(q('[data-outbox-status] bdi[dir="auto"][data-error-detail]').textContent).toBe('The bn1 field is invalid');
});

test('the replace-manual-edit action appears only when Daftra was edited by hand; plain Retry stays', async () => {
  const row = { ...ATTENTION.outbox[0], lastError: 'DAFTRA_VERIFY_MISMATCH' };
  await renderWith({ ...ATTENTION, outbox: [row] });
  expect(q('[data-action="identity-retry-accept"]')).toBeNull();
  expect(q('[data-action="identity-retry"]')).not.toBeNull();
});
