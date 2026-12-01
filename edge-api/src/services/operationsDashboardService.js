// Operations dashboard reads (2026-12-01 design, section 6). Bounded reads only; every number is
// computed by operationsDashboardModel.js so a counter and the list behind it always agree.
import { buildDayCloseReport, riyadhToday } from "./dailyDayClose.js";
import { isTerminalStatus } from "./dailyOrderFacts.js";
import {
  addDays,
  buildActionQueue,
  buildCommand,
  buildCounters,
  buildDayCloseSection,
  buildExecutive,
  buildFactsSummary,
  buildFlow,
  buildTeams,
  buildTrends,
  classifyDashboardOrders,
  createTeamResolver,
  DASHBOARD_POLICY,
  DASHBOARD_POLICY_VERSION,
  DASHBOARD_SCHEMA_VERSION,
  DASHBOARD_TIMEZONE,
  rankCandidates,
  resolveDashboardAsOf,
  selectCategoryOrderIds,
  TEAM_SCORE_RULE,
  teamScoreFromManagers,
} from "./operationsDashboardModel.js";

export const DASHBOARD_ORDER_LIMIT = 5000;
const TREND_DAYS = 30;
const MESSAGE_LOOKUP_LIMIT = 500;
const COUNTER_KEYS = ["at_risk", "late_execution", "forgotten", "zamil_return", "unassigned_today", "open_emergency"];

function unavailable(code, message) {
  const error = new Error(message);
  error.status = 503;
  error.code = code;
  return error;
}

function operationsStore(env, getDatabase) {
  const operations = getDatabase(env)?.operations || {};
  const required = ["listDashboardOrderRows", "listTechnicianTeamRows"];
  if (required.some((name) => typeof operations[name] !== "function")) {
    throw unavailable("OPERATIONS_DASHBOARD_UNSUPPORTED", "Operations dashboard reads are not supported by this database adapter");
  }
  return operations;
}

async function settle(section, task, logger) {
  try {
    return { ok: true, value: await task() };
  } catch (error) {
    logger.error("operations_dashboard_section_unavailable", { section, message: String(error?.message || error).slice(0, 200) });
    return { ok: false, value: null };
  }
}

