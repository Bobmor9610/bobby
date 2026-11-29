const normalizeRole = (user) => String(user?.role || '').trim();

export const canUserPrintEndOfDayReports = (user) => ['admin', 'operations_manager'].includes(normalizeRole(user));

export const canUserPrintTaskReports = (user) => ['admin', 'operations_manager'].includes(normalizeRole(user));

export const canUserPrintTechnicianReports = (user) => ['admin', 'operations_manager', 'technician'].includes(normalizeRole(user));

export const canUserManageOperationsTeams = (user) => ['admin', 'operations_manager'].includes(normalizeRole(user));

// Owner decision 2026-11-12: operations (admin, which covers the system owner, and operations
// managers) and customer service reschedule orders; technicians never do.
export const canUserRescheduleOrders = (user) => ['admin', 'operations_manager', 'customer_service'].includes(normalizeRole(user));
