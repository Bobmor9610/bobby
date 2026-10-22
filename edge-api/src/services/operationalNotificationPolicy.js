// Calendar dates arrive normalized by order intake. Never compare them to the
// browser's selected operational date: urgency follows the actual Riyadh day.
export function getNotificationSoId(order = {}) {
  return [order.soId, order.external_order_id, order.externalOrderId, order.requestNumber, order.request_number]
    .map(value => String(value || '').trim()).find(Boolean) || 'unavailable';
}

export function formatAssignmentPushPayload(payload, order) {
  const soId = getNotificationSoId(order);
  const title = String(payload.title || '');
  const body = String(payload.body || '');
  const displayedReference = body.match(/\bSO ID:?\s+(\S+)/)?.[1]?.replace(/[.,;]$/, '');
  const hasReference = displayedReference === soId;
  return {
    ...payload,
    title: title && !/[ء-ي]/.test(title) ? title : 'Task assignment updated',
    body: hasReference && !/[ء-ي]/.test(body) ? body
      : `Task SO ID ${soId} has an assignment update. Open the task for current details.`,
    soId,
  };
}

export function buildOperationsNewOrderNotification(order, today) {
  const date = String(order.taskDate || order.installationDate || order.scheduledDate || order.preferredDate || order.deliveryDate || order.pickupDate || '').trim().slice(0, 10);
  const reference = getNotificationSoId(order);
  const sameDay = Boolean(date && date === today);
  const deliveryHint = order.deliveryType === 'express_24h'
    ? '; express delivery within 24 hours'
    : order.deliveryType === 'standard' ? '; delivery requested' : '';
  return {
    kind: sameDay ? 'new_order_today' : 'new_order',
    title: sameDay ? 'Urgent: new task due today' : 'New task awaiting operations',
    body: sameDay
      ? `Task SO ID ${reference}, customer ${order.customerName || '-'} is due today (${date})${deliveryHint}. Immediate follow-up is required.`
      : `New task SO ID ${reference}, customer ${order.customerName || '-'} task date: ${date || '-'}${deliveryHint}.`,
  };
}
