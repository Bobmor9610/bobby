import assert from "node:assert/strict";
import test from "node:test";
import { checkStagingEdge } from "../scripts/check-staging-edge.mjs";
import { STAGING_SMOKE_WINDOW_HEADER_NAME, isCloudflareEdgeBlock, stagingEdgeHeaders, stagingEdgeHeadersForUrl } from "../scripts/staging-edge-window.mjs";
import { waitForStagingState } from "../scripts/wait-staging-state.mjs";

const blockPage = () => new Response("<title>Attention Required! | Cloudflare</title><div id=\"cf-error-details\">blocked</div>", {
  status: 403, headers: { server: "cloudflare", "content-type": "text/html" },
});

test("no window value: no header, and the gate pauses without calling Staging", async () => {
  assert.deepEqual(stagingEdgeHeaders({}), {});
  let calls = 0;
  const result = await checkStagingEdge({ env: {}, fetchImpl: async () => { calls += 1; return blockPage(); } });
  assert.equal(result.state, "paused");
  assert.equal(calls, 0);
});

test("a configured window value is sent as the edge header", async () => {
  const env = { STAGING_SMOKE_WINDOW_HEADER: " synthetic-window " };
  assert.deepEqual(stagingEdgeHeaders(env), { [STAGING_SMOKE_WINDOW_HEADER_NAME]: "synthetic-window" });
  let sent;
  const result = await checkStagingEdge({ env, fetchImpl: async (_url, init) => { sent = init.headers; return new Response("{}", { status: 503 }); } });
  assert.equal(result.state, "ready");
  assert.equal(sent[STAGING_SMOKE_WINDOW_HEADER_NAME], "synthetic-window");
});

test("the credential is scoped to the two Staging hosts", () => {
  const env = { STAGING_SMOKE_WINDOW_HEADER: "synthetic-window" };
  assert.deepEqual(stagingEdgeHeadersForUrl("/api/footer", env), { [STAGING_SMOKE_WINDOW_HEADER_NAME]: "synthetic-window" });
  assert.deepEqual(stagingEdgeHeadersForUrl("https://api-staging.trkeebpro.app/api/footer", env), { [STAGING_SMOKE_WINDOW_HEADER_NAME]: "synthetic-window" });
  assert.deepEqual(stagingEdgeHeadersForUrl("https://vujcasxqmzltfmstijwu.supabase.co/auth/v1/token", env), {});
  assert.deepEqual(stagingEdgeHeadersForUrl("https://trkeebpro.app", env), {});
  assert.deepEqual(stagingEdgeHeadersForUrl("https://staging.trkeebpro.app:8443/", env), {});
});

test("an edge block with a configured value is a failure, and only the Cloudflare page counts as a block", async () => {
  const result = await checkStagingEdge({ env: { STAGING_SMOKE_WINDOW_HEADER: "old" }, fetchImpl: async () => blockPage() });
  assert.equal(result.state, "refused");
  assert.equal(await isCloudflareEdgeBlock(new Response("{\"message\":\"Field access required\"}", { status: 403, headers: { server: "cloudflare" } })), false);
  assert.equal(await isCloudflareEdgeBlock(new Response("x", { status: 503, headers: { server: "cloudflare" } })), false);
});

test("the locked-state wait sends the window header on every probe", async () => {
  const seen = [];
  await waitForStagingState({
    state: "disabled", attempts: 1, consecutiveRequired: 1, intervalMs: 0, sleep: async () => {}, log: () => {},
    headers: { [STAGING_SMOKE_WINDOW_HEADER_NAME]: "synthetic-window" },
    fetchImpl: async (url, init) => {
      seen.push(init.headers[STAGING_SMOKE_WINDOW_HEADER_NAME]);
      return { status: String(url).includes("/api/footer") ? 503 : 200 };
    },
  });
  assert.deepEqual(seen, ["synthetic-window", "synthetic-window", "synthetic-window"]);
});
