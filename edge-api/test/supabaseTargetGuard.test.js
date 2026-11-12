import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { getDatabase } from "../src/db/index.js";
import {
  assertSupabaseTargetMatchesMode,
  classifySupabaseTarget,
  PRODUCTION_SUPABASE_REF,
  STAGING_SUPABASE_REF,
} from "../src/db/supabaseTargetGuard.js";
import { devTargetProblem, readDevVarsTarget } from "../scripts/check-dev-target.mjs";

const PROD_URL = `https://${PRODUCTION_SUPABASE_REF}.supabase.co`;
const STAGING_URL = `https://${STAGING_SUPABASE_REF}.supabase.co`;

describe("Supabase target guard", () => {
  it("classifies Production, Staging, local and other projects by ref", () => {
    assert.equal(classifySupabaseTarget(PROD_URL), "production");
    assert.equal(classifySupabaseTarget(`${STAGING_URL}/rest/v1`), "staging");
    assert.equal(classifySupabaseTarget("http://127.0.0.1:54321"), "local");
    assert.equal(classifySupabaseTarget("https://abcdefghijklmnopqrst.supabase.co"), "other");
    assert.equal(classifySupabaseTarget(""), "unknown");
  });

  it("accepts the live Production and Staging Worker configurations unchanged", () => {
    assert.equal(assertSupabaseTargetMatchesMode({ SUPABASE_API_MODE: "production", SUPABASE_URL: PROD_URL }), "production");
    assert.equal(
      assertSupabaseTargetMatchesMode({ SUPABASE_API_MODE: "staging", ENVIRONMENT: "staging", NODE_ENV: "production", SUPABASE_URL: STAGING_URL }),
      "staging",
    );
  });

  it("refuses Production from local, development, staging or unspecified modes", () => {
    for (const mode of ["local", "development", "staging", "test", ""]) {
      assert.throws(() => assertSupabaseTargetMatchesMode({ SUPABASE_API_MODE: mode, SUPABASE_URL: PROD_URL }), /Refusing the Production Supabase project/);
    }
  });

  it("refuses a production-mode Worker wired to Staging", () => {
    assert.throws(() => assertSupabaseTargetMatchesMode({ SUPABASE_API_MODE: "production", SUPABASE_URL: STAGING_URL }), /Staging Supabase project in production mode/);
  });

  it("getDatabase refuses local mode pointed at Production before creating an adapter", () => {
    assert.throws(
      () => getDatabase({ DB_PROVIDER: "supabase", SUPABASE_API_MODE: "local", SUPABASE_URL: PROD_URL, SUPABASE_SECRET_KEY: "sb_secret_test" }),
      /Refusing the Production Supabase project in local mode/,
    );
  });

  it("dev pre-flight reads only the target from .dev.vars and refuses Production", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devvars-"));
    const file = path.join(dir, ".dev.vars");
    fs.writeFileSync(file, `SUPABASE_URL="${PROD_URL}"\nSUPABASE_SECRET_KEY=sb_secret_never_read\n`);
    const values = readDevVarsTarget(file);
    assert.deepEqual(Object.keys(values), ["SUPABASE_URL"]);
    assert.match(devTargetProblem(values), /Production Supabase project/);
    assert.equal(devTargetProblem({ SUPABASE_URL: STAGING_URL }), "");
    assert.equal(devTargetProblem({ SUPABASE_URL: "http://127.0.0.1:54321" }), "");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
