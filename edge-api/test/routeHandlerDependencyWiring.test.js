import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Every dependency the route table calls must be supplied by the real Worker dependency
// factory; a missing one turns its routes into a 500 for every caller, before any role
// check (found 2026-11-14 for the closure monitor and closure reconcile routes).
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const identifiers = (block) => block.split(",").map((part) => part.trim().split(/\s|:|=/)[0]).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));

test("route handlers receive every dependency they call", async () => {
  const handlers = await read("../src/routeHandlers.js");
  const app = await read("../src/services/applicationService.js");
  const destructured = identifiers(handlers.slice(handlers.indexOf("const {") + 7, handlers.indexOf("} = deps")));
  const body = handlers.slice(handlers.indexOf("} = deps"));
  const used = destructured.filter((name) => new RegExp(`\\b${name}\\s*\\(|\\b${name}\\.`).test(body));
  const start = app.indexOf("function createRouteHandlerDependencies() {");
  const factory = app.slice(app.indexOf("return {", start) + 8, app.indexOf("\n  };\n}", start));
  const supplied = new Set(identifiers(factory));
  assert.ok(used.length > 100, `parsed ${used.length} used dependencies`);
  assert.deepEqual(used.filter((name) => !supplied.has(name)), []);
});

test("the regional complaint queue checks the store method it actually calls", async () => {
  const app = await read("../src/services/applicationService.js");
  const at = app.indexOf("Regional complaint queue is unavailable");
  const guard = app.slice(app.lastIndexOf("const complaintStore", at), at);
  assert.match(guard, /complaintStore\?\.listCases/);
  assert.doesNotMatch(guard, /complaintStore\?\.listManagerQueue/);
});

test("processing an unknown import job is a 404, not a server error", async () => {
  const app = await read("../src/services/applicationService.js");
  const handler = app.slice(app.indexOf("async function processImportJob(request, jobId, env)"), app.indexOf("async function createPersistentImportJob"));
  assert.match(handler, /message === "Import job not found"\) return json\(\{ message, code: "IMPORT_JOB_NOT_FOUND" \}, 404/);
});
