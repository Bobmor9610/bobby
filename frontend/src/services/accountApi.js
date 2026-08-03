export function createRemoteAccountApi(apiClient) {
  return {
    login: (email, password, workspaceRole = '') => apiClient.post('/auth/login', { email, password, workspaceRole }),
    logout: () => apiClient.post('/auth/logout'),
    listUsers: () => apiClient.get('/admin/users'),
    createCustomer: (payload) => apiClient.post('/admin/users', { ...payload, role: 'customer' }),
    createUser: (payload) => apiClient.post('/admin/users', payload),
    updateUser: (userId, payload) => apiClient.put(`/admin/users/${String(userId)}`, payload),
    getAuditSummary: () => apiClient.get('/admin/audit-summary'),
    getAuditLogs: (params = {}) => apiClient.get('/admin/audit-logs', { params }),
  };
}
