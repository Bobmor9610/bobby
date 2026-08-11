import { operationsService } from '../services/api';

const getPayloadData = (response) => response?.data || {};

export const coreRepository = {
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

    async updateReturnPhase(orderId, returnPhase, reason = '', options = {}) {
      return getPayloadData(await operationsService.updateTechnicianStatus(orderId, {
        returnPhase,
        reason,
        eventOriginToken: options.eventOriginToken,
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

    async recordOrderExport(orderId, payload) {
      return getPayloadData(await operationsService.recordOrderExport(orderId, payload));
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
    async getAnalytics(params = {}, config = {}) {
      const data = getPayloadData(await operationsService.getAnalytics(params, config));
      return {
        ...data,
        byStatus: Array.isArray(data.byStatus) ? data.byStatus : [],
        byDate: Array.isArray(data.byDate) ? data.byDate : [],
        byTechnician: Array.isArray(data.byTechnician) ? data.byTechnician : [],
        byArea: Array.isArray(data.byArea) ? data.byArea : [],
      };
    },

    async getReferenceData(config = {}) {
      const data = getPayloadData(await operationsService.getReferenceData(config));
      return {
        ...data,
        technicians: Array.isArray(data.technicians) ? data.technicians : [],
        areas: Array.isArray(data.areas) ? data.areas : [],
      };
    },

    async getOrderById(orderId, config = {}) {
      const data = getPayloadData(await operationsService.getOrderById(orderId, config));
      return data.order || null;
    },

    async listTaskPage(params = {}, config = {}) {
      const data = getPayloadData(await operationsService.listTaskPage(params, config));
      const orders = Array.isArray(data.orders) ? data.orders : Array.isArray(data.items) ? data.items : [];
      return { ...data, orders, items: orders };
    },

    async getDashboard(params = {}) {
      return getPayloadData(await operationsService.getDashboard(params));
    },

    async getDailyReport(params = {}, config = {}) {
      const data = getPayloadData(await operationsService.getDailyReport(params, config));
      return data.report || null;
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

    async listOrdersForDate(date, { pageSize = 40, status = '', sortBy = 'scheduledDate', sortDir = 'asc', maxPages = 10 } = {}) {
      const boundedPageSize = Math.min(100, Math.max(1, Number(pageSize) || 40));
      const boundedMaxPages = Math.min(50, Math.max(1, Number(maxPages) || 10));
      const seenCursors = new Set();
      const orders = [];
      let cursor = '';
      let firstData = null;
      let hasMore = false;
      let nextCursor = null;

      for (let page = 1; page <= boundedMaxPages; page += 1) {
        const data = await coreRepository.orders.list({
          page,
          pageSize: boundedPageSize,
          cursor: cursor || undefined,
          dateFrom: date,
          dateTo: date,
          status: status || undefined,
          sortBy,
          sortDir,
          includeTotal: false,
        });
        if (!firstData) firstData = data;
        const pageOrders = data.orders || data.items || [];
        orders.push(...pageOrders);
        hasMore = Boolean(data.hasMore);
        nextCursor = data.nextCursor || null;
        if (!hasMore) break;
        if (!nextCursor || nextCursor === cursor || seenCursors.has(nextCursor)) break;
        seenCursors.add(nextCursor);
        cursor = nextCursor;
      }
      return {
        ...(firstData || {}),
        orders,
        items: orders,
        page: 1,
        pageSize: boundedPageSize,
        hasMore,
        nextCursor: hasMore ? nextCursor : null,
      };
    },

    async listOrdersForDateRange({
      dateFrom,
      dateTo,
      status,
      technicianId,
      city,
      slaRisk,
      search,
      sortBy = 'scheduledDate',
      sortDir = 'asc',
      pageSize = 40,
      maxPages = 12,
    } = {}) {
      const items = [];
      let cursor = '';
      const boundedPageSize = Math.min(100, Math.max(1, Number(pageSize) || 40));

      for (let page = 1; page <= maxPages; page += 1) {
        const data = await coreRepository.orders.list({
          page,
          pageSize: boundedPageSize,
          cursor: cursor || undefined,
          dateFrom,
          dateTo,
          status: status || undefined,
          ...(technicianId ? { technicianId } : {}),
          ...(city ? { city } : {}),
          ...(slaRisk ? { slaRisk: true } : {}),
          ...(search ? { search } : {}),
          sortBy,
          sortDir,
          includeTotal: false,
        });
        const pageItems = data.orders || data.items || [];
        items.push(...pageItems);
        cursor = data.nextCursor || '';
        if (!data.hasMore) {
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

    async listOpenReturns({ pageSize = 40, maxPages = 8 } = {}) {
      const items = [];
      let cursor = '';
      const boundedPageSize = Math.min(100, Math.max(1, Number(pageSize) || 40));

      for (let page = 1; page <= maxPages; page += 1) {
        const data = await coreRepository.orders.list({
          page,
          pageSize: boundedPageSize,
          cursor: cursor || undefined,
          status: 'return_request',
          sortBy: 'updatedAt',
          sortDir: 'desc',
          includeTotal: false,
        });
        const pageItems = data.orders || data.items || [];
        items.push(...pageItems);
        cursor = data.nextCursor || '';
        if (!data.hasMore) {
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
