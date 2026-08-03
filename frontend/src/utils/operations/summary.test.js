import { createOrderBoardFilters } from '../orderBoardFilters';
import { getSummaryCardFilters, getSummaryTargetOrder } from './summary';

const groups = {
  planningTodayOrders: [
    { id: 'done', status: 'completed' },
    { id: 'urgent', status: 'scheduled', priority: 'urgent', technicianId: '7', scheduledDate: '2026-07-02' },
    { id: 'unassigned', status: 'in_transit', scheduledDate: '' },
  ],
  planningRemainingTodayOrders: [
    { id: 'urgent', status: 'scheduled', priority: 'urgent', technicianId: '7', scheduledDate: '2026-07-02' },
    { id: 'unassigned', status: 'in_transit', scheduledDate: '', exceedSLA: 'Yes' },
  ],
  planningCompletedTodayOrders: [{ id: 'done', status: 'completed' }],
  planningTomorrowOrders: [{ id: 'tomorrow', status: 'scheduled' }],
  openReturnOrders: [{ id: 'return-open' }],
};

describe('operations summary actions', () => {
  it.each([
    ['urgentToday', 'urgent'],
    ['todayUnassigned', 'unassigned'],
    ['schedulingGaps', 'unassigned'],
    ['slaRisk', 'unassigned'],
    ['tomorrowDevices', 'tomorrow'],
    ['openReturns', 'return-open'],
  ])('selects the expected target for %s', (cardKey, expectedId) => {
    expect(getSummaryTargetOrder(cardKey, groups)?.id).toBe(expectedId);
  });

  it('does not select terminal orders for the general unassigned card', () => {
    const target = getSummaryTargetOrder('unassigned', {
      ...groups,
      planningTodayOrders: [{ id: 'legacy-cancel', status: 'cancelled' }, ...groups.planningTodayOrders],
    });
    expect(target?.id).toBe('unassigned');
  });

  it('builds filters for dates, quick views, SLA, and returns', () => {
    expect(getSummaryCardFilters('todayUnassigned', '2026-07-02', '2026-07-03', createOrderBoardFilters)).toMatchObject({
      date: '2026-07-02', quickView: 'unassigned',
    });
    expect(getSummaryCardFilters('slaRisk', '2026-07-02', '2026-07-03', createOrderBoardFilters)).toMatchObject({
      date: '2026-07-02', sla: 'exceed',
    });
    expect(getSummaryCardFilters('openReturns', '2026-07-02', '2026-07-03', createOrderBoardFilters)).toMatchObject({
      returnSla: 'open',
    });
  });
});
