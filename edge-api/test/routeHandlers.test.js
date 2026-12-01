import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRouteHandlers } from "../src/routeHandlers.js";

function createJsonRecorder(calls = []) {
  return (data, status, request, env) => {
    calls.push({ data, status, request, env });
    return { data, status, request, env };
  };
}

describe("route handlers", () => {
  it("forwards project school routes with project and site ids", async () => {
    const calls = [];
    const record = (name) => async (...args) => { calls.push([name, ...args]); return `${name}-response`; };
    const env = { name: "env" };
    const request = new Request("https://api.example.test/api/projects/42/sites/902");
    const handlers = createRouteHandlers({
      getProjectSchoolFormOptions: record("options"),
      getProjectSchool: record("get"),
      createProjectSchool: record("create"),
      updateProjectSchool: record("update"),
      setProjectSchoolQuantities: record("quantities"),
      deactivateProjectSchool: record("deactivate"),
      reactivateProjectSchool: record("reactivate"),
    });
    assert.equal(await handlers.projectSchoolFormOptions({ request, id: "42", env }), "options-response");
    assert.equal(await handlers.projectSchoolCreate({ request, id: "42", env }), "create-response");
    assert.equal(await handlers.projectSchoolGet({ request, id: "42", siteId: "902", env }), "get-response");
    assert.equal(await handlers.projectSchoolUpdate({ request, id: "42", siteId: "902", env }), "update-response");
    assert.equal(await handlers.projectSchoolQuantitiesSet({ request, id: "42", siteId: "902", env }), "quantities-response");
    assert.equal(await handlers.projectSchoolDeactivate({ request, id: "42", siteId: "902", env }), "deactivate-response");
    assert.equal(await handlers.projectSchoolReactivate({ request, id: "42", siteId: "902", env }), "reactivate-response");
    assert.deepEqual(calls, [
      ["options", request, "42", env],
      ["create", request, "42", env],
      ["get", request, "42", "902", env],
      ["update", request, "42", "902", env],
      ["quantities", request, "42", "902", env],
      ["deactivate", request, "42", "902", env],
      ["reactivate", request, "42", "902", env],
    ]);
  });

  it("forwards customer engagement workspace reads with query context", async () => {
    const summaryRequest = new Request("https://api.example.test/api/customer-service/engagement/summary");
    const followUpRequest = new Request("https://api.example.test/api/customer-service/engagement/follow-ups?due=today");
    const timelineRequest = new Request("https://api.example.test/api/customer-service/engagement/interactions?limit=10");
    const followUpUrl = new URL(followUpRequest.url);
    const timelineUrl = new URL(timelineRequest.url);
    const env = { name: "env" };
    const calls = [];
    const handlers = createRouteHandlers({
      getCustomerEngagementSummary: async (...args) => (calls.push(["summary", ...args]), "summary-response"),
      listCustomerEngagementFollowUps: async (...args) => (calls.push(["follow-ups", ...args]), "follow-up-response"),
      listCustomerEngagementTimeline: async (...args) => (calls.push(["timeline", ...args]), "timeline-response"),
      materializeCustomerEngagementFollowUps: async (...args) => (calls.push(["materialize", ...args]), "materialize-response"),
    });
    assert.equal(await handlers.customerEngagementSummary({ request: summaryRequest, env }), "summary-response");
    assert.equal(await handlers.customerEngagementFollowUps({ request: followUpRequest, url: followUpUrl, env }), "follow-up-response");
    assert.equal(await handlers.customerEngagementTimeline({ request: timelineRequest, url: timelineUrl, env }), "timeline-response");
    assert.equal(await handlers.customerEngagementFollowUpsMaterialize({ request: followUpRequest, env }), "materialize-response");
    assert.deepEqual(calls, [
      ["summary", summaryRequest, env],
      ["follow-ups", followUpRequest, followUpUrl, env],
      ["timeline", timelineRequest, timelineUrl, env],
      ["materialize", followUpRequest, env],
    ]);
  });

  it("forwards customer interaction and follow-up routes without changing context", async () => {
    const contactRequest = new Request("https://api.example.test/api/customer-service/subjects/order/42/contact");
    const listRequest = new Request("https://api.example.test/api/customer-service/subjects/order/42/interactions?limit=10");
    const createRequest = new Request("https://api.example.test/api/customer-service/subjects/project-site/18/interactions?projectId=5", { method: "POST" });
    const followUpRequest = new Request("https://api.example.test/api/customer-service/follow-ups/9", { method: "PUT" });
    const listUrl = new URL(listRequest.url);
    const contactUrl = new URL(contactRequest.url);
    const createUrl = new URL(createRequest.url);
    const env = { name: "env" };
    const calls = [];
    const handlers = createRouteHandlers({
      getCustomerEngagementContact: async (...args) => (calls.push(["contact", ...args]), "contact-response"),
      listCustomerInteractions: async (...args) => (calls.push(["list", ...args]), "list-response"),
      recordCustomerInteraction: async (...args) => (calls.push(["create", ...args]), "create-response"),
      updateCustomerFollowUp: async (...args) => (calls.push(["follow-up", ...args]), "follow-up-response"),
    });

    assert.equal(await handlers.customerEngagementContact({ request: contactRequest, params: { kind: "order", id: "42" }, id: "42", url: contactUrl, env }), "contact-response");
    assert.equal(await handlers.customerInteractionsList({ request: listRequest, params: { kind: "order", id: "42" }, id: "42", url: listUrl, env }), "list-response");
    assert.equal(await handlers.customerInteractionCreate({ request: createRequest, params: { kind: "project-site", id: "18" }, id: "18", url: createUrl, env }), "create-response");
    assert.equal(await handlers.customerFollowUpUpdate({ request: followUpRequest, id: "9", env }), "follow-up-response");
    assert.deepEqual(calls, [
      ["contact", contactRequest, "order", "42", contactUrl, env],
      ["list", listRequest, "order", "42", listUrl, env],
      ["create", createRequest, "project-site", "18", createUrl, env],
      ["follow-up", followUpRequest, "9", env],
    ]);
  });

  it("forwards the authoritative project report with query context", async () => {
    const request = new Request("https://api.example.test/api/projects/42/reports/progress?format=csv");
    const url = new URL(request.url);
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getProjectProgressReport: async (...args) => (
        assert.deepEqual(args, [request, "42", url, env]),
        "report-response"
      ),
    });
    assert.equal(await handlers.projectProgressReport({ request, id: "42", url, env }), "report-response");
  });

  it("forwards project uploader access and scoped audit routes", async () => {
    const request = new Request("https://api.example.test/api/projects/42/audit?page=2");
    const url = new URL(request.url);
    const env = { name: "env" };
    const calls = [];
    const handlers = createRouteHandlers({
      listProjectUploaderAccess: async (...args) => (calls.push(["list", ...args]), "list-response"),
      setProjectUploaderAccess: async (...args) => (calls.push(["set", ...args]), "set-response"),
      listProjectAudit: async (...args) => (calls.push(["audit", ...args]), "audit-response"),
    });

    assert.equal(await handlers.projectUploaderAccessList({ request, id: "42", env }), "list-response");
    assert.equal(await handlers.projectUploaderAccessSet({ request, id: "42", env }), "set-response");
    assert.equal(await handlers.projectAuditList({ request, id: "42", url, env }), "audit-response");
    assert.deepEqual(calls, [
      ["list", request, "42", env],
      ["set", request, "42", env],
      ["audit", request, "42", url, env],
    ]);
  });

  it("forwards explicit project actions and technician project tasks", async () => {
    const actionRequest = new Request("https://api.example.test/api/projects/42/execution/actions", { method: "POST" });
    const tasksRequest = new Request("https://api.example.test/api/technician/project-tasks?stage=delivered");
    const tasksUrl = new URL(tasksRequest.url);
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      executeProjectExecutionAction: async (...args) => (assert.deepEqual(args, [actionRequest, "42", env]), "action-response"),
      getTechnicianProjectTasks: async (...args) => (assert.deepEqual(args, [tasksRequest, tasksUrl, env]), "tasks-response"),
    });

    assert.equal(await handlers.projectExecutionAction({ request: actionRequest, id: "42", env }), "action-response");
    assert.equal(await handlers.technicianProjectTasks({ request: tasksRequest, url: tasksUrl, env }), "tasks-response");
  });

  it("forwards scoped technician order detail reads", async () => {
    const request = new Request("https://api.example.test/api/technician/orders/42");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getTechnicianOrderById: async (...args) => (assert.deepEqual(args, [request, "42", env]), "technician-order-response"),
    });
    assert.equal(await handlers.technicianOrderGet({ request, id: "42", env }), "technician-order-response");
  });

  it("forwards the technician manager team summary route", async () => {
    const request = new Request("https://api.example.test/api/technician/team-summary");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getTechnicianTeamSummary: async (...args) => (assert.deepEqual(args, [request, env]), "team-summary-response"),
    });
    assert.equal(await handlers.technicianTeamSummary({ request, env }), "team-summary-response");
  });

  it("forwards the technician workspace summary route", async () => {
    const request = new Request("https://api.example.test/api/technician/workspace-summary?operationalDate=2026-08-28");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getTechnicianWorkspaceSummary: async (...args) => (assert.deepEqual(args, [request, env]), "workspace-summary-response"),
    });
    assert.equal(await handlers.technicianWorkspaceSummary({ request, env }), "workspace-summary-response");
  });

  it("forwards focused operations reads without changing their arguments", async () => {
    const dailyReportRequest = new Request("https://api.example.test/api/operations/daily-report?date=2026-08-29");
    const dailyReportUrl = new URL(dailyReportRequest.url);
    const periodsRequest = new Request("https://api.example.test/api/operations/performance-periods?period=week&start=2026-11-29");
    const periodsUrl = new URL(periodsRequest.url);
    const analyticsRequest = new Request("https://api.example.test/api/operations/analytics?dateFrom=2026-08-01&dateTo=2026-08-09");
    const analyticsUrl = new URL(analyticsRequest.url);
    const referenceRequest = new Request("https://api.example.test/api/operations/reference-data");
    const intakeReferenceRequest = new Request("https://api.example.test/api/order-intake/reference-data");
    const orderRequest = new Request("https://api.example.test/api/operations/orders/ORD-42");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getDailyOperationsReport: async (...args) => (assert.deepEqual(args, [dailyReportRequest, dailyReportUrl, env]), "daily-report-response"),
      getPerformancePeriods: async (...args) => (assert.deepEqual(args, [periodsRequest, periodsUrl, env]), "periods-response"),
      getOperationsAnalytics: async (...args) => (assert.deepEqual(args, [analyticsRequest, analyticsUrl, env]), "analytics-response"),
      getOperationsReferenceData: async (...args) => (assert.deepEqual(args, [referenceRequest, env]), "reference-response"),
      getOrderIntakeReferenceData: async (...args) => (assert.deepEqual(args, [intakeReferenceRequest, env]), "intake-reference-response"),
      getOperationsOrderById: async (...args) => (assert.deepEqual(args, [orderRequest, "ORD-42", env]), "order-response"),
    });

    assert.equal(await handlers.operationsDailyReport({ request: dailyReportRequest, url: dailyReportUrl, env }), "daily-report-response");
    assert.equal(await handlers.operationsPerformancePeriods({ request: periodsRequest, url: periodsUrl, env }), "periods-response");
    assert.equal(await handlers.operationsAnalytics({ request: analyticsRequest, url: analyticsUrl, env }), "analytics-response");
    assert.equal(await handlers.operationsReferenceData({ request: referenceRequest, env }), "reference-response");
    assert.equal(await handlers.orderIntakeReferenceData({ request: intakeReferenceRequest, env }), "intake-reference-response");
    assert.equal(await handlers.operationsOrderGet({ request: orderRequest, id: "ORD-42", env }), "order-response");
  });

  it("forwards project creation, list, and workspace reads", async () => {
    const request = new Request("https://api.example.test/api/projects/42");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      listProjects: async () => "projects-list",
      createProjectWorkspace: async (nextRequest, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        return "project-created";
      },
      getProjectWorkspace: async (nextRequest, id, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(id, "42");
        assert.equal(nextEnv, env);
        return "project-workspace";
      },
    });

    assert.equal(await handlers.projectsList({ request, env }), "projects-list");
    assert.equal(await handlers.projectCreate({ request, env }), "project-created");
    assert.equal(await handlers.projectWorkspace({ request, id: "42", env }), "project-workspace");
  });

  it("forwards focused project geography reads and commands", async () => {
    const request = new Request("https://api.example.test/api/projects/42/geography");
    const env = { name: "env" };
    const calls = [];
    const handlers = createRouteHandlers({
      getProjectGeographyReferenceData: async (...args) => (calls.push(["reference", ...args]), "reference-response"),
      getProjectGeography: async (...args) => (calls.push(["get", ...args]), "get-response"),
      saveProjectGeography: async (...args) => (calls.push(["save", ...args]), "save-response"),
    });

    assert.equal(await handlers.projectGeographyReferenceData({ request, env }), "reference-response");
    assert.equal(await handlers.projectGeographyGet({ request, id: "42", env }), "get-response");
    assert.equal(await handlers.projectGeographySave({ request, id: "42", env }), "save-response");
    assert.deepEqual(calls, [
      ["reference", request, env],
      ["get", request, "42", env],
      ["save", request, "42", env],
    ]);
  });

  it("forwards project site import routes with project and query context", async () => {
    const previewRequest = new Request("https://api.example.test/api/projects/42/site-imports/preview", { method: "POST" });
    const commitRequest = new Request("https://api.example.test/api/projects/42/site-imports/commit", { method: "POST" });
    const importsRequest = new Request("https://api.example.test/api/projects/42/site-imports?page=2");
    const issuesRequest = new Request("https://api.example.test/api/projects/42/site-import-issues?importId=import-uuid");
    const sitesRequest = new Request("https://api.example.test/api/projects/42/sites?presence=present");
    const importsUrl = new URL(importsRequest.url);
    const issuesUrl = new URL(issuesRequest.url);
    const sitesUrl = new URL(sitesRequest.url);
    const env = { name: "env" };
    const calls = [];
    const handlers = createRouteHandlers({
      previewProjectSiteImport: async (request, id, nextEnv) => {
        calls.push(["preview", request, id, nextEnv]);
        return "preview-response";
      },
      commitProjectSiteImport: async (request, id, nextEnv) => {
        calls.push(["commit", request, id, nextEnv]);
        return "commit-response";
      },
      listProjectSiteImports: async (request, id, url, nextEnv) => {
        calls.push(["imports", request, id, url, nextEnv]);
        return "imports-response";
      },
      listProjectSiteImportIssues: async (request, id, url, nextEnv) => {
        calls.push(["issues", request, id, url, nextEnv]);
        return "issues-response";
      },
      listProjectSites: async (request, id, url, nextEnv) => {
        calls.push(["sites", request, id, url, nextEnv]);
        return "sites-response";
      },
    });

    assert.equal(await handlers.projectSiteImportPreview({ request: previewRequest, id: "42", env }), "preview-response");
    assert.equal(await handlers.projectSiteImportCommit({ request: commitRequest, id: "42", env }), "commit-response");
    assert.equal(await handlers.projectSiteImportsList({ request: importsRequest, id: "42", url: importsUrl, env }), "imports-response");
    assert.equal(await handlers.projectSiteImportIssuesList({ request: issuesRequest, id: "42", url: issuesUrl, env }), "issues-response");
    assert.equal(await handlers.projectSitesList({ request: sitesRequest, id: "42", url: sitesUrl, env }), "sites-response");
    assert.deepEqual(calls, [
      ["preview", previewRequest, "42", env],
      ["commit", commitRequest, "42", env],
      ["imports", importsRequest, "42", importsUrl, env],
      ["issues", issuesRequest, "42", issuesUrl, env],
      ["sites", sitesRequest, "42", sitesUrl, env],
    ]);
  });

  it("forwards project planning reads and mutations with project and query context", async () => {
    const request = new Request("https://api.example.test/api/projects/42/plans?page=2");
    const url = new URL(request.url);
    const env = { name: "env" };
    const calls = [];
    const handlers = createRouteHandlers({
      getProjectPlanningProfile: async (...args) => (calls.push(["profile-get", ...args]), "profile-get"),
      updateProjectPlanningProfile: async (...args) => (calls.push(["profile-put", ...args]), "profile-put"),
      createProjectPlanProposal: async (...args) => (calls.push(["propose", ...args]), "propose"),
      listProjectPlanVersions: async (...args) => (calls.push(["plans", ...args]), "plans"),
      approveProjectPlanVersion: async (...args) => (calls.push(["approve", ...args]), "approve"),
      getProjectCommandCenter: async (...args) => (calls.push(["command", ...args]), "command"),
    });

    assert.equal(await handlers.projectPlanningProfileGet({ request, id: "42", env }), "profile-get");
    assert.equal(await handlers.projectPlanningProfileUpdate({ request, id: "42", env }), "profile-put");
    assert.equal(await handlers.projectPlanPropose({ request, id: "42", env }), "propose");
    assert.equal(await handlers.projectPlansList({ request, id: "42", url, env }), "plans");
    assert.equal(await handlers.projectPlanApprove({ request, id: "42", env }), "approve");
    assert.equal(await handlers.projectCommandCenter({ request, id: "42", url, env }), "command");
    assert.deepEqual(calls, [
      ["profile-get", request, "42", env],
      ["profile-put", request, "42", env],
      ["propose", request, "42", env],
      ["plans", request, "42", url, env],
      ["approve", request, "42", env],
      ["command", request, "42", url, env],
    ]);
  });

  it("forwards project configuration and change-request contracts without changing context", async () => {
    const request = new Request("https://api.example.test/api/projects/5/configuration/compare?baseVersionId=1&targetVersionId=2");
    const url = new URL(request.url);
    const env = { name: "env" };
    const calls = [];
    const forwarding = (name) => async (...args) => (calls.push([name, ...args]), name);
    const handlers = createRouteHandlers({
      getProjectConfiguration: forwarding("get"),
      saveProjectConfigurationCatalog: forwarding("catalog-save"),
      adjustProjectConfigurationBaseline: forwarding("baseline-adjust"),
      saveProjectConfigurationDraft: forwarding("save"),
      validateProjectConfigurationDraft: forwarding("validate"),
      proposeProjectConfigurationDraft: forwarding("propose"),
      publishProjectConfigurationVersion: forwarding("publish"),
      listProjectConfigurationVersions: forwarding("versions"),
      compareProjectConfigurationVersions: forwarding("compare"),
      listProjectChangeRequests: forwarding("requests"),
      saveProjectChangeRequest: forwarding("request-save"),
      proposeProjectChangeRequest: forwarding("request-propose"),
      decideProjectChangeRequest: forwarding("request-decision"),
      applyProjectChangeRequest: forwarding("request-apply"),
    });

    assert.equal(await handlers.projectConfigurationGet({ request, id: "5", env }), "get");
    assert.equal(await handlers.projectConfigurationCatalogSave({ request, id: "5", env }), "catalog-save");
    assert.equal(await handlers.projectConfigurationBaselineAdjust({ request, id: "5", env }), "baseline-adjust");
    assert.equal(await handlers.projectConfigurationDraftSave({ request, id: "5", env }), "save");
    assert.equal(await handlers.projectConfigurationValidate({ request, id: "5", env }), "validate");
    assert.equal(await handlers.projectConfigurationPropose({ request, id: "5", env }), "propose");
    assert.equal(await handlers.projectConfigurationPublish({ request, id: "5", env }), "publish");
    assert.equal(await handlers.projectConfigurationVersions({ request, id: "5", url, env }), "versions");
    assert.equal(await handlers.projectConfigurationCompare({ request, id: "5", url, env }), "compare");
    assert.equal(await handlers.projectChangeRequestsList({ request, id: "5", url, env }), "requests");
    assert.equal(await handlers.projectChangeRequestSave({ request, id: "5", env }), "request-save");
    assert.equal(await handlers.projectChangeRequestPropose({ request, id: "5", requestId: "9", env }), "request-propose");
    assert.equal(await handlers.projectChangeRequestDecision({ request, id: "5", requestId: "9", env }), "request-decision");
    assert.equal(await handlers.projectChangeRequestApply({ request, id: "5", requestId: "9", env }), "request-apply");
    assert.deepEqual(calls, [
      ["get", request, "5", env], ["catalog-save", request, "5", env], ["baseline-adjust", request, "5", env], ["save", request, "5", env], ["validate", request, "5", env],
      ["propose", request, "5", env], ["publish", request, "5", env], ["versions", request, "5", url, env],
      ["compare", request, "5", url, env], ["requests", request, "5", url, env], ["request-save", request, "5", env],
      ["request-propose", request, "5", "9", env], ["request-decision", request, "5", "9", env], ["request-apply", request, "5", "9", env],
    ]);
  });

  it("builds the health response through the shared json helper", () => {
    const calls = [];
    const request = new Request("https://api.example.test/api/health");
    const env = { ENVIRONMENT: "test" };
    const handlers = createRouteHandlers({ json: createJsonRecorder(calls) });

    const response = handlers.health({ request, env });

    assert.equal(response.status, 200);
    assert.equal(response.data.message, "ok");
    assert.equal(response.data.service, "tarkeeb-pro-edge-api");
    assert.match(response.data.date, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(calls[0].request, request);
    assert.equal(calls[0].env, env);
  });

  it("returns a notFound JSON response for unmatched routes", () => {
    const handlers = createRouteHandlers({ json: createJsonRecorder() });
    const response = handlers.notFound({
      request: new Request("https://api.example.test/api/missing"),
      env: {},
    });

    assert.deepEqual(response.data, { message: "Route not found" });
    assert.equal(response.status, 404);
  });

  it("forwards accounting license checks to the license dependency", async () => {
    const request = new Request("https://api.example.test/api/license/check", { method: "POST" });
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      checkAccountingLicense: async (nextRequest, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        return "license-response";
      },
    });

    assert.equal(await handlers.accountingLicenseCheck({ request, env }), "license-response");
  });

  it("forwards auth session reads to the auth session dependency", async () => {
    const request = new Request("https://api.example.test/api/auth/session");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getAuthSession: async (nextRequest, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        return "auth-session-response";
      },
    });

    assert.equal(await handlers.authSession({ request, env }), "auth-session-response");
  });

  it("forwards auth refresh requests to the auth refresh dependency", async () => {
    const request = new Request("https://api.example.test/api/auth/refresh", { method: "POST" });
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      refreshAuthSession: async (nextRequest, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        return "auth-refresh-response";
      },
    });

    assert.equal(await handlers.authRefresh({ request, env }), "auth-refresh-response");
  });

  it("marks browser login responses as cookie-only", async () => {
    const request = new Request("https://api.example.test/api/auth/browser/login", { method: "POST" });
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      login: async (nextRequest, nextEnv, options) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        assert.deepEqual(options, { browserSessionOnly: true });
        return "browser-login-response";
      },
    });

    assert.equal(await handlers.browserLogin({ request, env }), "browser-login-response");
  });

  it("isolates the explicitly retained legacy bearer login contract", async () => {
    let receivedOptions;
    const handlers = createRouteHandlers({
      login: async (_request, _env, options) => {
        receivedOptions = options;
        return new Response(null, { status: 204 });
      },
    });

    const response = await handlers.login({
      request: new Request("https://api.example.test/api/auth/login", { method: "POST" }),
      env: {},
    });

    assert.equal(response.status, 204);
    assert.deepEqual(receivedOptions, { legacyCompatibility: true });
  });

  it("uses the native mobile login contract", async () => {
    const request = new Request("https://api.example.test/api/mobile/auth/login", { method: "POST" });
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      login: async (nextRequest, nextEnv, options) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        assert.deepEqual(options, { nativeMobileSession: true });
        return "mobile-login-response";
      },
    });

    assert.equal(await handlers.mobileLogin({ request, env }), "mobile-login-response");
  });

  it("forwards native mobile refresh and logout requests", async () => {
    const refreshRequest = new Request("https://api.example.test/api/mobile/auth/refresh", { method: "POST" });
    const logoutRequest = new Request("https://api.example.test/api/mobile/auth/logout", { method: "POST" });
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      refreshMobileSession: async (request, nextEnv) => {
        assert.equal(request, refreshRequest);
        assert.equal(nextEnv, env);
        return "mobile-refresh-response";
      },
      logout: async (request, nextEnv) => {
        assert.equal(request, logoutRequest);
        assert.equal(nextEnv, env);
        return "mobile-logout-response";
      },
    });

    assert.equal(await handlers.mobileAuthRefresh({ request: refreshRequest, env }), "mobile-refresh-response");
    assert.equal(await handlers.mobileLogout({ request: logoutRequest, env }), "mobile-logout-response");
  });

  it("keeps Tarkib Pro control routes separate from Kumeeltech", async () => {
    const request = new Request("https://api.example.test/api/tarkib-pro/app-status", { method: "POST" });
    const url = new URL(`${request.url}?deviceId=tarkib-device`);
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getTarkibProAppStatus: async (nextRequest, nextUrl, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextUrl, url);
        assert.equal(nextEnv, env);
        return "tarkib-status";
      },
      getKumeeltechAppStatus: async () => "kumeeltech-status",
    });

    assert.equal(await handlers.tarkibProAppStatus({ request, url, env }), "tarkib-status");
    assert.equal(await handlers.kumeeltechAppStatus({ request, url, env }), "kumeeltech-status");
  });

  it("forwards provider sync requests to the provider sync dependency", async () => {
    const request = new Request("https://api.example.test/api/provider-sync/orders", { method: "POST" });
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      providerSyncOrders: async (nextRequest, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        return "provider-sync-response";
      },
    });

    assert.equal(await handlers.providerSyncOrders({ request, env }), "provider-sync-response");
  });

  it("forwards service order photo view requests to the photo dependency", async () => {
    const request = new Request("https://api.example.test/api/operations/order-photos/photo-12/view");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      viewServiceOrderPhoto: async (nextRequest, id, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(id, "photo-12");
        assert.equal(nextEnv, env);
        return "photo-view-response";
      },
    });

    assert.equal(await handlers.orderPhotoView({ request, id: "photo-12", env }), "photo-view-response");
  });

  it("forwards technician Zamil middleware routes to their dependencies", async () => {
    const request = new Request("https://api.example.test/api/technician/work-orders/52216241355");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getTechnicianZamilWorkOrder: async (nextRequest, id, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(id, "52216241355");
        assert.equal(nextEnv, env);
        return "get-zamil-work-order";
      },
      searchTechnicianZamilWorkOrder: async (nextRequest, nextUrl, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextUrl.searchParams.get("q"), "52216241355");
        assert.equal(nextEnv, env);
        return "search-zamil-work-order";
      },
      markTechnicianZamilInstalled: async (nextRequest, id, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(id, "52216241355");
        assert.equal(nextEnv, env);
        return "mark-installed";
      },
      verifyTechnicianZamilInstallationOtp: async (nextRequest, id, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(id, "52216241355");
        assert.equal(nextEnv, env);
        return "verify-otp";
      },
      uploadTechnicianInstallationPhotos: async (nextRequest, id, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(id, "52216241355");
        assert.equal(nextEnv, env);
        return "upload-installation-photos";
      },
      getTechnicianRuntimeStatus: async (nextRequest, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        return "runtime-status";
      },
      processTechnicianZamilSyncQueue: async (nextRequest, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        return "sync-process";
      },
    });

    assert.equal(await handlers.technicianZamilWorkOrderGet({ request, id: "52216241355", env }), "get-zamil-work-order");
    assert.equal(
      await handlers.technicianZamilWorkOrderSearch({ request, url: new URL(`${request.url}?q=52216241355`), env }),
      "search-zamil-work-order"
    );
    assert.equal(await handlers.technicianZamilInstalled({ request, id: "52216241355", env }), "mark-installed");
    assert.equal(await handlers.technicianZamilVerifyOtp({ request, id: "52216241355", env }), "verify-otp");
    assert.equal(
      await handlers.technicianInstallationPhotosUpload({ request, id: "52216241355", env }),
      "upload-installation-photos"
    );
    assert.equal(await handlers.technicianRuntime({ request, env }), "runtime-status");
    assert.equal(await handlers.technicianSyncProcess({ request, env }), "sync-process");
  });

  it("forwards end-of-day snapshot routes to their dependencies", async () => {
    const listRequest = new Request("https://api.example.test/api/operations/end-of-day-snapshots?date=2026-07-13");
    const createRequest = new Request("https://api.example.test/api/operations/end-of-day-snapshots", { method: "POST" });
    const url = new URL(listRequest.url);
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      listEndOfDaySnapshots: async (nextRequest, nextUrl, nextEnv) => {
        assert.equal(nextRequest, listRequest);
        assert.equal(nextUrl, url);
        assert.equal(nextEnv, env);
        return "snapshots-list";
      },
      createEndOfDaySnapshot: async (nextRequest, nextEnv) => {
        assert.equal(nextRequest, createRequest);
        assert.equal(nextEnv, env);
        return "snapshot-create";
      },
    });

    assert.equal(await handlers.endOfDaySnapshotsList({ request: listRequest, url, env }), "snapshots-list");
    assert.equal(await handlers.endOfDaySnapshotCreate({ request: createRequest, env }), "snapshot-create");
  });

  it("forwards the action-item close route with its captured id", async () => {
    const request = new Request("https://api.example.test/api/operations/end-of-day-action-items/5", { method: "PATCH" });
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      closeEndOfDayActionItem: async (nextRequest, id, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(id, "5");
        assert.equal(nextEnv, env);
        return "action-close";
      },
    });
    assert.equal(await handlers.endOfDayActionItemClose({ request, id: "5", env }), "action-close");
  });

  it("forwards customer service routes to their dependencies", async () => {
    const calls = [];
    const fileRequest = new Request("https://api.example.test/api/customer-service/customer-file?phone=0500000000");
    const complaintsListRequest = new Request("https://api.example.test/api/customer-service/complaints");
    const complaintRequest = new Request("https://api.example.test/api/customer-service/complaints", { method: "POST" });
    const complaintUpdateRequest = new Request("https://api.example.test/api/customer-service/complaints/42", { method: "PATCH" });
    const url = new URL(fileRequest.url);
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getCustomerServiceCustomerFile: async (nextRequest, nextUrl, nextEnv) => {
        calls.push(["file", nextRequest, nextUrl, nextEnv]);
        return "customer-file-response";
      },
      getCustomerServiceComplaints: async (nextRequest, nextEnv) => {
        calls.push(["complaints-list", nextRequest, nextEnv]);
        return "complaints-list-response";
      },
      createCustomerServiceComplaint: async (nextRequest, nextEnv) => {
        calls.push(["complaint", nextRequest, nextEnv]);
        return "complaint-response";
      },
      updateCustomerServiceComplaint: async (nextRequest, nextId, nextEnv) => {
        calls.push(["complaint-update", nextRequest, nextId, nextEnv]);
        return "complaint-update-response";
      },
    });

    assert.equal(await handlers.customerServiceCustomerFile({ request: fileRequest, url, env }), "customer-file-response");
    assert.equal(await handlers.customerServiceComplaintsList({ request: complaintsListRequest, env }), "complaints-list-response");
    assert.equal(await handlers.customerServiceComplaintCreate({ request: complaintRequest, env }), "complaint-response");
    assert.equal(await handlers.customerServiceComplaintUpdate({ request: complaintUpdateRequest, id: "42", env }), "complaint-update-response");
    assert.deepEqual(calls, [
      ["file", fileRequest, url, env],
      ["complaints-list", complaintsListRequest, env],
      ["complaint", complaintRequest, env],
      ["complaint-update", complaintUpdateRequest, "42", env],
    ]);
  });

  it("forwards complaint manager assignment and regional queue routes", async () => {
    const calls = [];
    const assignmentRequest = new Request("https://api.example.test/api/operations/complaints/42/manager-assignment", { method: "PUT" });
    const queueRequest = new Request("https://api.example.test/api/technician/complaints");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      assignComplaintManager: async (request, id, nextEnv) => {
        calls.push(["assign", request, id, nextEnv]);
        return "assigned";
      },
      getTechnicianComplaints: async (request, nextEnv) => {
        calls.push(["queue", request, nextEnv]);
        return "queue";
      },
    });

    assert.equal(await handlers.operationsComplaintManagerAssign({ request: assignmentRequest, id: "42", env }), "assigned");
    assert.equal(await handlers.technicianComplaints({ request: queueRequest, env }), "queue");
    assert.deepEqual(calls, [
      ["assign", assignmentRequest, "42", env],
      ["queue", queueRequest, env],
    ]);
  });

  it("forwards public settings routes to their dependencies", async () => {
    const calls = [];
    const request = new Request("https://api.example.test/api/footer");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getFooterSettings: async (nextRequest, nextEnv) => {
        calls.push(["footer", nextRequest, nextEnv]);
        return "footer-response";
      },
      getHomeSettings: async (nextRequest, nextEnv) => {
        calls.push(["home", nextRequest, nextEnv]);
        return "home-response";
      },
    });

    assert.equal(await handlers.footerSettings({ request, env }), "footer-response");
    assert.equal(await handlers.homeSettings({ request, env }), "home-response");
    assert.deepEqual(calls, [
      ["footer", request, env],
      ["home", request, env],
    ]);
  });

  it("forwards admin settings routes to their dependencies", async () => {
    const calls = [];
    const request = new Request("https://api.example.test/api/admin/footer");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getAdminFooterSettings: async (nextRequest, nextEnv) => {
        calls.push(["admin-footer", nextRequest, nextEnv]);
        return "admin-footer-response";
      },
      updateAdminFooterSettings: async (nextRequest, nextEnv) => {
        calls.push(["admin-footer-update", nextRequest, nextEnv]);
        return "admin-footer-update-response";
      },
      getAdminHomeSettings: async (nextRequest, nextEnv) => {
        calls.push(["admin-home", nextRequest, nextEnv]);
        return "admin-home-response";
      },
      updateAdminHomeSettings: async (nextRequest, nextEnv) => {
        calls.push(["admin-home-update", nextRequest, nextEnv]);
        return "admin-home-update-response";
      },
    });

    assert.equal(await handlers.adminFooterGet({ request, env }), "admin-footer-response");
    assert.equal(await handlers.adminFooterUpdate({ request, env }), "admin-footer-update-response");
    assert.equal(await handlers.adminHomeGet({ request, env }), "admin-home-response");
    assert.equal(await handlers.adminHomeUpdate({ request, env }), "admin-home-update-response");
    assert.deepEqual(calls, [
      ["admin-footer", request, env],
      ["admin-footer-update", request, env],
      ["admin-home", request, env],
      ["admin-home-update", request, env],
    ]);
  });

  it("forwards assignment settings routes to their dependencies", async () => {
    const calls = [];
    const getRequest = new Request("https://api.example.test/api/operations/assignment-settings");
    const updateRequest = new Request("https://api.example.test/api/operations/assignment-settings", { method: "PUT" });
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getAssignmentSettings: async (nextRequest, nextEnv) => {
        calls.push(["get", nextRequest, nextEnv]);
        return "assignment-settings-get";
      },
      updateAssignmentSettings: async (nextRequest, nextEnv) => {
        calls.push(["update", nextRequest, nextEnv]);
        return "assignment-settings-update";
      },
    });

    assert.equal(await handlers.assignmentSettingsGet({ request: getRequest, env }), "assignment-settings-get");
    assert.equal(await handlers.assignmentSettingsUpdate({ request: updateRequest, env }), "assignment-settings-update");
    assert.deepEqual(calls, [
      ["get", getRequest, env],
      ["update", updateRequest, env],
    ]);
  });

  it("forwards admin monitoring summary to its dependency", async () => {
    const request = new Request("https://api.example.test/api/admin/monitoring/summary");
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      getAdminMonitoringSummary: async (nextRequest, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        return "monitoring-summary";
      },
    });

    assert.equal(await handlers.adminMonitoringSummary({ request, env }), "monitoring-summary");
  });

  it("forwards managed account deletion with the exact user id", async () => {
    const request = new Request("https://api.example.test/api/admin/users/42", { method: "DELETE" });
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      deleteAdminUser: async (nextRequest, id, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(id, "42");
        assert.equal(nextEnv, env);
        return "account-deleted";
      },
    });

    assert.equal(await handlers.adminUserDelete({ request, id: "42", env }), "account-deleted");
  });

  it("forwards VPS automatic assignment to the protected service dependency", async () => {
    const request = new Request("https://api.example.test/api/internal/operations/orders/auto-assign", { method: "POST" });
    const env = { name: "env" };
    const handlers = createRouteHandlers({
      runVpsAutomaticAssignment: async (nextRequest, nextEnv) => {
        assert.equal(nextRequest, request);
        assert.equal(nextEnv, env);
        return "vps-auto-assignment";
      },
    });

    assert.equal(await handlers.vpsOrdersAutoAssign({ request, env }), "vps-auto-assignment");
  });
});
