export function getOperationsOrderRoute(role, orderId) {
  const encodedId = encodeURIComponent(String(orderId || '').trim());
  return role === 'admin'
    ? `/admin/operations/orders/${encodedId}`
    : `/operations-manager/orders/${encodedId}`;
}
