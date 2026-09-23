import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchRoute } from "../src/routeMatcher.js";

describe("route matcher smoke coverage", () => {
  const cases = [
    ["GET", "/api/health", "health", {}],
    ["POST", "/api/license/check", "accountingLicenseCheck", {}],
    ["POST", "/api/auth/login", "login", {}],
    ["POST", "/api/auth/browser/login", "browserLogin", {}],
    ["POST", "/api/mobile/auth/login", "mobileLogin", {}],
    ["POST", "/api/mobile/auth/refresh", "mobileAuthRefresh", {}],
    ["POST", "/api/mobile/auth/logout", "mobileLogout", {}],
    ["GET", "/api/auth/session", "authSession", {}],
    ["POST", "/api/auth/password", "authPasswordChange", {}],
    ["POST", "/api/auth/refresh", "authRefresh", {}],
    ["POST", "/api/auth/logout", "logout", {}],
    ["GET", "/api/projects", "projectsList", {}],
    ["POST", "/api/projects", "projectCreate", {}],
    ["GET", "/api/projects/geography/reference-data", "projectGeographyReferenceData", {}],
    ["GET", "/api/projects/5/geography", "projectGeographyGet", { id: "5" }],
    ["PUT", "/api/projects/5/geography", "projectGeographySave", { id: "5" }],
    ["GET", "/api/projects/5/configuration", "projectConfigurationGet", { id: "5" }],
    ["PUT", "/api/projects/5/configuration/catalog", "projectConfigurationCatalogSave", { id: "5" }],
    ["PUT", "/api/projects/5/configuration/draft", "projectConfigurationDraftSave", { id: "5" }],
    ["POST", "/api/projects/5/configuration/validate", "projectConfigurationValidate", { id: "5" }],
    ["POST", "/api/projects/5/configuration/propose", "projectConfigurationPropose", { id: "5" }],
    ["POST", "/api/projects/5/configuration/publish", "projectConfigurationPublish", { id: "5" }],
    ["GET", "/api/projects/5/configuration/versions", "projectConfigurationVersions", { id: "5" }],
    ["GET", "/api/projects/5/configuration/compare", "projectConfigurationCompare", { id: "5" }],
    ["GET", "/api/projects/5/change-requests", "projectChangeRequestsList", { id: "5" }],
    ["POST", "/api/projects/5/change-requests", "projectChangeRequestSave", { id: "5" }],
    ["POST", "/api/projects/5/change-requests/9/propose", "projectChangeRequestPropose", { id: "5", requestId: "9" }],
    ["POST", "/api/projects/5/change-requests/9/decision", "projectChangeRequestDecision", { id: "5", requestId: "9" }],
    ["POST", "/api/projects/5/change-requests/9/apply", "projectChangeRequestApply", { id: "5", requestId: "9" }],
    ["POST", "/api/projects/42/site-imports/preview", "projectSiteImportPreview", { id: "42" }],
    ["POST", "/api/projects/42/site-imports/commit", "projectSiteImportCommit", { id: "42" }],
    ["GET", "/api/projects/42/site-imports", "projectSiteImportsList", { id: "42" }],
    ["GET", "/api/projects/42/site-import-issues", "projectSiteImportIssuesList", { id: "42" }],
    ["GET", "/api/projects/42/sites", "projectSitesList", { id: "42" }],
    ["GET", "/api/projects/42/sites/form-options", "projectSchoolFormOptions", { id: "42" }],
    ["POST", "/api/projects/42/sites", "projectSchoolCreate", { id: "42" }],
    ["GET", "/api/projects/42/sites/902", "projectSchoolGet", { id: "42", siteId: "902" }],
    ["PATCH", "/api/projects/42/sites/902", "projectSchoolUpdate", { id: "42", siteId: "902" }],
    ["PUT", "/api/projects/42/sites/902/quantities", "projectSchoolQuantitiesSet", { id: "42", siteId: "902" }],
    ["POST", "/api/projects/42/sites/902/deactivate", "projectSchoolDeactivate", { id: "42", siteId: "902" }],
    ["POST", "/api/projects/42/sites/902/reactivate", "projectSchoolReactivate", { id: "42", siteId: "902" }],
    ["GET", "/api/projects/42/planning-profile", "projectPlanningProfileGet", { id: "42" }],
    ["PUT", "/api/projects/42/planning-profile", "projectPlanningProfileUpdate", { id: "42" }],
    ["POST", "/api/projects/42/plans/propose", "projectPlanPropose", { id: "42" }],
    ["GET", "/api/projects/42/plans", "projectPlansList", { id: "42" }],
    ["POST", "/api/projects/42/plans/approve", "projectPlanApprove", { id: "42" }],
    ["GET", "/api/projects/42/command-center", "projectCommandCenter", { id: "42" }],
    ["GET", "/api/projects/42/execution", "projectExecutionGet", { id: "42" }],
    ["GET", "/api/technician/projects", "technicianProjectsList", {}],
    ["GET", "/api/technician/project-tasks", "technicianProjectTasks", {}],
    ["POST", "/api/projects/42/execution/teams", "projectExecutionTeamUpsert", { id: "42" }],
    ["POST", "/api/projects/42/execution/assign", "projectExecutionAssign", { id: "42" }],
    ["POST", "/api/projects/42/execution/assign-technician", "projectExecutionTechnicianAssign", { id: "42" }],
    ["POST", "/api/projects/42/execution/transition", "projectExecutionTransition", { id: "42" }],
    ["POST", "/api/projects/42/execution/actions", "projectExecutionAction", { id: "42" }],
    ["GET", "/api/projects/42/execution/evidence", "projectExecutionEvidence", { id: "42" }],
    ["POST", "/api/projects/42/execution/evidence", "projectExecutionEvidenceAdd", { id: "42" }],
    ["PATCH", "/api/projects/7/execution/evidence/88/visibility", "projectExecutionEvidenceVisibility", { id: "7", evidenceId: "88" }],
    ["GET", "/api/projects/42/reports/progress", "projectProgressReport", { id: "42" }],
    ["GET", "/api/projects/42/customer-access", "projectCustomerAccessList", { id: "42" }],
    ["POST", "/api/projects/42/customer-access", "projectCustomerAccessSet", { id: "42" }],
    ["GET", "/api/projects/42/uploader-access", "projectUploaderAccessList", { id: "42" }],
    ["PUT", "/api/projects/42/uploader-access", "projectUploaderAccessSet", { id: "42" }],
    ["GET", "/api/projects/42/audit", "projectAuditList", { id: "42" }],
    ["GET", "/api/customer/projects", "customerProjectsList", {}],
    ["GET", "/api/customer/projects/42", "customerProjectGet", { id: "42" }],
    ["GET", "/api/customer/projects/42/activity", "customerProjectActivity", { id: "42" }],
    ["GET", "/api/customer/projects/42/schools/9", "customerProjectSchool", { id: "42", siteId: "9" }],
    ["GET", "/api/customer/projects/42/evidence", "customerProjectEvidence", { id: "42" }],
    ["GET", "/api/customer/projects/42/installation-report", "customerInstallationReport", { id: "42" }],
    ["GET", "/api/customer/projects/42/installation-report.xlsx", "customerInstallationReportExport", { id: "42" }],
    ["GET", "/api/projects/42", "projectWorkspace", { id: "42" }],
    ["GET", "/api/operations/orders", "operationsOrdersList", {}],
    ["GET", "/api/operations/daily-report", "operationsDailyReport", {}],
    ["GET", "/api/operations/analytics", "operationsAnalytics", {}],
    ["GET", "/api/operations/reference-data", "operationsReferenceData", {}],
    ["GET", "/api/order-intake/reference-data", "orderIntakeReferenceData", {}],
    ["GET", "/api/operations/orders/ORD-42", "operationsOrderGet", { id: "ORD-42" }],
    ["GET", "/api/operations/end-of-day-snapshots", "endOfDaySnapshotsList", {}],
    ["POST", "/api/operations/end-of-day-snapshots", "endOfDaySnapshotCreate", {}],
    ["GET", "/api/operations/assignment-settings", "assignmentSettingsGet", {}],
    ["PUT", "/api/operations/assignment-settings", "assignmentSettingsUpdate", {}],
    ["POST", "/api/internal/operations/orders/auto-assign", "vpsOrdersAutoAssign", {}],
    ["GET", "/api/orders", "operationsOrdersList", {}],
    ["POST", "/api/operations/excel-import/preview-upload", "excelPreviewUpload", {}],
    ["POST", "/api/operations/excel-import/upload", "excelPreviewUpload", {}],
    ["GET", "/api/customer-service/customer-file", "customerServiceCustomerFile", {}],
    ["GET", "/api/customer-service/complaints", "customerServiceComplaintsList", {}],
    ["POST", "/api/customer-service/complaints", "customerServiceComplaintCreate", {}],
    ["GET", "/api/customer-service/engagement/summary", "customerEngagementSummary", {}],
    ["GET", "/api/customer-service/engagement/follow-ups", "customerEngagementFollowUps", {}],
    ["POST", "/api/customer-service/engagement/follow-ups/materialize", "customerEngagementFollowUpsMaterialize", {}],
    ["GET", "/api/customer-service/engagement/interactions", "customerEngagementTimeline", {}],
    ["GET", "/api/customer-service/subjects/order/42/contact", "customerEngagementContact", { kind: "order", id: "42" }],
    ["PATCH", "/api/customer-service/complaints/42", "customerServiceComplaintUpdate", { id: "42" }],
    ["GET", "/api/customer-service/subjects/order/42/interactions", "customerInteractionsList", { kind: "order", id: "42" }],
    ["POST", "/api/customer-service/subjects/project-site/18/interactions", "customerInteractionCreate", { kind: "project-site", id: "18" }],
    ["PUT", "/api/customer-service/follow-ups/9", "customerFollowUpUpdate", { id: "9" }],
    ["PUT", "/api/operations/complaints/42/manager-assignment", "operationsComplaintManagerAssign", { id: "42" }],
    ["POST", "/api/provider-sync/orders", "providerSyncOrders", {}],
    ["GET", "/api/technician/runtime", "technicianRuntime", {}],
    ["POST", "/api/tarkib-pro/app-status", "tarkibProAppStatus", {}],
    ["POST", "/api/technician/sync/process", "technicianSyncProcess", {}],
    ["GET", "/api/technician/orders", "technicianOrders", {}],
    ["GET", "/api/technician/workspace-summary", "technicianWorkspaceSummary", {}],
    ["GET", "/api/technician/complaints", "technicianComplaints", {}],
    ["PUT", "/api/technician/orders/42/warehouse-receipt", "technicianWarehouseReceiptUpdate", { id: "42" }],
    ["GET", "/api/technician/orders/42", "technicianOrderGet", { id: "42" }],
    ["GET", "/api/technician/orders/not-a-number", "technicianOrderGet", { id: "not-a-number" }],
    ["GET", "/api/technician/team-summary", "technicianTeamSummary", {}],
    ["GET", "/api/technician/work-orders/search", "technicianZamilWorkOrderSearch", {}],
    ["GET", "/api/technician/work-orders/52216241355", "technicianZamilWorkOrderGet", { id: "52216241355" }],
    ["POST", "/api/technician/work-orders/52216241355/installed", "technicianZamilInstalled", { id: "52216241355" }],
    ["POST", "/api/technician/work-orders/52216241355/verify-installation-otp", "technicianZamilVerifyOtp", { id: "52216241355" }],
    ["POST", "/api/technician/work-orders/52216241355/installation-photos", "technicianInstallationPhotosUpload", { id: "52216241355" }],
    ["GET", "/api/operations/orders/123/messages", "orderMessagesGet", { id: "123" }],
    ["POST", "/api/operations/orders/123/messages", "orderMessagesSend", { id: "123" }],
    ["PUT", "/api/operations/orders/123/status", "orderStatusUpdate", { id: "123" }],
    ["POST", "/api/operations/orders/123/complete-internal", "orderCompleteInternal", { id: "123" }],
    ["PATCH", "/api/orders/123", "compactOrderPatch", { id: "123" }],
    ["GET", "/api/operations/technician/orders", "technicianOrders", {}],
    ["PUT", "/api/operations/technicians/7/status", "technicianAvailabilityUpdate", { id: "7" }],
    ["GET", "/api/operations/order-photos/photo-12/view", "orderPhotoView", { id: "photo-12" }],
    ["GET", "/api/notifications", "notificationsList", {}],
    ["POST", "/api/notifications/fcm-token", "fcmTokenRegister", {}],
    ["PUT", "/api/notifications/88/read", "notificationRead", { id: "88" }],
    ["DELETE", "/api/admin/users/42", "adminUserDelete", { id: "42" }],
    ["GET", "/api/admin/audit-logs", "adminAuditLogs", {}],
    ["POST", "/api/admin/orders/42/control-actions", "adminOrderControlCommand", { id: "42" }],
    ["GET", "/api/admin/tarkib-pro/app-control", "adminTarkibProAppControlGet", {}],
    ["PUT", "/api/admin/tarkib-pro/app-control", "adminTarkibProAppControlUpdate", {}],
    ["GET", "/api/admin/tarkib-pro/devices", "adminTarkibProDevicesList", {}],
    ["PUT", "/api/admin/tarkib-pro/devices/device-1", "adminTarkibProDeviceUpdate", { id: "device-1" }],
    ["GET", "/api/admin/tarkib-pro/logs", "adminTarkibProLogsList", {}],
    ["GET", "/api/admin/order-sources/zamil/diagnostics", "adminOrderSourceDiagnostics", { id: "zamil" }],
    ["POST", "/api/admin/order-sources/zamil/queue/process", "adminOrderSourceQueueProcess", { id: "zamil" }],
  ];

  for (const [method, path, expectedId, expectedParams] of cases) {
    it(`${method} ${path} -> ${expectedId}`, () => {
      assert.deepEqual(matchRoute(path, method), { id: expectedId, params: expectedParams });
    });
  }

  it("does not match the right path with the wrong method", () => {
    assert.deepEqual(matchRoute("/api/auth/login", "GET"), { id: "notFound", params: {} });
  });

  it("does not match the removed direct Zamil chat route", () => {
    assert.deepEqual(matchRoute("/api/operations/orders/123/zamil-chat", "GET"), { id: "notFound", params: {} });
    assert.deepEqual(matchRoute("/api/operations/orders/123/zamil-chat", "POST"), { id: "notFound", params: {} });
  });

  it("rejects unbounded customer interaction subjects and follow-up paths", () => {
    for (const [method, path] of [
      ["GET", "/api/customer-service/subjects/customer/42/interactions"],
      ["POST", "/api/customer-service/subjects/order/0/interactions"],
      ["PUT", "/api/customer-service/follow-ups/0"],
      ["GET", "/api/customer-service/subjects/complaint/42/interactions/extra"],
      ["PUT", "/api/customer-service/follow-ups/9/extra"],
    ]) {
      assert.deepEqual(matchRoute(path, method), { id: "notFound", params: {} });
    }
  });

  it("never captures named operations subroutes as numeric order details", () => {
    for (const [method, path, expectedId] of [
      ["POST", "/api/operations/orders/import-jobs", "importJobCreate"],
      ["POST", "/api/operations/orders/status-updates", "ordersStatusBatchUpdate"],
      ["POST", "/api/operations/orders/sync-from-android", "ordersSyncFromAndroid"],
      ["GET", "/api/operations/orders/assignment-review", "ordersAssignmentReview"],
      ["GET", "/api/operations/orders/42/messages", "orderMessagesGet"],
      ["GET", "/api/operations/orders/42/whatsapp-chat", "orderWhatsAppChatGet"],
    ]) {
      assert.deepEqual(matchRoute(path, method), { id: expectedId, params: expectedId.includes("Messages") || expectedId.includes("WhatsApp") ? { id: "42" } : {} });
    }
  });
});
