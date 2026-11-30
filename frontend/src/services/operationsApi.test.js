import { createRemoteOperationsApi } from './operationsApi';

describe('focused operations API client', () => {
  test('forwards the closure idempotency header without changing the payload', async () => {
    const calls = [];
    const api = createRemoteOperationsApi({
      post: async (...args) => { calls.push(args); return { data: {} }; },
    });
    const payload = { operationalDate: '2026-10-12', reportFingerprint: 'a'.repeat(64), managementActions: [] };
    await api.createEndOfDaySnapshot(payload, { headers: { 'Idempotency-Key': 'key-1' } });
    expect(calls).toEqual([['/operations/end-of-day-snapshots', payload, { headers: { 'Idempotency-Key': 'key-1' } }]]);
  });

  test('closes an end-of-day action item through its resource', async () => {
    const calls = [];
    const api = createRemoteOperationsApi({ patch: async (...args) => { calls.push(args); return { data: {} }; } });
    await api.closeEndOfDayActionItem('7', { note: 'ok' });
    expect(calls).toEqual([['/operations/end-of-day-action-items/7', { status: 'done', note: 'ok' }]]);
  });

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
    await api.getOrderIntakeReferenceData({ signal: controller.signal });
    await api.getOrderById('ORD-17', { signal: controller.signal });
    await api.listTaskPage({ pageSize: 50, includeTotal: false }, { signal: controller.signal });
    await api.getTechnicianOrders({ pageSize: 50, search: '050' }, { signal: controller.signal });
    await api.getTechnicianOrderById('ORD-71', { signal: controller.signal });
    await api.getTechnicianTeamSummary({ signal: controller.signal });
    await api.getTechnicianWorkspaceSummary('2026-08-28', { signal: controller.signal });

    expect(calls).toEqual([
      ['/operations/analytics', { signal: controller.signal, params: { dateFrom: '2026-08-10', dateTo: '2026-08-10' } }],
      ['/operations/daily-report', { signal: controller.signal, params: { date: '2026-08-10', mode: 'end_of_day' } }],
      ['/operations/reference-data', { signal: controller.signal }],
      ['/order-intake/reference-data', { signal: controller.signal }],
      ['/operations/orders/17', { signal: controller.signal }],
      ['/operations/orders', { signal: controller.signal, params: { pageSize: 50, includeTotal: false } }],
      ['/technician/orders', { signal: controller.signal, params: { pageSize: 50, search: '050' } }],
      ['/technician/orders/71', { signal: controller.signal }],
      ['/technician/team-summary', { signal: controller.signal }],
      ['/technician/workspace-summary', { signal: controller.signal, params: { operationalDate: '2026-08-28' } }],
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

  test('keeps customer engagement reads and commands on their dedicated API boundary', async () => {
    const calls = [];
    const api = createRemoteOperationsApi({
      get: async (...args) => { calls.push(['get', ...args]); return { data: {} }; },
      post: async (...args) => { calls.push(['post', ...args]); return { data: {} }; },
      put: async (...args) => { calls.push(['put', ...args]); return { data: {} }; },
    });
    await api.getCustomerEngagementSummary({ signal: 'summary-signal' });
    await api.listCustomerEngagementFollowUps({ scope: 'mine', due: 'today' }, { signal: 'queue-signal' });
    await api.materializeCustomerEngagementFollowUps({ signal: 'refresh-signal' });
    await api.listCustomerEngagementTimeline({ limit: 25 }, { signal: 'timeline-signal' });
    await api.getCustomerSubjectContact('project-site', 18, { projectId: 7 }, { signal: 'contact-signal' });
    await api.recordCustomerInteraction('order', 42, { outcome: 'confirmed' });
    await api.updateCustomerFollowUp(9, { expectedVersion: 2, status: 'completed' });
    expect(calls).toEqual([
      ['get', '/customer-service/engagement/summary', { signal: 'summary-signal' }],
      ['get', '/customer-service/engagement/follow-ups', { signal: 'queue-signal', params: { scope: 'mine', due: 'today' } }],
      ['post', '/customer-service/engagement/follow-ups/materialize', {}, { signal: 'refresh-signal' }],
      ['get', '/customer-service/engagement/interactions', { signal: 'timeline-signal', params: { limit: 25 } }],
      ['get', '/customer-service/subjects/project-site/18/contact', { signal: 'contact-signal', params: { projectId: 7 } }],
      ['post', '/customer-service/subjects/order/42/interactions', { outcome: 'confirmed' }, {}],
      ['put', '/customer-service/follow-ups/9', { expectedVersion: 2, status: 'completed' }, {}],
    ]);
  });

  test('uses separate contracts for manager assignment and the regional complaint queue', async () => {
    const calls = [];
    const api = createRemoteOperationsApi({
      get: async (...args) => { calls.push(['get', ...args]); return { data: {} }; },
      put: async (...args) => { calls.push(['put', ...args]); return { data: {} }; },
    });

    await api.assignComplaintManager('CMP-42', { managerTechnicianId: 31, version: 3, note: 'Regional escalation.' });
    await api.getTechnicianComplaints({ signal: 'signal' });

    expect(calls).toEqual([
      ['put', '/operations/complaints/42/manager-assignment', { managerTechnicianId: 31, version: 3, note: 'Regional escalation.' }],
      ['get', '/technician/complaints', { signal: 'signal' }],
    ]);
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

  test('uses the dedicated cancellation command with its required reason', async () => {
    const calls = [];
    const api = createRemoteOperationsApi({
      post: async (...args) => {
        calls.push(args);
        return { data: {} };
      },
    });

    await api.cancelOrder('ORD-42', 'Customer requested cancellation');

    expect(calls).toEqual([['/operations/orders/42/cancel', { reason: 'Customer requested cancellation' }]]);
  });

  test('sends a system-owner command through the dedicated control endpoint', async () => {
    const calls = [];
    const api = createRemoteOperationsApi({
      post: async (...args) => {
        calls.push(args);
        return { data: {} };
      },
    });
    const command = {
      action: 'order.cancel',
      reason: 'Customer cancellation approved by owner',
      confirmationReference: 'SO-42',
      expectedVersion: 3,
      payload: {},
    };

    await api.executeOrderControl('ORD-42', command);

    expect(calls).toEqual([['/admin/orders/42/control-actions', command]]);
  });

  test('sends proof photos as multipart without the shared JSON content type', async () => {
    const client = { post: jest.fn().mockResolvedValue({ data: {} }) };
    const api = createRemoteOperationsApi(client);
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'proof.jpg', { type: 'image/jpeg' });

    await api.uploadPhoto(12, file);

    expect(client.post).toHaveBeenCalledWith(
      '/operations/orders/12/photos',
      expect.any(FormData),
      { headers: { 'Content-Type': undefined } }
    );
    expect(client.post.mock.calls[0][1].get('photo')).toBe(file);
  });
});
