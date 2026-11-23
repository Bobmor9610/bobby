const INCIDENT_PREFIX = "monitoring:incident:";
const COUNTER_PREFIX = "monitoring:counter:";
const LAST_PREFIX = "monitoring:last:";
const INCIDENT_TTL_SECONDS = 7 * 24 * 60 * 60;
const RECENT_INCIDENT_LIMIT = 25;

const MONITORED_CATEGORIES = [
  "http_5xx",
  "photo_upload_failed",
  "supabase_failed",
  "zamil_sync_failed",
  "whatsapp_failed",
  "push_failed",
  "login_failed",
  "rate_limit",
];

export function classifyMonitoringIncident(request, response, error = null) {
  const url = new URL(request.url);
  const path = url.pathname;
  const status = Number(response?.status || 0);
  // Handled failures carry a secret-free reason header (e.g. Zamil capture failures).
  const message = String(error?.message || response?.headers?.get?.("x-rentit-incident-detail") || "").slice(0, 300);

  if (status === 429) {
    return { category: "rate_limit", severity: "warning", message: "Rate limit triggered" };
  }
  if (["/api/auth/login", "/api/auth/browser/login", "/api/mobile/auth/login"].includes(path) && [401, 403].includes(status)) {
    return { category: "login_failed", severity: "warning", message: "Login failed" };
  }
  if (isPhotoUploadPath(path) && status >= 400) {
    return {
      category: "photo_upload_failed",
      severity: status >= 500 ? "critical" : "warning",
      message: message || `Photo upload failed with HTTP ${status}`,
    };
  }
  if (isWhatsAppPath(path) && status >= 400) {
    return {
      category: "whatsapp_failed",
      severity: status >= 500 ? "critical" : "warning",
      message: message || `WhatsApp request failed with HTTP ${status}`,
    };
  }
  if (isPushPath(path) && status >= 400) {
    return {
      category: "push_failed",
      severity: status >= 500 ? "critical" : "warning",
      message: message || `Push notification request failed with HTTP ${status}`,
    };
  }
  if (isZamilSyncPath(path) && status >= 400) {
    return {
      category: "zamil_sync_failed",
      severity: status >= 500 ? "critical" : "warning",
      message: message || `Zamil sync request failed with HTTP ${status}`,
    };
  }
  if (status >= 500) {
    return {
      category: looksLikeSupabaseError(message) ? "supabase_failed" : "http_5xx",
      severity: "critical",
      message: message || `API request failed with HTTP ${status}`,
    };
  }

  return null;
}

export async function recordMonitoringIncident(env, request, incident = {}) {
  const kv = getMonitoringKv(env);
  const counterNamespace = getMonitoringCounterNamespace(env);
  if (!kv?.put && !counterNamespace) {
    return;
  }

  const now = new Date();
  const event = {
    id: crypto.randomUUID(),
    requestId: String(request?.headers?.get("X-Request-ID") || "").slice(0, 100),
    cfRay: String(request?.headers?.get("CF-Ray") || "").slice(0, 100),
    category: normalizeCategory(incident.category),
    severity: normalizeSeverity(incident.severity),
    status: Number(incident.status || 0) || null,
    method: String(incident.method || request?.method || "").toUpperCase(),
    path: safePath(request?.url, incident.path),
    message: String(incident.message || "").slice(0, 500),
    durationMs: Math.max(0, Number(incident.durationMs || 0)) || 0,
    ip: String(request?.headers?.get("CF-Connecting-IP") || request?.headers?.get("X-Forwarded-For") || "")
      .split(",")[0]
      .trim()
      .slice(0, 80),
    userAgent: String(request?.headers?.get("User-Agent") || "").slice(0, 180),
    createdAt: now.toISOString(),
  };

  const day = event.createdAt.slice(0, 10);
  const writes = [];
  if (kv?.put) {
    writes.push(
      kv.put(`${INCIDENT_PREFIX}${event.createdAt}:${event.id}`, JSON.stringify(event), { expirationTtl: INCIDENT_TTL_SECONDS }),
      kv.put(`${LAST_PREFIX}${event.category}`, JSON.stringify(event), { expirationTtl: INCIDENT_TTL_SECONDS })
    );
  }
  if (counterNamespace) {
    writes.push(counterNamespace.getByName(`monitoring:${day}`).increment(event.category));
  }
  await Promise.all(writes);
}

