import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { isCloudflareEdgeBlock, readSmokeWindowValue, stagingEdgeHeaders } from "./staging-edge-window.mjs";
import { STAGING_API_URL } from "./wait-staging-state.mjs";

/**
 * Decides whether the scheduled Staging gate can measure anything.
 * - paused:   no smoke-window value is configured. Staging is closed at the edge by owner
 *             decision, so the gate cannot reach it; this is not an SLO breach.
 * - refused:  a value is configured but the edge still blocks it (rotated or expired).
 * - ready:    the request reached the Worker; the gate runs.
 */
export async function checkStagingEdge({ env = process.env, fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
  if (!readSmokeWindowValue(env)) {
    return { state: "paused", reason: "STAGING_SMOKE_WINDOW_HEADER is not configured; Staging is closed at the Cloudflare edge." };
  }
  let response;
  try {
    response = await fetchImpl(`${STAGING_API_URL}/api/footer?edge_check=${Date.now()}`, {
      headers: stagingEdgeHeaders(env),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { state: "unreachable", reason: String(error?.message || error).slice(0, 160) };
  }
  if (await isCloudflareEdgeBlock(response)) {
    return { state: "refused", status: response.status, reason: "The Cloudflare edge refused the configured smoke-window header (rotated or expired)." };
  }
  return { state: "ready", status: response.status };
}

async function main() {
  const result = await checkStagingEdge();
  console.log(JSON.stringify(result));
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `ready=${result.state === "ready"}\n`);
  if (result.state === "paused") {
    console.log(`::warning title=Staging gate paused::${result.reason} Add the secret to the staging environment to resume measurements.`);
    return;
  }
  if (result.state !== "ready") {
    console.log(`::error title=Staging edge check failed::${result.reason}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(JSON.stringify({ ok: false, error: String(error?.message || error) }));
    process.exit(1);
  });
}
