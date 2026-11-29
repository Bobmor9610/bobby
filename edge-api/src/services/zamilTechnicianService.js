import {
  buildZamilApiHeaders,
  createZamilHttpError,
  getZamilApiBaseUrl,
  parseZamilJsonResponse,
  readZamilSettingsFromEnv,
} from "../zamilChat.js";
import { evaluateOrderClosureDate, getClosureTodayString } from "./orderClosureDatePolicy.js";
import { resolveZamilTaskDateInfo } from "../sync/sources/zamil/zamilOrderSourceEngine.js";
import { isZamilAwaitingOtpStatus, readZamilLiveStatus } from "./zamilClosureEngine.js";
import { isZamilUncompletedStatus } from "../sync/sources/zamil/zamilStatusPolicy.js";
import {
  assertSimulatorResponse,
  resolveZamilProviderTarget,
  ZAMIL_SIMULATOR_SETTINGS,
} from "./zamilProviderTarget.js";

const ZAMIL_AUTH_CACHE_TTL_MS = 45 * 60 * 1000;
let cachedZamilAuth = null;

export function createZamilTechnicianService(deps = {}) {
  const {
    json,
    readJson,
    writeAuditLog,
    requireRoles,
    fetchImpl = fetch,
    now = () => new Date(),
  } = deps;

  function rejectWhenZamilDateIsNotToday(record, request, env) {
    const rejection = evaluateZamilRecordClosureDate(record, now());
    return rejection ? json(rejection.body, rejection.status, request, env) : null;
  }

  async function getTechnicianZamilWorkOrder(request, id, env) {
    const appAuth = await requireTechnicianAccess(request, env, requireRoles);
    if (appAuth) return appAuth;
    const runtime = await readTechnicianRuntime(env);
    if (!runtime.enabled) return json(runtime, 503, request, env);

    const workOrderId = await resolveZamilWorkOrderId(env, id);
    if (!workOrderId) {
      return json({ message: "Invalid work order id" }, 400, request, env);
    }

    try {
      const zamil = await requestZamil(env, `installation-teams/work-orders/${encodeURIComponent(workOrderId)}`, {
        method: "GET",
      });
      const record = zamil.body?.workOrder || zamil.body?.record || null;
      if (!record) {
        return json({ message: "الطلب غير موجود." }, 404, request, env);
      }
      await syncLocalServiceOrderFromZamilRecord(env, record);

      await auditZamilAction(env, request, {
        action: "zamil.work_order.read",
        workOrderId,
        before: null,
        after: summarizeZamilRecord(record),
        metadata: { source: "technician_middleware" },
      });

      return json({ workOrder: mapZamilWorkOrder(record), zamil: { status: record.status } }, 200, request, env);
    } catch (error) {
      return zamilErrorResponse(error, request, env, json);
    }
  }

  async function searchTechnicianZamilWorkOrder(request, url, env) {
    const appAuth = await requireTechnicianAccess(request, env, requireRoles);
    if (appAuth) return appAuth;
    const runtime = await readTechnicianRuntime(env);
    if (!runtime.enabled) return json(runtime, 503, request, env);

    const query = cleanString(url.searchParams.get("q"), 120).trim();
    const workOrderId = await resolveZamilWorkOrderId(env, query);
    if (!workOrderId) {
      return json({ message: "الطلب غير موجود." }, 404, request, env);
    }

    return getTechnicianZamilWorkOrder(request, workOrderId, env);
  }

  async function markTechnicianZamilInstalled(request, id, env) {
    const appAuth = await requireTechnicianAccess(request, env, requireRoles);
    if (appAuth) return appAuth;
    const runtime = await readTechnicianRuntime(env);
    if (!runtime.enabled) return json(runtime, 503, request, env);

    const workOrderId = normalizeZamilWorkOrderId(id);
    if (!workOrderId) {
      return json({ message: "Invalid work order id" }, 400, request, env);
    }

    try {
      const beforeResponse = await requestZamil(env, `installation-teams/work-orders/${encodeURIComponent(workOrderId)}`, {
        method: "GET",
      });
      const before = beforeResponse.body?.workOrder || beforeResponse.body?.record || null;
      const validation = validateInstalledTransition(before);
      if (validation) {
        return json({ message: validation }, 409, request, env);
      }
      const dateRejection = rejectWhenZamilDateIsNotToday(before, request, env);
      if (dateRejection) return dateRejection;
      if (readZamilLiveStatus(before).phase === "installed") {
        return json({ workOrder: mapZamilWorkOrder(before), requiresOtp: true, alreadyInstalled: true }, 200, request, env);
      }

      const zamil = await requestZamil(env, `installation-teams/work-orders/${encodeURIComponent(workOrderId)}/change-status`, {
        method: "POST",
        body: { status: "installed", notes: "" },
      });
      const record = zamil.body?.workOrder || zamil.body?.record || before;

      await auditZamilAction(env, request, {
        action: "zamil.work_order.installed",
        workOrderId,
        before: summarizeZamilRecord(before),
        after: summarizeZamilRecord(record),
        metadata: { source: "technician_middleware", requestedStatus: "installed" },
      });

      return json({ workOrder: mapZamilWorkOrder(record), requiresOtp: true }, 200, request, env);
    } catch (error) {
      if (isRetryableZamilError(error)) {
        const queued = await enqueueZamilSync(env, {
          workOrderId,
          action: "installed",
          payload: { status: "installed", notes: "" },
          error,
        });
        return json({ pendingSync: true, queueId: queued?.id || "", message: "تم حفظ العملية للمزامنة." }, 202, request, env);
      }
      return zamilErrorResponse(error, request, env, json);
    }
  }

  async function verifyTechnicianZamilInstallationOtp(request, id, env) {
    const appAuth = await requireTechnicianAccess(request, env, requireRoles);
    if (appAuth) return appAuth;
    const runtime = await readTechnicianRuntime(env);
    if (!runtime.enabled) return json(runtime, 503, request, env);

    const workOrderId = normalizeZamilWorkOrderId(id);
    if (!workOrderId) {
      return json({ message: "Invalid work order id" }, 400, request, env);
    }

    const body = await readJson(request);
    const otp = String(body.otp || body.otpCode || "")
      .replace(/\s+/g, "")
      .trim();
    if (!/^\d{4,8}$/.test(otp)) {
      return json({ message: "الرمز غير صحيح." }, 422, request, env);
    }

    try {
      const beforeResponse = await requestZamil(env, `installation-teams/work-orders/${encodeURIComponent(workOrderId)}`, {
        method: "GET",
      });
      const before = beforeResponse.body?.workOrder || beforeResponse.body?.record || null;
      const dateRejection = before ? rejectWhenZamilDateIsNotToday(before, request, env) : null;
      if (dateRejection) return dateRejection;

      const zamil = await requestZamil(
        env,
        `installation-teams/work-orders/${encodeURIComponent(workOrderId)}/verify-installation-otp`,
        {
          method: "POST",
          body: { otp },
        }
      );
      const record = zamil.body?.record || zamil.body?.workOrder || null;

      await auditZamilAction(env, request, {
        action: "zamil.work_order.verify_installation_otp",
        workOrderId,
        before: summarizeZamilRecord(before),
        after: summarizeZamilRecord(record),
        metadata: { source: "technician_middleware", otpLength: otp.length },
      });

      return json({ workOrder: mapZamilWorkOrder(record), closed: true }, 200, request, env);
    } catch (error) {
      if (isRetryableZamilError(error)) {
        return json(
          {
            outcomeUnknown: true,
            message: "تعذر تأكيد نتيجة رمز التحقق. حدّث الطلب قبل أي محاولة جديدة.",
          },
          503,
          request,
          env
        );
      }
      return zamilErrorResponse(error, request, env, json);
    }
  }

  async function getTechnicianRuntimeStatus(request, env) {
    const appAuth = await requireTechnicianAccess(request, env, requireRoles);
    if (appAuth) return appAuth;
    return json(await readTechnicianRuntime(env), 200, request, env);
  }

  async function processTechnicianZamilSyncQueue(request, env) {
    const appAuth = await requireTechnicianAccess(request, env, requireRoles);
    if (appAuth) return appAuth;

    const runtime = await readTechnicianRuntime(env);
    if (!runtime.enabled) return json(runtime, 503, request, env);

    const rows = await readPendingSyncRows(env, 10);
    const results = [];
    for (const row of rows) {
      results.push(await processQueuedSyncRow(env, row));
    }
    return json({ processed: results.length, results }, 200, request, env);
  }

  async function requestZamil(env, path, options = {}) {
    const target = resolveZamilProviderTarget(env, fetchImpl);
    const settings = target.simulated ? ZAMIL_SIMULATOR_SETTINGS : await resolveZamilSettings(env, fetchImpl);
    const url = `${target.baseUrl}/${String(path || "").replace(/^\/+/, "")}`;
    let response;
    try {
      response = await target.fetch(url, {
        method: options.method || "GET",
        headers: {
          ...buildZamilApiHeaders(settings),
          ...(options.body ? { "content-type": "Application/json" } : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
    } catch (error) {
      error.retryable = true;
      throw error;
    }
    assertSimulatorResponse(target, response);
    const body = parseZamilJsonResponse(await response.text());
    if (!response.ok) {
      const error = createZamilHttpError(response.status, body);
      error.httpStatus = response.status;
      throw error;
    }
    return { response, body };
  }

  async function auditZamilAction(env, request, event = {}) {
    await writeTechnicianAuditEvent(env, request, event);
    if (typeof writeAuditLog !== "function") return;
    try {
      await writeAuditLog(env, request, {
        eventType: "zamil_middleware",
        actor: { name: "Technician App", role: "technician" },
        action: event.action,
        targetType: "zamil_work_order",
        targetId: event.workOrderId,
        targetLabel: event.workOrderId,
        before: event.before,
        after: event.after,
        metadata: event.metadata,
      });
    } catch {
      // Legacy audit writes must not block Zamil technician operations.
    }
  }

  return {
    getTechnicianZamilWorkOrder,
    searchTechnicianZamilWorkOrder,
    markTechnicianZamilInstalled,
    verifyTechnicianZamilInstallationOtp,
    getTechnicianRuntimeStatus,
    processTechnicianZamilSyncQueue,
  };
}

async function writeTechnicianAuditEvent(env, request, event = {}) {
  if (!env?.DB?.prepare) return;

  try {
    await env.DB.prepare(
      `INSERT INTO technician_app_audit_events
        (id, event_type, action, work_order_id, actor_label, before_json, after_json, metadata_json, ip_address, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        crypto.randomUUID(),
        "zamil_middleware",
        cleanString(event.action, 120).trim(),
        cleanString(event.workOrderId, 80).trim(),
        "Technician App",
        event.before == null ? null : JSON.stringify(event.before),
        event.after == null ? null : JSON.stringify(event.after),
        JSON.stringify(event.metadata || {}),
        cleanString(request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For"), 120).trim(),
        cleanString(request.headers.get("User-Agent"), 500).trim(),
        new Date().toISOString()
      )
      .run();
  } catch {
    // Audit writes must not block the technician workflow.
  }
}

async function readTechnicianRuntime(env = {}) {
  const envEnabled = String(env.TECHNICIAN_APP_ENABLED ?? env.APP_ENABLED ?? "true").trim().toLowerCase() !== "false";
  let dbEnabled = true;
  let message = "التطبيق متاح.";

  try {
    if (env?.DB?.prepare) {
      const flag = await env.DB.prepare("SELECT flag_value FROM app_runtime_flags WHERE flag_key = ? LIMIT 1")
        .bind("technician_app_enabled")
        .first();
      if (flag?.flag_value) {
        dbEnabled = String(flag.flag_value).trim().toLowerCase() !== "false";
      }
      const messageFlag = await env.DB.prepare("SELECT flag_value FROM app_runtime_flags WHERE flag_key = ? LIMIT 1")
        .bind("technician_app_message")
        .first();
      if (messageFlag?.flag_value) {
        message = cleanString(messageFlag.flag_value, 500).trim();
      }
    }
  } catch {
    dbEnabled = true;
  }

  const enabled = envEnabled && dbEnabled;
  return {
    enabled,
    message: enabled ? message : message || "تم إيقاف التطبيق مؤقتاً.",
  };
}

async function enqueueZamilSync(env, item = {}) {
  if (!env?.DB?.prepare) return null;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const errorMessage = cleanString(item.error?.message || item.error, 1000).trim();
  await env.DB.prepare(
    `INSERT INTO technician_app_sync_queue
      (id, work_order_id, action, payload_json, status, attempts, max_attempts, next_attempt_at, last_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', 0, 12, ?, ?, ?, ?)`
  )
    .bind(
      id,
      cleanString(item.workOrderId, 80).trim(),
      cleanString(item.action, 80).trim(),
      JSON.stringify(item.payload || {}),
      now,
      errorMessage,
      now,
      now
    )
    .run();
  return { id };
}

async function readPendingSyncRows(env, limit = 10) {
  if (!env?.DB?.prepare) return [];
  const { results } = await env.DB.prepare(
    `SELECT id, work_order_id, action, payload_json, attempts, max_attempts
     FROM technician_app_sync_queue
     WHERE status = 'pending'
       AND datetime(next_attempt_at) <= datetime('now')
       AND attempts < max_attempts
     ORDER BY created_at ASC
     LIMIT ?`
  )
    .bind(Math.max(1, Math.min(25, Number(limit) || 10)))
    .all();
  return results || [];
}

async function processQueuedSyncRow(env, row = {}) {
  const id = cleanString(row.id, 120).trim();
  const workOrderId = cleanString(row.work_order_id, 80).trim();
  const action = cleanString(row.action, 80).trim();
  const payload = safeJsonParse(row.payload_json) || {};
  const attempts = Number(row.attempts || 0) + 1;

  try {
    let zamil;
    if (action === "installed") {
      const current = await requestZamilWithEnv(env, `installation-teams/work-orders/${encodeURIComponent(workOrderId)}`, {
        method: "GET",
      });
      const phase = readZamilLiveStatus(current.body?.workOrder || current.body?.record || null).phase;
      if (["installed", "completed", "canceled"].includes(phase)) {
        // The original request reached Zamil; replaying would duplicate "installed" in its history.
        zamil = current;
      } else {
        zamil = await requestZamilWithEnv(env, `installation-teams/work-orders/${encodeURIComponent(workOrderId)}/change-status`, {
          method: "POST",
          body: { status: "installed", notes: cleanString(payload.notes, 1000) },
        });
      }
    } else if (action === "verifyInstallationOtp") {
      throw new Error("OTP verification cannot be replayed from the synchronization queue");
    } else {
      throw new Error(`Unsupported queued action: ${action}`);
    }

    await env.DB.prepare(
      `UPDATE technician_app_sync_queue
       SET status = 'completed', attempts = ?, zamil_response_json = ?, completed_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(attempts, JSON.stringify(zamil.body || {}), new Date().toISOString(), new Date().toISOString(), id)
      .run();
    return { id, ok: true };
  } catch (error) {
    const terminal = attempts >= Number(row.max_attempts || 12) || !isRetryableZamilError(error);
    const delaySeconds = Math.min(3600, Math.max(60, 30 * attempts * attempts));
    const nextAttemptAt = new Date(Date.now() + delaySeconds * 1000).toISOString();
    await env.DB.prepare(
      `UPDATE technician_app_sync_queue
       SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        terminal ? "failed" : "pending",
        attempts,
        nextAttemptAt,
        cleanString(error?.message || error, 1000),
        new Date().toISOString(),
        id
      )
      .run();
    return { id, ok: false, terminal, error: cleanString(error?.message || error, 300) };
  }
}

export async function requestZamilWithEnv(env, path, options = {}) {
  const target = resolveZamilProviderTarget(env, fetch);
  const url = `${target.baseUrl}/${String(path || "").replace(/^\/+/, "")}`;
  let response;
  // The API and the VPS runner share one Zamil account. A login elsewhere can revoke the session
  // cached here for up to 45 minutes, so a 401/403 from the live provider drops the cache and
  // signs in again exactly once before the request is treated as refused. A refused request was
  // not executed, so sending it again is safe. (Ported from fix/zamil-api-reauth 9a6b35b.)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const settings = target.simulated ? ZAMIL_SIMULATOR_SETTINGS : await resolveZamilSettings(env, fetch);
    try {
      response = await target.fetch(url, {
        method: options.method || "GET",
        headers: {
          ...buildZamilApiHeaders(settings),
          ...(options.body ? { "content-type": "Application/json" } : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
    } catch (error) {
      error.retryable = true;
      throw error;
    }
    if (target.simulated || attempt > 0 || (response.status !== 401 && response.status !== 403)) break;
    cachedZamilAuth = null;
    console.warn("Zamil refused the cached session; signing in again", { status: response.status });
  }
  assertSimulatorResponse(target, response);
  const body = parseZamilJsonResponse(await response.text());
  if (!response.ok) {
    const error = createZamilHttpError(response.status, body);
    error.httpStatus = response.status;
    throw error;
  }
  return { response, body };
}

async function resolveZamilWorkOrderId(env, query) {
  const normalized = normalizeReference(query);
  if (!normalized) {
    return "";
  }

  if (looksLikeZamilWorkOrderId(normalized)) {
    return normalized;
  }

  const fromLocal = await resolveZamilWorkOrderIdFromLocalOrders(env, normalized);
  return fromLocal || normalized;
}

async function resolveZamilWorkOrderIdFromLocalOrders(env, normalized) {
  if (!env?.DB?.prepare) {
    return "";
  }

  const phoneTail = normalized.startsWith("966") ? normalized.slice(3) : normalized.replace(/^0+/, "");
  const phoneLike = `%${phoneTail || normalized}%`;
  const row = await env.DB.prepare(
    `SELECT external_work_order_id, request_number, external_order_id, notes
     FROM service_orders
     WHERE REPLACE(REPLACE(TRIM(external_work_order_id), ' ', ''), '.0', '') = ?
        OR REPLACE(REPLACE(TRIM(request_number), ' ', ''), '.0', '') = ?
        OR REPLACE(REPLACE(TRIM(external_order_id), ' ', ''), '.0', '') = ?
        OR REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(phone, ''), '+', ''), ' ', ''), '-', ''), '.0', '') LIKE ?
        OR REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(whatsapp_phone, ''), '+', ''), ' ', ''), '-', ''), '.0', '') LIKE ?
        OR notes LIKE ?
     ORDER BY updated_at DESC, id DESC
     LIMIT 1`
  )
    .bind(normalized, normalized, normalized, phoneLike, phoneLike, `%${normalized}%`)
    .first();

  if (!row) {
    return "";
  }

  return normalizeZamilWorkOrderId(row.external_work_order_id)
    || extractWorkOrderIdFromNotes(row.notes)
    || normalizeZamilWorkOrderId(row.request_number);
}

async function resolveZamilSettings(env = {}, fetchImpl = fetch) {
  const direct = readZamilSettingsFromEnv(env);
  if (direct.bearerToken && direct.authPublic) {
    return direct;
  }

  const authPublic = cleanString(env.ZAMIL_AUTH_PUBLIC, 500).trim();
  const email = cleanString(env.ZAMIL_LOGIN_EMAIL, 300).trim();
  const password = cleanString(env.ZAMIL_LOGIN_PASSWORD, 300).trim();
  if (!authPublic || !email || !password) {
    throw new Error("Zamil credentials are not configured on the server.");
  }

  const now = Date.now();
  if (
    cachedZamilAuth?.accessToken &&
    cachedZamilAuth?.authPublic === authPublic &&
    cachedZamilAuth?.expiresAt > now
  ) {
    return { bearerToken: cachedZamilAuth.accessToken, authPublic };
  }

  const response = await fetchImpl(`${getZamilApiBaseUrl()}/installation-teams/login`, {
    method: "POST",
    headers: {
      accept: "application/json, text/plain, */*",
      "content-type": "Application/json",
      "locale-code": "en",
      os: "installation_team_ui",
      "client-id": "",
      "x-auth-public": authPublic,
    },
    body: JSON.stringify({ email, password }),
  });
  const body = parseZamilJsonResponse(await response.text());
  if (!response.ok) {
    throw createZamilHttpError(response.status, body);
  }

  const accessToken = cleanString(body?.installationTeam?.accessToken, 5000).trim();
  if (!accessToken) {
    throw new Error("Zamil login did not return an access token.");
  }

  cachedZamilAuth = {
    accessToken,
    authPublic,
    expiresAt: now + ZAMIL_AUTH_CACHE_TTL_MS,
  };
  return { bearerToken: accessToken, authPublic };
}

async function requireTechnicianAccess(request, env, requireRoles) {
  if (hasValidTechnicianAppAccess(request, env)) {
    return null;
  }

  if (typeof requireRoles === "function") {
    const user = await requireRoles(request, env, ["admin", "operations_manager", "technician"]);
    if (user) {
      return null;
    }
  }

  return new Response(JSON.stringify({ message: "انتهت صلاحية الاتصال." }), {
    status: 401,
    headers: { "content-type": "application/json" },
  });
}

function hasValidTechnicianAppAccess(request, env) {
  const expected = cleanString(env.TECHNICIAN_APP_API_KEY, 500).trim();
  if (!expected) return false;

  const actual = cleanString(request.headers.get("x-technician-app-key"), 500).trim();
  return actual === expected;
}

function normalizeZamilWorkOrderId(value) {
  return cleanString(value, 80).replace(/\D+/g, "").trim();
}

function normalizeReference(value) {
  return cleanString(value, 120).replace(/[^\d]+/g, "").trim();
}

function looksLikeZamilWorkOrderId(value) {
  return /^\d{10,14}$/.test(cleanString(value, 80).trim());
}

function extractWorkOrderIdFromNotes(notes) {
  const text = cleanString(notes, 20000);
  const match = text.match(/(?:WO ID|Work Order ID|workOrderId)\s*:\s*([0-9]+)/i);
  return match?.[1] ? normalizeZamilWorkOrderId(match[1]) : "";
}

export function evaluateZamilRecordClosureDate(record, now = new Date()) {
  const info = resolveZamilTaskDateInfo(record || {});
  return evaluateOrderClosureDate({
    scheduledDate: info.basis === "fallback" ? "" : info.date,
    today: getClosureTodayString(now),
    providerSource: true,
  });
}

function validateInstalledTransition(record) {
  if (!record) {
    return "الطلب غير موجود.";
  }
  const status = cleanString(record.status, 80).trim();
  if (["completed", "cancelled", "canceled"].includes(status.toLowerCase())) {
    return "لا يمكن إغلاق هذا الطلب.";
  }
  if (status.toLowerCase() === "installed") {
    return null;
  }
  const nextStatuses = Array.isArray(record.nextStatuses) ? record.nextStatuses : [];
  if (nextStatuses.length && !nextStatuses.includes("installed")) {
    return "حالة الطلب الحالية لا تسمح بالتركيب.";
  }
  return null;
}

function mapZamilWorkOrder(record = {}) {
  const items = Array.isArray(record.items) ? record.items : [];
  const address = record.shippingAddress || {};
  const notes = (Array.isArray(record.chatMessages) ? record.chatMessages : [])
    .map((entry) => cleanString(entry?.message, 1000).trim())
    .filter(Boolean)
    .join("\n");

  const products = items
    .map((item, index) => {
      const product = item?.product || {};
      const name = cleanString(product.name || product.model || product.sku, 500).trim();
      return name ? `${index + 1}. ${name}` : "";
    })
    .filter(Boolean)
    .join("\n");

  return {
    id: cleanString(record.id, 80).trim(),
    salesOrderId: cleanString(record.salesOrder?.id, 80).trim(),
    customerName: cleanString(record.customer?.name || address.name || address.fullName, 200).trim(),
    mobile: cleanString(address.phoneNumber || address.nationalPhoneNumber, 80).trim(),
    city: cleanString(address.city?.name, 120).trim(),
    address: cleanString(address.address || address.enAddress, 2000).trim(),
    product: products,
    deviceCount: items.length,
    status: cleanString(record.status, 80).trim(),
    statusText: cleanString(record.statusText || record.status, 120).trim(),
    installationDate: cleanString(record.installationDate?.format || record.selectedInstallationDate, 80).trim(),
    notes: notes || null,
    nextStatuses: Array.isArray(record.nextStatuses) ? record.nextStatuses : [],
  };
}

async function syncLocalServiceOrderFromZamilRecord(env, record = {}) {
  const workOrderId = normalizeZamilWorkOrderId(record.id);
  const salesOrderId = normalizeReference(record.salesOrder?.id);
  if (!env?.DB?.prepare || (!workOrderId && !salesOrderId)) {
    return;
  }

  const liveStatus = cleanString(record.statusText || record.status, 120).trim();
  const siteStatus = normalizeZamilLiveStatusForSite(liveStatus);
  if (!siteStatus) {
    return;
  }

  const existing = await env.DB.prepare(
    `SELECT id, status, zamil_status, external_order_id, external_work_order_id, notes, canceled_at, completed_at
     FROM service_orders
     WHERE REPLACE(REPLACE(TRIM(external_work_order_id), ' ', ''), '.0', '') = ?
        OR REPLACE(REPLACE(TRIM(external_order_id), ' ', ''), '.0', '') = ?
        OR REPLACE(REPLACE(TRIM(request_number), ' ', ''), '.0', '') = ?
        OR notes LIKE ?
     ORDER BY
       CASE
         WHEN REPLACE(REPLACE(TRIM(external_work_order_id), ' ', ''), '.0', '') = ? THEN 1
         WHEN notes LIKE ? THEN 2
         WHEN REPLACE(REPLACE(TRIM(external_order_id), ' ', ''), '.0', '') = ? THEN 3
         WHEN REPLACE(REPLACE(TRIM(request_number), ' ', ''), '.0', '') = ? THEN 4
         ELSE 5
       END,
       id DESC
     LIMIT 1`
  )
    .bind(
      workOrderId,
      salesOrderId,
      salesOrderId,
      workOrderId ? `%WO ID: ${workOrderId}%` : "",
      workOrderId,
      workOrderId ? `%WO ID: ${workOrderId}%` : "",
      salesOrderId,
      salesOrderId
    )
    .first();

  if (!existing) {
    return;
  }

  const currentStatus = cleanString(existing.status, 80).trim();
  const nextStatus = shouldApplyZamilLiveStatus(currentStatus, siteStatus) ? siteStatus : currentStatus;
  const now = new Date().toISOString();
  const nextCanceledAt = nextStatus === "canceled" ? existing.canceled_at || now : existing.canceled_at || null;
  const nextCompletedAt = nextStatus === "completed" ? existing.completed_at || now : existing.completed_at || null;
  const nextExternalOrderId = salesOrderId || cleanString(existing.external_order_id, 80).trim();
  const nextExternalWorkOrderId = workOrderId || cleanString(existing.external_work_order_id, 80).trim();

  const changed =
    currentStatus !== nextStatus ||
    cleanString(existing.zamil_status, 120).trim() !== liveStatus ||
    cleanString(existing.external_order_id, 80).trim() !== nextExternalOrderId ||
    cleanString(existing.external_work_order_id, 80).trim() !== nextExternalWorkOrderId ||
    String(existing.canceled_at || "") !== String(nextCanceledAt || "") ||
    String(existing.completed_at || "") !== String(nextCompletedAt || "");

  if (!changed) {
    return;
  }

  await env.DB.prepare(
    `UPDATE service_orders
     SET status = ?,
         zamil_status = ?,
         external_order_id = ?,
         external_work_order_id = ?,
         canceled_at = ?,
         completed_at = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  )
    .bind(
      nextStatus,
      liveStatus,
      nextExternalOrderId,
      nextExternalWorkOrderId,
      nextCanceledAt,
      nextCompletedAt,
      Number(existing.id)
    )
    .run();
}

function normalizeZamilLiveStatusForSite(value) {
  const status = cleanString(value, 120).trim().toLowerCase();
  if (!status) return "";
  if (status.includes("cancel") || status.includes("ملغي")) return "canceled";
  if (isZamilAwaitingOtpStatus(status)) return "in_transit";
  if (status.includes("return") || status.includes("refund") || status.includes("استرجاع") || status.includes("ارجاع") || status.includes("إرجاع")) {
    return "return_request";
  }
  if (isZamilUncompletedStatus(status)) return "pending";
  if (status.includes("complete") || status.includes("closed") || status.includes("done") || status.includes("installed") || status.includes("delivered") || status.includes("مكتمل") || status.includes("منجز")) {
    return "completed";
  }
  if (status.includes("schedule") || status.includes("assigned") || status.includes("ready to pickup") || status.includes("pick up requested") || status.includes("مجدول")) {
    return "scheduled";
  }
  if (status.includes("wait") || status.includes("partial") || status.includes("pending") || status.includes("open") || status.includes("انتظار")) {
    return "pending";
  }
  return "";
}

function shouldApplyZamilLiveStatus(currentStatus, liveStatus) {
  if (!liveStatus) return false;
  if (liveStatus === "canceled" || liveStatus === "return_request") return true;
  if (currentStatus === "canceled" || currentStatus === "completed") return false;
  return true;
}

function summarizeZamilRecord(record = {}) {
  if (!record) return null;
  return {
    id: cleanString(record.id, 80).trim(),
    status: cleanString(record.status, 80).trim(),
    nextStatuses: Array.isArray(record.nextStatuses) ? record.nextStatuses : [],
  };
}

function zamilErrorResponse(error, request, env, json) {
  const message = cleanString(error?.message || error, 500).trim();
  const lower = message.toLowerCase();
  if (lower.includes("authorization") || lower.includes("access denied")) {
    return json({ message: "تعذر تسجيل الدخول." }, 403, request, env);
  }
  if (lower.includes("network")) {
    return json({ message: "تحقق من الاتصال." }, 503, request, env);
  }
  if (lower.includes("otp") || lower.includes("code") || lower.includes("invalid")) {
    return json({ message: "الرمز غير صحيح." }, 422, request, env);
  }
  return json({ message: message || "تعذر الاتصال بالخادم." }, 502, request, env);
}

function cleanString(value, maxLength = 1000) {
  return String(value == null ? "" : value).slice(0, maxLength);
}

function isRetryableZamilError(error) {
  if (error?.retryable) return true;
  const status = Number(error?.httpStatus || 0);
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

function safeJsonParse(value) {
  if (value && typeof value === "object") return value;
  try {
    return JSON.parse(String(value || "{}"));
  } catch {
    return {};
  }
}
