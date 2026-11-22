import { getDatabase } from "../db/index.js";

// "selected_city" was removed: no comparator implemented it, so stored values are dropped on read.
export const DEFAULT_ASSIGNMENT_PRIORITY_ORDER = Object.freeze([
  "area_availability",
  "smart_coverage",
  "remaining_capacity",
  "lowest_load",
  "technician_availability",
]);

export async function readFooterSettings(env, database = getDatabase(env)) {
  const row = await database.settings.getFooterSettingsRow();

  if (!row) {
    return getDefaultFooterSettings();
  }

  const settings = mapFooterSettings(row);
  return isLegacyFooterSettings(settings) ? getDefaultFooterSettings() : settings;
}

// Revision of the home/footer singleton for administrative editors (never part of the public payload).
export async function readContentSettingsRevision(env, kind, database = getDatabase(env)) {
  const row = kind === "home" ? await database.settings.getHomeSettingsRow() : await database.settings.getFooterSettingsRow();
  return row?.updated_at ? String(row.updated_at) : "";
}

export async function readHomeSettings(env, database = getDatabase(env)) {
  const row = await database.settings.getHomeSettingsRow();

  if (!row) {
    return getDefaultHomeSettings();
  }

  const defaults = getDefaultHomeSettings();
  const payload = parseHomeSettingsPayload(row.stats_json);
  const isModern = Number(payload.contentVersion || 0) >= 4;

  if (!isModern) {
    return defaults;
  }

  return {
    ...defaults,
    heroKicker: String(row.hero_kicker || defaults.heroKicker),
    heroTitle: String(row.hero_title || defaults.heroTitle),
    heroSubtitle: String(row.hero_subtitle || defaults.heroSubtitle),
    primaryButtonText: String(row.primary_button_text || defaults.primaryButtonText),
    primaryButtonUrl: String(row.primary_button_url || defaults.primaryButtonUrl),
    secondaryButtonText: String(row.secondary_button_text || defaults.secondaryButtonText),
    secondaryButtonUrl: String(row.secondary_button_url || defaults.secondaryButtonUrl),
    heroNote: String(payload.heroNote || defaults.heroNote),
    heroHighlights: normalizeStoredHomeStringList(payload.heroHighlights, defaults.heroHighlights),
    stats: normalizeStoredHomeStats(payload.stats, defaults.stats),
    aboutTitle: String(payload.aboutTitle || defaults.aboutTitle),
    aboutText: String(payload.aboutText || defaults.aboutText),
    servicesTitle: String(payload.servicesTitle || defaults.servicesTitle),
    services: normalizeStoredHomeStringList(payload.services, defaults.services),
    featuresTitle: String(payload.featuresTitle || defaults.featuresTitle),
    features: normalizeStoredHomeStringList(payload.features, defaults.features),
    galleryTitle: String(payload.galleryTitle || defaults.galleryTitle),
    galleryImages: normalizeStoredHomeGalleryImages(payload.galleryImages, defaults.galleryImages),
    testimonialsTitle: String(payload.testimonialsTitle || defaults.testimonialsTitle),
    testimonials: normalizeStoredHomeStringList(payload.testimonials, defaults.testimonials),
    contactTitle: String(payload.contactTitle || defaults.contactTitle),
    phone: String(payload.phone || defaults.phone),
    whatsappNumber: String(payload.whatsappNumber || payload.phone || defaults.whatsappNumber),
    coverageText: String(payload.coverageText || defaults.coverageText),
    hoursText: String(payload.hoursText || defaults.hoursText),
    contentVersion: 4,
  };
}

export function getDefaultAssignmentSettings() {
  return {
    enabled: false,
    executionMode: "manual",
    automationIntervalMinutes: 15,
    runOnNewOrders: true,
    mode: "excel_code",
    dateRange: "today_tomorrow",
    smartCoverageEnabled: true,
    respectAreaAvailability: true,
    respectTeamAvailability: true,
    respectDailyCapacity: true,
    allowOverCapacityFallback: false,
    reviewUncertainMatches: true,
    strictness: "balanced",
    priorityOrder: [...DEFAULT_ASSIGNMENT_PRIORITY_ORDER],
    lastAutomaticRunAt: "",
    lastAutomaticRunStatus: "never",
    lastAutomaticRunError: "",
    lastAutomaticRunSummary: null,
    updatedAt: "",
  };
}

