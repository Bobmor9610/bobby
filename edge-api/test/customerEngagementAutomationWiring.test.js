import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const application = readFileSync(new URL("../src/services/applicationService.js", import.meta.url), "utf8");

test("the scheduled worker runs source sync and follow-up materialization independently", () => {
  assert.match(application, /async scheduled\(event, env, ctx\)/);
  assert.match(application, /Promise\.all\(\[/);
  assert.match(application, /processAutomaticOrderSourceSync/);
  assert.match(application, /materializeAutomaticCustomerFollowUps\(env\)/);
  assert.match(application, /Automatic customer follow-up refresh failed/);
});
