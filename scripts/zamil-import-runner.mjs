import path from "node:path";
import process from "node:process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { loadEnvFiles } from "./load-env.mjs";
import {
  resolveZamilSyncMode,
  sourceOrderChanged,
} from "./zamil-sync-policy.mjs";
import { createZamilOrderSourceEngine } from "../edge-api/src/sync/sources/zamil/zamilOrderSourceEngine.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");

loadEnvFiles([
  path.join(repoRoot, ".env.local"),
  path.join(repoRoot, ".env"),
]);

const args = new Set(process.argv.slice(2));
const once = args.has("--once") || !args.has("--loop");
const dryRun = args.has("--dry-run");
const rowLimit = Math.max(1, Math.min(500, Number(readArg("--limit") || process.env.ZAMIL_IMPORT_RUNNER_ROW_LIMIT || 100) || 100));
const pollMs = Math.max(5000, Number(readArg("--poll-ms") || process.env.ZAMIL_IMPORT_RUNNER_POLL_MS || 30000) || 30000);
const maxChunksPerCycle = Math.max(1, Math.min(50, Number(process.env.ZAMIL_IMPORT_RUNNER_MAX_CHUNKS_PER_CYCLE || 10) || 10));
const claimTtlMinutes = Math.max(1, Number(process.env.ZAMIL_IMPORT_CLAIM_TTL_MINUTES || 10) || 10);
const syncChunkSize = Math.max(10, Math.min(200, Number(process.env.ZAMIL_SYNC_CHUNK_SIZE || 50) || 50));
const syncStaleMinutes = Math.max(2, Number(process.env.ZAMIL_SYNC_STALE_MINUTES || 8) || 8);
const maxSyncRows = Math.max(100, Number(process.env.ZAMIL_SYNC_MAX_ROWS || 10000) || 10000);
const fullSyncIntervalHours = Math.max(1, Number(process.env.ZAMIL_FULL_SYNC_INTERVAL_HOURS || 24) || 24);
const smartCreatedLookbackDays = Math.max(1, Math.min(7, Number(process.env.ZAMIL_SMART_CREATED_LOOKBACK_DAYS || 2) || 2));
const smartTaskWindowDays = Math.max(1, Math.min(30, Number(process.env.ZAMIL_SMART_TASK_WINDOW_DAYS || 14) || 14));
const smartReconcilePastDays = Math.max(0, Math.min(7, Number(process.env.ZAMIL_SMART_RECONCILE_PAST_DAYS || 1) || 1));
const smartReconcileLimit = Math.max(1, Math.min(1000, Number(process.env.ZAMIL_SMART_RECONCILE_LIMIT || 500) || 500));
const smartReconcileConcurrency = Math.max(1, Math.min(10, Number(process.env.ZAMIL_SMART_RECONCILE_CONCURRENCY || 5) || 5));
const syncTimeZone = clean(process.env.ZAMIL_SYNC_TIME_ZONE || "Asia/Riyadh", 80);
const zamilBaseUrl = clean(process.env.ZAMIL_API_BASE_URL || "https://api.zamilac.com/api", 500).replace(/\/+$/, "");
const tarkeebApiOrigin = clean(process.env.TARKEEB_API_ORIGIN || "https://api.kumeelalnahab.com", 500).replace(/\/+$/, "");
const vpsAutomationToken = clean(process.env.VPS_AUTOMATION_TOKEN || "", 5000);
let cachedZamilAuth = null;
let lastVpsAutomationAttemptAt = 0;

const connectionString = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL or SUPABASE_DB_URL is required");
}

const sql = postgres(connectionString, {
  max: 3,
  idle_timeout: 20,
  connect_timeout: 20,
});

function randomId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") return `${prefix}-${globalThis.crypto.randomUUID()}`;
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readArg(name) {
  const prefix = `${name}=`;
  const direct = process.argv.find((arg) => arg.startsWith(prefix));
  if (direct) return direct.slice(prefix.length);
  const index = process.argv.indexOf(name);
  if (index >= 0) return process.argv[index + 1] || "";
  return "";
}

function clean(value, max = 1000) {
  const text = String(value ?? "").trim();
  return text.length > max ? text.slice(0, max) : text;
}

function parseObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function requestVpsAutomaticAssignment(trigger) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(`${tarkeebApiOrigin}/api/internal/operations/orders/auto-assign`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "x-vps-automation-token": vpsAutomationToken,
        },
        body: JSON.stringify({ trigger }),
        signal: AbortSignal.timeout(120_000),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok) return result;
      lastError = new Error(clean(result?.message || `VPS automatic assignment failed (${response.status}).`, 500));
      if (response.status < 500 && response.status !== 429) throw lastError;
    } catch (error) {
      lastError = error;
    }
    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** (attempt - 1))));
    }
  }
  throw lastError || new Error("VPS automatic assignment failed.");
}

async function maybeRunVpsAutomaticAssignment({ newOrders = false } = {}) {
  if (!vpsAutomationToken) return false;

  const rows = await sql`
    select settings_json, updated_at
    from assignment_settings
    where id = 1
    limit 1
  `;
  const settings = parseObject(rows[0]?.settings_json);
  if (!settings.enabled || settings.executionMode !== "vps_automatic") return false;

  const intervalMinutes = Math.max(5, Math.min(120, Math.round(Number(settings.automationIntervalMinutes || 15))));
  const lastRunAtMs = Date.parse(String(settings.lastAutomaticRunAt || ""));
  const now = Date.now();
  const newOrdersTrigger = newOrders && settings.runOnNewOrders !== false;
  if (!newOrdersTrigger && Number.isFinite(lastRunAtMs) && now < lastRunAtMs + intervalMinutes * 60_000) return false;
  if (now - lastVpsAutomationAttemptAt < 60_000) return false;
  lastVpsAutomationAttemptAt = now;

  const result = await requestVpsAutomaticAssignment(newOrdersTrigger ? "new_orders" : "interval");
  if (!result.skipped) {
    console.log(JSON.stringify({
      event: "vps_smart_assignment",
      scannedCount: Number(result.scannedCount || 0),
      assignedCount: Number(result.assignedCount || 0),
      reviewCount: Number(result.reviewCount || 0),
      unassignedCount: Number(result.unassignedCount || 0),
      dateFrom: result.dateFrom || "",
      dateTo: result.dateTo || "",
    }));
  }
  return !result.skipped;
}

