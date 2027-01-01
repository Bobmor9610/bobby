import { getDatabase } from "../db/index.js";
import { orderGuardFailure } from "./customerPaidOrdersInput.js";

const MAX_OUTBOX_DISPATCH = 500;
const QUEUE_BATCH_SIZE = 100;

export function buildAssignmentRequestContext(request) {
  return {
    requestId: String(request?.headers?.get("X-Request-ID") || request?.headers?.get("CF-Ray") || "").slice(0, 100),
    ipAddress: String(request?.headers?.get("CF-Connecting-IP") || request?.headers?.get("X-Forwarded-For") || "")
      .split(",")[0]
      .trim()
      .slice(0, 80),
    userAgent: String(request?.headers?.get("User-Agent") || "").slice(0, 300),
  };
}

const isPaidReassignLock = (error) => orderGuardFailure(error)?.code === "CPO_REASSIGN_AFTER_SUBMIT";

// A paid order with a live payment request cannot change technician, and the database refuses the whole batch
// for one such row. Then apply the items one by one and report the locked ones as skipped.
export async function applySkippingPaidOrders(apply, batch, itemsKey = "assignments") {
  try {
    return await apply(batch);
  } catch (error) {
    if (!isPaidReassignLock(error)) throw error;
  }
  const withoutReviews = batch.reviews ? { reviews: [] } : {};
  const parts = batch[itemsKey].map((item) => ({ ...batch, ...withoutReviews, [itemsKey]: [item] }));
  if (batch.reviews?.length) parts.push({ ...batch, [itemsKey]: [] });
  const merged = { [itemsKey]: [], ...withoutReviews, skipped: [] };
  for (const part of parts) {
    try {
      const result = await apply(part);
      for (const key of Object.keys(merged)) merged[key].push(...(result?.[key] || []));
    } catch (error) {
      if (!isPaidReassignLock(error)) throw error;
      merged.skipped.push({
        orderId: Number(part[itemsKey][0].orderId),
        operation: itemsKey === "unassignments" ? "unassignment" : "assignment",
        reason: "CPO_REASSIGN_AFTER_SUBMIT",
      });
    }
  }
  return merged;
}

export async function applyAutoAssignmentMutationPage(
  env,
  { assignments = [], reviews = [], actor = {}, requestContext = {} } = {},
  database = getDatabase(env)
) {
  if (typeof database?.operations?.applyAutoAssignmentBatch !== "function") {
    throw assignmentTransactionRpcRequiredError();
  }

  let batchResult;
  try {
    batchResult = await applySkippingPaidOrders(
      (batch) => database.operations.applyAutoAssignmentBatch(batch),
      { assignments, reviews, actor, requestContext },
    );
  } catch (error) {
    if (error?.code === "ASSIGNMENT_TRANSACTION_RPC_REQUIRED") {
      error.status = 503;
    }
    throw error;
  }
  const appliedAssignments = Array.isArray(batchResult?.assignments) ? batchResult.assignments : [];
  const appliedReviews = Array.isArray(batchResult?.reviews) ? batchResult.reviews : [];
  const skipped = Array.isArray(batchResult?.skipped) ? batchResult.skipped : [];
  const duplicateReviewCount = skipped.filter((item) => item?.reason === "duplicate_review").length;
  const dispatch = appliedAssignments.length
    ? await dispatchAssignmentPushOutbox(env, {
        outboxIds: appliedAssignments.map((item) => item?.outboxId),
        requestId: requestContext?.requestId,
      }, database)
    : { status: "complete", enqueuedCount: 0, pendingCount: 0 };

  return {
    assignments: appliedAssignments,
    reviews: appliedReviews,
    skipped,
    skippedMutationCount: skipped.length,
    duplicateReviewCount,
    appliedReviewCount: appliedReviews.length,
    pushDispatchStatus: dispatch.status,
    pushQueuedCount: dispatch.enqueuedCount,
    pushPendingCount: dispatch.pendingCount,
  };
}

function assignmentTransactionRpcRequiredError() {
  const error = new Error("Required assignment transaction RPC is unavailable");
  error.status = 503;
  error.code = "ASSIGNMENT_TRANSACTION_RPC_REQUIRED";
  return error;
}

