function clean(value) {
  return String(value ?? "").trim();
}

function normalizeDate(value) {
  if (!value) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return clean(value).slice(0, 10);
}

// Source-created dates and fallback clock dates describe intake, not an appointment.
export function resolveZamilSourceTaskDate(raw = {}) {
  const basis = clean(raw.importMeta?.taskDateBasis || raw.taskDateBasis).toLowerCase();
  if (["created", "fallback", "unknown"].includes(basis)) return "";
  const date = normalizeDate(raw.preferredDate || raw.taskDate || raw.installationDate || raw.pickupDate || raw.deliveryDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : "";
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalJson(value[key])]),
    );
  }
  return value ?? null;
}

// The Staging runner may only reach its loopback fixture. A database connection
// to the Staging project with any other provider host stops before the first cycle.
export function assertRunnerProviderIsolation({ connectionString = "", stagingRef = "", baseUrl = "", apiOrigin } = {}) {
  if (!String(stagingRef).trim() && !String(connectionString).includes("vujcasxqmzltfmstijwu")) return;
  let url = null;
  try {
    url = new URL(String(baseUrl));
  } catch {
    url = null;
  }
  if (!url || url.protocol !== "http:" || url.username || url.password || !["127.0.0.1", "localhost"].includes(url.hostname)) {
    throw new Error("The Staging runner requires a loopback Zamil fixture.");
  }
  // The runner's default API origin is Production, so a Staging runner must name its own.
  if (apiOrigin !== undefined && String(apiOrigin).replace(/\/+$/, "") !== "https://api-staging.trkeebpro.app") {
    throw new Error("The Staging runner must report to the Staging API.");
  }
}

export function resolveZamilSyncMode({
  requestedMode = "",
  trigger = "automatic",
  latestFullStartedAt = "",
  nowMs = Date.now(),
  fullSyncIntervalHours = 24,
} = {}) {
  const requested = clean(requestedMode).toLowerCase();
  if (requested === "smart" || requested === "full") return requested;

  // An operator refresh is intentionally bounded. A full source audit must be
  // explicitly requested so the ordinary button cannot rewrite every order.
  if (clean(trigger).toLowerCase() === "manual") return "smart";

  const latestFullMs = Date.parse(latestFullStartedAt || "");
  if (!Number.isFinite(latestFullMs)) return "full";
  // An active full audit blocks smart syncs, so it belongs in the quiet window. The elapsed floor
  // stops it repeating within one night; twice the interval catches up after a missed night.
  const hourMs = 60 * 60 * 1000;
  const elapsedMs = Number(nowMs) - latestFullMs;
  const intervalMs = Math.max(1, Number(fullSyncIntervalHours) || 24) * hourMs;
  if (elapsedMs >= 2 * intervalMs) return "full";
  return isZamilQuietHour(nowMs) && elapsedMs >= Math.min(12 * hourMs, intervalMs) ? "full" : "smart";
}

// Minutes between the windows of one Full sweep. Each window is a short export, so the sweep
// finishes in well under an hour instead of one export that outgrew its deadline.
export const ZAMIL_FULL_SWEEP_WINDOW_GAP_MINUTES = 2;

export function selectAutomaticZamilRun({
  nowMs, smartIntervalMinutes, latestSmartAt, latestFullAttemptAt,
  latestFullCompletedAt, fullSyncIntervalHours, fullSweepContinues = false,
}) {
  const minutes = 60_000;
  const smartAge = nowMs - Date.parse(latestSmartAt || "");
  if (!Number.isFinite(smartAge) || smartAge >= smartIntervalMinutes * minutes) return "smart";

  const fullAttemptAge = nowMs - Date.parse(latestFullAttemptAt || "");
  // The previous window of a sweep completed: take the next one soon, at any hour.
  if (fullSweepContinues === true) {
    return !Number.isFinite(fullAttemptAge) || fullAttemptAge >= ZAMIL_FULL_SWEEP_WINDOW_GAP_MINUTES * minutes ? "full" : null;
  }
  if (fullAttemptAge < 60 * minutes) return null;

  return resolveZamilSyncMode({
    nowMs,
    latestFullStartedAt: latestFullCompletedAt,
    fullSyncIntervalHours,
  }) === "full" ? "full" : null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validIsoDate(value) {
  const text = clean(value);
  if (!ISO_DATE.test(text)) return "";
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text ? text : "";
}

function firstOfNextMonth(isoDate) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
}

// The Full audit as monthly windows of Zamil's creation date. Each window ends on the first day
// of the next month, so the Zamil date filter cannot drop the last day whether it treats "to" as
// inclusive or not; an order seen in two windows is simply captured twice.
export function buildZamilFullSweepWindows({ startDate, today } = {}) {
  const start = validIsoDate(startDate);
  const end = validIsoDate(today);
  if (!start || !end || start > end) throw new Error("ZAMIL_FULL_SWEEP_DATES_INVALID");
  const windows = [];
  let from = start;
  while (from < end || windows.length === 0) {
    const next = firstOfNextMonth(from);
    windows.push({ from, to: next < end ? next : end });
    from = next;
  }
  return windows;
}

