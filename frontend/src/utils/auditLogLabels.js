const ACTION_LABELS = {
  ar: {
    login: 'تسجيل دخول',
    login_failed: 'فشل تسجيل الدخول',
    login_inactive: 'محاولة دخول لحساب موقوف',
    user_created: 'إنشاء مستخدم',
    user_updated: 'تحديث مستخدم',
    footer_settings_updated: 'تحديث تذييل الموقع',
    home_settings_updated: 'تحديث الصفحة الرئيسية',
    excel_import_started: 'بدء استيراد Excel',
    excel_import_completed: 'اكتمال استيراد Excel',
    excel_import_failed: 'فشل استيراد Excel',
    assigned_technician: 'تعيين فني',
    unassigned_technician: 'إلغاء تعيين فني',
    auto_assigned_technician: 'تعيين فني تلقائي',
    auto_unassigned_technician: 'إلغاء تعيين تلقائي',
    changed_status: 'تغيير حالة',
    updated_order: 'تعديل طلب',
    coordination_note: 'تواصل مع العميل',
  },
  en: {
    login: 'Login',
    login_failed: 'Login failed',
    login_inactive: 'Inactive account login attempt',
    user_created: 'User created',
    user_updated: 'User updated',
    footer_settings_updated: 'Footer settings updated',
    home_settings_updated: 'Home settings updated',
    excel_import_started: 'Excel import started',
    excel_import_completed: 'Excel import completed',
    excel_import_failed: 'Excel import failed',
    assigned_technician: 'Technician assigned',
    unassigned_technician: 'Technician unassigned',
    auto_assigned_technician: 'Auto-assigned technician',
    auto_unassigned_technician: 'Auto-unassigned technician',
    changed_status: 'Status changed',
    updated_order: 'Order updated',
    coordination_note: 'Customer contact logged',
  },
};

const EVENT_LABELS = {
  ar: {
    login: 'تسجيل الدخول',
    login_failed: 'فشل الدخول',
    user_created: 'إنشاء مستخدم',
    user_updated: 'تحديث مستخدم',
    settings_updated: 'تحديث إعدادات',
    excel_import: 'استيراد Excel',
    order_status_change: 'تغيير الحالة',
    technician_assignment: 'تعيين الفني',
    order_update: 'تعديل الطلب',
    coordination_note: 'تواصل مع العميل',
  },
  en: {
    login: 'Login',
    login_failed: 'Failed login',
    user_created: 'User created',
    user_updated: 'User updated',
    settings_updated: 'Settings updated',
    excel_import: 'Excel import',
    order_status_change: 'Status change',
    technician_assignment: 'Technician assignment',
    order_update: 'Order update',
    coordination_note: 'Customer contact',
  },
};

const TARGET_TYPE_LABELS = {
  ar: {
    user: 'مستخدم',
    service_order: 'طلب',
    import_job: 'مهمة استيراد',
    footer_settings: 'تذييل الموقع',
    home_settings: 'الصفحة الرئيسية',
  },
  en: {
    user: 'User',
    service_order: 'Order',
    import_job: 'Import job',
    footer_settings: 'Footer settings',
    home_settings: 'Home settings',
  },
};

export function getAuditActionLabel(action, lang = 'ar') {
  const labels = ACTION_LABELS[lang] || ACTION_LABELS.en;
  const key = String(action || '').trim();
  return labels[key] || key || '-';
}

export function getAuditEventLabel(eventType, lang = 'ar') {
  const labels = EVENT_LABELS[lang] || EVENT_LABELS.en;
  const key = String(eventType || '').trim();
  return labels[key] || key || '-';
}

export function getAuditTargetTypeLabel(targetType, lang = 'ar') {
  const labels = TARGET_TYPE_LABELS[lang] || TARGET_TYPE_LABELS.en;
  const key = String(targetType || '').trim();
  return labels[key] || key || '-';
}

export function describeAuditChange(log, lang = 'ar') {
  const beforeStatus = log?.before?.status;
  const afterStatus = log?.after?.status || log?.after?.requestedStatus;
  if (beforeStatus || afterStatus) {
    return `${beforeStatus || '-'} → ${afterStatus || '-'}`;
  }

  const beforeTech = log?.before?.technicianName || log?.before?.technicianId;
  const afterTech = log?.after?.technicianName || log?.after?.technicianId;
  if (beforeTech || afterTech) {
    return `${beforeTech || '-'} → ${afterTech || '-'}`;
  }

  if (log?.before?.role || log?.after?.role) {
    const parts = [];
    if (log.before?.name || log.after?.name) {
      parts.push(`${log.before?.name || '-'} → ${log.after?.name || '-'}`);
    }
    if (log.before?.role || log.after?.role) {
      parts.push(`${log.before?.role || '-'} → ${log.after?.role || '-'}`);
    }
    if (log.before?.status || log.after?.status) {
      parts.push(`${log.before?.status || '-'} → ${log.after?.status || '-'}`);
    }
    if (log.after?.passwordChanged) {
      parts.push(lang === 'ar' ? 'تم تغيير كلمة المرور' : 'Password changed');
    }
    return parts.join(' · ');
  }

  if (log?.metadata?.note) {
    return String(log.metadata.note);
  }

  if (log?.metadata?.importedCount !== undefined) {
    const imported = Number(log.metadata.importedCount || 0);
    const created = Number(log.metadata.createdCount || 0);
    const updated = Number(log.metadata.updatedCount || 0);
    const skipped = Number(log.metadata.skippedCount || 0);
    return lang === 'ar'
      ? `مستورد ${imported} · جديد ${created} · محدّث ${updated} · متخطى ${skipped}`
      : `Imported ${imported} · New ${created} · Updated ${updated} · Skipped ${skipped}`;
  }

  if (log?.metadata?.reason) {
    const reasonLabels = {
      ar: {
        invalid_credentials: 'بيانات دخول غير صحيحة',
        inactive_account: 'حساب موقوف',
      },
      en: {
        invalid_credentials: 'Invalid credentials',
        inactive_account: 'Inactive account',
      },
    };
    const labels = reasonLabels[lang] || reasonLabels.en;
    return labels[log.metadata.reason] || String(log.metadata.reason);
  }

  const fields = Array.isArray(log?.metadata?.fields) ? log.metadata.fields : [];
  return fields.length ? fields.join(', ') : '-';
}
