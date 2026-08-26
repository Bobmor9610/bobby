import { getComplaintWorkflowState } from './complaintWorkflow';

const readLabeledNote = (notes, label) => {
  const escapedLabel = String(label).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(notes || '').match(new RegExp(`(?:^|\\n)${escapedLabel}:\\s*([^\\n]+)`, 'i'));
  return String(match?.[1] || '').trim();
};

const normalizeSearchText = (value) =>
  String(value || '')
    .trim()
    .toLocaleLowerCase()
    .replace(/[\s_-]+/g, ' ');

const resolveDueState = ({ followUpDate, stage, today }) => {
  if (stage === 'closed') return 'closed';
  if (!followUpDate) return 'none';
  if (followUpDate < today) return 'overdue';
  if (followUpDate === today) return 'today';
  return 'upcoming';
};

export const resolveCustomerServiceWorkspaceTab = (pathname = '') => {
  const path = String(pathname || '').replace(/\/+$/, '');
  if (path.endsWith('/complaints/new')) return 'new_complaint';
  if (path.endsWith('/complaints')) return 'complaints';
  if (path.endsWith('/new-order')) return 'order';
  if (path.endsWith('/returns')) return 'returns';
  if (path.endsWith('/follow-up')) return 'followup';
  return 'profile';
};

export const doesCustomerServiceTabRequireContext = (tab = 'profile') =>
  !['complaints', 'followup'].includes(String(tab || 'profile'));

export const getCustomerServiceDataNeeds = (tab = 'profile') => {
  const complaintOnly = ['complaints', 'followup'].includes(String(tab || 'profile'));
  return {
    complaints: true,
    returns: !complaintOnly,
    technicians: !complaintOnly,
  };
};

export const buildComplaintQueue = (complaints = [], options = {}) => {
  const today = String(options.today || new Date().toISOString().slice(0, 10));
  const dueRank = { overdue: 0, today: 1, upcoming: 2, none: 3, closed: 4 };
  const urgencyRank = { critical: 0, urgent: 1, normal: 2 };

  return (Array.isArray(complaints) ? complaints : [])
    .map((complaint) => {
      const order = complaint?.order || {};
      const notes = order.notes || complaint?.notes || '';
      const workflow = getComplaintWorkflowState(complaint);
      const urgency = String(
        complaint?.urgency || readLabeledNote(notes, 'Complaint urgency') || 'normal'
      ).toLowerCase();
      const followUpDate = String(
        complaint?.followUpDate || readLabeledNote(notes, 'Follow-up date') || ''
      ).slice(0, 10);
      const item = {
        ...complaint,
        id: complaint?.id,
        reference: String(
          complaint?.requestNumber || order.requestNumber || complaint?.id || ''
        ),
        customerName: complaint?.customerName || order.customerName || '',
        phone: complaint?.phone || complaint?.customerPhone || order.phone || '',
        city: complaint?.city || order.city || '',
        category: complaint?.category || complaint?.complaintCategory || 'other',
        details: complaint?.details || complaint?.complaintDetails || '',
        stage: workflow.stage,
        status: workflow.status,
        urgency,
        channel: complaint?.channel || readLabeledNote(notes, 'Complaint channel') || '',
        followUpDate,
        linkedOrderReference:
          complaint?.linkedOrderReference || readLabeledNote(notes, 'Linked order reference') || '',
        preferredResolution:
          complaint?.preferredResolution || readLabeledNote(notes, 'Preferred resolution') || '',
        assignedTechnicianName:
          complaint?.assignedTechnicianName || complaint?.technicianName || order.technicianName || '',
      };
      return {
        ...item,
        dueState: resolveDueState({ followUpDate, stage: workflow.stage, today }),
      };
    })
    .sort((left, right) => {
      const dueDifference = (dueRank[left.dueState] ?? 9) - (dueRank[right.dueState] ?? 9);
      if (dueDifference) return dueDifference;
      const urgencyDifference = (urgencyRank[left.urgency] ?? 9) - (urgencyRank[right.urgency] ?? 9);
      if (urgencyDifference) return urgencyDifference;
      return String(right.createdAt || '').localeCompare(String(left.createdAt || ''));
    });
};

export const summarizeComplaintQueue = (queue = []) =>
  (Array.isArray(queue) ? queue : []).reduce(
    (summary, complaint) => {
      summary.total += 1;
      if (complaint.stage === 'closed') {
        summary.closed += 1;
        return summary;
      }
      summary.open += 1;
      if (complaint.dueState === 'overdue') summary.overdue += 1;
      if (['critical', 'urgent'].includes(complaint.urgency)) summary.urgent += 1;
      return summary;
    },
    { total: 0, open: 0, overdue: 0, urgent: 0, closed: 0 }
  );

export const filterComplaintQueue = (queue = [], filters = {}) => {
  const query = normalizeSearchText(filters.query);
  const stage = String(filters.stage || 'all');
  const urgency = String(filters.urgency || 'all');
  const due = String(filters.due || 'all');

  return (Array.isArray(queue) ? queue : []).filter((complaint) => {
    if (stage !== 'all' && complaint.stage !== stage) return false;
    if (urgency !== 'all' && complaint.urgency !== urgency) return false;
    if (due !== 'all' && complaint.dueState !== due) return false;
    if (!query) return true;
    const haystack = normalizeSearchText([
      complaint.reference,
      complaint.linkedOrderReference,
      complaint.customerName,
      complaint.phone,
      complaint.city,
      complaint.category,
      complaint.details,
      complaint.assignedTechnicianName,
    ].join(' '));
    return haystack.includes(query);
  });
};
