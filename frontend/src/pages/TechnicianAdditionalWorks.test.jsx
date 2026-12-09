import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import TechnicianAdditionalWorks from './TechnicianAdditionalWorks';
import repository from '../repositories/additionalWorksRepository';
import coreRepository from '../repositories/coreRepository';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('../hooks/useAwStatus', () => ({ __esModule: true, default: () => ({ loading: false, awHttp: false, awWrites: false, financeHttp: false, financeWrites: false, isSystemOwner: false }) }));
jest.mock('../components/additionalWorks/AdditionalWorkForm', () => ({
  __esModule: true,
  default: ({ order }) => <form data-testid="aw-form" data-order={String(order.id)} />,
}));
jest.mock('../repositories/additionalWorksRepository', () => ({ __esModule: true, default: {
  listTechnician: jest.fn(), getTechnician: jest.fn(), photoUrl: jest.fn(), download: jest.fn(),
} }));
jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: {
  technicians: { getOrderById: jest.fn() },
} }));

global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const renderAt = async (path) => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[path]}><Routes>
      <Route path="/technician/orders/:orderId/additional-works" element={<TechnicianAdditionalWorks view="create" />} />
      <Route path="/technician/additional-works" element={<TechnicianAdditionalWorks />} />
    </Routes></MemoryRouter>);
    await flush();
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  repository.listTechnician.mockResolvedValue({ items: [], nextCursor: null });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('create route loads the order and shows the form for an eligible order', async () => {
  coreRepository.technicians.getOrderById.mockResolvedValue({ id: 41, soId: 'SO-41', status: 'completed' });
  await renderAt('/technician/orders/41/additional-works');
  expect(coreRepository.technicians.getOrderById).toHaveBeenCalledWith('41');
  expect(container.querySelector('[data-testid="aw-form"]').dataset.order).toBe('41');
  expect(repository.listTechnician).not.toHaveBeenCalled();
});

test('create route refuses an order that is not in transit or completed', async () => {
  coreRepository.technicians.getOrderById.mockResolvedValue({ id: 42, soId: 'SO-42', status: 'pending' });
  await renderAt('/technician/orders/42/additional-works');
  expect(container.querySelector('[data-testid="aw-form"]')).toBeNull();
  expect(container.textContent).toContain('The service order must be in transit or completed.');
});

test('list route reads the scoped technician list', async () => {
  repository.listTechnician.mockResolvedValue({ items: [{ id: 3, requestNumber: 'AW-2026-000003', orderReference: 'SO-41', city: 'Riyadh', technicianName: 'Team A', status: 'returned_for_correction', proposedTotal: 115 }], nextCursor: null });
  await renderAt('/technician/additional-works');
  expect(repository.listTechnician).toHaveBeenCalledWith({ status: '' });
  expect(container.textContent).toContain('AW-2026-000003');
});
