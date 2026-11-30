// Day-close punctuality for operations managers (policy v3, 2026-12-01 design, section 4).
// Pure: the caller supplies the snapshot rows and "today" (Riyadh). This score never enters a
// team manager's score and stays outside the report fingerprint.
import { priorOperationalDates } from "./dailyHistory.js";
import { riyadhClock, riyadhDate } from "./dailyOrderFacts.js";

// A day is closed on time when its first end-of-day snapshot is created before 22:00 Riyadh on D.
export const DAY_CLOSE_DEADLINE = "22:00";
export const DAY_CLOSE_WINDOW_DAYS = 7;
export const PUNCTUALITY_ROLE = "operations_manager";

const text = (value) => String(value ?? "").trim();

export function riyadhToday(now = new Date()) {
  return riyadhDate(new Date(now).toISOString());
}

// Asia/Riyadh is UTC+3 with no daylight saving time.
function deadlineInstant(operationalDate) {
  return Date.parse(`${operationalDate}T${DAY_CLOSE_DEADLINE}:00+03:00`);
}

function firstCloseByDate(rows = []) {
  const first = new Map();
  for (const row of rows || []) {
    const date = text(row.operational_date ?? row.operationalDate).slice(0, 10);
    const createdAt = text(row.created_at ?? row.createdAt);
    if (!date || !Number.isFinite(Date.parse(createdAt))) continue;
    const current = first.get(date);
    if (!current || Date.parse(createdAt) < Date.parse(current.createdAt)) {
      first.set(date, {
        createdAt,
        userId: Number(row.created_by_user_id ?? row.createdByUserId ?? 0) || null,
        name: text(row.created_by_name ?? row.createdByName) || text(row.created_by_email ?? row.createdByEmail),
        role: text(row.created_by_role ?? row.createdByRole),
      });
    }
  }
  return first;
}

function dayCloseStatus(operationalDate, close, today) {
  if (!close) {
    // D in the past with no snapshot: not closed. Today (or a future date) is still pending.
    return { operationalDate, status: operationalDate < today ? "not_closed" : "pending", closedAt: null, closedAtRiyadh: null, closedBy: null };
  }
  return {
    operationalDate,
    status: Date.parse(close.createdAt) < deadlineInstant(operationalDate) ? "on_time" : "late",
    closedAt: close.createdAt,
    closedAtRiyadh: { date: riyadhDate(close.createdAt), time: riyadhClock(close.createdAt) },
    closedBy: close.userId || close.name ? { id: close.userId, name: close.name, role: close.role } : null,
  };
}

export function buildDayCloseReport({ operationalDate, closes = [], today, days = DAY_CLOSE_WINDOW_DAYS } = {}) {
  const dates = [...priorOperationalDates(operationalDate, days - 1), operationalDate];
  const firstCloses = firstCloseByDate(closes);
  const statuses = dates.map((date) => dayCloseStatus(date, firstCloses.get(date), today));
  const closers = new Map();
  for (const day of statuses) {
    if (!["on_time", "late"].includes(day.status) || !day.closedBy) continue;
    // Owner decision 2026-12-01: only operations managers are scored. A day closed by anyone else
    // (an admin) keeps its badge but counts for or against no operations manager.
    if (day.closedBy.role.toLowerCase() !== PUNCTUALITY_ROLE) continue;
    const key = day.closedBy.id ? String(day.closedBy.id) : `name:${day.closedBy.name}`;
    if (!closers.has(key)) closers.set(key, { userId: day.closedBy.id, name: day.closedBy.name || (day.closedBy.id ? `User ${day.closedBy.id}` : ""), role: day.closedBy.role, onTime: 0, late: 0, score: 0 });
    closers.get(key)[day.status === "on_time" ? "onTime" : "late"] += 1;
  }
  const closerRows = [...closers.values()].map((row) => ({ ...row, score: Math.round((row.onTime / (row.onTime + row.late)) * 1000) / 10 }))
    .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name));
  return {
    dayClose: statuses[statuses.length - 1],
    closePunctuality: {
      fromDate: dates[0],
      toDate: dates[dates.length - 1],
      deadline: DAY_CLOSE_DEADLINE,
      closers: closerRows,
      // Not closed by anyone: counted late for the team, shown apart from any person.
      notClosedDays: statuses.filter((day) => day.status === "not_closed").length,
      pendingDays: statuses.filter((day) => day.status === "pending").length,
      // Closed (on time or late) by someone other than an operations manager: not scored.
      otherClosedDays: statuses.filter((day) => ["on_time", "late"].includes(day.status) && (day.closedBy?.role || "").toLowerCase() !== PUNCTUALITY_ROLE).length,
      days: statuses.map(({ operationalDate: date, status, closedAtRiyadh, closedBy }) => ({ operationalDate: date, status, closedAtRiyadh, closedBy })),
    },
  };
}
