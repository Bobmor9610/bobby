import { createRemoteProjectsApi } from './projectsApi';
import { createApiClients } from './apiClient';
import fs from 'fs';
import path from 'path';

describe('remote projects API school registry contract', () => {
  test('uses one progress endpoint for JSON and CSV with the same filters', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: {} }) };
    const api = createRemoteProjectsApi(client);
    const filters = { areaId: 2, teamId: 4, equipmentTypeId: 9, pageSize: 50, offset: 0 };
    const signal = new AbortController().signal;

    await api.getProgress('north/7', filters, { signal });
    await api.exportProgress('north/7', filters);

    expect(client.get).toHaveBeenNthCalledWith(1, '/projects/north%2F7/reports/progress', { signal, params: filters });
    expect(client.get).toHaveBeenNthCalledWith(2, '/projects/north%2F7/reports/progress', {
      params: { ...filters, format: 'csv' },
      responseType: 'blob',
    });
  });

  test('passes bounded customer page filters through the customer detail route', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: {} }) };
    const api = createRemoteProjectsApi(client);
    const signal = new AbortController().signal;
    const params = { q: 'Dammam', stage: 'assigned', limit: 20, offset: 40 };
    await api.getCustomerProject(7, params, { signal });
    expect(client.get).toHaveBeenCalledWith('/customer/projects/7', { signal, params });
  });

  test('uses the independent customer activity route with bounded pagination', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: {} }) };
    const api = createRemoteProjectsApi(client);
    await api.getCustomerProjectActivity(7, { limit: 20, offset: 40 });
    expect(client.get).toHaveBeenCalledWith('/customer/projects/7/activity', { params: { limit: 20, offset: 40 } });
  });

  test('keeps project task and action methods exposed through the shared projects service', () => {
    const source = fs.readFileSync(path.join(__dirname, 'api.js'), 'utf8');
    expect(source).toContain('listTechnicianTasks: (params = {}, config = {}) => remoteProjectsService.listTechnicianTasks(params, config)');
    expect(source).toContain('executeAction: (projectId, payload, options) => remoteProjectsService.executeAction(projectId, payload, options)');
  });
  test('passes an abort signal through the project workspace read', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: {} }) };
    const api = createRemoteProjectsApi(client);
    const signal = new AbortController().signal;
    await api.getWorkspace(5, { signal });
    expect(client.get).toHaveBeenCalledWith('/projects/5', { signal });
  });

  test('loads canonical project geography reference data through the project API', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: { regions: [{ code: 'eastern' }] } }) };
    const api = createRemoteProjectsApi(client);
    const signal = new AbortController().signal;
    await api.getGeographyReferenceData({ signal });
    expect(client.get).toHaveBeenCalledWith('/projects/geography/reference-data', { signal });
  });

  test('uses the dedicated geography read and audited save routes', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ data: {} }),
      put: jest.fn().mockResolvedValue({ data: {} }),
    };
    const api = createRemoteProjectsApi(client);
    const signal = new AbortController().signal;
    await api.getProjectGeography('north/7', { signal });
    await api.getProjectGeographyReferenceData({ signal });
    await api.saveProjectGeography('north/7', { expectedVersion: 2, areas: [] }, 'geography-key');
    expect(client.get).toHaveBeenNthCalledWith(1, '/projects/north%2F7/geography', { signal });
    expect(client.get).toHaveBeenNthCalledWith(2, '/projects/geography/reference-data', { signal });
    expect(client.put).toHaveBeenCalledWith('/projects/north%2F7/geography', { expectedVersion: 2, areas: [] }, { headers: { 'Idempotency-Key': 'geography-key' } });
  });

  test('sends project creation with an idempotency key', async () => {
    const client = { post: jest.fn().mockResolvedValue({ data: {} }) };
    const api = createRemoteProjectsApi(client);
    await api.create({ projectCode: 'P-1' }, 'create-key');
    expect(client.post).toHaveBeenCalledWith('/projects', { projectCode: 'P-1' }, { headers: { 'Idempotency-Key': 'create-key' } });
  });

  test('uses every project configuration and change-request route with exact bodies and headers', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ data: {} }),
      post: jest.fn().mockResolvedValue({ data: {} }),
      put: jest.fn().mockResolvedValue({ data: {} }),
    };
    const api = createRemoteProjectsApi(client);
    const signal = new AbortController().signal;
    const draft = { configurationVersionId: 3, expectedVersion: 2, areas: [] };

    await api.getConfiguration('north/7', { configurationVersionId: 3 }, { signal });
    await api.saveCatalog('north/7', { expectedCatalogVersion: 1, areas: [], equipmentTypes: [] }, 'catalog-key');
    await api.adjustBaseline('north/7', { siteId: 91, equipmentTypeId: 7, expectedSourceRevision: 8, expectedBaselineUnits: 8, newBaselineUnits: 9, reason: 'Approved correction' }, 'baseline-key');
    await api.saveDraft('north/7', draft);
    await api.validateDraft('north/7', draft);
    await api.proposeDraft('north/7', { configurationVersionId: 3, expectedVersion: 2 });
    await api.publishVersion('north/7', { configurationVersionId: 3, expectedVersion: 3 }, 'publish-key');
    await api.listVersions('north/7', { page: 2, pageSize: 25 }, { signal });
    await api.compareVersions('north/7', { baseVersionId: 2, targetVersionId: 3 }, { signal });
    await api.listChangeRequests('north/7', { status: 'proposed' }, { signal });
    await api.saveChangeRequest('north/7', { expectedVersion: 0, requestType: 'quantity' });
    await api.proposeChangeRequest('north/7', 9, { expectedVersion: 1 }, 'request-key');
    await api.decideChangeRequest('north/7', 9, { expectedVersion: 2, decision: 'approved' }, 'decision-key');
    await api.applyChangeRequest('north/7', 9, { expectedVersion: 3, expectedConfigurationVersion: 4 }, 'apply-key');

    expect(client.get).toHaveBeenNthCalledWith(1, '/projects/north%2F7/configuration', { signal, params: { configurationVersionId: 3 } });
    expect(client.put).toHaveBeenNthCalledWith(1, '/projects/north%2F7/configuration/catalog', { expectedCatalogVersion: 1, areas: [], equipmentTypes: [] }, { headers: { 'Idempotency-Key': 'catalog-key' } });
    expect(client.put).toHaveBeenNthCalledWith(2, '/projects/north%2F7/configuration/draft', draft);
    expect(client.post).toHaveBeenNthCalledWith(1, '/projects/north%2F7/configuration/baseline-adjustments', { siteId: 91, equipmentTypeId: 7, expectedSourceRevision: 8, expectedBaselineUnits: 8, newBaselineUnits: 9, reason: 'Approved correction' }, { headers: { 'Idempotency-Key': 'baseline-key' } });
    expect(client.post).toHaveBeenNthCalledWith(2, '/projects/north%2F7/configuration/validate', draft);
    expect(client.post).toHaveBeenNthCalledWith(3, '/projects/north%2F7/configuration/propose', { configurationVersionId: 3, expectedVersion: 2 });
    expect(client.post).toHaveBeenNthCalledWith(4, '/projects/north%2F7/configuration/publish', { configurationVersionId: 3, expectedVersion: 3 }, { headers: { 'Idempotency-Key': 'publish-key' } });
    expect(client.get).toHaveBeenNthCalledWith(2, '/projects/north%2F7/configuration/versions', { signal, params: { page: 2, pageSize: 25 } });
    expect(client.get).toHaveBeenNthCalledWith(3, '/projects/north%2F7/configuration/compare', { signal, params: { baseVersionId: 2, targetVersionId: 3 } });
    expect(client.get).toHaveBeenNthCalledWith(4, '/projects/north%2F7/change-requests', { signal, params: { status: 'proposed' } });
    expect(client.post).toHaveBeenNthCalledWith(5, '/projects/north%2F7/change-requests', { expectedVersion: 0, requestType: 'quantity' });
    expect(client.post).toHaveBeenNthCalledWith(6, '/projects/north%2F7/change-requests/9/propose', { expectedVersion: 1 }, { headers: { 'Idempotency-Key': 'request-key' } });
    expect(client.post).toHaveBeenNthCalledWith(7, '/projects/north%2F7/change-requests/9/decision', { expectedVersion: 2, decision: 'approved' }, { headers: { 'Idempotency-Key': 'decision-key' } });
    expect(client.post).toHaveBeenNthCalledWith(8, '/projects/north%2F7/change-requests/9/apply', { expectedVersion: 3, expectedConfigurationVersion: 4 }, { headers: { 'Idempotency-Key': 'apply-key' } });
  });

  test('sends school preview as multipart and keeps commit JSON explicit', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ data: {} }),
      post: jest.fn().mockResolvedValue({ data: {} }),
    };
    const api = createRemoteProjectsApi(client);
    const file = new File([new Uint8Array([1, 2])], 'schools.xlsx');

    await api.previewSiteImport(7, file);
    await api.commitSiteImport(7, {
      importId: 'id',
      expectedSourceRevision: 0,
      varianceReason: 'approved source',
    });

    expect(client.post).toHaveBeenNthCalledWith(
      1,
      '/projects/7/site-imports/preview',
      expect.any(FormData),
      { headers: { 'Content-Type': undefined } }
    );
    expect(client.post.mock.calls[0][1].get('file')).toBe(file);
    expect(client.post).toHaveBeenNthCalledWith(2, '/projects/7/site-imports/commit', {
      importId: 'id',
      expectedSourceRevision: 0,
      varianceReason: 'approved source',
    });
  });

  test('uses encoded project paths and preserves filters for school registry history', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ data: {} }),
      post: jest.fn().mockResolvedValue({ data: {} }),
    };
    const api = createRemoteProjectsApi(client);
    const params = { page: 2, pageSize: 25 };

    const signal = new AbortController().signal;
    await api.listSites('north/7', params, { signal });
    await api.listSiteImports('north/7', params);
    await api.listSiteImportIssues('north/7', params);

    expect(client.get).toHaveBeenNthCalledWith(1, '/projects/north%2F7/sites', { signal, params });
    expect(client.get).toHaveBeenNthCalledWith(2, '/projects/north%2F7/site-imports', { params });
    expect(client.get).toHaveBeenNthCalledWith(3, '/projects/north%2F7/site-import-issues', { params });
  });

  test('uses exact project uploader-access and structured audit endpoints', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ data: {} }),
      put: jest.fn().mockResolvedValue({ data: {} }),
    };
    const api = createRemoteProjectsApi(client);

    await api.listUploaderAccess('north/7');
    await api.setUploaderAccess('north/7', { userId: 51, status: 'active', expectedVersion: 0 });
    await api.listProjectAudit('north/7', { page: 2, pageSize: 50, action: 'publish' });

    expect(client.get).toHaveBeenNthCalledWith(1, '/projects/north%2F7/uploader-access');
    expect(client.put).toHaveBeenCalledWith('/projects/north%2F7/uploader-access', {
      userId: 51,
      status: 'active',
      expectedVersion: 0,
    });
    expect(client.get).toHaveBeenNthCalledWith(2, '/projects/north%2F7/audit', {
      params: { page: 2, pageSize: 50, action: 'publish' },
    });
  });

  test('clears the shared JSON content type before sending the preview FormData', async () => {
    const { apiClient } = createApiClients({ isLocalhost: true });
    const received = [];
    apiClient.defaults.adapter = async (config) => {
      received.push(config);
      return {
        config,
        data: {},
        headers: {},
        status: 200,
        statusText: 'OK',
      };
    };
    const api = createRemoteProjectsApi(apiClient);
    const file = new File([new Uint8Array([1, 2])], 'schools.xlsx');

    await api.previewSiteImport(7, file);

    expect(received).toHaveLength(1);
    expect(received[0].data).toBeInstanceOf(FormData);
    expect(received[0].data.get('file')).toBe(file);
    expect(received[0].headers.getContentType()).not.toBe('application/json');
  });

  test('uses versioned project planning endpoints without changing the shared auth transport', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ data: {} }),
      post: jest.fn().mockResolvedValue({ data: {} }),
      put: jest.fn().mockResolvedValue({ data: {} }),
    };
    const api = createRemoteProjectsApi(client);
    const profile = { expectedVersion: 2, availableTeamCount: 7 };
    const approval = { planVersionId: 31, expectedSourceRevision: 4, overrides: [], approvalReason: '' };

    await api.getPlanningProfile('north/7');
    await api.updatePlanningProfile('north/7', profile);
    await api.proposePlan('north/7');
    await api.listPlans('north/7', { page: 2 });
    await api.approvePlan('north/7', approval);
    await api.getCommandCenter('north/7');

    expect(client.get).toHaveBeenNthCalledWith(1, '/projects/north%2F7/planning-profile');
    expect(client.put).toHaveBeenCalledWith('/projects/north%2F7/planning-profile', profile);
    expect(client.post).toHaveBeenNthCalledWith(1, '/projects/north%2F7/plans/propose', {});
    expect(client.get).toHaveBeenNthCalledWith(2, '/projects/north%2F7/plans', { params: { page: 2 } });
    expect(client.post).toHaveBeenNthCalledWith(2, '/projects/north%2F7/plans/approve', approval);
    expect(client.get).toHaveBeenNthCalledWith(3, '/projects/north%2F7/command-center');
  });

  test('uses project execution endpoints and sends explicit actions as idempotent multipart', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ data: {} }),
      post: jest.fn().mockResolvedValue({ data: {} }),
    };
    const api = createRemoteProjectsApi(client);
    const evidence = new File([new Uint8Array([1, 2, 3])], 'delivery.jpg', { type: 'image/jpeg' });

    await api.getExecution(7, { stage: 'assigned' });
    await api.upsertExecutionTeam(7, { teamCode: 'R-01', name: 'Riyadh 01' });
    await api.assignExecutionSites(7, { teamId: 3, assignments: [{ siteId: 9, expectedVersion: 0 }] });
    await api.executeAction(7, {
      siteId: 9,
      expectedVersion: 1,
      action: 'record_installation',
      quantities: [{ equipmentTypeId: 71, deliveredUnits: 2, installedUnits: 2 }],
      publicNote: 'Received',
      internalNote: '',
      visibility: 'client',
      reason: 'Installed and photographed',
      idempotencyKey: '4d8e1d20-3ad4-4ae2-a46d-39ff251ba084',
      evidence: [evidence],
    });

    expect(client.get).toHaveBeenCalledWith('/projects/7/execution', { params: { stage: 'assigned' } });
    expect(client.post).toHaveBeenNthCalledWith(1, '/projects/7/execution/teams', { teamCode: 'R-01', name: 'Riyadh 01' });
    expect(client.post).toHaveBeenNthCalledWith(2, '/projects/7/execution/assign', {
      teamId: 3,
      assignments: [{ siteId: 9, expectedVersion: 0 }],
    });
    expect(client.post).toHaveBeenNthCalledWith(
      3,
      '/projects/7/execution/actions',
      expect.any(FormData),
      { headers: { 'Content-Type': undefined, 'Idempotency-Key': '4d8e1d20-3ad4-4ae2-a46d-39ff251ba084' } }
    );
    expect(client.post.mock.calls[2][1].get('evidence')).toBe(evidence);
    expect(client.post.mock.calls[2][1].get('action')).toBe('record_installation');
    expect(client.post.mock.calls[2][1].get('nextStage')).toBeNull();
    expect(JSON.parse(client.post.mock.calls[2][1].get('quantities'))).toEqual([
      { equipmentTypeId: 71, deliveredUnits: 2, installedUnits: 2 },
    ]);
  });

  test('patches evidence visibility by project and evidence id', async () => {
    const client = { patch: jest.fn().mockResolvedValue({ data: {} }) };
    const api = createRemoteProjectsApi(client);
    await api.setEvidenceVisibility(7, 88, 'client');
    expect(client.patch).toHaveBeenCalledWith('/projects/7/execution/evidence/88/visibility', { visibility: 'client' });
  });

  test('fetches the customer installation report as JSON', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: { project: {}, schools: [] } }) };
    const api = createRemoteProjectsApi(client);
    await api.getCustomerInstallationReport(7);
    expect(client.get).toHaveBeenCalledWith('/customer/projects/7/installation-report', { params: {} });
  });

  test('forwards an installed-date range when fetching the customer installation report', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: { project: {}, schools: [] } }) };
    const api = createRemoteProjectsApi(client);
    await api.getCustomerInstallationReport(7, { installedFrom: '2026-09-01', installedTo: '2026-09-30' });
    expect(client.get).toHaveBeenCalledWith('/customer/projects/7/installation-report', { params: { installedFrom: '2026-09-01', installedTo: '2026-09-30' } });
  });

  test('exports the customer installation report as a blob', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: new Blob(['xlsx']) }) };
    const api = createRemoteProjectsApi(client);
    await api.exportCustomerInstallationReport(7);
    expect(client.get).toHaveBeenCalledWith('/customer/projects/7/installation-report.xlsx', { params: {}, responseType: 'blob' });
  });

  test('forwards an installed-date range when exporting the customer installation report', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: new Blob(['xlsx']) }) };
    const api = createRemoteProjectsApi(client);
    await api.exportCustomerInstallationReport(7, { installedFrom: '2026-09-01', installedTo: '2026-09-30' });
    expect(client.get).toHaveBeenCalledWith('/customer/projects/7/installation-report.xlsx', { params: { installedFrom: '2026-09-01', installedTo: '2026-09-30' }, responseType: 'blob' });
  });

  test('posts standalone evidence to the execution evidence endpoint with idempotency and progress', async () => {
    const client = { post: jest.fn().mockResolvedValue({ data: {} }) };
    const api = createRemoteProjectsApi(client);
    const onUploadProgress = jest.fn();
    const evidence = new File(['x'], 'serial.jpg', { type: 'image/jpeg' });
    await api.addExecutionSiteEvidence(7, {
      siteId: 102,
      evidenceCategory: 'serial_number',
      visibility: 'client',
      evidence: [evidence],
      idempotencyKey: '4d8e1d20-3ad4-4ae2-a46d-39ff251ba084',
    }, { onUploadProgress });

    expect(client.post).toHaveBeenCalledWith(
      '/projects/7/execution/evidence',
      expect.any(FormData),
      { headers: { 'Content-Type': undefined, 'Idempotency-Key': '4d8e1d20-3ad4-4ae2-a46d-39ff251ba084' }, onUploadProgress },
    );
    const body = client.post.mock.calls[0][1];
    expect(body.get('siteId')).toBe('102');
    expect(body.get('evidenceCategory')).toBe('serial_number');
    expect(body.get('visibility')).toBe('client');
    expect(body.get('evidence')).toBe(evidence);
  });

  test('forwards an onUploadProgress callback into the execute-action request config', async () => {
    const client = { post: jest.fn().mockResolvedValue({ data: {} }) };
    const api = createRemoteProjectsApi(client);
    const onUploadProgress = jest.fn();
    await api.executeAction(7, { siteId: 1, expectedVersion: 1, action: 'record_installation', evidence: [] }, { onUploadProgress });
    const [, , config] = client.post.mock.calls[client.post.mock.calls.length - 1];
    expect(config.onUploadProgress).toBe(onUploadProgress);
  });

  test('forwards abort config on manager-owned project reads', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: {} }) };
    const api = createRemoteProjectsApi(client);
    const signal = new AbortController().signal;
    await api.listTechnicianManaged({ signal });
    await api.getExecution(7, { limit: 100 }, { signal });
    await api.listTechnicianTasks({ q: 'SCH-1', stage: 'delivered' }, { signal });
    expect(client.get).toHaveBeenNthCalledWith(1, '/technician/projects', { signal });
    expect(client.get).toHaveBeenNthCalledWith(2, '/projects/7/execution', { signal, params: { limit: 100 } });
    expect(client.get).toHaveBeenNthCalledWith(3, '/technician/project-tasks', { signal, params: { q: 'SCH-1', stage: 'delivered' } });
  });
});

