// Order status chip tone (visual system phase 3, orders). A chip is coloured by the SAME status its
// label shows: getOrderDisplayStatus() labels with the open return, the warehouse review or the
// Zamil/external status when there is one, and only then with the internal status. This helper
// follows the same order, so the colour never contradicts the label. The tones are the five groups
// of the "Order status map" in index.css ([data-tone] on .status-badge / .status-pill).
import { getOrderExternalStatus, isOrderOpenReturn, isWarehouseReviewStatus } from './internalOrders';
import { isZamilUncompletedStatus } from './zamilStatus';

export const ORDER_STATUS_TONES = Object.freeze(['neutral', 'info', 'warn', 'ok', 'bad']);

const INTERNAL_TONES = Object.freeze({
  pending: 'neutral',
  scheduled: 'info', en_route: 'info', in_progress: 'info', in_transit: 'info',
  waiting: 'warn', rescheduled: 'warn', suspended: 'warn', return_request: 'warn',
  completed: 'ok',
  delayed: 'bad', canceled: 'bad', cancelled: 'bad',
});

// Zamil statuses as Zamil writes them, compared case- and spacing-insensitively.
const ZAMIL_TONES = Object.freeze({
  completed: 'ok',
  canceled: 'bad', cancelled: 'bad',
  scheduled: 'info', assigned: 'info', 'ready to pickup': 'info', 'ready to pick up': 'info',
  'pick up requested': 'info', 'pickup requested': 'info', shipped: 'info', installed: 'info',
  'return request': 'warn', waiting: 'warn', rescheduled: 'warn', 'pending confirmation': 'warn',
});

const normalize = (value) => String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');

export const zamilStatusTone = (value) => {
  if (isZamilUncompletedStatus(value)) return 'neutral';
  return ZAMIL_TONES[normalize(value)] || 'neutral';
};

export const internalStatusTone = (status) => INTERNAL_TONES[String(status || '').trim().toLowerCase()] || 'neutral';

export const orderStatusTone = (order = {}) => {
  if (isOrderOpenReturn(order)) return 'warn';
  const externalStatus = getOrderExternalStatus(order);
  if (isWarehouseReviewStatus(externalStatus)) return 'warn';
  if (externalStatus) return zamilStatusTone(externalStatus);
  return internalStatusTone(order?.status);
};
