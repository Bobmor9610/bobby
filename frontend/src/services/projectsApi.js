export function createRemoteProjectsApi(apiClient) {
  return {
    list: () => apiClient.get('/projects'),
    create: (payload) => apiClient.post('/projects', payload),
    getWorkspace: (projectId) => apiClient.get(`/projects/${encodeURIComponent(String(projectId))}`),
  };
}
