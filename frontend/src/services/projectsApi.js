export function createRemoteProjectsApi(apiClient) {
  const projectPath = (projectId) => `/projects/${encodeURIComponent(String(projectId))}`;
  const commandConfig = (idempotencyKey) => ({ headers: { 'Idempotency-Key': idempotencyKey } });
  const createKey = () => (typeof window !== 'undefined' && window.crypto?.randomUUID?.()) || `project-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return {
    list: () => apiClient.get('/projects'),
    create: (payload, idempotencyKey = createKey()) => apiClient.post('/projects', payload, commandConfig(idempotencyKey)),
    getGeographyReferenceData: (config = {}) => apiClient.get('/projects/geography/reference-data', config),
    // Geography reads and writes deliberately stay on the Worker boundary. The
    // command carries the optimistic version and is audited server-side.
    getProjectGeographyReferenceData: (config = {}) => apiClient.get('/projects/geography/reference-data', config),
    getProjectGeography: (projectId, config = {}) => apiClient.get(`${projectPath(projectId)}/geography`, config),
    saveProjectGeography: (projectId, payload, idempotencyKey = createKey()) =>
      apiClient.put(`${projectPath(projectId)}/geography`, payload, commandConfig(idempotencyKey)),
    getWorkspace: (projectId, config = {}) => apiClient.get(projectPath(projectId), config),
    previewSiteImport: (projectId, file) => {
      const body = new FormData();
      body.append('file', file);
      return apiClient.post(
        `/projects/${encodeURIComponent(String(projectId))}/site-imports/preview`,
        body,
        { headers: { 'Content-Type': undefined } }
      );
    },
    commitSiteImport: (projectId, payload) =>
      apiClient.post(`/projects/${encodeURIComponent(String(projectId))}/site-imports/commit`, payload),
    listSites: (projectId, params = {}, config = {}) =>
      apiClient.get(`/projects/${encodeURIComponent(String(projectId))}/sites`, { ...config, params }),
    getSchoolFormOptions: (projectId) => apiClient.get(`${projectPath(projectId)}/sites/form-options`),
    getSchool: (projectId, siteId) => apiClient.get(`${projectPath(projectId)}/sites/${encodeURIComponent(String(siteId))}`),
    createSchool: (projectId, payload, idempotencyKey = createKey()) =>
      apiClient.post(`${projectPath(projectId)}/sites`, payload, commandConfig(idempotencyKey)),
    updateSchool: (projectId, siteId, payload, idempotencyKey = createKey()) =>
      apiClient.patch(`${projectPath(projectId)}/sites/${encodeURIComponent(String(siteId))}`, payload, commandConfig(idempotencyKey)),
    setSchoolQuantities: (projectId, siteId, payload, idempotencyKey = createKey()) =>
      apiClient.put(`${projectPath(projectId)}/sites/${encodeURIComponent(String(siteId))}/quantities`, payload, commandConfig(idempotencyKey)),
    deactivateSchool: (projectId, siteId, payload, idempotencyKey = createKey()) =>
      apiClient.post(`${projectPath(projectId)}/sites/${encodeURIComponent(String(siteId))}/deactivate`, payload, commandConfig(idempotencyKey)),
    reactivateSchool: (projectId, siteId, payload, idempotencyKey = createKey()) =>
      apiClient.post(`${projectPath(projectId)}/sites/${encodeURIComponent(String(siteId))}/reactivate`, payload, commandConfig(idempotencyKey)),
    listSiteImports: (projectId, params = {}) =>
      apiClient.get(`/projects/${encodeURIComponent(String(projectId))}/site-imports`, { params }),
    listSiteImportIssues: (projectId, params = {}) =>
      apiClient.get(`/projects/${encodeURIComponent(String(projectId))}/site-import-issues`, { params }),
    listUploaderAccess: (projectId) => apiClient.get(`${projectPath(projectId)}/uploader-access`),
    setUploaderAccess: (projectId, payload) => apiClient.put(`${projectPath(projectId)}/uploader-access`, payload),
    listProjectAudit: (projectId, params = {}) => apiClient.get(`${projectPath(projectId)}/audit`, { params }),
    getPlanningProfile: (projectId) => apiClient.get(`${projectPath(projectId)}/planning-profile`),
    updatePlanningProfile: (projectId, payload) => apiClient.put(`${projectPath(projectId)}/planning-profile`, payload),
    proposePlan: (projectId) => apiClient.post(`${projectPath(projectId)}/plans/propose`, {}),
    listPlans: (projectId, params = {}) => apiClient.get(`${projectPath(projectId)}/plans`, { params }),
    approvePlan: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/plans/approve`, payload),
    getCommandCenter: (projectId) => apiClient.get(`${projectPath(projectId)}/command-center`),
    getProgress: (projectId, params = {}, config = {}) =>
      apiClient.get(`${projectPath(projectId)}/reports/progress`, { ...config, params }),
    exportProgress: (projectId, params = {}) =>
      apiClient.get(`${projectPath(projectId)}/reports/progress`, {
        params: { ...params, format: 'csv' },
        responseType: 'blob',
      }),
    getConfiguration: (projectId, params = {}, config = {}) =>
      apiClient.get(`${projectPath(projectId)}/configuration`, { ...config, params }),
    saveCatalog: (projectId, payload, idempotencyKey) =>
      apiClient.put(`${projectPath(projectId)}/configuration/catalog`, payload, commandConfig(idempotencyKey)),
    adjustBaseline: (projectId, payload, idempotencyKey = createKey()) =>
      apiClient.post(`${projectPath(projectId)}/configuration/baseline-adjustments`, payload, commandConfig(idempotencyKey)),
    saveDraft: (projectId, payload) => apiClient.put(`${projectPath(projectId)}/configuration/draft`, payload),
    validateDraft: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/configuration/validate`, payload),
    proposeDraft: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/configuration/propose`, payload),
    publishVersion: (projectId, payload, idempotencyKey) =>
      apiClient.post(`${projectPath(projectId)}/configuration/publish`, payload, commandConfig(idempotencyKey)),
    listVersions: (projectId, params = {}, config = {}) =>
      apiClient.get(`${projectPath(projectId)}/configuration/versions`, { ...config, params }),
    compareVersions: (projectId, params = {}, config = {}) =>
      apiClient.get(`${projectPath(projectId)}/configuration/compare`, { ...config, params }),
    listChangeRequests: (projectId, params = {}, config = {}) =>
      apiClient.get(`${projectPath(projectId)}/change-requests`, { ...config, params }),
    saveChangeRequest: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/change-requests`, payload),
    proposeChangeRequest: (projectId, requestId, payload, idempotencyKey) =>
      apiClient.post(`${projectPath(projectId)}/change-requests/${encodeURIComponent(String(requestId))}/propose`, payload, commandConfig(idempotencyKey)),
    decideChangeRequest: (projectId, requestId, payload, idempotencyKey) =>
      apiClient.post(`${projectPath(projectId)}/change-requests/${encodeURIComponent(String(requestId))}/decision`, payload, commandConfig(idempotencyKey)),
    applyChangeRequest: (projectId, requestId, payload, idempotencyKey) =>
      apiClient.post(`${projectPath(projectId)}/change-requests/${encodeURIComponent(String(requestId))}/apply`, payload, commandConfig(idempotencyKey)),
    getExecution: (projectId, params = {}, config = {}) => apiClient.get(`${projectPath(projectId)}/execution`, { ...config, params }),
    listTechnicianManaged: (config = {}) => apiClient.get('/technician/projects', { ...config }),
    listTechnicianTasks: (params = {}, config = {}) =>
      apiClient.get('/technician/project-tasks', { ...config, params }),
    upsertExecutionTeam: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/execution/teams`, payload),
    assignExecutionSites: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/execution/assign`, payload),
    assignExecutionTechnician: (projectId, payload) =>
      apiClient.post(`${projectPath(projectId)}/execution/assign-technician`, payload),
    executeAction: (projectId, payload = {}, { onUploadProgress } = {}) => {
      const body = new FormData();
      for (const field of ['siteId', 'expectedVersion', 'action', 'publicNote', 'internalNote', 'reason', 'visibility', 'evidenceCategory', 'targetStage', 'allowIncompleteClosure']) {
        if (payload[field] !== undefined && payload[field] !== null) body.append(field, String(payload[field]));
      }
      body.append('quantities', JSON.stringify(Array.isArray(payload.quantities) ? payload.quantities : []));
      for (const file of payload.evidence || []) body.append('evidence', file);
      return apiClient.post(`${projectPath(projectId)}/execution/actions`, body, {
        headers: {
          'Content-Type': undefined,
          'Idempotency-Key': payload.idempotencyKey,
        },
        onUploadProgress,
      });
    },
    transitionExecutionSite: (projectId, payload = {}, { onUploadProgress } = {}) => {
      const body = new FormData();
      for (const field of ['siteId', 'expectedVersion', 'nextStage', 'publicNote', 'internalNote', 'visibility', 'evidenceKind', 'evidenceCategory']) {
        if (payload[field] !== undefined && payload[field] !== null) body.append(field, String(payload[field]));
      }
      for (const file of payload.evidence || []) body.append('evidence', file);
      return apiClient.post(`${projectPath(projectId)}/execution/transition`, body, {
        headers: { 'Content-Type': undefined },
        onUploadProgress,
      });
    },
    listCustomerAccess: (projectId) => apiClient.get(`${projectPath(projectId)}/customer-access`),
    setCustomerAccess: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/customer-access`, payload),
    listCustomerProjects: () => apiClient.get('/customer/projects'),
    getSchoolSubmissions: (projectId, siteId, params = {}, internal = false) => apiClient.get(internal ? `/projects/${projectId}/schools/${siteId}/customer-submissions` : `/customer/projects/${projectId}/schools/${siteId}/submissions`, { params }),
    submitSchool: (projectId, siteId, payload) => {
      const body = new FormData();
      for (const field of ['kind','details','phone']) body.append(field, payload[field] || '');
      for (const photo of payload.photos || []) body.append('photos', photo);
      return apiClient.post(`/customer/projects/${projectId}/schools/${siteId}/submissions`, body, { headers: { 'Content-Type': undefined, 'Idempotency-Key': payload.idempotencyKey } });
    },
    getCustomerProjectActivity: (projectId, params = {}, config = {}) => apiClient.get(`/customer/projects/${encodeURIComponent(String(projectId))}/activity`, { ...config, params }),
    getCustomerProject: (projectId, params = {}, config = {}) => apiClient.get(`/customer/projects/${encodeURIComponent(String(projectId))}`, { ...config, params }),
    getCustomerProjectSchool: (projectId, siteId, config = {}) => apiClient.get(`/customer/projects/${encodeURIComponent(String(projectId))}/schools/${encodeURIComponent(String(siteId))}`, config),
    setEvidenceVisibility: (projectId, evidenceId, visibility) =>
      apiClient.patch(`${projectPath(projectId)}/execution/evidence/${encodeURIComponent(String(evidenceId))}/visibility`, { visibility }),
    getCustomerInstallationReport: (projectId, params = {}) => apiClient.get(`/customer/projects/${encodeURIComponent(String(projectId))}/installation-report`, { params }),
    exportCustomerInstallationReport: (projectId, params = {}) => apiClient.get(`/customer/projects/${encodeURIComponent(String(projectId))}/installation-report.xlsx`, { params, responseType: 'blob' }),
    addExecutionSiteEvidence: (projectId, payload = {}, { onUploadProgress } = {}) => {
      const body = new FormData();
      for (const field of ['siteId', 'publicNote', 'visibility', 'evidenceCategory']) {
        if (payload[field] !== undefined && payload[field] !== null) body.append(field, String(payload[field]));
      }
      for (const file of payload.evidence || []) body.append('evidence', file);
      return apiClient.post(`${projectPath(projectId)}/execution/evidence`, body, {
        headers: {
          'Content-Type': undefined,
          'Idempotency-Key': payload.idempotencyKey,
        },
        onUploadProgress,
      });
    },
  };
}
