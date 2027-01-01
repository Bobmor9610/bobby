import apiClient from './api';
import { newAwIdempotencyKey } from '../utils/additionalWorks';
import { getOperationsOrderRoute } from '../utils/operations/taskRoutes';

// Customer-paid installation orders (Worker contract: API.md "customer-paid-orders").
export const CUSTOMER_PAID_SOURCE = 'customer_paid';
export const CUSTOMER_PAID_WRITE_ROLES = Object.freeze(['customer_service', 'operations_manager', 'admin']);

export const isCustomerPaidOrder = (order) => String(order?.orderSourceCode || '') === CUSTOMER_PAID_SOURCE;

export const customerPaidErrorMessage = (error) => error?.response?.data?.message || 'تعذر تنفيذ الطلب. أعد المحاولة.';

const workspaceOf = (role) => (role === 'operations_manager' ? '/operations-manager' : '/customer-service');

// The orders API names an order `ORD-<n>`; the customer-paid-orders API takes and returns the number.
export const orderNumberId = (id) => Number(String(id ?? '').trim().replace(/^ORD-/i, ''));

// Links use the orders API form, like the rest of the app.
export const customerPaidOrderPath = (role, orderId) => getOperationsOrderRoute(role, `ORD-${orderNumberId(orderId)}`);

export const customerPaidCreatePath = (role, sourceId) => (
  `${role === 'admin' ? '/admin' : workspaceOf(role)}/paid-installation/new?source=${sourceId}`);

// One idempotency key per command body: a retry of the same body keeps the key; an edited body, or the next command after a
// success (done), gets a new one.
export function createCommandKeys() {
  const held = new Map();
  return {
    keyFor(name, body) {
      const signature = JSON.stringify(body);
      if (held.get(name)?.signature !== signature) held.set(name, { signature, key: newAwIdempotencyKey() });
      return held.get(name).key;
    },
    done: (name) => held.delete(name),
  };
}

export function createCustomerPaidOrdersApi(client) {
  const base = '/customer-paid-orders';
  const path = (id) => `${base}/${orderNumberId(id)}`;
  const post = async (url, body, key) => (await client.post(url, body, { headers: { 'Idempotency-Key': key } })).data;
  return {
    status: async () => (await client.get(`${base}/status`)).data,
    read: async (id) => (await client.get(path(id))).data,
    listBySource: async (sourceOrderId) => (await client.get(base, {
      params: { sourceOrderId: String(orderNumberId(sourceOrderId)) },
    })).data.orders || [],
    create: (body, key) => post(base, body, key),
    submit: (id, key) => post(`${path(id)}/submit`, {}, key),
    cancel: (id, reason, key) => post(`${path(id)}/cancel`, { reason }, key),
    confirmPrice: (id, expectedVersion, key) => post(`${path(id)}/confirm-price`, { expectedVersion }, key),
  };
}

export const customerPaidOrdersApi = createCustomerPaidOrdersApi(apiClient);
