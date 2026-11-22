import { operationsService, projectsService } from '../services/api';
import { coreRepository } from './coreRepository';

jest.mock('../services/api', () => ({
  projectsService: {
    getProjectGeographyReferenceData: jest.fn(),
    getProjectGeography: jest.fn(),
    saveProjectGeography: jest.fn(),
    setEvidenceVisibility: jest.fn(),
    getCustomerInstallationReport: jest.fn(),
    exportCustomerInstallationReport: jest.fn(),
    addExecutionSiteEvidence: jest.fn(),
  },
  operationsService: {
    getOrders: jest.fn(),
    getDailyReport: jest.fn(),
    getAnalytics: jest.fn(),
    getReferenceData: jest.fn(),
    getOrderById: jest.fn(),
    getTechnicianOrders: jest.fn(),
    getTechnicianOrderById: jest.fn(),
    getTechnicianTeamSummary: jest.fn(),
    getTechnicianWorkspaceSummary: jest.fn(),
    listTaskPage: jest.fn(),
    updateOrder: jest.fn(),
    updateTechnicianStatus: jest.fn(),
    executeOrderControl: jest.fn(),
    getDailyReport: jest.fn(),
    createEndOfDaySnapshot: jest.fn(),
  },
}));

const mockGetOrders = operationsService.getOrders;
const mockGetAnalytics = operationsService.getAnalytics;
const mockGetReferenceData = operationsService.getReferenceData;
const mockGetOrderById = operationsService.getOrderById;
const mockListTaskPage = operationsService.listTaskPage;
const mockUpdateOrder = operationsService.updateOrder;
const mockUpdateTechnicianStatus = operationsService.updateTechnicianStatus;
const mockExecuteOrderControl = operationsService.executeOrderControl;
const mockGetTechnicianOrders = operationsService.getTechnicianOrders;
const mockGetTechnicianOrderById = operationsService.getTechnicianOrderById;
const mockGetTechnicianTeamSummary = operationsService.getTechnicianTeamSummary;
const mockGetDailyReport = operationsService.getDailyReport;
const mockCreateEndOfDaySnapshot = operationsService.createEndOfDaySnapshot;

