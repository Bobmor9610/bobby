import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  buildDayCloseSummaryMessage,
  createDayCloseNotifications,
  dayCloseReportPath,
  readDayCloseNotificationDate,
  riyadhMinuteOfDay,
  summarizeDayCloseFacts,
} from "../src/services/dayCloseNotifications.js";

const D = "2026-12-01";
// Riyadh = UTC+3.
const at = (clock, date = D) => Date.parse(`${date}T${clock}:00+03:00`);
const silent = { error() {}, warn() {} };

function createHarness({
  closes = [],
  opsManagers = [{ id: 11, targetRole: "operations_manager" }, { id: 12, targetRole: "operations_manager" }],
  owners = [{ id: 1, role: "admin" }],
  failDeliveryFor = new Set(),
  report = {
    workload: { total: 40, outcomes: { completed: 30, awaitingReason: 2 }, carryForward: 10 },
    managerPerformance: [{ label: "intervention_required" }, { label: "watch" }, { label: "on_track" }, { label: "intervention_required" }],
  },
  logger = silent,
  readReport = null,
} = {}) {
  const claims = new Map();
  const sent = [];
  const roleRequests = [];
  const state = { now: at("21:30") };
  const db = {
    dayCloseNotifications: {
      listForDate: async ({ operationalDate }) => [...claims.values()].filter((row) => row.operationalDate === operationalDate),
      claim: async ({ kind, operationalDate, triggerSource }) => {
        const key = `${kind}|${operationalDate}`;
        if (claims.has(key)) return false;
        claims.set(key, { kind, operationalDate, triggerSource, status: "claimed" });
        return true;
      },
      complete: async ({ kind, operationalDate, recipientCount, deliveredCount }) => {
        Object.assign(claims.get(`${kind}|${operationalDate}`), { status: "sent", recipientCount, deliveredCount });
      },
      release: async ({ kind, operationalDate }) => {
        const key = `${kind}|${operationalDate}`;
        if (claims.get(key)?.status === "claimed") claims.delete(key);
      },
    },
    operations: {
      listDayClosesInRange: async ({ fromDate, toDate }) => closes.filter((row) => row.operational_date >= fromDate && row.operational_date <= toDate),
    },
    systemAuthority: { listActiveSystemOwners: async () => owners },
  };
  const service = createDayCloseNotifications({
    getDatabase: () => db,
    readActiveUsersByRoles: async (_env, roles) => {
      roleRequests.push(roles);
      return opsManagers;
    },
    createNotification: async (_env, userId, title, body, kind, relatedOrderId, targetRole) => {
      if (failDeliveryFor.has(userId)) throw new Error("rpc down");
      sent.push({ userId, title, body, kind, relatedOrderId, targetRole });
    },
    readPerformanceReport: readReport ? (...args) => readReport(claims, ...args) : async () => report,
    now: () => state.now,
    logger,
  });
  const env = { DAY_CLOSE_NOTIFICATIONS_ENABLED: "true" };
  return { service, env, sent, claims, state, closes, roleRequests };
}

const close = (clock, { name = "Sara", role = "operations_manager", date = D } = {}) => ({
  operational_date: D,
  created_at: new Date(at(clock, date)).toISOString(),
  created_by_user_id: 11,
  created_by_role: role,
  created_by_name: name,
});

