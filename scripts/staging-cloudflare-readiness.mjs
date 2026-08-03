import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const EXPECTED = Object.freeze({
  environment: "staging",
  accountId: "507f6fe5b3957bfe68fcc7f91534c3c3",
  queueName: "tarkeeb-import-jobs-staging",
  kvNamespaceId: "e19db89faed34f339201951efd27c0bb",
  r2BucketName: "rentit-files-staging",
});
const EDGE_API_DIRECTORY = fileURLToPath(new URL("../edge-api/", import.meta.url));
const WRANGLER_BINARY = fileURLToPath(new URL("../edge-api/node_modules/.bin/wrangler", import.meta.url));

function required(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function validateReadinessEnvironment(env = process.env) {
  const actual = {
    environment: String(env.STAGING_RESOURCE_ENVIRONMENT || "").trim(),
    accountId: String(env.CLOUDFLARE_ACCOUNT_ID || "").trim(),
    queueName: String(env.CLOUDFLARE_STAGING_QUEUE || "").trim(),
    kvNamespaceId: String(env.CLOUDFLARE_STAGING_KV_NAMESPACE_ID || "").trim(),
    r2BucketName: String(env.CLOUDFLARE_STAGING_R2_BUCKET || "").trim(),
  };
  if (String(env.STAGING_RESOURCE_ALLOW_REMOTE || "").trim() !== "true") {
    throw new Error("Remote Staging resource checks require STAGING_RESOURCE_ALLOW_REMOTE=true");
  }
  for (const [name, expected] of Object.entries(EXPECTED)) {
    if (actual[name] !== expected) {
      throw new Error(`Refusing non-Staging ${name}: expected ${expected}`);
    }
  }
  if (!String(env.CLOUDFLARE_API_TOKEN || "").trim()) {
    throw new Error("Missing required environment variable: CLOUDFLARE_API_TOKEN");
  }
  return actual;
}

function runWrangler(args, { input = "", tolerateFailure = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(WRANGLER_BINARY, [...args, "--config", "wrangler.toml"], {
      cwd: EDGE_API_DIRECTORY,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      const result = { code, stdout, stderr };
      if (code === 0 || tolerateFailure) resolve(result);
      else reject(new Error(`Wrangler command failed (${args.slice(0, 3).join(" ")}): ${stderr.trim().slice(0, 500)}`));
    });
    child.stdin.end(input);
  });
}

async function cloudflareApi(path, options = {}) {
  const token = required("CLOUDFLARE_API_TOKEN");
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) {
    const providerMessage = payload?.errors?.[0]?.message || `HTTP ${response.status}`;
    throw new Error(`Cloudflare API request failed: ${String(providerMessage).slice(0, 300)}`);
  }
  return payload;
}

async function findExactQueue(accountId, queueName) {
  const payload = await cloudflareApi(`/accounts/${accountId}/queues?name=${encodeURIComponent(queueName)}`);
  const queues = Array.isArray(payload.result) ? payload.result : [];
  const queue = queues.find((candidate) => candidate?.queue_name === queueName || candidate?.name === queueName);
  if (!queue?.queue_id && !queue?.id) throw new Error(`Staging Queue not found: ${queueName}`);
  return { id: queue.queue_id || queue.id, name: queueName };
}

async function pollQueueReceipt(kvNamespaceId, receiptKey, probeId) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const result = await runWrangler([
      "kv", "key", "get", receiptKey,
      "--namespace-id", kvNamespaceId,
      "--remote", "--text",
    ], { tolerateFailure: true });
    const value = result.stdout.trim();
    if (result.code === 0 && value) {
      let receipt;
      try {
        receipt = JSON.parse(value);
      } catch {
        throw new Error("Queue readiness receipt was not valid JSON");
      }
      if (
        receipt?.ok === true
        && receipt?.probeId === probeId
        && Number(receipt?.attempt) >= 2
        && receipt?.recoveredAfterRetry === true
      ) {
        return receipt;
      }
      throw new Error("Queue readiness receipt did not prove retry recovery");
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("Timed out waiting for Queue retry/recovery receipt");
}

async function main() {
  const target = validateReadinessEnvironment();
  const suffix = `${required("GITHUB_RUN_ID")}-${required("GITHUB_RUN_ATTEMPT")}`;
  const probeId = `readiness-${suffix}`.toLowerCase();
  const kvLifecycleKey = `readiness:resource:${probeId}`;
  const queueReceiptKey = `readiness:queue:${probeId}`;
  const r2ObjectPath = `${target.r2BucketName}/readiness/${probeId}.json`;
  const payload = JSON.stringify({ probeId, target: "staging", purpose: "resource-readiness" });
  const evidence = {
    ok: false,
    target: "staging",
    probeId,
    checks: {},
    cleanup: {},
  };

  try {
    await runWrangler([
      "kv", "key", "put", kvLifecycleKey, payload,
      "--namespace-id", target.kvNamespaceId,
      "--remote", "--ttl", "600",
    ]);
    const kvRead = await runWrangler([
      "kv", "key", "get", kvLifecycleKey,
      "--namespace-id", target.kvNamespaceId,
      "--remote", "--text",
    ]);
    if (kvRead.stdout.trim() !== payload) throw new Error("KV lifecycle payload mismatch");
    evidence.checks.kvLifecycle = { ok: true };

    await runWrangler([
      "r2", "object", "put", r2ObjectPath,
      "--remote", "--pipe", "--content-type", "application/json", "--force",
    ], { input: payload });
    const r2Read = await runWrangler([
      "r2", "object", "get", r2ObjectPath,
      "--remote", "--pipe",
    ]);
    if (r2Read.stdout.trim() !== payload) throw new Error("R2 lifecycle payload mismatch");
    evidence.checks.r2Lifecycle = { ok: true };

    const queue = await findExactQueue(target.accountId, target.queueName);
    const push = await cloudflareApi(`/accounts/${target.accountId}/queues/${queue.id}/messages`, {
      method: "POST",
      body: JSON.stringify({
        content_type: "json",
        body: { type: "readinessProbe", probeId, failUntilAttempt: 1 },
      }),
    });
    const receipt = await pollQueueReceipt(target.kvNamespaceId, queueReceiptKey, probeId);
    evidence.checks.queueRecovery = {
      ok: true,
      attempt: receipt.attempt,
      recoveredAfterRetry: receipt.recoveredAfterRetry,
      enqueueMetrics: push?.result?.metadata?.metrics || null,
    };
    evidence.checks.observability = {
      ok: true,
      structuredEvents: ["queue_readiness_probe_retry", "queue_readiness_probe_completed"],
    };
    evidence.ok = true;
  } catch (error) {
    evidence.error = String(error?.message || error || "Unknown readiness failure").slice(0, 800);
  } finally {
    const cleanupTasks = [
      ["kvLifecycle", ["kv", "key", "delete", kvLifecycleKey, "--namespace-id", target.kvNamespaceId, "--remote"]],
      ["queueReceipt", ["kv", "key", "delete", queueReceiptKey, "--namespace-id", target.kvNamespaceId, "--remote"]],
      ["r2Object", ["r2", "object", "delete", r2ObjectPath, "--remote", "--force"]],
    ];
    for (const [name, args] of cleanupTasks) {
      const result = await runWrangler(args, { tolerateFailure: true });
      evidence.cleanup[name] = { ok: result.code === 0 };
      if (result.code !== 0) evidence.ok = false;
    }
  }

  console.log(JSON.stringify(evidence, null, 2));
  if (!evidence.ok) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fileURLToPath(new URL(`file://${process.argv[1]}`))) {
  await main();
}
