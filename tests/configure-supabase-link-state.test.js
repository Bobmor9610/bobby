import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { configureSupabaseLinkState } from "../scripts/configure-supabase-link-state.mjs";

test("creates password-free linked state for an exact non-production Supabase project", () => {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rentit-link-state-"));
  const projectRef = "dfxmvsydcjabmlkzmsru";
  const host = "aws-0-ap-northeast-1.pooler.supabase.com";

  const result = configureSupabaseLinkState({
    repoRoot,
    projectRef,
    host,
    user: `postgres.${projectRef}`,
  });

  assert.deepEqual(result, { ok: true, projectRef, host });
  assert.equal(fs.readFileSync(path.join(repoRoot, "supabase/.temp/project-ref"), "utf8"), projectRef);
  assert.equal(
    fs.readFileSync(path.join(repoRoot, "supabase/.temp/pooler-url"), "utf8"),
    `postgresql://postgres.${projectRef}@${host}:5432/postgres`,
  );
});

test("rejects Production and mismatched pooler identities", () => {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rentit-link-state-"));
  assert.throws(() => configureSupabaseLinkState({
    repoRoot,
    projectRef: "ebpdlfweiojtqwrragzc",
    host: "aws-0-ap-northeast-1.pooler.supabase.com",
    user: "postgres.ebpdlfweiojtqwrragzc",
  }), /non-Staging/);
  assert.throws(() => configureSupabaseLinkState({
    repoRoot,
    projectRef: "dfxmvsydcjabmlkzmsru",
    host: "aws-0-ap-northeast-1.pooler.supabase.com",
    user: "postgres.vujcasxqmzltfmstijwu",
  }), /must match/);
});