describe("day-close reminder (21:30 Riyadh)", () => {
  it("sends nothing at 21:29", async () => {
    const h = createHarness();
    h.state.now = at("21:29");
    const result = await h.service.runScheduled(h.env);
    assert.equal(result.skipped, "before_window");
    assert.equal(h.sent.length, 0);
    assert.equal(h.claims.size, 0);
  });

  it("sends one reminder to every active operations manager at 21:30, and none on a second firing", async () => {
    const h = createHarness();
    h.state.now = at("21:30");
    await h.service.runScheduled(h.env);
    assert.deepEqual(h.sent.map((item) => item.userId), [11, 12]);
    assert.deepEqual(h.roleRequests, [["operations_manager"]]);
    for (const item of h.sent) {
      assert.equal(item.kind, "day_close_reminder");
      assert.equal(item.title, "تذكير: إغلاق اليوم");
      assert.match(item.body, /لم يُغلق تقرير نهاية اليوم بعد\. الإغلاق بعد 22:00 يُحسب متأخراً\./);
      assert.equal(readDayCloseNotificationDate(item.body), D);
      assert.equal(item.targetRole, "operations_manager");
    }
    h.state.now = at("21:32");
    await h.service.runScheduled(h.env);
    h.state.now = at("21:35");
    await h.service.runScheduled(h.env);
    assert.equal(h.sent.length, 2);
    assert.equal(h.claims.get(`day_close_reminder|${D}`).status, "sent");
  });

  it("does not remind when the day is already closed", async () => {
    const h = createHarness({ closes: [close("20:10")] });
    h.state.now = at("21:30");
    await h.service.runScheduled(h.env);
    assert.equal(h.sent.filter((item) => item.kind === "day_close_reminder").length, 0);
    assert.equal(h.claims.has(`day_close_reminder|${D}`), false);
  });

  it("reaches only active operations managers returned for that role", async () => {
    const h = createHarness({ opsManagers: [{ id: 11, targetRole: "operations_manager" }, { id: 30, targetRole: "admin" }, { id: 11, targetRole: "operations_manager" }] });
    await h.service.runScheduled(h.env);
    assert.deepEqual(h.sent.map((item) => item.userId), [11]);
  });

  it("releases the claim when nobody could be reached, so the next firing retries", async () => {
    const h = createHarness({ failDeliveryFor: new Set([11, 12]) });
    await h.service.runScheduled(h.env);
    assert.equal(h.sent.length, 0);
    assert.equal(h.claims.has(`day_close_reminder|${D}`), false);
  });

  it("sends nothing when the flag is off", async () => {
    for (const flag of ["false", "", undefined]) {
      const h = createHarness();
      const env = { DAY_CLOSE_NOTIFICATIONS_ENABLED: flag };
      h.state.now = at("22:05");
      assert.equal((await h.service.runScheduled(env)).skipped, "disabled");
      assert.equal((await h.service.notifyDayClosed(env, D)).skipped, "disabled");
      assert.equal(h.sent.length, 0);
      assert.equal(h.claims.size, 0);
    }
  });
});

