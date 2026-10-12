const TERMINAL_STATUSES = new Set(["completed", "canceled", "cancelled", "returned", "refunded"]);
const CANCELED_STATUSES = new Set(["canceled", "cancelled"]);

export const DAILY_PERFORMANCE_POLICY = Object.freeze({
  id: "daily-manager-performance",
  version: 1,
  weights: Object.freeze({
    daily_commitment_execution: 35,
    backlog_recovery: 25,
    emergency_response: 20,
    closure_quality: 20,
  }),
  thresholds: Object.freeze({ onTrack: 80, watch: 60, directionDelta: 5 }),
  emergencyResponseTargetMinutes: null,
  qualityPenaltyRates: Object.freeze({
    overdue_return: 30,
    sla_exceeded: 25,
    status_mismatch: 20,
    unassigned: 15,
    missing_schedule: 5,
    unknown_reason: 5,
  }),
});

const text = (value) => String(value ?? "").trim();
const normalized = (value) => text(value).toLowerCase();
const datePart = (value) => text(value).slice(0, 10);
const isYes = (value) => ["yes", "true", "1", "نعم"].includes(normalized(value));
const clamp = (value, min = 0, max = 100) => Math.max(min, Math.min(max, Number(value) || 0));
const ratioScore = (numerator, denominator) => denominator > 0 ? clamp((numerator / denominator) * 100) : null;
const round = (value, precision = 2) => {
  const factor = 10 ** precision;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
};

function isTerminalStatus(status) {
  return TERMINAL_STATUSES.has(normalized(status));
}

function completedOnOperationalDate(order, operationalDate) {
  if (typeof order.completedOnDate === "boolean") return order.completedOnDate;
  return normalized(order.statusAtEnd || order.status) === "completed"
    && datePart(order.completedAt) === operationalDate;
}

function isSameDayEmergency(order, operationalDate) {
  const priority = normalized(order.priority || order.urgency);
  const source = normalized(order.workloadSource || order.sourceChannel || order.source);
  const urgent = ["urgent", "emergency", "عاجل", "طارئ"].includes(priority)
    || source.includes("emergency")
    || source.includes("urgent");
  return urgent && datePart(order.receivedAt || order.createdAt) === operationalDate;
}

export function classifyOrderCohort(order = {}, operationalDate = "") {
  if (isSameDayEmergency(order, operationalDate)) return "same_day_emergency";
  const scheduledDate = datePart(order.scheduledDate || order.taskDate || order.preferredDate);
  const completedBeforeDate = normalized(order.statusAtStart) === "completed"
    || (datePart(order.completedAt) && datePart(order.completedAt) < operationalDate);
  const actionableAtStart = typeof order.actionableAtStart === "boolean"
    ? order.actionableAtStart
    : !completedBeforeDate;
  if (scheduledDate && scheduledDate < operationalDate && actionableAtStart) return "prior_backlog";
  if (scheduledDate === operationalDate) return "today_commitment";
  return "unclassified";
}

function nonCompletionReason(order = {}) {
  const action = normalized(order.customerAction || order.customer_action);
  const cancellationReason = normalized(order.cancellationReason || order.cancellation_reason);
  if (action === "cancel_requested" || cancellationReason.includes("customer") || cancellationReason.includes("عميل")) {
    return "customer_canceled";
  }
  if (action === "reschedule_requested" || action === "defer_requested") return "customer_deferred";
  if (normalized(order.contactOutcome).includes("unreachable")) return "customer_unreachable";
  if (text(order.delayReason || order.cancellationReason || order.cancellation_reason)) return "operational_reason";
  return "unknown_reason";
}

export function classifyOrderOutcome(order = {}, operationalDate = "") {
  if (completedOnOperationalDate(order, operationalDate)) {
    return { key: "completed", completed: true, reasonCategory: "" };
  }
  const status = normalized(order.statusAtEnd || order.status);
  const action = normalized(order.customerAction || order.customer_action);
  if (CANCELED_STATUSES.has(status)) {
    return { key: "canceled", completed: false, reasonCategory: nonCompletionReason(order) };
  }
  if (["reschedule_requested", "defer_requested"].includes(action)) {
    return { key: "deferred", completed: false, reasonCategory: "customer_deferred" };
  }
  if (isTerminalStatus(status)) {
    return { key: status || "other_terminal", completed: false, reasonCategory: nonCompletionReason(order) };
  }
  return { key: "open", completed: false, reasonCategory: nonCompletionReason(order) };
}