export function normalizeAssignmentSettings(value = {}) {
  const defaults = getDefaultAssignmentSettings();
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const allowedModes = new Set(["excel_code", "excel_then_coverage", "coverage_only"]);
  const allowedExecutionModes = new Set(["manual", "vps_automatic"]);
  const allowedDateRanges = new Set(["today", "today_tomorrow", "custom"]);
  const allowedStrictness = new Set(["conservative", "balanced", "aggressive"]);
  const allowedRunStatuses = new Set(["never", "running", "success", "partial", "failed", "skipped"]);
  const allowedPriorities = new Set(defaults.priorityOrder);
  const requestedPriorityOrder = Array.isArray(source.priorityOrder)
    ? source.priorityOrder.map((item) => String(item || "").trim()).filter((item) => allowedPriorities.has(item))
    : defaults.priorityOrder;
  const priorityOrder = [
    ...requestedPriorityOrder,
    ...defaults.priorityOrder.filter((item) => !requestedPriorityOrder.includes(item)),
  ];

  return {
    ...defaults,
    enabled: Boolean(source.enabled),
    executionMode: allowedExecutionModes.has(String(source.executionMode || "").trim())
      ? String(source.executionMode).trim()
      : defaults.executionMode,
    automationIntervalMinutes: normalizeAutomationIntervalMinutes(source.automationIntervalMinutes),
    runOnNewOrders: source.runOnNewOrders === undefined ? defaults.runOnNewOrders : Boolean(source.runOnNewOrders),
    mode: allowedModes.has(String(source.mode || "").trim()) ? String(source.mode).trim() : defaults.mode,
    dateRange: allowedDateRanges.has(String(source.dateRange || "").trim()) ? String(source.dateRange).trim() : defaults.dateRange,
    smartCoverageEnabled: source.smartCoverageEnabled === undefined
      ? defaults.smartCoverageEnabled
      : Boolean(source.smartCoverageEnabled),
    respectAreaAvailability: source.respectAreaAvailability === undefined ? defaults.respectAreaAvailability : Boolean(source.respectAreaAvailability),
    respectTeamAvailability: source.respectTeamAvailability === undefined ? defaults.respectTeamAvailability : Boolean(source.respectTeamAvailability),
    respectDailyCapacity: source.respectDailyCapacity === undefined ? defaults.respectDailyCapacity : Boolean(source.respectDailyCapacity),
    allowOverCapacityFallback: Boolean(source.allowOverCapacityFallback),
    reviewUncertainMatches: source.reviewUncertainMatches === undefined ? defaults.reviewUncertainMatches : Boolean(source.reviewUncertainMatches),
    strictness: allowedStrictness.has(String(source.strictness || "").trim()) ? String(source.strictness).trim() : defaults.strictness,
    priorityOrder,
    lastAutomaticRunAt: String(source.lastAutomaticRunAt || ""),
    lastAutomaticRunStatus: allowedRunStatuses.has(String(source.lastAutomaticRunStatus || "").trim())
      ? String(source.lastAutomaticRunStatus).trim()
      : defaults.lastAutomaticRunStatus,
    lastAutomaticRunError: String(source.lastAutomaticRunError || "").slice(0, 500),
    lastAutomaticRunSummary: normalizeAutomaticRunSummary(source.lastAutomaticRunSummary),
    updatedAt: String(source.updatedAt || ""),
  };
}

