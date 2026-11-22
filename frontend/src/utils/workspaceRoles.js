export const normalizeWorkspaceRole = (role) => String(role || '').trim();

const ACTIVE_WORKSPACE_ROLES = ['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'accountant', 'technician', 'customer'];

export const getWorkspaceBasePath = (role) => {
  const normalized = normalizeWorkspaceRole(role);
  if (normalized === 'admin') {
    return '/admin';
  }
  if (normalized === 'operations_manager') {
    return '/operations-manager';
  }
  if (normalized === 'customer_service') {
    return '/customer-service';
  }
  if (normalized === 'excel_uploader') {
    return '/excel-uploader';
  }
  if (normalized === 'accountant') {
    return '/accountant';
  }
  if (normalized === 'technician') {
    return '/technician';
  }
  if (normalized === 'customer') {
    return '/customer';
  }
  return '/signin';
};

export const getWorkspaceRoleLabel = (role, lang = 'ar') => {
  const normalized = normalizeWorkspaceRole(role);
  const labels = {
    admin: { ar: 'الإدارة', en: 'Admin' },
    customer_service: { ar: 'خدمة العملاء', en: 'Customer service' },
    operations_manager: { ar: 'مدير العمليات', en: 'Operations manager' },
    excel_uploader: { ar: 'رافع الإكسل', en: 'Excel uploader' },
    accountant: { ar: 'المحاسب', en: 'Accountant' },
    technician: { ar: 'مدير الفنيين', en: 'Regional technician manager' },
    customer: { ar: 'العميل', en: 'Customer' },
  };

  return labels[normalized]?.[lang] || (lang === 'ar' ? 'مستخدم' : 'User');
};

export const getWorkspaceRolesForSwitcher = (roles = []) =>
  (Array.isArray(roles) ? roles : [roles]).filter((role) => ACTIVE_WORKSPACE_ROLES.includes(role));

// Separation of duties: the technician who submits additional works must not
// also hold the accountant role that approves them. Selecting one clears the other.
const MUTUALLY_EXCLUSIVE_ROLES = Object.freeze({ accountant: 'technician', technician: 'accountant' });

export const toggleManagedRole = (currentRoles = [], role) => {
  const roles = Array.isArray(currentRoles) ? currentRoles : [currentRoles];
  if (roles.includes(role)) {
    return roles.filter((item) => item !== role);
  }
  return [...roles.filter((item) => item !== MUTUALLY_EXCLUSIVE_ROLES[role]), role];
};
