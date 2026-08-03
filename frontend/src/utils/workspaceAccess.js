const normalizeRole = (user) => String(user?.role || '').trim();

export const canUserPrintEndOfDayReports = (user) => ['admin', 'operations_manager'].includes(normalizeRole(user));

export const canUserPrintTaskReports = (user) => ['admin', 'operations_manager'].includes(normalizeRole(user));

export const canUserPrintTechnicianReports = (user) => ['admin', 'operations_manager', 'technician'].includes(normalizeRole(user));

export const canUserManageOperationsTeams = (user) => ['admin', 'operations_manager'].includes(normalizeRole(user));