function managerIdentity(order = {}) {
  const managerId = Number(order.managerTechnicianId || order.manager_technician_id || 0);
  if (!managerId) return { managerKey: "unowned", managerTechnicianId: null, managerName: "Unowned" };
  return {
    managerKey: String(managerId),
    managerTechnicianId: managerId,
    managerName: text(order.managerName || order.manager_name) || `Manager ${managerId}`,
  };
}

function riskFlags(order = {}, outcome = {}) {
  const status = normalized(order.statusAtEnd || order.status);
  const externalStatus = normalized(order.externalStatus || order.zamilStatus);
  const taskDate = datePart(order.scheduledDate || order.taskDate || order.preferredDate);
  return {
    overdue_return: Boolean(order.returnOverdue),
    sla_exceeded: isYes(order.exceedSLA) || Boolean(order.slaExceeded),
    status_mismatch: Boolean(order.statusMismatch) || Boolean(externalStatus && (isTerminalStatus(status) !== isTerminalStatus(externalStatus))),
    unassigned: !text(order.technicianId || order.technician_id),
    missing_schedule: !taskDate,
    unknown_reason: !outcome.completed && outcome.reasonCategory === "unknown_reason",
  };
}

function newWorkload() {
  return {
    total: 0,
    cohorts: { todayCommitments: 0, priorBacklog: 0, sameDayEmergencies: 0, unclassified: 0 },
    outcomes: { completed: 0, open: 0, canceled: 0, deferred: 0, returned: 0, refunded: 0, otherTerminal: 0 },
    reasons: { customerCanceled: 0, customerDeferred: 0, customerUnreachable: 0, operationalReason: 0, unknownReason: 0 },
    carryForward: 0,
  };
}

function cohortCounterKey(cohort) {
  return ({
    today_commitment: "todayCommitments",
    prior_backlog: "priorBacklog",
    same_day_emergency: "sameDayEmergencies",
    unclassified: "unclassified",
  })[cohort];
}

function outcomeCounterKey(outcome) {
  if (["completed", "open", "canceled", "deferred", "returned", "refunded"].includes(outcome)) return outcome;
  return "otherTerminal";
}

function reasonCounterKey(reason) {
  return ({
    customer_canceled: "customerCanceled",
    customer_deferred: "customerDeferred",
    customer_unreachable: "customerUnreachable",
    operational_reason: "operationalReason",
    unknown_reason: "unknownReason",
  })[reason];
}

function recordWorkload(workload, evidence) {
  workload.total += 1;
  workload.cohorts[cohortCounterKey(evidence.cohort)] += 1;
  workload.outcomes[outcomeCounterKey(evidence.outcome.key)] += 1;
  const reasonKey = reasonCounterKey(evidence.outcome.reasonCategory);
  if (reasonKey) workload.reasons[reasonKey] += 1;
  if (!evidence.outcome.completed) workload.carryForward += 1;
}

function buildComponent({ key, baseWeight, numerator = 0, denominator = 0, score = null, status = "scored", reason = "" }) {
  return { key, baseWeight, appliedWeight: 0, numerator, denominator, score: score === null ? null : round(score), status, reason };
}