export function createOperationsDashboardService({ getDatabase, now = () => Date.now(), logger = console } = {}) {
  // Orders of D, every open order, and D's emergencies and completions (narrow columns, no
  // archived rows), then the latest internal message of the orders that look inactive.
  async function readClassifiedOrders(env, operationalDate, asOf) {
    const operations = operationsStore(env, getDatabase);
    const [orderRead, technicians] = await Promise.all([
      operations.listDashboardOrderRows({ operationalDate, limit: DASHBOARD_ORDER_LIMIT }),
      operations.listTechnicianTeamRows(),
    ]);
    const rows = Array.isArray(orderRead?.rows) ? orderRead.rows : [];
    const inactiveBefore = Date.parse(asOf) - DASHBOARD_POLICY.forgottenAfterDays * 24 * 3600 * 1000;
    // Only open orders can be forgotten, so only they need the message lookup.
    const quiet = rows.filter((row) => {
      if (isTerminalStatus(row.status)) return false;
      const updated = Date.parse(row.updated_at || row.created_at || "");
      return Number.isFinite(updated) && updated <= inactiveBefore;
    }).map((row) => Number(row.id));
    let messagesTruncated = false;
    if (quiet.length && typeof operations.listRecentOrderMessageTimes === "function") {
      messagesTruncated = quiet.length > MESSAGE_LOOKUP_LIMIT;
      const latest = new Map();
      const lookup = await operations.listRecentOrderMessageTimes({ orderIds: quiet.slice(0, MESSAGE_LOOKUP_LIMIT), since: new Date(inactiveBefore).toISOString() });
      const messages = Array.isArray(lookup) ? lookup : lookup?.messages || [];
      messagesTruncated = messagesTruncated || Boolean(lookup?.truncated);
      for (const message of messages) {
        const id = Number(message.order_id);
        if (!latest.has(id) || String(message.created_at) > latest.get(id)) latest.set(id, String(message.created_at));
      }
      for (const row of rows) if (latest.has(Number(row.id))) row.last_message_at = latest.get(Number(row.id));
    }
    const classified = classifyDashboardOrders({ operationalDate, asOf, orders: rows, teamOf: createTeamResolver(technicians || []) });
    return { classified, truncated: Boolean(orderRead?.truncated), messagesTruncated };
  }

  async function readDayClose(env, operationalDate) {
    const operations = getDatabase(env)?.operations || {};
    if (typeof operations.listDayClosesInRange !== "function") throw new Error("Day-close read is not supported");
    const closes = await operations.listDayClosesInRange({ fromDate: operationalDate, toDate: operationalDate });
    return buildDayCloseReport({ operationalDate, closes, today: riyadhToday(now()), days: 1 }).dayClose;
  }

  async function readFacts(env, operationalDate) {
    const operations = getDatabase(env)?.operations || {};
    if (typeof operations.readDailyManagerPerformanceInput !== "function") throw new Error("Daily facts read is not supported");
    return buildFactsSummary(await operations.readDailyManagerPerformanceInput({ operationalDate, limit: 5000 }), operationalDate);
  }

  async function readActionItems(env, operationalDate) {
    const operations = getDatabase(env)?.operations || {};
    if (typeof operations.listEndOfDayActionItems !== "function") throw new Error("Follow-up read is not supported");
    return operations.listEndOfDayActionItems({ onOrBefore: operationalDate });
  }

  async function readSavedScore(env, operationalDate) {
    const operations = getDatabase(env)?.operations || {};
    if (typeof operations.listPerformanceSnapshotsInRange !== "function") return null;
    const rows = await operations.listPerformanceSnapshotsInRange({ fromDate: operationalDate, toDate: operationalDate });
    const latest = (rows || []).find((row) => String(row.operational_date).slice(0, 10) === operationalDate);
    return latest ? latest.performance_json?.managerPerformance || [] : null;
  }

  function nullCounters(operationalDate, asOf) {
    return COUNTER_KEYS.map((key) => ({ key, value: null, severity: "unknown", target: { kind: "orders", category: key, date: operationalDate, asOf } }));
  }

  async function buildOperationsView(env, { operationalDate, asOf }) {
    const operations = getDatabase(env)?.operations || {};
    const [orders, facts, sync, dayClose, actionItems, snapshots, trendOrders] = await Promise.all([
      settle("orders", () => readClassifiedOrders(env, operationalDate, asOf), logger),
      settle("facts", () => readFacts(env, operationalDate), logger),
      settle("command", async () => {
        if (typeof operations.readLastSuccessfulSync !== "function") throw new Error("Sync read is not supported");
        return operations.readLastSuccessfulSync({ sourceId: "zamil" });
      }, logger),
      settle("dayClose", () => readDayClose(env, operationalDate), logger),
      settle("followUps", () => readActionItems(env, operationalDate), logger),
      settle("trends", async () => {
        if (typeof operations.listDashboardTrendSnapshots !== "function") throw new Error("Trend read is not supported");
        return operations.listDashboardTrendSnapshots({ fromDate: addDays(operationalDate, -(TREND_DAYS - 1)), toDate: operationalDate });
      }, logger),
      settle("trendOrders", async () => {
        if (typeof operations.listDashboardTrendOrderRows !== "function") throw new Error("Trend order read is not supported");
        return operations.listDashboardTrendOrderRows({ fromDate: addDays(operationalDate, -(TREND_DAYS - 1)), toDate: operationalDate, limit: DASHBOARD_ORDER_LIMIT });
      }, logger),
    ]);
    const context = { operationalDate, asOf };
    const classified = orders.ok ? orders.value.classified : [];
    const ranked = orders.ok ? rankCandidates(classified) : [];
    const queue = orders.ok ? buildActionQueue(ranked, context) : { items: [], total: null };
    const syncRow = sync.ok ? sync.value : null;
    return {
      sectionStatus: {
        orders: !orders.ok ? "unavailable" : orders.value.truncated || orders.value.messagesTruncated ? "partial" : "ok",
        facts: facts.ok ? "ok" : "unavailable",
        command: sync.ok ? "ok" : "unavailable",
        trends: !snapshots.ok ? "unavailable" : !trendOrders.ok || trendOrders.value?.truncated ? "partial" : "ok",
        dayClose: dayClose.ok && facts.ok && actionItems.ok ? "ok" : dayClose.ok || facts.ok || actionItems.ok ? "partial" : "unavailable",
      },
      command: buildCommand({
        operationalDate, asOf,
        lastSuccessfulSyncAt: syncRow ? syncRow.finished_at || syncRow.updated_at || syncRow.started_at : null,
        dayClose: dayClose.ok ? dayClose.value : null,
      }),
      counters: orders.ok ? buildCounters(classified, context) : nullCounters(operationalDate, asOf),
      actionQueue: queue.items,
      actionQueueTotal: queue.total,
      flow: orders.ok ? buildFlow(classified, context) : null,
      teams: orders.ok ? buildTeams(classified, context) : [],
      trends: snapshots.ok ? buildTrends({
        operationalDate,
        snapshots: snapshots.value,
        liveWorkload: facts.ok ? facts.value?.workload : null,
        trendOrders: trendOrders.ok ? trendOrders.value?.rows || [] : null,
        days: TREND_DAYS,
      }) : null,
      dayClose: buildDayCloseSection({
        operationalDate,
        dayClose: dayClose.ok ? dayClose.value : null,
        awaitingReason: facts.ok ? facts.value?.workload?.outcomes?.awaitingReason ?? 0 : null,
        actionItems: actionItems.ok ? actionItems.value : null,
      }),
    };
  }

  async function buildExecutiveView(env, { operationalDate, asOf }) {
    const [orders, facts, dayClose, actionItems, saved] = await Promise.all([
      settle("orders", () => readClassifiedOrders(env, operationalDate, asOf), logger),
      settle("facts", () => readFacts(env, operationalDate), logger),
      settle("dayClose", () => readDayClose(env, operationalDate), logger),
      settle("followUps", () => readActionItems(env, operationalDate), logger),
      settle("savedScore", () => readSavedScore(env, operationalDate), logger),
    ]);
    const context = { operationalDate, asOf };
    const classified = orders.ok ? orders.value.classified : [];
    const ranked = orders.ok ? rankCandidates(classified) : [];
    const closed = dayClose.ok && ["on_time", "late"].includes(dayClose.value?.status);
    // After the close the saved score is shown with the close time; before it the live score is provisional.
    const teamScore = closed && saved.ok && saved.value
      ? { ...teamScoreFromManagers(saved.value), state: "saved", closedAt: dayClose.value.closedAt }
      : facts.ok && facts.value
        ? { ...teamScoreFromManagers(facts.value.managerPerformance), state: "provisional" }
        : { score: null, sample: 0, managersScored: 0, rule: TEAM_SCORE_RULE, state: "unavailable" };
    if (teamScore.score === null && teamScore.state !== "unavailable") teamScore.state = "insufficient_data";
    const dayCloseSection = buildDayCloseSection({
      operationalDate,
      dayClose: dayClose.ok ? dayClose.value : null,
      awaitingReason: facts.ok ? facts.value?.workload?.outcomes?.awaitingReason ?? 0 : null,
      actionItems: actionItems.ok ? actionItems.value : null,
    });
    return {
      sectionStatus: {
        orders: !orders.ok ? "unavailable" : orders.value.truncated || orders.value.messagesTruncated ? "partial" : "ok",
        facts: facts.ok ? "ok" : "unavailable",
        dayClose: dayClose.ok && facts.ok && actionItems.ok ? "ok" : dayClose.ok || facts.ok || actionItems.ok ? "partial" : "unavailable",
      },
      executive: buildExecutive({
        operationalDate, asOf, ranked,
        counters: orders.ok ? buildCounters(classified, context) : [],
        ordersAvailable: orders.ok && facts.ok,
        teamScore,
        dayCloseSection,
      }),
    };
  }

  async function readView(env, { view, operationalDate, requestId = "" }) {
    const asOf = resolveDashboardAsOf(operationalDate, now());
    const body = view === "executive"
      ? await buildExecutiveView(env, { operationalDate, asOf })
      : await buildOperationsView(env, { operationalDate, asOf });
    return {
      schemaVersion: DASHBOARD_SCHEMA_VERSION,
      view,
      date: operationalDate,
      timezone: DASHBOARD_TIMEZONE,
      asOf,
      requestId,
      policyVersion: DASHBOARD_POLICY_VERSION,
      ...body,
    };
  }

  // Order ids behind one dashboard number, for GET /api/operations/orders?category=...
  // A target's asOf (validated by the caller to lie within D and not after now) reproduces the
  // counter's time boundaries; without it the list is computed at the request instant.
  async function resolveCategory(env, { category, operationalDate, team = null, hour = null, asOf: requestedAsOf = null }) {
    const asOf = requestedAsOf || resolveDashboardAsOf(operationalDate, now());
    const { classified, truncated, messagesTruncated } = await readClassifiedOrders(env, operationalDate, asOf);
    return { ids: selectCategoryOrderIds(classified, { category, team, hour }), asOf, truncated: truncated || messagesTruncated };
  }

  return { readView, resolveCategory };
}
