import { getDatabase } from "../db/index.js";
import { dispatchAssignmentPushOutbox } from "./assignmentBatchService.js";

const OUTBOX_LEASE_SECONDS = 120;
const LEASE_RETRY_SECONDS = 30;
const DELIVERY_RETRY_SECONDS = 60;
const REPLAY_LIMIT = 500;

export async function handleAssignmentPushOutboxMessage(message, env, deps = {}) {
  const logger = deps.logger || console;
  const database = deps.database || getDatabase(env);
  const outboxId = Number(message?.body?.outboxId || 0);
  const requestId = String(message?.body?.requestId || "").slice(0, 100);
  const randomUUID = deps.randomUUID || (() => crypto.randomUUID());
  const leaseToken = randomUUID();
  let claim;
  try {
    claim = await database.operations.claimAssignmentPushOutbox({
      outboxId,
      leaseToken,
      leaseSeconds: OUTBOX_LEASE_SECONDS,
    });
  } catch {
    log(logger, "error", "assignment_push_claim_failed", { requestId, outboxId });
    retryMessage(message, DELIVERY_RETRY_SECONDS);
    return;
  }

  if (!claim?.claimed) {
    if (["terminal", "exhausted"].includes(claim?.reason)) {
      log(logger, "info", claim.reason === "exhausted"
        ? "assignment_push_failed_permanent"
        : "assignment_push_already_terminal", { requestId, outboxId });
      message.ack();
      return;
    }
    log(logger, "info", "assignment_push_lease_busy", { requestId, outboxId });
    retryMessage(message, LEASE_RETRY_SECONDS);
    return;
  }

  let delivery;
  let providerError = "";
  const createdAt = Date.parse(claim.createdAt || "");
  const now = deps.now || Date.now;
  if (Number.isFinite(createdAt) && now() - createdAt > 24 * 60 * 60 * 1000) {
    delivery = { outcome: "permanent_failure" };
    providerError = "Notification expired before delivery (24h)";
  } else {
    try {
      delivery = await deps.sendPushToUser(env, Number(claim.userId), claim.payload || {});
    } catch {
      delivery = retryableDeliverySummary();
      providerError = "push delivery failed before classification";
    }
  }

  const normalized = normalizeDeliverySummary(delivery);
  const finishOutcome = normalized.outcome === "retryable_failure"
    ? "retry"
    : normalized.outcome;
  let finished;
  try {
    finished = await database.operations.finishAssignmentPushOutbox({
      outboxId: Number(claim.outboxId || outboxId),
      leaseToken: String(claim.leaseToken || leaseToken),
      outcome: finishOutcome,
      deliverySummary: normalized,
      error: providerError.slice(0, 500),
      retryDelaySeconds: DELIVERY_RETRY_SECONDS,
    });
  } catch {
    log(logger, "error", "assignment_push_finish_failed", { requestId, outboxId });
    retryMessage(message, LEASE_RETRY_SECONDS);
    return;
  }

  if (!finished) {
    log(logger, "info", "assignment_push_lease_lost", { requestId, outboxId });
    retryMessage(message, LEASE_RETRY_SECONDS);
    return;
  }

  if (String(finished.status) === "failed_permanent") {
    log(logger, "error", "assignment_push_failed_permanent", {
      requestId,
      outboxId,
      attemptCount: boundedCount(finished.attemptCount),
    });
    message.ack();
    return;
  }

  if (finishOutcome === "retry") {
    log(logger, "info", "assignment_push_retry_scheduled", {
      requestId,
      outboxId,
      attemptCount: boundedCount(finished.attemptCount),
    });
    retryMessage(message, DELIVERY_RETRY_SECONDS);
    return;
  }

  const event = finishOutcome === "delivered"
    ? "assignment_push_delivered"
    : finishOutcome === "no_recipients"
      ? "assignment_push_no_recipients"
      : "assignment_push_failed_permanent";
  log(logger, finishOutcome === "permanent_failure" ? "error" : "info", event, {
    requestId,
    outboxId,
    attemptCount: boundedCount(finished.attemptCount),
  });
  message.ack();
}

