// edge-api/test/awV2Flags.test.js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createRouteHandlers } from "../src/routeHandlers.js";
import { matchRoute } from "../src/routeMatcher.js";

const FLAGS = ["AW_V2_HTTP_ENABLED", "AW_V2_WRITES_ENABLED", "FINANCE_HTTP_ENABLED", "FINANCE_WRITES_ENABLED"];
const toml = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");
const section = (name) => {
  const lines = toml.split(/\r?\n/); const start = lines.findIndex((l) => l.trim() === `[${name}]`); const body = [];
  for (let i = start + 1; i < lines.length && !/^\s*\[/.test(lines[i]); i += 1) body.push(lines[i]);
  return body.join("\n");
};

test("accounting phase-1 flags are declared and on in Production", () => {
  const production = section("vars");
  for (const flag of FLAGS) assert.match(production, new RegExp(`^${flag} = "true"$`, "m"), flag);
});

test("accounting phase-1 flags are declared in Staging", () => {
  const staging = section("env.staging.vars");
  for (const flag of FLAGS) assert.match(staging, new RegExp(`^${flag} = "(false|true)"$`, "m"), flag);
});

test("no tax-document flags exist in phase 1", () => {
  assert.doesNotMatch(toml, /TAX_DOCUMENTS_|EINVOICE_|ZATCA_/);
});

test("the Staging gate requires the Production accounting flags to move together", async () => {
  const gate = await readFile(new URL("../scripts/validate-staging-config.mjs", import.meta.url), "utf8");
  assert.match(gate, /aw_finance_flags_together_in_production/);
  for (const flag of FLAGS) assert.ok(gate.includes(flag), flag);
});

// Owner approvals: Staging on 2026-12-11 (PR 7), Production on 2026-12-12.
test("accounting phase-1 flags are on in Staging and in Production", () => {
  for (const flag of FLAGS) {
    assert.match(section("env.staging.vars"), new RegExp(`^${flag} = "true"$`, "m"), `env.staging.vars ${flag}`);
    assert.match(section("vars"), new RegExp(`^${flag} = "true"$`, "m"), `vars ${flag}`);
  }
});

// Documentation drift guard. API.md must list every accounting route that routeMatcher.js defines, with its
// method, in the form `| METHOD | \`/path/:param\` |`, and ARCHITECTURE.md must name the four flags.
const apiDoc = await readFile(new URL("../../API.md", import.meta.url), "utf8");
const architectureDoc = await readFile(new URL("../../ARCHITECTURE.md", import.meta.url), "utf8");
const matcherSource = await readFile(new URL("../src/routeMatcher.js", import.meta.url), "utf8");

function accountingRoutesFromMatcher(source) {
  const routes = [];
  for (const line of source.split(/\r?\n/)) {
    const head = line.match(/^\s*\{ id: "((?:aw|finance|copper)[A-Za-z]+)", method: "([A-Z]+)", (path|pattern): (.*?)(?:, paramNames: \[(.*?)\])? \},?$/);
    if (!head) continue;
    const [, id, method, kind, rawValue, rawNames] = head;
    let template;
    if (kind === "path") template = JSON.parse(rawValue);
    else {
      const names = rawNames ? [...rawNames.matchAll(/"([^"]+)"/g)].map((m) => m[1]) : ["id"];
      let index = 0;
      template = rawValue.replace(/^\/\^/, "").replace(/\$\/$/, "").replace(/\\\//g, "/").replace(/\\\./g, ".")
        .replace(/\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, () => `:${names[index++] || "param"}`);
    }
    routes.push({ id, method, template });
  }
  return routes;
}

test("every accounting route id is handled and documented in API.md", () => {
  const routes = accountingRoutesFromMatcher(matcherSource);
  const ids = [...matcherSource.matchAll(/id: "((?:aw|finance|copper)[A-Za-z]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length >= 45, `found ${ids.length}`);
  assert.equal(routes.length, ids.length, "route parser must understand every accounting route definition");
  assert.equal(new Set(ids).size, ids.length, "route ids are unique");
  const handlers = createRouteHandlers({ awV2: new Proxy({}, { get: () => new Proxy({}, { get: () => () => null }) }) });
  for (const id of ids) assert.equal(typeof handlers[id], "function", id);
  for (const { id, method, template } of routes) {
    assert.ok(apiDoc.includes(`| ${method} | \`${template}\` |`), `API.md lacks the row for ${id}: | ${method} | \`${template}\` |`);
  }
  assert.equal(matchRoute("/api/accounting/aw-requests/counts", "GET").id, "awAccountingCounts");
});

test("API.md and ARCHITECTURE.md name the accounting flags and the November cutover", () => {
  for (const flag of FLAGS) {
    assert.ok(apiDoc.includes(flag), `API.md ${flag}`);
    assert.ok(architectureDoc.includes(flag), `ARCHITECTURE.md ${flag}`);
  }
  for (const code of ["AW_V2_DISABLED", "AW_V2_WRITES_DISABLED", "FINANCE_DISABLED", "FINANCE_WRITES_DISABLED", "AW_REQUEST_BUSY",
    "AW_V2_UNAVAILABLE", "ADDITIONAL_WORKS_LEGACY_READ_ONLY", "FIN_OWNER_REQUIRED", "AW_PAYLOAD_TOO_LARGE"]) assert.ok(apiDoc.includes(code), `API.md ${code}`);
  assert.match(architectureDoc, /AW_V2_WRITES_ENABLED[^]*read-only/i);
  assert.match(architectureDoc, /Independently of every flag[^]*external-invoice notice appears[^]*deployed/i);
});

test("the route parser turns patterns into documented templates", () => {
  const sample = accountingRoutesFromMatcher([
    '  { id: "awTechnicianSubmit", method: "POST", pattern: /^\\/api\\/technician\\/orders\\/((?:ORD-)?[1-9]\\d{0,15})\\/aw-requests$/, paramNames: ["orderId"] },',
    '  { id: "financeReportXlsx", method: "GET", pattern: /^\\/api\\/accounting\\/aw-reports\\/(a|b)\\.xlsx$/, paramNames: ["report"] },',
    '  { id: "awStatus", method: "GET", path: "/api/aw/status" },',
  ].join("\n"));
  assert.deepEqual(sample.map((r) => r.template), ["/api/technician/orders/:orderId/aw-requests", "/api/accounting/aw-reports/:report.xlsx", "/api/aw/status"]);
});

// Owner decision 2026-12-16: the installation switches are set by the owner, never committed.
test("installation switches are absent from wrangler.toml", () => {
  assert.doesNotMatch(toml, /INSTALLATION_HTTP_ENABLED|INSTALLATION_ACCRUALS_ENABLED/);
});

// Copper A (2026-12-17): the copper switch is set by the owner, never committed.
test("the copper claims switch is absent from wrangler.toml", () => {
  assert.doesNotMatch(toml, /INSTALLATION_COPPER_ENABLED/);
});

test("Daftra switches and connection settings are absent from wrangler.toml", () => {
  assert.doesNotMatch(toml, /DAFTRA_SYNC_ENABLED|DAFTRA_WRITES_ENABLED|DAFTRA_API_KEY|DAFTRA_SUBDOMAIN/);
});
