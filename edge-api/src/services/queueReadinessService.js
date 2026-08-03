const READINESS_PROBE_TYPE = "readinessProbe";
const READINESS_PROBE_ID_PATTERN = /^readiness-[a-z0-9][a-z0-9-]{7,79}$/;
const READINESS_RECEIPT_TTL_SECONDS = 600;

export function queueReadinessReceiptKey(probeId) {
  return `readiness:queue:${probeId}`;
}

export async function handleQueueReadinessProbe(message, env = {}) {
  if (String(message?.body?.type || "").trim() !== READINESS_PROBE_TYPE) {
    return false;
  }

  const probeId = String(message?.body?.probeId || "").trim().toLowerCase();
  const attempt = Math.max(1, Math.floor(Number(message?.attempts || 1)));

  if (String(env.ENVIRONMENT || "").trim().toLowerCase() !== "staging") {
    console.error(JSON.stringify({
      event: "queue_readiness_probe_rejected",
      reason: "non_staging_environment",
      attempt,
    }));
    message.ack();
    return true;
  }

  if (!READINESS_PROBE_ID_PATTERN.test(probeId)) {
    console.error(JSON.stringify({
      event: "queue_readiness_probe_rejected",
      reason: "invalid_probe_id",
      attempt,
    }));
    message.ack();
    return true;
  }

  const failUntilAttempt = Number(message?.body?.failUntilAttempt) === 1 ? 1 : 0;
  if (attempt <= failUntilAttempt) {
    console.warn(JSON.stringify({
      event: "queue_readiness_probe_retry",
      probeId,
      attempt,
      retryDelaySeconds: 1,
    }));
    message.retry({ delaySeconds: 1 });
    return true;
  }

  const receiptKv = env.MONITORING_KV || env.LICENSE_KV;
  if (!receiptKv) {
    console.error(JSON.stringify({
      event: "queue_readiness_probe_failed",
      probeId,
      attempt,
      reason: "receipt_kv_unavailable",
    }));
    message.retry({ delaySeconds: 5 });
    return true;
  }

  const receipt = {
    ok: true,
    probeId,
    attempt,
    recoveredAfterRetry: failUntilAttempt === 1 && attempt > failUntilAttempt,
    completedAt: new Date().toISOString(),
  };
  try {
    await receiptKv.put(queueReadinessReceiptKey(probeId), JSON.stringify(receipt), {
      expirationTtl: READINESS_RECEIPT_TTL_SECONDS,
    });
    console.log(JSON.stringify({
      event: "queue_readiness_probe_completed",
      probeId,
      attempt,
      recoveredAfterRetry: receipt.recoveredAfterRetry,
    }));
    message.ack();
  } catch (error) {
    console.error(JSON.stringify({
      event: "queue_readiness_probe_failed",
      probeId,
      attempt,
      reason: "receipt_write_failed",
      error: String(error?.message || error || "").slice(0, 200),
    }));
    message.retry({ delaySeconds: 5 });
  }
  return true;
}
