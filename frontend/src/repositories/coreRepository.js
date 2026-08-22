import { operationsService, projectsService } from '../services/api';

const getPayloadData = (response) => response?.data || {};

export const coreRepository = {
  projects: {
    async list() {
      const data = getPayloadData(await projectsService.list());
      return Array.isArray(data.projects) ? data.projects : [];
    },

    async create(payload) {
      return getPayloadData(await projectsService.create(payload));
    },

    async getWorkspace(projectId) {
      return getPayloadData(await projectsService.getWorkspace(projectId));
    },

    async previewSiteImport(projectId, file) {
      return getPayloadData(await projectsService.previewSiteImport(projectId, file));
    },

    async commitSiteImport(projectId, payload) {
      return getPayloadData(await projectsService.commitSiteImport(projectId, payload));
    },

    async listSites(projectId, params = {}) {
      return getPayloadData(await projectsService.listSites(projectId, params));
    },

    async listSiteImports(projectId, params = {}) {
      return getPayloadData(await projectsService.listSiteImports(projectId, params));
    },

    async listSiteImportIssues(projectId, params = {}) {
      return getPayloadData(await projectsService.listSiteImportIssues(projectId, params));
    },

    async getPlanningProfile(projectId) {
      return getPayloadData(await projectsService.getPlanningProfile(projectId));
    },

    async updatePlanningProfile(projectId, payload) {
      return getPayloadData(await projectsService.updatePlanningProfile(projectId, payload));
    },

    async proposePlan(projectId) {
      return getPayloadData(await projectsService.proposePlan(projectId));
    },

    async listPlans(projectId, params = {}) {
      return getPayloadData(await projectsService.listPlans(projectId, params));
    },

    async approvePlan(projectId, payload) {
      return getPayloadData(await projectsService.approvePlan(projectId, payload));
    },

    async getCommandCenter(projectId) {
      return getPayloadData(await projectsService.getCommandCenter(projectId));
    },

    async getExecution(projectId, params = {}) {
      return getPayloadData(await projectsService.getExecution(projectId, params));
    },

    async listTechnicianManaged() {
      const data = getPayloadData(await projectsService.listTechnicianManaged());
      return Array.isArray(data.projects) ? data.projects : [];
    },

    async upsertExecutionTeam(projectId, payload) {
      return getPayloadData(await projectsService.upsertExecutionTeam(projectId, payload));
    },

    async assignExecutionSites(projectId, payload) {
      return getPayloadData(await projectsService.assignExecutionSites(projectId, payload));
    },

    async assignExecutionTechnician(projectId, payload) {
      return getPayloadData(await projectsService.assignExecutionTechnician(projectId, payload));
    },

    async transitionExecutionSite(projectId, payload) {
      return getPayloadData(await projectsService.transitionExecutionSite(projectId, payload));
    },

    async listCustomerAccess(projectId) {
      return getPayloadData(await projectsService.listCustomerAccess(projectId));
    },

    async setCustomerAccess(projectId, payload) {
      return getPayloadData(await projectsService.setCustomerAccess(projectId, payload));
    },

    async listCustomerProjects() {
      const data = getPayloadData(await projectsService.listCustomerProjects());
      return Array.isArray(data.projects) ? data.projects : [];
    },

    async getCustomerProject(projectId) {
      return getPayloadData(await projectsService.getCustomerProject(projectId));
    },
  },

  customers: {
    async getFileByPhone(phone) {
      return getPayloadData(await operationsService.getCustomerFile({ phone }));
    },

    async getFileByQuery(query) {
      return getPayloadData(await operationsService.getCustomerFile({ q: query, phone: query }));
    },
  },

  orders: {
    async list(params = {}) {
      const data = getPayloadData(await operationsService.getOrders(params));
      const orders = Array.isArray(data.orders) ? data.orders : Array.isArray(data.items) ? data.items : [];
      return {
        ...data,
        orders,
        items: orders,
      };
    },

    async create(payload) {
      return getPayloadData(await operationsService.createOrder(payload));
    },

    async update(orderId, patch) {
      return getPayloadData(await operationsService.updateOrder(orderId, patch));
    },

    async updateStatus(orderId, status) {
      return getPayloadData(await operationsService.updateOrderStatus(orderId, status));
    },

    async updateReturnPhase(orderId, returnPhase, reason = '') {
      return getPayloadData(await operationsService.updateTechnicianStatus(orderId, {
        returnPhase,
        reason,
      }));
    },

    async quickUpdateStatus(orderId, status) {
      return getPayloadData(await operationsService.quickUpdateOrderStatus(orderId, status));
    },
  },

  complaints: {
    async list(params = {}) {
      const data = getPayloadData(await operationsService.getComplaints(params));
      return Array.isArray(data.data) ? data.data : Array.isArray(data.complaints) ? data.complaints : [];
    },

    async create(payload) {
      return getPayloadData(await operationsService.createComplaint(payload));
    },

    async updateWorkflow(complaintId, patch) {
      return coreRepository.orders.update(complaintId, patch);
    },
  },

  technicians: {
    async getWorkspace(technicianId) {
      return getPayloadData(await operationsService.getTechnicianOrders(technicianId));
    },

    async create(payload) {
      return getPayloadData(await operationsService.createTechnician(payload));
    },

    async update(technicianId, payload) {
      return getPayloadData(await operationsService.updateTechnician(technicianId, payload));
    },

    async remove(technicianId) {
      return getPayloadData(await operationsService.deleteTechnician(technicianId));
    },

    async updateAvailability(technicianId, payload) {
      return getPayloadData(await operationsService.updateTechnicianAvailability(technicianId, payload));
    },

    async updateOrderStatus(orderId, status, extra = {}) {
      return getPayloadData(await operationsService.updateTechnicianStatus(orderId, status, extra));
    },

    async uploadProof(orderId, payload) {
      return getPayloadData(await operationsService.uploadPhoto(orderId, payload));
    },

    async requestClosure(orderId, payload) {
      return getPayloadData(await operationsService.requestClosure(orderId, payload));
    },

    async submitClosureOtp(orderId, otpCode) {
      return getPayloadData(await operationsService.submitClosureOtp(orderId, otpCode));
    },
  },

  operations: {
    async getDashboard(params = {}) {
      return getPayloadData(await operationsService.getDashboard(params));
    },

    async getSummary() {
      return getPayloadData(await operationsService.getSummary());
    },

    async getAssignmentSettings() {
      return getPayloadData(await operationsService.getAssignmentSettings());
    },

    async updateAssignmentSettings(payload = {}) {
      return getPayloadData(await operationsService.updateAssignmentSettings(payload));
    },

    async autoAssignOrders(payload = {}) {
      return getPayloadData(await operationsService.autoAssignOrders(payload));
    },

    async listEndOfDaySnapshots(params = {}) {
      const data = getPayloadData(await operationsService.listEndOfDaySnapshots(params));
      return Array.isArray(data.snapshots) ? data.snapshots : [];
    },

    async createEndOfDaySnapshot(payload = {}) {
      return getPayloadData(await operationsService.createEndOfDaySnapshot(payload));
    },

    async getAssignmentReview(params = {}) {
      const data = getPayloadData(await operationsService.getAssignmentReview(params));
      const orders = Array.isArray(data.orders) ? data.orders : Array.isArray(data.items) ? data.items : [];
      return {
        ...data,
        orders,
        items: orders,
      };
    },

    async rematchExcelCodes(payload = {}) {
      return getPayloadData(await operationsService.rematchExcelCodes(payload));
    },

    async sendAnnouncement(payload = {}) {
      return getPayloadData(await operationsService.sendAnnouncement(payload));
    },

    async listOrdersForDate(date, { pageSize = 200, status = '', sortBy = 'scheduledDate', sortDir = 'asc', maxPages = 10 } = {}) {
      const firstData = await coreRepository.orders.list({
        page: 1,
        pageSize,
        dateFrom: date,
        dateTo: date,
        status: status || undefined,
        sortBy,
        sortDir,
        includeTotal: true,
      });
      const firstOrders = firstData.orders || firstData.items || [];
      const orders = [...firstOrders];
      let cursor = firstData.nextCursor || '';
      const totalPages = Math.min(Math.max(1, Number(firstData.totalPages || 1)), Math.max(1, Number(maxPages || 1)));
      for (let page = 2; page <= totalPages && firstData.hasMore; page += 1) {
        const data = await coreRepository.orders.list({
          page,
          pageSize,
          cursor: cursor || undefined,
          dateFrom: date,
          dateTo: date,
          status: status || undefined,
          sortBy,
          sortDir,
          includeTotal: false,
        });
        const pageOrders = data.orders || data.items || [];
        orders.push(...pageOrders);
        cursor = data.nextCursor || '';
        if (!data.hasMore || pageOrders.length < pageSize) {
          break;
        }
      }
      return {
        ...firstData,
        orders,
        items: orders,
        page: 1,
        pageSize,
        hasMore: false,
      };
    },

    async listOrdersForDateRange({
      dateFrom,
      dateTo,
      status,
      sortBy = 'scheduledDate',
      sortDir = 'asc',
      pageSize = 200,
      maxPages = 12,
    } = {}) {
      const items = [];
      let cursor = '';

      for (let page = 1; page <= maxPages; page += 1) {
        const data = await coreRepository.orders.list({
          page,
          pageSize,
          cursor: cursor || undefined,
          dateFrom,
          dateTo,
          status: status || undefined,
          sortBy,
          sortDir,
          includeTotal: page === 1,
        });
        const pageItems = data.orders || data.items || [];
        items.push(...pageItems);
        cursor = data.nextCursor || '';
        if (!data.hasMore || pageItems.length < pageSize) {
          break;
        }
      }

      return Array.from(
        items
          .reduce((result, order) => {
            const key = String(order?.id || order?.soId || order?.requestNumber || '').trim();
            if (!key || !result.has(key)) {
              result.set(key || `row-${result.size}`, order);
            }
            return result;
          }, new Map())
          .values()
      );
    },

    async listOpenReturns({ pageSize = 200, maxPages = 8 } = {}) {
      const items = [];
      let cursor = '';

      for (let page = 1; page <= maxPages; page += 1) {
        const data = await coreRepository.orders.list({
          page,
          pageSize,
          cursor: cursor || undefined,
          status: 'return_request',
          sortBy: 'updatedAt',
          sortDir: 'desc',
          includeTotal: page === 1,
        });
        const pageItems = data.orders || data.items || [];
        items.push(...pageItems);
        cursor = data.nextCursor || '';
        if (!data.hasMore || pageItems.length < pageSize) {
          break;
        }
      }

      return Array.from(
        items
          .reduce((result, order) => {
            const key = String(order?.id || order?.soId || order?.requestNumber || '').trim();
            if (!key || !result.has(key)) {
              result.set(key || `return-${result.size}`, order);
            }
            return result;
          }, new Map())
          .values()
      );
    },
  },

  imports: {
    async uploadExcelSource(file) {
      return getPayloadData(await operationsService.uploadExcelSource(file));
    },

    async importOrdersFromExcel(fileName, preview, options = {}) {
      return getPayloadData(await operationsService.importOrdersFromExcel(fileName, preview, options));
    },
  },

  chats: {
    async getWhatsApp(orderId) {
      return getPayloadData(await operationsService.getOrderWhatsAppChat(orderId));
    },

    async sendWhatsApp(orderId, payload) {
      return getPayloadData(await operationsService.sendOrderWhatsAppChat(orderId, payload));
    },

    async getInternal(orderId) {
      return getPayloadData(await operationsService.getOrderMessages(orderId));
    },

    async sendInternal(orderId, message) {
      return getPayloadData(await operationsService.sendOrderMessage(orderId, message));
    },
  },
};

export default coreRepository;
