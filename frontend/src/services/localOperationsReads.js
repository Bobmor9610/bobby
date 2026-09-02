export function createLocalOperationsReads({
  buildSummary,
  delay,
  getDailyTasksPayload,
  getState,
  normalizeSaudiPhoneNumber,
  readState,
  sortOrders,
  todayString,
} = {}) {
  return {
    async getDashboard() {
      const state = getState();
      const orders = sortOrders(state.orders || []);
      return delay({
        data: {
          orders,
          summary: buildSummary(orders),
          technicians: [],
          timeStandards: [],
          areaClusters: [],
        },
      });
    },

    async getOrders(params = {}) {
      const state = getState();
      const page = Math.max(1, Number(params.page) || 1);
      const pageSize = Math.max(1, Math.min(200, Number(params.pageSize || params.limit) || 50));
      const orders = sortOrders(state.orders || []);
      const offset = (page - 1) * pageSize;
      const items = orders.slice(offset, offset + pageSize);
      return delay({
        data: {
          items,
          orders: items,
          page,
          pageSize,
          total: orders.length,
          totalPages: Math.ceil(orders.length / pageSize),
          hasMore: offset + items.length < orders.length,
        },
      });
    },

    async getCustomerFile(params = {}) {
      const query = String(params.q || params.query || params.phone || '').trim();
      const phone = normalizeSaudiPhoneNumber(query);
      const state = readState();
      const queryKey = query.toLowerCase();
      const orders = sortOrders(state.orders || []).filter((order) => {
        const referenceMatch = [
          order.requestNumber,
          order.soId,
          order.woId,
          order.externalOrderId,
          order.externalWorkOrderId,
          order.customerName,
          order.notes,
        ].some((value) => String(value || '').toLowerCase().includes(queryKey));
        if (referenceMatch) return true;
        return /^05\d{8}$/.test(phone) && [order.phone, order.whatsappPhone, order.secondaryPhone].some(
          (value) => normalizeSaudiPhoneNumber(value) === phone
        );
      });
      const seed = orders[0] || null;
      const resolvedPhone = normalizeSaudiPhoneNumber(seed?.phone || seed?.whatsappPhone || seed?.secondaryPhone || phone);
      return delay({
        data: {
          phone: resolvedPhone || phone,
          query,
          exists: orders.length > 0,
          profile: seed
            ? {
                customerName: seed.customerName || '',
                city: seed.city || '',
                district: seed.district || '',
                addressText: seed.addressText || seed.address || '',
                email: seed.email || '',
              }
            : null,
          orders,
          totalOrders: orders.length,
        },
      });
    },

    async getComplaints() {
      const state = readState();
      const complaints = sortOrders((state.orders || []).filter((order) => {
        const source = String(order.sourceChannel || '').toLowerCase();
        const devices = String(order.devices || '').toLowerCase();
        const summary = String(order.serviceSummary || '').toLowerCase();
        return source === 'complaint' || devices.includes('complaint') || summary.includes('complaint');
      })).map((order) => ({
        id: order.id,
        requestNumber: order.requestNumber,
        customerName: order.customerName,
        phone: order.phone,
        category: order.category || order.complaintCategory || order.devices || 'Complaint',
        details: order.notes || order.chatLog || order.serviceSummary || '',
        status: order.status || 'Open',
        assignedTechnicianName: order.technicianName || '',
        createdAt: order.createdAt || order.installationDate || '',
      }));

      return delay({ data: { data: complaints, complaints } });
    },

    async getDailyTasks(selectedDate = todayString()) {
      const state = getState();
      return delay({ data: getDailyTasksPayload(state.orders || [], selectedDate) });
    },

    async getSummary() {
      const state = getState();
      return delay({ data: { summary: buildSummary(state.orders || []) } });
    },
  };
}