describe('focused operations repository clients', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('normalizes additive daily report sections without calculating scores', async () => {
    mockGetDailyReport.mockResolvedValue({ data: { summary: { total: 8 }, managerPerformance: [{ managerKey: '10', score: 72.5 }], reportFingerprint: 'a'.repeat(64) } });
    const result = await coreRepository.operations.getDailyReport({ date: '2026-10-12' }, { signal: 'signal' });
    expect(result.managerPerformance[0].score).toBe(72.5);
    expect(result.workload.total).toBe(0);
    expect(mockGetDailyReport).toHaveBeenCalledWith({ date: '2026-10-12' }, { signal: 'signal' });
  });

  test('forwards closure identity as transport metadata', async () => {
    mockCreateEndOfDaySnapshot.mockResolvedValue({ data: { snapshot: { id: 91 } } });
    const payload = { operationalDate: '2026-10-12', reportFingerprint: 'a'.repeat(64) };
    await expect(coreRepository.operations.createEndOfDaySnapshot(payload, { idempotencyKey: 'key-1', signal: 'signal' })).resolves.toEqual({ snapshot: { id: 91 } });
    expect(mockCreateEndOfDaySnapshot).toHaveBeenCalledWith(payload, { signal: 'signal', headers: { 'Idempotency-Key': 'key-1' } });
  });

  test('normalizes and forwards backend-owned project geography reads and save', async () => {
    projectsService.getProjectGeographyReferenceData.mockResolvedValue({ data: { regions: null } });
    projectsService.getProjectGeography.mockResolvedValue({ data: { project: { geographyVersion: 4 }, areas: [] } });
    projectsService.saveProjectGeography.mockResolvedValue({ data: { geographyVersion: 5 } });

    await expect(coreRepository.projects.getProjectGeographyReferenceData()).resolves.toEqual({ regions: [] });
    await expect(coreRepository.projects.getProjectGeography(7)).resolves.toEqual({ project: { geographyVersion: 4 }, areas: [] });
    await expect(coreRepository.projects.saveProjectGeography(7, { expectedVersion: 4 }, 'geo-key')).resolves.toEqual({ geographyVersion: 5 });
    expect(projectsService.getProjectGeography).toHaveBeenCalledWith(7, {});
    expect(projectsService.saveProjectGeography).toHaveBeenCalledWith(7, { expectedVersion: 4 }, 'geo-key');
  });

  test('unwraps the payload from setEvidenceVisibility', async () => {
    projectsService.setEvidenceVisibility.mockResolvedValue({ data: { id: 88, visibility: 'client' } });
    const result = await coreRepository.projects.setEvidenceVisibility(7, 88, 'client');
    expect(result).toEqual({ id: 88, visibility: 'client' });
    expect(projectsService.setEvidenceVisibility).toHaveBeenCalledWith(7, 88, 'client');
  });

  test('unwraps the payload from addExecutionSiteEvidence and forwards upload options', async () => {
    projectsService.addExecutionSiteEvidence.mockResolvedValue({ data: { eventId: 55 } });
    const options = { onUploadProgress: jest.fn() };
    const payload = { siteId: 102, evidenceCategory: 'serial_number', evidence: [] };
    const result = await coreRepository.projects.addExecutionSiteEvidence(7, payload, options);
    expect(result).toEqual({ eventId: 55 });
    expect(projectsService.addExecutionSiteEvidence).toHaveBeenCalledWith(7, payload, options);
  });

  test('unwraps the payload from getCustomerInstallationReport', async () => {
    projectsService.getCustomerInstallationReport.mockResolvedValue({ data: { project: { id: 7 }, schools: [] } });
    const result = await coreRepository.projects.getCustomerInstallationReport(7);
    expect(result).toEqual({ project: { id: 7 }, schools: [] });
    expect(projectsService.getCustomerInstallationReport).toHaveBeenCalledWith(7, {});
  });

  test('forwards an installed-date range to getCustomerInstallationReport', async () => {
    projectsService.getCustomerInstallationReport.mockResolvedValue({ data: { project: { id: 7 }, schools: [] } });
    await coreRepository.projects.getCustomerInstallationReport(7, { installedFrom: '2026-09-01', installedTo: '2026-09-30' });
    expect(projectsService.getCustomerInstallationReport).toHaveBeenCalledWith(7, { installedFrom: '2026-09-01', installedTo: '2026-09-30' });
  });

  test('returns the raw blob from exportCustomerInstallationReport without unwrapping', async () => {
    const blob = new Blob(['xlsx']);
    projectsService.exportCustomerInstallationReport.mockResolvedValue({ data: blob });
    const result = await coreRepository.projects.exportCustomerInstallationReport(7);
    expect(result).toBe(blob);
    expect(projectsService.exportCustomerInstallationReport).toHaveBeenCalledWith(7, {});
  });

  test('forwards an installed-date range to exportCustomerInstallationReport', async () => {
    const blob = new Blob(['xlsx']);
    projectsService.exportCustomerInstallationReport.mockResolvedValue({ data: blob });
    await coreRepository.projects.exportCustomerInstallationReport(7, { installedFrom: '2026-09-01', installedTo: '2026-09-30' });
    expect(projectsService.exportCustomerInstallationReport).toHaveBeenCalledWith(7, { installedFrom: '2026-09-01', installedTo: '2026-09-30' });
  });

  test('normalizes arrays while preserving a null server total', async () => {
    const signal = new AbortController().signal;
    mockListTaskPage.mockResolvedValue({ data: { orders: 'bad', hasMore: false, nextCursor: null, total: null, totalExact: false } });
    mockGetReferenceData.mockResolvedValue({ data: { technicians: null, areas: 'bad', updatedAt: null } });
    mockGetAnalytics.mockResolvedValue({ data: { totals: { orders: 5 }, byDate: null } });
    mockGetOrderById.mockResolvedValue({ data: { order: { id: 8 }, orderControl: { capabilities: ['order.cancel'], confirmationReference: 'SO-8' } } });

    await expect(coreRepository.operations.listTaskPage({ pageSize: 50 }, { signal })).resolves.toEqual({
      orders: [],
      items: [],
      hasMore: false,
      nextCursor: null,
      total: null,
      totalExact: false,
    });
    await expect(coreRepository.operations.getReferenceData({ signal })).resolves.toEqual({
      technicians: [], areas: [], cities: [], orderSources: [], intakeChannels: [], importMethods: [], deviceTypes: [], updatedAt: null,
    });
    await expect(coreRepository.operations.getAnalytics({}, { signal })).resolves.toEqual({
      totals: { orders: 5 },
      byStatus: [],
      byDate: [],
      byTechnician: [],
      byArea: [],
    });
    await expect(coreRepository.operations.getOrderById('8', { signal })).resolves.toEqual({
      id: 8,
      orderControl: { capabilities: ['order.cancel'], confirmationReference: 'SO-8' },
    });
  });

  test('preserves only normalized server capabilities and forwards owner commands', async () => {
    mockGetOrderById.mockResolvedValue({
      data: { order: { id: 8 }, orderControl: { capabilities: ['order.cancel', '', 7, 'order.edit_core'], confirmationReference: ' SO-8 ' } },
    });
    mockExecuteOrderControl.mockResolvedValue({ data: { order: { id: 8, controlVersion: 4 }, controlEventId: 91 } });
    const command = {
      action: 'order.cancel', reason: 'Customer cancellation approved', confirmationReference: 'SO-8', expectedVersion: 3, payload: {},
    };

    await expect(coreRepository.operations.getOrderById('8')).resolves.toEqual({
      id: 8,
      orderControl: { capabilities: ['order.cancel', 'order.edit_core'], confirmationReference: 'SO-8' },
    });
    await expect(coreRepository.operations.executeOrderControl('8', command)).resolves.toEqual({
      order: { id: 8, controlVersion: 4 }, controlEventId: 91,
    });
    expect(mockExecuteOrderControl).toHaveBeenCalledWith('8', command);
  });

  test('forwards the dashboard mutation origin without adding it to order data', async () => {
    mockUpdateTechnicianStatus.mockResolvedValue({ data: { order: { id: 41, returnPhase: 'received' } } });
    await coreRepository.orders.updateReturnPhase(41, 'received', 'done', { eventOriginToken: 'dashboard-41' });
    expect(mockUpdateTechnicianStatus).toHaveBeenCalledWith(41, {
      eventOriginToken: 'dashboard-41',
      reason: 'done',
      returnPhase: 'received',
    });
  });

  test('forwards bounded technician list and scoped detail config', async () => {
    const signal = new AbortController().signal;
    mockGetTechnicianOrders.mockResolvedValue({ data: { orders: [{ id: 1 }], completedOrders: [], pagination: { page: 1, pageSize: 50 } } });
    mockGetTechnicianOrderById.mockResolvedValue({ data: { order: { id: 7 } } });
    await expect(coreRepository.technicians.listOrders({ pageSize: 50, search: '050' }, { signal })).resolves.toEqual(expect.objectContaining({ orders: [{ id: 1 }] }));
    await expect(coreRepository.technicians.getOrderById('7', { signal })).resolves.toEqual({ id: 7 });
    expect(mockGetTechnicianOrders).toHaveBeenCalledWith({ pageSize: 50, search: '050' }, { signal });
    expect(mockGetTechnicianOrderById).toHaveBeenCalledWith('7', { signal });
  });

  test('forwards team summary config and safely normalizes members', async () => {
    const signal = new AbortController().signal;
    mockGetTechnicianTeamSummary.mockResolvedValue({ data: { members: null, generatedAt: '2026-08-22T00:00:00Z' } });
    await expect(coreRepository.technicians.getTeamSummary({ signal })).resolves.toEqual({
      members: [], generatedAt: '2026-08-22T00:00:00Z',
    });
    expect(mockGetTechnicianTeamSummary).toHaveBeenCalledWith({ signal });
  });

  test('forwards an order update origin separately from the persisted patch', async () => {
    mockUpdateOrder.mockResolvedValue({ data: { order: { id: 41 } } });
    await coreRepository.orders.update(41, { technicianId: 7 }, { eventOriginToken: 'assignment-41' });
    expect(mockUpdateOrder).toHaveBeenCalledWith(
      41,
      { technicianId: 7 },
      { eventOriginToken: 'assignment-41' }
    );
  });

  test('legacy range walkers use bounded cursor pages without exact counts', async () => {
    mockGetOrders
      .mockResolvedValueOnce({ data: { orders: [{ id: 1 }], hasMore: true, nextCursor: 'cursor-1', total: null } })
      .mockResolvedValueOnce({ data: { orders: [{ id: 2 }], hasMore: false, nextCursor: null, total: null } });

    await expect(coreRepository.operations.listOrdersForDateRange({
      dateFrom: '2026-08-10',
      dateTo: '2026-08-16',
      pageSize: 200,
    })).resolves.toEqual([{ id: 1 }, { id: 2 }]);

    expect(mockGetOrders.mock.calls.map(([params]) => params)).toEqual([
      {
        page: 1,
        pageSize: 100,
        cursor: undefined,
        dateFrom: '2026-08-10',
        dateTo: '2026-08-16',
        status: undefined,
        sortBy: 'scheduledDate',
        sortDir: 'asc',
        includeTotal: false,
      },
      {
        page: 2,
        pageSize: 100,
        cursor: 'cursor-1',
        dateFrom: '2026-08-10',
        dateTo: '2026-08-16',
        status: undefined,
        sortBy: 'scheduledDate',
        sortDir: 'asc',
        includeTotal: false,
      },
    ]);
  });

  test('range export traversal forwards every server-side task filter', async () => {
    mockGetOrders.mockResolvedValueOnce({ data: { orders: [{ id: 1 }], hasMore: false, nextCursor: null } });

    await coreRepository.operations.listOrdersForDateRange({
      dateFrom: '2026-08-12',
      dateTo: '2026-08-12',
      technicianId: '7',
      city: 'Riyadh',
      slaRisk: true,
      search: 'SO-41',
    });

    expect(mockGetOrders).toHaveBeenCalledWith(expect.objectContaining({
      technicianId: '7',
      city: 'Riyadh',
      slaRisk: true,
      search: 'SO-41',
    }));
  });

  test('range exports preserve multi-select and warehouse filters', async () => {
    mockGetOrders.mockResolvedValueOnce({ data: { orders: [], hasMore: false } });
    await coreRepository.operations.listOrdersForDateRange({ technicianIds: '7,8', cities: 'Dammam,Riyadh', sources: 'customer_service', acTypes: 'split', warehouseReceipt: 'not_received' });
    expect(mockGetOrders).toHaveBeenCalledWith(expect.objectContaining({ technicianIds: '7,8', cities: 'Dammam,Riyadh', sources: 'customer_service', acTypes: 'split', warehouseReceipt: 'not_received' }));
  });

  test('range export refuses a partial file at the page limit', async () => {
    mockGetOrders.mockResolvedValueOnce({ data: { orders: [{ id: 1 }], hasMore: true, nextCursor: 'next' } });
    await expect(coreRepository.operations.listOrdersForDateRange({ maxPages: 1 })).rejects.toMatchObject({ code: 'ORDER_EXPORT_LIMIT_EXCEEDED' });
  });

  test('range export refuses a broken or looping cursor', async () => {
    mockGetOrders.mockResolvedValueOnce({ data: { orders: [{ id: 1 }], hasMore: true, nextCursor: null } });
    await expect(coreRepository.operations.listOrdersForDateRange()).rejects.toMatchObject({ code: 'ORDER_EXPORT_CURSOR_INVALID' });
  });

  test('daily traversal uses cursors without a count and stops on a repeated cursor', async () => {
    mockGetOrders
      .mockResolvedValueOnce({ data: { orders: [{ id: 1 }], hasMore: true, nextCursor: 'cursor-1', total: null } })
      .mockResolvedValueOnce({ data: { orders: [{ id: 2 }], hasMore: true, nextCursor: 'cursor-1', total: null } });

    await expect(coreRepository.operations.listOrdersForDate('2026-08-10', {
      pageSize: 200,
      maxPages: 50,
    })).resolves.toEqual(expect.objectContaining({
      orders: [{ id: 1 }, { id: 2 }],
      pageSize: 100,
      hasMore: true,
      nextCursor: 'cursor-1',
      total: null,
    }));

    expect(mockGetOrders.mock.calls.map(([params]) => ({
      page: params.page,
      pageSize: params.pageSize,
      cursor: params.cursor,
      includeTotal: params.includeTotal,
    }))).toEqual([
      { page: 1, pageSize: 100, cursor: undefined, includeTotal: false },
      { page: 2, pageSize: 100, cursor: 'cursor-1', includeTotal: false },
    ]);
  });
});

 test('daily report consumes the direct Worker payload and forwards cancellation', async () => {
  const report = { operationalDate: '2026-11-09', summary: { total: 0 }, issues: { items: [] } };
  const controller = new AbortController();
  operationsService.getDailyReport.mockResolvedValue({ data: report });
  await expect(coreRepository.operations.getDailyReport({ date: report.operationalDate }, { signal: controller.signal })).resolves.toEqual(report);
  expect(operationsService.getDailyReport).toHaveBeenCalledWith({ date: report.operationalDate }, { signal: controller.signal });
 });
 test('daily report rejects an empty successful response', async () => {
  operationsService.getDailyReport.mockResolvedValue({ data: {} });
  await expect(coreRepository.operations.getDailyReport()).rejects.toThrow('Invalid daily report response');
 });
