import { isOrderTerminalStatus, orderMatchesDailyTaskDate } from './internalOrders';

export function getTeamRemainingOrders(orders, technician, technicians, date) {
  if (!technician?.id) return [];
  const ids = new Set([String(technician.id)]);
  if (technician.teamRole === 'manager' && !technician.managerTechnicianId) {
    technicians.forEach((member) => {
      if (String(member.managerTechnicianId || '') === String(technician.id)) ids.add(String(member.id));
    });
  }
  return orders.filter((order) => ids.has(String(order.technicianId || ''))
    && orderMatchesDailyTaskDate(order, date) && !isOrderTerminalStatus(order.status));
}
