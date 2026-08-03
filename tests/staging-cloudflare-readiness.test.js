import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateReadinessEnvironment } from "../scripts/staging-cloudflare-readiness.mjs";

const validEnvironment = {
  STAGING_RESOURCE_ALLOW_REMOTE: "true",
  STAGING_RESOURCE_ENVIRONMENT: "staging",
  CLOUDFLARE_ACCOUNT_ID: "507f6fe5b3957bfe68fcc7f91534c3c3",
  CLOUDFLARE_STAGING_QUEUE: "tarkeeb-import-jobs-staging",
  CLOUDFLARE_STAGING_KV_NAMESPACE_ID: "e19db89faed34f339201951efd27c0bb",
  CLOUDFLARE_STAGING_R2_BUCKET: "rentit-files-staging",
  CLOUDFLARE_API_TOKEN: "present-only-in-test",
};

describe("Staging Cloudflare resource gate", () => {
  it("accepts only the exact isolated Staging resources", () => {
    assert.deepEqual(validateReadinessEnvironment(validEnvironment), {
      environment: "staging",
      accountId: "507f6fe5b3957bfe68fcc7f91534c3c3",
      queueName: "tarkeeb-import-jobs-staging",
      kvNamespaceId: "e19db89faed34f339201951efd27c0bb",
      r2BucketName: "rentit-files-staging",
    });
  });

  it("fails closed when remote mutation was not explicitly enabled", () => {
    assert.throws(
      () => validateReadinessEnvironment({ ...validEnvironment, STAGING_RESOURCE_ALLOW_REMOTE: "false" }),
      /require STAGING_RESOURCE_ALLOW_REMOTE=true/
    );
  });

  it("rejects a Production resource identifier", () => {
    assert.throws(
      () => validateReadinessEnvironment({ ...validEnvironment, CLOUDFLARE_STAGING_QUEUE: "tarkeeb-import-jobs" }),
      /Refusing non-Staging queueName/
    );
  });
});
