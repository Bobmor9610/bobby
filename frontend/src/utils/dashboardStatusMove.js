// A cancel must always go through the reason dialog: the Worker answers 422
// ORDER_REASON_REQUIRED to a status-only cancel, so it must never be sent bare.
export async function routeStatusMove({ orderId, targetStatus, orders, onCancelOrder, updateStatus }) {
  if (targetStatus === 'canceled') {
    const order = (Array.isArray(orders) ? orders : []).find((item) => String(item?.id) === String(orderId));
    if (order) onCancelOrder(order);
    return { handled: 'dialog' };
  }
  return { handled: 'update', result: await updateStatus(orderId, targetStatus) };
}
