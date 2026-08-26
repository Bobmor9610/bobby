import { createRemoteOperationsApi } from './operationsApi';

describe('focused operations API client', () => {
  test('passes AbortSignal through every focused GET request', async () => {
    const calls = [];
    const api = createRemoteOperationsApi({
      get: async (...args) => {
        calls.push(args);
        return { data: {} };
      },
    });
    const controller = new AbortController();

    await api.getAnalytics({ dateFrom: '2026-08-10', dateTo: '2026-08-10' }, { signal: controller.signal });
    await api.getDailyReport({ date: '2026-08-10', mode: 'end_of_day' }, { signal: controller.signal });
    await api.getReferenceData({ signal: controller.signal });
    await api.getOrderById('ORD-17', { signal: controller.signal });
    await api.listTaskPage({ pageSize: 50, includeTotal: false }, { signal: controller.signal });
    await api.getTechnicianOrders({ pageSize: 50, search: '050' }, { signal: controller.signal });
    await api.getTechnicianOrderById('ORD-71', { signal: controller.signal });
    await api.getTechnicianTeamSummary({ signal: controller.signal });

    expect(calls).toEqual([
      ['/operations/analytics', { signal: controller.signal, params: { dateFrom: '2026-08-10', dateTo: '2026-08-10' } }],
      ['/operations/daily-report', { signal: controller.signal, params: { date: '2026-08-10', mode: 'end_of_day' } }],
      ['/operations/reference-data', { signal: controller.signal }],
      ['/operations/orders/17', { signal: controller.signal }],
      ['/operations/orders', { signal: controller.signal, params: { pageSize: 50, includeTotal: false } }],
      ['/technician/orders', { signal: controller.signal, params: { pageSize: 50, search: '050' } }],
      ['/technician/orders/71', { signal: controller.signal }],
      ['/technician/team-summary', { signal: controller.signal }],
    ]);
  });

  test('updates complaint workflow through the complaint resource', async () => {
    const calls = [];
    const api = createRemoteOperationsApi({
      patch: async (...args) => {
        calls.push(args);
        return { data: {} };
      },
    });

    await api.updateComplaint('CMP-42', {
      complaintStatus: 'assigned_to_technician',
      complaintStage: 'technician',
      version: 3,
    });

    expect(calls).toEqual([[
      '/customer-service/complaints/CMP-42',
      { complaintStatus: 'assigned_to_technician', complaintStage: 'technician', version: 3 },
    ]]);
  });

  test('uses the dedicated internal-completion command without an OTP payload', async () => {
    const calls = [];
    const api = createRemoteOperationsApi({
      post: async (...args) => {
        calls.push(args);
        return { data: {} };
      },
    });

    await api.completeInternal('ORD-42');

    expect(calls).toEqual([['/operations/orders/42/complete-internal']]);
  });
});
