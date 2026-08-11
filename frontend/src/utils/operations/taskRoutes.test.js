import { getOperationsOrderRoute } from './taskRoutes';

test.each([
  ['operations_manager', 17, '/operations-manager/orders/17'],
  ['admin', 17, '/admin/operations/orders/17'],
])('builds the actual %s compact order route', (role, orderId, expected) => {
  expect(getOperationsOrderRoute(role, orderId)).toBe(expected);
});