function normalizeSoId(value) {
  return clean(value, 120).replace(/[^\dA-Za-z-]+/g, "").replace(/\.0$/, "");
}

function normalizeDate(value) {
  const text = clean(value, 80);
  if (!text) return "";
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return `${iso[1]}-${String(iso[2]).padStart(2, "0")}-${String(iso[3]).padStart(2, "0")}`;
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) return `${dmy[3]}-${String(dmy[2]).padStart(2, "0")}-${String(dmy[1]).padStart(2, "0")}`;
  return "";
}

function normalizeStatus(value) {
  const text = clean(value, 120).toLowerCase();
  if (!text) return "pending";
  if (text.includes("cancel") || text.includes("ملغي")) return "canceled";
  if (text.includes("return")) return "return_request";
  if (text.includes("complete") || text.includes("closed") || text.includes("done") || text.includes("installed") || text.includes("delivered")) {
    return "completed";
  }
  if (text.includes("schedule") || text.includes("assigned") || text.includes("ready to pickup") || text.includes("pick up requested")) {
    return "scheduled";
  }
  if (text.includes("transit") || text.includes("route")) return "in_transit";
  return "pending";
}

function normalizeOrder(raw = {}) {
  const importMeta = raw.importMeta || {};
  const soId = normalizeSoId(raw.soId || importMeta.soId || raw.externalOrderId || "");
  const woId = clean(raw.woId || importMeta.woId || raw.externalWorkOrderId || raw.requestNumber || "", 120);
  const requestNumber = woId || soId;
  const zamilStatus = clean(importMeta.zamilStatus || raw.zamilStatus || raw.externalStatus || raw.importStatus || raw.status || "", 120);
  const status = normalizeStatus(zamilStatus || raw.status);
  const taskDate = normalizeDate(raw.preferredDate || raw.taskDate || raw.installationDate || raw.pickupDate || raw.orderDate) || new Date().toISOString().slice(0, 10);
  const acDetails = Array.isArray(raw.acDetails) ? raw.acDetails : [];
  const serviceItems = acDetails.length
    ? acDetails.map((item) => ({
        type: clean(item.type || raw.primaryAcType || "split", 80) || "split",
        name: clean(item.name || raw.serviceSummary || item.type || "AC", 220) || "AC",
        quantity: Math.max(1, Number(item.quantity || 1) || 1),
      }))
    : [{
        type: clean(raw.primaryAcType || "split", 80) || "split",
        name: clean(raw.serviceSummary || raw.primaryAcType || "AC", 220) || "AC",
        quantity: Math.max(1, Number(raw.totalQuantity || raw.acCount || 1) || 1),
      }];
  const acCount = Math.max(1, Number(raw.totalQuantity || raw.acCount || serviceItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0) || 1) || 1);
  const notes = clean(raw.notes || buildNotes(raw, soId, woId, zamilStatus), 8000);
  const taskDateBasis = clean(importMeta.taskDateBasis || raw.taskDateBasis || readLabeledNoteValue(notes, "Task date basis"), 40).toLowerCase();
  const hasDeliverySignal =
    taskDateBasis === "delivery" ||
    taskDateBasis === "pickup" ||
    raw.hasInstallation === false ||
    raw.deliveredBy === "installationTeamDelivery" ||
    hasZamilDeliveryItems(raw.items) ||
    ["pickuprequested", "pick up requested", "delivered"].includes(clean(raw.status || raw.statusText || zamilStatus, 120).toLowerCase());
  const inferredWorkType = hasDeliverySignal ? "Delivery" : "Installation";
  return {
    raw,
    soId,
    woId,
    requestNumber,
    customerName: clean(raw.customerName || raw.customer || "عميل غير محدد", 220) || "عميل غير محدد",
    phone: clean(raw.phone || raw.whatsappPhone || "", 80),
    secondaryPhone: clean(raw.secondaryPhone || "", 80),
    whatsappPhone: clean(raw.whatsappPhone || raw.phone || "", 80),
    district: clean(raw.district || "", 180),
    city: clean(raw.city || "", 120),
    address: clean(raw.address || raw.addressText || raw.mapLink || "", 2000),
    addressText: clean(raw.addressText || raw.address || "", 2000),
    landmark: clean(raw.landmark || "", 220),
    mapLink: clean(raw.mapLink || "", 1000),
    acType: clean(raw.primaryAcType || serviceItems[0]?.type || "split", 80) || "split",
    workType: clean(raw.workType || inferredWorkType, 120) || inferredWorkType,
    acCount,
    status,
    priority: clean(raw.priority || "normal", 40) || "normal",
    deliveryType: clean(raw.deliveryType || (inferredWorkType === "Delivery" ? "standard" : "none"), 40) || (inferredWorkType === "Delivery" ? "standard" : "none"),
    preferredDate: taskDate,
    preferredTime: clean(raw.preferredTime || "", 40),
    scheduledDate: taskDate,
    scheduledTime: clean(raw.scheduledTime || raw.preferredTime || "", 40),
    source: "zamil",
    providerId: clean(raw.providerId || "zamil", 80) || "zamil",
    importSource: clean(raw.importSource || raw.sourceChannel || "zamil", 80) || "zamil",
    externalOrderId: soId,
    externalWorkOrderId: woId,
    zamilStatus,
    serviceItems,
    notes,
  };
}

function hasZamilDeliveryItems(items = []) {
  if (!Array.isArray(items) || !items.length) {
    return false;
  }

  return items.every((item) => {
    const salesItem = item?.salesOrderItem || {};
    const itemInstallationFee = Number(item?.installationFees || 0) || 0;
    const salesInstallationFee = Number(salesItem.installationFees || 0) || 0;
    return (
      item?.hasInstallation === false ||
      salesItem.hasInstallationFees === false ||
      (itemInstallationFee <= 0 && salesInstallationFee <= 0)
    );
  });
}

