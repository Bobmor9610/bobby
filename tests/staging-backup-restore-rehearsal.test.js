import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildAuthPlaceholderSql,
  manifestDigest,
  validateRestoreEnvironment,
} from "../scripts/staging-backup-restore-rehearsal.mjs";

const exactEnvironment = {
  RESTORE_REHEARSAL_ALLOW_REMOTE: "true",
  RESTORE_REHEARSAL_ENVIRONMENT: "staging",
  RESTORE_REHEARSAL_SOURCE_REF: "vujcasxqmzltfmstijwu",
  RESTORE_REHEARSAL_SOURCE_HOST: "aws-0-ap-northeast-1.pooler.supabase.com",
  RESTORE_REHEARSAL_SOURCE_USER: "postgres.vujcasxqmzltfmstijwu",
  RESTORE_REHEARSAL_SOURCE_PASSWORD: "source-test-only",
  SUPABASE_RESTORE_LAB_REF: "mmgjclxdzxiwtfdrbdhp",
  RESTORE_REHEARSAL_TARGET_REF: "mmgjclxdzxiwtfdrbdhp",
  RESTORE_REHEARSAL_TARGET_HOST: "aws-0-eu-west-1.pooler.supabase.com",
  RESTORE_REHEARSAL_TARGET_USER: "postgres.mmgjclxdzxiwtfdrbdhp",
  RESTORE_REHEARSAL_TARGET_PASSWORD: "target-test-only",
};

describe("Staging backup/restore rehearsal guard", () => {
  it("accepts only the exact independent restore lab", () => {
    const target = validateRestoreEnvironment(exactEnvironment);
    assert.equal(target.sourceRef, "vujcasxqmzltfmstijwu");
    assert.equal(target.targetRef, "mmgjclxdzxiwtfdrbdhp");
  });

  it("rejects Production and accidental restore over Staging", () => {
    assert.throws(
      () => validateRestoreEnvironment({
        ...exactEnvironment,
        RESTORE_REHEARSAL_TARGET_REF: "ebpdlfweiojtqwrragzc",
        SUPABASE_RESTORE_LAB_REF: "ebpdlfweiojtqwrragzc",
        RESTORE_REHEARSAL_TARGET_USER: "postgres.ebpdlfweiojtqwrragzc",
      }),
      /Production project/
    );
    assert.throws(
      () => validateRestoreEnvironment({
        ...exactEnvironment,
        RESTORE_REHEARSAL_TARGET_REF: "vujcasxqmzltfmstijwu",
        SUPABASE_RESTORE_LAB_REF: "vujcasxqmzltfmstijwu",
        RESTORE_REHEARSAL_TARGET_USER: "postgres.vujcasxqmzltfmstijwu",
      }),
      /Restore target must be independent/
    );
    assert.throws(
      () => validateRestoreEnvironment({
        ...exactEnvironment,
        SUPABASE_RESTORE_LAB_REF: "restorelab0000000001",
      }),
      /match SUPABASE_RESTORE_LAB_REF/
    );
  });

  it("rejects invalid lab refs and mismatched target users", () => {
    assert.throws(
      () => validateRestoreEnvironment({
        ...exactEnvironment,
        SUPABASE_RESTORE_LAB_REF: "not-a-project-ref",
      }),
      /match SUPABASE_RESTORE_LAB_REF/
    );
    assert.throws(
      () => validateRestoreEnvironment({
        ...exactEnvironment,
        RESTORE_REHEARSAL_TARGET_USER: "postgres.some-other-ref",
      }),
      /database user must match its project ref/
    );
  });

  it("requires explicit remote authorization and both passwords", () => {
    assert.throws(
      () => validateRestoreEnvironment({ ...exactEnvironment, RESTORE_REHEARSAL_ALLOW_REMOTE: "false" }),
      /requires RESTORE_REHEARSAL_ALLOW_REMOTE=true/
    );
    assert.throws(
      () => validateRestoreEnvironment({ ...exactEnvironment, SUPABASE_RESTORE_LAB_REF: "" }),
      /SUPABASE_RESTORE_LAB_REF/
    );
    assert.throws(
      () => validateRestoreEnvironment({ ...exactEnvironment, RESTORE_REHEARSAL_TARGET_PASSWORD: "" }),
      /RESTORE_REHEARSAL_TARGET_PASSWORD/
    );
  });

  it("rejects database hosts outside the Supabase pooler boundary", () => {
    assert.throws(
      () => validateRestoreEnvironment({
        ...exactEnvironment,
        RESTORE_REHEARSAL_SOURCE_HOST: "database.example.com",
      }),
      /outside Supabase pooler hosts/,
    );
  });

  it("produces a stable manifest digest regardless of table order", () => {
    const first = manifestDigest([{ table: "orders", rows: 2 }, { table: "users", rows: 5 }]);
    const second = manifestDigest([{ table: "users", rows: "5" }, { table: "orders", rows: "2" }]);
    assert.equal(first, second);
    assert.notEqual(first, manifestDigest([{ table: "orders", rows: 3 }, { table: "users", rows: 5 }]));
  });

  it("builds deterministic, credential-free Auth placeholders", () => {
    const first = "34420fc5-543d-4d69-9bed-0fd9c025f7d1";
    const second = "a8282252-c7c1-4ea3-82e4-cf1cc70053d8";
    const sql = buildAuthPlaceholderSql([second, first, first]);

    assert.ok(sql.indexOf(first) < sql.indexOf(second));
    assert.match(sql, /restore_rehearsal_placeholder/);
    assert.match(sql, /on conflict \(id\) do nothing/);
    assert.doesNotMatch(sql, /@/);
    assert.doesNotMatch(sql, /refresh_token|confirmation_token|recovery_token/);
  });

  it("rejects malformed Auth identifiers before generating restore SQL", () => {
    assert.throws(
      () => buildAuthPlaceholderSql(["34420fc5-543d-4d69-9bed-0fd9c025f7d1'); drop table auth.users; --"]),
      /invalid Supabase Auth user id/
    );
  });
});

describe("restore rehearsal connection retry", () => {
  it("retries transient connection failures and then succeeds", async () => {
    const { withConnectionRetry } = await import("../scripts/staging-backup-restore-rehearsal.mjs");
    let calls = 0;
    const value = await withConnectionRetry(async () => {
      calls += 1;
      if (calls < 3) throw new Error("psql: error: could not receive data from server: Connection timed out");
      return "ok";
    }, { sleep: async () => {} });
    assert.equal(value, "ok");
    assert.equal(calls, 3);
  });

  it("does not retry SQL errors", async () => {
    const { withConnectionRetry } = await import("../scripts/staging-backup-restore-rehearsal.mjs");
    let calls = 0;
    await assert.rejects(withConnectionRetry(async () => { calls += 1; throw new Error('ERROR: relation "x" does not exist'); }, { sleep: async () => {} }));
    assert.equal(calls, 1);
  });

  it("gives up after the attempt limit", async () => {
    const { withConnectionRetry } = await import("../scripts/staging-backup-restore-rehearsal.mjs");
    let calls = 0;
    await assert.rejects(withConnectionRetry(async () => { calls += 1; throw new Error("Connection timed out"); }, { attempts: 3, sleep: async () => {} }));
    assert.equal(calls, 3);
  });
});
