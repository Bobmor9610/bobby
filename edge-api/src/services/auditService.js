import { getDatabase } from "../db/index.js";

export const AUDIT_EVENT_TYPES = {
  LOGIN: "login",
  LOGIN_FAILED: "login_failed",
  USER_CREATED: "user_created",
  USER_UPDATED: "user_updated",
  USER_DELETED: "user_deleted",
  SETTINGS_UPDATED: "settings_updated",
  EXCEL_IMPORT: "excel_import",
  ORDER_STATUS_CHANGE: "order_status_change",
  TECHNICIAN_ASSIGNMENT: "technician_assignment",
  ORDER_UPDATE: "order_update",
  COORDINATION: "coordination_note",
  END_OF_DAY_ACTION_ITEM: "end_of_day_action_item",
};

export const AUDIT_ACTIONS = {
  LOGIN: "login",
  LOGIN_FAILED: "login_failed",
  LOGIN_INACTIVE: "login_inactive",
  USER_CREATED: "user_created",
  USER_UPDATED: "user_updated",
  USER_DELETED: "user_deleted",
  FOOTER_SETTINGS_UPDATED: "footer_settings_updated",
  HOME_SETTINGS_UPDATED: "home_settings_updated",
  EXCEL_IMPORT_STARTED: "excel_import_started",
  EXCEL_IMPORT_COMPLETED: "excel_import_completed",
  EXCEL_IMPORT_FAILED: "excel_import_failed",
  ASSIGNED_TECHNICIAN: "assigned_technician",
  UNASSIGNED_TECHNICIAN: "unassigned_technician",
  AUTO_ASSIGNED_TECHNICIAN: "auto_assigned_technician",
  AUTO_UNASSIGNED_TECHNICIAN: "auto_unassigned_technician",
  CHANGED_STATUS: "changed_status",
  UPDATED_ORDER: "updated_order",
  COORDINATION_NOTE: "coordination_note",
  END_OF_DAY_ACTION_ITEM_CLOSED: "end_of_day_action_item_closed",
};

const LEGACY_ACTION_MAP = {
  Login: AUDIT_ACTIONS.LOGIN,
  "Assigned Technician": AUDIT_ACTIONS.ASSIGNED_TECHNICIAN,
  "Unassigned Technician": AUDIT_ACTIONS.UNASSIGNED_TECHNICIAN,
  "Auto Assigned Technician": AUDIT_ACTIONS.AUTO_ASSIGNED_TECHNICIAN,
  "Auto Unassigned Technician": AUDIT_ACTIONS.AUTO_UNASSIGNED_TECHNICIAN,
  "Changed Status": AUDIT_ACTIONS.CHANGED_STATUS,
  "Updated Order": AUDIT_ACTIONS.UPDATED_ORDER,
};

function getRiyadhTodayString() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function getRequestIp(request) {
  if (!request) {
    return "";
  }
  const forwardedFor = String(request.headers.get("X-Forwarded-For") || "").split(",")[0].trim();
  return (
    String(request.headers.get("CF-Connecting-IP") || "").trim() ||
    String(request.headers.get("X-Real-IP") || "").trim() ||
    forwardedFor
  );
}

export function getRequestUserAgent(request) {
  if (!request) {
    return "";
  }
  return String(request.headers.get("User-Agent") || "").slice(0, 500);
}

export function readActorId(actor = {}) {
  const id = Number(actor.id || actor.sub || actor.userId || 0);
  return Number.isFinite(id) && id > 0 ? id : null;
}

function safeAuditJson(value, fallback = {}) {
  try {
    return JSON.parse(JSON.stringify(value === undefined ? fallback : value ?? fallback));
  } catch {
    return fallback;
  }
}

export function parseAuditJson(value) {
  if (value && typeof value === "object") {
    return value;
  }
  try {
    return JSON.parse(value || "{}");
  } catch {
    return {};
  }
}

export function normalizeAuditAction(action = "") {
  const raw = String(action || "").trim();
  if (!raw) {
    return "";
  }
  if (Object.values(AUDIT_ACTIONS).includes(raw)) {
    return raw;
  }
  return LEGACY_ACTION_MAP[raw] || raw;
}

