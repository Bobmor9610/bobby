import { buildTechnicianWorkspaceRequestParams } from './technicianWorkspaceRequest';

describe('technician workspace request', () => {
  it('keeps task range and completion controls bounded at the API boundary', () => {
    expect(buildTechnicianWorkspaceRequestParams({
      completedLimit: 500,
      dateFrom: '2026-08-04-extra',
      dateTo: '2026-08-10-extra',
      includeCompleted: true,
      page: 0,
      pageSize: 500,
      status: 'pending,scheduled',
    })).toEqual({
      completedLimit: 100,
      dateFrom: '2026-08-04',
      dateTo: '2026-08-10',
      includeCompleted: true,
      page: 1,
      pageSize: 100,
      status: 'pending,scheduled',
    });
  });

  it('does not request completed history or an unbounded page by default', () => {
    expect(buildTechnicianWorkspaceRequestParams()).toEqual({ page: 1, pageSize: 100 });
  });
});