export function getVpsAutomaticAssignmentDueState(settings = {}, now = new Date()) {
  const normalized = normalizeAssignmentSettings(settings);
  if (!normalized.enabled) {
    return { due: false, reason: "disabled", nextRunAt: "" };
  }
  if (normalized.executionMode !== "vps_automatic") {
    return { due: false, reason: "manual_mode", nextRunAt: "" };
  }

  const lastRunAtMs = Date.parse(normalized.lastAutomaticRunAt || "");
  if (!Number.isFinite(lastRunAtMs)) {
    return { due: true, reason: "first_run", nextRunAt: now.toISOString() };
  }

  if (normalized.lastAutomaticRunStatus === "running" && now.getTime() < lastRunAtMs + 10 * 60_000) {
    return { due: false, reason: "run_in_progress", nextRunAt: new Date(lastRunAtMs + 10 * 60_000).toISOString() };
  }

  const intervalMs = normalized.automationIntervalMinutes * 60_000;
  const nextRunAtMs = lastRunAtMs + intervalMs;
  return {
    due: now.getTime() >= nextRunAtMs,
    reason: now.getTime() >= nextRunAtMs ? "interval_elapsed" : "waiting_interval",
    nextRunAt: new Date(nextRunAtMs).toISOString(),
  };
}

export function buildVpsAutomaticAssignmentPageRequest(settings = {}) {
  const normalized = normalizeAssignmentSettings(settings);
  const summary = normalized.lastAutomaticRunSummary;
  const retryingFailedPage = normalized.lastAutomaticRunStatus === "failed" && summary?.retryPending === true;
  const continuingPartialPage = normalized.lastAutomaticRunStatus === "partial"
    && (summary?.hasMoreCandidates === true || summary?.failedCount > 0);
  if (!summary || (!retryingFailedPage && !continuingPartialPage)) {
    return {};
  }
  const afterOrderId = continuingPartialPage && summary.hasMoreCandidates === true
    ? summary.nextAfterOrderId
    : summary.afterOrderId;
  if (!Number.isSafeInteger(afterOrderId) || afterOrderId < 0) {
    return {};
  }
  return {
    afterOrderId,
    dateFrom: summary.dateFrom,
    dateTo: summary.dateTo,
    mode: summary.mode,
  };
}

export function buildVpsAutomaticAssignmentRunSummary(succeeded, result = {}, previousSummary = null) {
  if (succeeded) {
    return { ...result, retryPending: false };
  }
  const afterOrderId = Number(result?.afterOrderId);
  const dateFrom = String(result?.dateFrom || "").slice(0, 10);
  const dateTo = String(result?.dateTo || "").slice(0, 10);
  const mode = String(result?.mode || "").trim();
  if (
    !Number.isSafeInteger(afterOrderId)
    || afterOrderId < 0
    || !/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)
    || !/^\d{4}-\d{2}-\d{2}$/.test(dateTo)
    || !["excel_code", "excel_then_coverage", "coverage_only"].includes(mode)
  ) {
    return previousSummary;
  }
  return {
    ...result,
    afterOrderId,
    dateFrom,
    dateTo,
    mode,
    retryPending: true,
  };
}

export function getVpsAutomaticAssignmentRunOutcome(succeeded, result = {}) {
  if (!succeeded) {
    return { status: "failed", error: String(result?.message || "Automatic assignment failed") };
  }
  if (result?.hasMoreCandidates === true || Number(result?.failedCount || 0) > 0) {
    return {
      status: "partial",
      error: String(result?.errors?.[0]?.message || "More assignment candidates remain"),
    };
  }
  return { status: "success", error: "" };
}

export async function readAssignmentSettings(env, database = getDatabase(env)) {
  try {
    const row = await database.settings.getAssignmentSettingsRow();
    if (!row) {
      return getDefaultAssignmentSettings();
    }
    const parsed = parseJsonObject(row.settings_json);
    return normalizeAssignmentSettings({ ...parsed, updatedAt: row.updated_at || parsed.updatedAt || "" });
  } catch (error) {
    const message = String(error?.message || error || "").toLowerCase();
    if (message.includes("no such table") || message.includes("assignment_settings")) {
      return getDefaultAssignmentSettings();
    }
    throw error;
  }
}

