import {
  buildTechnicianDayPath,
  buildTechnicianTeamLoad,
  buildTechnicianWeekDays,
  formatTechnicianScopeDate,
  getTechnicianScopeRange,
  groupTechnicianOrdersByTaskDate,
  resolveTechnicianRouteSection,
  summarizeTechnicianScopeOrders,
} from './technicianWorkspaceSections';

const order = (overrides) => ({ id: overrides.id, status: 'scheduled', acCount: 1, ...overrides });

describe('technician workspace sections', () => {
  test('resolves the dated pages from the canonical scope query and keeps path sections first', () => {
    expect(resolveTechnicianRouteSection('', '')).toBe('');
    expect(resolveTechnicianRouteSection('', '?scope=today')).toBe('today');
    expect(resolveTechnicianRouteSection('', '?scope=custom&date=2026-11-09')).toBe('today');
    expect(resolveTechnicianRouteSection('', '?scope=tomorrow')).toBe('tomorrow');
    expect(resolveTechnicianRouteSection('', '?scope=week&technicianId=4')).toBe('week');
    expect(resolveTechnicianRouteSection('', '?scope=forever')).toBe('');
    expect(resolveTechnicianRouteSection('closure', '?scope=today')).toBe('closure');
  });

  test('derives each range from the operational date, not the browser clock', () => {
    expect(getTechnicianScopeRange('today', '2026-11-03')).toEqual({ from: '2026-11-03', to: '2026-11-03', isOperationalDay: true });
    expect(getTechnicianScopeRange('today', '2026-11-03', '2026-11-12')).toEqual({ from: '2026-11-12', to: '2026-11-12', isOperationalDay: false });
    expect(getTechnicianScopeRange('tomorrow', '2026-11-30')).toEqual({ from: '2026-12-01', to: '2026-12-01', isOperationalDay: false });
    expect(getTechnicianScopeRange('week', '2026-12-29')).toEqual({ from: '2026-12-29', to: '2027-01-04', isOperationalDay: false });
    expect(getTechnicianScopeRange('follow-up', '2026-11-03')).toBeNull();
  });

  test('maps a picked day to the one canonical page for that range', () => {
    expect(buildTechnicianDayPath('2026-11-03', '2026-11-03')).toBe('/technician?scope=today');
    expect(buildTechnicianDayPath('2026-11-04', '2026-11-03')).toBe('/technician?scope=tomorrow');
    expect(buildTechnicianDayPath('2026-11-07', '2026-11-03')).toBe('/technician?scope=custom&date=2026-11-07');
    expect(buildTechnicianDayPath('not-a-date', '2026-11-03')).toBe('/technician?scope=today');
  });

  test('formats a day with its weekday in both languages with Latin digits', () => {
    expect(formatTechnicianScopeDate('2026-11-03', 'en')).toBe('Tuesday 3 November');
    expect(formatTechnicianScopeDate('2026-11-03', 'ar')).toMatch(/الثلاثاء/);
    expect(formatTechnicianScopeDate('2026-11-03', 'ar')).toMatch(/3/);
    expect(formatTechnicianScopeDate('', 'ar')).toBe('');
  });

  test('summarizes readiness from real order fields only', () => {
    const summary = summarizeTechnicianScopeOrders([
      order({ id: 1, technicianId: 7, scheduledTime: '09:00', warehouseReceivedAt: '2026-11-02T10:00:00Z', status: 'in_transit' }),
      order({ id: 2, technicianId: 8 }),
      order({ id: 3, technicianId: null }),
      order({ id: 4, technicianId: null }),
    ], 7);
    expect(summary).toEqual(expect.objectContaining({ orders: 4, inTransit: 1, coordinated: 1, notCoordinated: 3, warehouseNotReceived: 3, pendingDistribution: 1 }));
  });

  test('builds team load with idle members and without undistributed orders', () => {
    const rows = buildTechnicianTeamLoad(
      [order({ id: 1, technicianId: 7 }), order({ id: 2, technicianId: 7, status: 'in_transit' }), order({ id: 3, technicianId: null })],
      [{ id: 7, name: 'Manager' }, { id: 8, name: 'Member' }]
    );
    expect(rows).toEqual([
      expect.objectContaining({ id: '7', name: 'Manager', orders: 2, inTransit: 1 }),
      expect.objectContaining({ id: '8', name: 'Member', orders: 0 }),
    ]);
  });

  test('buckets the week day by day and groups list orders by task date', () => {
    const orders = [
      order({ id: 1, taskDate: '2026-11-05' }),
      order({ id: 2, taskDate: '2026-11-03' }),
      order({ id: 3, taskDate: '2026-11-05' }),
    ];
    const week = buildTechnicianWeekDays(orders, '2026-11-03');
    expect(week.days).toHaveLength(7);
    expect(week.days.map((day) => day.orders)).toEqual([1, 0, 2, 0, 0, 0, 0]);
    expect(groupTechnicianOrdersByTaskDate(orders).map((group) => [group.date, group.orders.length])).toEqual([['2026-11-03', 1], ['2026-11-05', 2]]);
  });
});
