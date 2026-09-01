import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import SystemControlOverview from './SystemControlOverview';

const mockGetOverview = jest.fn();
jest.mock('../services/api', () => ({ systemControlService: { getOverview: (...args) => mockGetOverview(...args) } }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));

let mockUser = { role: 'admin', systemAuthorities: [] };
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));

describe('SystemControlOverview', () => {
  let node;
  let root;
  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    mockGetOverview.mockReset();
    node = document.createElement('div');
    document.body.appendChild(node);
    root = createRoot(node);
  });
  afterEach(() => {
    act(() => root.unmount());
    node.remove();
    global.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it('does not request operational health for an ordinary admin', async () => {
    mockUser = { role: 'admin', systemAuthorities: [] };
    await act(async () => { root.render(<SystemControlOverview />); });
    expect(node.textContent).toContain('available only to the system owner');
    expect(mockGetOverview).not.toHaveBeenCalled();
  });

  it('renders synchronization and date health for the system owner', async () => {
    mockUser = { role: 'admin', systemAuthorities: ['system_owner'] };
    mockGetOverview.mockResolvedValue({ data: {
      orderDates: { totalOrders: 9386, missingPreferredDate: 0, missingScheduledDate: 0, preferredScheduledMismatch: 0, openPastDate: 67 },
      synchronization: { source: { status: 'ready', syncIntervalMinutes: 30, lastSyncAt: '2026-08-30T06:29:39Z' }, health: { status: 'healthy', lastCompletedRun: { validCount: 102, insertedCount: 0, updatedCount: 0, failedCount: 0 } }, lastCompletedImportJob: { processedRows: 102, createdCount: 1, updatedCount: 101, failedCount: 0 } },
      monitoring: { countersToday: {} },
    } });
    await act(async () => { root.render(<SystemControlOverview />); });
    expect(mockGetOverview).toHaveBeenCalledTimes(1);
    expect(node.textContent).toContain('9386');
    expect(node.textContent).toContain('healthy');
    expect(node.textContent).toContain('67');
    expect(node.querySelector('.owner-control-shell')).not.toBeNull();
    expect(node.querySelector('.program-control-section')).toBeNull();
    expect(node.textContent).toContain('Observe only');
  });
});