// expectedUpdatedAt (optional) makes the write conditional on the row the editor loaded.
// Returns null when another session saved first; callers report that as a conflict.
export async function writeAssignmentSettings(env, settings = {}, database = getDatabase(env), { expectedUpdatedAt = "" } = {}) {
  const normalized = normalizeAssignmentSettings({
    ...settings,
    updatedAt: new Date().toISOString(),
  });
  const settingsJson = JSON.stringify(normalized);
  if (expectedUpdatedAt) {
    const row = await database.settings.updateAssignmentSettingsRowIfCurrent({ settingsJson, expectedUpdatedAt });
    if (!row) return null;
  } else {
    await database.settings.upsertAssignmentSettingsRow({ settingsJson });
  }
  return readAssignmentSettings(env, database);
}

function normalizeAutomationIntervalMinutes(value) {
  const parsed = Math.round(Number(value));
  if (!Number.isFinite(parsed)) {
    return 15;
  }
  return Math.max(5, Math.min(120, parsed));
}

function normalizeAutomaticRunSummary(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return {
    scannedCount: Math.max(0, Number(value.scannedCount || 0)),
    assignedCount: Math.max(0, Number(value.assignedCount || 0)),
    reviewCount: Math.max(0, Number(value.reviewCount || 0)),
    unassignedCount: Math.max(0, Number(value.unassignedCount || 0)),
    failedCount: Math.max(0, Number(value.failedCount || 0)),
    dateFrom: String(value.dateFrom || "").slice(0, 10),
    dateTo: String(value.dateTo || "").slice(0, 10),
    mode: ["excel_code", "excel_then_coverage", "coverage_only"].includes(String(value.mode || "").trim())
      ? String(value.mode).trim()
      : "excel_code",
    afterOrderId: Number.isSafeInteger(Number(value.afterOrderId)) && Number(value.afterOrderId) >= 0
      ? Number(value.afterOrderId)
      : 0,
    nextAfterOrderId: Number.isSafeInteger(Number(value.nextAfterOrderId)) && Number(value.nextAfterOrderId) > 0
      ? Number(value.nextAfterOrderId)
      : null,
    hasMoreCandidates: value.hasMoreCandidates === true,
    retryPending: value.retryPending === true,
  };
}

function mapFooterSettings(row) {
  return {
    aboutText: row.about_text,
    usefulLinks: parseJsonArray(row.useful_links_json),
    customerServiceLinks: parseJsonArray(row.customer_service_links_json),
    socialLinks: parseJsonArray(row.social_links_json),
    copyrightText: row.copyright_text,
  };
}

function getDefaultFooterSettings() {
  return {
    aboutText:
      "خدمة عملاء احترافية لتنظيم التواصل والمتابعة والتحكم في البرامج المربوطة بهدوء ووضوح.",
    usefulLinks: [
      { label: "Home", url: "/" },
      { label: "Login", url: "/login" },
    ],
    customerServiceLinks: [
      { label: "Support", url: "tel:0558232644" },
      { label: "WhatsApp", url: "https://wa.me/966558232644" },
      { label: "Call us", url: "tel:0558232644" },
    ],
    socialLinks: [{ platform: "whatsapp", url: "https://wa.me/966558232644" }],
    copyrightText: "© 2026 Professional Customer Care",
  };
}

function isLegacyFooterSettings(settings) {
  return /internal|داخلية|الداخلية/i.test(String(settings?.aboutText || ""));
}

