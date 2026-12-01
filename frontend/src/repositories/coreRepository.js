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

    async getGeographyReferenceData(config = {}) {
      const data = getPayloadData(await projectsService.getGeographyReferenceData(config));
      return { ...data, regions: Array.isArray(data.regions) ? data.regions : [] };
    },

    async getProjectGeographyReferenceData(config = {}) {
      const method = projectsService.getProjectGeographyReferenceData || projectsService.getGeographyReferenceData;
      const data = getPayloadData(await method(config));
      return { ...data, regions: Array.isArray(data.regions) ? data.regions : [] };
    },

    async getProjectGeography(projectId, config = {}) {
      return getPayloadData(await projectsService.getProjectGeography(projectId, config));
    },

    async saveProjectGeography(projectId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.saveProjectGeography(projectId, payload, idempotencyKey));
    },

    async getWorkspace(projectId, config = {}) {
      return getPayloadData(await projectsService.getWorkspace(projectId, config));
    },

    async previewSiteImport(projectId, file) {
      return getPayloadData(await projectsService.previewSiteImport(projectId, file));
    },

    async commitSiteImport(projectId, payload) {
      return getPayloadData(await projectsService.commitSiteImport(projectId, payload));
    },

    async listSites(projectId, params = {}, config = {}) {
      return getPayloadData(await projectsService.listSites(projectId, params, config));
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

    async getProgress(projectId, params = {}, config = {}) {
      return getPayloadData(await projectsService.getProgress(projectId, params, config));
    },

    async exportProgress(projectId, params = {}) {
      const response = await projectsService.exportProgress(projectId, params);
      return response?.data;
    },

    async getConfiguration(projectId, params = {}, config = {}) {
      return getPayloadData(await projectsService.getConfiguration(projectId, params, config));
    },

    async saveCatalog(projectId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.saveCatalog(projectId, payload, idempotencyKey));
    },

    async adjustBaseline(projectId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.adjustBaseline(projectId, payload, idempotencyKey));
    },

    async saveDraft(projectId, payload) {
      return getPayloadData(await projectsService.saveDraft(projectId, payload));
    },

    async validateDraft(projectId, payload) {
      return getPayloadData(await projectsService.validateDraft(projectId, payload));
    },

    async proposeDraft(projectId, payload) {
      return getPayloadData(await projectsService.proposeDraft(projectId, payload));
    },

    async publishVersion(projectId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.publishVersion(projectId, payload, idempotencyKey));
    },

    async listVersions(projectId, params = {}, config = {}) {
      return getPayloadData(await projectsService.listVersions(projectId, params, config));
    },

    async compareVersions(projectId, params = {}, config = {}) {
      return getPayloadData(await projectsService.compareVersions(projectId, params, config));
    },

    async listChangeRequests(projectId, params = {}, config = {}) {
      return getPayloadData(await projectsService.listChangeRequests(projectId, params, config));
    },

    async saveChangeRequest(projectId, payload) {
      return getPayloadData(await projectsService.saveChangeRequest(projectId, payload));
    },

    async proposeChangeRequest(projectId, requestId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.proposeChangeRequest(projectId, requestId, payload, idempotencyKey));
    },

    async decideChangeRequest(projectId, requestId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.decideChangeRequest(projectId, requestId, payload, idempotencyKey));
    },

    async applyChangeRequest(projectId, requestId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.applyChangeRequest(projectId, requestId, payload, idempotencyKey));
    },

    async getExecution(projectId, params = {}, config = {}) {
      return getPayloadData(await projectsService.getExecution(projectId, params, config));
    },

    async listTechnicianManaged(config = {}) {
      const data = getPayloadData(await projectsService.listTechnicianManaged(config));
      return Array.isArray(data.projects) ? data.projects : [];
    },

    async listTechnicianTasks(params = {}, config = {}) {
      const data = getPayloadData(await projectsService.listTechnicianTasks(params, config));
      return {
        tasks: Array.isArray(data.tasks) ? data.tasks : [],
        total: Math.max(0, Number(data.total) || 0),
        scope: String(data.scope || ''),
      };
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

    async executeAction(projectId, payload, options) {
      return getPayloadData(await projectsService.executeAction(projectId, payload, options));
    },

    async transitionExecutionSite(projectId, payload, options) {
      return getPayloadData(await projectsService.transitionExecutionSite(projectId, payload, options));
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
    async getSchoolSubmissions(...args) { return getPayloadData(await projectsService.getSchoolSubmissions(...args)); },
    async submitSchool(...args) { return getPayloadData(await projectsService.submitSchool(...args)); },

    async getCustomerProjectActivity(projectId, params = {}, config = {}) {
      return getPayloadData(await projectsService.getCustomerProjectActivity(projectId, params, config));
    },

    async getCustomerProject(projectId, params = {}, config = {}) {
      return getPayloadData(await projectsService.getCustomerProject(projectId, params, config));
    },

    async getCustomerProjectSchool(projectId, siteId, config = {}) {
      return getPayloadData(await projectsService.getCustomerProjectSchool(projectId, siteId, config));
    },

    async setEvidenceVisibility(projectId, evidenceId, visibility) {
      return getPayloadData(await projectsService.setEvidenceVisibility(projectId, evidenceId, visibility));
    },

    async getCustomerInstallationReport(projectId, params = {}) {
      return getPayloadData(await projectsService.getCustomerInstallationReport(projectId, params));
    },

    async exportCustomerInstallationReport(projectId, params = {}) {
      const response = await projectsService.exportCustomerInstallationReport(projectId, params);
      return response.data;
    },

    async addExecutionSiteEvidence(projectId, payload, options) {
      return getPayloadData(await projectsService.addExecutionSiteEvidence(projectId, payload, options));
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

  orderIntake: {
    async getReferenceData(config = {}) {
      const data = getPayloadData(await operationsService.getOrderIntakeReferenceData(config));
      return {
        ...data,
        cities: Array.isArray(data.cities) ? data.cities : [],
        orderSources: Array.isArray(data.orderSources) ? data.orderSources : [],
        intakeChannels: Array.isArray(data.intakeChannels) ? data.intakeChannels : [],
        importMethods: Array.isArray(data.importMethods) ? data.importMethods : [],
        deviceTypes: Array.isArray(data.deviceTypes) ? data.deviceTypes : [],
      };
    },
    async getAdminDeviceCatalog(config = {}) {
      return getPayloadData(await operationsService.getAdminDeviceCatalog(config));
    },
    async updateAdminDeviceCatalog(payload, config = {}) {
      return getPayloadData(await operationsService.updateAdminDeviceCatalog(payload, config));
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

    async update(orderId, patch, options = {}) {
      return getPayloadData(await operationsService.updateOrder(orderId, patch, options));
    },

    async updateStatus(orderId, status) {
      return getPayloadData(await operationsService.updateOrderStatus(orderId, status));
    },

    async cancel(orderId, reason) {
      return getPayloadData(await operationsService.cancelOrder(orderId, reason));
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
      return getPayloadData(await operationsService.updateComplaint(complaintId, patch));
    },

    async assignManager(complaintId, assignment) {
      return getPayloadData(await operationsService.assignComplaintManager(complaintId, assignment));
    },

    async listAssignedToManager(config = {}) {
      const data = getPayloadData(await operationsService.getTechnicianComplaints(config));
      return Array.isArray(data.complaints) ? data.complaints : [];
    },
  },

  technicians: {
    async getWorkspaceSummary(operationalDate, config = {}) {
      const data = getPayloadData(await operationsService.getTechnicianWorkspaceSummary(operationalDate, config));
      return data.summary || null;
    },
    async getTeamSummary(config = {}) {
      const data = getPayloadData(await operationsService.getTechnicianTeamSummary(config));
      return { ...data, members: Array.isArray(data.members) ? data.members : [] };
    },
    async getWorkspace(technicianId) {
      return getPayloadData(await operationsService.getTechnicianOrders({ technicianId }));
    },

    async listOrders(params = {}, config = {}) {
      return getPayloadData(await operationsService.getTechnicianOrders(params, config));
    },

    async getOrderById(orderId, config = {}) {
      const data = getPayloadData(await operationsService.getTechnicianOrderById(orderId, config));
      return data.order || null;
    },

    async updateWarehouseReceipt(orderId, received) {
      return getPayloadData(await operationsService.updateTechnicianWarehouseReceipt(orderId, received));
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

    async completeInternal(orderId) {
      return getPayloadData(await operationsService.completeInternal(orderId));
    },
  },

  operations: {
    async getClosureMonitor() {
      const data = getPayloadData(await operationsService.getClosureMonitor());
      return { ...data, orders: Array.isArray(data?.orders) ? data.orders : [] };
    },

    async reconcileClosure(orderId) {
      return getPayloadData(await operationsService.reconcileClosure(orderId));
    },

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
        cities: Array.isArray(data.cities) ? data.cities : [],
        orderSources: Array.isArray(data.orderSources) ? data.orderSources : [],
        intakeChannels: Array.isArray(data.intakeChannels) ? data.intakeChannels : [],
        importMethods: Array.isArray(data.importMethods) ? data.importMethods : [],
        deviceTypes: Array.isArray(data.deviceTypes) ? data.deviceTypes : [],
      };
    },

    async getOrderById(orderId, config = {}) {
      const data = getPayloadData(await operationsService.getOrderById(orderId, config));
      if (!data.order) return null;
      const capabilities = (Array.isArray(data.orderControl?.capabilities) ? data.orderControl.capabilities : [])
        .map((capability) => typeof capability === 'string' ? capability.trim() : '')
        .filter(Boolean);
      return {
        ...data.order,
        orderControl: {
          capabilities: [...new Set(capabilities)],
          confirmationReference: String(data.orderControl?.confirmationReference || '').trim(),
        },
      };
    },

    async executeOrderControl(orderId, command) {
      return getPayloadData(await operationsService.executeOrderControl(orderId, command));
    },

    async listTaskPage(params = {}, config = {}) {
      const data = getPayloadData(await operationsService.listTaskPage(params, config));
      const orders = Array.isArray(data.orders) ? data.orders : Array.isArray(data.items) ? data.items : [];
      return { ...data, orders, items: orders };
    },

    async getDashboard(params = {}) {
      return getPayloadData(await operationsService.getDashboard(params));
    },

    async getDashboardView(params = {}, config = {}) {
      return getPayloadData(await operationsService.getDashboardView(params, config));
    },

    async getSummary() {
      return getPayloadData(await operationsService.getSummary());
    },

    async getDailyReport(params = {}, config = {}) {
      const data = getPayloadData(await operationsService.getDailyReport(params, config));
      const report = data.report || data;
      if (!report?.summary || !Array.isArray(report?.issues?.items)) {
        throw new Error('Invalid daily report response');
      }
      return {
        ...report,
        executive: report.executive || {},
        workload: report.workload || { total: 0, cohorts: {}, outcomes: {}, reasons: {}, carryForward: 0 },
        managerPerformance: Array.isArray(report.managerPerformance) ? report.managerPerformance : [],
        carryForward: report.carryForward || { total: 0, items: [], hasMore: false, nextCursor: '' },
        policy: report.policy || {},
        dataQuality: report.dataQuality || {},
        history: report.history || { points: [], boundary: false },
        actionItems: Array.isArray(report.actionItems) ? report.actionItems : [],
      };
    },

    async getPerformancePeriods(params = {}, config = {}) {
      const data = getPayloadData(await operationsService.getPerformancePeriods(params, config));
      const report = data.report || data;
      if (!report?.period || !Array.isArray(report?.days) || !Array.isArray(report?.managers)) {
        throw new Error('Invalid performance period response');
      }
      return {
        ...report,
        team: report.team || {},
        dayClose: report.dayClose || { closers: [], days: [] },
        previous: report.previous || {},
        otherPolicyDays: Array.isArray(report.otherPolicyDays) ? report.otherPolicyDays : [],
      };
    },

    async closeEndOfDayActionItem(id, { note = '' } = {}) {
      return getPayloadData(await operationsService.closeEndOfDayActionItem(id, { note }));
    },

    async getAssignmentSettings() {
      return getPayloadData(await operationsService.getAssignmentSettings());
    },

    async getAssignmentPolicies(date) {
      return getPayloadData(await operationsService.getAssignmentPolicies(date));
    },

    async getAssignmentRuns() {
      const data = getPayloadData(await operationsService.getAssignmentRuns());
      return { runs: Array.isArray(data?.runs) ? data.runs : [] };
    },

    async saveAssignmentPolicy(command) {
      return getPayloadData(await operationsService.saveAssignmentPolicy(command));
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

    async createEndOfDaySnapshot(payload = {}, { idempotencyKey = '', signal } = {}) {
      return getPayloadData(await operationsService.createEndOfDaySnapshot(payload, {
        ...(signal ? { signal } : {}),
        headers: { 'Idempotency-Key': idempotencyKey },
      }));
    },

    async reconcileZamilExport(rows) {
      return getPayloadData(await operationsService.reconcileZamilExport(rows));
    },
    async getOrdersAttention() {
      return getPayloadData(await operationsService.getOrdersAttention());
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

    async listOrdersForDate(date, { pageSize = 50, status = '', sortBy = 'scheduledDate', sortDir = 'asc', maxPages = 10 } = {}) {
      const boundedPageSize = Math.min(100, Math.max(1, Number(pageSize) || 50));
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
      technicianIds,
      cities,
      sources,
      acTypes,
      warehouseReceipt,
      city,
      slaRisk,
      search,
      sortBy = 'scheduledDate',
      sortDir = 'asc',
      pageSize = 50,
      maxPages = 12,
    } = {}) {
      const items = [];
      let cursor = '';
      const seenCursors = new Set();
      const boundedPageSize = Math.min(100, Math.max(1, Number(pageSize) || 50));
      const boundedMaxPages = Math.min(50, Math.max(1, Number(maxPages) || 12));

      for (let page = 1; page <= boundedMaxPages; page += 1) {
        const data = await coreRepository.orders.list({
          page,
          pageSize: boundedPageSize,
          cursor: cursor || undefined,
          dateFrom,
          dateTo,
          status: status || undefined,
          ...(technicianId ? { technicianId } : {}),
          ...Object.fromEntries(Object.entries({ technicianIds, cities, sources, acTypes, warehouseReceipt }).filter(([, value]) => value)),
          ...(city ? { city } : {}),
          ...(slaRisk ? { slaRisk: true } : {}),
          ...(search ? { search } : {}),
          sortBy,
          sortDir,
          includeTotal: false,
        });
        const pageItems = data.orders || data.items || [];
        items.push(...pageItems);
        if (!data.hasMore) break;
        if (page === boundedMaxPages) {
          const error = new Error('Export is too large; narrow the date range or filters.');
          error.code = 'ORDER_EXPORT_LIMIT_EXCEEDED';
          throw error;
        }
        const nextCursor = data.nextCursor || '';
        if (!nextCursor || nextCursor === cursor || seenCursors.has(nextCursor)) {
          const error = new Error('Export pagination is incomplete; retry the export.');
          error.code = 'ORDER_EXPORT_CURSOR_INVALID';
          throw error;
        }
        seenCursors.add(nextCursor);
        cursor = nextCursor;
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

    async listOpenReturns({ pageSize = 50, maxPages = 8 } = {}) {
      const items = [];
      let cursor = '';
      const seenCursors = new Set();
      const boundedPageSize = Math.min(100, Math.max(1, Number(pageSize) || 50));
      const boundedMaxPages = Math.min(50, Math.max(1, Number(maxPages) || 8));

      for (let page = 1; page <= boundedMaxPages; page += 1) {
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
        if (!data.hasMore) break;
        const nextCursor = data.nextCursor || '';
        if (!nextCursor || nextCursor === cursor || seenCursors.has(nextCursor)) break;
        seenCursors.add(nextCursor);
        cursor = nextCursor;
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
