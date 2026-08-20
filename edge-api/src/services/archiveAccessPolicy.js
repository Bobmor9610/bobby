export const ORDER_ARCHIVE_MANAGEMENT_ROLES = Object.freeze([
  "admin",
  "customer_service",
  "operations_manager",
  "excel_uploader",
]);

const ORDER_ARCHIVE_MANAGEMENT_ROLE_SET = new Set(ORDER_ARCHIVE_MANAGEMENT_ROLES);

export function canManageOrderArchive(actor = {}) {
  return ORDER_ARCHIVE_MANAGEMENT_ROLE_SET.has(String(actor.role || "").trim());
}
