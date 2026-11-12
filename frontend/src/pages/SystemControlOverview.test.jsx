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
    expect(node.textContent).toContain('available to the system owner and operations manager');
    expect(mockGetOverview).not.toHaveBeenCalled();
  });

  it('renders read-only operational health for the operations manager', async () => {
    mockUser = { role: 'operations_manager', systemAuthorities: [] };
    mockGetOverview.mockResolvedValue({ data: {
      orderDates: { totalOrders: 42 },
      synchronization: { health: { status: 'healthy' } },
      monitoring: { countersToday: {} },
    } });
    await act(async () => { root.render(<SystemControlOverview />); });
    expect(mockGetOverview).toHaveBeenCalledTimes(1);
    expect(node.textContent).toContain('Operations monitoring');
    expect(node.textContent).toContain('Observe only');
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

  it('does not label failed synchronization as stable', async () => {
    mockUser = { role: 'operations_manager' };
    mockGetOverview.mockResolvedValue({ data: { synchronization: { health: { status: 'failed', isFailed: true } } } });
    await act(async () => root.render(<SystemControlOverview />));
    expect(node.querySelector('.owner-control-mode').textContent).toContain('Needs attention');
  });

  it('flags an old successful run when the configured interval has elapsed', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-22T02:00:00Z'));
    mockUser = { role: 'operations_manager' };
    mockGetOverview.mockResolvedValue({ data: { synchronization: {
      source: { syncIntervalMinutes: 30 },
      health: { status: 'healthy', lastCompletedRun: { finishedAt: '2026-10-22T00:00:00Z' } },
    } } });
    try {
      await act(async () => root.render(<SystemControlOverview />));
      expect(node.querySelector('.owner-control-mode').textContent).toContain('Needs attention');
      expect(node.textContent).toContain('Synchronization is overdue');
    } finally { now.mockRestore(); }
  });
});
