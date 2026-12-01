import { classifyOrderFacts, classifyOrderCohort, classifyOrderOutcome, managerIdentity, riyadhClock } from "./dailyOrderFacts.js";

export { classifyOrderCohort, classifyOrderOutcome };

export const DAILY_PERFORMANCE_POLICY = Object.freeze({
  id: "daily-manager-performance",
  // Policy v3 (owner-approved 2026-11-30; docs/superpowers/specs/2026-12-01-daily-scoring-policy-v3-design.md).
  version: 3,
  weights: Object.freeze({
    daily_commitment_execution: 30,
    backlog_recovery: 20,
    emergency_response: 15,
    carry_forward_discipline: 20,
    closure_quality: 15,
  }),
  thresholds: Object.freeze({ onTrack: 80, watch: 60, directionDelta: 5 }),
  // Owner decision 2026-11-29: an emergency is handled when completed the same Riyadh day.
  emergencyRule: "completed_same_riyadh_day",
  // awaiting_reason is no longer a closure-quality penalty: carry_forward_discipline scores it.
  qualityPenaltyRates: Object.freeze({
    overdue_return: 30,
    sla_exceeded: 25,
    status_mismatch: 20,
    unassigned: 15,
    missing_schedule: 5,
    late_closure: 30,
  }),
  // Points per order carried past D (section 1): customer reason 0 (and excluded from the
  // execution and backlog denominators), operational reason 0.5, no reason 1, plus 0.5 when the
  // carried order is prior backlog.
  carryForwardPoints: Object.freeze({
    customer_reason: 0,
    operational_reason: 0.5,
    awaiting_reason: 1,
    prior_backlog_surcharge: 0.5,
  }),
});

const CUSTOMER_REASONS = new Set(["customer_canceled", "customer_deferred", "customer_unreachable"]);
// Not carried forward: the order ended on D for a reason other than cancellation.
export const NON_CARRY_OUTCOMES = new Set(["returned", "refunded", "other_terminal"]);

export function carryReasonClass(reasonCategory) {
  if (CUSTOMER_REASONS.has(reasonCategory)) return "customer_reason";
  if (reasonCategory === "operational_reason") return "operational_reason";
  return "awaiting_reason";
}

// The carry set of section 1: not completed on D and not ended by another terminal outcome.
function isCarried(item) {
  return !item.outcome.completed && !NON_CARRY_OUTCOMES.has(item.outcome.key);
}

// A carried order with a customer reason leaves the execution and backlog denominators.
function isCustomerExcluded(item) {
  return isCarried(item) && CUSTOMER_REASONS.has(item.outcome.reasonCategory);
}

function carryForwardEvidence(item, points) {
  const reasonClass = carryReasonClass(item.outcome.reasonCategory);
  const base = points[reasonClass] || 0;
  const surcharge = reasonClass !== "customer_reason" && item.cohort === "prior_backlog" ? points.prior_backlog_surcharge : 0;
  return {
    id: item.order.id,
    requestNumber: item.order.requestNumber || "",
    cohort: item.cohort,
    outcome: item.outcome.key,
    reasonCategory: item.outcome.reasonCategory,
    reasonClass,
    priorBacklog: item.cohort === "prior_backlog",
    points: base + surcharge,
    excludedFromExecution: reasonClass === "customer_reason",
  };
}

const text = (value) => String(value ?? "").trim();
export const clampScore = (value, min = 0, max = 100) => Math.max(min, Math.min(max, Number(value) || 0));
export const ratioScore = (numerator, denominator) => denominator > 0 ? clampScore((numerator / denominator) * 100) : null;
const clamp = clampScore;
export const roundTo = (value, precision = 2) => {
  const factor = 10 ** precision;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
};
const round = roundTo;