// Picks the window for the next Full run from the newest Full window run (`last`), which carries
// the sweep id, its window start, whether it was the final window, and its status.
export function nextZamilFullSweepStep({ windows = [], last = null } = {}) {
  if (!windows.length) throw new Error("ZAMIL_FULL_SWEEP_WINDOWS_EMPTY");
  const at = (index, extra) => ({ ...extra, window: windows[index], index, count: windows.length, final: index === windows.length - 1 });
  const sweepId = clean(last?.sweepId);
  const lastFrom = validIsoDate(last?.from);
  if (!sweepId || !lastFrom || (last.status === "completed" && last.final === true)) {
    return at(0, { continueSweep: false });
  }
  if (last.status === "completed") {
    const index = windows.findIndex((window) => window.from > lastFrom);
    return index < 0 ? at(0, { continueSweep: false }) : at(index, { continueSweep: true, sweepId });
  }
  // A failed or skipped window is retried; if its month no longer exists, restart the sweep.
  const index = windows.findIndex((window) => window.from === lastFrom);
  return index < 0 ? at(0, { continueSweep: false }) : at(index, { continueSweep: true, sweepId });
}

const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const QUIET_FROM_HOUR = 1;
const QUIET_TO_HOUR = 5;

export function isZamilQuietHour(nowMs = Date.now()) {
  const hour = new Date(Number(nowMs) + RIYADH_OFFSET_MS).getUTCHours();
  return hour >= QUIET_FROM_HOUR && hour < QUIET_TO_HOUR;
}

export function sourceOrderChanged(existing = {}, incoming = {}) {
  const current = {
    customerName: clean(existing.customer_name),
    phone: clean(existing.phone),
    secondaryPhone: clean(existing.secondary_phone),
    whatsappPhone: clean(existing.whatsapp_phone),
    district: clean(existing.district),
    city: clean(existing.city),
    address: clean(existing.address),
    addressText: clean(existing.address_text),
    landmark: clean(existing.landmark),
    mapLink: clean(existing.map_link),
    acType: clean(existing.ac_type),
    workType: clean(existing.work_type),
    acCount: Number(existing.ac_count || 0),
    status: clean(existing.status),
    priority: clean(existing.priority),
    deliveryType: clean(existing.delivery_type),
    preferredDate: normalizeDate(existing.preferred_date),
    preferredTime: clean(existing.preferred_time),
    scheduledDate: normalizeDate(existing.scheduled_date),
    scheduledTime: clean(existing.scheduled_time),
    source: clean(existing.source),
    notes: clean(existing.notes),
    serviceItems: canonicalJson(existing.service_items_json || []),
    providerId: clean(existing.provider_id),
    importSource: clean(existing.import_source),
    externalOrderId: clean(existing.external_order_id),
    externalWorkOrderId: clean(existing.external_work_order_id),
    zamilStatus: clean(existing.zamil_status),
  };
  const next = {
    customerName: clean(incoming.customerName),
    phone: clean(incoming.phone),
    secondaryPhone: clean(incoming.secondaryPhone),
    whatsappPhone: clean(incoming.whatsappPhone),
    district: clean(incoming.district),
    city: clean(incoming.city),
    address: clean(incoming.address),
    addressText: clean(incoming.addressText),
    landmark: clean(incoming.landmark),
    mapLink: clean(incoming.mapLink),
    acType: clean(incoming.acType),
    workType: clean(incoming.workType),
    acCount: Number(incoming.acCount || 0),
    status: clean(incoming.status),
    priority: clean(incoming.priority),
    deliveryType: clean(incoming.deliveryType),
    preferredDate: normalizeDate(incoming.preferredDate),
    preferredTime: clean(incoming.preferredTime),
    scheduledDate: normalizeDate(incoming.scheduledDate),
    scheduledTime: clean(incoming.scheduledTime),
    source: clean(incoming.source),
    notes: clean(incoming.notes),
    serviceItems: canonicalJson(incoming.serviceItems || []),
    providerId: clean(incoming.providerId),
    importSource: clean(incoming.importSource),
    externalOrderId: clean(incoming.externalOrderId),
    externalWorkOrderId: clean(incoming.externalWorkOrderId),
    zamilStatus: clean(incoming.zamilStatus),
  };
  return JSON.stringify(current) !== JSON.stringify(next);
}

// syncedAt moves on every fetch, so it alone is not a change worth a guarded write.
export function zamilHistorySnapshotChanged(existing={},next={}) {
  const facts=({syncedAt:_syncedAt,...rest}={})=>canonicalJson(rest);
  return JSON.stringify(facts(existing||{}))!==JSON.stringify(facts(next||{}));
}

const ACTIVE_WINDOW_DAYS_AFTER_CLOSE=30;

