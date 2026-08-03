export function createRemoteSettingsApi(apiClient) {
  return {
    getFooter: () => apiClient.get('/footer'),
    getAdminFooter: () => apiClient.get('/admin/footer'),
    updateFooter: (payload) => apiClient.put('/admin/footer', payload),
    getHome: () => apiClient.get('/home-settings'),
    getAdminHome: () => apiClient.get('/admin/home-settings'),
    updateHome: (payload) => apiClient.put('/admin/home-settings', payload),
    getOrderSources: () => apiClient.get('/admin/order-sources'),
    updateOrderSource: (sourceId, payload) => apiClient.put(`/admin/order-sources/${String(sourceId)}`, payload),
    syncOrderSource: (sourceId) => apiClient.post(`/admin/order-sources/${String(sourceId)}/sync`),
    processOrderSourceQueue: (sourceId) => apiClient.post(`/admin/order-sources/${String(sourceId)}/queue/process`),
    getKumeeltechAppControl: () => apiClient.get('/admin/kumeeltech/app-control'),
    updateKumeeltechAppControl: (payload) => apiClient.put('/admin/kumeeltech/app-control', payload),
    listKumeeltechDevices: (params = {}) => apiClient.get('/admin/kumeeltech/devices', { params }),
    updateKumeeltechDevice: (deviceId, payload) =>
      apiClient.put(`/admin/kumeeltech/devices/${encodeURIComponent(String(deviceId))}`, payload),
  };
}
