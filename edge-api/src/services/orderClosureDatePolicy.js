// Closure date policy: an order may be closed on or after its scheduled date (Asia/Riyadh).
// For Zamil provider orders the provider record is the source of truth for that date.

export const ORDER_CLOSURE_TIME_ZONE = "Asia/Riyadh";

export const ORDER_CLOSURE_DATE_CODES = Object.freeze({
  missing: "ORDER_SCHEDULE_DATE_MISSING",
  notToday: "ORDER_SCHEDULE_DATE_NOT_TODAY",
});

export function getClosureTodayString(now = new Date(), timeZone = ORDER_CLOSURE_TIME_ZONE) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function normalizeClosureDate(value) {
  const text = String(value ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const parsed = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text ? "" : text;
}

export function isZamilProviderOrder(order = {}) {
  const policy = String(order.closure_policy || order.closurePolicy || "").trim();
  const provider = String(order.provider_id || order.providerId || "").trim().toLowerCase();
  return policy === "provider_otp" || provider === "zamil";
}

/**
 * Returns null when closing is allowed, otherwise a rejection payload
 * `{ status, body }` ready to be sent as JSON.
 */
export function evaluateOrderClosureDate({
  scheduledDate,
  today,
  providerSource = false,
  ownerOverride = false,
} = {}) {
  if (ownerOverride) return null;
  const date = normalizeClosureDate(scheduledDate);
  const currentDay = normalizeClosureDate(today) || getClosureTodayString();

  if (!date) {
    return {
      status: 409,
      body: {
        code: ORDER_CLOSURE_DATE_CODES.missing,
        message: providerSource
          ? "لا يمكن إغلاق الطلب لأنه بدون تاريخ جدولة في الزامل. الرجاء تحديث تاريخ الطلب في موقع الزامل أولاً."
          : "لا يمكن إغلاق الطلب لأنه بدون تاريخ جدولة. الرجاء تحديث تاريخ الطلب أولاً.",
        scheduledDate: "",
        today: currentDay,
        dateSource: providerSource ? "zamil" : "local",
      },
    };
  }

  // Past-due work remains closeable so technicians can clear a legitimate backlog
  // without changing the mobile client. Future work is still protected from early
  // completion, and missing/invalid dates are rejected above.
  if (date > currentDay) {
    return {
      status: 409,
      body: {
        code: ORDER_CLOSURE_DATE_CODES.notToday,
        message: providerSource
          ? `تاريخ الطلب في الزامل هو ${date} وهو بعد تاريخ اليوم ${currentDay}. لا يمكن إغلاق الطلب قبل موعده.`
          : `تاريخ الطلب هو ${date} وهو بعد تاريخ اليوم ${currentDay}. لا يمكن إغلاق الطلب قبل موعده.`,
        scheduledDate: date,
        today: currentDay,
        dateSource: providerSource ? "zamil" : "local",
      },
    };
  }

  return null;
}

// Zamil is the source of truth for schedule dates. A real Zamil date (not the source
// engine's "today" fallback) replaces the stored date on open orders during sync.
export function resolveZamilAuthoritativeScheduleDate(normalized = {}, currentStatus = "") {
  const fromZamil = [normalized.providerId, normalized.importSource, normalized.sourceChannel]
    .some((value) => String(value || "").trim().toLowerCase() === "zamil");
  const basis = String(normalized.sourceDateBasis || "").trim().toLowerCase();
  if (!fromZamil || !basis || basis === "fallback") return "";
  if (["completed", "canceled"].includes(String(currentStatus || "").trim())) return "";
  return normalizeClosureDate(normalized.preferredDate);
}
