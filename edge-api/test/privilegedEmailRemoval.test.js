import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";

it("does not retain production email-based authorization", async () => {
  const source = await readFile(new URL("../src/services/applicationService.js", import.meta.url), "utf8");

  assert.doesNotMatch(source, /PRIVILEGED_INTERNAL_EMAILS/);
  assert.doesNotMatch(source, /komeil9610@gmail\.com|bobmorgann1@gmail\.com/i);
});