export function mapAuditLog(row = {}) {
  const action = normalizeAuditAction(row.action);
  return {
    id: row.id,
    eventType: row.event_type,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name,
    actorEmail: row.actor_email,
    actorRole: row.actor_role,
    targetType: row.target_type,
    targetId: row.target_id,
    targetLabel: row.target_label,
    action,
    before: parseAuditJson(row.before_json),
    after: parseAuditJson(row.after_json),
    metadata: parseAuditJson(row.metadata_json),
    ipAddress: row.ip_address,
    userAgent: row.user_agent,
    createdAt: row.created_at,
  };
}

export async function writeAuditLog(env, request, event = {}) {
  const actor = event.actor || {};
  const action = normalizeAuditAction(event.action || event.eventType || "activity");
  try {
    await getDatabase(env).audit.writeLog({
      event_type: String(event.eventType || event.event_type || "activity").trim(),
      actor_user_id: readActorId(actor),
      actor_name: String(event.actorName || actor.name || "").trim(),
      actor_email: String(event.actorEmail || actor.email || "").trim(),
      actor_role: String(event.actorRole || actor.role || "").trim(),
      target_type: String(event.targetType || "").trim(),
      target_id: String(event.targetId || "").trim(),
      target_label: String(event.targetLabel || "").trim(),
      action,
      before_json: safeAuditJson(event.before),
      after_json: safeAuditJson(event.after),
      metadata_json: safeAuditJson(event.metadata),
      ip_address: getRequestIp(request),
      user_agent: getRequestUserAgent(request),
    });
  } catch (error) {
    if (event.required === true) throw error;
    console.error("Audit log write failed", error?.message || error);
  }
}

export async function getAdminAuditSummaryData(env) {
  const riyadhToday = getRiyadhTodayString();
  const summary = await getDatabase(env).audit.getSummary({
    riyadhToday,
    recentSince: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
  });

  return {
    registeredUsers: Number(summary?.registeredUsers || 0),
    todayLogins: Number(summary?.todayLogins || 0),
    recentActivityActors: Number(summary?.recentActivityActors || 0),
    lastLogin: summary?.lastLogin ? mapAuditLog(summary.lastLogin) : null,
    recentActivity: (summary?.recentActivity || []).map(mapAuditLog),
  };
}

export async function listAdminAuditLogsData(env, params = {}) {
  const page = Math.max(1, Number(params.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(10, Number(params.pageSize || 30) || 30));
  const eventType = String(params.eventType || "").trim();
  const targetType = String(params.targetType || "").trim();
  const q = String(params.q || "").trim();
  const offset = (page - 1) * pageSize;
  const { results, total } = await getDatabase(env).audit.listLogs({
    pageSize,
    offset,
    eventType,
    targetType,
    q,
  });

  return {
    logs: (results || []).map(mapAuditLog),
    page,
    pageSize,
    total: Number(total || 0),
  };
}

export async function resolveAuditActor(env, actor = {}) {
  const actorId = readActorId(actor);
  if (!actorId) {
    return {
      id: null,
      name: String(actor.name || actor.email || "").trim(),
      email: String(actor.email || "").trim(),
      role: String(actor.role || "").trim(),
    };
  }

  if (actor.name && actor.email) {
    return {
      id: actorId,
      name: String(actor.name).trim(),
      email: String(actor.email).trim(),
      role: String(actor.role || "").trim(),
    };
  }

  const user = await getDatabase(env).audit.getActorUser(actorId);
  return {
    id: actorId,
    name: String(user?.name || actor.name || "").trim(),
    email: String(user?.email || actor.email || "").trim(),
    role: String(actor.role || user?.role || "").trim(),
  };
}

export async function logExcelImportAudit(env, request, { actor, job, action, metadata = {} }) {
  const resolvedActor = await resolveAuditActor(env, actor);
  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.EXCEL_IMPORT,
    actor: resolvedActor,
    action,
    targetType: "import_job",
    targetId: String(job?.id || ""),
    targetLabel: String(job?.fileName || job?.file_name || job?.id || "Excel"),
    metadata: {
      status: job?.status || "",
      totalRows: Number(job?.totalRows || job?.total_rows || 0),
      importedCount: Number(job?.importedCount || job?.imported_count || 0),
      createdCount: Number(job?.createdCount || job?.created_count || 0),
      updatedCount: Number(job?.updatedCount || job?.updated_count || 0),
      skippedCount: Number(job?.skippedCount || job?.skipped_count || 0),
      ...metadata,
    },
  });
}
