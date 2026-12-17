import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import DaftraClients, { createPayload, formFromClient } from './DaftraClients';
import daftra from '../../repositories/daftraClientsRepository';
import useAwStatus from '../../hooks/useAwStatus';

let mockKey = 0;
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => { mockKey += 1; return `k-${mockKey}`; }, default: {} }));
jest.mock('../../repositories/daftraClientsRepository', () => ({ __esModule: true, default: { status: jest.fn(), queue: jest.fn(), decide: jest.fn(), createAccount: jest.fn(), pull: jest.fn() } }));
jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
const setValue = (el, value) => act(() => { const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); });
let container; let root;
const $ = (selector) => container.querySelector(selector);
const click = (selector) => act(async () => { $(selector).click(); await flush(); });
const render = async (props) => act(async () => { root.render(<DaftraClients lang="ar" readOnly={false} {...props} />); await flush(); });

const zamil = { daftraClientId: 9901, clientNumber: '000012', type: 3, businessName: 'شركة الزامل', vatNumber: '300465784610003', crNumber: null, address: {} };
const account = { id: 3, kind: 'company', legalName: 'شركة الزامل للمكيفات', vatNumber: '300465784610003', crNumber: '1010101010', version: 2 };
const suggestion = { id: 12, status: 'suggested', matchRule: 'M2', crMissing: true, version: 1, client: zamil, account };
const STATUS = { lastRun: { id: 4, status: 'complete', startedAt: '2026-12-17T03:02:00Z', finishedAt: '2026-12-17T03:03:00Z', errorCode: null },
  lastCompleteAt: '2026-12-17T03:03:00Z', counts: { suggested: 1, needsReview: 0, linked: 5, conflict: 0, unmatched: 2, missing: 0, individuals: 56 }, configured: true };
const lists = { suggested: [suggestion], unmatched: [{ ...zamil, daftraClientId: 9905, businessName: 'مؤسسة البدائع', vatNumber: null, address: { city: 'الرياض' } }] };

beforeEach(() => {
  mockKey = 0;
  jest.clearAllMocks();
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true, daftraSync: true });
  daftra.status.mockResolvedValue(STATUS);
  daftra.queue.mockImplementation(async (list) => ({ list, items: lists[list] || [], nextCursor: null }));
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('shows the last pull, list counts and a suggestion with both sides and the CR-missing note', async () => {
  await render();
  expect(daftra.queue).toHaveBeenCalledWith('suggested', null);
  expect($('[data-tab="suggested"]').textContent).toContain('(1)');
  expect($('[data-tab="unmatched"]').textContent).toContain('(2)');
  expect($('[data-field="last-run"]').textContent).toContain('مكتمل');
  const item = $('[data-item="l-12"]');
  expect(item.textContent).toContain('شركة الزامل');
  expect(item.textContent).toContain('شركة الزامل للمكيفات');
  expect(item.querySelector('[data-rule="M2"]').textContent).toContain('السجل التجاري ناقص');
  expect(container.textContent).toContain('تقرأ من دفترة فقط');
});

test('confirm needs no reason; reject needs one; each decision sends the version and a key', async () => {
  daftra.decide.mockResolvedValue({ status: 'linked' });
  await render();
  expect($('[data-item="l-12"] button[data-action="reject"]').disabled).toBe(true);
  await click('[data-item="l-12"] button[data-action="confirm"]');
  expect(daftra.decide).toHaveBeenCalledWith(12, { expectedVersion: 1, decision: 'confirm' }, 'k-1');
  expect(daftra.status).toHaveBeenCalledTimes(2);
  setValue($('input[name="reason-12"]'), 'شركة أخرى');
  expect($('[data-item="l-12"] button[data-action="reject"]').disabled).toBe(false);
  await click('[data-item="l-12"] button[data-action="reject"]');
  expect(daftra.decide).toHaveBeenLastCalledWith(12, { expectedVersion: 1, decision: 'reject', reason: 'شركة أخرى' }, 'k-2');
});

