import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AdditionalWorkReview from './AdditionalWorkReview';
import repository from '../../repositories/additionalWorksRepository';

jest.mock('../../repositories/additionalWorksRepository', () => ({ __esModule: true, default: { getAccounting: jest.fn(), decide: jest.fn(), void: jest.fn(), photoUrl: jest.fn(), download: jest.fn() } }));
URL.createObjectURL = jest.fn(() => 'blob:secure'); URL.revokeObjectURL = jest.fn();
global.IS_REACT_ACT_ENVIRONMENT = true;
let host; let root;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const fixture = overrides => ({ id: 3, requestNumber: 'AW-2026-000003', status: 'submitted', version: 1, canDecide: true, proposedTotal: 230, approvedTotal: null, collectedAmount: 200, order: { reference: 'SO-41', customerName: 'Customer', city: 'Riyadh' }, technician: { name: 'Team A' }, files: [], events: [], lines: [{ id: 31, labelAr: 'عمل اختبار', labelEn: 'Test work', unitAr: 'وحدة', unitEn: 'unit', quantity: 2, referenceUnitPrice: 100, proposedUnitPrice: 100, approvedUnitPrice: null, priceSource: 'catalog' }], ...overrides });
const dialog = () => document.querySelector('.aw-review');
const setValue = (element, value) => act(() => {
  const proto = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
  element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
const submit = async () => { await act(async () => { dialog().querySelector('[data-aw-decision]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); }); };
const render = async props => { await act(async () => { root.render(<AdditionalWorkReview requestId={3} lang="en" onClose={() => {}} {...props} />); await flush(); }); };
beforeEach(() => { jest.clearAllMocks(); repository.getAccounting.mockResolvedValue(fixture()); repository.decide.mockResolvedValue({}); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

test('keeps work and quantity read-only and requires a reason for every approved price change', async () => {
  await render();
  expect(dialog().textContent).toContain('Quantity: 2');
  expect(dialog().querySelector('[name="quantity"]')).toBeNull();
  setValue(dialog().querySelector('[data-aw-price="31"]'), '120');
  setValue(dialog().querySelector('[name="decisionAction"]'), 'approve'); await submit();
  expect(repository.decide).not.toHaveBeenCalled();
  expect(dialog().querySelector('[role="alert"]').textContent).toContain('Explain every price');
  setValue(dialog().querySelector('[data-aw-price-reason="31"]'), 'Accounting verified final rate'); await submit();
  expect(repository.decide).toHaveBeenCalledWith(3, { expectedVersion: 1, action: 'approve', note: '', linePrices: [{ lineId: 31, approvedUnitPrice: 120, reason: 'Accounting verified final rate' }] });
});

test('requires a return reason and never sends accounting quantity edits', async () => {
  await render(); setValue(dialog().querySelector('[name="decisionAction"]'), 'return'); await submit();
  expect(repository.decide).not.toHaveBeenCalled();
  setValue(dialog().querySelector('[name="decisionNote"]'), 'Correct the performed quantity'); await submit();
  expect(repository.decide).toHaveBeenCalledWith(3, { expectedVersion: 1, action: 'return', note: 'Correct the performed quantity' });
});

test('reloads a 409 version conflict and requires a fresh decision rather than replaying stale prices', async () => {
  repository.getAccounting.mockResolvedValueOnce(fixture()).mockResolvedValue(fixture({ version: 2 }));
  repository.decide.mockRejectedValueOnce({ response: { status: 409, data: { code: 'ADDITIONAL_WORK_VERSION_CONFLICT' } } });
  await render(); setValue(dialog().querySelector('[name="decisionAction"]'), 'approve'); await submit();
  expect(repository.getAccounting).toHaveBeenCalledTimes(2);
  expect(dialog().textContent).toContain('Review the reloaded version');
  expect(dialog().querySelector('[name="decisionAction"]').value).toBe('');
  expect(repository.decide).toHaveBeenCalledTimes(1);
  setValue(dialog().querySelector('[name="decisionAction"]'), 'approve'); await submit();
  expect(repository.decide.mock.calls[1][1].expectedVersion).toBe(2);
});

test('honors canDecide=false, and only admin may void an approved request', async () => {
  repository.getAccounting.mockResolvedValue(fixture({ status: 'approved', canDecide: false, approvedTotal: 230 }));
  await render();
  expect(dialog().querySelector('[name="decisionAction"]')).toBeNull();
  await act(async () => { Array.from(dialog().querySelectorAll('button')).find(button => button.textContent === 'Download approved certificate').click(); await flush(); });
  expect(repository.download).toHaveBeenCalledWith(3, 'certificate');
  await act(async () => { root.render(<AdditionalWorkReview requestId={3} lang="en" role="admin" onClose={() => {}} />); await flush(); });
  expect(Array.from(dialog().querySelector('[name="decisionAction"]').options).map(option => option.value)).toEqual(['', 'void']);
});

test('retrieves photos through the authorized repository and revokes object URLs', async () => {
  repository.photoUrl.mockResolvedValue('blob:secure-photo'); repository.getAccounting.mockResolvedValue(fixture({ files: [{ id: 9, fileName: 'evidence.jpg', kind: 'after' }] }));
  await render(); expect(repository.photoUrl).toHaveBeenCalledWith(3, 9);
  expect(dialog().querySelector('img').getAttribute('src')).toBe('blob:secure-photo');
  await act(async () => root.unmount()); root = createRoot(host);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:secure-photo');
});
