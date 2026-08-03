import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getStableVersionId } from "../scripts/cloudflare-deployment-state.mjs";

const versionId = "11111111-2222-4333-8444-555555555555";

describe("Cloudflare production rollback state", () => {
  it("accepts one version receiving all traffic", () => {
    assert.equal(
      getStableVersionId({
        versions: [{ version_id: versionId, percentage: 100 }],
      }),
      versionId,
    );
  });

  it("fails closed for split traffic", () => {
    assert.throws(
      () =>
        getStableVersionId({
          versions: [
            { version_id: versionId, percentage: 50 },
            {
              version_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
              percentage: 50,
            },
          ],
        }),
      /exactly one active version/,
    );
  });

  it("rejects malformed or partial deployment state", () => {
    assert.throws(
      () =>
        getStableVersionId({
          versions: [{ version_id: versionId, percentage: 99 }],
        }),
      /100%/,
    );
    assert.throws(
      () =>
        getStableVersionId({
          versions: [{ version_id: "latest", percentage: 100 }],
        }),
      /invalid rollback/,
    );
  });
});