export async function dispatchAssignmentPushOutbox(
  env,
  { outboxIds = null, limit = MAX_OUTBOX_DISPATCH, requestId = "" } = {},
  database = getDatabase(env)
) {
  const requestedLimit = Number(limit);
  const boundedLimit = Number.isInteger(requestedLimit) && requestedLimit > 0
    ? Math.min(MAX_OUTBOX_DISPATCH, requestedLimit)
    : MAX_OUTBOX_DISPATCH;
  const candidates = outboxIds === null
    ? await database.operations.listPendingAssignmentPushOutbox({ limit: boundedLimit })
    : outboxIds;
  const normalizedIds = [];
  const seen = new Set();
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const rawId = candidate && typeof candidate === "object" ? candidate.outboxId : candidate;
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    normalizedIds.push(id);
    if (normalizedIds.length >= boundedLimit) break;
  }

  const queue = env?.IMPORT_JOBS_QUEUE;
  if (!queue || typeof queue.sendBatch !== "function") {
    const result = {
      status: "unavailable",
      consideredCount: normalizedIds.length,
      enqueuedCount: 0,
      recordedCount: 0,
      pendingCount: normalizedIds.length,
      failedBatchIndex: null,
      failedStage: "queue",
    };
    logAssignmentPushDispatch(result, requestId);
    return result;
  }

  const normalizedRequestId = String(requestId || "").slice(0, 100);
  let enqueuedCount = 0;
  let recordedCount = 0;
  let failedBatchIndex = null;
  let failedStage = null;
  let pendingStartIndex = normalizedIds.length;
  for (let index = 0; index < normalizedIds.length; index += QUEUE_BATCH_SIZE) {
    const batchIndex = index / QUEUE_BATCH_SIZE;
    const chunkIds = normalizedIds.slice(index, index + QUEUE_BATCH_SIZE);
    const messages = chunkIds.map((outboxId) => ({
      body: {
        type: "assignmentPushOutbox",
        outboxId,
        requestId: normalizedRequestId,
      },
    }));
    try {
      await queue.sendBatch(messages);
    } catch {
      failedBatchIndex = batchIndex;
      failedStage = "queue";
      pendingStartIndex = index;
      break;
    }
    enqueuedCount += chunkIds.length;

    try {
      const bookkeeping = await database.operations.recordAssignmentPushEnqueued({ outboxIds: chunkIds });
      const chunkRecordedCount = Number(bookkeeping?.recordedCount);
      if (Number.isSafeInteger(chunkRecordedCount) && chunkRecordedCount > 0) {
        recordedCount += Math.min(chunkIds.length, chunkRecordedCount);
      }
    } catch {
      failedBatchIndex = batchIndex;
      failedStage = "bookkeeping";
      pendingStartIndex = index;
      break;
    }
  }

  const result = {
    status: failedBatchIndex === null ? "complete" : "partial",
    consideredCount: normalizedIds.length,
    enqueuedCount,
    recordedCount,
    pendingCount: normalizedIds.length - pendingStartIndex,
    failedBatchIndex,
    failedStage,
  };
  logAssignmentPushDispatch(result, requestId);
  return result;
}

export async function enqueueAssignmentPushNotifications(
  env,
  appliedAssignments = [],
  context = {},
  database = getDatabase(env)
) {
  const result = await dispatchAssignmentPushOutbox(env, {
    outboxIds: (Array.isArray(appliedAssignments) ? appliedAssignments : []).map((item) => item?.outboxId),
    requestId: context.requestId,
  }, database);
  return result.enqueuedCount;
}

function logAssignmentPushDispatch(result, requestId) {
  console.info("assignment_push_outbox_dispatch", {
    requestId: String(requestId || "").slice(0, 100),
    status: result.status,
    consideredCount: result.consideredCount,
    enqueuedCount: result.enqueuedCount,
    recordedCount: result.recordedCount,
    pendingCount: result.pendingCount,
    failedBatchIndex: result.failedBatchIndex,
    failedStage: result.failedStage,
  });
}
