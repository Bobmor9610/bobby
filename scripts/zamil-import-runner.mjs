import { createZamilOrderWriter } from "./zamil-import-persistence.mjs";
import { fetchZamilJson, requestWithFreshLogin } from "./zamil-http.mjs";
import { createZamilFullFetchSlot } from "./zamil-full-fetch-slot.mjs";
import { createZamilBatchProcessor } from "./zamil-import-batch.mjs";
import { normalizeZamilOperationalStatus } from "../edge-api/src/sync/sources/zamil/zamilStatusPolicy.js";
import path from "node:path";
import process from "node:process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { loadEnvFiles } from "./load-env.mjs";
import {
  assertRunnerProviderIsolation,
  resolveZamilSyncMode,
  resolveZamilSourceTaskDate,
  selectAutomaticZamilRun,
  buildZamilFullSweepWindows,
  nextZamilFullSweepStep,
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
const fullFetch = createZamilFullFetchSlot();
const dryRun = args.has("--dry-run");
const rowLimit = Math.max(1, Math.min(25, Number(readArg("--limit") || process.env.ZAMIL_IMPORT_RUNNER_ROW_LIMIT || 100) || 100));
const pollMs = Math.max(5000, Number(readArg("--poll-ms") || process.env.ZAMIL_IMPORT_RUNNER_POLL_MS || 30000) || 30000);
const maxChunksPerCycle = Math.max(1, Math.min(50, Number(process.env.ZAMIL_IMPORT_RUNNER_MAX_CHUNKS_PER_CYCLE || 10) || 10));
const claimTtlMinutes = Math.max(1, Number(process.env.ZAMIL_IMPORT_CLAIM_TTL_MINUTES || 10) || 10);
const syncChunkSize = Math.max(10, Math.min(200, Number(process.env.ZAMIL_SYNC_CHUNK_SIZE || 50) || 50));
const syncStaleMinutes = Math.max(2, Number(process.env.ZAMIL_SYNC_STALE_MINUTES || 8) || 8);
const maxSyncRows = Math.max(100, Number(process.env.ZAMIL_SYNC_MAX_ROWS || 10000) || 10000);
const fullFetchTimeoutMs = Math.max(1000, Math.min(210_000, Number(process.env.ZAMIL_FULL_FETCH_TIMEOUT_MS) || 210_000));
const zamilRequestTimeoutMs = Math.max(10_000, Math.min(300_000, Number(process.env.ZAMIL_REQUEST_TIMEOUT_MS || 60_000) || 60_000));
// First creation date covered by the windowed Full sweep; Production orders start on 2026-03-30.
const fullSweepStartDate = clean(process.env.ZAMIL_FULL_SWEEP_START_DATE || "2026-01-01", 10);
const fullSyncIntervalHours = Math.max(1, Number(process.env.ZAMIL_FULL_SYNC_INTERVAL_HOURS || 24) || 24);
const smartCreatedLookbackDays = Math.max(1, Math.min(7, Number(process.env.ZAMIL_SMART_CREATED_LOOKBACK_DAYS || 2) || 2));
const smartTaskWindowDays = Math.max(1, Math.min(30, Number(process.env.ZAMIL_SMART_TASK_WINDOW_DAYS || 14) || 14));
const smartReconcilePastDays = Math.max(0, Math.min(7, Number(process.env.ZAMIL_SMART_RECONCILE_PAST_DAYS || 1) || 1));
const smartReconcileLimit = Math.max(1, Math.min(1000, Number(process.env.ZAMIL_SMART_RECONCILE_LIMIT || 500) || 500));
const smartReconcileConcurrency = Math.max(1, Math.min(10, Number(process.env.ZAMIL_SMART_RECONCILE_CONCURRENCY || 5) || 5));
const syncTimeZone = clean(process.env.ZAMIL_SYNC_TIME_ZONE || "Asia/Riyadh", 80);
const zamilBaseUrl = clean(process.env.ZAMIL_API_BASE_URL || "https://api.zamilac.com/api", 500).replace(/\/+$/, "");
const tarkeebApiOrigin = clean(process.env.TARKEEB_API_ORIGIN || "https://api.trkeebpro.app", 500).replace(/\/+$/, "");
const vpsAutomationToken = clean(process.env.VPS_AUTOMATION_TOKEN || "", 5000);
let cachedZamilAuth = null;
let lastVpsAutomationAttemptAt = 0;

const connectionString = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL or SUPABASE_DB_URL is required");
}
assertRunnerProviderIsolation({ connectionString, stagingRef: process.env.STAGING_SUPABASE_REF, baseUrl: zamilBaseUrl, apiOrigin: process.env.TARKEEB_API_ORIGIN || "" });

