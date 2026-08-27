import fs from "node:fs";
import process from "node:process";
import readXlsxFile from "../frontend/node_modules/read-excel-file/node/index.cjs";
import { buildSupabaseServiceHeaders } from "../edge-api/src/services/supabaseKeyTransport.js";

const EXCEL_FILE = "/run/media/kumeel/backup/rentit/installation-team-17604728383-work-orders - 2026-07-11T125332.274.xlsx";
const SUPABASE_URL = "https://ebpdlfweiojtqwrragzc.supabase.co";
const OPEN_STATUSES = new Set(["pending", "scheduled", "in_transit", "suspended", "rescheduled"]);
const BATCH_SIZE = 80;

const args = new Set(process.argv.slice(2));
const APPLY = args.has("--apply");

function loadDotEnv(path) {
  if (!fs.existsSync(path)) return {};
  const values = {};
  for (const line of fs.readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^['"]|['"]$/g, "");
    values[key] = value;
  }
  return values;
}

const localEnv = loadDotEnv(".env.local");
const edgeDevEnv = loadDotEnv("edge-api/.dev.vars");
const serviceKey =
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  edgeDevEnv.SUPABASE_SECRET_KEY ||
  edgeDevEnv.SUPABASE_SERVICE_ROLE_KEY ||
  localEnv.SUPABASE_SECRET_KEY ||
  localEnv.SUPABASE_SERVICE_ROLE_KEY;

if (!serviceKey) {
  console.error("Missing SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

function normalizeId(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const match = raw.match(/\d{6,}/);
  return match ? match[0] : raw.replace(/\D+/g, "");
}

function chunk(values, size = BATCH_SIZE) {
  const chunks = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

function postgrestIn(values) {
  return `(${values.map((value) => `"${String(value).replace(/"/g, '\\"')}"`).join(",")})`;
}

async function supabaseFetch(path, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    ...options,
    headers: {
      ...buildSupabaseServiceHeaders(serviceKey),
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Supabase ${response.status}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

function rowsFromWorkbook(result) {
  if (Array.isArray(result) && result.length === 1 && result[0]?.data && Array.isArray(result[0].data)) {
    return result[0].data;
  }
  return Array.isArray(result) ? result : [];
}

function indexHeader(header = []) {
  const map = new Map();
  header.forEach((name, index) => {
    map.set(String(name || "").trim().toLowerCase(), index);
  });
  return map;
}

function getCell(row, headers, name) {
  const index = headers.get(String(name).toLowerCase());
  return index === undefined ? "" : row[index];
}

async function readCompletedExcelOrders() {
  const workbook = await readXlsxFile(EXCEL_FILE, { getSheets: false });
  const rows = rowsFromWorkbook(workbook);
  const header = rows[0] || [];
  const headers = indexHeader(header);
  const completed = [];
  const completedBySo = new Map();
  const completedByWo = new Map();

  for (const row of rows.slice(1)) {
    const status = String(getCell(row, headers, "Status") || "").trim().toLowerCase();
    if (status !== "completed") continue;

    const soId = normalizeId(getCell(row, headers, "SO ID"));
    const woId = normalizeId(getCell(row, headers, "WO ID"));
    if (!soId && !woId) continue;

    const item = {
      soId,
      woId,
      customer: String(getCell(row, headers, "Customer") || "").trim(),
      city: String(getCell(row, headers, "Shipping City") || "").trim(),
      completedWithinSla: String(getCell(row, headers, "Completed within SLA") || "").trim(),
      completedExceedSla: String(getCell(row, headers, "Completed Exceed SLA") || "").trim(),
      installationDate: String(getCell(row, headers, "Installation date") || "").trim(),
    };
    completed.push(item);
    if (soId) completedBySo.set(soId, item);
    if (woId) completedByWo.set(woId, item);
  }

  return { completed, completedBySo, completedByWo };
}

async function queryCandidateOrders(completedBySo, completedByWo) {
  const matches = new Map();
  const soIds = [...completedBySo.keys()];
  const woIds = [...completedByWo.keys()];
  const select = [
    "id",
    "request_number",
    "external_order_id",
    "external_work_order_id",
    "customer_name",
    "status",
    "scheduled_date",
    "preferred_date",
    "completed_at",
    "zamil_status",
    "notes",
    "audit_log_json",
  ].join(",");

  for (const ids of chunk(soIds)) {
    const orFilter = `(request_number.in.${postgrestIn(ids)},external_order_id.in.${postgrestIn(ids)})`;
    const rows = await supabaseFetch(
      `/service_orders?select=${encodeURIComponent(select)}&or=${encodeURIComponent(orFilter)}`
    );
    for (const row of rows || []) matches.set(String(row.id), row);
  }

  for (const ids of chunk(woIds)) {
    const rows = await supabaseFetch(
      `/service_orders?select=${encodeURIComponent(select)}&external_work_order_id=in.${encodeURIComponent(postgrestIn(ids))}`
    );
    for (const row of rows || []) matches.set(String(row.id), row);
  }

  return [...matches.values()];
}

function resolveExcelMatch(order, completedBySo, completedByWo) {
  const soCandidates = [order.request_number, order.external_order_id].map(normalizeId).filter(Boolean);
  for (const value of soCandidates) {
    if (completedBySo.has(value)) return completedBySo.get(value);
  }
  const woId = normalizeId(order.external_work_order_id);
  return woId ? completedByWo.get(woId) : null;
}

function appendCleanupNote(notes, match) {
  const marker = "[cleanup:excel-completed-2026-07-11]";
  const current = String(notes || "");
  if (current.includes(marker)) return current;
  const reference = [match.soId ? `SO ${match.soId}` : "", match.woId ? `WO ${match.woId}` : ""].filter(Boolean).join(" / ");
  const line = `${marker} Marked completed from Zamil Excel cleanup (${reference}).`;
  return current ? `${current}\n${line}` : line;
}

function appendAuditLog(order, match) {
  let current = [];
  try {
    current = Array.isArray(order.audit_log_json) ? order.audit_log_json : JSON.parse(order.audit_log_json || "[]");
  } catch {
    current = [];
  }
  current.push({
    type: "cleanup",
    action: "mark_completed_from_zamil_excel",
    at: new Date().toISOString(),
    source: "installation-team-17604728383-work-orders - 2026-07-11T125332.274.xlsx",
    before: { status: order.status },
    after: { status: "completed" },
    reference: { soId: match.soId, woId: match.woId },
  });
  return current;
}

async function updateOrder(order, match) {
  const patch = {
    status: "completed",
    completed_at: order.completed_at || new Date().toISOString(),
    zamil_status: "Completed",
    notes: appendCleanupNote(order.notes, match),
    audit_log_json: appendAuditLog(order, match),
    updated_at: new Date().toISOString(),
  };

  return supabaseFetch(`/service_orders?id=eq.${encodeURIComponent(order.id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

const { completed, completedBySo, completedByWo } = await readCompletedExcelOrders();
const candidates = await queryCandidateOrders(completedBySo, completedByWo);
const staleOpen = candidates
  .map((order) => ({ order, match: resolveExcelMatch(order, completedBySo, completedByWo) }))
  .filter(({ order, match }) => match && OPEN_STATUSES.has(String(order.status || "").trim()));

const byStatus = staleOpen.reduce((acc, { order }) => {
  const key = String(order.status || "").trim() || "unknown";
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});

console.log(JSON.stringify({
  mode: APPLY ? "apply" : "dry-run",
  excelCompletedRows: completed.length,
  matchedSiteOrders: candidates.length,
  staleOpenToComplete: staleOpen.length,
  staleOpenByStatus: byStatus,
  sample: staleOpen.slice(0, 20).map(({ order, match }) => ({
    id: order.id,
    status: order.status,
    requestNumber: order.request_number,
    externalOrderId: order.external_order_id,
    externalWorkOrderId: order.external_work_order_id,
    customer: order.customer_name,
    excelSoId: match.soId,
    excelWoId: match.woId,
  })),
}, null, 2));

if (!APPLY) {
  console.log("Dry-run only. Re-run with --apply to update stale open orders to completed.");
  process.exit(0);
}

let updated = 0;
for (const entry of staleOpen) {
  await updateOrder(entry.order, entry.match);
  updated += 1;
}

console.log(JSON.stringify({ updated }, null, 2));
