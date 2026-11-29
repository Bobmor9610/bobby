import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { stagingEdgeHeaders } from "./staging-edge-window.mjs";

export const STAGING_FRONTEND_URL = "https://staging.trkeebpro.app";
export const STAGING_API_URL = "https://api-staging.trkeebpro.app";

const expectedApiStatus = Object.freeze({ enabled: 200, disabled: 503 });

export function parseStagingState(value) {
  const state = String(value || "")
    .trim()
    .toLowerCase();
  if (!Object.hasOwn(expectedApiStatus, state)) {
    throw new Error("Expected --state enabled or --state disabled.");
  }
  return state;
}

function readIntegerOption(args, name, fallback, { min, max }) {
  const prefix = `--${name}=`;
  const raw = args
    .find((argument) => argument.startsWith(prefix))
    ?.slice(prefix.length);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`--${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

async function responseStatus(fetchImpl, url, timeoutMs, headers = {}) {
  try {
    const response = await fetchImpl(url, {
      headers,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.status;
  } catch {
    return 0;
  }
}

export async function waitForStagingState({
  state,
  attempts = 20,
  consecutiveRequired = 5,
  intervalMs = 2_000,
  timeoutMs = 10_000,
  fetchImpl = fetch,
  sleep = (duration) => new Promise((resolve) => setTimeout(resolve, duration)),
  log = console.log,
  headers = stagingEdgeHeaders(),
} = {}) {
  const normalizedState = parseStagingState(state);
  const requiredApiStatus = expectedApiStatus[normalizedState];
  let consecutive = 0;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const nonce = `${Date.now()}-${attempt}`;
    const [apiStatus, frontendApiStatus, frontendStatus] = await Promise.all([
      responseStatus(
        fetchImpl,
        `${STAGING_API_URL}/api/footer?release_gate=${nonce}`,
        timeoutMs,
        headers,
      ),
      responseStatus(
        fetchImpl,
        `${STAGING_FRONTEND_URL}/api/footer?release_gate=${nonce}`,
        timeoutMs,
        headers,
      ),
      responseStatus(
        fetchImpl,
        `${STAGING_FRONTEND_URL}/signin?release_gate=${nonce}`,
        timeoutMs,
        headers,
      ),
    ]);
    const healthy =
      apiStatus === requiredApiStatus &&
      frontendApiStatus === requiredApiStatus &&
      frontendStatus === 200;
    consecutive = healthy ? consecutive + 1 : 0;
    log(
      JSON.stringify({
        attempt,
        state: normalizedState,
        apiStatus,
        frontendApiStatus,
        frontendStatus,
        consecutive,
        consecutiveRequired,
      }),
    );

    if (consecutive >= consecutiveRequired) {
      return {
        ok: true,
        state: normalizedState,
        apiStatus,
        frontendApiStatus,
        frontendStatus,
        attemptsUsed: attempt,
      };
    }
    if (attempt < attempts) await sleep(intervalMs);
  }

  throw new Error(
    `Staging did not reach ${normalizedState} state after ${attempts} checks ` +
      `(expected direct/proxied API ${requiredApiStatus} and frontend 200).`,
  );
}

async function main() {
  const args = process.argv.slice(2);
  const stateArgument = args.find((argument) =>
    argument.startsWith("--state="),
  );
  const state = parseStagingState(stateArgument?.slice("--state=".length));
  const result = await waitForStagingState({
    state,
    attempts: readIntegerOption(args, "attempts", 20, { min: 1, max: 60 }),
    consecutiveRequired: readIntegerOption(args, "consecutive", 5, {
      min: 1,
      max: 10,
    }),
    intervalMs: readIntegerOption(args, "interval-ms", 2_000, {
      min: 250,
      max: 10_000,
    }),
    timeoutMs: readIntegerOption(args, "timeout-ms", 10_000, {
      min: 1_000,
      max: 30_000,
    }),
  });
  console.log(JSON.stringify(result));
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(
      JSON.stringify({ ok: false, error: String(error?.message || error) }),
    );
    process.exit(1);
  });
}