function buildManagerComponents(evidence, policy) {
  const commitments = evidence.filter((item) => item.cohort === "today_commitment");
  const backlog = evidence.filter((item) => item.cohort === "prior_backlog");
  const emergencies = evidence.filter((item) => item.cohort === "same_day_emergency");
  const total = evidence.length;
  const components = [
    buildComponent({
      key: "daily_commitment_execution",
      baseWeight: policy.weights.daily_commitment_execution,
      numerator: commitments.filter((item) => item.outcome.completed).length,
      denominator: commitments.length,
      score: ratioScore(commitments.filter((item) => item.outcome.completed).length, commitments.length),
      status: commitments.length ? "scored" : "not_applicable",
      reason: commitments.length ? "" : "no_daily_commitments",
    }),
    buildComponent({
      key: "backlog_recovery",
      baseWeight: policy.weights.backlog_recovery,
      numerator: backlog.filter((item) => item.outcome.completed).length,
      denominator: backlog.length,
      score: ratioScore(backlog.filter((item) => item.outcome.completed).length, backlog.length),
      status: backlog.length ? "scored" : "not_applicable",
      reason: backlog.length ? "" : "no_prior_backlog",
    }),
  ];
  const emergencyTarget = Number(policy.emergencyResponseTargetMinutes || 0);
  const emergencyHandled = emergencies.filter((item) => item.handledWithinResponseTarget).length;
  components.push(buildComponent({
    key: "emergency_response",
    baseWeight: policy.weights.emergency_response,
    numerator: emergencyHandled,
    denominator: emergencies.length,
    score: emergencyTarget > 0 ? ratioScore(emergencyHandled, emergencies.length) : null,
    status: emergencyTarget > 0 && emergencies.length ? "scored" : emergencyTarget > 0 ? "not_applicable" : "not_scored",
    reason: emergencyTarget > 0 ? (emergencies.length ? "" : "no_same_day_emergencies") : "response_target_not_configured",
  }));
  const penalties = Object.entries(policy.qualityPenaltyRates).map(([key, rate]) => {
    const count = evidence.filter((item) => item.risks[key]).length;
    return { key, count, rate, points: total ? (count / total) * rate : 0 };
  });
  const qualityScore = total ? clamp(100 - penalties.reduce((sum, item) => sum + item.points, 0)) : null;
  const quality = buildComponent({
    key: "closure_quality",
    baseWeight: policy.weights.closure_quality,
    numerator: total - evidence.filter((item) => Object.values(item.risks).some(Boolean)).length,
    denominator: total,
    score: qualityScore,
    status: total ? "scored" : "not_applicable",
    reason: total ? "" : "no_workload",
  });
  quality.penalties = penalties.map((item) => ({ ...item, points: round(item.points) }));
  components.push(quality);

  const scored = components.filter((component) => component.status === "scored");
  const availableBaseWeight = scored.reduce((sum, component) => sum + component.baseWeight, 0);
  for (const component of scored) {
    component.appliedWeight = round((component.baseWeight / availableBaseWeight) * 100);
  }
  if (scored.length) {
    const drift = round(100 - scored.reduce((sum, component) => sum + component.appliedWeight, 0));
    scored[scored.length - 1].appliedWeight = round(scored[scored.length - 1].appliedWeight + drift);
  }
  return components;
}

function confidenceFor(evidence) {
  const missingOwnership = evidence.filter((item) => item.manager.managerKey === "unowned").length;
  const unclassified = evidence.filter((item) => item.cohort === "unclassified").length;
  if (evidence.length >= 10 && !missingOwnership && !unclassified) return "high";
  if (evidence.length >= 5 && (missingOwnership + unclassified) / evidence.length <= 0.2) return "medium";
  return "low";
}

function operationalLabel(score, confidence, policy) {
  if (score === null || confidence === "low") return "insufficient_data";
  if (score >= policy.thresholds.onTrack) return "on_track";
  if (score >= policy.thresholds.watch) return "watch";
  return "intervention_required";
}

export function derivePerformanceDirection(history = [], { managerTechnicianId = null, policyVersion = DAILY_PERFORMANCE_POLICY.version, directionDelta = DAILY_PERFORMANCE_POLICY.thresholds.directionDelta } = {}) {
  const points = history
    .filter((item) => Number(item.managerTechnicianId || 0) === Number(managerTechnicianId || 0) && Number(item.policyVersion) === Number(policyVersion))
    .slice(-7)
    .map((item) => ({ operationalDate: item.operationalDate, score: Number(item.score) }))
    .filter((item) => Number.isFinite(item.score));
  if (points.length < 4) return { direction: "insufficient_history", delta: null, points };
  const span = Math.min(3, Math.floor(points.length / 2));
  const first = points.slice(0, span).reduce((sum, item) => sum + item.score, 0) / span;
  const last = points.slice(-span).reduce((sum, item) => sum + item.score, 0) / span;
  const delta = round(last - first);
  return { direction: delta >= directionDelta ? "improving" : delta <= -directionDelta ? "declining" : "stable", delta, points };
}

