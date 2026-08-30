export function createRemoteAccountApi(apiClient) {
  return {
    login: (email, password, workspaceRole = '') => apiClient.post(
      '/auth/browser/login',
      { email, password, workspaceRole },
      { skipAuthInvalidation: true, skipAuthRefresh: true }
    ),
    getSession: () => apiClient.get('/auth/session', {
      skipAuthInvalidation: true,
      allowAuthRefresh: true,
    }),
    changePassword: (newPassword, confirmPassword) => apiClient.post(
      '/auth/password',
      { newPassword, confirmPassword },
      { skipAuthInvalidation: true, skipAuthRefresh: true }
    ),
    logout: () => apiClient.post('/auth/logout'),
    listUsers: () => apiClient.get('/admin/users'),
    createCustomer: (payload) => apiClient.post('/admin/users', { ...payload, role: 'customer' }),
    createUser: (payload) => apiClient.post('/admin/users', payload),
    updateUser: (userId, payload) => apiClient.put(`/admin/users/${String(userId)}`, payload),
    deleteUser: (userId) => apiClient.delete(`/admin/users/${String(userId)}`),
    getAuditSummary: () => apiClient.get('/admin/audit-summary'),
    getAuditLogs: (params = {}) => apiClient.get('/admin/audit-logs', { params }),
    getSystemControlOverview: () => apiClient.get('/admin/system-control/overview'),
  };
}
