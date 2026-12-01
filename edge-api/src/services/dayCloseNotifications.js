// Day-close reminder and general-manager summary (owner decision 2026-12-01, gap 8).
//
// - Reminder: from 21:30 Riyadh (until 22:00), when day D has no end-of-day snapshot, every
//   active operations manager gets one in-app notification (+ Web Push through the existing
//   notification outbox).
// - Summary: the system owner(s) get one summary per day, either when D is first closed or,
//   from 22:00 Riyadh, when D is still not closed.
//
// Exactly once per (kind, date): public.day_close_notifications is the claim. Only the call
// whose insert wins sends. A send that reaches nobody releases the claim so a later cron run
// retries. Nothing here may block or fail the day close: every entry point catches and logs.
// Behind DAY_CLOSE_NOTIFICATIONS_ENABLED ("true" to enable).
import { buildDayCloseReport, DAY_CLOSE_DEADLINE, riyadhToday } from "./dailyDayClose.js";

export const DAY_CLOSE_REMINDER_KIND = "day_close_reminder";
export const DAY_CLOSE_SUMMARY_KIND = "day_close_summary";
export const DAY_CLOSE_NOTIFICATION_KINDS = Object.freeze([DAY_CLOSE_REMINDER_KIND, DAY_CLOSE_SUMMARY_KIND]);
export const DAY_CLOSE_REMINDER_AT = "21:30";
export const DAY_CLOSE_SUMMARY_AT = DAY_CLOSE_DEADLINE;

const RIYADH_OFFSET_MS = 3 * 3_600_000;
const DATE_LINE_PREFIX = "تاريخ التشغيل: ";

const minutesOf = (clock) => {
  const [hours, minutes] = String(clock).split(":").map(Number);
  return hours * 60 + minutes;
};
const REMINDER_MINUTE = minutesOf(DAY_CLOSE_REMINDER_AT);
const SUMMARY_MINUTE = minutesOf(DAY_CLOSE_SUMMARY_AT);

const text = (value) => String(value ?? "").trim();
const count = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
};
const errorMessage = (error) => String(error?.message || error || "").slice(0, 300);

export function isDayCloseNotificationsEnabled(env = {}) {
  return text(env?.DAY_CLOSE_NOTIFICATIONS_ENABLED).toLowerCase() === "true";
}

// Riyadh is UTC+3 with no daylight saving time.
export function riyadhMinuteOfDay(nowMs) {
  const riyadh = new Date(Number(nowMs) + RIYADH_OFFSET_MS);
  return riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
}

