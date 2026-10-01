import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  configureSupabaseLinkState,
  fetchSupabasePoolerLinkState,
} from "../scripts/configure-supabase-link-state.mjs";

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

test("resolves the current primary pooler endpoint from the Supabase management API", async () => {
  const projectRef = "dfxmvsydcjabmlkzmsru";
  const requests = [];
  const result = await fetchSupabasePoolerLinkState({
    projectRef,
    accessToken: "test-token",
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        json: async () => [{
          database_type: "PRIMARY",
          connection_string: `postgresql://postgres.${projectRef}:[YOUR-PASSWORD]@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres`,
        }],
      };
    },
  });

  assert.deepEqual(result, {
    host: "aws-1-ap-southeast-1.pooler.supabase.com",
    user: `postgres.${projectRef}`,
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.headers.Authorization, "Bearer test-token");
});

test("rejects a pooler response for another project", async () => {
  await assert.rejects(() => fetchSupabasePoolerLinkState({
    projectRef: "dfxmvsydcjabmlkzmsru",
    accessToken: "test-token",
    fetchImpl: async () => ({
      ok: true,
      json: async () => [{
        database_type: "PRIMARY",
        connection_string: "postgresql://postgres.vujcasxqmzltfmstijwu:[YOUR-PASSWORD]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres",
      }],
    }),
  }), /must match/);
});

test("uses a validated branch pooler fallback when the management API has no primary", async () => {
  const projectRef = "dfxmvsydcjabmlkzmsru";
  assert.deepEqual(await fetchSupabasePoolerLinkState({
    projectRef,
    accessToken: "test-token",
    fallbackHost: "aws-1-ap-northeast-1.pooler.supabase.com",
    fetchImpl: async () => ({ ok: true, json: async () => [] }),
  }), {
    host: "aws-1-ap-northeast-1.pooler.supabase.com",
    user: `postgres.${projectRef}`,
  });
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
