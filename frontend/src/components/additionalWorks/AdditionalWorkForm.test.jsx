import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AdditionalWorkForm from './AdditionalWorkForm';
import repository from '../../repositories/additionalWorksRepository';

jest.mock('../../repositories/additionalWorksRepository', () => ({ __esModule: true, default: {
  catalog: jest.fn(), submit: jest.fn(), getTechnician: jest.fn(), resubmit: jest.fn(), uploadFile: jest.fn(),
} }));
global.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });
let host, root;
const change = (element, value) => act(() => {
  const type = element.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(element, value);
  element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
beforeEach(() => {
  jest.clearAllMocks();
  repository.catalog.mockResolvedValue({ catalogVersion: 1, vatRate: 0.15, items: [{ id: 7, labelAr: 'تمديد مواسير', unitAr: 'متر', referenceUnitPrice: 100, maxQuantity: 10, quantityKind: 'integer', status: 'active' }] });
  repository.getTechnician.mockResolvedValue({ id: 9, status: 'submitted', requestNumber: 'AW-2026-000009' });
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

test('sends normalized inputs without trusting browser totals and preserves a retry command and key', async () => {
  repository.submit.mockRejectedValueOnce({ response: { status: 503, data: { code: 'ADDITIONAL_WORKS_UNAVAILABLE' } } })
    .mockResolvedValueOnce({ id: 9 });
  const saved = jest.fn();
  await act(async () => root.render(<AdditionalWorkForm order={{ id: 'ORD-41' }} lang="ar" onSaved={saved} />));
  change(host.querySelector('[data-aw-item]'), '7');
  change(host.querySelector('[data-aw-quantity]'), '٢');
  change(host.querySelector('[data-aw-collected]'), '٢٣٠');
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(repository.submit).toHaveBeenCalledTimes(1);
  const [id, payload, key] = repository.submit.mock.calls[0];
  expect(id).toBe('ORD-41'); expect(key).toMatch(/^[0-9a-f-]{36}$/);
  expect(payload).toEqual({ lines: [{ catalogItemId: 7, quantity: 2, proposedUnitPrice: 100 }], collectedAmount: 230, technicianNote: '' });
  expect(host.querySelector('[data-aw-quantity]').matches(':disabled')).toBe(true);
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(repository.submit.mock.calls[1]).toEqual([id, payload, key]);
  expect(saved).toHaveBeenCalledWith(expect.objectContaining({ id: 9 }));
});

test('requires a reason when overriding a catalog reference price', async () => {
  await act(async () => root.render(<AdditionalWorkForm order={{ id: 'ORD-41' }} lang="ar" />));
  change(host.querySelector('[data-aw-item]'), '7');
  change(host.querySelector('[data-aw-price]'), '90');
  change(host.querySelector('[data-aw-collected]'), '0');
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(repository.submit).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]').textContent).toContain('سبب');
});

test('installation items are not offered as extra work', async () => {
  repository.catalog.mockResolvedValue({ catalogVersion: 1, vatRate: 0.15, items: [
    { id: 7, labelAr: 'تمديد مواسير', unitAr: 'متر', referenceUnitPrice: 100, maxQuantity: 10, quantityKind: 'integer', status: 'active', kind: 'extra' },
    { id: 8, labelAr: 'تركيب سبليت', unitAr: 'وحدة', referenceUnitPrice: 150, maxQuantity: 5, quantityKind: 'integer', status: 'active', kind: 'installation', acType: 'split' },
  ] });
  await act(async () => root.render(<AdditionalWorkForm order={{ id: 'ORD-41' }} lang="ar" />));
  const labels = Array.from(host.querySelector('[data-aw-item]').options).map(option => option.textContent);
  expect(labels).toContain('تمديد مواسير');
  expect(labels).not.toContain('تركيب سبليت');
});
