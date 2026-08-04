import {
  buildTechnicianWorkspaceQuery,
  getInitialTechnicianTaskScope,
  getTechnicianTaskDateRange,
  mergeTechnicianWorkspaceOrders,
  resolveTechnicianExportOrders,
  loadTechnicianWorkspacePages,
} from './technicianTaskScope';

describe('technician task scope', () => {
  it('keeps legacy today, tomorrow, and week links compatible with the unified task screen', () => {
    expect(getInitialTechnicianTaskScope('today')).toBe('today');
    expect(getInitialTechnicianTaskScope('tomorrow')).toBe('tomorrow');
    expect(getInitialTechnicianTaskScope('week')).toBe('week');
    expect(getInitialTechnicianTaskScope('tasks')).toBe('today');
  });

  it('builds bounded Riyadh calendar ranges for quick scopes and a custom date', () => {
    expect(getTechnicianTaskDateRange('today', '2026-08-04')).toEqual({
      dateFrom: '2026-08-04',
      dateTo: '2026-08-04',
    });
    expect(getTechnicianTaskDateRange('tomorrow', '2026-08-04')).toEqual({
      dateFrom: '2026-08-05',
      dateTo: '2026-08-05',
    });
    expect(getTechnicianTaskDateRange('week', '2026-08-04')).toEqual({
      dateFrom: '2026-08-04',
      dateTo: '2026-08-10',
    });
    expect(getTechnicianTaskDateRange('custom', '2026-08-04', '2026-08-19')).toEqual({
      dateFrom: '2026-08-19',
      dateTo: '2026-08-19',
    });
  });

  it('merges completed results without duplicating orders already in the active page', () => {
    expect(mergeTechnicianWorkspaceOrders(null)).toEqual([]);
    const payload = {
      orders: [{ id: '1', status: 'scheduled' }, { id: '2', status: 'completed', normalized: true }],
      completedOrders: [{ id: '2', status: 'completed' }, { id: '3', status: 'completed' }],
    };

    const merged = mergeTechnicianWorkspaceOrders(payload);
    expect(merged.map((order) => order.id)).toEqual(['1', '2', '3']);
    expect(merged.find((order) => order.id === '2').normalized).toBe(true);
  });

  it('loads only the selected task range and filters completion history by date when requested', () => {
    expect(buildTechnicianWorkspaceQuery({
      section: 'tasks',
      taskDateRange: { dateFrom: '2026-08-04', dateTo: '2026-08-10' },
    })).toEqual({
      dateFrom: '2026-08-04',
      dateTo: '2026-08-10',
      page: 1,
      pageSize: 100,
      status: 'pending,scheduled,in_transit,suspended,rescheduled,return_request,return,delayed,en_route,in_progress',
    });
    expect(buildTechnicianWorkspaceQuery({
      completedDate: '2026-07-20',
      section: 'completed',
    })).toEqual({
      completedLimit: 100,
      dateFrom: '2026-07-20',
      dateTo: '2026-07-20',
      includeCompleted: true,
      page: 1,
      pageSize: 100,
      status: 'completed',
    });
    expect(buildTechnicianWorkspaceQuery({
      operationalDate: '2026-08-04',
      section: 'team',
    })).toEqual({
      dateFrom: '2026-08-04',
      dateTo: '2026-08-05',
      page: 1,
      pageSize: 100,
      status: 'pending,scheduled,in_transit,suspended,rescheduled,return_request,return,delayed,en_route,in_progress',
    });
    expect(buildTechnicianWorkspaceQuery({
      operationalDate: '2026-08-04',
      section: 'follow-up',
    })).toEqual({
      operationalDate: '2026-08-04',
      page: 1,
      pageSize: 100,
      status: 'pending,scheduled,in_transit,suspended,rescheduled,return_request,return,delayed,en_route,in_progress',
      workQueue: 'follow-up',
    });
    expect(buildTechnicianWorkspaceQuery({
      operationalDate: '2026-08-04',
      section: 'returns',
    })).toEqual({
      operationalDate: '2026-08-04',
      page: 1,
      pageSize: 100,
      status: 'pending,scheduled,in_transit,suspended,rescheduled,return_request,return,delayed,en_route,in_progress',
      workQueue: 'returns',
    });
  });

  it('exports only the currently displayed result set, including an intentionally empty filtered result', () => {
    const visibleOrders = [{ id: 'all-1' }, { id: 'all-2' }];
    const filteredOrders = [{ id: 'filtered-1' }];

    expect(resolveTechnicianExportOrders(filteredOrders, visibleOrders)).toEqual(filteredOrders);
    expect(resolveTechnicianExportOrders([], visibleOrders)).toEqual([]);
  });

  it('loads every bounded workspace page instead of hiding rows after the first 100', async () => {
    const requestedPages = [];
    const fetchPage = async (query) => {
      requestedPages.push(query.page);
      return {
        orders: [{ id: `order-${query.page}` }],
        completedOrders: query.page === 2 ? [{ id: 'completed-2' }] : [],
        pagination: { page: query.page, pageSize: 100, hasMore: query.page < 3 },
      };
    };

    const result = await loadTechnicianWorkspacePages(fetchPage, {
      page: 1,
      pageSize: 100,
      workQueue: 'follow-up',
    });

    expect(requestedPages).toEqual([1, 2, 3]);
    expect(result.orders.map((order) => order.id)).toEqual(['order-1', 'order-2', 'order-3']);
    expect(result.completedOrders.map((order) => order.id)).toEqual(['completed-2']);
    expect(result.pagination.hasMore).toBe(false);
  });

  it('fails visibly when the bounded 1000-row workspace window is exhausted', async () => {
    const fetchPage = async (query) => ({
      orders: [{ id: `order-${query.page}` }],
      pagination: { page: query.page, pageSize: 100, hasMore: true },
    });

    await expect(loadTechnicianWorkspacePages(fetchPage, { page: 1, pageSize: 100 }, 2))
      .rejects.toThrow('narrow the date or queue filter');
  });
});
