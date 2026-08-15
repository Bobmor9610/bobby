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

test("order conversations use named atomic adapters and enforce technician team ownership", async () => {
  const application = await source("services/applicationService.js");
  const start = application.indexOf("async function readOrderMessageRows");
  const end = application.indexOf("async function createImportJob", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const conversations = application.slice(start, end);

  assert.doesNotMatch(conversations, /env\.DB\.(?:prepare|batch|exec)/);
  assert.doesNotMatch(conversations, /supabaseRest(?:Rows|Request)/);
  assert.match(conversations, /serviceOrders\.listMessages/);
  assert.match(conversations, /serviceOrders\.appendInternalMessage/);
  assert.match(conversations, /serviceOrders\.listByFieldValues/);
  assert.match(conversations, /canActorAccessOrderConversation/);
  assert.match(conversations, /assignedTechnician\?\.manager_technician_id/);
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

test("legacy identity reads use named adapters instead of provider-specific persistence", async () => {
  const application = await source("services/applicationService.js");
  const start = application.indexOf("async function readLegacyLoginUser");
  const end = application.indexOf("async function supabaseRestRows", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const identityReads = application.slice(start, end);

  assert.doesNotMatch(identityReads, /env\.DB\.(?:prepare|batch|exec)/);
  assert.doesNotMatch(identityReads, /supabaseRest(?:Rows|Request)/);
  assert.match(identityReads, /identity\.getLegacyUserByEmail/);
  assert.match(identityReads, /identity\.listWorkspaceRoles/);
  assert.match(identityReads, /identity\.getTechnicianByUserId/);
});

test("managed identity writes use named adapters and an atomic profile operation", async () => {
  const application = await source("services/applicationService.js");
  const start = application.indexOf("async function readManagedUserForAdminUpdate");
  const end = application.indexOf("async function readTechnicianByUserId", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const managedIdentity = application.slice(start, end);

  assert.doesNotMatch(managedIdentity, /env\.DB\.(?:prepare|batch|exec)/);
  assert.doesNotMatch(managedIdentity, /supabaseRest(?:Rows|Request)/);
  assert.match(managedIdentity, /identity\.getManagedUserById/);
  assert.match(managedIdentity, /identity\.updateManagedProfile/);
  assert.match(managedIdentity, /identity\.deleteManagedUser/);
  assert.match(managedIdentity, /identity\.replaceWorkspaceRoles/);
});

test("Supabase SQL compatibility is injected only behind the explicit migration flag", async () => {
  const workerFetch = await source("workerFetch.js");
  assert.match(workerFetch, /SUPABASE_SQL_COMPAT_ENABLED/);
  assert.match(workerFetch, /===\s*"true"/);
});
