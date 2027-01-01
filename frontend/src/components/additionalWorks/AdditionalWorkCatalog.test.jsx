import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AdditionalWorkCatalog from './AdditionalWorkCatalog';
import repository from '../../repositories/additionalWorksRepository';
import { customerPaidOrdersApi } from '../../services/customerPaidOrdersApi';

jest.mock('../../repositories/additionalWorksRepository', () => ({ __esModule: true, default: { catalog: jest.fn(), saveCatalog: jest.fn() } }));
jest.mock('../../services/customerPaidOrdersApi', () => ({ __esModule: true, customerPaidOrdersApi: { status: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
let host; let root;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const setValue = (element, value) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
});
const render = async () => { await act(async () => { root.render(<AdditionalWorkCatalog lang="en" />); await flush(); }); };
const fillItem = () => {
  act(() => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Add item').click());
  for (const [key, value] of Object.entries({ code: 'extra_work', labelAr: 'عمل إضافي', labelEn: 'Extra work', unitAr: 'وحدة', unitEn: 'unit', referenceUnitPrice: '١٠٠٫٥٠', maxQuantity: '20' })) setValue(host.querySelector(`[name="${key}"]`), value);
};
const submit = async () => { await act(async () => { host.querySelector('[data-aw-catalog-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); }); };
beforeEach(() => { jest.clearAllMocks(); customerPaidOrdersApi.status.mockResolvedValue({ enabled: true }); repository.catalog.mockResolvedValue({ catalogVersion: 4, vatRate: 0.15, items: [] }); repository.saveCatalog.mockResolvedValue({ catalogVersion: 5, vatRate: 0.15, items: [] }); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

test('normalizes the entered price and submits the observed catalog version without seeding defaults', async () => {
  await render(); expect(repository.saveCatalog).not.toHaveBeenCalled(); fillItem(); await submit();
  expect(repository.saveCatalog).toHaveBeenCalledWith({ expectedCatalogVersion: 4, items: [{ code: 'extra_work', labelAr: 'عمل إضافي', labelEn: 'Extra work', unitAr: 'وحدة', unitEn: 'unit', referenceUnitPrice: 100.5, quantityKind: 'integer', maxQuantity: 20, requiresPhoto: false, status: 'active', sortOrder: 0, reason: '', kind: 'extra' }] });
});

test('reloads a conflicting catalog and discards the stale edit instead of overwriting another accountant', async () => {
  repository.catalog.mockResolvedValueOnce({ catalogVersion: 4, items: [] }).mockResolvedValue({ catalogVersion: 9, items: [] });
  repository.saveCatalog.mockRejectedValue({ response: { status: 409, data: { code: 'ADDITIONAL_WORK_CATALOG_VERSION_CONFLICT' } } });
  await render(); fillItem(); await submit();
  expect(repository.catalog).toHaveBeenCalledTimes(2); expect(host.querySelector('[data-aw-catalog-form]')).toBeNull();
  expect(host.textContent).toContain('Catalog version: 9'); expect(host.textContent).toContain('Review the latest version');
});

const pick = (name, value) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(host.querySelector(`select[name="${name}"]`), value);
  host.querySelector(`select[name="${name}"]`).dispatchEvent(new Event('change', { bubbles: true }));
});
const STORED = { id: 3, code: 'install_split', labelAr: 'تركيب سبليت', labelEn: 'Split install', unitAr: 'وحدة', unitEn: 'unit', referenceUnitPrice: 150, quantityKind: 'integer', maxQuantity: 20, requiresPhoto: false, status: 'active', sortOrder: 0, kind: 'installation', acType: 'split' };

test('a new installation item needs an AC type, chosen from the labelled list, and saves kind and acType', async () => {
  await render(); fillItem();
  expect(Array.from(host.querySelector('select[name="kind"]').options).map(option => option.textContent)).toEqual(['Extra work', 'Installation']);
  expect(host.querySelector('select[name="acType"]')).toBeNull();
  pick('kind', 'installation');
  await submit();
  expect(repository.saveCatalog).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]').textContent).toContain('AC type');
  pick('acType', 'window');
  await submit();
  expect(repository.saveCatalog.mock.calls[0][0].items[0]).toMatchObject({ kind: 'installation', acType: 'window' });
});

test('editing keeps the stored kind and AC type, and switching to extra drops the AC type', async () => {
  repository.catalog.mockResolvedValue({ catalogVersion: 4, items: [STORED] });
  await render();
  expect(host.querySelector('.aw-list-row').textContent).toContain('Installation · Split');
  act(() => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Edit item').click());
  expect(host.querySelector('select[name="kind"]').value).toBe('installation');
  expect(host.querySelector('select[name="acType"]').value).toBe('split');
  pick('kind', 'extra');
  await submit();
  const saved = repository.saveCatalog.mock.calls[0][0].items[0];
  expect(saved.kind).toBe('extra');
  expect(saved).not.toHaveProperty('acType');
});

test('Arabic kind labels', async () => {
  await act(async () => { root.render(<AdditionalWorkCatalog lang="ar" />); await flush(); });
  act(() => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'إضافة بند').click());
  expect(Array.from(host.querySelector('select[name="kind"]').options).map(option => option.textContent)).toEqual(['عمل إضافي', 'تركيب']);
});

describe('customer-paid orders switched off', () => {
  test('hides the kind and AC type selectors and saves a new item without kind', async () => {
    customerPaidOrdersApi.status.mockResolvedValue({ enabled: false });
    await render(); fillItem();
    expect(host.querySelector('select[name="kind"]')).toBeNull();
    expect(host.querySelector('select[name="acType"]')).toBeNull();
    await submit();
    const saved = repository.saveCatalog.mock.calls[0][0].items[0];
    expect(saved).not.toHaveProperty('kind');
    expect(saved).not.toHaveProperty('acType');
    expect(saved).toMatchObject({ code: 'extra_work', referenceUnitPrice: 100.5 });
  });

  test('editing a stored installation item keeps its kind by not sending kind or acType', async () => {
    customerPaidOrdersApi.status.mockResolvedValue({ enabled: false });
    repository.catalog.mockResolvedValue({ catalogVersion: 4, items: [STORED] });
    await render();
    act(() => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Edit item').click());
    expect(host.querySelector('select[name="kind"]')).toBeNull();
    await submit();
    const saved = repository.saveCatalog.mock.calls[0][0].items[0];
    expect(saved).toMatchObject({ id: 3, code: 'install_split' });
    expect(saved).not.toHaveProperty('kind');
    expect(saved).not.toHaveProperty('acType');
  });

  test('a failed status read behaves as switched off', async () => {
    customerPaidOrdersApi.status.mockRejectedValue(new Error('offline'));
    await render(); fillItem();
    expect(host.querySelector('select[name="kind"]')).toBeNull();
    await submit();
    expect(repository.saveCatalog.mock.calls[0][0].items[0]).not.toHaveProperty('kind');
  });
});