describe("general-manager summary", () => {
  it("is sent once on the first close, to the system owner only, and not again by the cron", async () => {
    const h = createHarness({ closes: [close("21:10")] });
    h.state.now = at("21:10");
    const result = await h.service.notifyDayClosed(h.env, D);
    assert.equal(result.sent, true);
    assert.deepEqual(h.sent.map((item) => [item.userId, item.kind, item.targetRole]), [[1, "day_close_summary", ""]]);
    assert.match(h.sent[0].body, /أُغلق اليوم في الوقت \(21:10\) بواسطة Sara\./);
    assert.match(h.sent[0].body, /حجم العمل: 40 — المكتمل: 30 — المرحّل: 10 — بانتظار السبب: 2/);
    assert.match(h.sent[0].body, /مديرو الفرق تحت حد المتابعة: 2/);
    assert.equal(readDayCloseNotificationDate(h.sent[0].body), D);

    await h.service.notifyDayClosed(h.env, D);
    h.state.now = at("22:00");
    await h.service.runScheduled(h.env);
    h.state.now = at("22:05");
    await h.service.runScheduled(h.env);
    assert.equal(h.sent.length, 1);
  });

  it("reports a late close with its time", async () => {
    const h = createHarness({ closes: [close("22:15")] });
    h.state.now = at("22:16");
    await h.service.notifyDayClosed(h.env, D);
    assert.match(h.sent[0].body, /أُغلق اليوم متأخراً \(22:15\) بواسطة Sara\./);
  });

  it("is sent at 22:00 when the day is still not closed, then never twice (even after a late close)", async () => {
    const h = createHarness();
    h.state.now = at("21:55");
    await h.service.runScheduled(h.env);
    assert.equal(h.sent.filter((item) => item.kind === "day_close_summary").length, 0);
    h.state.now = at("22:00");
    await h.service.runScheduled(h.env);
    const summaries = () => h.sent.filter((item) => item.kind === "day_close_summary");
    assert.equal(summaries().length, 1);
    assert.match(summaries()[0].body, /^لم يُغلق اليوم\./);
    assert.equal(summaries()[0].userId, 1);
    h.state.now = at("22:05");
    await h.service.runScheduled(h.env);
    h.closes.push(close("22:30"));
    h.state.now = at("22:30");
    await h.service.notifyDayClosed(h.env, D);
    assert.equal(summaries().length, 1);
    // The 21:55 reminder reached both managers once; none after 22:00.
    assert.deepEqual(h.sent.filter((item) => item.kind === "day_close_reminder").map((item) => item.userId), [11, 12]);
  });

  it("a failed on-close send never throws and is caught up by the cron", async () => {
    const errors = [];
    const h = createHarness({ closes: [close("20:00")], failDeliveryFor: new Set([1]), logger: { error: (...args) => errors.push(args), warn() {} } });
    h.state.now = at("20:00");
    const result = await h.service.notifyDayClosed(h.env, D);
    assert.equal(result.sent, false);
    assert.ok(errors.some(([event]) => event === "day_close_notification_failed"));
    assert.equal(h.claims.has(`day_close_summary|${D}`), false);
  });

  it("a broken store or database read is logged, never thrown", async () => {
    const errors = [];
    const service = createDayCloseNotifications({
      getDatabase: () => ({ operations: { listDayClosesInRange: async () => { throw new Error("db down"); } } }),
      readActiveUsersByRoles: async () => [],
      createNotification: async () => {},
      readPerformanceReport: async () => ({}),
      now: () => at("21:40"),
      logger: { error: (...args) => errors.push(args), warn() {} },
    });
    const env = { DAY_CLOSE_NOTIFICATIONS_ENABLED: "true" };
    assert.deepEqual(await service.notifyDayClosed(env, D), { error: true });
    assert.equal((await service.runScheduled(env)).error, true);
    assert.equal(errors.length, 2);
  });

  it("builds the daily figures before claiming, so a stuck figures read leaves no claimed row", async () => {
    const seen = [];
    let release;
    const stuck = new Promise((resolve) => { release = resolve; });
    const h = createHarness({
      readReport: async (claims) => {
        seen.push(claims.has(`day_close_summary|${D}`));
        await stuck;
        return { workload: { total: 1, outcomes: { completed: 1 }, carryForward: 0 }, managerPerformance: [] };
      },
    });
    h.state.now = at("22:00");
    const run = h.service.runScheduled(h.env);
    await new Promise((resolve) => setTimeout(resolve, 10));
    // Figures read in flight (e.g. a timeout kills the Worker here): nothing is claimed yet.
    assert.deepEqual(seen, [false]);
    assert.equal(h.claims.has(`day_close_summary|${D}`), false);
    release();
    await run;
    assert.equal(h.claims.get(`day_close_summary|${D}`).status, "sent");
    assert.equal(h.sent.filter((item) => item.kind === "day_close_summary").length, 1);
  });

  it("ignores back-dated snapshots of old days", async () => {
    const h = createHarness({ closes: [close("20:00")] });
    h.state.now = at("10:00", "2026-12-05");
    assert.equal((await h.service.notifyDayClosed(h.env, D)).skipped, "not_current_day");
    assert.equal(h.sent.length, 0);
  });

  it("still sends when the numbers cannot be computed", () => {
    const message = buildDayCloseSummaryMessage({ operationalDate: D, dayClose: { status: "pending" }, facts: null });
    assert.match(message.body, /لم يُغلق اليوم\./);
    assert.match(message.body, /تعذّر حساب أرقام اليوم/);
  });

  it("counts team managers below the watch threshold", () => {
    assert.equal(summarizeDayCloseFacts({ managerPerformance: [{ label: "intervention_required" }, { label: "insufficient_data" }] }).managersBelowWatch, 1);
  });
});

