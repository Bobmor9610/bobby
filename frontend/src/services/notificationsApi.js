export function createRemoteNotificationsApi(apiClient) {
  return {
    getConfig: () => apiClient.get('/notifications/config'),
    subscribe: (subscription) => apiClient.post('/notifications/subscribe', subscription),
    list: () => apiClient.get('/notifications'),
    markAllRead: () => apiClient.put('/notifications/read-all'),
    markRead: (id) => apiClient.put(`/notifications/${id}/read`),
  };
}