function readLabeledNoteValue(notes = "", label = "") {
  const escaped = String(label || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(notes || "").match(new RegExp(`(?:^|\\n)${escaped}\\s*:\\s*(.*?)(?:\\n|$)`, "i"));
  return String(match?.[1] || "").trim();
}

function buildNotes(raw, soId, woId, zamilStatus) {
  return [
    raw.serviceSummary ? `Devices:\n${raw.serviceSummary}` : "",
    zamilStatus ? `Zamil status: ${zamilStatus}` : "",
    soId ? `SO ID: ${soId}` : "",
    woId ? `WO ID: ${woId}` : "",
  ].filter(Boolean).join("\n");
}

function normalizeBearerToken(value) {
  return clean(value, 5000).replace(/^Bearer\s+/i, "").trim();
}

async function resolveZamilSettings() {
  const directToken = normalizeBearerToken(process.env.ZAMIL_BEARER_TOKEN);
  const directAuthPublic = clean(process.env.ZAMIL_AUTH_PUBLIC, 500).trim();
  if (directToken && directAuthPublic) {
    return { bearerToken: directToken, authPublic: directAuthPublic };
  }

  const email = clean(process.env.ZAMIL_LOGIN_EMAIL, 300).trim();
  const password = clean(process.env.ZAMIL_LOGIN_PASSWORD, 300).trim();
  if (!directAuthPublic || !email || !password) {
    throw new Error("Zamil credentials are missing on VPS. Configure ZAMIL_AUTH_PUBLIC with ZAMIL_LOGIN_EMAIL/ZAMIL_LOGIN_PASSWORD or ZAMIL_BEARER_TOKEN.");
  }

  const now = Date.now();
  if (cachedZamilAuth?.accessToken && cachedZamilAuth.authPublic === directAuthPublic && cachedZamilAuth.expiresAt > now) {
    return { bearerToken: cachedZamilAuth.accessToken, authPublic: directAuthPublic };
  }

  const response = await fetch(`${zamilBaseUrl}/installation-teams/login`, {
    method: "POST",
    headers: {
      accept: "application/json, text/plain, */*",
      "content-type": "Application/json",
      "locale-code": "en",
      os: "installation_team_ui",
      "client-id": "",
      "x-auth-public": directAuthPublic,
    },
    body: JSON.stringify({ email, password }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(clean(body?.message || body?.error || `Zamil login failed (${response.status}).`, 500));
  }
  const accessToken = normalizeBearerToken(body?.installationTeam?.accessToken);
  if (!accessToken) {
    throw new Error("Zamil login did not return an access token.");
  }
  cachedZamilAuth = {
    accessToken,
    authPublic: directAuthPublic,
    expiresAt: now + 45 * 60 * 1000,
  };
  return { bearerToken: accessToken, authPublic: directAuthPublic };
}

async function requestZamil(_env, requestPath, options = {}) {
  const settings = await resolveZamilSettings();
  const response = await fetch(`${zamilBaseUrl}/${String(requestPath || "").replace(/^\/+/, "")}`, {
    method: options.method || "GET",
    headers: {
      accept: "application/json, text/plain, */*",
      "locale-code": "en",
      os: "installation_team_ui",
      authorization: `Bearer ${settings.bearerToken}`,
      "x-auth-public": settings.authPublic,
      ...(options.headers || {}),
    },
    body: options.body,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(clean(body?.message || body?.error || `Zamil request failed (${response.status}).`, 500));
  }
  return { body };
}

function applyZamilImportSource(order = {}) {
  return {
    ...order,
    sourceChannel: "zamil",
    source: "zamil",
    importSource: "zamil",
    providerId: "zamil",
  };
}

async function sha256Hex(value) {
  return createHash("sha256").update(String(value || "")).digest("hex");
}

async function expireStaleSyncRuns() {
  await sql`
    update sync_runs
    set status = 'failed',
        finished_at = now(),
        failed_count = 1,
        message = 'انتهت مهلة مزامنة زامل قبل إنشاء مهمة استيراد. سيعيد VPS المحاولة في الدورة التالية.',
        updated_at = now()
    where source_id = 'zamil'
      and status in ('running', 'queued')
      and started_at < now() - (${syncStaleMinutes}::text || ' minutes')::interval
  `;
}

async function latestActiveImportJob() {
  const rows = await sql`
    select *
    from import_jobs
    where file_name like 'zamil-source-sync-%'
      and status in ('pending', 'processing')
    order by created_at desc
    limit 1
  `;
  return rows[0] || null;
}

async function claimQueuedSyncRun() {
  return sql.begin(async (tx) => {
    const rows = await tx`
      select *
      from sync_runs
      where source_id = 'zamil'
        and status = 'queued'
      order by started_at asc
      limit 1
      for update skip locked
    `;
    const run = rows[0] || null;
    if (!run) return null;
    await tx`
      update sync_runs
      set status = 'running',
          message = 'بدأ VPS تنفيذ مزامنة زامل.',
          updated_at = now()
      where id = ${run.id}
    `;
    return { ...run, status: "running" };
  });
}

async function maybeCreateAutomaticSyncRun() {
  return sql.begin(async (tx) => {
    const sources = await tx`
      select *
      from order_source_connections
      where source_id = 'zamil'
      for update
    `;
    const source = sources[0] || null;
    if (!source || source.auto_sync_enabled !== true) return null;

    const activeRuns = await tx`
      select id
      from sync_runs
      where source_id = 'zamil'
        and status in ('queued', 'running')
        and started_at >= now() - (${syncStaleMinutes}::text || ' minutes')::interval
      limit 1
    `;
    if (activeRuns[0]) return null;

    const activeJob = await tx`
      select id
      from import_jobs
      where file_name like 'zamil-source-sync-%'
        and status in ('pending', 'processing')
      limit 1
    `;
    if (activeJob[0]) return null;

    const latest = await tx`
      select max(started_at) as latest_started_at
      from sync_runs
      where source_id = 'zamil'
        and trigger = 'automatic'
    `;
    const intervalMinutes = Math.max(30, Number(source.sync_interval_minutes || 30) || 30);
    const latestStarted = latest[0]?.latest_started_at ? new Date(latest[0].latest_started_at).getTime() : 0;
    if (latestStarted && Date.now() - latestStarted < intervalMinutes * 60 * 1000) return null;

    const id = randomId("zamil");
    await tx`
      insert into sync_runs (
        id, source_id, trigger, status, started_at, message, metadata_json, created_at, updated_at
      ) values (
        ${id}, 'zamil', 'automatic', 'running', now(), 'بدأ VPS مزامنة زامل التلقائية.', ${sql.json({ actor: { name: "VPS Runner", role: "system" }, requestedMode: "auto" })}, now(), now()
      )
    `;
    return { id, trigger: "automatic", status: "running" };
  });
}

async function resolveSyncPlan(run = {}) {
  const requestedMode = clean(run.metadata_json?.syncMode || run.metadata_json?.requestedMode || "", 40);
  const latestFull = await sql`
    select started_at
    from sync_runs
    where source_id = 'zamil'
      and status = 'completed'
      and coalesce(metadata_json->>'syncMode', '') = 'full'
    order by started_at desc
    limit 1
  `;
  const mode = resolveZamilSyncMode({
    requestedMode,
    trigger: run.trigger,
    latestFullStartedAt: latestFull[0]?.started_at || "",
    nowMs: Date.now(),
    fullSyncIntervalHours,
  });
  return buildSyncPlan(mode);
}

function buildSyncPlan(mode) {
  const today = localIsoDate(syncTimeZone);
  const createdFrom = addIsoDays(today, -(smartCreatedLookbackDays - 1));
  const taskTo = addIsoDays(today, smartTaskWindowDays);
  if (mode === "full") {
    return {
      mode: "full",
      today,
      scopes: [{ name: "full", queryParams: {} }],
      description: "مزامنة كاملة",
    };
  }
  const activeStatuses = [
    "assigned",
    "scheduled",
    "scheduleConfirmed",
    "readyToPickup",
    "shipped",
    "rescheduled",
    "waitingCustomerConfirmation",
    "returnRequest",
    "partiallyCompleted",
    "unCompletedDeliveryOnly",
  ];
  return {
    mode: "smart",
    today,
    createdFrom,
    taskTo,
    reconcileFrom: addIsoDays(today, -smartReconcilePastDays),
    reconcileLimit: smartReconcileLimit,
    activeStatuses,
    scopes: [
      { name: "created_recent", queryParams: { from: createdFrom, to: today } },
      ...activeStatuses.map((status) => ({ name: `status_${status}`, queryParams: { statuses: status } })),
    ],
    description: `مزامنة ذكية: منشأ من ${createdFrom} إلى ${today} + الحالات غير النهائية`,
  };
}

async function fetchZamilOrdersForPlan(plan) {
  const engine = createZamilOrderSourceEngine({ requestZamil });
  if (plan.mode === "full") {
    const preview = await engine.fetchPreview(process.env, { scope: "full" });
    return {
      preview,
      orders: Array.isArray(preview.orders) ? preview.orders : [],
      fetchedCount: Number(preview?.summary?.totalRows || preview?.orders?.length || 0),
      scopeStats: [{ scope: "full", fetched: Number(preview?.summary?.totalRows || preview?.orders?.length || 0), selected: Number(preview?.orders?.length || 0) }],
    };
  }

  const byKey = new Map();
  const invalidRows = [];
  const scopeStats = [];
  let fetchedCount = 0;
  for (const scope of plan.scopes) {
    const preview = await engine.fetchPreview(process.env, { scope: scope.name, queryParams: scope.queryParams });
    const scopeOrders = Array.isArray(preview.orders) ? preview.orders : [];
    const selected = scopeOrders.filter((order) => shouldIncludeSmartOrder(order, plan));
    fetchedCount += Number(preview?.summary?.totalRows || scopeOrders.length || 0);
    invalidRows.push(...(Array.isArray(preview.invalidRows) ? preview.invalidRows : []));
    scopeStats.push({
      scope: scope.name,
      fetched: Number(preview?.summary?.totalRows || scopeOrders.length || 0),
      selected: selected.length,
    });
    for (const order of selected) {
      const key = order.woId || order.soId || order.requestNumber;
      if (key && !byKey.has(key)) byKey.set(key, { ...order, importMeta: { ...(order.importMeta || {}), syncScope: scope.name } });
    }
  }

  const reconciliationIds = await readSmartReconciliationIds(plan);
  let reconciliationFetched = 0;
  let reconciliationFailed = 0;
  for (let index = 0; index < reconciliationIds.length; index += smartReconcileConcurrency) {
    const batch = reconciliationIds.slice(index, index + smartReconcileConcurrency);
    const results = await Promise.allSettled(
      batch.map((workOrderId) => engine.fetchOrderById(process.env, workOrderId, {
        scope: "task_reconciliation",
      })),
    );
    results.forEach((result) => {
      if (result.status === "fulfilled" && result.value) {
        reconciliationFetched += 1;
        const order = result.value;
        const key = order.woId || order.soId || order.requestNumber;
        if (key) byKey.set(key, order);
      } else {
        reconciliationFailed += 1;
      }
    });
  }
  fetchedCount += reconciliationFetched;
  scopeStats.push({
    scope: "task_reconciliation",
    candidates: reconciliationIds.length,
    fetched: reconciliationFetched,
    selected: reconciliationFetched,
    failed: reconciliationFailed,
  });

  const orders = [...byKey.values()];
  return {
    preview: {
      orders,
      invalidRows,
      summary: {
        totalRows: fetchedCount,
        validOrders: orders.length,
        invalidRows: invalidRows.length,
        source: "zamil-api",
        scope: "smart",
      },
    },
    orders,
    fetchedCount,
    scopeStats,
  };
}

async function readSmartReconciliationIds(plan = {}) {
  const rows = await sql`
    select external_work_order_id
    from service_orders
    where external_work_order_id <> ''
      and (
        lower(coalesce(order_source_code, '')) = 'zamil'
        or lower(coalesce(provider_id, '')) = 'zamil'
        or lower(coalesce(import_source, '')) like '%zamil%'
        or lower(coalesce(source, '')) like '%zamil%'
      )
      and coalesce(scheduled_date, preferred_date) between ${plan.reconcileFrom}::date and ${plan.taskTo}::date
    order by
      case when coalesce(scheduled_date, preferred_date) = ${plan.today}::date then 0 else 1 end,
      coalesce(scheduled_date, preferred_date) asc,
      id asc
    limit ${Math.max(1, Number(plan.reconcileLimit || smartReconcileLimit))}
  `;
  return [...new Set(rows.map((row) => clean(row.external_work_order_id, 120)).filter(Boolean))];
}

function shouldIncludeSmartOrder(order = {}, plan = {}) {
  const createdDate = normalizeDate(order.importMeta?.sourceCreatedDate || "");
  const taskDate = normalizeDate(order.taskDate || order.preferredDate || order.importMeta?.taskDate || "");
  const status = clean(order.importMeta?.zamilStatus || order.externalStatus || order.importStatus || "", 120);
  const statusKey = normalizeZamilStatusKey(status);
  if (createdDate === plan.today) return true;
  if (taskDate && taskDate >= plan.today && taskDate <= plan.taskTo) return true;
  return plan.activeStatuses.includes(statusKey);
}

function normalizeZamilStatusKey(value = "") {
  return String(value || "")
    .trim()
    .replace(/[\s_-]+([a-z])/gi, (_, letter) => String(letter || "").toUpperCase())
    .replace(/^[A-Z]/, (letter) => letter.toLowerCase());
}

function summarizeSmartDistribution(orders = []) {
  return orders.reduce(
    (summary, order) => {
      const basis = clean(order.importMeta?.taskDateBasis || "unknown", 40) || "unknown";
      const taskDate = normalizeDate(order.taskDate || order.preferredDate || order.importMeta?.taskDate || "") || "unknown";
      summary.byTaskBasis[basis] = Number(summary.byTaskBasis[basis] || 0) + 1;
      summary.byTaskDate[taskDate] = Number(summary.byTaskDate[taskDate] || 0) + 1;
      return summary;
    },
    { byTaskBasis: {}, byTaskDate: {} }
  );
}

function localIsoDate(timeZone, value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function addIsoDays(value, days) {
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return date.toISOString().slice(0, 10);
}

async function recordSyncRunItems(tx, runId, orders = []) {
  const items = [];
  for (const order of orders) {
    items.push({
      run_id: runId,
      source_id: "zamil",
      external_order_id: normalizeSoId(order.soId || order.importMeta?.soId || order.requestNumber),
      external_work_order_id: clean(order.woId || order.importMeta?.woId || "", 120),
      source_status: clean(order.importMeta?.zamilStatus || order.externalStatus || order.importStatus || "", 120),
      resolved_task_date: normalizeDate(order.taskDate || order.preferredDate || order.importMeta?.taskDate || "") || null,
      action: "observed",
      result: "pending_import",
      reason: "",
      payload_hash: await sha256Hex(JSON.stringify(order)),
      metadata_json: {
        customerName: order.customerName || "",
        city: order.city || "",
        district: order.district || "",
        rowNumber: order.importMeta?.rowNumber || 0,
        page: order.importMeta?.page || 0,
        sourceCreatedDate: order.importMeta?.sourceCreatedDate || "",
        taskDateBasis: order.importMeta?.taskDateBasis || "",
        syncScope: order.importMeta?.syncScope || "",
      },
    });
  }
  for (let index = 0; index < items.length; index += 100) {
    const chunk = items.slice(index, index + 100);
    if (chunk.length) {
      await tx`
        insert into sync_run_items ${sql(chunk)}
      `;
    }
  }
}

async function createImportJobFromZamil(run) {
  const activeJob = await latestActiveImportJob();
  if (activeJob) {
    const message = `مهمة زامل الحالية قيد المعالجة (${Number(activeJob.processed_rows || 0)} من ${Number(activeJob.total_rows || 0)}).`;
    await sql`
      update sync_runs
      set status = 'skipped',
          import_job_id = ${activeJob.id},
          finished_at = now(),
          skipped_count = 1,
          message = ${message},
          metadata_json = ${sql.json({ importJobId: activeJob.id, totalRows: Number(activeJob.total_rows || 0), processed: Number(activeJob.processed_rows || 0) })},
          updated_at = now()
      where id = ${run.id}
    `;
    await sql`
      update order_source_connections
      set status = 'ready',
          last_sync_at = now(),
          last_sync_message = ${message},
          updated_at = now()
      where source_id = 'zamil'
    `;
    return null;
  }

  await sql`
    update order_source_connections
    set status = 'syncing',
        last_sync_at = now(),
        last_sync_message = 'VPS يجلب طلبات زامل وينشئ مهمة استيراد.',
        updated_at = now()
    where source_id = 'zamil'
  `;

  try {
    const plan = await resolveSyncPlan(run);
    await sql`
      update sync_runs
      set message = ${`بدأ VPS تنفيذ ${plan.description}.`},
          metadata_json = coalesce(metadata_json, '{}'::jsonb) || ${sql.json({ syncMode: plan.mode, plan: { today: plan.today, createdFrom: plan.createdFrom || null, taskTo: plan.taskTo || null } })}::jsonb,
          updated_at = now()
      where id = ${run.id}
    `;
    const fetched = await fetchZamilOrdersForPlan(plan);
    const preview = fetched.preview;
    const rawOrders = Array.isArray(fetched.orders) ? fetched.orders : [];
    const totalRows = Number(fetched.fetchedCount || preview?.summary?.totalRows || rawOrders.length || 0);
    if (totalRows > maxSyncRows) {
      throw new Error(`Zamil sync returned ${totalRows} rows, above max ${maxSyncRows}.`);
    }
    const orders = rawOrders.map(applyZamilImportSource);
    if (!orders.length && plan.mode === "full") {
      throw new Error("No Zamil orders were found to sync.");
    }
    const distribution = summarizeSmartDistribution(orders);

    const jobId = randomId("import");
    const fileName = `zamil-source-sync-${plan.mode}-${new Date().toISOString()}.json`;
    await sql.begin(async (tx) => {
      await tx`
        insert into import_jobs (
          id, file_name, status, orders_json, total_rows, processed_rows, imported_count,
          created_count, updated_count, archived_count, restored_count, unchanged_count,
          skipped_count, skipped_orders_json, last_error, created_by_user_id, created_by_role,
          source, provider_id, import_source, created_at, updated_at
        ) values (
          ${jobId}, ${fileName}, 'pending', ${sql.json([])}, ${orders.length}, 0, 0,
          0, 0, 0, 0, 0,
          0, ${sql.json([])}, '', null, 'system',
          'zamil', 'zamil', 'zamil', now(), now()
        )
      `;
      for (let index = 0; index < orders.length; index += syncChunkSize) {
        const chunkOrders = orders.slice(index, index + syncChunkSize);
        await tx`
          insert into import_job_chunks (
            job_id, chunk_index, row_count, orders_json, created_at
          ) values (
            ${jobId}, ${Math.floor(index / syncChunkSize)}, ${chunkOrders.length}, ${sql.json(chunkOrders)}, now()
          )
        `;
      }
      await recordSyncRunItems(tx, run.id, orders);
      await tx`
        update sync_runs
        set status = 'completed',
            import_job_id = ${jobId},
            finished_at = now(),
            fetched_count = ${totalRows},
            valid_count = ${orders.length},
            invalid_count = ${Number(preview?.invalidRows?.length || 0)},
            message = ${plan.mode === "smart" ? `أنشأ VPS مهمة مزامنة زامل ذكية بعدد ${orders.length} طلب من ${totalRows} سجل مفحوص.` : `أنشأ VPS مهمة مزامنة زامل كاملة بعدد ${orders.length} طلب.`},
            metadata_json = coalesce(metadata_json, '{}'::jsonb) || ${sql.json({
              importJobId: jobId,
              totalRows,
              validOrders: orders.length,
              trigger: run.trigger || "automatic",
              syncMode: plan.mode,
              scopeStats: fetched.scopeStats,
              distribution,
            })}::jsonb,
            updated_at = now()
        where id = ${run.id}
      `;
      await tx`
        update order_source_connections
        set status = 'ready',
            last_sync_at = now(),
            last_sync_message = ${plan.mode === "smart" ? `مزامنة زامل الذكية تعمل: ${orders.length} طلب مختار من ${totalRows} سجل مفحوص. التوزيع: تركيب ${Number(distribution.byTaskBasis.installation || 0)}، توصيل ${Number(distribution.byTaskBasis.delivery || 0)}، إنشاء ${Number(distribution.byTaskBasis.created || 0)}.` : `أنشأ VPS مهمة مزامنة زامل كاملة بعدد ${orders.length} طلب. ستتم المعالجة في الخلفية.`},
            updated_at = now()
        where source_id = 'zamil'
      `;
    });
    console.log(`Created ${plan.mode} Zamil import job ${jobId} with ${orders.length} rows from ${totalRows} fetched rows.`);
    return jobId;
  } catch (error) {
    const message = clean(error?.message || error || "Zamil sync failed.", 500);
    console.error("Zamil sync run failed", { runId: run.id, message });
    await sql`
      update sync_runs
      set status = 'failed',
          finished_at = now(),
          failed_count = 1,
          message = ${message},
          metadata_json = ${sql.json({ error: message, trigger: run.trigger || "automatic" })},
          updated_at = now()
      where id = ${run.id}
    `;
    await sql`
      update order_source_connections
      set status = 'error',
          last_sync_at = now(),
          last_sync_message = ${message},
          updated_at = now()
      where source_id = 'zamil'
    `;
    return null;
  }
}

async function maybeCreateZamilImportJob() {
  await expireStaleSyncRuns();
  const queued = await claimQueuedSyncRun();
  const run = queued || await maybeCreateAutomaticSyncRun();
  if (!run) return false;
  await createImportJobFromZamil(run);
  return true;
}

function nextAudit(existing = [], order, action) {
  const rows = Array.isArray(existing) ? existing : [];
  return [
    ...rows,
    {
      type: "sync",
      actor: "zamil_import_runner",
      source: "zamil",
      action,
      siteStatus: order.status,
      zamilStatus: order.zamilStatus,
      externalOrderId: order.externalOrderId,
      externalWorkOrderId: order.externalWorkOrderId,
      createdAt: new Date().toISOString(),
    },
  ];
}

function returnFields(order) {
  if (order.status !== "return_request") {
    return {
      returnPhase: "none",
      returnStartedAt: "",
      returnDeadline: "",
      returnSource: "",
    };
  }
  const startedAt = order.scheduledDate || new Date().toISOString().slice(0, 10);
  const deadline = new Date(`${startedAt}T00:00:00Z`);
  deadline.setUTCDate(deadline.getUTCDate() + 2);
  return {
    returnPhase: "open",
    returnStartedAt: startedAt,
    returnDeadline: deadline.toISOString().slice(0, 10),
    returnSource: "zamil",
  };
}

async function findExistingOrder(tx, order) {
  const rows = await tx`
    select *
    from service_orders
    where (
      ${order.externalWorkOrderId} <> ''
      and upper(trim(external_work_order_id)) = upper(trim(${order.externalWorkOrderId}))
    )
    or (
      ${order.externalOrderId} <> ''
      and (
        external_order_id = ${order.externalOrderId}
        or request_number = ${order.externalOrderId}
      )
    )
    or (
      ${order.requestNumber} <> ''
      and request_number = ${order.requestNumber}
    )
    order by
      case
        when ${order.externalWorkOrderId} <> '' and upper(trim(external_work_order_id)) = upper(trim(${order.externalWorkOrderId})) then 1
        when ${order.externalOrderId} <> '' and external_order_id = ${order.externalOrderId} then 2
        when ${order.requestNumber} <> '' and request_number = ${order.requestNumber} then 3
        else 9
      end,
      id desc
    limit 1
  `;
  return rows[0] || null;
}

async function upsertOrder(tx, order, dry = false) {
  if (!order.externalOrderId && !order.externalWorkOrderId) {
    return { action: "skipped", reason: "missing_external_reference" };
  }
  const existing = await findExistingOrder(tx, order);
  if (dry) {
    return {
      action: existing
        ? sourceOrderChanged(existing, order) ? "would_update" : "unchanged"
        : "would_insert",
    };
  }

  const now = new Date().toISOString();
  const completedAt = order.status === "completed" ? now : null;
  const canceledAt = order.status === "canceled" ? now : null;
  const returns = returnFields(order);

  if (existing) {
    if (!sourceOrderChanged(existing, order)) {
      return { action: "unchanged", id: existing.id };
    }
    await tx`
      update service_orders
      set customer_name = ${order.customerName},
          phone = ${order.phone},
          secondary_phone = ${order.secondaryPhone},
          whatsapp_phone = ${order.whatsappPhone},
          district = ${order.district},
          city = ${order.city},
          address = ${order.address},
          address_text = ${order.addressText},
          landmark = ${order.landmark},
          map_link = ${order.mapLink},
          ac_type = ${order.acType},
          work_type = ${order.workType},
          ac_count = ${order.acCount},
          status = ${order.status},
          priority = ${order.priority},
          delivery_type = ${order.deliveryType},
          preferred_date = ${order.preferredDate},
          preferred_time = ${order.preferredTime},
          scheduled_date = ${order.scheduledDate},
          scheduled_time = ${order.scheduledTime},
          source = ${order.source},
          notes = ${order.notes},
          completed_at = case when ${order.status} = 'completed' then coalesce(completed_at, ${completedAt}) else null end,
          canceled_at = case when ${order.status} = 'canceled' then coalesce(canceled_at, ${canceledAt}) else null end,
          service_items_json = ${sql.json(order.serviceItems)},
          audit_log_json = ${sql.json(nextAudit(existing.audit_log_json, order, "updated"))},
          provider_id = ${order.providerId},
          import_source = ${order.importSource},
          external_order_id = ${order.externalOrderId},
          external_work_order_id = ${order.externalWorkOrderId},
          zamil_status = ${order.zamilStatus},
          return_phase = ${returns.returnPhase},
          return_started_at = ${returns.returnStartedAt},
          return_deadline = ${returns.returnDeadline},
          return_source = ${returns.returnSource},
          updated_at = now()
      where id = ${existing.id}
    `;
    return { action: "updated", id: existing.id };
  }

  const inserted = await tx`
    insert into service_orders (
      customer_name, request_number, phone, secondary_phone, whatsapp_phone, district, city, address, address_text,
      landmark, map_link, ac_type, service_category, standard_duration_minutes, work_type, ac_count, status, priority,
      delivery_type, preferred_date, preferred_time, scheduled_date, scheduled_time, coordination_note, source, notes,
      customer_action, reschedule_reason, cancellation_reason, canceled_at, completed_at, technician_id, copper_meters,
      base_included, extras_total, service_items_json, audit_log_json, provider_id, import_source, external_order_id,
      external_work_order_id, zamil_status, return_phase, return_started_at, return_deadline, return_source,
      created_by_user_id, updated_at
    ) values (
      ${order.customerName}, ${order.requestNumber}, ${order.phone}, ${order.secondaryPhone}, ${order.whatsappPhone}, ${order.district}, ${order.city}, ${order.address}, ${order.addressText},
      ${order.landmark}, ${order.mapLink}, ${order.acType}, 'split_installation', 120, ${order.workType}, ${order.acCount}, ${order.status}, ${order.priority},
      ${order.deliveryType}, ${order.preferredDate}, ${order.preferredTime}, ${order.scheduledDate}, ${order.scheduledTime}, '', ${order.source}, ${order.notes},
      'none', '', '', ${canceledAt}, ${completedAt}, null, 0,
      false, 0, ${sql.json(order.serviceItems)}, ${sql.json(nextAudit([], order, "created"))}, ${order.providerId}, ${order.importSource}, ${order.externalOrderId},
      ${order.externalWorkOrderId}, ${order.zamilStatus}, ${returns.returnPhase}, ${returns.returnStartedAt}, ${returns.returnDeadline}, ${returns.returnSource},
      null, now()
    )
    returning id
  `;
  return { action: "inserted", id: inserted[0]?.id || null };
}

async function claimNextChunk() {
  return sql.begin(async (tx) => {
    const jobs = await tx`
      select *
      from import_jobs
      where file_name like 'zamil-source-sync-%'
        and status in ('pending', 'processing')
      order by created_at desc
      limit 1
      for update
    `;
    const job = jobs[0] || null;
    if (!job) return null;

    const chunks = await tx`
      select *
      from import_job_chunks
      where job_id = ${job.id}
        and (processed_at is null or coalesce(row_count, 0) > 0)
        and (
          processing_at is null
          or processing_at < now() - (${claimTtlMinutes}::text || ' minutes')::interval
        )
      order by chunk_index asc
      limit 1
      for update skip locked
    `;
    const chunk = chunks[0] || null;
    if (!chunk) {
      const remaining = await tx`
        select coalesce(sum(coalesce(row_count, 0)), 0)::int as remaining_rows
        from import_job_chunks
        where job_id = ${job.id}
          and (processed_at is null or coalesce(row_count, 0) > 0)
      `;
      if (Number(remaining[0]?.remaining_rows || 0) === 0) {
        await tx`
          update import_jobs
          set status = 'completed',
              processed_rows = total_rows,
              completed_at = coalesce(completed_at, now()),
              last_error = '',
              updated_at = now()
          where id = ${job.id}
        `;
        await tx`
          update order_source_connections
          set status = 'ready',
              last_sync_at = now(),
              last_sync_message = ${`اكتملت مهمة مزامنة زامل (${Number(job.total_rows || 0)} من ${Number(job.total_rows || 0)}).`},
              updated_at = now()
          where source_id = 'zamil'
        `;
        return { job: { ...job, status: "completed" }, chunk: null, completed: true };
      }
      return { job, chunk: null };
    }

    await tx`
      update import_job_chunks
      set processing_at = now(),
          attempt_count = coalesce(attempt_count, 0) + 1,
          processed_at = null,
          last_error = ''
      where job_id = ${chunk.job_id}
        and chunk_index = ${chunk.chunk_index}
    `;
    await tx`
      update import_jobs
      set status = 'processing',
          started_at = coalesce(started_at, now()),
          last_error = '',
          updated_at = now()
      where id = ${job.id}
    `;
    return { job, chunk };
  });
}

async function processClaimedChunk(job, chunk) {
  const orders = Array.isArray(chunk.orders_json) ? chunk.orders_json : [];
  const batch = orders.slice(0, rowLimit);
  const remaining = orders.slice(batch.length);
  const skippedOrders = Array.isArray(job.skipped_orders_json) ? job.skipped_orders_json : [];
  const summary = {
    processed: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    skipped: 0,
    failed: 0,
  };

  if (!batch.length) {
    await sql`
      update import_job_chunks
      set processed_at = now(),
          processing_at = null,
          last_error = ''
      where job_id = ${chunk.job_id}
        and chunk_index = ${chunk.chunk_index}
    `;
    return summary;
  }

  try {
    await sql.begin(async (tx) => {
      const skipped = [];
      for (const raw of batch) {
        const order = normalizeOrder(raw);
        try {
          const result = await upsertOrder(tx, order, dryRun);
          summary.processed += 1;
          if (result.action === "inserted" || result.action === "would_insert") summary.inserted += 1;
          else if (result.action === "updated" || result.action === "would_update") summary.updated += 1;
          else if (result.action === "unchanged") summary.unchanged += 1;
          else summary.skipped += 1;
        } catch (error) {
          summary.processed += 1;
          summary.failed += 1;
          skipped.push({
            soId: order.soId,
            woId: order.woId,
            reason: clean(error?.message || error || "row_failed", 500),
          });
        }
      }

      const nextProcessedRows = Number(job.processed_rows || 0) + batch.length;
      const completed = nextProcessedRows >= Number(job.total_rows || 0);

      if (!dryRun) {
        if (remaining.length) {
          await tx`
            update import_job_chunks
            set orders_json = ${sql.json(remaining)},
                row_count = ${remaining.length},
                processed_at = null,
                processing_at = null,
                last_error = ''
            where job_id = ${chunk.job_id}
              and chunk_index = ${chunk.chunk_index}
          `;
        } else {
          await tx`
            update import_job_chunks
            set orders_json = ${sql.json([])},
                row_count = 0,
                processed_at = now(),
                processing_at = null,
                last_error = ''
            where job_id = ${chunk.job_id}
              and chunk_index = ${chunk.chunk_index}
          `;
        }
        await tx`
          update import_jobs
          set status = ${completed ? "completed" : "processing"},
              processed_rows = ${nextProcessedRows},
              imported_count = coalesce(imported_count, 0) + ${summary.inserted + summary.updated + summary.unchanged},
              created_count = coalesce(created_count, 0) + ${summary.inserted},
              updated_count = coalesce(updated_count, 0) + ${summary.updated},
              unchanged_count = coalesce(unchanged_count, 0) + ${summary.unchanged},
              skipped_count = coalesce(skipped_count, 0) + ${summary.skipped + summary.failed},
              skipped_orders_json = ${sql.json([...skippedOrders, ...skipped])},
              completed_at = ${completed ? sql`now()` : null},
              last_error = '',
              updated_at = now()
          where id = ${job.id}
        `;
        await tx`
          update order_source_connections
          set status = 'ready',
              last_sync_at = now(),
              last_sync_message = ${completed ? `اكتملت مهمة مزامنة زامل (${nextProcessedRows} من ${Number(job.total_rows || 0)}).` : `معالج زامل المستقل عالج ${batch.length} صف. التقدم الآن ${nextProcessedRows} من ${Number(job.total_rows || 0)}.`},
              updated_at = now()
          where source_id = 'zamil'
        `;
      } else {
        await tx`
          update import_job_chunks
          set processing_at = null,
              last_error = ''
          where job_id = ${chunk.job_id}
            and chunk_index = ${chunk.chunk_index}
        `;
      }
    });
    return summary;
  } catch (error) {
    const message = clean(error?.message || error || "chunk_failed", 500);
    await sql`
      update import_job_chunks
      set processing_at = null,
          last_error = ${message}
      where job_id = ${chunk.job_id}
        and chunk_index = ${chunk.chunk_index}
    `;
    await sql`
      update import_jobs
      set status = 'processing',
          last_error = ${message},
          updated_at = now()
      where id = ${job.id}
    `;
    await sql`
      update order_source_connections
      set status = 'error',
          last_sync_at = now(),
          last_sync_message = ${message},
          updated_at = now()
      where source_id = 'zamil'
    `;
    throw error;
  }
}

async function processOneChunk() {
  await maybeCreateZamilImportJob();
  const claimed = await claimNextChunk();
  if (!claimed) {
    console.log("No active Zamil import job.");
    return false;
  }
  if (!claimed.chunk) {
    console.log(`No claimable chunk for job ${claimed.job.id}.`);
    return false;
  }
  const summary = await processClaimedChunk(claimed.job, claimed.chunk);
  console.log(JSON.stringify({
    jobId: claimed.job.id,
    chunkIndex: Number(claimed.chunk.chunk_index),
    rowLimit,
    dryRun,
    summary,
  }, null, 2));
  return true;
}

async function runCycle() {
  let processed = 0;
  for (let index = 0; index < maxChunksPerCycle; index += 1) {
    const didWork = await processOneChunk();
    if (!didWork) break;
    processed += 1;
  }
  try {
    await maybeRunVpsAutomaticAssignment({ newOrders: processed > 0 });
  } catch (error) {
    console.error(`VPS automatic assignment: ${clean(error?.message || error, 500)}`);
  }
  return processed > 0;
}

try {
  if (once) {
    await runCycle();
  } else {
    while (true) {
      await runCycle();
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }
} finally {
  await sql.end({ timeout: 5 });
}