test('a retryable failure keeps the key for the same decision; another decision starts a new key', async () => {
  daftra.decide.mockRejectedValueOnce({ response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } }).mockResolvedValue({ status: 'linked' });
  await render();
  await click('[data-item="l-12"] button[data-action="confirm"]');
  await click('[data-item="l-12"] button[data-action="confirm"]');
  expect(daftra.decide.mock.calls.map((c) => c[2])).toEqual(['k-1', 'k-1']);
  daftra.decide.mockRejectedValueOnce({ response: { status: 503, data: { code: 'AW_V2_UNAVAILABLE' } } });
  await click('[data-item="l-12"] button[data-action="confirm"]');
  setValue($('input[name="reason-12"]'), 'ليست الشركة نفسها');
  await click('[data-item="l-12"] button[data-action="reject"]');
  expect(daftra.decide.mock.calls.at(-1)[2]).not.toBe(daftra.decide.mock.calls.at(-2)[2]);
});

test('create account is prefilled from Daftra, needs the city, and sends a company payload', async () => {
  daftra.createAccount.mockResolvedValue({ accountId: 77, replayed: false });
  await render();
  await click('[data-tab="unmatched"]');
  expect(daftra.queue).toHaveBeenLastCalledWith('unmatched', null);
  await click('[data-item="c-9905"] button[data-action="create-account"]');
  expect($('input[name="legalName"]').value).toBe('مؤسسة البدائع');
  expect($('input[name="city"]').value).toBe('الرياض');
  setValue($('input[name="city"]'), '');
  expect($('button[data-action="save-daftra-account"]').disabled).toBe(true);
  setValue($('input[name="city"]'), 'الدمام');
  setValue($('input[name="line"]'), 'حي الشاطئ');
  await act(async () => { $('form[data-form="daftra-account"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(daftra.createAccount).toHaveBeenCalledWith(9905, { kind: 'company', legalName: 'مؤسسة البدائع', vatStatus: 'unknown',
    address: { city: 'الدمام', line: 'حي الشاطئ' }, invoiceChannel: 'email', invoiceRecipient: '', paymentTermsDays: 30, status: 'active' }, 'k-1');
  expect($('form[data-form="daftra-account"]')).toBeNull();
});

test('pull now starts a run and explains what happens; too soon shows the server reason', async () => {
  daftra.pull.mockResolvedValueOnce({ runId: 5, status: 'running' })
    .mockRejectedValueOnce({ response: { status: 409, data: { code: 'DAFTRA_PULL_TOO_SOON' } } });
  await render();
  await click('button[data-action="pull"]');
  expect(daftra.pull).toHaveBeenCalledWith('k-1');
  expect($('[data-notice="ok"]').textContent).toContain('بدأ الجلب');
  await click('button[data-action="pull"]');
  expect(container.querySelector('[role="alert"]').textContent).toContain('خمس دقائق');
});

test('the admin view is read-only and an unconfigured connection disables the pull', async () => {
  await render({ readOnly: true });
  expect($('button[data-action="pull"]')).toBeNull();
  expect($('button[data-action="confirm"]')).toBeNull();
  await act(async () => root.unmount());
  root = createRoot(container);
  daftra.status.mockResolvedValue({ ...STATUS, configured: false });
  await render();
  expect($('button[data-action="pull"]').disabled).toBe(true);
  expect($('[data-hint="not-configured"]')).not.toBeNull();
});

test('writes switched off disables every action', async () => {
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: false, daftraSync: true });
  await render();
  expect($('button[data-action="pull"]').disabled).toBe(true);
  expect($('[data-item="l-12"] button[data-action="confirm"]').disabled).toBe(true);
});

test('form helpers keep only valid identity fields and never send empty optional keys', () => {
  const form = formFromClient({ businessName: 'شركة', vatNumber: '300465784610003', crNumber: '1010101010', address: { line1: 'شارع', line2: 'مبنى 4', city: 'جدة' } });
  expect(form).toEqual({ legalName: 'شركة', legalNameEn: '', vatStatus: 'registered', vatNumber: '300465784610003', crNumber: '1010101010', city: 'جدة', line: 'شارع، مبنى 4' });
  expect(createPayload({ ...form, crNumber: '', legalNameEn: ' ' })).not.toHaveProperty('crNumber');
  expect(createPayload({ ...form, vatNumber: '٣٠٠٤٦٥٧٨٤٦١٠٠٠٣' }).vatNumber).toBe('300465784610003');
});
