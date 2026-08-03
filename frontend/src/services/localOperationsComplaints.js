export function createLocalOperationsComplaints({ todayString } = {}) {
  return {
    async createComplaint(payload) {
      const categoryLabel = String(payload.categoryLabel || payload.category || 'Complaint').trim();
      const linkedReference = String(payload.linkedOrderReference || payload.linkedOrderId || '').trim();
      return this.createOrder({
        sourceChannel: 'complaint',
        soId: payload.requestNumber || `CMP-${Date.now()}`,
        woId: '',
        customer: payload.customerName,
        email: payload.email || '',
        phone: payload.phone,
        installationDate: payload.preferredDate || todayString(),
        pickupDate: '',
        devices: `Complaint follow-up - ${categoryLabel}`,
        bundledItems: '1',
        status: 'Waiting Customer Confirmation',
        shippingCity: payload.city,
        shippingAddress: payload.addressText || payload.address,
        chatLog: [
          `Complaint type: ${categoryLabel}`,
          linkedReference ? `Linked order: ${linkedReference}` : '',
          payload.details || '',
        ].filter(Boolean).join('\n'),
      });
    },
  };
}
