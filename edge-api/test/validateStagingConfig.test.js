import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { STAGING_ALLOWED_ALERT_CRON, isAllowedStagingCronList } from "../scripts/validate-staging-config.mjs";
import { MONITORING_ALERT_CRON } from "../src/services/monitoringAlertService.js";

describe("staging cron gate", () => {
  it("allows an explicitly empty cron list", () => {
    assert.equal(isAllowedStagingCronList('crons = []'), true);
  });
  it("allows exactly the monitoring alert cron", () => {
    assert.equal(isAllowedStagingCronList(`crons = ["${STAGING_ALLOWED_ALERT_CRON}"]`), true);
  });
  it("rejects any other cron, extra crons, or a missing list", () => {
    assert.equal(isAllowedStagingCronList('crons = ["*/5 * * * *"]'), false);
    assert.equal(isAllowedStagingCronList(`crons = ["${STAGING_ALLOWED_ALERT_CRON}", "*/5 * * * *"]`), false);
    assert.equal(isAllowedStagingCronList(""), false);
  });
  it("stays in sync with the alert service cron", () => {
    assert.equal(STAGING_ALLOWED_ALERT_CRON, MONITORING_ALERT_CRON);
  });
});
