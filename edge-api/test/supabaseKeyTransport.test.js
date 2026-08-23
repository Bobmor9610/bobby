import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildSupabaseServiceHeaders,
  buildSupabaseUserHeaders,
  getSupabaseBackendKeys,
  getSupabasePublicKey,
  isLegacySupabaseJwt,
  isSupabasePublishableKey,
  isSupabaseSecretKey,
} from "../src/services/supabaseKeyTransport.js";

const legacyServiceRoleJwt = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature";
const edgeRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("Supabase API key transport", () => {
  it("classifies modern publishable and secret keys separately from legacy JWT keys", () => {
    assert.equal(isSupabaseSecretKey("sb_secret_example"), true);
    assert.equal(isSupabasePublishableKey("sb_publishable_example"), true);
    assert.equal(isLegacySupabaseJwt(legacyServiceRoleJwt), true);
    assert.equal(isLegacySupabaseJwt("sb_secret_example"), false);
  });

  it("never places a modern secret key in Authorization", () => {
    assert.deepEqual(buildSupabaseServiceHeaders("sb_secret_example"), {
      apikey: "sb_secret_example",
    });
  });

  it("keeps legacy service-role JWT bearer compatibility", () => {
    assert.deepEqual(buildSupabaseServiceHeaders(legacyServiceRoleJwt), {
      apikey: legacyServiceRoleJwt,
      Authorization: `Bearer ${legacyServiceRoleJwt}`,
    });
  });

  it("uses a public API key with the user's access token", () => {
    assert.deepEqual(buildSupabaseUserHeaders("sb_publishable_example", "user-access-token"), {
      apikey: "sb_publishable_example",
      Authorization: "Bearer user-access-token",
    });
  });

  it("prefers secret over legacy service role and publishable over legacy anon", () => {
    assert.deepEqual(getSupabaseBackendKeys({
      SUPABASE_SECRET_KEY: "sb_secret_example",
      SUPABASE_SERVICE_ROLE_KEY: legacyServiceRoleJwt,
      SUPABASE_ANON_KEY: "legacy-anon",
    }), ["sb_secret_example", legacyServiceRoleJwt, "legacy-anon"]);
    assert.equal(getSupabasePublicKey({
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example",
      SUPABASE_ANON_KEY: "legacy-anon",
    }), "sb_publishable_example");
  });

  it("keeps manual Supabase secret transport centralized and browser source secret-free", async () => {
    const serviceFiles = await listJavaScriptFiles(join(edgeRoot, "src"));
    const manualSources = (await Promise.all(
      serviceFiles
        .filter((file) => !file.endsWith("supabaseKeyTransport.js"))
        .map((file) => readFile(file, "utf8"))
    )).join("\n");
    assert.doesNotMatch(
      manualSources,
      /(?:Authorization|authorization)\s*:\s*`Bearer \$\{(?:apiKey|secretKey|serviceKey)\}`/
    );

    const browserFiles = await listJavaScriptFiles(join(edgeRoot, "..", "frontend", "src"));
    const browserSource = (await Promise.all(browserFiles.map((file) => readFile(file, "utf8")))).join("\n");
    assert.doesNotMatch(browserSource, /SUPABASE_(?:SECRET|SERVICE_ROLE)_KEY|sb_secret_/i);
  });
});

async function listJavaScriptFiles(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return listJavaScriptFiles(path);
    return /\.[cm]?[jt]sx?$/.test(entry.name) ? [path] : [];
  }));
  return nested.flat();
}
