// edge-api/test/awV2Flags.test.js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const FLAGS = ["AW_V2_HTTP_ENABLED", "AW_V2_WRITES_ENABLED", "FINANCE_HTTP_ENABLED", "FINANCE_WRITES_ENABLED"];
const toml = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");
const section = (name) => {
  const lines = toml.split(/\r?\n/); const start = lines.findIndex((l) => l.trim() === `[${name}]`); const body = [];
  for (let i = start + 1; i < lines.length && !/^\s*\[/.test(lines[i]); i += 1) body.push(lines[i]);
  return body.join("\n");
};

test("accounting phase-1 flags are declared and off in Production", () => {
  const production = section("vars");
  for (const flag of FLAGS) assert.match(production, new RegExp(`^${flag} = "false"$`, "m"), flag);
});

test("accounting phase-1 flags are declared in Staging", () => {
  const staging = section("env.staging.vars");
  for (const flag of FLAGS) assert.match(staging, new RegExp(`^${flag} = "(false|true)"$`, "m"), flag);
});

test("no tax-document flags exist in phase 1", () => {
  assert.doesNotMatch(toml, /TAX_DOCUMENTS_|EINVOICE_|ZATCA_/);
});

test("the Staging gate refuses accounting flags on in Production", async () => {
  const gate = await readFile(new URL("../scripts/validate-staging-config.mjs", import.meta.url), "utf8");
  assert.match(gate, /aw_finance_flags_off_in_production/);
  for (const flag of FLAGS) assert.ok(gate.includes(flag), flag);
});

test("accounting phase-1 flags stay false in every environment until the owner approves", () => {
  for (const name of ["vars", "env.staging.vars"]) {
    const body = section(name);
    for (const flag of FLAGS) assert.match(body, new RegExp(`^${flag} = "false"$`, "m"), `${name} ${flag}`);
  }
});
