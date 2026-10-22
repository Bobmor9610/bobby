import { getTeamRemainingOrders } from './teamRemainingOrders';

test('tracks remaining daily work for a manager and direct team only', () => {
  const manager = { id: 10, teamRole: 'manager' };
  const technicians = [manager, { id: 11, managerTechnicianId: 10 }, { id: 12, managerTechnicianId: 20 }];
  const orders = [
    { id: 1, technicianId: 10, taskDate: '2026-10-22', status: 'pending' },
    { id: 2, technicianId: 11, taskDate: '2026-10-22', status: 'suspended' },
    { id: 3, technicianId: 12, taskDate: '2026-10-22', status: 'pending' },
    { id: 4, technicianId: 10, taskDate: '2026-10-23', status: 'pending' },
    ...['completed', 'canceled', 'returned', 'refunded'].map((status, i) => ({ id: 5 + i, technicianId: 11, taskDate: '2026-10-22', status })),
  ];
  expect(getTeamRemainingOrders(orders, manager, technicians, '2026-10-22').map((order) => order.id)).toEqual([1, 2]);
  expect(getTeamRemainingOrders(orders, technicians[1], technicians, '2026-10-22').map((order) => order.id)).toEqual([2]);
});
