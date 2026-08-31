import { buildAssignableTechniciansByCity, buildWorkspaceOrdersPageState } from './workspace';

describe('operations workspace technician index', () => {
  it('indexes once per normalized city and exposes only assignment-eligible regional managers', () => {
    const orders = [{ city: 'الرياض' }, { city: 'Riyadh' }, { city: 'جدة' }];
    const technicians = [
      { id: 'central', coverageKeys: ['central'], assignmentEligible: true },
      { id: 'riyadh-member', coverageKeys: ['riyadh'], assignmentEligible: false },
      { id: 'jeddah-manager', coverageKeys: ['jeddah'], assignmentEligible: true },
      { id: 'jeddah-member', coverageKeys: ['jeddah'], assignmentEligible: false },
    ];

    const index = buildAssignableTechniciansByCity(orders, technicians);
    expect(index.size).toBe(2);
    expect(index.get('riyadh').map((item) => item.id)).toEqual(['central']);
    expect(index.get('jeddah').map((item) => item.id)).toEqual(['jeddah-manager']);
  });
});

describe('operations workspace cursor metadata', () => {
  it('preserves per-day continuation without synthesizing totals or total pages', () => {
    expect(buildWorkspaceOrdersPageState({
      pageSize: 200,
      responsesByDate: {
        '2026-08-10': { hasMore: false, nextCursor: null, total: 90, totalPages: 2 },
        '2026-08-11': { hasMore: true, nextCursor: 'tomorrow-next', total: 40, totalPages: 1 },
      },
    })).toEqual({
      page: 1,
      pageSize: 100,
      hasMore: true,
      nextCursorByDate: {
        '2026-08-10': null,
        '2026-08-11': 'tomorrow-next',
      },
    });
  });
});