export function getDefaultHomeSettings() {
  return {
    contentVersion: 4,
    heroKicker: "نظام إدارة العمليات والطلبات",
    heroTitle: "الوضوح لا يبطئ العمل. بل يمنحه اتجاهًا.",
    heroSubtitle: "نظام داخلي يحوّل كل طلب إلى خطوة مفهومة، ومسؤولية معروفة، وأثر يمكن الرجوع إليه.",
    heroNote:
      "نبني التقدم كأثرٍ متصل، لا كمهام متفرقة: نفهم، نقرر، ننفذ، ثم نتعلم.",
    primaryButtonText: "دخول النظام",
    primaryButtonUrl: "/signin",
    secondaryButtonText: "اكتشف المنهج",
    secondaryButtonUrl: "#method",
    heroHighlights: ["الوضوح قبل السرعة", "المسؤولية قبل الادعاء", "الأثر قبل الظهور"],
    stats: [
      { value: "وضوح", label: "نرى الواقع كما هو قبل اتخاذ القرار" },
      { value: "مسؤولية", label: "لكل خطوة صاحب ووقت ونتيجة" },
      { value: "أثر", label: "ما نتعلمه اليوم يحسّن عمل الغد" },
    ],
    aboutTitle: "فلسفة النظام",
    aboutText:
      "العمل الجيد لا يحتاج إلى ضجيج. يحتاج إلى حقيقة واضحة، وشخص يتحمل الخطوة التالية، وسجل يحفظ ما حدث دون مبالغة أو نسيان.",
    servicesTitle: "ما يحفظه النظام",
    services: [
      "سياق الطلب منذ لحظة وصوله",
      "المسؤول عن الخطوة التالية",
      "موعد التنفيذ ونوع المهمة الحقيقي",
      "التواصل بين الإدارة والفريق الميداني",
      "نتيجة التنفيذ وما يثبتها",
      "الدروس التي تجعل العملية القادمة أوضح",
    ],
    featuresTitle: "مبادئ لا شعارات",
    features: ["نفهم قبل أن نتحرك", "نسمّي المسؤولية بوضوح", "لا نخلط السرعة بالعجلة", "نوثّق كي نتعلم لا كي نراقب", "نتقدم باستمرار دون ادعاء الكمال"],
    galleryTitle: "تفاصيل من رحلة العمل",
    galleryImages: [],
    testimonialsTitle: "ما يبقى بعد كل مهمة",
    testimonials: ["القيمة ليست في كثرة ما ننجزه، بل في وضوح ما تغيّر بعد الإنجاز.", "النظام الجيد لا يستبدل الإنسان؛ يمنحه مساحة أهدأ لاتخاذ القرار."],
    contactTitle: "لسنا نبحث عن المزيد من العمل",
    phone: "0558232644",
    whatsappNumber: "0558232644",
    coverageText: "خدمة رقمية وتنظيم تشغيلي",
    hoursText: "متابعة مرنة حسب احتياج العمل",
  };
}

const LEGACY_HOME_GALLERY_IMAGE_URLS = new Set([
  "/home-gallery-1.jpg",
  "/home-gallery-2.png",
  "/home-gallery-2.webp",
  "/home-gallery-3.jpg",
]);

export function isLegacyHomeGalleryImageUrl(value) {
  return LEGACY_HOME_GALLERY_IMAGE_URLS.has(String(value || "").trim());
}

function parseHomeSettingsPayload(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value;
  }

  try {
    const parsed = value ? JSON.parse(value) : null;
    if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
      return {};
    }
    return parsed;
  } catch {
    return {};
  }
}

function parseJsonObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value;
  }

  try {
    const parsed = value ? JSON.parse(value) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeStoredHomeStringList(value, fallback = []) {
  const items = (Array.isArray(value) ? value : []).map((entry) => String(entry || "").trim()).filter(Boolean);
  return items.length ? items : fallback;
}

function normalizeStoredHomeStats(value, fallback = []) {
  const items = (Array.isArray(value) ? value : [])
    .map((entry) => ({
      value: String(entry?.value || "").trim(),
      label: String(entry?.label || "").trim(),
    }))
    .filter((entry) => entry.value && entry.label);
  return items.length ? items : fallback;
}

function normalizeStoredHomeGalleryImages(value) {
  return (Array.isArray(value) ? value : [])
    .map((entry) => ({
      title: String(entry?.title || "").trim(),
      caption: String(entry?.caption || "").trim(),
      imageUrl: String(entry?.imageUrl || "").trim(),
    }))
    .filter((entry) => entry.imageUrl && !LEGACY_HOME_GALLERY_IMAGE_URLS.has(entry.imageUrl));
}

function parseJsonArray(value) {
  if (Array.isArray(value)) {
    return value;
  }

  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
