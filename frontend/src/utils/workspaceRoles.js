export const normalizeWorkspaceRole = (role) => String(role || '').trim();

const ACTIVE_WORKSPACE_ROLES = ['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'technician', 'customer'];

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
    technician: { ar: 'مدير الفنيين', en: 'Regional technician manager' },
    customer: { ar: 'العميل', en: 'Customer' },
  };

  return labels[normalized]?.[lang] || (lang === 'ar' ? 'مستخدم' : 'User');
};

export const getWorkspaceRolesForSwitcher = (roles = []) =>
  (Array.isArray(roles) ? roles : [roles]).filter((role) => ACTIVE_WORKSPACE_ROLES.includes(role));
