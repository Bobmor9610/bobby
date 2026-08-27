export function createRemoteProjectsApi(apiClient) {
  const projectPath = (projectId) => `/projects/${encodeURIComponent(String(projectId))}`;
  return {
    list: () => apiClient.get('/projects'),
    create: (payload) => apiClient.post('/projects', payload),
    getWorkspace: (projectId) => apiClient.get(projectPath(projectId)),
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
    listSites: (projectId, params = {}) =>
      apiClient.get(`/projects/${encodeURIComponent(String(projectId))}/sites`, { params }),
    listSiteImports: (projectId, params = {}) =>
      apiClient.get(`/projects/${encodeURIComponent(String(projectId))}/site-imports`, { params }),
    listSiteImportIssues: (projectId, params = {}) =>
      apiClient.get(`/projects/${encodeURIComponent(String(projectId))}/site-import-issues`, { params }),
    getPlanningProfile: (projectId) => apiClient.get(`${projectPath(projectId)}/planning-profile`),
    updatePlanningProfile: (projectId, payload) => apiClient.put(`${projectPath(projectId)}/planning-profile`, payload),
    proposePlan: (projectId) => apiClient.post(`${projectPath(projectId)}/plans/propose`, {}),
    listPlans: (projectId, params = {}) => apiClient.get(`${projectPath(projectId)}/plans`, { params }),
    approvePlan: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/plans/approve`, payload),
    getCommandCenter: (projectId) => apiClient.get(`${projectPath(projectId)}/command-center`),
    getExecution: (projectId, params = {}, config = {}) => apiClient.get(`${projectPath(projectId)}/execution`, { ...config, params }),
    listTechnicianManaged: (config = {}) => apiClient.get('/technician/projects', { ...config }),
    upsertExecutionTeam: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/execution/teams`, payload),
    assignExecutionSites: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/execution/assign`, payload),
    assignExecutionTechnician: (projectId, payload) =>
      apiClient.post(`${projectPath(projectId)}/execution/assign-technician`, payload),
    transitionExecutionSite: (projectId, payload = {}) => {
      const body = new FormData();
      for (const field of ['siteId', 'expectedVersion', 'nextStage', 'publicNote', 'internalNote', 'visibility', 'evidenceKind']) {
        if (payload[field] !== undefined && payload[field] !== null) body.append(field, String(payload[field]));
      }
      for (const file of payload.evidence || []) body.append('evidence', file);
      return apiClient.post(`${projectPath(projectId)}/execution/transition`, body, {
        headers: { 'Content-Type': undefined },
      });
    },
    listCustomerAccess: (projectId) => apiClient.get(`${projectPath(projectId)}/customer-access`),
    setCustomerAccess: (projectId, payload) => apiClient.post(`${projectPath(projectId)}/customer-access`, payload),
    listCustomerProjects: () => apiClient.get('/customer/projects'),
    getCustomerProject: (projectId) => apiClient.get(`/customer/projects/${encodeURIComponent(String(projectId))}`),
  };
}
