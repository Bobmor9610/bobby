import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OperationsDatePage from './OperationsDatePage';
import coreRepository from '../repositories/coreRepository';

jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'operations_manager' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en', isRTL: false }) }));
jest.mock('react-router-dom', () => ({ Link: ({ children, ...props }) => <a {...props}>{children}</a> }));

const items = Array.from({ length: 40 }, (_, index) => ({
  id: `ORD-${index + 1}`,
  requestNumber: `REQ-${index + 1}`,
  customerName: `Customer ${index + 1}`,
  city: 'Riyadh',
  status: 'pending',
  technicianName: 'Ali',
  reasons: ['open'],
}));
const firstReport = {
  summary: { total: 43, completed: 2, open: 41, canceled: 0, devices: 43, unassigned: 0, returnOpen: 0, completionRate: 5 },
  technicianRows: [], cityRows: [], statusRows: [],
  issues: { total: 41, items, hasMore: true, nextCursor: 'next-40' },
};

test('end-of-day view shows the exact blocker total and loads its final cursor page', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getDailyReport')
    .mockResolvedValueOnce(firstReport)
    .mockResolvedValueOnce({ ...firstReport, issues: { total: 41, items: [{ id: 'ORD-41', requestNumber: 'REQ-41', status: 'pending', reasons: ['open'] }], hasMore: false, nextCursor: '' } });
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);

  await act(async () => {
    root.render(<OperationsDatePage />);
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
  });
  expect(host.textContent).toContain('43');
  expect(host.textContent).toContain('41');
  expect(host.textContent).toContain('40 / 41');

  const loadMore = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Load more'));
  await act(async () => {
    loadMore.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
  });
  expect(coreRepository.operations.getDailyReport.mock.calls[1][0]).toMatchObject({ cursor: 'next-40', limit: 40, mode: 'end_of_day' });
  expect(host.textContent).toContain('REQ-41');

  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});
