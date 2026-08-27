import assert from "node:assert/strict";
import test from "node:test";
import {
  STAGING_API_URL,
  STAGING_FRONTEND_URL,
  parseStagingState,
  waitForStagingState,
} from "../scripts/wait-staging-state.mjs";

function statusResponse(status) {
  return { status };
}

test("state parser accepts only enabled and disabled", () => {
  assert.equal(parseStagingState("enabled"), "enabled");
  assert.equal(parseStagingState("disabled"), "disabled");
  assert.throws(
    () => parseStagingState("production"),
    /enabled or --state disabled/,
  );
});

test("enabled state requires consecutive direct and proxied API health checks", async () => {
  let apiCalls = 0;
  let frontendApiCalls = 0;
  const logs = [];
  const result = await waitForStagingState({
    state: "enabled",
    attempts: 5,
    consecutiveRequired: 2,
    intervalMs: 0,
    sleep: async () => {},
    log: (entry) => logs.push(entry),
    fetchImpl: async (url) => {
      if (String(url).startsWith(STAGING_API_URL)) {
        apiCalls += 1;
        return statusResponse(apiCalls === 1 ? 503 : 200);
      }
      assert.equal(String(url).startsWith(STAGING_FRONTEND_URL), true);
      if (String(url).includes("/api/footer")) {
        frontendApiCalls += 1;
        return statusResponse(frontendApiCalls < 2 ? 503 : 200);
      }
      return statusResponse(200);
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.attemptsUsed, 3);
  assert.equal(logs.length, 3);
});

test("disabled state fails closed unless the API repeatedly returns 503", async () => {
  await assert.rejects(
    waitForStagingState({
      state: "disabled",
      attempts: 2,
      consecutiveRequired: 2,
      intervalMs: 0,
      sleep: async () => {},
      log: () => {},
      fetchImpl: async () => statusResponse(200),
    }),
    /did not reach disabled state/,
  );
});

test("disabled state waits for the frontend API proxy to return 503", async () => {
  let frontendApiCalls = 0;
  const result = await waitForStagingState({
    state: "disabled",
    attempts: 4,
    consecutiveRequired: 2,
    intervalMs: 0,
    sleep: async () => {},
    log: () => {},
    fetchImpl: async (url) => {
      const value = String(url);
      if (value.startsWith(STAGING_API_URL)) return statusResponse(503);
      if (value.includes("/api/footer")) {
        frontendApiCalls += 1;
        return statusResponse(frontendApiCalls === 1 ? 200 : 503);
      }
      return statusResponse(200);
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.frontendApiStatus, 503);
  assert.equal(result.attemptsUsed, 3);
});
