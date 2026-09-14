export const PROJECT_STAGES = ['unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed'];

export const ACTION_LABELS = {
  confirm_delivery: { en: 'Confirm delivery', ar: 'تأكيد التسليم' },
  record_installation: { en: 'Record installation', ar: 'تسجيل التركيب' },
  resubmit_correction: { en: 'Resubmit correction', ar: 'إعادة إرسال التصحيح' },
  require_correction: { en: 'Require correction', ar: 'طلب تصحيح' },
  approve_inspection: { en: 'Approve inspection', ar: 'اعتماد الفحص' },
  close_site: { en: 'Close school', ar: 'إغلاق المدرسة' },
  admin_override: { en: 'Administrative override', ar: 'تجاوز إداري' },
};

export const STAGE_LABELS = {
  unassigned: { en: 'Unassigned', ar: 'غير موزعة' },
  assigned: { en: 'Assigned', ar: 'موزعة' },
  delivered: { en: 'Delivered', ar: 'تم التسليم' },
  installed: { en: 'Installed', ar: 'تم التركيب' },
  correction_required: { en: 'Correction required', ar: 'تحتاج تصحيحًا' },
  inspected: { en: 'Inspected', ar: 'تم الفحص' },
  closed: { en: 'Closed', ar: 'مغلقة' },
};

export function localizedLabel(labels, key, lang = 'en') {
  return labels[key]?.[lang] || labels[key]?.en || key;
}

export function executionTeamId(site = {}) {
  return Number(site.execution?.team_id || site.execution?.teamId || 0) || null;
}

export function executionAssignee(site = {}) {
  return site.execution?.users?.name || site.execution?.assignedUser?.name || site.execution?.assigned_user?.name || '';
}

export function equipmentLines(site = {}) {
  const actual = Array.isArray(site.equipment) ? site.equipment : [];
  const baseline = Array.isArray(site.project_site_equipment_targets) ? site.project_site_equipment_targets : [];
  const byType = new Map();
  for (const line of baseline) byType.set(Number(line.equipment_type_id || line.equipmentTypeId), line);
  for (const line of actual) byType.set(Number(line.equipment_type_id || line.equipmentTypeId), { ...byType.get(Number(line.equipment_type_id || line.equipmentTypeId)), ...line });
  return [...byType.entries()].filter(([equipmentTypeId]) => equipmentTypeId > 0).map(([equipmentTypeId, line]) => {
    const type = line.project_equipment_types || line.equipmentType || {};
    return {
      equipmentTypeId,
      code: line.equipment_type_code || line.equipmentTypeCode || type.code || '',
      name: type.name_en || type.name_ar || line.equipment_type_code || line.equipmentTypeCode || `#${equipmentTypeId}`,
      baseline: Number(line.baseline_unit_count ?? line.baselineUnitCount ?? line.planned_unit_count ?? 0),
      delivered: Number(line.delivered_unit_count ?? line.deliveredUnitCount ?? 0),
      installed: Number(line.installed_unit_count ?? line.installedUnitCount ?? 0),
      accepted: Number(line.accepted_unit_count ?? line.acceptedUnitCount ?? 0),
      installedAt: line.installed_at ?? line.installedAt ?? null,
    };
  });
}

export function actionQuantities(site, action) {
  if (!['approve_inspection', 'close_site'].includes(action)) return [];
  return equipmentLines(site).map((line) => ({
    equipmentTypeId: line.equipmentTypeId,
    acceptedUnits: action === 'approve_inspection' ? line.installed : line.accepted,
  }));
}

export function newIdempotencyKey() {
  const runtimeCrypto = typeof window !== 'undefined' ? window.crypto : null;
  if (runtimeCrypto?.randomUUID) return runtimeCrypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (runtimeCrypto?.getRandomValues) runtimeCrypto.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