export async function handleLegacyAssignmentPushMessage(message, env, deps = {}) {
  const logger = deps.logger || console;
  const requestId = String(message?.body?.requestId || "").slice(0, 100);
  let delivery;
  try {
    const userId = Number(message?.body?.userId || 0);
    delivery = userId > 0
      ? await deps.sendPushToUser(env, userId, message?.body?.payload || {})
      : { outcome: "no_recipients" };
  } catch {
    delivery = { outcome: "retryable_failure" };
  }

  const outcome = normalizeDeliveryOutcome(delivery?.outcome);
  if (outcome === "retryable_failure") {
    log(logger, "error", "assignment_push_legacy_retry_scheduled", { requestId });
    retryMessage(message, DELIVERY_RETRY_SECONDS);
    return;
  }
  const event = outcome === "delivered"
    ? "assignment_push_delivered"
    : outcome === "no_recipients"
      ? "assignment_push_no_recipients"
      : "assignment_push_failed_permanent";
  log(logger, outcome === "permanent_failure" ? "error" : "info", event, { requestId, legacy: true });
  message.ack();
}

export function dispatchPendingAssignmentPushOutbox(env, { limit = REPLAY_LIMIT } = {}, database = getDatabase(env)) {
  return dispatchAssignmentPushOutbox(env, { limit: Math.min(REPLAY_LIMIT, Math.max(1, Number(limit) || REPLAY_LIMIT)) }, database);
}

export function scheduleAssignmentPushOutboxReplay(ctx, env, deps = {}) {
  const logger = deps.logger || console;
  const dispatch = deps.dispatch || dispatchPendingAssignmentPushOutbox;
  const task = Promise.resolve()
    .then(() => dispatch(env, { limit: REPLAY_LIMIT }))
    .catch(() => log(logger, "error", "assignment_push_replay_failed", {}));
  ctx.waitUntil(task);
}

function retryMessage(message, delaySeconds) {
  message.retry({ delaySeconds: Math.min(3600, Math.max(1, Math.floor(Number(delaySeconds) || 1))) });
}

function normalizeDeliveryOutcome(outcome) {
  return ["delivered", "no_recipients", "retryable_failure", "permanent_failure"].includes(outcome)
    ? outcome
    : "retryable_failure";
}

function normalizeDeliverySummary(summary = {}) {
  return {
    outcome: normalizeDeliveryOutcome(summary.outcome),
    sentCount: boundedCount(summary.sentCount),
    recipientCount: boundedCount(summary.recipientCount),
    invalidRecipientCount: boundedCount(summary.invalidRecipientCount),
    retryableFailureCount: boundedCount(summary.retryableFailureCount),
    permanentFailureCount: boundedCount(summary.permanentFailureCount),
    channels: {
      webPush: normalizeChannelSummary(summary.channels?.webPush),
      fcm: normalizeChannelSummary(summary.channels?.fcm),
    },
  };
}

function normalizeChannelSummary(channel = {}) {
  return {
    outcome: normalizeDeliveryOutcome(channel.outcome),
    sentCount: boundedCount(channel.sentCount),
    recipientCount: boundedCount(channel.recipientCount),
    invalidRecipientCount: boundedCount(channel.invalidRecipientCount),
    retryableFailureCount: boundedCount(channel.retryableFailureCount),
    permanentFailureCount: boundedCount(channel.permanentFailureCount),
  };
}

function retryableDeliverySummary() {
  return {
    outcome: "retryable_failure",
    retryableFailureCount: 1,
    channels: {},
  };
}

function boundedCount(value) {
  const count = Number(value);
  return Number.isSafeInteger(count) && count > 0 ? Math.min(1_000_000, count) : 0;
}

function log(logger, level, event, metadata) {
  const writer = typeof logger?.[level] === "function" ? logger[level].bind(logger) : () => {};
  writer({ event, ...metadata });
}
