import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AdditionalWorkCatalog from './AdditionalWorkCatalog';
import repository from '../../repositories/additionalWorksRepository';

jest.mock('../../repositories/additionalWorksRepository', () => ({ __esModule: true, default: { catalog: jest.fn(), saveCatalog: jest.fn() } }));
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
beforeEach(() => { jest.clearAllMocks(); repository.catalog.mockResolvedValue({ catalogVersion: 4, vatRate: 0.15, items: [] }); repository.saveCatalog.mockResolvedValue({ catalogVersion: 5, vatRate: 0.15, items: [] }); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

test('normalizes the entered price and submits the observed catalog version without seeding defaults', async () => {
  await render(); expect(repository.saveCatalog).not.toHaveBeenCalled(); fillItem(); await submit();
  expect(repository.saveCatalog).toHaveBeenCalledWith({ expectedCatalogVersion: 4, items: [{ code: 'extra_work', labelAr: 'عمل إضافي', labelEn: 'Extra work', unitAr: 'وحدة', unitEn: 'unit', referenceUnitPrice: 100.5, quantityKind: 'integer', maxQuantity: 20, requiresPhoto: false, status: 'active', sortOrder: 0, reason: '' }] });
});

test('reloads a conflicting catalog and discards the stale edit instead of overwriting another accountant', async () => {
  repository.catalog.mockResolvedValueOnce({ catalogVersion: 4, items: [] }).mockResolvedValue({ catalogVersion: 9, items: [] });
  repository.saveCatalog.mockRejectedValue({ response: { status: 409, data: { code: 'ADDITIONAL_WORK_CATALOG_VERSION_CONFLICT' } } });
  await render(); fillItem(); await submit();
  expect(repository.catalog).toHaveBeenCalledTimes(2); expect(host.querySelector('[data-aw-catalog-form]')).toBeNull();
  expect(host.textContent).toContain('Catalog version: 9'); expect(host.textContent).toContain('Review the latest version');
});