function mergePolicy(input = {}) {
  return {
    ...DAILY_PERFORMANCE_POLICY,
    ...input,
    weights: { ...DAILY_PERFORMANCE_POLICY.weights, ...(input.weights || {}) },
    thresholds: { ...DAILY_PERFORMANCE_POLICY.thresholds, ...(input.thresholds || {}) },
    qualityPenaltyRates: { ...DAILY_PERFORMANCE_POLICY.qualityPenaltyRates, ...(input.qualityPenaltyRates || {}) },
  };
}

export function buildDailyManagerPerformance({ operationalDate = "", orders = [], history = [], policy: policyInput = {} } = {}) {
  const policy = mergePolicy(policyInput);
  const workload = newWorkload();
  const managerGroups = new Map();
  const evidence = orders.map((order) => {
    const cohort = classifyOrderCohort(order, operationalDate);
    const outcome = classifyOrderOutcome(order, operationalDate);
    const manager = managerIdentity(order);
    const item = {
      order,
      cohort,
      outcome,
      manager,
      risks: riskFlags(order, outcome),
      handledWithinResponseTarget: Boolean(order.handledWithinResponseTarget),
    };
    recordWorkload(workload, item);
    if (!managerGroups.has(manager.managerKey)) managerGroups.set(manager.managerKey, { manager, evidence: [] });
    managerGroups.get(manager.managerKey).evidence.push(item);
    return item;
  });

  const managerPerformance = [...managerGroups.values()].map(({ manager, evidence: managerEvidence }) => {
    const managerWorkload = newWorkload();
    managerEvidence.forEach((item) => recordWorkload(managerWorkload, item));
    const components = buildManagerComponents(managerEvidence, policy);
    const scored = components.filter((component) => component.status === "scored");
    const score = scored.length
      ? round(scored.reduce((sum, component) => sum + (component.score * component.appliedWeight) / 100, 0), 1)
      : null;
    const confidence = confidenceFor(managerEvidence);
    const direction = derivePerformanceDirection(history, {
      managerTechnicianId: manager.managerTechnicianId,
      policyVersion: policy.version,
      directionDelta: policy.thresholds.directionDelta,
    });
    const technicians = new Map();
    for (const item of managerEvidence) {
      const key = text(item.order.technicianId || item.order.technician_id) || "unassigned";
      if (!technicians.has(key)) technicians.set(key, { technicianId: key === "unassigned" ? null : key, technicianName: text(item.order.technicianName) || "Unassigned", total: 0, completed: 0, carryForward: 0 });
      const row = technicians.get(key);
      row.total += 1;
      row.completed += item.outcome.completed ? 1 : 0;
      row.carryForward += item.outcome.completed ? 0 : 1;
    }
    return {
      ...manager,
      workload: managerWorkload,
      components,
      score,
      confidence,
      label: operationalLabel(score, confidence, policy),
      direction,
      technicians: [...technicians.values()],
      carryForward: managerEvidence.filter((item) => !item.outcome.completed).map((item) => ({
        id: item.order.id,
        requestNumber: item.order.requestNumber || "",
        cohort: item.cohort,
        outcome: item.outcome.key,
        reasonCategory: item.outcome.reasonCategory,
        risks: Object.entries(item.risks).filter(([, active]) => active).map(([key]) => key),
      })),
    };
  }).sort((left, right) => (left.label === "intervention_required" ? -1 : 0) - (right.label === "intervention_required" ? -1 : 0) || (left.score ?? -1) - (right.score ?? -1));

  return {
    operationalDate,
    workload,
    managerPerformance,
    policy: {
      id: policy.id,
      version: policy.version,
      weights: policy.weights,
      thresholds: policy.thresholds,
      emergencyResponseTargetMinutes: policy.emergencyResponseTargetMinutes,
      qualityPenaltyRates: policy.qualityPenaltyRates,
    },
    dataQuality: {
      totalOrders: evidence.length,
      unownedOrders: evidence.filter((item) => item.manager.managerKey === "unowned").length,
      unclassifiedOrders: evidence.filter((item) => item.cohort === "unclassified").length,
    },
  };
}