// Every full audit visits ~10k long-closed orders. Writing them takes the service_orders lock that
// all order writes need, so past this window only a provider status change justifies a write.
export function zamilOrderInActiveWindow(existing={},nowMs=Date.now()) {
  if (!['completed','canceled'].includes(clean(existing.status))) return true;
  const closedAt=Date.parse(existing.completed_at||existing.canceled_at||existing.scheduled_date||'');
  return Number.isFinite(closedAt)&&nowMs-closedAt<=ACTIVE_WINDOW_DAYS_AFTER_CLOSE*86_400_000;
}

// Fills provider history once for long-closed orders, only while nobody is working. An interrupted
// night is harmless: filled rows become no-ops and the next night's audit continues from the rest.
export function zamilOldHistoryBackfillDue(existing={},nowMs=Date.now()) {
  return !zamilOrderInActiveWindow(existing,nowMs) && isZamilQuietHour(nowMs) && existing.zamil_history_json?.version!==1;
}

// A source snapshot may propose a schedule, but cannot silently undo local planning or reopen a terminal order.
// Owner decision 2026-11-12: for Zamil orders the authoritative appointment is Zamil's own
// date, not the date stored in RentIT. An assignment or coordination note never keeps an
// old local date: the new Zamil date is applied and the change is recorded for assignment
// and capacity review (SOURCE_SCHEDULE_CHANGED). Closed orders are never re-dated or reopened;
// a differing Zamil date on them is only recorded (SOURCE_SCHEDULE_DIFFERS).
export function reconcileZamilOperationalFields(existing={},incoming={}) {
  const next={...incoming};
  const terminal=['completed','canceled'].includes(clean(existing.status));
  const planned=Boolean(existing.technician_id || clean(existing.coordination_note));
  const currentDate=normalizeDate(existing.scheduled_date || existing.preferred_date);
  const sourceDate=normalizeDate(incoming.scheduledDate);
  const keepLocalSchedule=()=>{
    next.scheduledDate=currentDate;
    next.preferredDate=normalizeDate(existing.preferred_date)||currentDate;
    next.scheduledTime=clean(existing.scheduled_time)||incoming.scheduledTime;
    next.preferredTime=clean(existing.preferred_time)||incoming.preferredTime;
  };
  if (terminal) {
    if (currentDate) {
      if (sourceDate!==currentDate) next.sourceReview={code:'SOURCE_SCHEDULE_DIFFERS',proposedDate:sourceDate,localDate:currentDate};
      keepLocalSchedule();
    }
    next.status=existing.status;
    return next;
  }
  if (currentDate && (planned || !sourceDate)) {
    // No usable Zamil date: there is nothing authoritative to apply, keep the local plan.
    if (!sourceDate) {
      next.sourceReview={code:'SOURCE_SCHEDULE_DIFFERS',proposedDate:'',localDate:currentDate};
      keepLocalSchedule();
    } else if (sourceDate===currentDate) {
      // Same appointment: keep the locally coordinated time slot.
      keepLocalSchedule();
    } else {
      next.scheduledDate=sourceDate;
      next.preferredDate=normalizeDate(incoming.preferredDate)||sourceDate;
      next.sourceReview={
        code:'SOURCE_SCHEDULE_CHANGED',
        proposedDate:sourceDate,
        localDate:currentDate,
        assignmentReview:Boolean(existing.technician_id),
      };
    }
  }
  return next;
}

export function classifyZamilRowFailure(error) {
  const code=String(error?.code||'');
  const reason=String(error?.message||'');
  if(code==='55P03')return {retryable:true,code:'ASSIGNMENT_WRITE_BUSY'};
  if(reason==='ZAMIL_HISTORY_WORK_ORDER_MISMATCH') return {retryable:false,code:'SOURCE_WORK_ORDER_MISMATCH'};
  if (code==='PT409') {
    if(/^ZAMIL_SOURCE_ARCHIVE_/.test(reason))return {retryable:false,code:reason};
    if(reason==='ZAMIL_CLOSURE_IN_PROGRESS')return {retryable:true,code:reason};
    if (/^ZAMIL_CAPTURE_(REQUIRED|PAYLOAD_MISMATCH|IDENTITY_CHANGE|AMBIGUOUS_IDENTITY)$/.test(reason)) return {retryable:false,code:reason};
    if (/ASSIGNMENT_WRITE_BUSY|ASSIGNMENT_SNAPSHOT_STALE/.test(reason)) return {retryable:true,code:'ASSIGNMENT_WRITE_BUSY'};
    const known=reason.match(/INVALID_ASSIGNMENT_FACTS|ASSIGNMENT_POLICY_REQUIRES_REVIEW|MANAGER_OUTSIDE_POOL|MANAGER_INELIGIBLE|CAPACITY_INCOMPLETE|INVALID_MANAGER_LIMITS|DAILY_ORDER_LIMIT|DAILY_DEVICE_LIMIT/);
    if(known)return {retryable:false,code:known[0]};
  }
  if (/^(22|23)/.test(code))return {retryable:false,code:'SOURCE_ROW_INVALID'};
  return {retryable:true,code:'SOURCE_INFRASTRUCTURE_ERROR'};
}