export async function readMonitoringSummary(env) {
  const kv = getMonitoringKv(env);
  const counterNamespace = getMonitoringCounterNamespace(env);
  if (!kv?.get && !counterNamespace) {
    return {
      available: false,
      message: "Monitoring storage is not configured",
      checkedAt: new Date().toISOString(),
      countersToday: {},
      lastIncidents: {},
      recentIncidents: [],
    };
  }

  const today = new Date().toISOString().slice(0, 10);
  const countersToday = {};
  const lastIncidents = {};
  let durableCounts = {};
  let counterAvailable = false;
  if (counterNamespace) {
    try {
      durableCounts = await counterNamespace
        .getByName(`monitoring:${today}`)
        .readCounts(MONITORED_CATEGORIES);
      counterAvailable = true;
    } catch {
      counterAvailable = false;
    }
  }

  if (kv?.get) {
    await Promise.all(
      MONITORED_CATEGORIES.map(async (category) => {
        const legacyCount = Number(
          await kv.get(`${COUNTER_PREFIX}${today}:${category}`).catch(() => null) || 0
        );
        countersToday[category] = legacyCount + Number(durableCounts[category] || 0);
        const last = await kv.get(`${LAST_PREFIX}${category}`, { type: "json" }).catch(() => null);
        if (last) {
          lastIncidents[category] = last;
        }
      })
    );
  } else {
    for (const category of MONITORED_CATEGORIES) {
      countersToday[category] = Number(durableCounts[category] || 0);
    }
  }

  const recentIncidents = kv ? await readRecentIncidents(kv) : [];
  return {
    available: Boolean(kv?.get || counterAvailable),
    counterAvailable,
    counterSource: counterAvailable
      ? (kv?.get ? "durable_object_with_legacy_kv_baseline" : "durable_object")
      : (kv?.get ? "legacy_kv_baseline_only" : "unavailable"),
    ...(!counterAvailable ? { message: "Atomic monitoring counter is unavailable" } : {}),
    checkedAt: new Date().toISOString(),
    countersToday,
    lastIncidents,
    recentIncidents,
  };
}

async function readRecentIncidents(kv) {
  if (!kv?.list) {
    return [];
  }
  const listed = await kv.list({ prefix: INCIDENT_PREFIX, limit: RECENT_INCIDENT_LIMIT }).catch(() => null);
  const keys = (listed?.keys || [])
    .map((entry) => entry.name)
    .sort()
    .reverse()
    .slice(0, RECENT_INCIDENT_LIMIT);

  const rows = await Promise.all(keys.map((key) => kv.get(key, { type: "json" }).catch(() => null)));
  return rows.filter(Boolean);
}

function getMonitoringKv(env = {}) {
  return env.MONITORING_KV || env.LICENSE_KV || null;
}

function getMonitoringCounterNamespace(env = {}) {
  return env.MONITORING_COUNTER?.getByName ? env.MONITORING_COUNTER : null;
}

function normalizeCategory(category) {
  const normalized = String(category || "http_5xx").trim().toLowerCase();
  return MONITORED_CATEGORIES.includes(normalized) ? normalized : "http_5xx";
}

function normalizeSeverity(severity) {
  const normalized = String(severity || "").trim().toLowerCase();
  return ["info", "warning", "critical"].includes(normalized) ? normalized : "warning";
}

function safePath(url, fallback = "") {
  try {
    return new URL(url).pathname.slice(0, 200);
  } catch {
    return String(fallback || "").slice(0, 200);
  }
}

function isPhotoUploadPath(path) {
  return /^\/api\/operations\/orders\/[^/]+\/photos$/.test(path) ||
    /^\/api\/technician\/orders\/[^/]+\/photos$/.test(path) ||
    /^\/api\/technician\/work-orders\/[^/]+\/installation-photos$/.test(path);
}

function isWhatsAppPath(path) {
  return path.startsWith("/api/whatsapp/") || path.includes("/whatsapp-chat") || path === "/api/operations/whatsapp/send";
}

function isPushPath(path) {
  return path === "/api/notifications/push" || path === "/api/notifications/subscribe";
}

function isZamilSyncPath(path) {
  return path.includes("/order-sources/zamil") || path === "/api/technician/sync/process";
}

function looksLikeSupabaseError(message) {
  return /supabase|postgrest|postgres|database|relation|column|schema/i.test(message);
}