function newWorkload() {
  return {
    total: 0,
    cohorts: { todayCommitments: 0, priorBacklog: 0, sameDayEmergencies: 0, unclassified: 0 },
    outcomes: { completed: 0, open: 0, canceled: 0, deferred: 0, returned: 0, refunded: 0, otherTerminal: 0, awaitingReason: 0 },
    reasons: { customerCanceled: 0, customerDeferred: 0, customerUnreachable: 0, operationalReason: 0, awaitingReason: 0 },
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
  if (outcome === "awaiting_reason") return "awaitingReason";
  return "otherTerminal";
}

function reasonCounterKey(reason) {
  return ({
    customer_canceled: "customerCanceled",
    customer_deferred: "customerDeferred",
    customer_unreachable: "customerUnreachable",
    operational_reason: "operationalReason",
    awaiting_reason: "awaitingReason",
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
  const counted = evidence.filter((item) => !isCustomerExcluded(item));
  const commitments = counted.filter((item) => item.cohort === "today_commitment");
  const backlog = counted.filter((item) => item.cohort === "prior_backlog");
  // Owner decision 2026-12-01: an emergency not completed on D with a customer reason is neither
  // handled nor unhandled; no reason or an operational reason still counts as unhandled.
  const emergencies = evidence.filter((item) => item.cohort === "same_day_emergency"
    && !(!item.outcome.completed && CUSTOMER_REASONS.has(item.outcome.reasonCategory)));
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
  const emergencyHandled = emergencies.filter((item) => item.emergencyHandledSameDay).length;
  components.push(buildComponent({
    key: "emergency_response",
    baseWeight: policy.weights.emergency_response,
    numerator: emergencyHandled,
    denominator: emergencies.length,
    score: ratioScore(emergencyHandled, emergencies.length),
    status: emergencies.length ? "scored" : "not_applicable",
    reason: emergencies.length ? "" : "no_same_day_emergencies",
  }));
  if (policy.weights.carry_forward_discipline !== undefined) {
    const carried = evidence.filter(isCarried).map((item) => carryForwardEvidence(item, policy.carryForwardPoints || DAILY_PERFORMANCE_POLICY.carryForwardPoints));
    const points = carried.reduce((sum, item) => sum + item.points, 0);
    const carry = buildComponent({
      key: "carry_forward_discipline",
      baseWeight: policy.weights.carry_forward_discipline,
      // numerator/denominator: carry-forward points against the manager's order count.
      numerator: round(points),
      denominator: total,
      score: total ? clamp(100 * (1 - points / total)) : null,
      status: total ? "scored" : "not_applicable",
      reason: total ? "" : "no_workload",
    });
    carry.evidence = carried;
    components.push(carry);
  }
  const penalties = Object.entries(policy.qualityPenaltyRates).map(([key, rate]) => {
    const count = evidence.filter((item) => item.risks[key]).length;
    return { key, count, rate, points: total ? (count / total) * rate : 0 };
  });
  const qualityScore = total ? clamp(100 - penalties.reduce((sum, item) => sum + item.points, 0)) : null;
  const quality = buildComponent({
    key: "closure_quality",
    baseWeight: policy.weights.closure_quality,
    numerator: total - evidence.filter((item) => Object.keys(policy.qualityPenaltyRates).some((key) => item.risks[key])).length,
    denominator: total,
    score: qualityScore,
    status: total ? "scored" : "not_applicable",
    reason: total ? "" : "no_workload",
  });
  quality.penalties = penalties.map((item) => ({ ...item, points: round(item.points) }));
  // Completed on D, but at or after 22:00 Riyadh (section 2).
  quality.lateClosures = evidence.filter((item) => item.risks.late_closure).map((item) => ({
    id: item.order.id,
    requestNumber: item.order.requestNumber || "",
    completedAt: item.order.completedAt || "",
    completedAtRiyadh: riyadhClock(item.order.completedAt),
  }));
  components.push(quality);

  return redistributeComponentWeights(components);
}

// The weights of not_applicable components go to the scored ones in proportion to their base
// weights; the rounding drift lands on the last scored component so the applied weights sum to 100.
// Exported for the weekly and monthly aggregation (performancePeriods.js), which must weigh its
// summed components exactly as a day is weighed.
export function redistributeComponentWeights(components = []) {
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

// The overall score: the applied-weight sum of the scored components, one decimal; null when none.
export function weightedComponentScore(components = []) {
  const scored = components.filter((component) => component.status === "scored");
  return scored.length
    ? round(scored.reduce((sum, component) => sum + (component.score * component.appliedWeight) / 100, 0), 1)
    : null;
}

export function operationalLabelFor(score, thresholds = DAILY_PERFORMANCE_POLICY.thresholds) {
  if (score === null || score === undefined) return "insufficient_data";
  if (score >= thresholds.onTrack) return "on_track";
  if (score >= thresholds.watch) return "watch";
  return "intervention_required";
}

function confidenceFor(evidence) {
  const missingOwnership = evidence.filter((item) => item.manager.managerKey === "unowned").length;
  const unclassified = evidence.filter((item) => item.cohort === "unclassified").length;
  if (evidence.length >= 10 && !missingOwnership && !unclassified) return "high";
  if (evidence.length >= 5 && (missingOwnership + unclassified) / evidence.length <= 0.2) return "medium";
  return "low";
}

function operationalLabel(score, confidence, policy) {
  if (confidence === "low") return "insufficient_data";
  return operationalLabelFor(score, policy.thresholds);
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
    carryForwardPoints: { ...DAILY_PERFORMANCE_POLICY.carryForwardPoints, ...(input.carryForwardPoints || {}) },
  };
}

export function buildDailyManagerPerformance({ operationalDate = "", orders = [], history = [], policy: policyInput = {} } = {}) {
  const policy = mergePolicy(policyInput);
  const workload = newWorkload();
  const managerGroups = new Map();
  const evidence = orders.map((order) => {
    const facts = classifyOrderFacts(order, operationalDate);
    const manager = managerIdentity(order);
    const item = { order, cohort: facts.cohort, outcome: facts.outcome, manager, risks: facts.risks, emergencyHandledSameDay: facts.emergencyHandledSameDay };
    recordWorkload(workload, item);
    if (!managerGroups.has(manager.managerKey)) managerGroups.set(manager.managerKey, { manager, evidence: [] });
    managerGroups.get(manager.managerKey).evidence.push(item);
    return item;
  });

  const managerPerformance = [...managerGroups.values()].map(({ manager, evidence: managerEvidence }) => {
    const managerWorkload = newWorkload();
    managerEvidence.forEach((item) => recordWorkload(managerWorkload, item));
    const components = buildManagerComponents(managerEvidence, policy);
    const score = weightedComponentScore(components);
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
      emergencyRule: policy.emergencyRule,
      qualityPenaltyRates: policy.qualityPenaltyRates,
      carryForwardPoints: policy.carryForwardPoints,
    },
    dataQuality: {
      totalOrders: evidence.length,
      unownedOrders: evidence.filter((item) => item.manager.managerKey === "unowned").length,
      unclassifiedOrders: evidence.filter((item) => item.cohort === "unclassified").length,
    },
  };
}
