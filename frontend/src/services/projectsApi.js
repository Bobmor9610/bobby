export function createRemoteProjectsApi(apiClient) {
  return {
    list: () => apiClient.get('/projects'),
    create: (payload) => apiClient.post('/projects', payload),
    getWorkspace: (projectId) => apiClient.get(`/projects/${encodeURIComponent(String(projectId))}`),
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
  };
}
