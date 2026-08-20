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
  };
}
