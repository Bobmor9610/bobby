import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../../../repositories/coreRepository';
import ZamilExportReconcilePanel from './ZamilExportReconcilePanel';

jest.mock('react-router-dom', () => ({ Link: ({ to, children }) => <a href={to}>{children}</a> }), { virtual: true });
jest.mock('../../../repositories/coreRepository', () => ({
  __esModule: true,
  default: { operations: { reconcileZamilExport: jest.fn() } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

async function upload(text) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => { root.render(<ZamilExportReconcilePanel lang="ar" ordersPath="/ops/orders" />); });
  const input = host.querySelector('input[type="file"]');
  Object.defineProperty(input, 'files', { configurable: true, value: [{ text: async () => text }] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  return { host, cleanup: () => { act(() => root.unmount()); host.remove(); } };
}

afterEach(() => jest.clearAllMocks());

it('sends only references and statuses, and reports the comparison with a staleness warning', async () => {
  coreRepository.operations.reconcileZamilExport.mockResolvedValue({
    uniqueWorkOrders: 2, matched: 1, missingCount: 1, missing: ['101'], statusDifferenceCount: 1,
    statusDifferences: [{ wo: '100', orderId: 5, fileStatus: 'Completed', zamilStatus: 'Scheduled' }],
  });
  const { host, cleanup } = await upload('WO ID,Customer,Phone,Status\n100,Secret Name,0500000000,Completed\n101,Other,0500000001,Scheduled\n');
  expect(coreRepository.operations.reconcileZamilExport).toHaveBeenCalledWith([{ wo: '100', status: 'Completed' }, { wo: '101', status: 'Scheduled' }]);
  expect(JSON.stringify(coreRepository.operations.reconcileZamilExport.mock.calls)).not.toContain('Secret');
  expect(host.textContent).toContain('وُجد 1، ونقص 1، واختلفت حالة 1');
  expect(host.textContent).toContain('لقطة بتاريخ تنزيله');
  expect(host.querySelector('a').getAttribute('href')).toBe('/ops/orders/5');
  cleanup();
});

it('explains a wrong file without calling the server', async () => {
  const { host, cleanup } = await upload('a,b\n1,2\n');
  expect(coreRepository.operations.reconcileZamilExport).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]').textContent).toContain('ليس ملف تصدير الزامل');
  cleanup();
});
