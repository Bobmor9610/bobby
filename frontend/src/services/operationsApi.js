const compactOrderId = (orderId) => String(orderId).replace(/^ORD-/, '');

export function createRemoteOperationsApi(apiClient) {
  return {
    getDashboard: (params = {}) => apiClient.get('/operations/dashboard', { params }),
    getAnalytics: (params = {}, config = {}) => apiClient.get('/operations/analytics', { ...config, params }),
    getDailyReport: (params = {}, config = {}) => apiClient.get('/operations/daily-report', { ...config, params }),
    getReferenceData: (config = {}) => apiClient.get('/operations/reference-data', { ...config }),
    getOrderIntakeReferenceData: (config = {}) => apiClient.get('/order-intake/reference-data', { ...config }),
    getAdminDeviceCatalog: (config = {}) => apiClient.get('/admin/order-intake/device-types', { ...config }),
    updateAdminDeviceCatalog: (data, config = {}) => apiClient.put('/admin/order-intake/device-types', data, { ...config }),
    getOrderById: (orderId, config = {}) => apiClient.get(`/operations/orders/${compactOrderId(orderId)}`, { ...config }),
    executeOrderControl: (orderId, data) => apiClient.post(`/admin/orders/${compactOrderId(orderId)}/control-actions`, data),
    listTaskPage: (params = {}, config = {}) => apiClient.get('/operations/orders', { ...config, params }),
    getAssignmentSettings: () => apiClient.get('/operations/assignment-settings'),
    updateAssignmentSettings: (data = {}) => apiClient.put('/operations/assignment-settings', data),
    listEndOfDaySnapshots: (params = {}) => apiClient.get('/operations/end-of-day-snapshots', { params }),
    createEndOfDaySnapshot: (data = {}) => apiClient.post('/operations/end-of-day-snapshots', data),
    getOrders: (params = {}) => apiClient.get('/operations/orders', { params }),
    getTechnicianOrders: (params = {}, config = {}) => apiClient.get('/technician/orders', { ...config, params }),
    getTechnicianOrderById: (orderId, config = {}) => apiClient.get(`/technician/orders/${String(orderId).replace(/^ORD-/, '')}`, { ...config }),
    updateTechnicianWarehouseReceipt: (orderId, received) => apiClient.put(`/technician/orders/${compactOrderId(orderId)}/warehouse-receipt`, { received }),
    getTechnicianTeamSummary: (config = {}) => apiClient.get('/technician/team-summary', { ...config }),
    getTechnicianWorkspaceSummary: (operationalDate, config = {}) => apiClient.get('/technician/workspace-summary', { ...config, params: { operationalDate } }),
    createOrder: (data) => apiClient.post('/operations/orders', data),
    getCustomerFile: (params = {}) => apiClient.get('/customer-service/customer-file', { params }),
    getComplaints: (params = {}) => apiClient.get('/customer-service/complaints', { params }),
    createComplaint: (data) => apiClient.post('/customer-service/complaints', data),
    updateComplaint: (complaintId, data) => apiClient.patch(`/customer-service/complaints/${String(complaintId)}`, data),
    assignComplaintManager: (complaintId, data) => apiClient.put(`/operations/complaints/${String(complaintId).replace(/^CMP-/i, '')}/manager-assignment`, data),
    getTechnicianComplaints: (config = {}) => apiClient.get('/technician/complaints', { ...config }),
    importOrders: (data) => apiClient.post('/operations/orders/import', data),
    autoAssignOrders: (data) => apiClient.post('/operations/orders/auto-assign', data),
    rematchExcelCodes: (data) => apiClient.post('/operations/orders/rematch-excel-codes', data),
    getAssignmentReview: (params = {}) => apiClient.get('/operations/orders/assignment-review', { params }),
    autoUnassignOrders: (data) => apiClient.post('/operations/orders/auto-unassign', data),
    sendAnnouncement: (data) => apiClient.post('/operations/announcements', data),
    getOrderMessages: (orderId) => apiClient.get(`/operations/orders/${compactOrderId(orderId)}/messages`),
    sendOrderMessage: (orderId, message) => apiClient.post(`/operations/orders/${compactOrderId(orderId)}/messages`, { message }),
    getOrderWhatsAppChat: (orderId) => apiClient.get(`/operations/orders/${compactOrderId(orderId)}/whatsapp-chat`),
    sendOrderWhatsAppChat: (orderId, payload) => apiClient.post(`/operations/orders/${compactOrderId(orderId)}/whatsapp-chat`, payload),
    sendWhatsAppByReference: (payload) => apiClient.post('/operations/whatsapp/send', payload),
    createImportJob: (data) => apiClient.post('/operations/orders/import-jobs', data),
    getImportJob: (jobId) => apiClient.get(`/operations/orders/import-jobs/${String(jobId)}`),
    processImportJob: (jobId, data) => apiClient.post(`/operations/orders/import-jobs/${String(jobId)}/process`, data),
    uploadExcelSource: (formData) => apiClient.post('/operations/excel-import/preview-upload', formData),
    createTechnician: (data) => apiClient.post('/operations/technicians', data),
    updateTechnician: (technicianId, data) => apiClient.put(`/operations/technicians/${String(technicianId)}`, data),
    deleteTechnician: (technicianId) => apiClient.delete(`/operations/technicians/${String(technicianId)}`),
    updateOrder: (orderId, data) => apiClient.put(`/operations/orders/${compactOrderId(orderId)}`, data),
    quickUpdateOrderStatus: (orderId, status) => apiClient.patch(`/orders/${compactOrderId(orderId)}`, { status }),
    updateOrderStatus: (orderId, status) => apiClient.put(`/operations/orders/${compactOrderId(orderId)}/status`, { status }),
    updateTechnicianStatus: (orderId, payload) => apiClient.put(`/operations/orders/${compactOrderId(orderId)}/status`, payload),
    updateTechnicianAvailability: (technicianId, statusOrPayload) =>
      apiClient.put(
        `/operations/technicians/${String(technicianId)}/status`,
        typeof statusOrPayload === 'string' ? { status: statusOrPayload } : statusOrPayload
      ),
    uploadPhoto: (orderId, file) => {
      const body = new FormData();
      body.append('photo', file);
      return apiClient.post(
        `/operations/orders/${compactOrderId(orderId)}/photos`,
        body,
        { headers: { 'Content-Type': undefined } }
      );
    },
    requestClosure: (orderId, data) => apiClient.post(`/operations/orders/${compactOrderId(orderId)}/close-request`, data),
    submitClosureOtp: (orderId, otpCode) => apiClient.post(`/operations/orders/${compactOrderId(orderId)}/close-otp`, { otpCode }),
    completeInternal: (orderId) => apiClient.post(`/operations/orders/${compactOrderId(orderId)}/complete-internal`),
    cancelOrder: (orderId, reason) => apiClient.post(`/operations/orders/${compactOrderId(orderId)}/cancel`, { reason }),
    approveClosure: (orderId) => apiClient.post(`/operations/orders/${compactOrderId(orderId)}/close-approve`),
    getSummary: () => apiClient.get('/operations/summary'),
  };
}
