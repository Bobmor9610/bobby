import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 4317;
const DEFAULT_WORK_ORDER_ID = "990000000001";
const DEFAULT_SALES_ORDER_ID = "990000000101";

export function localIsoDate(timeZone = "Asia/Riyadh", value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function addIsoDays(value, days) {
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return date.toISOString().slice(0, 10);
}

function dayFirst(value) {
  const [year, month, day] = String(value).split("-");
  return `${day}-${month}-${year} 09:00`;
}

export function normalizeFixtureStatus(value = "Scheduled") {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "completed") return "Completed";
  if (normalized === "cancelled" || normalized === "canceled") return "Cancelled";
  return "Scheduled";
}

export function buildSyntheticWorkOrder({ status = "Scheduled", today = localIsoDate() } = {}) {
  return {
    id: DEFAULT_WORK_ORDER_ID,
    salesOrder: { id: DEFAULT_SALES_ORDER_ID },
    selectedInstallationDate: today,
    createdAt: { format: dayFirst(addIsoDays(today, -3)) },
    statusText: normalizeFixtureStatus(status),
    hasInstallation: true,
    customer: {
      name: "Staging Synthetic Customer",
      phoneNumber: "0500000000",
    },
    shippingAddress: {
      name: "Staging Synthetic Customer",
      phoneNumber: "0500000000",
      city: { name: "Riyadh" },
      district: { name: "Staging Fixture" },
      address: "Synthetic fixture only, Riyadh",
    },
    items: [{
      quantity: 2,
      hasInstallation: true,
      installationFees: 1,
      product: {
        name: "Staging Split AC",
        category: { name: "split", type: "split" },
      },
    }],
  };
}

function statusKey(value = "") {
  return String(value || "")
    .trim()
    .replace(/[\s_-]+([a-z])/gi, (_, letter) => String(letter || "").toUpperCase())
    .replace(/^[A-Z]/, (letter) => letter.toLowerCase());
}

export function matchesSyntheticListQuery(order, searchParams) {
  const statuses = searchParams.getAll("statuses[]").map(statusKey);
  if (statuses.length && !statuses.includes(statusKey(order.statusText))) return false;

  const from = searchParams.get("from") || "";
  const to = searchParams.get("to") || "";
  if (from || to) {
    const createdDate = String(order.createdAt?.format || "")
      .replace(/^(\d{2})-(\d{2})-(\d{4}).*$/, "$3-$2-$1");
    if (from && createdDate < from) return false;
    if (to && createdDate > to) return false;
  }
  return true;
}

function readStatus(stateFile) {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    return normalizeFixtureStatus(parsed.status);
  } catch {
    return "Scheduled";
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

export function createFixtureServer({ stateFile, timeZone = "Asia/Riyadh" } = {}) {
  if (!stateFile) throw new Error("A fixture state file is required.");
  return http.createServer((request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const order = buildSyntheticWorkOrder({
      status: readStatus(stateFile),
      today: localIsoDate(timeZone),
    });

    if (request.method === "GET" && url.pathname === "/health") {
      return sendJson(response, 200, { ok: true, fixture: "zamil-staging", status: order.statusText });
    }
    if (request.method === "GET" && url.pathname === "/installation-teams/work-orders") {
      const records = matchesSyntheticListQuery(order, url.searchParams) ? [order] : [];
      return sendJson(response, 200, {
        records,
        paginationInfo: { totalRecords: records.length, numberOfPages: 1 },
      });
    }
    if (request.method === "GET" && url.pathname === `/installation-teams/work-orders/${DEFAULT_WORK_ORDER_ID}`) {
      return sendJson(response, 200, { workOrder: order });
    }
    return sendJson(response, 404, { message: "Fixture route not found" });
  });
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  if (process.env.ZAMIL_STAGING_FIXTURE_ENABLED !== "true") {
    throw new Error("ZAMIL_STAGING_FIXTURE_ENABLED=true is required.");
  }
  const host = process.env.ZAMIL_STAGING_FIXTURE_HOST || DEFAULT_HOST;
  if (host !== DEFAULT_HOST) throw new Error("The fixture server must bind to 127.0.0.1.");
  const port = Math.max(1024, Math.min(65535, Number(process.env.ZAMIL_STAGING_FIXTURE_PORT || DEFAULT_PORT)));
  const stateFile = process.env.ZAMIL_STAGING_FIXTURE_STATE || "/var/lib/tarkeeb-zamil-runner-staging/fixture-state.json";
  const server = createFixtureServer({ stateFile, timeZone: process.env.ZAMIL_SYNC_TIME_ZONE || "Asia/Riyadh" });
  server.listen(port, host, () => {
    console.log(JSON.stringify({ event: "zamil_staging_fixture_ready", host, port }));
  });
}