describe('project school commands', () => {
  const apiClient = { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn() };
  const api = createRemoteProjectsApi(apiClient);
  const key = '3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d';

  beforeEach(() => jest.clearAllMocks());

  it('reads form options and a school', () => {
    api.getSchoolFormOptions(10);
    api.getSchool(10, 902);
    expect(apiClient.get).toHaveBeenNthCalledWith(1, '/projects/10/sites/form-options');
    expect(apiClient.get).toHaveBeenNthCalledWith(2, '/projects/10/sites/902');
  });

  it('sends school commands with an idempotency key', () => {
    const config = { headers: { 'Idempotency-Key': key } };
    api.createSchool(10, { name: 'م' }, key);
    api.updateSchool(10, 902, { expectedVersion: 2 }, key);
    api.setSchoolQuantities(10, 902, { expectedVersion: 2 }, key);
    api.deactivateSchool(10, 902, { expectedVersion: 2 }, key);
    api.reactivateSchool(10, 902, { expectedVersion: 3 }, key);
    expect(apiClient.post).toHaveBeenCalledWith('/projects/10/sites', { name: 'م' }, config);
    expect(apiClient.patch).toHaveBeenCalledWith('/projects/10/sites/902', { expectedVersion: 2 }, config);
    expect(apiClient.put).toHaveBeenCalledWith('/projects/10/sites/902/quantities', { expectedVersion: 2 }, config);
    expect(apiClient.post).toHaveBeenCalledWith('/projects/10/sites/902/deactivate', { expectedVersion: 2 }, config);
    expect(apiClient.post).toHaveBeenCalledWith('/projects/10/sites/902/reactivate', { expectedVersion: 3 }, config);
  });
});
