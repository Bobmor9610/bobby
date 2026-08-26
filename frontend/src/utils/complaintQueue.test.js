import {
  buildComplaintQueue,
  doesCustomerServiceTabRequireContext,
  filterComplaintQueue,
  getCustomerServiceDataNeeds,
  resolveCustomerServiceWorkspaceTab,
  summarizeComplaintQueue,
} from './complaintQueue';

const complaints = [
  {
    id: 11,
    requestNumber: 'CMP-11',
    customerName: 'أحمد علي',
    phone: '0500000011',
    city: 'الرياض',
    category: 'delay',
    complaintStatus: 'open',
    complaintStage: 'customer_service',
    createdAt: '2026-08-20T10:00:00Z',
    order: {
      notes: [
        'Complaint urgency: critical',
        'Complaint channel: whatsapp',
        'Follow-up date: 2026-08-23',
        'Linked order reference: SO-9001',
      ].join('\n'),
    },
  },
  {
    id: 12,
    requestNumber: 'CMP-12',
    customerName: 'Sara Noor',
    phone: '0500000012',
    city: 'Jeddah',
    category: 'billing',
    complaintStatus: 'assigned_to_technician',
    complaintStage: 'technician',
    assignedTechnicianName: 'Regional Team A',
    createdAt: '2026-08-22T10:00:00Z',
    order: {
      notes: 'Complaint urgency: normal\nFollow-up date: 2026-08-24',
    },
  },
  {
    id: 13,
    requestNumber: 'CMP-13',
    customerName: 'Closed Customer',
    phone: '0500000013',
    city: 'Dammam',
    complaintStatus: 'closed',
    complaintStage: 'closed',
    createdAt: '2026-08-21T10:00:00Z',
    order: {
      notes: 'Complaint urgency: urgent\nFollow-up date: 2026-08-22',
    },
  },
];

describe('complaint queue contract', () => {
  it('opens every complaints route as a queue and keeps complaint creation separate', () => {
    expect(resolveCustomerServiceWorkspaceTab('/admin/complaints')).toBe('complaints');
    expect(resolveCustomerServiceWorkspaceTab('/operations-manager/complaints')).toBe('complaints');
    expect(resolveCustomerServiceWorkspaceTab('/customer-service/complaints')).toBe('complaints');
    expect(resolveCustomerServiceWorkspaceTab('/customer-service/complaints/new')).toBe('new_complaint');
    expect(doesCustomerServiceTabRequireContext('complaints')).toBe(false);
    expect(doesCustomerServiceTabRequireContext('followup')).toBe(false);
    expect(doesCustomerServiceTabRequireContext('new_complaint')).toBe(true);
    expect(doesCustomerServiceTabRequireContext('order')).toBe(true);
    expect(getCustomerServiceDataNeeds('complaints')).toEqual({ complaints: true, returns: false, technicians: false });
    expect(getCustomerServiceDataNeeds('new_complaint')).toEqual({ complaints: true, returns: true, technicians: true });
  });

  it('derives operational fields from existing complaint notes and sorts overdue critical work first', () => {
    const queue = buildComplaintQueue(complaints, { today: '2026-08-24' });

    expect(queue.map((item) => item.reference)).toEqual(['CMP-11', 'CMP-12', 'CMP-13']);
    expect(queue[0]).toMatchObject({
      urgency: 'critical',
      dueState: 'overdue',
      channel: 'whatsapp',
      linkedOrderReference: 'SO-9001',
    });
    expect(queue[1]).toMatchObject({ dueState: 'today', assignedTechnicianName: 'Regional Team A' });
    expect(queue[2]).toMatchObject({ dueState: 'closed' });
  });

  it('summarizes open, overdue, urgent and closed complaints independently', () => {
    const summary = summarizeComplaintQueue(buildComplaintQueue(complaints, { today: '2026-08-24' }));

    expect(summary).toEqual({ total: 3, open: 2, overdue: 1, urgent: 1, closed: 1 });
  });

  it('filters by free text, stage, urgency and due state without mixing the filters', () => {
    const queue = buildComplaintQueue(complaints, { today: '2026-08-24' });

    expect(filterComplaintQueue(queue, { query: '9001', stage: 'customer_service', urgency: 'critical', due: 'overdue' }).map((item) => item.id)).toEqual([11]);
    expect(filterComplaintQueue(queue, { query: '0500000012', stage: 'technician', urgency: 'all', due: 'today' }).map((item) => item.id)).toEqual([12]);
    expect(filterComplaintQueue(queue, { query: '', stage: 'closed', urgency: 'all', due: 'all' }).map((item) => item.id)).toEqual([13]);
  });
});

