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
  expect(q('[data-identity-preview]').textContent).toContain('bn2');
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