describe("helpers and wiring", () => {
  it("computes Riyadh minutes and report links", () => {
    assert.equal(riyadhMinuteOfDay(Date.parse("2026-12-01T18:30:00Z")), 21 * 60 + 30);
    assert.equal(dayCloseReportPath("operations_manager", D), `/operations-manager/operations-date?date=${D}`);
    assert.equal(dayCloseReportPath("admin", D), `/admin/operations-date?date=${D}`);
    assert.equal(dayCloseReportPath("", "bad"), "/admin/operations-date");
  });

  it("runs on every cron expression, is flag-gated, and the close sends in the background", () => {
    const source = readFileSync(new URL("../src/services/applicationService.js", import.meta.url), "utf8");
    const scheduled = source.slice(source.indexOf("async scheduled(event, env, ctx)"));
    assert.ok(scheduled.indexOf("dayCloseNotifications.runScheduled") < scheduled.indexOf("handleMonitoringAlertCron"));
    const createClose = source.slice(source.indexOf("async function createEndOfDaySnapshot"), source.indexOf("async function readDailyPerformanceInput"));
    assert.match(createClose, /executionContext\.waitUntil\(summaryTask\)/);
    assert.doesNotMatch(createClose, /await dayCloseNotifications/);
    const wrangler = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
    const staging = wrangler.indexOf("[env.staging.vars]");
    assert.match(wrangler.slice(0, staging), /DAY_CLOSE_NOTIFICATIONS_ENABLED = "true"/);
    assert.match(wrangler.slice(staging), /DAY_CLOSE_NOTIFICATIONS_ENABLED = "true"/);
    assert.match(wrangler, /\[triggers\]\ncrons = \["\*\/5 \* \* \* \*", "2-59\/10 \* \* \* \*"\]/);
  });

  it("the claim table is service-role only with one row per kind and date", () => {
    const sql = readFileSync(new URL("../../supabase/migrations/20261201100000_day_close_notifications.sql", import.meta.url), "utf8");
    assert.match(sql, /primary key \(kind, operational_date\)/);
    assert.match(sql, /enable row level security/);
    assert.match(sql, /revoke all on table public\.day_close_notifications from public, anon, authenticated, service_role;/);
    assert.match(sql, /grant select, insert, update, delete on table public\.day_close_notifications to service_role;/);
    assert.doesNotMatch(sql, /create policy|to anon|to authenticated/i);
  });
});

describe("push link", () => {
  it("opens the end-of-day report of the notification date", async () => {
    const { createNotificationService } = await import("../src/services/notificationsService.js");
    const payloads = [];
    const { sendPushToUser } = createNotificationService({
      getWorkspacePathForRole: () => "/fallback",
      getDatabase: () => ({
        notifications: {
          listPushSubscriptions: async () => ({ results: [{ id: 1, endpoint: "https://push.invalid/x", p256dh: "k", auth: "a", role: "operations_manager" }] }),
          listFcmDeviceTokensForUser: async () => ({ results: [] }),
        },
      }),
      webpushImpl: { setVapidDetails() {}, sendNotification: async (_subscription, payload) => { payloads.push(JSON.parse(payload)); } },
      fcmSender: { sendToToken: async () => ({ status: "sent" }) },
    });
    const env = { WEB_PUSH_PUBLIC_KEY: "pub", WEB_PUSH_PRIVATE_KEY: "priv", WEB_PUSH_CONTACT_EMAIL: "ops@example.invalid" };
    await sendPushToUser(env, 11, { title: "t", body: `x\nتاريخ التشغيل: ${D}`, kind: "day_close_reminder", role: "operations_manager" });
    await sendPushToUser(env, 1, { title: "t", body: `x\nتاريخ التشغيل: ${D}`, kind: "day_close_summary", role: "admin" });
    await sendPushToUser(env, 11, { title: "t", body: "other", kind: "status_update", role: "operations_manager" });
    assert.deepEqual(payloads.map((item) => item.url), [
      `/operations-manager/operations-date?date=${D}`,
      `/admin/operations-date?date=${D}`,
      "/fallback",
    ]);
  });
});
