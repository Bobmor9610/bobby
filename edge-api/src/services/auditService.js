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
    return JSON.stringify(value === undefined ? fallback : value ?? fallback);
  } catch {
    return JSON.stringify(fallback);
  }
}

export function parseAuditJson(value) {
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
  if (!env?.DB) {
    return;
  }

  const actor = event.actor || {};
  const action = normalizeAuditAction(event.action || event.eventType || "activity");
  try {
    await env.DB.prepare(
      `INSERT INTO audit_logs (
         event_type, actor_user_id, actor_name, actor_email, actor_role,
         target_type, target_id, target_label, action,
         before_json, after_json, metadata_json, ip_address, user_agent
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        String(event.eventType || event.event_type || "activity").trim(),
        readActorId(actor),
        String(event.actorName || actor.name || "").trim(),
        String(event.actorEmail || actor.email || "").trim(),
        String(event.actorRole || actor.role || "").trim(),
        String(event.targetType || "").trim(),
        String(event.targetId || "").trim(),
        String(event.targetLabel || "").trim(),
        action,
        safeAuditJson(event.before),
        safeAuditJson(event.after),
        safeAuditJson(event.metadata),
        getRequestIp(request),
        getRequestUserAgent(request)
      )
      .run();
  } catch (error) {
    console.error("Audit log write failed", error?.message || error);
  }
}

export async function getAdminAuditSummaryData(env) {
  const riyadhToday = getRiyadhTodayString();
  const registeredUsers = await env.DB.prepare("SELECT COUNT(*) AS total FROM users").first();
  const todayLogins = await env.DB.prepare(
    `SELECT COUNT(*) AS total
     FROM audit_logs
     WHERE event_type = ?
       AND DATE(datetime(created_at, '+3 hours')) = ?`
  )
    .bind(AUDIT_EVENT_TYPES.LOGIN, riyadhToday)
    .first();
  const recentActivityActors = await env.DB.prepare(
    `SELECT COUNT(*) AS total
     FROM (
       SELECT DISTINCT COALESCE(CAST(actor_user_id AS TEXT), actor_email, actor_name) AS actor_key
       FROM audit_logs
       WHERE datetime(created_at) >= datetime('now', '-15 minutes')
         AND COALESCE(CAST(actor_user_id AS TEXT), actor_email, actor_name, '') <> ''
     )`
  ).first();
  const lastLogin = await env.DB.prepare(
    `SELECT * FROM audit_logs WHERE event_type = ? ORDER BY created_at DESC, id DESC LIMIT 1`
  )
    .bind(AUDIT_EVENT_TYPES.LOGIN)
    .first();
  const recentActivity = await env.DB.prepare(
    "SELECT * FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT 8"
  ).all();

  return {
    registeredUsers: Number(registeredUsers?.total || 0),
    todayLogins: Number(todayLogins?.total || 0),
    recentActivityActors: Number(recentActivityActors?.total || 0),
    lastLogin: lastLogin ? mapAuditLog(lastLogin) : null,
    recentActivity: (recentActivity?.results || []).map(mapAuditLog),
  };
}

export async function listAdminAuditLogsData(env, params = {}) {
  const page = Math.max(1, Number(params.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(10, Number(params.pageSize || 30) || 30));
  const eventType = String(params.eventType || "").trim();
  const targetType = String(params.targetType || "").trim();
  const q = String(params.q || "").trim();
  const offset = (page - 1) * pageSize;
  const where = [];
  const binds = [];

  if (eventType) {
    where.push("event_type = ?");
    binds.push(eventType);
  }
  if (targetType) {
    where.push("target_type = ?");
    binds.push(targetType);
  }
  if (q) {
    where.push(
      "(actor_name LIKE ? OR actor_email LIKE ? OR target_id LIKE ? OR target_label LIKE ? OR action LIKE ? OR event_type LIKE ?)"
    );
    const like = `%${q}%`;
    binds.push(like, like, like, like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = await env.DB.prepare(`SELECT COUNT(*) AS total FROM audit_logs ${whereSql}`).bind(...binds).first();
  const { results } = await env.DB.prepare(
    `SELECT * FROM audit_logs ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
  )
    .bind(...binds, pageSize, offset)
    .all();

  return {
    logs: (results || []).map(mapAuditLog),
    page,
    pageSize,
    total: Number(total?.total || 0),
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

  const user = await env.DB.prepare("SELECT id, name, email, role FROM users WHERE id = ?").bind(actorId).first();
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