const sql = postgres(connectionString, {
  max: 3,
  idle_timeout: 20,
  connect_timeout: 20,
});

const upsertOrder=createZamilOrderWriter(sql);
const processClaimedChunk=createZamilBatchProcessor({sql,normalizeOrder,upsertOrder,rowLimit,dryRun});
let captureSupported;

async function beginSourceCapture(ttlSeconds) {
  if (captureSupported === undefined) {
    const [capability] = await sql`select to_regprocedure('public.begin_zamil_capture(integer)') is not null as supported`;
    captureSupported = capability.supported;
  }
  if (!captureSupported) return null;
  const [capture] = await sql`select public.begin_zamil_capture(${ttlSeconds}::integer) as id`;
  return capture.id;
}

async function abortSourceCapture(captureId) {
  if (captureId) await sql`select public.abort_zamil_capture(${captureId}::bigint)`;
}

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
  return normalizeZamilOperationalStatus(value);
}

function normalizeOrder(raw = {}) {
  const importMeta = raw.importMeta || {};
  const soId = normalizeSoId(raw.soId || importMeta.soId || raw.externalOrderId || "");
  const woId = clean(raw.woId || importMeta.woId || raw.externalWorkOrderId || raw.requestNumber || "", 120);
  const requestNumber = woId || soId;
  const zamilStatus = clean(importMeta.zamilStatus || raw.zamilStatus || raw.externalStatus || raw.importStatus || raw.status || "", 120);
  const status = normalizeStatus(zamilStatus || raw.status);
  const taskDate = resolveZamilSourceTaskDate(raw);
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
  const notes = clean(raw.notes || buildNotes(raw, soId, woId, zamilStatus), 8000)
    .split('\n').filter(line=>taskDate||!/^Task date\s*:/i.test(line)).join('\n');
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
    zamilHistory: raw.zamilHistory || {},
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

async function resolveZamilSettings(signal) {
  signal?.throwIfAborted();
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

  const { body } = await fetchZamilJson(`${zamilBaseUrl}/installation-teams/login`, {
    method: "POST",
    signal,
    headers: {
      accept: "application/json, text/plain, */*",
      "content-type": "Application/json",
      "locale-code": "en",
      os: "installation_team_ui",
      "client-id": "",
      "x-auth-public": directAuthPublic,
    },
    body: JSON.stringify({ email, password }),
  }, { timeoutMs: zamilRequestTimeoutMs });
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
  // Only a login this runner made can be dropped; a configured ZAMIL_BEARER_TOKEN cannot be renewed here.
  return requestWithFreshLogin(() => requestZamilOnce(requestPath, options), () => {
    if (!cachedZamilAuth) return false;
    cachedZamilAuth = null;
    return true;
  });
}

async function requestZamilOnce(requestPath, options = {}) {
  const settings = await resolveZamilSettings(options.signal);
  const { body } = await fetchZamilJson(`${zamilBaseUrl}/${String(requestPath || "").replace(/^\/+/, "")}`, {
    method: options.method || "GET",
    signal: options.signal,
    headers: {
      accept: "application/json, text/plain, */*",
      "locale-code": "en",
      os: "installation_team_ui",
      authorization: `Bearer ${settings.bearerToken}`,
      "x-auth-public": settings.authPublic,
      ...(options.headers || {}),
    },
    body: options.body,
  }, { timeoutMs: zamilRequestTimeoutMs });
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
        and (${!fullFetch.runId} or coalesce(metadata_json->>'requestedMode', '') <> 'full')
      order by (coalesce(metadata_json->>'requestedMode', '') = 'full'), started_at asc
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
        and id <> ${fullFetch.runId}
        and (${!fullFetch.runId} or status <> 'queued' or coalesce(metadata_json->>'requestedMode', '') <> 'full')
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
      select
        max(started_at) filter (
          where trigger = 'automatic'
            and coalesce(metadata_json->>'syncMode', metadata_json->>'requestedMode', '') <> 'full'
        ) as latest_smart_at,
        max(started_at) filter (
          where coalesce(metadata_json->>'syncMode', metadata_json->>'requestedMode', '') = 'full'
        ) as latest_full_attempt_at,
        max(started_at) filter (
          where status = 'completed' and metadata_json->>'syncMode' = 'full'
            and (metadata_json->'sweep' is null or (metadata_json->'sweep'->>'final') = 'true')
        ) as latest_full_completed_at
      from sync_runs
      where source_id = 'zamil'
    `;
    const intervalMinutes = Math.max(15, Number(source.sync_interval_minutes || 30) || 30);
    const lastWindow = await readLastFullSweepWindow(tx);
    const mode = selectAutomaticZamilRun({
      fullSweepContinues: lastWindow?.status === "completed" && lastWindow.final !== true,
      nowMs: Date.now(),
      smartIntervalMinutes: intervalMinutes,
      latestSmartAt: latest[0]?.latest_smart_at,
      latestFullAttemptAt: latest[0]?.latest_full_attempt_at,
      latestFullCompletedAt: latest[0]?.latest_full_completed_at,
      fullSyncIntervalHours,
    });
    if (!mode || (mode === "full" && fullFetch.runId)) return null;

    const id = randomId("zamil");
    const metadata = { actor: { name: "VPS Runner", role: "system" }, requestedMode: mode };
    await tx`
      insert into sync_runs (
        id, source_id, trigger, status, started_at, message, metadata_json, created_at, updated_at
      ) values (
        ${id}, 'zamil', 'automatic', 'running', now(), 'بدأ VPS مزامنة زامل التلقائية.', ${sql.json(metadata)}, now(), now()
      )
    `;
    return { id, trigger: "automatic", status: "running", metadata_json: metadata };
  });
}

async function resolveSyncPlan(run = {}) {
  const requestedMode = clean(run.metadata_json?.syncMode || run.metadata_json?.requestedMode || "", 40);
  if (requestedMode === "smart" || requestedMode === "full") {
    return requestedMode === "full" ? buildFullSweepPlan() : buildSyncPlan(requestedMode);
  }
  const latestFull = await sql`
    select started_at
    from sync_runs
    where source_id = 'zamil'
      and status = 'completed'
      and coalesce(metadata_json->>'syncMode', '') = 'full'
      and (metadata_json->'sweep' is null or (metadata_json->'sweep'->>'final') = 'true')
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
  return mode === "full" ? buildFullSweepPlan() : buildSyncPlan(mode);
}

// The newest Full window run: its sweep id, window start, final flag and status.
async function readLastFullSweepWindow(db = sql) {
  const rows = await db`
    select status, metadata_json->'sweep' as sweep
    from sync_runs
    where source_id = 'zamil' and metadata_json->'sweep' is not null
    order by started_at desc
    limit 1
  `;
  const sweep = rows[0]?.sweep;
  if (!sweep) return null;
  return { sweepId: clean(sweep.id, 80), from: clean(sweep.from, 10), final: sweep.final === true, status: clean(rows[0].status, 20) };
}

// A Full audit is one monthly creation-date window per run. A window that fails or is superseded
// is retried; the audit counts as completed only when its final window completes.
async function buildFullSweepPlan() {
  const today = localIsoDate(syncTimeZone);
  const windows = buildZamilFullSweepWindows({ startDate: fullSweepStartDate, today });
  const step = nextZamilFullSweepStep({ windows, last: await readLastFullSweepWindow() });
  const sweep = {
    id: step.continueSweep ? step.sweepId : randomId("sweep"),
    index: step.index,
    count: step.count,
    from: step.window.from,
    to: step.window.to,
    final: step.final,
  };
  return {
    mode: "full",
    today,
    window: step.window,
    sweep,
    scopes: [{ name: "full_window", queryParams: { from: step.window.from, to: step.window.to } }],
    description: `مزامنة كاملة: نافذة ${step.index + 1} من ${step.count} (${step.window.from} إلى ${step.window.to})`,
  };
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
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("Zamil full export exceeded its fetch deadline.")), fullFetchTimeoutMs);
    let preview;
    try {
      preview = await engine.fetchPreview(process.env, {
        scope: plan.window ? "full_window" : "full",
        queryParams: plan.window ? { from: plan.window.from, to: plan.window.to } : undefined,
        maxRows: maxSyncRows,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    return {
      preview,
      orders: Array.isArray(preview.orders) ? preview.orders : [],
      fetchedCount: Number(preview?.summary?.totalRows || preview?.orders?.length || 0),
      scopeStats: [{ scope: plan.window ? "full_window" : "full", window: plan.window || null, fetched: Number(preview?.summary?.totalRows || preview?.orders?.length || 0), selected: Number(preview?.orders?.length || 0) }],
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

async function createImportJobFromZamil(run, plan, prepared) {
  const activeJob = await latestActiveImportJob();
  if (activeJob) {
    await abortSourceCapture(run.captureId);
    const message = `مهمة زامل الحالية قيد المعالجة (${Number(activeJob.processed_rows || 0)} من ${Number(activeJob.total_rows || 0)}).`;
    await sql`
      update sync_runs
      set status = 'skipped',
          import_job_id = ${activeJob.id},
          finished_at = now(),
          skipped_count = 1,
          message = ${message},
          metadata_json = coalesce(metadata_json, '{}'::jsonb) || ${sql.json({ importJobId: activeJob.id, totalRows: Number(activeJob.total_rows || 0), processed: Number(activeJob.processed_rows || 0) })}::jsonb,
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

  let captureId = run.captureId ?? null;
  try {
    await sql`
      update sync_runs
      set message = ${`بدأ VPS تنفيذ ${plan.description}.`},
          metadata_json = coalesce(metadata_json, '{}'::jsonb) || ${sql.json({ syncMode: plan.mode, ...(plan.sweep ? { sweep: plan.sweep } : {}), plan: { today: plan.today, createdFrom: plan.createdFrom || null, taskTo: plan.taskTo || null } })}::jsonb,
          updated_at = now()
      where id = ${run.id}
    `;
    if (!prepared) captureId = await beginSourceCapture(3600);
    const fetched = prepared ? prepared.value : await fetchZamilOrdersForPlan(plan);
    const preview = fetched.preview;
    const rawOrders = Array.isArray(fetched.orders) ? fetched.orders : [];
    const totalRows = Number(fetched.fetchedCount || preview?.summary?.totalRows || rawOrders.length || 0);
    if (totalRows > maxSyncRows) {
      throw new Error(`Zamil sync returned ${totalRows} rows, above max ${maxSyncRows}.`);
    }
    const sourceOrders = rawOrders.map(applyZamilImportSource);
    const orders = captureId
      ? sourceOrders.map(order => ({ ...order, __zamilCaptureId: String(captureId) }))
      : sourceOrders;
    if (!orders.length && plan.mode === "full" && plan.window) {
      await abortSourceCapture(captureId);
      captureId = null;
      await sql`
        update sync_runs
        set status = 'completed', finished_at = now(), fetched_count = ${totalRows}, valid_count = 0,
            message = ${`لا توجد طلبات زامل في ${plan.description}.`},
            metadata_json = coalesce(metadata_json, '{}'::jsonb) || ${sql.json({ totalRows, validOrders: 0, syncMode: "full", sweep: plan.sweep, scopeStats: fetched.scopeStats })}::jsonb,
            updated_at = now()
        where id = ${run.id} and status = 'running'
      `;
      return null;
    }
    if (!orders.length && plan.mode === "full") {
      throw new Error("No Zamil orders were found to sync.");
    }
    const distribution = summarizeSmartDistribution(orders);

    const jobId = randomId("import");
    const fileName = `zamil-source-sync-${plan.mode}-${new Date().toISOString()}.json`;
    const committedJobId = await sql.begin(async (tx) => {
      const [current] = await tx`select status from sync_runs where id = ${run.id} for update`;
      if (current?.status !== "running") return;
      if (captureId) {
        await tx`select public.seal_zamil_capture(${captureId}::bigint, ${sql.json(sourceOrders.map(normalizeOrder))}::jsonb)`;
      }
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
            message = ${plan.mode === "smart" ? `أنشأ VPS مهمة مزامنة زامل ذكية بعدد ${orders.length} طلب من ${totalRows} سجل مفحوص.` : `أنشأ VPS مهمة مزامنة زامل كاملة بعدد ${orders.length} طلب${plan.sweep ? ` (${plan.description})` : ""}.`},
            metadata_json = coalesce(metadata_json, '{}'::jsonb) || ${sql.json({
              importJobId: jobId,
              totalRows,
              validOrders: orders.length,
              trigger: run.trigger || "automatic",
              syncMode: plan.mode,
              ...(plan.sweep ? { sweep: plan.sweep } : {}),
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
      return jobId;
    });
    if (!committedJobId) await abortSourceCapture(captureId);
    else console.log(`Created ${plan.mode} Zamil import job ${jobId} with ${orders.length} rows from ${totalRows} fetched rows.`);
    return committedJobId || null;
  } catch (error) {
    await abortSourceCapture(captureId);
    const message = clean(error?.message || error || "Zamil sync failed.", 500);
    console.error("Zamil sync run failed", { runId: run.id, message });
    await sql`
      update sync_runs
      set status = 'failed',
          finished_at = now(),
          failed_count = 1,
          message = ${message},
          metadata_json = coalesce(metadata_json, '{}'::jsonb) || ${sql.json({ error: message, trigger: run.trigger || "automatic" })}::jsonb,
          updated_at = now()
      where id = ${run.id} and status = 'running'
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
  if (await latestActiveImportJob()) return false;
  const queued = await claimQueuedSyncRun();
  const run = queued || await maybeCreateAutomaticSyncRun();
  if (run) {
    const plan = await resolveSyncPlan(run);
    if (plan.mode === "full" && !once) {
      await sql`
        update sync_runs
        set metadata_json = coalesce(metadata_json, '{}'::jsonb)
              || ${sql.json({ syncMode: "full", phase: "background_fetch", ...(plan.sweep ? { sweep: plan.sweep } : {}) })}::jsonb,
            message = ${plan.sweep ? `بدأ جلب زامل الكامل في الخلفية: ${plan.description}.` : "بدأ جلب زامل الكامل في الخلفية."}, updated_at = now()
        where id = ${run.id} and status = 'running'
      `;
      try {
        const captureId = await beginSourceCapture(240);
        fullFetch.start({ ...run, captureId }, plan, fetchZamilOrdersForPlan);
      } catch (error) {
        await sql`update sync_runs set status = 'failed', failed_count = 1, finished_at = now(),
          updated_at = now(), message = ${clean(error?.message || "Zamil capture failed.", 500)}
          where id = ${run.id} and status = 'running'`;
      }
    } else {
      if (plan.mode === "smart") await abortSourceCapture(fullFetch.supersede()?.captureId);
      await createImportJobFromZamil(run, plan);
    }
    return true;
  }
  const prepared = fullFetch.takeReady();
  if (!prepared) return false;
  if (prepared.superseded || prepared.result.error) {
    if (!prepared.superseded) await abortSourceCapture(prepared.run.captureId);
    const message = prepared.superseded
      ? "تم تجاوز نتيجة جلب زامل الكامل بعد بدء مزامنة ذكية أحدث."
      : clean(prepared.result.error?.message || "Zamil full fetch failed.", 500);
    await sql`
      update sync_runs
      set status = ${prepared.superseded ? "skipped" : "failed"},
          failed_count = ${prepared.superseded ? 0 : 1},
          skipped_count = ${prepared.superseded ? 1 : 0},
          finished_at = now(), updated_at = now(), message = ${message}
      where id = ${prepared.run.id} and status = 'running'
    `;
    return false;
  }
  await createImportJobFromZamil(prepared.run, prepared.plan, prepared.result);
  return true;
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

    const claimed = await tx`
      update import_job_chunks
      set processing_at = now(),
          attempt_count = coalesce(attempt_count, 0) + 1,
          processed_at = null,
          last_error = ''
      where job_id = ${chunk.job_id}
        and chunk_index = ${chunk.chunk_index}
      returning *
    `;
    await tx`
      update import_jobs
      set status = 'processing',
          started_at = coalesce(started_at, now()),
          last_error = '',
          updated_at = now()
      where id = ${job.id}
    `;
    return { job, chunk: claimed[0] };
  });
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
  try {
    for (let index = 0; index < maxChunksPerCycle; index += 1) {
      const didWork = await processOneChunk();
      if (!didWork) break;
      processed += 1;
    }
  } catch (error) {
    // One failed cycle (a database or Zamil blip) used to end the process; the restart then lost
    // the Zamil login and any full export running in the background. The next cycle retries.
    if (once) throw error;
    console.error(`Zamil runner cycle failed: ${clean(error?.message || error, 500)}`);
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
