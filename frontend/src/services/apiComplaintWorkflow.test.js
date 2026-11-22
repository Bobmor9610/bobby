const mockUpdateComplaint = jest.fn();
const mockAssignComplaintManager = jest.fn();
const mockGetTechnicianComplaints = jest.fn();

jest.mock('./operationsApi', () => ({
  createRemoteOperationsApi: () => ({
    updateComplaint: (...args) => mockUpdateComplaint(...args),
    assignComplaintManager: (...args) => mockAssignComplaintManager(...args),
    getTechnicianComplaints: (...args) => mockGetTechnicianComplaints(...args),
  }),
}));

const { operationsService } = require('./api');

describe('the public operations facade complaint workflow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('forwards complaint workflow updates to the remote API client', async () => {
    const payload = {
      complaintStatus: 'assigned_to_technician',
      complaintStage: 'technician',
      version: 3,
      note: 'Validated assignment.',
    };
    mockUpdateComplaint.mockResolvedValue({ data: { complaint: { id: 'CMP-42', version: 4 } } });

    await expect(operationsService.updateComplaint('CMP-42', payload)).resolves.toEqual({
      data: { complaint: { id: 'CMP-42', version: 4 } },
    });
    expect(mockUpdateComplaint).toHaveBeenCalledWith('CMP-42', payload);
  });

  test('forwards manager assignment with the optimistic complaint version', async () => {
    const payload = { managerTechnicianId: 31, version: 3, note: 'Regional escalation.' };
    mockAssignComplaintManager.mockResolvedValue({ data: { complaint: { id: 'CMP-42', version: 4 } } });

    await expect(operationsService.assignComplaintManager('CMP-42', payload)).resolves.toEqual({
      data: { complaint: { id: 'CMP-42', version: 4 } },
    });
    expect(mockAssignComplaintManager).toHaveBeenCalledWith('CMP-42', payload);
  });

  test('forwards the authenticated regional-manager complaint queue read', async () => {
    const config = { signal: new AbortController().signal };
    mockGetTechnicianComplaints.mockResolvedValue({ data: { complaints: [{ id: 'CMP-42' }] } });

    await expect(operationsService.getTechnicianComplaints(config)).resolves.toEqual({
      data: { complaints: [{ id: 'CMP-42' }] },
    });
    expect(mockGetTechnicianComplaints).toHaveBeenCalledWith(config);
  });
});
