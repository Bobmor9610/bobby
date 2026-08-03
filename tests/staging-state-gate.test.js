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

test("enabled state requires consecutive API and frontend health checks", async () => {
  let apiCalls = 0;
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
      fetchImpl: async (url) =>
        statusResponse(String(url).startsWith(STAGING_API_URL) ? 200 : 200),
    }),
    /did not reach disabled state/,
  );
});
