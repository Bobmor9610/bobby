import coreRepository from './coreRepository';

export const customerServiceRepository = {
  async getCustomerFileByPhone(phone) {
    return coreRepository.customers.getFileByQuery(phone);
  },

  async getCustomerFileByQuery(query) {
    return coreRepository.customers.getFileByQuery(query);
  },

  async listComplaints(params = {}) {
    return coreRepository.complaints.list(params);
  },

  async listOrders(params = {}) {
    return coreRepository.orders.list(params);
  },

  async listOpenReturns(params = {}) {
    return coreRepository.operations.listOpenReturns(params);
  },

  async createComplaint(payload) {
    return coreRepository.complaints.create(payload);
  },

  async createOrder(payload) {
    return coreRepository.orders.create(payload);
  },

  async updateComplaintWorkflow(complaintId, patch) {
    return coreRepository.complaints.updateWorkflow(complaintId, patch);
  },

  async assignComplaintManager(complaintId, assignment) {
    return coreRepository.complaints.assignManager(complaintId, assignment);
  },
};

export default customerServiceRepository;
