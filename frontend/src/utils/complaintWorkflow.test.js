import { getComplaintWorkflowActions, getComplaintWorkflowState, getComplaintStageLabel, resolveComplaintWorkflowTransition } from './complaintWorkflow';

describe('complaintWorkflow', () => {
  it('marks an unassigned complaint as waiting for technician assignment', () => {
    const state = getComplaintWorkflowState({ complaintStatus: 'open', complaintStage: 'customer_service' });
    expect(state.status).toBe('open');
    expect(state.stage).toBe('customer_service');
    expect(state.isAssigned).toBe(false);
  });

  it('renders the technician manager review stage in English', () => {
    const state = getComplaintWorkflowState({ complaintStatus: 'pending_manager_review', complaintStage: 'technician_manager' });
    expect(getComplaintStageLabel(state, 'en')).toBe('Operations/customer service review');
  });

  it('distinguishes a newly assigned regional-manager case from final manager review', () => {
    const assigned = { complaintStatus: 'assigned_to_manager', complaintStage: 'technician_manager' };
    const state = getComplaintWorkflowState(assigned);

    expect(state.status).toBe('assigned_to_manager');
    expect(state.nextAction).toBe('manager_handling');
    expect(getComplaintWorkflowActions(assigned).map(a=>a.key)).toEqual(['assign_to_technician']);
  });

  it('offers the right next steps for each complaint stage', () => {
    expect(getComplaintWorkflowActions({ complaintStage: 'customer_service' }).map((action) => action.key)).toEqual(['assign_to_technician']);
    expect(getComplaintWorkflowActions({ complaintStage: 'technician' }).map((action) => action.key)).toEqual(['send_to_manager']);
    expect(getComplaintWorkflowActions({ complaintStage: 'technician_manager' }).map((action) => action.key)).toEqual(['close']);
    expect(getComplaintWorkflowActions({ complaintStage: 'closed' })).toEqual([]);
  });

  it('transitions a complaint to the next workflow stage', () => {
    expect(resolveComplaintWorkflowTransition({}, 'assign_to_technician')).toEqual({ complaintStatus: 'assigned_to_technician', complaintStage: 'technician' });
    expect(resolveComplaintWorkflowTransition({}, 'send_to_manager')).toEqual({ complaintStatus: 'pending_manager_review', complaintStage: 'technician_manager' });
    expect(resolveComplaintWorkflowTransition({}, 'close')).toEqual({ complaintStatus: 'closed', complaintStage: 'closed' });
  });
});


it('describes technical handling as follow-up on the linked service order, not technician assignment', () => {
  expect(getComplaintWorkflowActions({ complaintStatus: 'assigned_to_manager' }, 'en')[0].label).toBe('Follow linked-order handling');
  expect(getComplaintStageLabel({ stage: 'technician' }, 'en')).toBe('Following service-order handling');
});