function shiftDate(date, days) {
  const base = new Date(`${date}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

// The report page for D. Operations managers open their own workspace; anyone else (the
// system owner) opens the admin workspace.
export function dayCloseReportPath(role, operationalDate = "") {
  const base = text(role) === "operations_manager" ? "/operations-manager" : "/admin";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text(operationalDate)) ? text(operationalDate) : "";
  return `${base}/operations-date${date ? `?date=${date}` : ""}`;
}

// The push payload stored by the notification outbox carries title/body/kind only, so the
// date is read back from the body's fixed date line.
export function readDayCloseNotificationDate(body = "") {
  const match = String(body || "").match(/تاريخ التشغيل: (\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "";
}

export function buildDayCloseReminderMessage(operationalDate) {
  return {
    title: "تذكير: إغلاق اليوم",
    body: [
      "لم يُغلق تقرير نهاية اليوم بعد. الإغلاق بعد 22:00 يُحسب متأخراً.",
      `${DATE_LINE_PREFIX}${operationalDate}`,
    ].join("\n"),
  };
}

function closeLine(dayClose, operationalDate) {
  const status = dayClose?.status;
  if (status !== "on_time" && status !== "late") return "لم يُغلق اليوم.";
  const closedAt = dayClose.closedAtRiyadh || {};
  const time = closedAt.date && closedAt.date !== operationalDate ? `${closedAt.date} ${closedAt.time}` : text(closedAt.time);
  const closer = text(dayClose.closedBy?.name);
  const by = closer ? ` بواسطة ${closer}` : "";
  return status === "on_time"
    ? `أُغلق اليوم في الوقت (${time})${by}.`
    : `أُغلق اليوم متأخراً (${time})${by}.`;
}

export function summarizeDayCloseFacts(performanceReport) {
  if (!performanceReport || typeof performanceReport !== "object") return null;
  const workload = performanceReport.workload || {};
  const managers = Array.isArray(performanceReport.managerPerformance) ? performanceReport.managerPerformance : [];
  return {
    workloadTotal: count(workload.total),
    completed: count(workload.outcomes?.completed),
    carryForward: count(workload.carryForward),
    awaitingReason: count(workload.outcomes?.awaitingReason),
    // Below the "watch" threshold = labelled intervention_required by the scoring policy.
    managersBelowWatch: managers.filter((manager) => manager?.label === "intervention_required").length,
  };
}

export function buildDayCloseSummaryMessage({ operationalDate, dayClose, facts }) {
  const lines = [closeLine(dayClose, operationalDate)];
  if (facts) {
    lines.push(`حجم العمل: ${facts.workloadTotal} — المكتمل: ${facts.completed} — المرحّل: ${facts.carryForward} — بانتظار السبب: ${facts.awaitingReason}`);
    lines.push(`مديرو الفرق تحت حد المتابعة: ${facts.managersBelowWatch}`);
  } else {
    lines.push("تعذّر حساب أرقام اليوم؛ افتح التقرير للتفاصيل.");
  }
  lines.push(`${DATE_LINE_PREFIX}${operationalDate}`);
  return { title: "ملخص إغلاق اليوم", body: lines.join("\n") };
}

export function createDayCloseNotifications({
  getDatabase,
  readActiveUsersByRoles,
  createNotification,
  readPerformanceReport,
  now = () => Date.now(),
  logger = console,
} = {}) {
  function store(env) {
    const db = getDatabase(env);
    const notifications = db?.dayCloseNotifications;
    if (!notifications?.claim || !notifications?.complete || !notifications?.release || !notifications?.listForDate) {
      throw new Error("Day-close notification store is not supported by this database adapter");
    }
    return notifications;
  }

  async function readDayClose(env, operationalDate) {
    const listDayCloses = getDatabase(env)?.operations?.listDayClosesInRange;
    if (typeof listDayCloses !== "function") throw new Error("Day-close read is not supported by this database adapter");
    const closes = await listDayCloses({ fromDate: operationalDate, toDate: operationalDate });
    return buildDayCloseReport({ operationalDate, closes, today: riyadhToday(now()), days: 1 }).dayClose;
  }

  async function readOperationsManagers(env) {
    const rows = await readActiveUsersByRoles(env, ["operations_manager"]);
    const seen = new Set();
    return (rows || [])
      .filter((row) => text(row.targetRole) === "operations_manager" && Number(row.id) > 0)
      .filter((row) => !seen.has(Number(row.id)) && seen.add(Number(row.id)))
      .map((row) => ({ id: Number(row.id), targetRole: "operations_manager" }));
  }

  async function readSystemOwners(env) {
    const list = getDatabase(env)?.systemAuthority?.listActiveSystemOwners;
    if (typeof list !== "function") throw new Error("System owner read is not supported by this database adapter");
    const rows = await list();
    const seen = new Set();
    // Empty target role: the summary is visible in whichever workspace the owner has open.
    return (rows || [])
      .filter((row) => Number(row.id) > 0 && !seen.has(Number(row.id)) && seen.add(Number(row.id)))
      .map((row) => ({ id: Number(row.id), targetRole: "" }));
  }

  // Claims (kind, date), sends to every recipient, then records the outcome. Returns a result
  // object; throws only when the claim itself cannot be read or written.
  async function claimAndSend(env, { kind, operationalDate, triggerSource, readRecipients, buildMessage }) {
    const notifications = store(env);
    const claimed = await notifications.claim({ kind, operationalDate, triggerSource });
    if (!claimed) return { kind, sent: false, reason: "already_claimed" };

    let recipients = [];
    let message = null;
    try {
      recipients = await readRecipients(env);
      message = recipients.length ? await buildMessage(env) : null;
    } catch (error) {
      await notifications.release({ kind, operationalDate }).catch((releaseError) => {
        logger.error("day_close_notification_release_failed", { kind, operationalDate, error: errorMessage(releaseError) });
      });
      logger.error("day_close_notification_failed", { kind, operationalDate, stage: "prepare", error: errorMessage(error) });
      return { kind, sent: false, reason: "prepare_failed" };
    }

    let delivered = 0;
    for (const recipient of recipients) {
      try {
        await createNotification(env, recipient.id, message.title, message.body, kind, null, recipient.targetRole);
        delivered += 1;
      } catch (error) {
        logger.error("day_close_notification_failed", { kind, operationalDate, stage: "deliver", userId: recipient.id, error: errorMessage(error) });
      }
    }

    if (recipients.length && !delivered) {
      // Nobody was reached: give the claim back so the next cron run tries again.
      await notifications.release({ kind, operationalDate }).catch((releaseError) => {
        logger.error("day_close_notification_release_failed", { kind, operationalDate, error: errorMessage(releaseError) });
      });
      return { kind, sent: false, reason: "delivery_failed", recipientCount: recipients.length };
    }
    if (!recipients.length) {
      logger.warn("day_close_notification_no_recipients", { kind, operationalDate });
    }
    await notifications.complete({ kind, operationalDate, recipientCount: recipients.length, deliveredCount: delivered })
      .catch((error) => logger.error("day_close_notification_complete_failed", { kind, operationalDate, error: errorMessage(error) }));
    return { kind, sent: delivered > 0, recipientCount: recipients.length, deliveredCount: delivered };
  }

  async function readFacts(env, operationalDate, performanceReport) {
    if (performanceReport) return summarizeDayCloseFacts(performanceReport);
    try {
      return summarizeDayCloseFacts(await readPerformanceReport(env, operationalDate));
    } catch (error) {
      logger.error("day_close_summary_facts_unavailable", { operationalDate, error: errorMessage(error) });
      return null;
    }
  }

  function sendSummary(env, { operationalDate, triggerSource, dayClose, performanceReport = null }) {
    return claimAndSend(env, {
      kind: DAY_CLOSE_SUMMARY_KIND,
      operationalDate,
      triggerSource,
      readRecipients: readSystemOwners,
      buildMessage: async () => buildDayCloseSummaryMessage({
        operationalDate,
        dayClose,
        facts: await readFacts(env, operationalDate, performanceReport),
      }),
    });
  }

  // Cron entry point. Does no I/O before 21:30 Riyadh.
  async function runScheduled(env) {
    if (!isDayCloseNotificationsEnabled(env)) return { skipped: "disabled" };
    const nowMs = Number(now());
    const minute = riyadhMinuteOfDay(nowMs);
    if (minute < REMINDER_MINUTE) return { skipped: "before_window" };
    const operationalDate = riyadhToday(nowMs);
    try {
      const rows = await store(env).listForDate({ operationalDate });
      const claimedKinds = new Set((rows || []).map((row) => text(row.kind)));
      const reminderOpen = minute < SUMMARY_MINUTE && !claimedKinds.has(DAY_CLOSE_REMINDER_KIND);
      const summaryOpen = !claimedKinds.has(DAY_CLOSE_SUMMARY_KIND);
      if (!reminderOpen && !summaryOpen) return { operationalDate, skipped: "done" };

      const dayClose = await readDayClose(env, operationalDate);
      const closed = ["on_time", "late"].includes(dayClose?.status);
      const results = [];
      if (reminderOpen && !closed) {
        results.push(await claimAndSend(env, {
          kind: DAY_CLOSE_REMINDER_KIND,
          operationalDate,
          triggerSource: "cron",
          readRecipients: readOperationsManagers,
          buildMessage: async () => buildDayCloseReminderMessage(operationalDate),
        }));
      }
      // Closed: catch up a summary the on-close send could not deliver. Not closed: 22:00 summary.
      if (summaryOpen && (closed || minute >= SUMMARY_MINUTE)) {
        results.push(await sendSummary(env, { operationalDate, triggerSource: closed ? "cron_closed" : "cron_not_closed", dayClose }));
      }
      return { operationalDate, closed, results };
    } catch (error) {
      logger.error("day_close_notifications_cron_failed", { operationalDate, error: errorMessage(error) });
      return { operationalDate, error: true };
    }
  }

  // On-close entry point, called after the snapshot is stored. Never throws.
  async function notifyDayClosed(env, operationalDate, { performanceReport = null } = {}) {
    if (!isDayCloseNotificationsEnabled(env)) return { skipped: "disabled" };
    const date = text(operationalDate).slice(0, 10);
    const today = riyadhToday(now());
    // Only today's close (or yesterday's, closed after midnight); a back-dated snapshot of an
    // old day sends nothing.
    if (date !== today && date !== shiftDate(today, -1)) return { skipped: "not_current_day" };
    try {
      const dayClose = await readDayClose(env, date);
      if (!["on_time", "late"].includes(dayClose?.status)) return { skipped: "not_closed" };
      return await sendSummary(env, { operationalDate: date, triggerSource: "close", dayClose, performanceReport });
    } catch (error) {
      logger.error("day_close_summary_on_close_failed", { operationalDate: date, error: errorMessage(error) });
      return { error: true };
    }
  }

  return { runScheduled, notifyDayClosed };
}
