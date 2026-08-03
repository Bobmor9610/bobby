import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  manifestDigest,
  validateRestoreEnvironment,
} from "../scripts/staging-backup-restore-rehearsal.mjs";

const exactEnvironment = {
  RESTORE_REHEARSAL_ALLOW_REMOTE: "true",
  RESTORE_REHEARSAL_ENVIRONMENT: "staging",
  RESTORE_REHEARSAL_SOURCE_REF: "dfxmvsydcjabmlkzmsru",
  RESTORE_REHEARSAL_SOURCE_HOST: "aws-0-ap-northeast-1.pooler.supabase.com",
  RESTORE_REHEARSAL_SOURCE_USER: "postgres.dfxmvsydcjabmlkzmsru",
  RESTORE_REHEARSAL_SOURCE_PASSWORD: "source-test-only",
  RESTORE_REHEARSAL_TARGET_REF: "vujcasxqmzltfmstijwu",
  RESTORE_REHEARSAL_TARGET_HOST: "aws-0-ap-northeast-1.pooler.supabase.com",
  RESTORE_REHEARSAL_TARGET_USER: "postgres.vujcasxqmzltfmstijwu",
  RESTORE_REHEARSAL_TARGET_PASSWORD: "target-test-only",
};

describe("Staging backup/restore rehearsal guard", () => {
  it("accepts only the exact independent restore lab", () => {
    const target = validateRestoreEnvironment(exactEnvironment);
    assert.equal(target.sourceRef, "dfxmvsydcjabmlkzmsru");
    assert.equal(target.targetRef, "vujcasxqmzltfmstijwu");
  });

  it("rejects Production and accidental restore over Staging", () => {
    assert.throws(
      () => validateRestoreEnvironment({
        ...exactEnvironment,
        RESTORE_REHEARSAL_TARGET_REF: "ebpdlfweiojtqwrragzc",
      }),
      /unexpected restore targetRef/
    );
    assert.throws(
      () => validateRestoreEnvironment({
        ...exactEnvironment,
        RESTORE_REHEARSAL_TARGET_REF: "dfxmvsydcjabmlkzmsru",
      }),
      /unexpected restore targetRef/
    );
  });

  it("requires explicit remote authorization and both passwords", () => {
    assert.throws(
      () => validateRestoreEnvironment({ ...exactEnvironment, RESTORE_REHEARSAL_ALLOW_REMOTE: "false" }),
      /requires RESTORE_REHEARSAL_ALLOW_REMOTE=true/
    );
    assert.throws(
      () => validateRestoreEnvironment({ ...exactEnvironment, RESTORE_REHEARSAL_TARGET_PASSWORD: "" }),
      /RESTORE_REHEARSAL_TARGET_PASSWORD/
    );
  });

  it("produces a stable manifest digest regardless of table order", () => {
    const first = manifestDigest([{ table: "orders", rows: 2 }, { table: "users", rows: 5 }]);
    const second = manifestDigest([{ table: "users", rows: "5" }, { table: "orders", rows: "2" }]);
    assert.equal(first, second);
    assert.notEqual(first, manifestDigest([{ table: "orders", rows: 3 }, { table: "users", rows: 5 }]));
  });
});
