import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianFilePage from './TechnicianFilePage';
import coreRepository from '../repositories/coreRepository';

jest.mock('react-router-dom', () => ({
  useParams: () => ({ technicianId: '10' }),
  useLocation: () => ({ state: { operationalDate: '2026-10-22' } }),
}));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { operations: { getReferenceData: jest.fn(), listOrdersForDate: jest.fn() } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

test('loads fresh remaining work and refreshes after an operational change', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  coreRepository.operations.getReferenceData.mockResolvedValue({ technicians: [
    { id: 10, name: 'Manager', teamRole: 'manager' },
    { id: 11, managerTechnicianId: 10, teamRole: 'member' },
    { id: 20, teamRole: 'manager' },
  ] });
  coreRepository.operations.listOrdersForDate.mockResolvedValue({ orders: [
    { id: 1, soId: 'SO-remaining', technicianId: 11, status: 'suspended', taskDate: '2026-10-22' },
    { id: 2, soId: 'SO-done', technicianId: 11, status: 'completed', taskDate: '2026-10-22' },
    { id: 3, soId: 'SO-other', technicianId: 20, status: 'pending', taskDate: '2026-10-22' },
  ], hasMore: false });
  await act(async () => root.render(<TechnicianFilePage />));
  expect(coreRepository.operations.listOrdersForDate).toHaveBeenCalledWith('2026-10-22', { pageSize: 100, maxPages: 50 });
  expect(host.textContent).toContain('SO-remaining');
  expect(host.textContent).not.toContain('SO-done');
  expect(host.textContent).not.toContain('SO-other');
  coreRepository.operations.listOrdersForDate.mockResolvedValue({ orders: [], hasMore: false });
  await act(async () => window.dispatchEvent(new Event('operations-updated')));
  expect(host.textContent).not.toContain('SO-remaining');
  expect(host.textContent).toContain('No remaining orders');
  act(() => root.unmount());
});
