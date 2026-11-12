import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const frontendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(
  fs.readFileSync(path.join(frontendDir, "package.json"), "utf8")
);
const { scripts = {} } = packageJson;

describe("frontend staging build scripts", () => {
  it("defines a dedicated Staging build that keeps the public Staging Supabase URL and clears an ambient license origin", () => {
    assert.equal(
      scripts["build:staging"],
      "cross-env REACT_APP_SUPABASE_URL=https://vujcasxqmzltfmstijwu.supabase.co REACT_APP_LICENSE_API_ORIGIN= npm run build"
    );
    assert.equal(
      scripts["staging:build:verify"],
      "npm run build:staging && node scripts/validate-staging-build.mjs"
    );
    assert.ok(
      !String(scripts["build:staging"]).includes("react-scripts build"),
      "build:staging must route through npm run build so prebuild/postbuild run"
    );
  });

  it("uses the reproducible Staging build flow for Staging deploy and dry-run commands", () => {
    assert.equal(
      scripts["cf:deploy:staging"],
      "npm run staging:gate:remote && npm run staging:build:verify && wrangler deploy --config wrangler.toml --env staging"
    );
    assert.equal(
      scripts["staging:dry-run"],
      "npm run staging:gate && npm run staging:build:verify && wrangler deploy --config wrangler.toml --dry-run --env staging"
    );
    assert.equal(
      scripts.build,
      "cross-env GENERATE_SOURCEMAP=false INLINE_RUNTIME_CHUNK=false react-scripts build"
    );
    assert.ok(!scripts.build.includes("REACT_APP_LICENSE_API_ORIGIN"));
  });
});
