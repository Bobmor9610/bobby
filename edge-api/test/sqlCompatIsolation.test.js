import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = (relativePath) =>
  readFile(new URL(`../src/${relativePath}`, import.meta.url), "utf8");

test("shared audit and notification services do not use the SQL compatibility binding", async () => {
  const [audit, helpers, notifications] = await Promise.all([
    source("services/auditService.js"),
    source("services/notificationsHelpers.js"),
    source("services/notificationsService.js"),
  ]);

  for (const text of [audit, helpers, notifications]) {
    assert.doesNotMatch(text, /env\.DB\.(?:prepare|batch|exec)/);
    assert.doesNotMatch(text, /execute_compat/i);
  }
});

test("service-order routes use database adapters instead of the SQL compatibility binding", async () => {
  const orders = await source("services/ordersService.js");

  assert.doesNotMatch(orders, /env\.DB\.(?:prepare|batch|exec)/);
  assert.doesNotMatch(orders, /execute_compat/i);
  assert.match(orders, /serviceOrderStore\(env\)/);
});

test("import lifecycle orchestration uses named adapters instead of table SQL or PostgREST calls", async () => {
  const application = await source("services/applicationService.js");

  assert.doesNotMatch(application, /["'`]import_(?:jobs|job_chunks|previews)["'`]/);
  assert.match(application, /getDatabase\(env\)\.imports\.createPreview/);
  assert.match(application, /imports\.createJob/);
  assert.match(application, /imports\.claimChunk/);
  assert.match(application, /imports\.completeChunk/);
  assert.match(application, /imports\.failChunk/);
});

test("Supabase SQL compatibility is injected only behind the explicit migration flag", async () => {
  const workerFetch = await source("workerFetch.js");
  assert.match(workerFetch, /SUPABASE_SQL_COMPAT_ENABLED/);
  assert.match(workerFetch, /===\s*"true"/);
});
