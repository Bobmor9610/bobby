import { createWhatsAppWorkflowService } from "./whatsappWorkflowService.js";
import { createOrderMessageSender } from "./orderMessagesService.js";
import { mergeZamilHistory, readZamilHistory } from "../sync/sources/zamil/zamilHistory.js";
import {createZamilCaptureService,isZamilSourceInput} from './zamilCaptureService.js';
import { readAssignmentWriteConflict } from "./assignmentWriteConflict.js";
import { readManualAssignmentIntent } from "./manualAssignmentIntent.js";
import { createAssignmentAutomationQueueService } from "./assignmentAutomationQueueService.js";
import { handleAssignmentPushOutboxMessage, scheduleAssignmentPushOutboxReplay } from "./assignmentPushOutboxService.js";
import { createAssignmentAutomationService } from "./assignmentAutomationService.js";
import { createOrderAttentionService, isOrderAttentionDigestDue } from "./orderAttentionQueue.js";
import { createZamilExportReconcileService } from "./zamilExportReconcile.js";
import { readAssignmentGeographyContext } from "./assignmentGeographyService.js";
import { persistImportRow, retainImportedAssignment } from "./assignmentImportPersistence.js";
import { createAssignmentPolicyWorkflowService } from "./assignmentPolicyWorkflowService.js";
import { createAssignmentPolicyAdminService } from "./assignmentPolicyAdminService.js";
import { buildOperationsNewOrderNotification as buildNewOrderNotification } from './operationalNotificationPolicy.js';
import { createProjectCustomerSubmissionService } from './projectCustomerSubmissionService.js';
/**
 * Developed by [Kumeel Taher Al Nahab / كميل طاهر ال نهاب]
 * For Professional Customer Care
 * Build date: 2026-04-10
 */
import {
  getTechnicianAssignmentIssues,
  normalizeInstallationWorkOrderRow,
  parseExcelOrdersFromArrayBuffer,
  parseInstallationWorkOrderReportFromArrayBuffer,
  parseTechnicianAssignment,
} from "./importService.js";
import {
  buildSupabaseServiceHeaders,
  getSupabaseBackendKey,
  getSupabaseBackendKeys,
  getSupabasePublicKey,
} from "./supabaseKeyTransport.js";
import {
  buildTechnicianExcelCodeLookup,
  normalizeExcelTechnicianCodeField,
  normalizeExcelTechnicianCodeSingle,
  resolveTechnicianByExcelCode,
} from "./techniciansService.js";
import { createNotificationService, getNotificationTargetPath as getWorkspacePathForRole } from "./notificationsService.js";
import { createServiceOrdersService, isCancellationReasonMissing } from "./ordersService.js";
import { isZamilAwaitingOtpStatus } from "./zamilClosureEngine.js";
import { isZamilUncompletedStatus } from "../sync/sources/zamil/zamilStatusPolicy.js";
import { createOperationsReadService } from "./operationsReadService.js";
import { createOperationsDashboardService } from "./operationsDashboardService.js";
import { createOrderControlService } from "./orderControlService.js";
import {
  buildDailyOperationsReport,
  buildDailyPerformanceReport,
  buildEndOfDaySnapshotPerformance,
  createDailyOperationsReportEndpointService,
  dailyReportToSnapshotStorage,
  fingerprintDailyReport,
} from "./dailyOperationsReportService.js";
import { buildDailyHistory } from "./dailyHistory.js";
import { createPerformancePeriodsEndpointService } from "./performancePeriodsService.js";
import { createEndOfDayActionItemsService, mapActionItem } from "./endOfDayActionItemsService.js";
import { createDeviceCatalogService } from "./deviceCatalogService.js";
import { createTechnicianTeamSummaryService } from "./technicianTeamSummaryService.js";
import { createTechnicianWorkspaceSummaryService } from "./technicianWorkspaceSummaryService.js";
import { normalizeTechnicianCoverageAlias } from "./technicianCoverageService.js";
import { createComplaintsService } from "./complaintsService.js";
import { createCustomerInteractionService } from "./customerInteractionService.js";
import { createCustomerEngagementReadService } from "./customerEngagementReadService.js";
import { createCustomerEngagementAutomationService } from "./customerEngagementAutomationService.js";
import {
  buildCustomerFile,
  buildCustomerOrderSearch,
  customerPhoneCandidates,
} from "./customerFileService.js";
import { createProjectsService } from "./projectsService.js";
import { createProjectGeographyService } from "./projectGeographyService.js";
import { createProjectConfigurationService } from "./projectConfigurationService.js";
import { createProjectSiteImportService } from "./projectSiteImportService.js";
import { createProjectSchoolService } from "./projectSchoolService.js";
import { createProjectPlanningService } from "./projectPlanningService.js";
import { createProjectExecutionService } from "./projectExecutionService.js";
import { createSchoolOperationsService } from "./schoolOperationsService.js";
import { createAdditionalWorksService } from "./additionalWorksService.js";
import { createAwV2Service } from "./awV2Service.js";
import { createOrderSiteIssuesService } from "./orderSiteIssuesService.js";
import { createProjectReportingService } from "./projectReportingService.js";
import { createProjectCustomerService } from "./projectCustomerService.js";
import { createProjectAccessService } from "./projectAccessService.js";
import {
  ORDER_ARCHIVE_MANAGEMENT_ROLES,
  canManageOrderArchive,
} from "./archiveAccessPolicy.js";
import { createZamilTechnicianService, requestZamilWithEnv } from "./zamilTechnicianService.js";
import { getDatabase } from "../db/index.js";
import {
  applyTechnicianOrderLoadToContext,
  buildImportedAssignmentAuditEntry,
  buildImportedAssignmentReason,
  classifyAutomaticAssignmentDecision,
  createEmptyAutoAssignmentContext,
  isCoverageAssignmentSource,
  isImportedAutomaticAssignmentMetadata,
  registerAutoAssignedOrderLoad as registerAutoAssignedOrderLoadOnContext,
  resolveSmartTechnicianForImportedOrder as resolveSmartTechnicianMatch,
} from "../modules/autoAssignment.js";
import {
  normalizeInternalAreaClusters,
  normalizeServiceTimeStandards,
  readInternalAreaClusters,
  readOperationsSummary,
  readServiceTimeStandards,
  resolveInternalAreaCluster,
} from "./dashboardService.js";
import {
  getDefaultHomeSettings,
  getVpsAutomaticAssignmentDueState,
  isLegacyHomeGalleryImageUrl,
  readAssignmentSettings,
  readFooterSettings,
  readHomeSettings,
  writeAssignmentSettings,
  readContentSettingsRevision,
} from "./settingsService.js";
import {
  AUDIT_ACTIONS,
  AUDIT_EVENT_TYPES,
  getAdminAuditSummaryData,
  listAdminAuditLogsData,
  logExcelImportAudit,
  writeAuditLog,
} from "./auditService.js";
import { createNotificationHelpers } from "./notificationsHelpers.js";
import {
  base64UrlEncode,
  buildAuthCookie,
  buildRefreshCookie,
  getJwtSecret,
  hashPassword,
  signJwt,
  verifyPassword,
} from "./authService.js";
import { createAuthRequestHelpers } from "../middleware/authRequest.js";
import { createAuthSessionService } from "./authSessionService.js";
import { createSystemAuthorityService } from "./systemAuthorityService.js";
import { createManagedAccountAuthorityService } from "./managedAccountAuthorityService.js";
import { createManagedAccountAuthorityHandler } from "./managedAccountAuthorityHandler.js";
import { createManagedTechnicianAuthorityGuard } from "./managedTechnicianAuthorityGuard.js";
import { tryRecordOrderReason } from "./orderReasonUpdate.js";
import { buildOrderScheduleAudit, findZamilOrderDateChange, isDedicatedSchedulingUpdate, validateLegacyOrderUpdateKeys, validateOrderReasonFields } from "./orderControlPolicy.js";
import {
  buildTechnicianAuthFields,
  readMappedTechnicianAuthProfile,
} from "./technicianAuthProfile.js";
import { createAuthRefreshService } from "./authRefreshService.js";
import { createAuthLogoutService } from "./authLogoutService.js";
import { createPasswordChangeService } from "./passwordChangeService.js";
import { buildLoginResponsePayload } from "./authLoginContract.js";
import {
  SUPABASE_AUTH_MANAGED_PASSWORD_HASH,
  createSupabaseAdminAuthService,
  isManagedAuthLifecycleEnabled,
  isRollingAuthMigrationEnabled,
} from "./supabaseAdminAuthService.js";
import {
  buildCorsHeaders,
  buildSecurityHeaders,
  hasValidVpsAutomationToken,
  isApplicationEnabled,
} from "../modules/securityGateway.js";
import { json, readJson } from "../modules/responseHelpers.js";
import { createKumeeltechAppStatusService } from "./kumeeltechAppStatusService.js";
import { createWorkerFetchHandler } from "../workerFetch.js";
import { createPasswordChangeGate } from "../middleware/passwordChangeGate.js";
import { withCloudflareSupabase } from "../middleware/supabaseRequest.js";
import { createSupabaseSqlCompatBinding } from "../db/supabaseAdapter.js";
import { EmailMessage } from "cloudflare:email";
import {
  getWhatsAppWebhookStatus,
  handleWhatsAppWebhookGet,
  handleWhatsAppWebhookPost,
} from "../whatsappWebhook.js";
import {
  getOrderWhatsAppChat as buildOrderWhatsAppChat,
  sendOrderWhatsAppMessage,
} from "./whatsappService.js";
import * as desktopLicenseKv from "../desktopLicenseKv.js";
import { isAdminRequestAuthorized, readAppPassword } from "./credentialTransport.js";
import {
  assertExcelFileSize,
  assertExcelImportRowLimit,
  IMPORT_CHUNK_CLAIM_TTL_MS,
  MAX_IMPORT_CHUNK_ATTEMPTS,
  normalizeImportChunkSize,
} from "./importPolicy.js";
import {
  uploadExcelToStorage,
} from "./r2StorageService.js";
import { createZamilOrderSourceEngine } from "../sync/sources/zamil/zamilOrderSourceEngine.js";
import { resolveZamilAuthoritativeScheduleDate } from "./orderClosureDatePolicy.js";
import { readMonitoringSummary } from "./monitoringService.js";
import { createFieldGuideService } from "./fieldGuideService.js";
import { createWorkProjectsService } from "./workProjectsService.js";
import { createCustomerPaidOrdersService } from "./customerPaidOrdersService.js";
import { CPO_ERRORS, setsCustomerPaidSource } from "./customerPaidOrdersInput.js";
import { createAssistantService } from "./assistantService.js";
import { handleMonitoringAlertCron } from "./monitoringAlertService.js";
import { scheduleZamilSyncStaleAlert } from "./zamilSyncStaleAlert.js";
import { scheduleAwFinanceAlerts } from "./awFinanceAlerts.js";
import { scheduleInstallationCapture } from "./installationAccrualCapture.js";
import { scheduleDaftraClientPull } from "./daftraClientSync.js";
import { scheduleDaftraOutbox } from "./daftraOutboxRunner.js";
import { scheduleDaftraIdentityCheck } from "./daftraIdentityCheck.js";
import { createDayCloseNotifications, isDayCloseNotificationsEnabled } from "./dayCloseNotifications.js";
import {
  buildAssignmentRequestContext,
  enqueueAssignmentPushNotifications,
  dispatchAssignmentPushOutbox,
  applySkippingPaidOrders,
} from "./assignmentBatchService.js";
import { handleQueueReadinessProbe } from "./queueReadinessService.js";

const LOGIN_EMAIL_ALIASES = new Map([]);
const DEFAULT_SUPABASE_IMPORT_STEP_ROW_LIMIT = 10;
const MAX_SUPABASE_IMPORT_STEP_ROW_LIMIT = 50;

function resolveSupabaseImportStepRowLimit(env = {}) {
  const parsed = Number(env.SUPABASE_IMPORT_STEP_ROW_LIMIT);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SUPABASE_IMPORT_STEP_ROW_LIMIT;
  }
  return Math.max(1, Math.min(MAX_SUPABASE_IMPORT_STEP_ROW_LIMIT, Math.floor(parsed)));
}

function returnDeadlineValue(value, startedAt = "") {
  const text = String(value || "").trim();
  if (text) return text.slice(0, 10);
  const startedMs = Date.parse(startedAt || "");
  const baseMs = Number.isFinite(startedMs) ? startedMs : Date.now();
  return new Date(baseMs + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const DEFAULT_PRODUCT_IMAGE =
  "https://images.unsplash.com/photo-1581093458791-9d15482442f0?auto=format&fit=crop&w=900&q=80";

const applicationFetchHandler = createWorkerFetchHandler({
  getRouteHandlerDependencies: createRouteHandlerDependencies,
  enforcePasswordChange: (request, env) =>
    createPasswordChangeGate({ readAuthUser, json })(request, env),
});

const fetchHandler = withCloudflareSupabase(
  { auth: "none", cors: false },
  (request, ctx) => applicationFetchHandler(request, ctx.env, ctx.executionContext, ctx)
);

export default {
  fetch: fetchHandler,

  async email(message, env, ctx) {
    const receivedAddress = sanitizeEmailHeaderValue(message.to).toLowerCase();
    const allowedInboundAddresses = getAllowedInboundEmailAddresses(env);
    const forwardRecipients = parseEmailAddressList(env.INBOUND_EMAIL_FORWARD_TO);
    const alertRecipients = parseEmailAddressList(env.INBOUND_EMAIL_ALERT_TO);

    if (!allowedInboundAddresses.includes(receivedAddress)) {
      message.setReject("This inbox is not configured for the worker.");
      return;
    }

    const canSendAlert = alertRecipients.length > 0 && typeof env.SEND_EMAIL?.send === "function";
    if (!forwardRecipients.length && !canSendAlert) {
      message.setReject("Inbound email routing is not configured.");
      return;
    }

    for (const recipient of forwardRecipients) {
      await message.forward(recipient);
    }

    if (canSendAlert) {
      ctx.waitUntil(sendInboundEmailAlert(message, env, alertRecipients));
    }
  },

  async queue(batch, env) {
    for (const message of batch.messages || []) {
      if (await handleQueueReadinessProbe(message, env)) {
        continue;
      }

      const messageType = String(message?.body?.type || "").trim();
      if (messageType === "assignmentAutomationWake") {
        await assignmentAutomationQueue.handle(message, createRuntimeDatabaseEnv(env));
        continue;
      }

      if (messageType === "assignmentPushOutbox") {
        // Database/provider setup must also fail closed: never fall through to
        // the legacy import-job acknowledgement for an outbox message.
        try {
          await handleAssignmentPushOutboxMessage(message, createRuntimeDatabaseEnv(env), { sendPushToUser });
        } catch {
          console.error({ event: "assignment_push_outbox_runtime_failed" });
          message.retry({ delaySeconds: 60 });
        }
        continue;
      }

      if (messageType === "assignmentPush") {
        const pushStartedAtMs = Date.now();
        const requestId = String(message.body?.requestId || "").slice(0, 100);
        try {
          const userId = Number(message.body?.userId || 0);
          if (userId > 0) {
            await sendPushToUser(createRuntimeDatabaseEnv(env), userId, message.body?.payload || {});
          }
          console.log(JSON.stringify({
            event: "assignment_push_delivered",
            requestId,
            userId,
            relatedOrderId: Number(message.body?.payload?.relatedOrderId || 0) || null,
            attempt: Number(message.attempts || 1),
            durationMs: Date.now() - pushStartedAtMs,
            createdAt: new Date().toISOString(),
          }));
          message.ack();
        } catch (error) {
          console.error(JSON.stringify({
            event: "assignment_push_failed",
            requestId,
            relatedOrderId: Number(message.body?.payload?.relatedOrderId || 0) || null,
            attempt: Number(message.attempts || 1),
            durationMs: Date.now() - pushStartedAtMs,
            error: String(error?.message || error || "").slice(0, 300),
            createdAt: new Date().toISOString(),
          }));
          message.retry();
        }
        continue;
      }

      if (messageType === "zamilOrderSourceSync") {
        try {
          await runZamilOrderSourceSync(
            createRuntimeDatabaseEnv(env),
            null,
            message.body?.actor || { name: "System Queue", role: "system" },
            message.body?.trigger || "automatic",
            message.body?.requestedMode || "",
          );
          message.ack();
        } catch (error) {
          console.error("Zamil source sync queue job failed", { error: String(error?.message || error || "") });
          message.retry();
        }
        continue;
      }

      const jobId = String(message?.body?.jobId || "").trim();
      if (!jobId) {
        message.ack();
        continue;
      }

      try {
        const runtimeEnv = createRuntimeDatabaseEnv(env);
        if (await shouldSkipWorkerImportJobForVps(runtimeEnv, jobId)) {
          message.ack();
          continue;
        }
        const job = await processImportJobInBackground(runtimeEnv, jobId);
        const status = String(job?.status || "").trim();
        if (jobId && !["completed", "failed"].includes(status)) {
          await enqueueImportJobIfSupported(env, jobId);
        }
        message.ack();
      } catch (error) {
        console.error("Import queue job failed", { jobId, error: String(error?.message || error || "") });
        message.retry();
      }
    }
  },

  async scheduled(event, env, ctx) {
    // Day-close reminder/summary (gap 8): runs on every cron expression, so Staging (which has
    // only the alert cron) needs no new trigger. It is flag-gated, does no I/O before 21:30
    // Riyadh and is idempotent per day, so firing on both Production expressions is harmless.
    if (isDayCloseNotificationsEnabled(env)) {
      ctx.waitUntil(dayCloseNotifications.runScheduled(createRuntimeDatabaseEnv(env))
        .catch((error) => console.error("Day-close notifications failed", { error: String(error?.message || error || "") })));
    }
    // Accountant alerts: only on the dedicated alert cron and only with AW HTTP, AW writes and finance HTTP on
    // (claims every 10 minutes, invariants once at 03:02 Riyadh). Never throws into the jobs below.
    scheduleAwFinanceAlerts(event, env, ctx, { getDatabase, prepareEnv: createRuntimeDatabaseEnv });
    // Installation accruals: same alert cron, only with INSTALLATION_ACCRUALS_ENABLED="true". Never throws.
    scheduleInstallationCapture(event, env, ctx, { getDatabase, prepareEnv: createRuntimeDatabaseEnv });
    // Daftra client pull (D1): same alert cron, once per 6-hour Riyadh window, only with DAFTRA_SYNC_ENABLED="true"
    // and the Daftra key set. Reads Daftra only. Never throws.
    scheduleDaftraClientPull(event, env, ctx, { getDatabase, prepareEnv: createRuntimeDatabaseEnv });
    // Daftra client updates from approved billing identities: same alert cron, only with DAFTRA_WRITES_ENABLED="true"
    // (a Worker secret) plus the D1 switch and key. One job at a time, at most five per firing. Never throws.
    scheduleDaftraOutbox(event, env, ctx, { getDatabase, prepareEnv: createRuntimeDatabaseEnv });
    // Daily read-only identity check: same alert cron, only the 04:02 Riyadh firing, only with DAFTRA_SYNC_ENABLED="true" and
    // the key. Reads Daftra; the drift alert goes through the accountant alert sweep. Never throws.
    scheduleDaftraIdentityCheck(event, env, ctx, { getDatabase, prepareEnv: createRuntimeDatabaseEnv });
    // Zamil sync stale alert: same alert cron, only with SYNC_STALE_ALERT_ENABLED="true". Emails OPS_ALERT_EMAIL_TO
    // and notifies admins when no zamil sync run has completed for 30 minutes, or no Full audit for 26 hours. Read-only. Never throws.
    scheduleZamilSyncStaleAlert(event, env, ctx, {
      prepareEnv: createRuntimeDatabaseEnv,
      readLastSuccessAt: readLastZamilSyncSuccessAt,
      readLastFullSuccessAt: readLastZamilFullSyncSuccessAt,
      sendEmail: sendZamilAlertEmail,
      notify: notifyUsersByRoles,
    });
    // Dedicated alert cron: runs only the monitoring alert (and the flag-gated day-close and accountant-alert
    // checks above), never the other scheduled jobs.
    if (handleMonitoringAlertCron(event, createRuntimeDatabaseEnv(env), ctx, { readSummary: readMonitoringSummary, notify: notifyUsersByRoles })) {
      return;
    }
    assignmentAutomationQueue.schedule(ctx, createRuntimeDatabaseEnv(env));
    if (["supabase", "postgres"].includes(String(env.DB_PROVIDER || "supabase").trim().toLowerCase())) {
      scheduleAssignmentPushOutboxReplay(ctx, createRuntimeDatabaseEnv(env));
    }
    if (isOrderAttentionDigestDue(event?.scheduledTime ?? Date.now())) {
      ctx.waitUntil(sendOrderAttentionDigest(createRuntimeDatabaseEnv(env))
        .catch((error) => console.error("Order attention digest failed", { error: String(error?.message || error || "") })));
    }
    ctx.waitUntil(
      Promise.all([
        processAutomaticOrderSourceSync(createRuntimeDatabaseEnv(env))
          .catch((error) => console.error("Automatic order source sync failed", { error: String(error?.message || error || "") })),
        materializeAutomaticCustomerFollowUps(env)
          .catch((error) => console.error("Automatic customer follow-up refresh failed", { error: String(error?.message || error || "") })),
      ])
    );
  },
};

async function shouldSkipWorkerImportJobForVps(env, jobId) {
  if (!shouldUseSupabaseRest(env)) {
    return false;
  }
  const job = await getDatabase(env).imports.getJobById(jobId);
  if (!job) {
    return false;
  }
  return String(job.file_name || "").startsWith("zamil-source-sync-");
}

function createRouteHandlerDependencies() {
  return {
    requireRoles,
    json,
    getDesktopAppStatus,
    getDesktopAdminPage,
    getDesktopAdminApps,
    getDesktopAdminState,
    updateDesktopAppState,
    updateDesktopDeviceState,
    updateDesktopAppPassword,
    updateDesktopDevicePassword,
    deleteDesktopApp,
    checkAccountingLicense,
    register,
    login,
    getAuthSession,
    changePassword,
    refreshAuthSession,
    refreshMobileSession,
    logout,
    listProjects,
    createProjectWorkspace,
    getProjectWorkspace,
    getProjectGeographyReferenceData,
    getProjectGeography,
    saveProjectGeography,
    getProjectConfiguration,
    saveProjectConfigurationCatalog,
    adjustProjectConfigurationBaseline,
    saveProjectConfigurationDraft,
    validateProjectConfigurationDraft,
    proposeProjectConfigurationDraft,
    publishProjectConfigurationVersion,
    listProjectConfigurationVersions,
    compareProjectConfigurationVersions,
    listProjectChangeRequests,
    saveProjectChangeRequest,
    proposeProjectChangeRequest,
    decideProjectChangeRequest,
    applyProjectChangeRequest,
    previewProjectSiteImport,
    commitProjectSiteImport,
    listProjectSiteImports,
    listProjectSiteImportIssues,
    listProjectSites,
    getProjectSchoolFormOptions,
    getProjectSchool,
    createProjectSchool,
    updateProjectSchool,
    setProjectSchoolQuantities,
    deactivateProjectSchool,
    reactivateProjectSchool,
    getProjectPlanningProfile,
    updateProjectPlanningProfile,
    createProjectPlanProposal,
    listProjectPlanVersions,
    approveProjectPlanVersion,
    getProjectCommandCenter,
    getProjectExecution,
    readSchoolOperations,
    commandSchoolOperations,
    readCustomerSchoolOperations,
    additionalWorks,
    awV2,
    siteIssues,
    fieldGuide,
    workProjects,
    customerPaidOrders,
    assistant,
    listTechnicianProjects,
    getTechnicianProjectTasks,
    upsertProjectExecutionTeam,
    assignProjectExecutionSites,
    assignProjectExecutionTechnician,
    transitionProjectExecutionSite,
    executeProjectExecutionAction,
    addProjectExecutionSiteEvidence,
    getProjectExecutionEvidence,
    setProjectExecutionEvidenceVisibility,
    getProjectProgressReport,
    listProjectCustomerAccess,
    setProjectCustomerAccess,
    listProjectUploaderAccess,
    setProjectUploaderAccess,
    listProjectAudit,
    listCustomerProjects,
    listSchoolCustomerSubmissions,
    getSchoolCustomerSubmissionFile,
    submitSchoolCustomerSubmission,
    getCustomerProjectActivity,
    getCustomerProject,
    getCustomerProjectSchool,
    getCustomerProjectEvidence,
    getCustomerInstallationReport,
    exportCustomerInstallationReport,
    getOperationsDashboard,
    getDailyOperationsReport,
    getPerformancePeriods,
    listEndOfDaySnapshots,
    createEndOfDaySnapshot,
    closeEndOfDayActionItem,
    listServiceOrders,
    getOperationsAnalytics,
    getOperationsReferenceData,
    getOrderIntakeReferenceData,
    executeOrderControlCommand,
    getAdminDeviceCatalog,
    updateAdminDeviceCatalog,
    getOperationsOrderById,
    getOperationsSummary,
    getServiceTimeStandards,
    updateServiceTimeStandards,
    getInternalAreaClusters,
    updateInternalAreaClusters,
    previewAssignmentPolicy,
    commitAssignmentPolicy,
    readAssignmentPolicies,
    saveAssignmentPolicy,
    listAssignmentAutomationRuns,
    getAssignmentSettings,
    updateAssignmentSettings,
    importServiceOrders,
    replaceServiceOrdersForDate,
    autoAssignServiceOrders,
    autoAssignAssignmentPolicy,
    runVpsAutomaticAssignment,
    rematchExcelTechnicianCodes,
    listAssignmentReviewOrders,
    listOrderAttention,
    reconcileZamilExport,
    autoUnassignServiceOrders,
    createOperationsAnnouncement,
    getCustomerServiceCustomerFile,
    getCustomerServiceComplaints,
    createCustomerServiceComplaint,
    updateCustomerServiceComplaint,
    getCustomerEngagementSummary,
    listCustomerEngagementFollowUps,
    listCustomerEngagementTimeline,
    getCustomerEngagementContact,
    materializeCustomerEngagementFollowUps,
    listCustomerInteractions,
    recordCustomerInteraction,
    updateCustomerFollowUp,
    assignComplaintManager,
    getTechnicianComplaints,
    getOrderMessages,
    sendOrderMessage,
    getTechnicianZamilWorkOrder,
    searchTechnicianZamilWorkOrder,
    markTechnicianZamilInstalled,
    verifyTechnicianZamilInstallationOtp,
    getTechnicianRuntimeStatus,
    processTechnicianZamilSyncQueue,
    whatsappWorkflow,
    getWhatsAppStatus,
    getOrderWhatsAppChat,
    sendOrderWhatsAppChatMessage,
    sendWhatsAppMessageByReference,
    createImportJob,
    processImportJob,
    getImportJob,
    previewExcelUpload,
    createServiceOrder,
    createTechnician,
    updateTechnician,
    deleteTechnician,
    getTechnicianOrders,
    getTechnicianOrderById,
    updateTechnicianWarehouseReceipt,
    getTechnicianTeamSummary,
    getTechnicianWorkspaceSummary,
    listNotifications,
    registerFcmDeviceToken,
    getPushNotificationConfig,
    markAllNotificationsRead,
    markNotificationRead,
    updateServiceOrderStatus,
    updateServiceOrderStatusBatch,
    syncServiceOrdersFromAndroid,
    providerSyncOrders,
    requestServiceOrderClosure,
    submitServiceOrderClosureOtp,
    completeInternalServiceOrder,
    approveServiceOrderClosure,
    listClosureMonitor,
    reconcileServiceOrderClosure,
    cancelServiceOrder,
    updateTechnicianAvailability,
    updateServiceOrderExtras,
    uploadServiceOrderPhoto,
    viewServiceOrderPhoto,
    uploadTechnicianInstallationPhotos,
    uploadTechnicianOrderPhoto,
    pushNotification,
    subscribe,
    updateServiceOrder,
    quickUpdateCompactOrderStatus,
    listProducts,
    getFooterSettings,
    getHomeSettings,
    createProduct,
    getProductById,
    updateProduct,
    deleteProduct,
    listAdminProducts,
    getAdminFooterSettings,
    updateAdminFooterSettings,
    getAdminHomeSettings,
    updateAdminHomeSettings,
    listAdminUsers,
    createAdminUser,
    updateAdminUser,
    deleteAdminUser,
    getAdminAuditSummary,
    listAdminAuditLogs,
    getAdminMonitoringSummary,
    getAdminSystemControlOverview,
    getKumeeltechAppStatus,
    postKumeeltechAppStatus,
    getAdminKumeeltechAppControl,
    updateAdminKumeeltechAppControl,
    listAdminKumeeltechDevices,
    updateAdminKumeeltechDevice,
    getTarkibProAppStatus,
    getAdminTarkibProAppControl,
    updateAdminTarkibProAppControl,
    listAdminTarkibProDevices,
    updateAdminTarkibProDevice,
    listAdminTarkibProLogs,
    getAdminOrderSources,
    getAdminOrderSourceDiagnostics,
    updateAdminOrderSource,
    syncAdminOrderSource,
    processAdminOrderSourceQueue,
    createBooking,
    listUserOrders,
    getUserOrderById,
    cancelUserOrder,
    checkoutCart,
    listAdminBookings,
    updateBookingStatus,
    handleWhatsAppWebhookGet,
    handleWhatsAppWebhookPost,
  };
}

const DEFAULT_EMAIL_ALERT_SUBJECT_PREFIX = "[Kumeel Al Nahab]";
const KUMEELTECH_DEFAULT_DISABLED_MESSAGE = "تم إيقاف التطبيق مؤقتاً من الإدارة.";
const TARKIB_PRO_DEFAULT_DISABLED_MESSAGE = "تم إيقاف تطبيق تركيب برو مؤقتاً من الإدارة.";
const TARKIB_PRO_PACKAGE_NAME = "com.tarkibpro.operations";
const DEFAULT_INBOUND_EMAIL_ADDRESSES = [
  "hashimaldrweish@trkeebpro.app",
  "bookings@trkeebpro.app",
  "customerservice@trkeebpro.app",
  "info@trkeebpro.app",
];

function parseEmailAddressList(value) {
  const seen = new Set();

  return String(value || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .filter((entry) => {
      const key = entry.toLowerCase();
      if (seen.has(key)) {
        return false;
      }

      seen.add(key);
      return true;
    });
}

function getAllowedInboundEmailAddresses(env = {}) {
  const configured = parseEmailAddressList(env.INBOUND_EMAIL_ALLOWED_TO);
  const list = configured.length ? configured : DEFAULT_INBOUND_EMAIL_ADDRESSES;
  return list.map((entry) => entry.toLowerCase());
}

function sanitizeEmailHeaderValue(value) {
  return String(value || "")
    .replace(/[\r\n]+/g, " ")
    .trim();
}

function getEmailHeader(message, name) {
  return sanitizeEmailHeaderValue(message?.headers?.get?.(name) || "");
}

function buildPlainTextEmail({ from, to, subject, text }) {
  const safeFrom = sanitizeEmailHeaderValue(from);
  const safeTo = sanitizeEmailHeaderValue(to);
  const safeSubject = sanitizeEmailHeaderValue(subject);
  const normalizedText = String(text || "").replace(/\r?\n/g, "\r\n");
  const raw = [
    `From: <${safeFrom}>`,
    `To: <${safeTo}>`,
    `Subject: ${safeSubject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    normalizedText,
    "",
  ].join("\r\n");

  return new EmailMessage(safeFrom, safeTo, raw);
}

async function readLastZamilSyncSuccessAt(env) {
  if (!shouldUseSupabaseRest(env)) throw new Error("Supabase REST is not configured");
  const rows = await supabaseRestRows(env, "sync_runs", {
    select: "started_at,finished_at",
    source_id: "eq.zamil",
    status: "eq.completed",
    order: "started_at.desc",
    limit: "1",
  });
  const row = rows[0];
  return row ? row.finished_at || row.started_at || null : null;
}

// The newest completed Full audit: a whole-export run, or the final window of a windowed sweep. Window runs that
// are not final are skipped; if none of the newest 50 completed Full runs qualifies, the audit counts as overdue.
async function readLastZamilFullSyncSuccessAt(env) {
  if (!shouldUseSupabaseRest(env)) throw new Error("Supabase REST is not configured");
  const rows = await supabaseRestRows(env, "sync_runs", {
    select: "started_at,finished_at,sweep:metadata_json->sweep",
    source_id: "eq.zamil",
    status: "eq.completed",
    "metadata_json->>syncMode": "eq.full",
    order: "started_at.desc",
    limit: "50",
  });
  const row = rows.find((item) => !item?.sweep || item.sweep.final === true);
  return row ? row.finished_at || row.started_at || null : null;
}

// Sends through the OPS_ALERT_EMAIL send_email binding. Throws when it is not configured so the caller counts the
// email channel as failed and still notifies admins in the app.
async function sendZamilAlertEmail(env, subject, text) {
  const from = String(env.OPS_ALERT_EMAIL_FROM || "").trim();
  const to = String(env.OPS_ALERT_EMAIL_TO || "").trim();
  if (typeof env.OPS_ALERT_EMAIL?.send !== "function" || !from || !to) {
    throw new Error("Zamil alert email is not configured");
  }
  await env.OPS_ALERT_EMAIL.send(buildPlainTextEmail({ from, to, subject, text }));
}

async function sendInboundEmailAlert(message, env, recipients = []) {
  const receivedAddress = sanitizeEmailHeaderValue(message.to);
  const senderAddress = sanitizeEmailHeaderValue(message.from);
  const originalSubject = getEmailHeader(message, "subject") || "(no subject)";
  const originalDate = getEmailHeader(message, "date") || new Date().toISOString();
  const alertSubject = `${DEFAULT_EMAIL_ALERT_SUBJECT_PREFIX} New inbound email for ${receivedAddress}`;
  const alertBody = [
    "A new inbound email was received by the API worker.",
    "",
    `To: ${receivedAddress}`,
    `From: ${senderAddress || "(empty envelope sender)"}`,
    `Subject: ${originalSubject}`,
    `Date: ${originalDate}`,
  ].join("\n");

  await Promise.all(
    recipients.map((recipient) =>
      env.SEND_EMAIL.send(
        buildPlainTextEmail({
          from: receivedAddress,
          to: recipient,
          subject: alertSubject,
          text: alertBody,
        })
      )
    )
  );
}


const {
  readAuthUser,
  readActiveUser,
  requireAdmin,
  requireRoles,
} = createAuthRequestHelpers({
  normalizeRoleList,
  normalizeServerRole,
  resolveRequestedWorkspaceRole,
});

const whatsappWorkflow = createWhatsAppWorkflowService({ getDatabase, requireRoles, readOrder: (env, id) => readServiceOrderById(env, id),
  canAccess: (env, actor, order) => canActorAccessOrderConversation(env, actor, order), json, readJson });

const {
  listInteractions: listCustomerInteractions,
  recordInteraction: recordCustomerInteraction,
  updateFollowUp: updateCustomerFollowUp,
} = createCustomerInteractionService({
  json,
  requireRoles,
  readActiveUser,
  getDatabase,
});

const {
  getSummary: getCustomerEngagementSummary,
  listFollowUps: listCustomerEngagementFollowUps,
  listTimeline: listCustomerEngagementTimeline,
  getContact: getCustomerEngagementContact,
} = createCustomerEngagementReadService({
  json,
  requireRoles,
  readActiveUser,
  getDatabase,
});

const {
  materialize: materializeCustomerEngagementFollowUps,
  materializeScheduled: materializeAutomaticCustomerFollowUps,
} = createCustomerEngagementAutomationService({
  json,
  requireRoles,
  readActiveUser,
  getDatabase,
});

const { createProjectWorkspace, listProjects, getProjectWorkspace } = createProjectsService({
  getDatabase,
  json,
  readJson,
  requireRoles,
});

const {
  getReferenceData: getProjectGeographyReferenceData,
  getProjectGeography,
  save: saveProjectGeography,
} = createProjectGeographyService({
  getDatabase,
  json,
  readJson,
  requireRoles,
});

const {
  getConfiguration: getProjectConfiguration,
  saveCatalog: saveProjectConfigurationCatalog,
  adjustBaseline: adjustProjectConfigurationBaseline,
  saveDraft: saveProjectConfigurationDraft,
  validateDraft: validateProjectConfigurationDraft,
  proposeDraft: proposeProjectConfigurationDraft,
  publishVersion: publishProjectConfigurationVersion,
  listVersions: listProjectConfigurationVersions,
  compareVersions: compareProjectConfigurationVersions,
  listChangeRequests: listProjectChangeRequests,
  saveChangeRequest: saveProjectChangeRequest,
  proposeChangeRequest: proposeProjectChangeRequest,
  decideChangeRequest: decideProjectChangeRequest,
  applyChangeRequest: applyProjectChangeRequest,
} = createProjectConfigurationService({
  getDatabase,
  json,
  readJson,
  requireRoles,
});

const { preview: previewAssignmentPolicy, commit: commitAssignmentPolicy, autoAssign: autoAssignAssignmentPolicy, assignPersistedOrder: assignPersistedOrderByPolicy, planAutomationPage } = createAssignmentPolicyWorkflowService({
  getDatabase, json, readJson, requireRoles, dispatchAssignmentPushOutbox, readImportedTechnicianAssignment, readAssignmentSettings, writeAuditLog, enqueueAssignmentAutomation: (env, scope) => assignmentAutomationQueue.enqueue(env, scope),
});

const { read: readAssignmentPolicies, save: saveAssignmentPolicy, listRuns: listAssignmentAutomationRuns } = createAssignmentPolicyAdminService({
  getDatabase, json, readJson, requireRoles, writeAuditLog,
});

const { list: listOrderAttention, digest: sendOrderAttentionDigest } = createOrderAttentionService({
  getDatabase, json, requireRoles, readAssignmentSettings,
  notifyUsersByRoles: (...args) => notifyUsersByRoles(...args),
  getToday: getRiyadhTodayString, shiftDate: shiftRiyadhDateString,
});

const reconcileZamilExport = createZamilExportReconcileService({ getDatabase, json, readJson, requireRoles });

const { run: runAssignmentAutomation, execute: executeAssignmentAutomation } = createAssignmentAutomationService({
  getDatabase, hasValidVpsAutomationToken, json, planAutomationPage, dispatchAssignmentPushOutbox,
});

const assignmentAutomationQueue = createAssignmentAutomationQueueService({
  getDatabase, readAssignmentSettings, executeAutomation: executeAssignmentAutomation,
});

const {
  getProfile: getProjectPlanningProfile,
  updateProfile: updateProjectPlanningProfile,
  createProposal: createProjectPlanProposal,
  listVersions: listProjectPlanVersions,
  approveVersion: approveProjectPlanVersion,
  getCommandCenter: getProjectCommandCenter,
} = createProjectPlanningService({
  getDatabase,
  json,
  readJson,
  requireRoles,
});

const {
  previewImport: previewProjectSiteImport,
  commitImport: commitProjectSiteImport,
  listImports: listProjectSiteImports,
  listImportIssues: listProjectSiteImportIssues,
  listSites: listProjectSites,
} = createProjectSiteImportService({
  getDatabase,
  json,
  readJson,
  requireRoles,
});

const {
  getFormOptions: getProjectSchoolFormOptions,
  getSchool: getProjectSchool,
  createSchool: createProjectSchool,
  updateSchool: updateProjectSchool,
  setSchoolQuantities: setProjectSchoolQuantities,
  deactivateSchool: deactivateProjectSchool,
  reactivateSchool: reactivateProjectSchool,
} = createProjectSchoolService({
  getDatabase,
  json,
  requireRoles,
});

const {
  read: readSchoolOperations,
  command: commandSchoolOperations,
  readCustomer: readCustomerSchoolOperations,
} = createSchoolOperationsService({ getDatabase, json, requireRoles });

const additionalWorks = createAdditionalWorksService({ getDatabase, json, requireRoles });
const siteIssues = createOrderSiteIssuesService({ getDatabase, json, requireRoles, dispatchAssignmentPushOutbox });
const fieldGuide = createFieldGuideService({ getDatabase, json, requireRoles });
const workProjects = createWorkProjectsService({ getDatabase, json, requireRoles });
const customerPaidOrders = createCustomerPaidOrdersService({ getDatabase, json, requireRoles, mapOrder: (row) => mapServiceOrderRow(row) });
const assistant = createAssistantService({ getDatabase, json, requireRoles });

const {
  getExecution: getProjectExecution,
  listManagedProjects: listTechnicianProjects,
  getTechnicianTasks: getTechnicianProjectTasks,
  upsertTeam: upsertProjectExecutionTeam,
  assignSites: assignProjectExecutionSites,
  assignTechnician: assignProjectExecutionTechnician,
  transitionSite: transitionProjectExecutionSite,
  executeSiteAction: executeProjectExecutionAction,
  addSiteEvidence: addProjectExecutionSiteEvidence,
  getEvidence: getProjectExecutionEvidence,
  setEvidenceVisibility: setProjectExecutionEvidenceVisibility,
} = createProjectExecutionService({
  getDatabase,
  json,
  readJson,
  requireRoles,
});

const { getProgress: getProjectProgressReport } = createProjectReportingService({
  getDatabase,
  json,
  requireRoles,
});

const {
  listProjectAccess: listProjectCustomerAccess,
  setProjectAccess: setProjectCustomerAccess,
  listMyProjects: listCustomerProjects,
  getMyActivity: getCustomerProjectActivity,
  getMyProject: getCustomerProject,
  getMySchool: getCustomerProjectSchool,
  getMyEvidence: getCustomerProjectEvidence,
  getMyInstallationReport: getCustomerInstallationReport,
  exportMyInstallationReport: exportCustomerInstallationReport,
} = createProjectCustomerService({
  getDatabase,
  json,
  readJson,
  requireRoles,
});

const systemAuthority = createSystemAuthorityService({ getDatabase });
const awV2 = createAwV2Service({ getDatabase, json, requireRoles, systemAuthority });
const schoolCustomerSubmissions = createProjectCustomerSubmissionService({ getDatabase, json, requireRoles });
const listSchoolCustomerSubmissions = (...args) => schoolCustomerSubmissions.list(...args);
const getSchoolCustomerSubmissionFile = (...args) => schoolCustomerSubmissions.file(...args);
const submitSchoolCustomerSubmission = (...args) => schoolCustomerSubmissions.submit(...args);
const managedAccountAuthority = createManagedAccountAuthorityService({ systemAuthority });
const managedAccountAuthorityHandler = createManagedAccountAuthorityHandler({
  managedAccountAuthority,
  json,
});
const managedTechnicianAuthorityGuard = createManagedTechnicianAuthorityGuard({
  managedAccountAuthorityHandler,
  readCurrentRoles: readAdminUserWorkspaceRoles,
});

const {
  listUploaderAccess: listProjectUploaderAccess,
  setUploaderAccess: setProjectUploaderAccess,
  listProjectAudit,
} = createProjectAccessService({
  getDatabase,
  json,
  readJson,
  requireRoles,
});

const { getAuthSession } = createAuthSessionService({
  readActiveUser,
  readTechnicianForUser: readLegacyLoginTechnician,
  readSystemAuthoritiesForUser: systemAuthority.listForUser,
  mapTechnician,
});

const { refreshAuthSession, refreshMobileSession } = createAuthRefreshService();
const { logout } = createAuthLogoutService();
const supabaseAdminAuth = createSupabaseAdminAuthService();
const { changePassword } = createPasswordChangeService({
  getDatabase,
  readAuthUser,
  readJson,
  supabaseAdminAuth,
  writeAuditLog,
});

const {
  getPushNotificationConfig,
  subscribe,
  pushNotification,
  sendPushToUser,
  listNotifications,
  registerFcmDeviceToken,
  markNotificationRead,
  markAllNotificationsRead,
} = createNotificationService({
  json,
  readJson,
  readActiveUser,
  requireAdmin,
  getWorkspacePathForRole,
  getDatabase,
});

function createNotificationRecord(env, userId, title, body, kind = "info", relatedOrderId = null, targetRole = "") {
  return getDatabase(env).notifications.createRow({
    userId: Number(userId),
    title,
    body,
    kind,
    relatedOrderId: relatedOrderId ? Number(relatedOrderId) : null,
    targetRole: String(targetRole || "").trim(),
  });
}

const notificationsHelpers = createNotificationHelpers({
  normalizeRoleList,
  normalizeServerRole,
  getRiyadhTodayString,
  shiftRiyadhDateString,
  resolveImportedTechnicianTarget,
  buildOperationsNewOrderNotification,
  createNotificationRecord,
  sendPushToUser,
  getDatabase,
  dispatchNotificationPush: dispatchAssignmentPushOutbox,
});

const {
  createNotification,
  readActiveUsersByRoles,
  notifyUsersByRoles,
  notifyOperationsManagersAboutNewOrder,
  notifyImportedOrderStakeholders,
  notifyOperationsManagersAboutStatusChange,
  maybeNotifyOperationsManagersAboutReturnOverdue,
  buildTechnicianTaskNotificationBody,
} = notificationsHelpers;

async function register(request, env) {
  const body = await readJson(request);
  const name = (body.name || "").trim();
  const email = (body.email || "").toLowerCase().trim();
  const password = body.password || "";

  if (!name || !email || password.length < 6) {
    return json({ message: "Invalid name, email, or password" }, 400, request, env);
  }

  const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?")
    .bind(email)
    .first();

  if (existing) {
    return json({ message: "Email already exists" }, 409, request, env);
  }

  const passwordHash = await hashPassword(password, email);
  const created = await env.DB.prepare(
    "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(name, email, passwordHash, "member", "active")
    .run();

  const userId = created.meta.last_row_id;
  const user = { id: userId, name, email, role: "member", status: "active" };
  const jwtSecret = getJwtSecret(env, request);
  const token = await signJwt(
    { sub: String(userId), email, name, role: user.role, status: user.status, sessionVersion: 1 },
    jwtSecret
  );

  return authJson({ token, user }, 201, request, env, token);
}

async function login(
  request,
  env,
  { browserSessionOnly = false, nativeMobileSession = false, legacyCompatibility = false } = {},
) {
  const body = await readJson(request);
  const email = normalizeLoginEmail(body.email || "");
  const password = body.password || "";
  const requestedWorkspaceRole = body.workspaceRole || request.headers.get("X-Workspace-Role") || "";
  let supabaseResponse = null;

  if (!email || !password) {
    return json({ message: "Email and password are required" }, 400, request, env);
  }

  if (getSupabasePublicKey(env)) {
    supabaseResponse = await loginWithSupabaseAuth(request, env, {
      email,
      password,
      requestedWorkspaceRole,
      browserSessionOnly,
      nativeMobileSession,
    });
    if (![401, 403].includes(supabaseResponse.status)) {
      return supabaseResponse;
    }

    if (!legacyCompatibility && isRollingAuthMigrationEnabled(env)) {
      const migrationResponse = await migrateLegacyLoginToSupabaseAuth(request, env, {
        email,
        password,
        requestedWorkspaceRole,
      });
      if (migrationResponse) {
        return migrationResponse.status === 204
          ? loginWithSupabaseAuth(request, env, {
              email,
              password,
              requestedWorkspaceRole,
              browserSessionOnly,
              nativeMobileSession,
            })
          : migrationResponse;
      }
    }
  }

  if (!legacyCompatibility) {
    if (supabaseResponse) return supabaseResponse;
    return json({ message: "Supabase authentication is not configured" }, 500, request, env);
  }

  try {
    return await loginWithLegacyAuth(request, env, {
      email,
      password,
      requestedWorkspaceRole,
      browserSessionOnly,
      nativeMobileSession,
    });
  } catch (error) {
    if (supabaseResponse && isSupabaseBackendKeyError(error)) {
      return supabaseResponse;
    }
    throw error;
  }
}

async function migrateLegacyLoginToSupabaseAuth(
  request,
  env,
  { email, password, requestedWorkspaceRole },
) {
  const user = await readLegacyLoginUser(env, email);
  if (!user || user.auth_user_id) return null;
  if (String(user.status || "active") !== "active") {
    return json({ message: "This account is inactive" }, 403, request, env);
  }

  const passwordValid = await verifyPassword(password, user.email, user.password_hash);
  if (!passwordValid) return null;

  const workspaceRoles = await readLegacyLoginWorkspaceRoles(env, user.id, user.role);
  const activeRole = resolveRequestedWorkspaceRole(requestedWorkspaceRole, workspaceRoles);
  const created = await supabaseAdminAuth.createIdentity(env, {
    email: user.email,
    password,
    role: user.role,
    workspaceRoles,
  });
  if (!created.ok) {
    if (created.kind === "password_policy") {
      return json({
        message: "Password upgrade required. Ask an administrator to set a stronger password.",
        code: "password_upgrade_required",
      }, 409, request, env);
    }
    if (created.kind === "duplicate") {
      return json({
        message: "This account requires an administrator to complete its Auth link.",
        code: "auth_link_required",
      }, 409, request, env);
    }
    return json({ message: "Authentication migration is temporarily unavailable" }, 503, request, env);
  }

  const authUserId = String(created.user?.id || "").trim();
  if (!authUserId) {
    return json({ message: "Authentication migration is temporarily unavailable" }, 503, request, env);
  }

  let linkedRows = [];
  try {
    const result = await supabaseRestRequest(env, "users", {
      method: "PATCH",
      params: {
        id: `eq.${String(user.id)}`,
        auth_user_id: "is.null",
        select: "id,auth_user_id",
      },
      headers: { Prefer: "return=representation" },
      body: {
        auth_user_id: authUserId,
        password_hash: SUPABASE_AUTH_MANAGED_PASSWORD_HASH,
        must_change_password: true,
      },
    });
    linkedRows = Array.isArray(result) ? result : [];
  } catch {
    linkedRows = [];
  }

  if (linkedRows.length !== 1 || String(linkedRows[0].auth_user_id || "") !== authUserId) {
    await supabaseAdminAuth.deleteIdentity(env, authUserId);
    return json({ message: "Authentication migration is temporarily unavailable" }, 503, request, env);
  }

  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.LOGIN,
    actor: { id: user.id, name: user.name, email: user.email, role: activeRole },
    action: AUDIT_ACTIONS.LOGIN,
    targetType: "user",
    targetId: String(user.id),
    targetLabel: user.name,
    metadata: { authMigration: "supabase", workspaceRole: activeRole, workspaceRoles },
  });

  return new Response(null, { status: 204 });
}

function isSupabaseBackendKeyError(error) {
  const message = String(error?.message || error || "").toLowerCase();
  return message.includes("invalid api key") || message.includes("supabase") && message.includes("api key");
}

async function loginWithLegacyAuth(
  request,
  env,
  { email, password, requestedWorkspaceRole, browserSessionOnly, nativeMobileSession }
) {
  const user = await readLegacyLoginUser(env, email);

  if (!user) {
    await writeAuditLog(env, request, {
      eventType: AUDIT_EVENT_TYPES.LOGIN_FAILED,
      actor: { email, name: email },
      action: AUDIT_ACTIONS.LOGIN_FAILED,
      targetType: "user",
      targetId: email,
      targetLabel: email,
      metadata: { reason: "invalid_credentials" },
    });
    return json({ message: "Invalid credentials" }, 401, request, env);
  }

  if ((user.status || "active") !== "active") {
    await writeAuditLog(env, request, {
      eventType: AUDIT_EVENT_TYPES.LOGIN_FAILED,
      actor: { id: user.id, email: user.email, name: user.name, role: user.role },
      action: AUDIT_ACTIONS.LOGIN_INACTIVE,
      targetType: "user",
      targetId: String(user.id),
      targetLabel: user.name,
      metadata: { reason: "inactive_account" },
    });
    return json({ message: "This account is inactive" }, 403, request, env);
  }

  const passwordValid = await verifyPassword(password, user.email, user.password_hash);
  if (!passwordValid) {
    await writeAuditLog(env, request, {
      eventType: AUDIT_EVENT_TYPES.LOGIN_FAILED,
      actor: { id: user.id, email: user.email, name: user.name, role: user.role },
      action: AUDIT_ACTIONS.LOGIN_FAILED,
      targetType: "user",
      targetId: String(user.id),
      targetLabel: user.name,
      metadata: { reason: "invalid_credentials" },
    });
    return json({ message: "Invalid credentials" }, 401, request, env);
  }

  const workspaceRoles = await readLegacyLoginWorkspaceRoles(env, user.id, user.role);
  const activeRole = resolveRequestedWorkspaceRole(requestedWorkspaceRole, workspaceRoles);
  const systemAuthorities = await systemAuthority.listForUser(env, user.id);

  const technician = await readMappedTechnicianAuthProfile({
    env,
    userId: user.id,
    role: normalizeServerRole(activeRole),
    email: user.email,
    readTechnicianForUser: readLegacyLoginTechnician,
    mapTechnician,
  });

  const jwtSecret = getJwtSecret(env, request);
  const token = await signJwt(
    {
      sub: String(user.id),
      email: user.email,
      name: user.name,
      role: activeRole,
      roles: workspaceRoles,
      status: user.status || "active",
      sessionVersion: Number(user.session_version || 1) || 1,
    },
    jwtSecret
  );

  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.LOGIN,
    actor: { id: user.id, name: user.name, email: user.email, role: activeRole },
    action: AUDIT_ACTIONS.LOGIN,
    targetType: "user",
    targetId: String(user.id),
    targetLabel: user.name,
    metadata: { workspaceRole: activeRole, workspaceRoles },
  });

  return authJson(
    {
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: activeRole,
        workspaceRoles,
        systemAuthorities,
        status: user.status || "active",
        sessionVersion: Number(user.session_version || 1) || 1,
        mustChangePassword: Boolean(user.must_change_password),
        ...buildTechnicianAuthFields(technician),
      },
    },
    200,
    request,
    env,
    token,
    { browserSessionOnly, nativeMobileSession }
  );
}

async function readLegacyLoginUser(env, email) {
  return getDatabase(env).identity.getLegacyUserByEmail(email);
}

async function readLegacyLoginWorkspaceRoles(env, userId, fallbackRole) {
  const { results } = await getDatabase(env).identity.listWorkspaceRoles(userId);
  return normalizeRoleList([fallbackRole, ...(results || []).map((row) => row.role)])
    .map((role) => role === "team_manager" ? "operations_manager" : role);
}

async function readLegacyLoginTechnician(env, userId) {
  return getDatabase(env).identity.getTechnicianByUserId(userId);
}

async function supabaseRestRows(env, table, params = {}) {
  const body = await supabaseRestRequest(env, table, { params });
  return Array.isArray(body) ? body : [];
}

async function supabaseRestRequest(env, table, options = {}) {
  const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const apiKeys = getSupabaseBackendKeys(env);
  const schema = String(env.SUPABASE_SCHEMA || "public").trim() || "public";
  if (!baseUrl || !apiKeys.length) {
    throw new Error("Supabase REST is not configured");
  }

  const url = new URL(`${baseUrl}/rest/v1/${table}`);
  for (const [key, value] of Object.entries(options.params || {})) {
    url.searchParams.set(key, value);
  }

  let lastError = null;
  for (const apiKey of apiKeys) {
    const response = await fetch(url, {
      method: options.method || "GET",
      headers: {
        Accept: "application/json",
        ...buildSupabaseServiceHeaders(apiKey),
        "Accept-Profile": schema,
        "Content-Profile": schema,
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const text = await response.text();
    const body = text ? JSON.parse(text) : null;
    if (response.ok) {
      return body;
    }
    const message = body?.message || body?.hint || text || `Supabase ${table} request failed`;
    lastError = new Error(message);
    if (![401, 403, 404].includes(Number(response.status)) && !/schema cache|permission denied|invalid api key/i.test(message)) {
      throw lastError;
    }
  }
  throw lastError || new Error(`Supabase ${table} request failed`);
}

function shouldUseSupabaseRest(env = {}) {
  const provider = String(env.DB_PROVIDER || "").trim().toLowerCase();
  return provider === "supabase" || provider === "postgres";
}

async function loginWithSupabaseAuth(
  request,
  env,
  { email, password, requestedWorkspaceRole, browserSessionOnly, nativeMobileSession }
) {
  const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const publishableKey = getSupabasePublicKey(env);
  const secretKey = getSupabaseBackendKey(env);
  if (!baseUrl || !publishableKey || !secretKey) {
    return json({ message: "Supabase authentication is not configured" }, 500, request, env);
  }

  const authResponse = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const authBody = await authResponse.json().catch(() => ({}));
  if (!authResponse.ok || !authBody.access_token || !authBody.user) {
    return json({ message: "Invalid credentials" }, 401, request, env);
  }

  const profileResponse = await fetch(
    `${baseUrl}/rest/v1/users?auth_user_id=eq.${encodeURIComponent(authBody.user.id)}&select=id,name,email,status,role,must_change_password`,
    { headers: buildSupabaseServiceHeaders(secretKey) }
  );
  const profiles = await profileResponse.json().catch(() => []);
  const profile = Array.isArray(profiles) ? profiles[0] : null;
  if (!profileResponse.ok || !profile || String(profile.status || "active") !== "active") {
    return json({
      message: profile && String(profile.status || "active") !== "active"
        ? "This account is inactive"
        : "User profile is unavailable",
    }, 403, request, env);
  }

  const assignedRoles = await supabaseRestRows(env, "user_workspace_roles", {
    select: "role",
    user_id: `eq.${String(profile.id)}`,
  });
  const rawRoles = normalizeRoleList([
    profile.role,
    ...assignedRoles.map((item) => item.role),
  ]);
  const workspaceRoles = normalizeRoleList(rawRoles.map((role) => role === "team_manager" ? "operations_manager" : role));
  const activeRole = resolveRequestedWorkspaceRole(requestedWorkspaceRole, workspaceRoles);
  const systemAuthorities = await systemAuthority.listForUser(env, profile.id);
  const technician = await readMappedTechnicianAuthProfile({
    env,
    userId: profile.id,
    role: normalizeServerRole(activeRole),
    email: profile.email || email,
    readTechnicianForUser: readLegacyLoginTechnician,
    mapTechnician,
  });

  return authJson(
    {
      token: authBody.access_token,
      refreshToken: authBody.refresh_token,
      expiresAt: authBody.expires_at,
      user: {
        id: String(profile.id),
        name: profile.name || email,
        email: profile.email || email,
        role: activeRole,
        workspaceRoles,
        systemAuthorities,
        status: "active",
        mustChangePassword: Boolean(profile.must_change_password),
        ...buildTechnicianAuthFields(technician),
      },
    },
    200,
    request,
    env,
    authBody.access_token,
    {
      refreshToken: authBody.refresh_token,
      accessMaxAge: authBody.expires_in,
      browserSessionOnly,
      nativeMobileSession,
    }
  );
}

function authJson(
  data,
  status,
  request,
  env,
  token,
  { refreshToken = "", accessMaxAge, browserSessionOnly = false, nativeMobileSession = false } = {}
) {
  const headers = new Headers();
  if (!nativeMobileSession) {
    headers.append("Set-Cookie", buildAuthCookie(token, request, {
      ...(accessMaxAge === undefined ? {} : { maxAge: accessMaxAge }),
    }));
    if (refreshToken) {
      headers.append("Set-Cookie", buildRefreshCookie(refreshToken, request));
    }
  }
  return json(
    buildLoginResponsePayload(data, { browserSessionOnly, nativeMobileSession }),
    status,
    request,
    env,
    headers
  );
}

function normalizeLoginEmail(value) {
  const normalized = String(value || "").toLowerCase().trim();
  return LOGIN_EMAIL_ALIASES.get(normalized) || normalized;
}

async function listProducts(request, url, env) {
  const category = (url.searchParams.get("category") || "").trim();
  const city = (url.searchParams.get("city") || "").trim();
  const limit = Math.min(Number(url.searchParams.get("limit") || 12), 50);
  const page = Math.max(Number(url.searchParams.get("page") || 1), 1);
  const offset = (page - 1) * limit;

  let query =
    "SELECT id, owner_user_id, name, description, category, city, price_per_day, rating, image_url, quantity FROM products WHERE 1=1";
  const binds = [];

  if (category) {
    query += " AND category = ?";
    binds.push(category);
  }

  if (city) {
    query += " AND city LIKE ?";
    binds.push(`%${city}%`);
  }

  query += " ORDER BY id DESC LIMIT ? OFFSET ?";
  binds.push(limit, offset);

  const { results } = await env.DB.prepare(query).bind(...binds).all();

  return json(
    {
      products: (results || []).map(mapProduct),
      page,
      limit,
    },
    200,
    request,
    env
  );
}

async function getProductById(request, id, env) {
  if (!/^\d+$/.test(String(id))) {
    return json({ message: "Invalid product id" }, 400, request, env);
  }

  const product = await env.DB.prepare(
    "SELECT id, owner_user_id, name, description, category, city, price_per_day, rating, image_url, quantity FROM products WHERE id = ?"
  )
    .bind(Number(id))
    .first();

  if (!product) {
    return json({ message: "Product not found" }, 404, request, env);
  }

  return json({ product: mapProduct(product) }, 200, request, env);
}

async function createProduct(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const body = await readJson(request);
  const product = normalizeProductInput(body);
  if (product.error) {
    return json({ message: product.error }, 400, request, env);
  }

  const created = await env.DB.prepare(
    "INSERT INTO products (owner_user_id, name, description, category, city, price_per_day, rating, image_url, quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(
      Number(admin.sub),
      product.name,
      product.description,
      product.category,
      product.city,
      product.pricePerDay,
      product.rating,
      product.imageUrl,
      product.quantity
    )
    .run();

  return json({ id: created.meta.last_row_id, message: "Product created" }, 201, request, env);
}

async function updateProduct(request, id, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  if (!/^\d+$/.test(String(id))) {
    return json({ message: "Invalid product id" }, 400, request, env);
  }

  const existing = await env.DB.prepare("SELECT id FROM products WHERE id = ?").bind(Number(id)).first();
  if (!existing) {
    return json({ message: "Product not found" }, 404, request, env);
  }

  const body = await readJson(request);
  const product = normalizeProductInput(body);
  if (product.error) {
    return json({ message: product.error }, 400, request, env);
  }

  await env.DB.prepare(
    "UPDATE products SET name = ?, description = ?, category = ?, city = ?, price_per_day = ?, rating = ?, image_url = ?, quantity = ? WHERE id = ?"
  )
    .bind(
      product.name,
      product.description,
      product.category,
      product.city,
      product.pricePerDay,
      product.rating,
      product.imageUrl,
      product.quantity,
      Number(id)
    )
    .run();

  return json({ message: "Product updated" }, 200, request, env);
}

async function deleteProduct(request, id, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  if (!/^\d+$/.test(String(id))) {
    return json({ message: "Invalid product id" }, 400, request, env);
  }

  const deleted = await env.DB.prepare("DELETE FROM products WHERE id = ?").bind(Number(id)).run();
  if (!deleted.meta.changes) {
    return json({ message: "Product not found" }, 404, request, env);
  }

  return json({ message: "Product deleted" }, 200, request, env);
}

async function listAdminProducts(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const { results } = await env.DB.prepare(
    `SELECT p.id, p.owner_user_id, p.name, p.description, p.category, p.city, p.price_per_day, p.rating, p.image_url, p.quantity,
            u.name AS owner_name, u.email AS owner_email
     FROM products p
     LEFT JOIN users u ON u.id = p.owner_user_id
     ORDER BY p.id DESC`
  ).all();

  return json(
    {
      products: (results || []).map((row) => ({
        ...mapProduct(row),
        ownerName: row.owner_name || null,
        ownerEmail: row.owner_email || null,
      })),
    },
    200,
    request,
    env
  );
}

async function getFooterSettings(request, env) {
  const settings = await readFooterSettings(env);
  return json({ footer: settings }, 200, request, env);
}

async function getHomeSettings(request, env) {
  const settings = await readHomeSettings(env);
  return json({ homeSettings: settings }, 200, request, env);
}

// Which engine decides: policy mode replaces the legacy engine only when its flag is the literal "true".
function readAssignmentEngineState(env = {}) {
  return {
    policyModeEnabled: env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true",
    policyWritesEnabled: env.ASSIGNMENT_POLICY_WRITES_ENABLED === "true",
  };
}

async function getAssignmentSettings(request, env) {
  const user = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!user) {
    return json({ message: "Operations manager access required" }, 403, request, env);
  }

  const settings = await readAssignmentSettings(env);
  return json({ assignmentSettings: settings, assignmentEngine: readAssignmentEngineState(env) }, 200, request, env);
}

async function updateAssignmentSettings(request, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!actor) {
    return json({ message: "Operations manager access required" }, 403, request, env);
  }

  const previous = await readAssignmentSettings(env);
  const { expectedUpdatedAt: rawExpectedUpdatedAt, ...body } = (await readJson(request)) || {};
  // Optional optimistic-concurrency precondition; clients that omit it keep last-write-wins.
  const expectedUpdatedAt = rawExpectedUpdatedAt === undefined || rawExpectedUpdatedAt === null ? "" : String(rawExpectedUpdatedAt).trim();
  if (rawExpectedUpdatedAt !== undefined && rawExpectedUpdatedAt !== null && (!expectedUpdatedAt || !Number.isFinite(Date.parse(expectedUpdatedAt)))) {
    return json({ message: "A valid expectedUpdatedAt is required", code: "INVALID_ASSIGNMENT_SETTINGS_PRECONDITION" }, 400, request, env);
  }
  const staleResponse = (current) => json({
    message: "Assignment settings changed in another session",
    code: "STALE_ASSIGNMENT_SETTINGS",
    assignmentSettings: current,
  }, 409, request, env);
  if (expectedUpdatedAt && previous.updatedAt && Date.parse(previous.updatedAt) !== Date.parse(expectedUpdatedAt)) {
    return staleResponse(previous);
  }
  const settings = await writeAssignmentSettings(env, {
    ...previous,
    ...body,
    lastAutomaticRunAt: previous.lastAutomaticRunAt,
    lastAutomaticRunStatus: previous.lastAutomaticRunStatus,
    lastAutomaticRunError: previous.lastAutomaticRunError,
    lastAutomaticRunSummary: previous.lastAutomaticRunSummary,
  }, undefined, { expectedUpdatedAt: expectedUpdatedAt ? previous.updatedAt || expectedUpdatedAt : "" });
  if (!settings) {
    return staleResponse(await readAssignmentSettings(env));
  }
  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.SETTINGS_UPDATED,
    actor,
    action: "assignment_settings_updated",
    targetType: "assignment_settings",
    targetId: "assignment_settings",
    targetLabel: "Assignment settings",
    before: previous,
    after: settings,
    metadata: { scope: "operations_assignment" },
  });
  return json({ message: "Assignment settings updated", assignmentSettings: settings }, 200, request, env);
}

async function getAdminFooterSettings(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const settings = await readFooterSettings(env);
  return json({ footer: settings, updatedAt: await readContentSettingsRevision(env, "footer") }, 200, request, env);
}

async function updateAdminFooterSettings(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const { expectedUpdatedAt: rawExpectedUpdatedAt, ...body } = (await readJson(request)) || {};
  const precondition = readContentPrecondition(rawExpectedUpdatedAt);
  if (precondition.error) return json(precondition.error, 400, request, env);
  const normalized = normalizeFooterSettingsInput(body);
  if (normalized.error) {
    return json({ message: normalized.error }, 400, request, env);
  }

  if (precondition.value || precondition.expectAbsent) {
    const settingsStore = getDatabase(env).settings;
    const row = await settingsStore[precondition.expectAbsent ? "insertContentSettingsRowIfAbsent" : "updateContentSettingsRowIfCurrent"]({
      table: "footer_settings",
      expectedUpdatedAt: precondition.value,
      values: {
        about_text: normalized.aboutText,
        useful_links_json: normalized.usefulLinks,
        customer_service_links_json: normalized.customerServiceLinks,
        social_links_json: normalized.socialLinks,
        copyright_text: normalized.copyrightText,
      },
    });
    if (!row) {
      return json({ message: "Footer changed in another session", code: "STALE_CONTENT_SETTINGS",
        footer: await readFooterSettings(env), updatedAt: await readContentSettingsRevision(env, "footer") }, 409, request, env);
    }
  } else await env.DB.prepare(
    `INSERT INTO footer_settings (
      id,
      about_text,
      useful_links_json,
      customer_service_links_json,
      social_links_json,
      copyright_text,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET
      about_text = excluded.about_text,
      useful_links_json = excluded.useful_links_json,
      customer_service_links_json = excluded.customer_service_links_json,
      social_links_json = excluded.social_links_json,
      copyright_text = excluded.copyright_text,
      updated_at = CURRENT_TIMESTAMP`
  )
    .bind(
      1,
      normalized.aboutText,
      JSON.stringify(normalized.usefulLinks),
      JSON.stringify(normalized.customerServiceLinks),
      JSON.stringify(normalized.socialLinks),
      normalized.copyrightText
    )
    .run();

  const settings = await readFooterSettings(env);
  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.SETTINGS_UPDATED,
    actor: admin,
    action: AUDIT_ACTIONS.FOOTER_SETTINGS_UPDATED,
    targetType: "footer_settings",
    targetId: "1",
    targetLabel: "Footer settings",
    metadata: { scope: "footer" },
  });
  return json({ message: "Footer updated", footer: settings, updatedAt: await readContentSettingsRevision(env, "footer") }, 200, request, env);
}

// Optional optimistic-concurrency precondition for the admin home/footer editors.
function readContentPrecondition(raw) {
  if (raw === undefined || raw === null) return { value: "" };
  const value = String(raw).trim();
  if (raw === "") return { value: "", expectAbsent: true }; // editor loaded defaults: no row existed yet
  if (!value || !Number.isFinite(Date.parse(value))) {
    return { error: { message: "A valid expectedUpdatedAt is required", code: "INVALID_CONTENT_SETTINGS_PRECONDITION" } };
  }
  return { value };
}

async function getAdminHomeSettings(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const settings = await readHomeSettings(env);
  return json({ homeSettings: settings, updatedAt: await readContentSettingsRevision(env, "home") }, 200, request, env);
}

async function updateAdminHomeSettings(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const { expectedUpdatedAt: rawExpectedUpdatedAt, ...body } = (await readJson(request)) || {};
  const precondition = readContentPrecondition(rawExpectedUpdatedAt);
  if (precondition.error) return json(precondition.error, 400, request, env);
  const normalized = normalizeHomeSettingsInput(body);
  if (normalized.error) {
    return json({ message: normalized.error }, 400, request, env);
  }
  const homePayload = {
    contentVersion: 4,
    heroNote: normalized.heroNote,
    heroHighlights: normalized.heroHighlights,
    stats: normalized.stats,
    aboutTitle: normalized.aboutTitle,
    aboutText: normalized.aboutText,
    servicesTitle: normalized.servicesTitle,
    services: normalized.services,
    featuresTitle: normalized.featuresTitle,
    features: normalized.features,
    galleryTitle: normalized.galleryTitle,
    galleryImages: normalized.galleryImages,
    testimonialsTitle: normalized.testimonialsTitle,
    testimonials: normalized.testimonials,
    contactTitle: normalized.contactTitle,
    phone: normalized.phone,
    whatsappNumber: normalized.whatsappNumber,
    coverageText: normalized.coverageText,
    hoursText: normalized.hoursText,
  };

  if (precondition.value || precondition.expectAbsent) {
    const settingsStore = getDatabase(env).settings;
    const row = await settingsStore[precondition.expectAbsent ? "insertContentSettingsRowIfAbsent" : "updateContentSettingsRowIfCurrent"]({
      table: "home_settings",
      expectedUpdatedAt: precondition.value,
      values: {
        hero_kicker: normalized.heroKicker,
        hero_title: normalized.heroTitle,
        hero_subtitle: normalized.heroSubtitle,
        primary_button_text: normalized.primaryButtonText,
        primary_button_url: normalized.primaryButtonUrl,
        secondary_button_text: normalized.secondaryButtonText,
        secondary_button_url: normalized.secondaryButtonUrl,
        stats_json: homePayload,
      },
    });
    if (!row) {
      return json({ message: "Home settings changed in another session", code: "STALE_CONTENT_SETTINGS",
        homeSettings: await readHomeSettings(env), updatedAt: await readContentSettingsRevision(env, "home") }, 409, request, env);
    }
  } else {

  await env.DB.prepare(
    `INSERT INTO home_settings (
      id,
      hero_kicker,
      hero_title,
      hero_subtitle,
      primary_button_text,
      primary_button_url,
      secondary_button_text,
      secondary_button_url,
      stats_json,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET
      hero_kicker = excluded.hero_kicker,
      hero_title = excluded.hero_title,
      hero_subtitle = excluded.hero_subtitle,
      primary_button_text = excluded.primary_button_text,
      primary_button_url = excluded.primary_button_url,
      secondary_button_text = excluded.secondary_button_text,
      secondary_button_url = excluded.secondary_button_url,
      stats_json = excluded.stats_json,
      updated_at = CURRENT_TIMESTAMP`
  )
    .bind(
      1,
      normalized.heroKicker,
      normalized.heroTitle,
      normalized.heroSubtitle,
      normalized.primaryButtonText,
      normalized.primaryButtonUrl,
      normalized.secondaryButtonText,
      normalized.secondaryButtonUrl,
      JSON.stringify(homePayload)
    )
    .run();
  }

  const settings = await readHomeSettings(env);
  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.SETTINGS_UPDATED,
    actor: admin,
    action: AUDIT_ACTIONS.HOME_SETTINGS_UPDATED,
    targetType: "home_settings",
    targetId: "1",
    targetLabel: "Home settings",
    metadata: { scope: "home" },
  });
  return json({ message: "Home settings updated", homeSettings: settings, updatedAt: await readContentSettingsRevision(env, "home") }, 200, request, env);
}

async function ensureDesktopLicenseTables(env) {
  if (!env.DB) {
    throw new Error("DB binding is required for desktop license control");
  }

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS desktop_license_apps (
      app TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      default_allowed INTEGER NOT NULL DEFAULT 0,
      message TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL DEFAULT '',
      password_updated_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
  ).run();

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS desktop_license_devices (
      app TEXT NOT NULL,
      device_id TEXT NOT NULL,
      allowed INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL DEFAULT '',
      password_updated_at TEXT NOT NULL DEFAULT '',
      version TEXT NOT NULL DEFAULT '',
      first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (app, device_id)
    )`
  ).run();

  await tryAddDesktopLicenseColumn(env, "desktop_license_apps", "password_hash TEXT NOT NULL DEFAULT ''");
  await tryAddDesktopLicenseColumn(env, "desktop_license_apps", "password_updated_at TEXT NOT NULL DEFAULT ''");
  await tryAddDesktopLicenseColumn(env, "desktop_license_devices", "password_hash TEXT NOT NULL DEFAULT ''");
  await tryAddDesktopLicenseColumn(env, "desktop_license_devices", "password_updated_at TEXT NOT NULL DEFAULT ''");
}

async function tryAddDesktopLicenseColumn(env, table, definition) {
  try {
    await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${definition}`).run();
  } catch (_error) {
    // Existing deployments may already have the column.
  }
}

async function readDesktopLicenseApp(env, app) {
  await ensureDesktopLicenseTables(env);
  const row = await env.DB.prepare(
    "SELECT app, enabled, default_allowed, message, password_hash, password_updated_at, updated_at FROM desktop_license_apps WHERE app = ?"
  )
    .bind(app)
    .first();

  if (row) {
    return {
      app,
      enabled: Boolean(row.enabled),
      default_allowed: Boolean(row.default_allowed),
      message: row.message || "",
      password_hash: row.password_hash || "",
      password_updated_at: row.password_updated_at || "",
      updated_at: row.updated_at || "",
    };
  }

  const defaultAllowed = getDefaultDesktopAppAllowed(app);
  await env.DB.prepare(
    "INSERT INTO desktop_license_apps (app, enabled, default_allowed, message) VALUES (?, 1, ?, '')"
  )
    .bind(app, defaultAllowed ? 1 : 0)
    .run();

  return {
    app,
    enabled: true,
    default_allowed: defaultAllowed,
    message: "",
    password_hash: "",
    password_updated_at: "",
    updated_at: new Date().toISOString(),
  };
}

function normalizeDesktopApp(value) {
  const app = String(value || "zamil-desktop").trim().toLowerCase();
  return app || "zamil-desktop";
}

function getDefaultDesktopAppAllowed(app) {
  return app === "maps-dispatch" || app === "accounting-desktop";
}

function parseAccountingLicenseKeys(env) {
  return String(env.ACCOUNTING_LICENSE_KEYS || "")
    .split(/[,\n]/)
    .map((key) => key.trim())
    .filter(Boolean);
}

function isAccountingLicenseDisabled(env) {
  return String(env.ACCOUNTING_LICENSE_DISABLED || "").trim().toLowerCase() === "true";
}

function accountingLicenseJson(status, message, request, env, expiresAt = null) {
  return json(
    {
      status,
      message,
      expiresAt: expiresAt || env.ACCOUNTING_LICENSE_EXPIRES_AT || "2027-12-31T00:00:00Z",
    },
    200,
    request,
    env
  );
}

async function checkAccountingLicense(request, env) {
  if (desktopLicenseKv.hasDesktopLicenseKv(env)) {
    return desktopLicenseKv.checkAccountingLicense(request, env);
  }

  const body = await readJson(request);
  const licenseKey = String(body.licenseKey || body.key || "").trim();
  const deviceId = String(body.deviceId || body.device_id || "").trim();
  const version = String(body.appVersion || body.version || "").trim();
  const app = "accounting-desktop";

  if (isAccountingLicenseDisabled(env)) {
    return accountingLicenseJson(
      "app_disabled",
      env.ACCOUNTING_LICENSE_DISABLED_MESSAGE || "The accounting application has been disabled.",
      request,
      env
    );
  }

  if (!licenseKey) {
    return accountingLicenseJson("invalid", "License key is required.", request, env);
  }

  const allowedKeys = parseAccountingLicenseKeys(env);
  if (allowedKeys.length && !allowedKeys.includes(licenseKey)) {
    return accountingLicenseJson("invalid", "License key is not valid.", request, env);
  }

  if (!deviceId) {
    return accountingLicenseJson("invalid", "Device id is required.", request, env);
  }

  const appState = await readDesktopLicenseApp(env, app);
  const existingDevice = await env.DB.prepare(
    "SELECT allowed, message FROM desktop_license_devices WHERE app = ? AND device_id = ?"
  )
    .bind(app, deviceId)
    .first();

  if (!existingDevice) {
    await env.DB.prepare(
      "INSERT INTO desktop_license_devices (app, device_id, allowed, version) VALUES (?, ?, ?, ?)"
    )
      .bind(app, deviceId, appState.default_allowed ? 1 : 0, version)
      .run();
  } else {
    await env.DB.prepare(
      "UPDATE desktop_license_devices SET version = ?, last_seen_at = CURRENT_TIMESTAMP WHERE app = ? AND device_id = ?"
    )
      .bind(version, app, deviceId)
      .run();
  }

  const device = existingDevice || { allowed: appState.default_allowed ? 1 : 0, message: "" };
  if (!appState.enabled) {
    return accountingLicenseJson(
      "app_disabled",
      appState.message || "The accounting application has been disabled.",
      request,
      env
    );
  }

  if (!device.allowed) {
    return accountingLicenseJson(
      "revoked",
      device.message || "This device is not allowed to use the accounting application.",
      request,
      env
    );
  }

  return accountingLicenseJson("active", "License is active.", request, env);
}

async function getDesktopAdminApps(request, env) {
  if (desktopLicenseKv.hasDesktopLicenseKv(env)) {
    return desktopLicenseKv.getDesktopAdminApps(request, env);
  }

  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  await ensureDesktopLicenseTables(env);
  const { results } = await env.DB.prepare(
    "SELECT app FROM desktop_license_apps ORDER BY app ASC"
  ).all();
  const apps = (results || [])
    .map((row) => normalizeDesktopApp(row.app))
    .filter(Boolean);

  return json({ apps }, 200, request, env);
}

async function getDesktopAppStatus(request, env) {
  if (desktopLicenseKv.hasDesktopLicenseKv(env)) {
    return desktopLicenseKv.getDesktopAppStatus(request, env);
  }

  const url = new URL(request.url);
  const app = normalizeDesktopApp(url.searchParams.get("app"));
  const deviceId = String(url.searchParams.get("device_id") || "").trim();
  const version = String(url.searchParams.get("version") || "").trim();
  const submittedPassword = readAppPassword(request, env).value;

  if (!deviceId) {
    return json(
      {
        app,
        enabled: false,
        allowed: false,
        message: "device_id is required",
      },
      400,
      request,
      env
    );
  }

  const appState = await readDesktopLicenseApp(env, app);
  const existingDevice = await env.DB.prepare(
    "SELECT allowed, message, password_hash, password_updated_at FROM desktop_license_devices WHERE app = ? AND device_id = ?"
  )
    .bind(app, deviceId)
    .first();

  if (!existingDevice) {
    await env.DB.prepare(
      "INSERT INTO desktop_license_devices (app, device_id, allowed, version) VALUES (?, ?, ?, ?)"
    )
      .bind(app, deviceId, appState.default_allowed ? 1 : 0, version)
      .run();
  } else {
    await env.DB.prepare(
      "UPDATE desktop_license_devices SET version = ?, last_seen_at = CURRENT_TIMESTAMP WHERE app = ? AND device_id = ?"
    )
      .bind(version, app, deviceId)
      .run();
  }

  const device = existingDevice || {
    allowed: appState.default_allowed ? 1 : 0,
    message: "",
    password_hash: "",
    password_updated_at: "",
  };
  const allowed = Boolean(device.allowed);
  const enabled = Boolean(appState.enabled);
  const devicePasswordHash = device.password_hash || "";
  const appPasswordHash = appState.password_hash || "";
  const requiredPasswordHash = devicePasswordHash || appPasswordHash;
  const passwordRequired = Boolean(requiredPasswordHash);
  let passwordValid = !passwordRequired;

  if (passwordRequired && submittedPassword) {
    const passwordScopeDeviceId = devicePasswordHash ? deviceId : "";
    const scope = `${app}:${passwordScopeDeviceId}`;
    passwordValid = await verifyPassword(submittedPassword, scope, requiredPasswordHash);
  }

  return json(
    {
      app,
      device_id: deviceId,
      version,
      enabled,
      allowed,
      should_close: !enabled || !allowed,
      password_required: passwordRequired,
      password_valid: passwordValid,
      password_hash: passwordRequired ? "set" : "",
      password_updated_at: device.password_updated_at || appState.password_updated_at || "",
      message: device.message || appState.message || "",
    },
    200,
    request,
    env
  );
}

async function getDesktopAdminState(request, env) {
  if (desktopLicenseKv.hasDesktopLicenseKv(env)) {
    return desktopLicenseKv.getDesktopAdminState(request, env);
  }

  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const url = new URL(request.url);
  const app = normalizeDesktopApp(url.searchParams.get("app"));
  const appState = await readDesktopLicenseApp(env, app);
  const { results } = await env.DB.prepare(
    `SELECT app, device_id, allowed, note, message, password_hash, password_updated_at, version, first_seen_at, last_seen_at, updated_at
     FROM desktop_license_devices
     WHERE app = ?
     ORDER BY last_seen_at DESC`
  )
    .bind(app)
    .all();

  return json(
    {
      app: appState,
      devices: (results || []).map((device) => ({
        ...device,
        allowed: Boolean(device.allowed),
      })),
    },
    200,
    request,
    env
  );
}

async function updateDesktopAppState(request, env) {
  if (desktopLicenseKv.hasDesktopLicenseKv(env)) {
    return desktopLicenseKv.updateDesktopAppState(request, env);
  }

  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const body = await readJson(request);
  const app = normalizeDesktopApp(body.app);
  const enabled = Boolean(body.enabled);
  const defaultAllowed = Boolean(body.default_allowed);
  const message = String(body.message || "").trim();

  await readDesktopLicenseApp(env, app);
  await env.DB.prepare(
    `UPDATE desktop_license_apps
     SET enabled = ?, default_allowed = ?, message = ?, updated_at = CURRENT_TIMESTAMP
     WHERE app = ?`
  )
    .bind(enabled ? 1 : 0, defaultAllowed ? 1 : 0, message, app)
    .run();

  return getDesktopAdminState(request, env);
}

async function updateDesktopAppPassword(request, env) {
  if (desktopLicenseKv.hasDesktopLicenseKv(env)) {
    return desktopLicenseKv.updateDesktopAppPassword(request, env);
  }

  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const body = await readJson(request);
  const app = normalizeDesktopApp(body.app);
  const password = String(body.password || "");
  const passwordHash = password ? await hashDesktopLicensePassword(password, app) : "";
  const passwordUpdatedAt = passwordHash ? new Date().toISOString() : "";

  await readDesktopLicenseApp(env, app);
  await env.DB.prepare(
    `UPDATE desktop_license_apps
     SET password_hash = ?, password_updated_at = ?, updated_at = CURRENT_TIMESTAMP
     WHERE app = ?`
  )
    .bind(passwordHash, passwordUpdatedAt, app)
    .run();

  return getDesktopAdminState(request, env);
}

async function updateDesktopDeviceState(request, env) {
  if (desktopLicenseKv.hasDesktopLicenseKv(env)) {
    return desktopLicenseKv.updateDesktopDeviceState(request, env);
  }

  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const body = await readJson(request);
  const app = normalizeDesktopApp(body.app);
  const deviceId = String(body.device_id || "").trim();
  const allowed = Boolean(body.allowed);
  const note = String(body.note || "").trim();
  const message = String(body.message || "").trim();

  if (!deviceId) {
    return json({ message: "device_id is required" }, 400, request, env);
  }

  await readDesktopLicenseApp(env, app);
  await env.DB.prepare(
    `INSERT INTO desktop_license_devices (app, device_id, allowed, note, message)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(app, device_id) DO UPDATE SET
       allowed = excluded.allowed,
       note = excluded.note,
       message = excluded.message,
       updated_at = CURRENT_TIMESTAMP`
  )
    .bind(app, deviceId, allowed ? 1 : 0, note, message)
    .run();

  return getDesktopAdminState(request, env);
}

async function updateDesktopDevicePassword(request, env) {
  if (desktopLicenseKv.hasDesktopLicenseKv(env)) {
    return desktopLicenseKv.updateDesktopDevicePassword(request, env);
  }

  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const body = await readJson(request);
  const app = normalizeDesktopApp(body.app);
  const deviceId = String(body.device_id || "").trim();
  const password = String(body.password || "");

  if (!deviceId) {
    return json({ message: "device_id is required" }, 400, request, env);
  }

  const passwordHash = password ? await hashDesktopLicensePassword(password, app, deviceId) : "";
  const passwordUpdatedAt = passwordHash ? new Date().toISOString() : "";

  await readDesktopLicenseApp(env, app);
  await env.DB.prepare(
    `INSERT INTO desktop_license_devices (app, device_id, allowed, password_hash, password_updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(app, device_id) DO UPDATE SET
       password_hash = excluded.password_hash,
       password_updated_at = excluded.password_updated_at,
       updated_at = CURRENT_TIMESTAMP`
  )
    .bind(app, deviceId, 0, passwordHash, passwordUpdatedAt)
    .run();

  return getDesktopAdminState(request, env);
}

async function deleteDesktopApp(request, env) {
  if (desktopLicenseKv.hasDesktopLicenseKv(env)) {
    return desktopLicenseKv.deleteDesktopApp(request, env);
  }

  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const body = await readJson(request);
  const app = normalizeDesktopApp(body.app);

  await ensureDesktopLicenseTables(env);
  await env.DB.prepare("DELETE FROM desktop_license_devices WHERE app = ?").bind(app).run();
  await env.DB.prepare("DELETE FROM desktop_license_apps WHERE app = ?").bind(app).run();

  return json({ message: "Desktop app deleted", app }, 200, request, env);
}

async function hashDesktopLicensePassword(password, app, deviceId = "") {
  const scope = deviceId
    ? `desktop-license-device:${normalizeDesktopApp(app)}:${deviceId}`
    : `desktop-license-app:${normalizeDesktopApp(app)}`;
  return hashPassword(password, scope);
}

async function getDesktopAdminPage(request, env) {
  if (desktopLicenseKv.hasDesktopLicenseKv(env)) {
    return desktopLicenseKv.getDesktopAdminPage(request, env);
  }

  return new Response(desktopAdminHtml(), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...buildSecurityHeaders(),
      ...buildCorsHeaders(request, env),
    },
  });
}

function desktopAdminHtml() {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>تحكم برنامج سطح المكتب | Kumeel</title>
  <style>
    :root { color-scheme: light; --ink:#1c1917; --muted:#706b63; --line:#e7e1d7; --brand:#0f766e; --danger:#b42318; --bg:#fbfaf7; --panel:#ffffff; }
    * { box-sizing: border-box; }
    body { margin:0; font-family: Tahoma, Arial, sans-serif; background:var(--bg); color:var(--ink); }
    main { width:min(1120px, calc(100% - 28px)); margin:32px auto; }
    header { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; margin-bottom:22px; }
    h1 { margin:0 0 8px; font-size:clamp(24px, 4vw, 40px); }
    p { color:var(--muted); line-height:1.8; }
    .panel { background:var(--panel); border:1px solid var(--line); border-radius:8px; padding:18px; box-shadow:0 18px 45px rgba(31,24,17,.07); }
    .actions { display:flex; flex-wrap:wrap; gap:10px; align-items:center; }
    button { border:0; border-radius:7px; padding:11px 15px; cursor:pointer; font-weight:700; background:var(--brand); color:#fff; }
    button.secondary { background:#292524; }
    button.danger { background:var(--danger); }
    input { border:1px solid var(--line); border-radius:7px; padding:11px 12px; min-width:220px; }
    table { width:100%; border-collapse:collapse; margin-top:18px; overflow:hidden; }
    th, td { border-bottom:1px solid var(--line); padding:13px 10px; text-align:right; vertical-align:middle; }
    th { color:var(--muted); font-size:13px; }
    .status { display:inline-flex; border-radius:999px; padding:5px 10px; font-weight:700; font-size:12px; background:#ecfdf5; color:#047857; }
    .status.blocked { background:#fef3f2; color:#b42318; }
    .small { font-size:12px; color:var(--muted); direction:ltr; text-align:left; }
    .toolbar { display:flex; justify-content:space-between; gap:12px; align-items:center; margin-bottom:14px; flex-wrap:wrap; }
    @media (max-width: 720px) { header, .toolbar { display:block; } table, tbody, tr, td, th { display:block; } thead { display:none; } td { text-align:right; } }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <h1>تحكم برامج سطح المكتب</h1>
        <p>لوحة موحدة لتشغيل وإيقاف برنامج ZamilDesktop والتحكم بسماح أو حظر كل جهاز.</p>
      </div>
      <button class="secondary" id="refreshBtn" type="button">تحديث</button>
    </header>

    <section class="panel">
      <div class="toolbar">
        <div>
          <strong id="appName">zamil-desktop</strong>
          <p id="appState">جار تحميل الحالة...</p>
        </div>
        <div class="actions">
          <button id="enableBtn" type="button">تشغيل البرنامج</button>
          <button class="danger" id="disableBtn" type="button">إيقاف البرنامج</button>
        </div>
      </div>

      <div class="actions">
        <input id="deviceIdInput" placeholder="DEVICE_ID" />
        <button id="allowManualBtn" type="button">سماح لجهاز</button>
        <button class="danger" id="blockManualBtn" type="button">حظر جهاز</button>
      </div>

      <table>
        <thead>
          <tr>
            <th>الجهاز</th>
            <th>الحالة</th>
            <th>الإصدار</th>
            <th>آخر ظهور</th>
            <th>تحكم</th>
          </tr>
        </thead>
        <tbody id="devicesBody"></tbody>
      </table>
    </section>
  </main>
  <script>
    const params = new URLSearchParams(location.search);
    const fragment = new URLSearchParams(location.hash.replace(/^#/, ''));
    const legacyQueryToken = params.get('token') || '';
    const suppliedToken = fragment.get('token') || legacyQueryToken;
    if (suppliedToken) sessionStorage.setItem('desktop-admin-token', suppliedToken);
    const token = suppliedToken || sessionStorage.getItem('desktop-admin-token') || '';
    if (legacyQueryToken || location.hash) {
      params.delete('token');
      history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : ''));
    }
    const app = params.get('app') || 'zamil-desktop';
    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
    const appStateEl = document.getElementById('appState');
    const devicesBody = document.getElementById('devicesBody');
    document.getElementById('appName').textContent = app;

    async function api(path, options = {}) {
      const response = await fetch(path, { ...options, headers: { ...headers, ...(options.headers || {}) } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Request failed');
      return data;
    }

    async function loadState() {
      appStateEl.textContent = 'جار تحميل الحالة...';
      const data = await api('/admin/api/state?app=' + encodeURIComponent(app));
      appStateEl.textContent = data.app.enabled ? 'البرنامج يعمل' : 'البرنامج متوقف';
      devicesBody.innerHTML = '';
      if (!data.devices.length) {
        devicesBody.innerHTML = '<tr><td colspan="5">لا توجد أجهزة بعد. شغل البرنامج على جهاز جديد ليظهر هنا.</td></tr>';
        return;
      }
      data.devices.forEach((device) => {
        const tr = document.createElement('tr');
        tr.innerHTML =
          '<td><div class="small">' + device.device_id + '</div></td>' +
          '<td><span class="status ' + (device.allowed ? '' : 'blocked') + '">' + (device.allowed ? 'مسموح' : 'محظور') + '</span></td>' +
          '<td>' + (device.version || '-') + '</td>' +
          '<td><span class="small">' + (device.last_seen_at || '-') + '</span></td>' +
          '<td class="actions"><button type="button" data-device="' + device.device_id + '" data-allowed="true">سماح</button><button class="danger" type="button" data-device="' + device.device_id + '" data-allowed="false">حظر</button></td>';
        devicesBody.appendChild(tr);
      });
    }

    async function setApp(enabled) {
      await api('/admin/api/app', { method: 'POST', body: JSON.stringify({ app, enabled, default_allowed: false }) });
      await loadState();
    }

    async function setDevice(device_id, allowed) {
      if (!device_id) return;
      await api('/admin/api/device', { method: 'POST', body: JSON.stringify({ app, device_id, allowed }) });
      document.getElementById('deviceIdInput').value = '';
      await loadState();
    }

    document.getElementById('refreshBtn').onclick = loadState;
    document.getElementById('enableBtn').onclick = () => setApp(true);
    document.getElementById('disableBtn').onclick = () => setApp(false);
    document.getElementById('allowManualBtn').onclick = () => setDevice(document.getElementById('deviceIdInput').value.trim(), true);
    document.getElementById('blockManualBtn').onclick = () => setDevice(document.getElementById('deviceIdInput').value.trim(), false);
    devicesBody.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-device]');
      if (button) setDevice(button.dataset.device, button.dataset.allowed === 'true');
    });
    loadState().catch((error) => { appStateEl.textContent = error.message; });
  </script>
</body>
</html>`;
}

async function listAdminUsers(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const results = await readAdminUserRows(env);

  const users = [];
  for (const user of results || []) {
    const technician = await readAdminUserTechnician(env, user.id);
    users.push({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      created_at: user.created_at,
      authManaged: Boolean(user.auth_user_id),
      workspaceRoles: await readAdminUserWorkspaceRoles(env, user.id, user.role),
      technician: technician ? mapTechnician(technician) : null,
    });
  }

  return json({ users }, 200, request, env);
}

async function readAdminUserRows(env) {
  if (String(env.DB_PROVIDER || "").trim().toLowerCase() === "supabase") {
    return supabaseRestRows(env, "users", {
      select: "id,name,email,role,status,auth_user_id,created_at",
      order: "id.desc",
    });
  }

  const { results } = await env.DB.prepare(
    "SELECT id, name, email, role, status, created_at FROM users ORDER BY id DESC"
  ).all();
  return results || [];
}

async function getKumeeltechAppStatus(request, url, env) {
  const runtimeEnv = createRuntimeDatabaseEnv(env);
  const device = readKumeeltechDeviceFromRequest(request, url);

  try {
    const control = await readKumeeltechAppControl(runtimeEnv);
    const deviceState = device.deviceId ? await upsertKumeeltechAppDevice(runtimeEnv, device) : null;
    const blockedByDevice = deviceState && deviceState.allowed === false;
    const blockedByVersion =
      Number(control.minVersionCode || 0) > 0 &&
      Number(device.appVersionCode || 0) > 0 &&
      Number(device.appVersionCode || 0) < Number(control.minVersionCode || 0);
    const enabled = control.enabled !== false && !blockedByDevice && !blockedByVersion;
    const message = blockedByDevice
      ? "تم إيقاف هذا الجهاز من الإدارة."
      : blockedByVersion
        ? "يرجى تحديث التطبيق إلى آخر إصدار من الإدارة."
        : control.message || KUMEELTECH_DEFAULT_DISABLED_MESSAGE;

    return json(
      {
        enabled,
        message,
        checkIntervalDays: Number(control.weeklyCheckIntervalDays || 7) || 7,
        minVersionCode: Number(control.minVersionCode || 0) || 0,
        minVersionName: control.minVersionName || "",
      },
      200,
      request,
      env
    );
  } catch (error) {
    console.warn("Kumeeltech app status failed open", { message: error?.message || String(error) });
    return json(
      {
        enabled: true,
        message: KUMEELTECH_DEFAULT_DISABLED_MESSAGE,
        checkIntervalDays: 7,
        degraded: true,
      },
      200,
      request,
      env
    );
  }
}

/** POST /api/kumeeltech/app-status, decided in kumeeltechAppStatusService.js. */
async function postKumeeltechAppStatus(request, env) {
  const runtimeEnv = createRuntimeDatabaseEnv(env);
  return createKumeeltechAppStatusService({
    json,
    readJson,
    readActiveUser,
    isApplicationEnabled,
    readControl: () => readKumeeltechAppControl(runtimeEnv),
    upsertDevice: (device) => upsertKumeeltechAppDevice(runtimeEnv, device),
    defaultDisabledMessage: KUMEELTECH_DEFAULT_DISABLED_MESSAGE,
  }).post(request, env);
}

async function getAdminKumeeltechAppControl(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required." }, 403, request, env);
  }

  const runtimeEnv = createRuntimeDatabaseEnv(env);
  const [control, devices] = await Promise.all([
    readKumeeltechAppControl(runtimeEnv),
    readKumeeltechAppDevices(runtimeEnv, { limit: 20 }),
  ]);

  return json({ control, devices }, 200, request, env);
}

async function updateAdminKumeeltechAppControl(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required." }, 403, request, env);
  }

  const body = await readJson(request);
  const control = await writeKumeeltechAppControl(createRuntimeDatabaseEnv(env), {
    enabled: body.enabled !== false,
    message: cleanString(body.message || KUMEELTECH_DEFAULT_DISABLED_MESSAGE, 500),
    minVersionName: cleanString(body.minVersionName || "", 40),
    minVersionCode: Math.max(0, Number(body.minVersionCode || 0) || 0),
    weeklyCheckIntervalDays: 7,
    updatedByEmail: admin.email || "admin",
  });

  await writeAuditLog(env, request, {
    eventType: "kumeeltech_app_control",
    actor: admin,
    action: control.enabled ? "enable_kumeeltech_android" : "disable_kumeeltech_android",
    targetType: "kumeeltech_android_app",
    targetId: "global",
    targetLabel: "Kumeeltech Android app",
    after: control,
  });

  return json({ control }, 200, request, env);
}

async function listAdminKumeeltechDevices(request, url, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required." }, 403, request, env);
  }

  const devices = await readKumeeltechAppDevices(createRuntimeDatabaseEnv(env), {
    limit: url.searchParams.get("limit"),
    q: url.searchParams.get("q"),
  });
  return json({ devices }, 200, request, env);
}

async function updateAdminKumeeltechDevice(request, id, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required." }, 403, request, env);
  }

  const body = await readJson(request);
  const deviceId = cleanString(decodeURIComponent(String(id || "")), 160);
  if (!deviceId) {
    return json({ message: "Device id is required" }, 400, request, env);
  }

  let device;
  try {
    device = await updateKumeeltechAppDevice(createRuntimeDatabaseEnv(env), {
      deviceId,
      allowed: body.allowed !== false,
      userLabel: cleanString(body.userLabel || "", 160),
      updatedByEmail: admin.email || "admin",
    });
  } catch (error) {
    return json({ message: error?.message || "Unable to update device" }, /not found/i.test(error?.message || "") ? 404 : 400, request, env);
  }

  await writeAuditLog(env, request, {
    eventType: "kumeeltech_app_device",
    actor: admin,
    action: device.allowed ? "allow_kumeeltech_device" : "block_kumeeltech_device",
    targetType: "kumeeltech_android_device",
    targetId: device.deviceId,
    targetLabel: device.userLabel || device.model || device.deviceId,
    after: device,
  });

  return json({ device }, 200, request, env);
}

function readKumeeltechDeviceFromRequest(request, url) {
  return {
    deviceId: cleanString(url.searchParams.get("deviceId") || request.headers.get("x-device-id") || "", 160),
    appVersionName: cleanString(url.searchParams.get("appVersionName") || "", 40),
    appVersionCode: Math.max(0, Number(url.searchParams.get("appVersionCode") || 0) || 0),
    packageName: cleanString(url.searchParams.get("packageName") || "", 160),
    platform: cleanString(url.searchParams.get("platform") || "android", 40),
    manufacturer: cleanString(url.searchParams.get("manufacturer") || "", 80),
    model: cleanString(url.searchParams.get("model") || "", 120),
    androidSdk: Math.max(0, Number(url.searchParams.get("androidSdk") || 0) || 0),
    userLabel: cleanString(url.searchParams.get("userLabel") || "", 160),
    ipAddress: cleanString(
      request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "",
      120
    ),
    userAgent: cleanString(request.headers.get("User-Agent") || "", 300),
  };
}

async function ensureKumeeltechAppTables(env) {
  if (shouldUseSupabaseRest(env)) return;
  if (!env?.DB?.prepare) throw new Error("Database is not configured.");

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS kumeeltech_app_control (
       id INTEGER PRIMARY KEY CHECK (id = 1),
       enabled INTEGER NOT NULL DEFAULT 1,
       message TEXT NOT NULL DEFAULT 'تم إيقاف التطبيق مؤقتاً من الإدارة.',
       min_version_name TEXT NOT NULL DEFAULT '',
       min_version_code INTEGER NOT NULL DEFAULT 0,
       weekly_check_interval_days INTEGER NOT NULL DEFAULT 7,
       updated_by_email TEXT NOT NULL DEFAULT '',
       created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
     )`
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS kumeeltech_app_devices (
       device_id TEXT PRIMARY KEY,
       allowed INTEGER NOT NULL DEFAULT 1,
       user_label TEXT NOT NULL DEFAULT '',
       app_version_name TEXT NOT NULL DEFAULT '',
       app_version_code INTEGER NOT NULL DEFAULT 0,
       package_name TEXT NOT NULL DEFAULT '',
       platform TEXT NOT NULL DEFAULT 'android',
       manufacturer TEXT NOT NULL DEFAULT '',
       model TEXT NOT NULL DEFAULT '',
       android_sdk INTEGER NOT NULL DEFAULT 0,
       first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
       last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
       last_ip TEXT NOT NULL DEFAULT '',
       last_user_agent TEXT NOT NULL DEFAULT '',
       updated_by_email TEXT NOT NULL DEFAULT '',
       updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
     )`
  ).run();
  await env.DB.prepare(
    `INSERT INTO kumeeltech_app_control (id, enabled, message, weekly_check_interval_days)
     VALUES (1, 1, ?, 7)
     ON CONFLICT(id) DO NOTHING`
  ).bind(KUMEELTECH_DEFAULT_DISABLED_MESSAGE).run();
}

async function readKumeeltechAppControl(env) {
  await ensureKumeeltechAppTables(env);
  if (shouldUseSupabaseRest(env)) {
    const rows = await supabaseRestRows(env, "kumeeltech_app_control", {
      select: "id,enabled,message,min_version_name,min_version_code,weekly_check_interval_days,updated_by_email,updated_at",
      id: "eq.1",
      limit: "1",
    });
    if (!rows[0]) {
      return writeKumeeltechAppControl(env, {});
    }
    return mapKumeeltechControlRow(rows[0]);
  }

  const row = await env.DB.prepare(
    `SELECT id, enabled, message, min_version_name, min_version_code, weekly_check_interval_days, updated_by_email, updated_at
     FROM kumeeltech_app_control
     WHERE id = 1`
  ).first();
  return mapKumeeltechControlRow(row || {});
}

async function writeKumeeltechAppControl(env, input = {}) {
  await ensureKumeeltechAppTables(env);
  const row = {
    enabled: input.enabled !== false,
    message: cleanString(input.message || KUMEELTECH_DEFAULT_DISABLED_MESSAGE, 500),
    minVersionName: cleanString(input.minVersionName || "", 40),
    minVersionCode: Math.max(0, Number(input.minVersionCode || 0) || 0),
    weeklyCheckIntervalDays: 7,
    updatedByEmail: cleanString(input.updatedByEmail || "", 160),
  };

  if (shouldUseSupabaseRest(env)) {
    const body = {
      id: 1,
      enabled: row.enabled,
      message: row.message,
      min_version_name: row.minVersionName,
      min_version_code: row.minVersionCode,
      weekly_check_interval_days: row.weeklyCheckIntervalDays,
      updated_by_email: row.updatedByEmail,
      updated_at: new Date().toISOString(),
    };
    const result = await supabaseRestRequest(env, "kumeeltech_app_control", {
      method: "POST",
      params: { on_conflict: "id" },
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body,
    });
    return mapKumeeltechControlRow(Array.isArray(result) ? result[0] : body);
  }

  const saved = await env.DB.prepare(
    `INSERT INTO kumeeltech_app_control (
       id, enabled, message, min_version_name, min_version_code, weekly_check_interval_days, updated_by_email, updated_at
     ) VALUES (1, ?, ?, ?, ?, 7, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(id) DO UPDATE SET
       enabled = excluded.enabled,
       message = excluded.message,
       min_version_name = excluded.min_version_name,
       min_version_code = excluded.min_version_code,
       weekly_check_interval_days = 7,
       updated_by_email = excluded.updated_by_email,
       updated_at = CURRENT_TIMESTAMP
     RETURNING id, enabled, message, min_version_name, min_version_code, weekly_check_interval_days, updated_by_email, updated_at`
  )
    .bind(row.enabled ? 1 : 0, row.message, row.minVersionName, row.minVersionCode, row.updatedByEmail)
    .first();
  return mapKumeeltechControlRow(saved);
}

async function upsertKumeeltechAppDevice(env, device = {}) {
  await ensureKumeeltechAppTables(env);
  const deviceId = cleanString(device.deviceId || "", 160);
  if (!deviceId) return null;

  if (shouldUseSupabaseRest(env)) {
    const existing = await readKumeeltechAppDevice(env, deviceId);
    const body = {
      device_id: deviceId,
      allowed: existing?.allowed !== false,
      user_label: cleanString(device.userLabel || existing?.userLabel || "", 160),
      app_version_name: cleanString(device.appVersionName || "", 40),
      app_version_code: Math.max(0, Number(device.appVersionCode || 0) || 0),
      package_name: cleanString(device.packageName || "", 160),
      platform: cleanString(device.platform || "android", 40),
      manufacturer: cleanString(device.manufacturer || "", 80),
      model: cleanString(device.model || "", 120),
      android_sdk: Math.max(0, Number(device.androidSdk || 0) || 0),
      last_seen_at: new Date().toISOString(),
      last_ip: cleanString(device.ipAddress || "", 120),
      last_user_agent: cleanString(device.userAgent || "", 300),
      updated_at: new Date().toISOString(),
      ...(Number(device.lastUserId) > 0 ? { last_user_id: Number(device.lastUserId), last_bound_at: new Date().toISOString() } : {}),
    };
    const result = await supabaseRestRequest(env, "kumeeltech_app_devices", {
      method: "POST",
      params: { on_conflict: "device_id" },
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: existing ? body : { ...body, first_seen_at: new Date().toISOString() },
    });
    return mapKumeeltechDeviceRow(Array.isArray(result) ? result[0] : body);
  }

  const row = await env.DB.prepare(
    `INSERT INTO kumeeltech_app_devices (
       device_id, allowed, user_label, app_version_name, app_version_code, package_name, platform,
       manufacturer, model, android_sdk, first_seen_at, last_seen_at, last_ip, last_user_agent, updated_at
     ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(device_id) DO UPDATE SET
       user_label = CASE WHEN excluded.user_label != '' THEN excluded.user_label ELSE kumeeltech_app_devices.user_label END,
       app_version_name = excluded.app_version_name,
       app_version_code = excluded.app_version_code,
       package_name = excluded.package_name,
       platform = excluded.platform,
       manufacturer = excluded.manufacturer,
       model = excluded.model,
       android_sdk = excluded.android_sdk,
       last_seen_at = CURRENT_TIMESTAMP,
       last_ip = excluded.last_ip,
       last_user_agent = excluded.last_user_agent,
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`
  )
    .bind(
      deviceId,
      cleanString(device.userLabel || "", 160),
      cleanString(device.appVersionName || "", 40),
      Math.max(0, Number(device.appVersionCode || 0) || 0),
      cleanString(device.packageName || "", 160),
      cleanString(device.platform || "android", 40),
      cleanString(device.manufacturer || "", 80),
      cleanString(device.model || "", 120),
      Math.max(0, Number(device.androidSdk || 0) || 0),
      cleanString(device.ipAddress || "", 120),
      cleanString(device.userAgent || "", 300)
    )
    .first();
  return mapKumeeltechDeviceRow(row);
}

async function readKumeeltechAppDevice(env, deviceId) {
  await ensureKumeeltechAppTables(env);
  const normalizedDeviceId = cleanString(deviceId || "", 160);
  if (!normalizedDeviceId) return null;
  if (shouldUseSupabaseRest(env)) {
    const rows = await supabaseRestRows(env, "kumeeltech_app_devices", {
      select: "*",
      device_id: `eq.${normalizedDeviceId}`,
      limit: "1",
    });
    return rows[0] ? mapKumeeltechDeviceRow(rows[0]) : null;
  }
  const row = await env.DB.prepare("SELECT * FROM kumeeltech_app_devices WHERE device_id = ?")
    .bind(normalizedDeviceId)
    .first();
  return row ? mapKumeeltechDeviceRow(row) : null;
}

async function readKumeeltechAppDevices(env, options = {}) {
  await ensureKumeeltechAppTables(env);
  const limit = Math.max(1, Math.min(200, Number(options.limit || 100) || 100));
  const q = cleanString(options.q || "", 80).toLowerCase();

  if (shouldUseSupabaseRest(env)) {
    const rows = await supabaseRestRows(env, "kumeeltech_app_devices", {
      select: "*",
      order: "last_seen_at.desc",
      limit: String(limit),
    });
    return rows.map(mapKumeeltechDeviceRow).filter((device) => deviceMatchesKumeeltechQuery(device, q));
  }

  const { results } = await env.DB.prepare(
    `SELECT * FROM kumeeltech_app_devices
     ORDER BY last_seen_at DESC
     LIMIT ?`
  ).bind(limit).all();
  return (results || []).map(mapKumeeltechDeviceRow).filter((device) => deviceMatchesKumeeltechQuery(device, q));
}

async function updateKumeeltechAppDevice(env, input = {}) {
  await ensureKumeeltechAppTables(env);
  const deviceId = cleanString(input.deviceId || "", 160);
  if (!deviceId) throw new Error("Device id is required");
  const existing = await readKumeeltechAppDevice(env, deviceId);
  if (!existing) throw new Error("Device not found");

  if (shouldUseSupabaseRest(env)) {
    const body = {
      allowed: input.allowed !== false,
      user_label: input.userLabel !== "" ? cleanString(input.userLabel || "", 160) : existing.userLabel || "",
      updated_by_email: cleanString(input.updatedByEmail || "", 160),
      updated_at: new Date().toISOString(),
    };
    const result = await supabaseRestRequest(env, "kumeeltech_app_devices", {
      method: "PATCH",
      params: { device_id: `eq.${deviceId}` },
      headers: { Prefer: "return=representation" },
      body,
    });
    return mapKumeeltechDeviceRow(Array.isArray(result) ? result[0] : { ...existing, ...body });
  }

  const row = await env.DB.prepare(
    `UPDATE kumeeltech_app_devices
     SET allowed = ?, user_label = ?, updated_by_email = ?, updated_at = CURRENT_TIMESTAMP
     WHERE device_id = ?
     RETURNING *`
  )
    .bind(input.allowed !== false ? 1 : 0, input.userLabel !== "" ? cleanString(input.userLabel || "", 160) : existing.userLabel || "", cleanString(input.updatedByEmail || "", 160), deviceId)
    .first();
  return mapKumeeltechDeviceRow(row);
}

function deviceMatchesKumeeltechQuery(device, q) {
  if (!q) return true;
  return [
    device.deviceId,
    device.userLabel,
    device.appVersionName,
    device.packageName,
    device.manufacturer,
    device.model,
  ].some((value) => String(value || "").toLowerCase().includes(q));
}

function mapKumeeltechControlRow(row = {}) {
  return {
    enabled: row.enabled === undefined ? true : row.enabled === true || row.enabled === 1,
    message: cleanString(row.message || KUMEELTECH_DEFAULT_DISABLED_MESSAGE, 500),
    minVersionName: cleanString(row.min_version_name || row.minVersionName || "", 40),
    minVersionCode: Math.max(0, Number(row.min_version_code ?? row.minVersionCode ?? 0) || 0),
    weeklyCheckIntervalDays: 7,
    updatedByEmail: cleanString(row.updated_by_email || row.updatedByEmail || "", 160),
    updatedAt: row.updated_at || row.updatedAt || null,
  };
}

function mapKumeeltechDeviceRow(row = {}) {
  return {
    deviceId: cleanString(row.device_id || row.deviceId || "", 160),
    allowed: row.allowed === undefined ? true : row.allowed === true || row.allowed === 1,
    userLabel: cleanString(row.user_label || row.userLabel || "", 160),
    appVersionName: cleanString(row.app_version_name || row.appVersionName || "", 40),
    appVersionCode: Math.max(0, Number(row.app_version_code ?? row.appVersionCode ?? 0) || 0),
    packageName: cleanString(row.package_name || row.packageName || "", 160),
    platform: cleanString(row.platform || "android", 40),
    manufacturer: cleanString(row.manufacturer || "", 80),
    model: cleanString(row.model || "", 120),
    androidSdk: Math.max(0, Number(row.android_sdk ?? row.androidSdk ?? 0) || 0),
    firstSeenAt: row.first_seen_at || row.firstSeenAt || null,
    lastSeenAt: row.last_seen_at || row.lastSeenAt || null,
    lastIp: cleanString(row.last_ip || row.lastIp || "", 120),
    lastUserAgent: cleanString(row.last_user_agent || row.lastUserAgent || "", 300),
    updatedByEmail: cleanString(row.updated_by_email || row.updatedByEmail || "", 160),
    updatedAt: row.updated_at || row.updatedAt || null,
    lastUserId: Number(row.last_user_id ?? row.lastUserId ?? 0) || null,
    lastBoundAt: row.last_bound_at || row.lastBoundAt || null,
  };
}

async function getTarkibProAppStatus(request, url, env) {
  const runtimeEnv = createRuntimeDatabaseEnv(env);
  const deviceInput = await readTarkibProDeviceFromRequest(request);
  if (!deviceInput.deviceId || deviceInput.packageName !== TARKIB_PRO_PACKAGE_NAME) {
    return json({ message: "A valid Tarkib Pro device identity is required" }, 400, request, env);
  }
  try {
    const [control, existingDevice] = await Promise.all([
      readTarkibProAppControl(runtimeEnv),
      deviceInput.deviceId ? readTarkibProAppDevice(runtimeEnv, deviceInput.deviceId) : null,
    ]);
    const blockedByDevice = existingDevice?.allowed === false;
    const blockedByVersion =
      Number(control.minVersionCode || 0) > 0 &&
      Number(deviceInput.appVersionCode || 0) > 0 &&
      Number(deviceInput.appVersionCode || 0) < Number(control.minVersionCode || 0);
    const enabled = control.enabled !== false && !blockedByDevice && !blockedByVersion;
    await upsertTarkibProAppDevice(runtimeEnv, { ...deviceInput, lastRuntimeEnabled: enabled }, existingDevice);
    const message = blockedByDevice
      ? "تم إيقاف هذا الجهاز من الإدارة."
      : blockedByVersion
        ? "يرجى تحديث تطبيق تركيب برو إلى الإصدار المعتمد."
        : control.message || TARKIB_PRO_DEFAULT_DISABLED_MESSAGE;

    const runtimeChanged = existingDevice && existingDevice.lastRuntimeEnabled !== enabled;
    if (!existingDevice || runtimeChanged) {
      await writeTarkibProAppEvent(runtimeEnv, {
        eventType: !existingDevice ? "device_registered" : enabled ? "runtime_restored" : "runtime_blocked",
        deviceId: deviceInput.deviceId,
        userLabel: deviceInput.userLabel,
        message: !existingDevice ? "سُجل جهاز جديد لتطبيق تركيب برو." : enabled ? "استعاد الجهاز تصريح التشغيل." : message,
        metadata: {
          enabled,
          blockedByDevice,
          blockedByVersion,
          appVersionName: deviceInput.appVersionName,
          appVersionCode: deviceInput.appVersionCode,
        },
      });
    }

    return json({
      enabled,
      message,
      checkIntervalMinutes: control.checkIntervalMinutes,
      minVersionCode: control.minVersionCode,
      minVersionName: control.minVersionName,
      checkedAt: new Date().toISOString(),
    }, 200, request, env);
  } catch (error) {
    console.error("Tarkib Pro app status failed", { message: error?.message || String(error) });
    return json({
      enabled: false,
      message: "تعذر التحقق من تصريح تشغيل تطبيق تركيب برو. حاول مجدداً.",
      retryable: true,
      checkIntervalMinutes: 15,
    }, 503, request, env);
  }
}

async function getAdminTarkibProAppControl(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) return json({ message: "Admin access required." }, 403, request, env);
  const runtimeEnv = createRuntimeDatabaseEnv(env);
  const [control, devices, logs] = await Promise.all([
    readTarkibProAppControl(runtimeEnv),
    readTarkibProAppDevices(runtimeEnv, { limit: 50 }),
    readTarkibProAppEvents(runtimeEnv, { limit: 50 }),
  ]);
  return json({ control, devices, logs }, 200, request, env);
}

async function updateAdminTarkibProAppControl(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) return json({ message: "Admin access required." }, 403, request, env);
  const previous = await readTarkibProAppControl(createRuntimeDatabaseEnv(env));
  const body = await readJson(request);
  const control = await writeTarkibProAppControl(createRuntimeDatabaseEnv(env), {
    enabled: body.enabled !== false,
    message: cleanString(body.message || TARKIB_PRO_DEFAULT_DISABLED_MESSAGE, 500),
    minVersionName: cleanString(body.minVersionName || "", 40),
    minVersionCode: Math.max(0, Number(body.minVersionCode || 0) || 0),
    checkIntervalMinutes: Math.max(15, Math.min(10080, Number(body.checkIntervalMinutes || 360) || 360)),
    updatedByEmail: admin.email || "admin",
  });
  await Promise.all([
    writeAuditLog(env, request, {
      eventType: "tarkib_pro_app_control",
      actor: admin,
      action: control.enabled ? "enable_tarkib_pro_android" : "disable_tarkib_pro_android",
      targetType: "tarkib_pro_android_app",
      targetId: "global",
      targetLabel: "Tarkib Pro Android app",
      before: previous,
      after: control,
    }),
    writeTarkibProAppEvent(createRuntimeDatabaseEnv(env), {
      eventType: "control_updated",
      userLabel: admin.email || admin.name || "owner",
      message: control.enabled ? "تم تشغيل تطبيق تركيب برو." : "تم إيقاف تطبيق تركيب برو.",
      metadata: { enabled: control.enabled, minVersionCode: control.minVersionCode },
    }),
  ]);
  return json({ control }, 200, request, env);
}

async function listAdminTarkibProDevices(request, url, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) return json({ message: "Admin access required." }, 403, request, env);
  return json({ devices: await readTarkibProAppDevices(createRuntimeDatabaseEnv(env), {
    limit: url.searchParams.get("limit"),
    q: url.searchParams.get("q"),
  }) }, 200, request, env);
}

async function updateAdminTarkibProDevice(request, id, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) return json({ message: "Admin access required." }, 403, request, env);
  const body = await readJson(request);
  const deviceId = cleanString(decodeURIComponent(String(id || "")), 160);
  if (!deviceId) return json({ message: "Device id is required" }, 400, request, env);
  try {
    const device = await updateTarkibProAppDevice(createRuntimeDatabaseEnv(env), {
      deviceId,
      allowed: body.allowed !== false,
      userLabel: cleanString(body.userLabel || "", 160),
      updatedByEmail: admin.email || "admin",
    });
    await writeTarkibProAppEvent(createRuntimeDatabaseEnv(env), {
      eventType: "device_updated",
      deviceId,
      userLabel: admin.email || admin.name || "owner",
      message: device.allowed ? "تم السماح للجهاز." : "تم حظر الجهاز.",
      metadata: { allowed: device.allowed, targetLabel: device.userLabel },
    });
    return json({ device }, 200, request, env);
  } catch (error) {
    return json({ message: error?.message || "Unable to update device" }, /not found/i.test(error?.message || "") ? 404 : 400, request, env);
  }
}

async function listAdminTarkibProLogs(request, url, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) return json({ message: "Admin access required." }, 403, request, env);
  const logs = await readTarkibProAppEvents(createRuntimeDatabaseEnv(env), {
    limit: url.searchParams.get("limit"),
    q: url.searchParams.get("q"),
  });
  return json({ logs }, 200, request, env);
}

async function readTarkibProDeviceFromRequest(request) {
  const body = await readJson(request);
  return {
    deviceId: cleanString(body.deviceId || request.headers.get("x-device-id") || "", 160),
    userLabel: cleanString(body.userLabel || "", 160),
    userEmail: cleanString(body.userEmail || "", 160),
    appVersionName: cleanString(body.appVersionName || "", 40),
    appVersionCode: Math.max(0, Number(body.appVersionCode || 0) || 0),
    packageName: cleanString(body.packageName || "", 160),
    manufacturer: cleanString(body.manufacturer || "", 80),
    model: cleanString(body.model || "", 120),
    androidSdk: Math.max(0, Number(body.androidSdk || 0) || 0),
    ipAddress: cleanString(request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "", 120),
    userAgent: cleanString(request.headers.get("User-Agent") || "", 300),
  };
}

async function ensureTarkibProAppTables(env) {
  if (shouldUseSupabaseRest(env)) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS tarkib_pro_app_control (
    id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL DEFAULT 1, message TEXT NOT NULL DEFAULT '',
    min_version_name TEXT NOT NULL DEFAULT '', min_version_code INTEGER NOT NULL DEFAULT 0,
    check_interval_minutes INTEGER NOT NULL DEFAULT 360, updated_by_email TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS tarkib_pro_app_devices (
    device_id TEXT PRIMARY KEY, allowed INTEGER NOT NULL DEFAULT 1, user_label TEXT NOT NULL DEFAULT '',
    user_email TEXT NOT NULL DEFAULT '', app_version_name TEXT NOT NULL DEFAULT '', app_version_code INTEGER NOT NULL DEFAULT 0,
    package_name TEXT NOT NULL DEFAULT '', manufacturer TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', android_sdk INTEGER NOT NULL DEFAULT 0,
    last_runtime_enabled INTEGER,
    first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_ip TEXT NOT NULL DEFAULT '', last_user_agent TEXT NOT NULL DEFAULT '', updated_by_email TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS tarkib_pro_app_events (
    id TEXT PRIMARY KEY, event_type TEXT NOT NULL, device_id TEXT NOT NULL DEFAULT '', user_label TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '', metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();
  await env.DB.prepare(`INSERT INTO tarkib_pro_app_control (id, enabled, message, check_interval_minutes)
    VALUES (1, 1, ?, 360) ON CONFLICT(id) DO NOTHING`).bind(TARKIB_PRO_DEFAULT_DISABLED_MESSAGE).run();
}

async function readTarkibProAppControl(env) {
  await ensureTarkibProAppTables(env);
  if (shouldUseSupabaseRest(env)) {
    const rows = await supabaseRestRows(env, "tarkib_pro_app_control", { select: "*", id: "eq.1", limit: "1" });
    if (!rows[0]) return writeTarkibProAppControl(env, {});
    return mapTarkibProControlRow(rows[0]);
  }
  return mapTarkibProControlRow(await env.DB.prepare("SELECT * FROM tarkib_pro_app_control WHERE id = 1").first() || {});
}

async function writeTarkibProAppControl(env, input = {}) {
  await ensureTarkibProAppTables(env);
  const body = {
    id: 1,
    enabled: input.enabled !== false,
    message: cleanString(input.message || TARKIB_PRO_DEFAULT_DISABLED_MESSAGE, 500),
    min_version_name: cleanString(input.minVersionName || "", 40),
    min_version_code: Math.max(0, Number(input.minVersionCode || 0) || 0),
    check_interval_minutes: Math.max(15, Math.min(10080, Number(input.checkIntervalMinutes || 360) || 360)),
    updated_by_email: cleanString(input.updatedByEmail || "", 160),
    updated_at: new Date().toISOString(),
  };
  if (shouldUseSupabaseRest(env)) {
    const result = await supabaseRestRequest(env, "tarkib_pro_app_control", {
      method: "POST", params: { on_conflict: "id" }, headers: { Prefer: "resolution=merge-duplicates,return=representation" }, body,
    });
    return mapTarkibProControlRow(Array.isArray(result) ? result[0] : body);
  }
  const saved = await env.DB.prepare(`INSERT INTO tarkib_pro_app_control
    (id, enabled, message, min_version_name, min_version_code, check_interval_minutes, updated_by_email, updated_at)
    VALUES (1, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, message=excluded.message,
    min_version_name=excluded.min_version_name, min_version_code=excluded.min_version_code,
    check_interval_minutes=excluded.check_interval_minutes, updated_by_email=excluded.updated_by_email,
    updated_at=CURRENT_TIMESTAMP RETURNING *`)
    .bind(body.enabled ? 1 : 0, body.message, body.min_version_name, body.min_version_code, body.check_interval_minutes, body.updated_by_email).first();
  return mapTarkibProControlRow(saved);
}

async function readTarkibProAppDevice(env, deviceId) {
  await ensureTarkibProAppTables(env);
  if (shouldUseSupabaseRest(env)) {
    const rows = await supabaseRestRows(env, "tarkib_pro_app_devices", { select: "*", device_id: `eq.${deviceId}`, limit: "1" });
    return rows[0] ? mapTarkibProDeviceRow(rows[0]) : null;
  }
  const row = await env.DB.prepare("SELECT * FROM tarkib_pro_app_devices WHERE device_id = ?").bind(deviceId).first();
  return row ? mapTarkibProDeviceRow(row) : null;
}

async function upsertTarkibProAppDevice(env, input, existing = null) {
  await ensureTarkibProAppTables(env);
  const now = new Date().toISOString();
  const body = {
    device_id: input.deviceId,
    allowed: existing?.allowed !== false,
    user_label: input.userLabel || existing?.userLabel || "",
    user_email: input.userEmail || existing?.userEmail || "",
    app_version_name: input.appVersionName,
    app_version_code: input.appVersionCode,
    package_name: input.packageName || TARKIB_PRO_PACKAGE_NAME,
    manufacturer: input.manufacturer,
    model: input.model,
    android_sdk: input.androidSdk,
    last_runtime_enabled: input.lastRuntimeEnabled === true,
    last_seen_at: now,
    last_ip: input.ipAddress,
    last_user_agent: input.userAgent,
    updated_at: now,
    ...(!existing ? { first_seen_at: now } : {}),
  };
  if (shouldUseSupabaseRest(env)) {
    if (existing) {
      const heartbeat = { ...body };
      delete heartbeat.allowed;
      delete heartbeat.first_seen_at;
      const result = await supabaseRestRequest(env, "tarkib_pro_app_devices", {
        method: "PATCH",
        params: { device_id: `eq.${input.deviceId}` },
        headers: { Prefer: "return=representation" },
        body: heartbeat,
      });
      return mapTarkibProDeviceRow(Array.isArray(result) ? result[0] : { ...existing, ...heartbeat });
    }
    const result = await supabaseRestRequest(env, "tarkib_pro_app_devices", {
      method: "POST", params: { on_conflict: "device_id" }, headers: { Prefer: "resolution=merge-duplicates,return=representation" }, body,
    });
    return mapTarkibProDeviceRow(Array.isArray(result) ? result[0] : body);
  }
  const row = await env.DB.prepare(`INSERT INTO tarkib_pro_app_devices
    (device_id, allowed, user_label, user_email, app_version_name, app_version_code, package_name, manufacturer, model, android_sdk, last_runtime_enabled,
     first_seen_at, last_seen_at, last_ip, last_user_agent, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(device_id) DO UPDATE SET user_label=CASE WHEN excluded.user_label != '' THEN excluded.user_label ELSE tarkib_pro_app_devices.user_label END,
    user_email=CASE WHEN excluded.user_email != '' THEN excluded.user_email ELSE tarkib_pro_app_devices.user_email END,
    app_version_name=excluded.app_version_name, app_version_code=excluded.app_version_code, package_name=excluded.package_name,
    manufacturer=excluded.manufacturer, model=excluded.model, android_sdk=excluded.android_sdk, last_runtime_enabled=excluded.last_runtime_enabled, last_seen_at=CURRENT_TIMESTAMP,
    last_ip=excluded.last_ip, last_user_agent=excluded.last_user_agent, updated_at=CURRENT_TIMESTAMP RETURNING *`)
    .bind(body.device_id, body.allowed ? 1 : 0, body.user_label, body.user_email, body.app_version_name, body.app_version_code,
      body.package_name, body.manufacturer, body.model, body.android_sdk, body.last_runtime_enabled ? 1 : 0, body.last_ip, body.last_user_agent).first();
  return mapTarkibProDeviceRow(row);
}

async function readTarkibProAppDevices(env, options = {}) {
  await ensureTarkibProAppTables(env);
  const limit = Math.max(1, Math.min(200, Number(options.limit || 100) || 100));
  const q = cleanString(options.q || "", 80).toLowerCase();
  const rows = shouldUseSupabaseRest(env)
    ? await supabaseRestRows(env, "tarkib_pro_app_devices", { select: "*", order: "last_seen_at.desc", limit: String(limit) })
    : (await env.DB.prepare("SELECT * FROM tarkib_pro_app_devices ORDER BY last_seen_at DESC LIMIT ?").bind(limit).all()).results || [];
  return rows.map(mapTarkibProDeviceRow).filter((device) => !q || [device.deviceId, device.userLabel, device.userEmail, device.model, device.appVersionName]
    .some((value) => String(value || "").toLowerCase().includes(q)));
}

async function updateTarkibProAppDevice(env, input) {
  const existing = await readTarkibProAppDevice(env, input.deviceId);
  if (!existing) throw new Error("Device not found");
  const body = { allowed: input.allowed !== false, user_label: input.userLabel || existing.userLabel || "", updated_by_email: input.updatedByEmail || "", updated_at: new Date().toISOString() };
  if (shouldUseSupabaseRest(env)) {
    const result = await supabaseRestRequest(env, "tarkib_pro_app_devices", {
      method: "PATCH", params: { device_id: `eq.${input.deviceId}` }, headers: { Prefer: "return=representation" }, body,
    });
    return mapTarkibProDeviceRow(Array.isArray(result) ? result[0] : { ...existing, ...body });
  }
  return mapTarkibProDeviceRow(await env.DB.prepare(`UPDATE tarkib_pro_app_devices SET allowed=?, user_label=?, updated_by_email=?, updated_at=CURRENT_TIMESTAMP
    WHERE device_id=? RETURNING *`).bind(body.allowed ? 1 : 0, body.user_label, body.updated_by_email, input.deviceId).first());
}

async function writeTarkibProAppEvent(env, input = {}) {
  await ensureTarkibProAppTables(env);
  const body = {
    id: crypto.randomUUID(), event_type: cleanString(input.eventType || "event", 80), device_id: cleanString(input.deviceId || "", 160),
    user_label: cleanString(input.userLabel || "", 160), message: cleanString(input.message || "", 500),
    metadata_json: input.metadata && typeof input.metadata === "object" ? input.metadata : {}, created_at: new Date().toISOString(),
  };
  if (shouldUseSupabaseRest(env)) {
    await supabaseRestRequest(env, "tarkib_pro_app_events", { method: "POST", headers: { Prefer: "return=minimal" }, body });
  } else {
    await env.DB.prepare(`INSERT INTO tarkib_pro_app_events (id,event_type,device_id,user_label,message,metadata_json,created_at)
      VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP)`).bind(body.id, body.event_type, body.device_id, body.user_label, body.message, JSON.stringify(body.metadata_json)).run();
  }
}

async function readTarkibProAppEvents(env, options = {}) {
  await ensureTarkibProAppTables(env);
  const limit = Math.max(1, Math.min(200, Number(options.limit || 100) || 100));
  const q = cleanString(options.q || "", 80).toLowerCase();
  const rows = shouldUseSupabaseRest(env)
    ? await supabaseRestRows(env, "tarkib_pro_app_events", { select: "*", order: "created_at.desc", limit: String(limit) })
    : (await env.DB.prepare("SELECT * FROM tarkib_pro_app_events ORDER BY created_at DESC LIMIT ?").bind(limit).all()).results || [];
  return rows.map((row) => ({
    id: row.id, eventType: row.event_type || row.eventType || "", deviceId: row.device_id || row.deviceId || "",
    userLabel: row.user_label || row.userLabel || "", message: row.message || "",
    metadata: parseTarkibProEventMetadata(row.metadata_json || row.metadata || {}), createdAt: row.created_at || row.createdAt || null,
  })).filter((event) => !q || [event.eventType, event.deviceId, event.userLabel, event.message].some((value) => String(value || "").toLowerCase().includes(q)));
}

function parseTarkibProEventMetadata(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function mapTarkibProControlRow(row = {}) {
  return {
    enabled: row.enabled === undefined ? true : row.enabled === true || row.enabled === 1,
    message: cleanString(row.message || TARKIB_PRO_DEFAULT_DISABLED_MESSAGE, 500),
    minVersionName: cleanString(row.min_version_name || row.minVersionName || "", 40),
    minVersionCode: Math.max(0, Number(row.min_version_code ?? row.minVersionCode ?? 0) || 0),
    checkIntervalMinutes: Math.max(15, Math.min(10080, Number(row.check_interval_minutes ?? row.checkIntervalMinutes ?? 360) || 360)),
    updatedByEmail: cleanString(row.updated_by_email || row.updatedByEmail || "", 160),
    updatedAt: row.updated_at || row.updatedAt || null,
  };
}

function mapTarkibProDeviceRow(row = {}) {
  return {
    deviceId: cleanString(row.device_id || row.deviceId || "", 160), allowed: row.allowed === undefined ? true : row.allowed === true || row.allowed === 1,
    userLabel: cleanString(row.user_label || row.userLabel || "", 160), userEmail: cleanString(row.user_email || row.userEmail || "", 160),
    appVersionName: cleanString(row.app_version_name || row.appVersionName || "", 40), appVersionCode: Math.max(0, Number(row.app_version_code ?? row.appVersionCode ?? 0) || 0),
    packageName: cleanString(row.package_name || row.packageName || "", 160), manufacturer: cleanString(row.manufacturer || "", 80), model: cleanString(row.model || "", 120),
    androidSdk: Math.max(0, Number(row.android_sdk ?? row.androidSdk ?? 0) || 0),
    lastRuntimeEnabled: row.last_runtime_enabled === null || row.last_runtime_enabled === undefined ? null : row.last_runtime_enabled === true || row.last_runtime_enabled === 1,
    firstSeenAt: row.first_seen_at || row.firstSeenAt || null,
    lastSeenAt: row.last_seen_at || row.lastSeenAt || null, lastIp: cleanString(row.last_ip || row.lastIp || "", 120),
    lastUserAgent: cleanString(row.last_user_agent || row.lastUserAgent || "", 300), updatedByEmail: cleanString(row.updated_by_email || row.updatedByEmail || "", 160),
    updatedAt: row.updated_at || row.updatedAt || null,
  };
}

async function readAdminUserWorkspaceRoles(env, userId, fallbackRole) {
  if (String(env.DB_PROVIDER || "").trim().toLowerCase() === "supabase") {
    return readLegacyLoginWorkspaceRoles(env, userId, fallbackRole);
  }
  return readUserWorkspaceRoles(env, userId, fallbackRole);
}

async function readAdminUserTechnician(env, userId) {
  if (String(env.DB_PROVIDER || "").trim().toLowerCase() === "supabase") {
    return readLegacyLoginTechnician(env, userId);
  }
  return readTechnicianByUserId(env, userId);
}

async function getAdminAuditSummary(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const summary = await getAdminAuditSummaryData(env);

  return json(
    {
      summary: {
        registeredUsers: summary.registeredUsers,
        todayLogins: summary.todayLogins,
        recentActivityActors: summary.recentActivityActors,
        activeUsersNow: summary.recentActivityActors,
        lastLogin: summary.lastLogin,
      },
      recentActivity: summary.recentActivity,
    },
    200,
    request,
    env
  );
}

async function getAdminMonitoringSummary(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  return json({ monitoring: await readMonitoringSummary(env) }, 200, request, env);
}

async function getAdminSystemControlOverview(request, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!actor) {
    return json({ message: "System monitoring access required", code: "system_monitoring_required" }, 403, request, env);
  }

  const isOperationsManager = actor.role === "operations_manager";
  const owner = isOperationsManager ? null : await systemAuthority.requireSystemOwner(env, actor);
  if (!isOperationsManager && !owner) {
    return json({ message: "System owner access required", code: "system_owner_required" }, 403, request, env);
  }

  const runtimeEnv = createRuntimeDatabaseEnv(env);
  await ensureOrderSourceConnectionsTable(runtimeEnv);
  const sources = await readOrderSourceConnections(runtimeEnv);
  const activeZamilJob = await readLatestActiveZamilImportJob(runtimeEnv);
  const activeZamilJobProgress = activeZamilJob
    ? buildImportJobProgress(activeZamilJob, await readImportJobChunkProgress(runtimeEnv, activeZamilJob.id))
    : null;
  const zamilSyncHealth = await readZamilSyncHealth(runtimeEnv, activeZamilJobProgress);
  const lastCompletedImportJob = zamilSyncHealth.lastCompletedRun?.importJobId
    ? await readImportJobById(runtimeEnv, zamilSyncHealth.lastCompletedRun.importJobId)
    : null;
  const zamilSource = sources.find((source) => source.sourceId === "zamil") || null;
  const dateHealth = await readSystemOwnerOrderDateHealth(runtimeEnv);

  return json({
    checkedAt: new Date().toISOString(),
    authority: isOperationsManager ? "operations_manager" : "system_owner",
    monitoring: await readMonitoringSummary(env),
    synchronization: {
      source: zamilSource,
      health: zamilSyncHealth,
      activeImportJob: activeZamilJobProgress,
      lastCompletedImportJob: lastCompletedImportJob ? buildImportJobProgress(lastCompletedImportJob) : null,
    },
    orderDates: dateHealth,
  }, 200, request, env);
}

async function readSystemOwnerOrderDateHealth(env) {
  if (shouldUseSupabaseRest(env)) {
    const body = await supabaseRestRequest(env, "rpc/get_system_owner_order_date_health", {
      method: "POST",
      body: {},
    });
    return body && typeof body === "object" && !Array.isArray(body) ? body : {};
  }

  const row = await env.DB.prepare(`SELECT
      COUNT(*) AS total_orders,
      SUM(CASE WHEN preferred_date IS NULL OR TRIM(CAST(preferred_date AS TEXT)) = '' THEN 1 ELSE 0 END) AS missing_preferred_date,
      SUM(CASE WHEN scheduled_date IS NULL OR TRIM(CAST(scheduled_date AS TEXT)) = '' THEN 1 ELSE 0 END) AS missing_scheduled_date,
      SUM(CASE WHEN COALESCE(TRIM(CAST(preferred_date AS TEXT)), '') <> ''
                    AND COALESCE(TRIM(CAST(scheduled_date AS TEXT)), '') <> ''
                    AND CAST(preferred_date AS TEXT) <> CAST(scheduled_date AS TEXT) THEN 1 ELSE 0 END) AS preferred_scheduled_mismatch,
      SUM(CASE WHEN status IN ('pending','scheduled','in_transit','suspended','rescheduled')
                    AND COALESCE(NULLIF(CAST(scheduled_date AS TEXT), ''), NULLIF(CAST(preferred_date AS TEXT), ''), DATE(created_at)) < DATE('now')
               THEN 1 ELSE 0 END) AS open_past_date
    FROM service_orders`).first();
  return {
    totalOrders: Number(row?.total_orders || 0),
    missingPreferredDate: Number(row?.missing_preferred_date || 0),
    missingScheduledDate: Number(row?.missing_scheduled_date || 0),
    preferredScheduledMismatch: Number(row?.preferred_scheduled_mismatch || 0),
    openPastDate: Number(row?.open_past_date || 0),
  };
}

async function listAdminAuditLogs(request, url, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const payload = await listAdminAuditLogsData(env, {
    page: url.searchParams.get("page"),
    pageSize: url.searchParams.get("pageSize"),
    eventType: url.searchParams.get("eventType"),
    targetType: url.searchParams.get("targetType"),
    q: url.searchParams.get("q"),
  });

  return json(payload, 200, request, env);
}

async function getAdminOrderSources(request, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!actor) {
    return json({ message: "Admin or operations manager access required" }, 403, request, env);
  }

  const runtimeEnv = createRuntimeDatabaseEnv(env);
  await ensureOrderSourceConnectionsTable(runtimeEnv);
  const sources = await readOrderSourceConnections(runtimeEnv);
  const activeZamilJob = await readLatestActiveZamilImportJob(runtimeEnv);
  const activeZamilJobProgress = activeZamilJob
    ? buildImportJobProgress(activeZamilJob, await readImportJobChunkProgress(runtimeEnv, activeZamilJob.id))
    : null;
  const zamilSyncHealth = await readZamilSyncHealth(runtimeEnv, activeZamilJobProgress);
  return json({
    sources: sources.map((source) => (
      source.sourceId === "zamil"
        ? { ...source, activeImportJob: activeZamilJobProgress, syncHealth: zamilSyncHealth }
        : source
    )),
    queues: {
      zamilTechnician: await readTechnicianSyncQueueSummary(runtimeEnv),
    },
  }, 200, request, env);
}

async function readZamilSyncHealth(env, activeImportJob = null) {
  const fallback = {
    status: activeImportJob ? "running" : "idle",
    message: activeImportJob ? "مهمة استيراد زامل قيد المعالجة." : "لا توجد مزامنة زامل نشطة.",
    isRunning: Boolean(activeImportJob),
    isStale: false,
    isFailed: false,
    currentRun: null,
    lastRun: null,
    lastCompletedRun: null,
    lastFailedRun: null,
    recentRuns: [],
    staleAfterMinutes: 12,
    nextAction: activeImportJob ? "wait" : "sync",
  };

  if (!shouldUseSupabaseRest(env)) {
    return fallback;
  }

  try {
    const rows = await supabaseRestRows(env, "sync_runs", {
      select: "id,source_id,trigger,status,import_job_id,started_at,finished_at,fetched_count,valid_count,invalid_count,inserted_count,updated_count,skipped_count,failed_count,message,metadata_json,updated_at",
      source_id: "eq.zamil",
      order: "started_at.desc",
      limit: "8",
    });
    const recentRuns = rows.map(mapSyncRunHealthRow);
    const activeRun = recentRuns.find((run) => ["queued", "running"].includes(run.status)) || null;
    const lastRun = recentRuns[0] || null;
    const lastCompletedRun = recentRuns.find((run) => run.status === "completed") || null;
    const lastFailedRun = recentRuns.find((run) => run.status === "failed") || null;
    const nowMs = Date.now();
    const activeStartedMs = activeRun?.startedAt ? new Date(activeRun.startedAt).getTime() : 0;
    const staleAfterMinutes = 12;
    const isStale = Boolean(activeRun && activeStartedMs && nowMs - activeStartedMs > staleAfterMinutes * 60 * 1000);
    const isRunning = Boolean(activeRun || activeImportJob);
    const isFailed = Boolean(!isRunning && lastRun?.status === "failed");
    const status = isStale
      ? "stale"
      : isRunning
        ? "running"
        : isFailed
          ? "failed"
          : lastCompletedRun
            ? "healthy"
            : "idle";
    const message = isStale
      ? "مزامنة زامل نشطة منذ مدة أطول من المتوقع. يمكن إعادة المحاولة إذا لم يتحرك التقدم."
      : activeRun?.message
        || (activeImportJob ? "مهمة استيراد زامل قيد المعالجة." : "")
        || lastRun?.message
        || fallback.message;

    return {
      status,
      message,
      isRunning,
      isStale,
      isFailed,
      currentRun: activeRun,
      lastRun,
      lastCompletedRun,
      lastFailedRun,
      recentRuns,
      staleAfterMinutes,
      nextAction: isRunning && !isStale ? "wait" : "sync",
    };
  } catch (error) {
    console.warn("Zamil sync health read failed", { message: error?.message || String(error) });
    return {
      ...fallback,
      status: activeImportJob ? "running" : "unknown",
      message: activeImportJob ? fallback.message : "تعذر قراءة سجل مزامنة زامل.",
      error: cleanString(error?.message || error || "", 500),
    };
  }
}

function mapSyncRunHealthRow(row = {}) {
  const metadata = row.metadata_json && typeof row.metadata_json === "object" ? row.metadata_json : {};
  const syncMode = cleanString(metadata.syncMode || metadata.requestedMode || "", 40);
  return {
    id: cleanString(row.id || "", 140),
    trigger: cleanString(row.trigger || "", 40),
    status: cleanString(row.status || "", 40),
    importJobId: cleanString(row.import_job_id || "", 140),
    startedAt: row.started_at || null,
    finishedAt: row.finished_at || null,
    updatedAt: row.updated_at || null,
    fetchedCount: Number(row.fetched_count || 0),
    validCount: Number(row.valid_count || 0),
    invalidCount: Number(row.invalid_count || 0),
    insertedCount: Number(row.inserted_count || 0),
    updatedCount: Number(row.updated_count || 0),
    skippedCount: Number(row.skipped_count || 0),
    failedCount: Number(row.failed_count || 0),
    message: cleanString(row.message || "", 1000),
    syncMode,
    plan: metadata.plan || null,
    scopeStats: Array.isArray(metadata.scopeStats) ? metadata.scopeStats.slice(0, 12) : [],
    distribution: metadata.distribution || null,
  };
}

async function readImportJobChunkProgress(env, jobId) {
  const row = await getDatabase(env).imports.getChunkProgress(jobId);
  if (!row) {
    return null;
  }
  return {
    totalChunks: Number(row.total_chunks || 0),
    processedChunks: Number(row.processed_chunks || 0),
    pendingChunks: Number(row.pending_chunks || 0),
    claimedChunks: Number(row.claimed_chunks || 0),
    maxAttempts: Number(row.max_attempts || 0),
    nextPendingChunk: row.next_pending_chunk === null || row.next_pending_chunk === undefined ? null : Number(row.next_pending_chunk),
    lastError: cleanString(row.last_error || "", 500),
  };
}

function buildImportJobProgress(job = {}, chunkProgress = null) {
  const totalRows = Math.max(0, Number(job.totalRows || 0) || 0);
  const processedRows = Math.max(0, Number(job.processedRows || 0) || 0);
  const remainingRows = Math.max(0, totalRows - processedRows);
  const percent = totalRows > 0
    ? Math.min(100, Math.max(0, Math.round((processedRows / totalRows) * 1000) / 10))
    : 0;
  return {
    id: String(job.id || ""),
    status: cleanString(job.status || "", 40),
    fileName: cleanString(job.fileName || "", 220),
    totalRows,
    processedRows,
    importedCount: Math.max(0, Number(job.importedCount || 0) || 0),
    createdCount: Math.max(0, Number(job.createdCount || 0) || 0),
    updatedCount: Math.max(0, Number(job.updatedCount || 0) || 0),
    unchangedCount: Math.max(0, Number(job.unchangedCount || 0) || 0),
    skippedCount: Math.max(0, Number(job.skippedCount || 0) || 0),
    failedCount: Math.max(0, Number(job.failedCount || 0) || 0),
    remainingRows,
    percent,
    lastError: cleanString(job.lastError || chunkProgress?.lastError || "", 500),
    startedAt: job.startedAt || null,
    createdAt: job.createdAt || null,
    updatedAt: job.updatedAt || null,
    chunks: chunkProgress || null,
  };
}

async function getAdminOrderSourceDiagnostics(request, url, sourceId, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!actor) {
    return json({ message: "Admin or operations manager access required" }, 403, request, env);
  }

  const normalizedSourceId = normalizeOrderSourceId(sourceId);
  if (normalizedSourceId !== "zamil") {
    return json({ message: "Unsupported order source" }, 404, request, env);
  }

  const targetDate = formatManualOrderDate(url.searchParams.get("date")) || getLocalDateString(env.OPERATIONS_TIME_ZONE || "Asia/Riyadh");
  const runtimeEnv = createRuntimeDatabaseEnv(env);
  const preview = await fetchZamilOrderSourcePreview(runtimeEnv);
  const validOrders = Array.isArray(preview.orders) ? preview.orders : [];
  const sourceTodayOrders = validOrders.filter((order) => {
    const taskDate = formatManualOrderDate(order.taskDate || order.preferredDate || order.importMeta?.taskDate || "");
    return taskDate === targetDate;
  });
  const matches = await readZamilDiagnosticMatches(runtimeEnv, sourceTodayOrders);
  const items = sourceTodayOrders.map((order) => buildZamilDiagnosticItem(order, matches, targetDate));
  const summary = items.reduce(
    (current, item) => {
      current.sourceToday += 1;
      current[item.category] = Number(current[item.category] || 0) + 1;
      return current;
    },
    {
      sourceToday: 0,
      visibleToday: 0,
      missingInDatabase: 0,
      dateMismatch: 0,
      hiddenByStatus: 0,
      ambiguous: 0,
    }
  );

  return json(
    {
      sourceId: "zamil",
      targetDate,
      fetched: preview.summary || {},
      invalidRows: (preview.invalidRows || []).slice(0, 50),
      summary,
      items: items.filter((item) => item.category !== "visibleToday").slice(0, 100),
      itemsTruncated: items.filter((item) => item.category !== "visibleToday").length > 100,
    },
    200,
    request,
    env
  );
}

async function updateAdminOrderSource(request, sourceId, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const normalizedSourceId = normalizeOrderSourceId(sourceId);
  if (normalizedSourceId !== "zamil") {
    return json({ message: "Unsupported order source" }, 404, request, env);
  }

  const body = await readJson(request);
  const autoSyncEnabled = Boolean(body.autoSyncEnabled);
  await ensureOrderSourceConnectionsTable(env);
  const before = await readOrderSourceConnection(env, normalizedSourceId);
  await upsertOrderSourceConnection(env, {
    sourceId: normalizedSourceId,
    displayName: "Zamil",
    autoSyncEnabled,
    syncIntervalMinutes: 30,
    status: before?.status || "ready",
    lastSyncAt: before?.lastSyncAt || null,
    lastSyncMessage: before?.lastSyncMessage || "",
  });
  const after = await readOrderSourceConnection(env, normalizedSourceId);

  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.SETTINGS_UPDATED,
    actor: admin,
    action: "order_source_sync_settings_updated",
    targetType: "order_source_connection",
    targetId: normalizedSourceId,
    targetLabel: "Zamil order source",
    before,
    after,
    metadata: { autoSyncEnabled, syncIntervalMinutes: 30 },
  });

  return json({ source: after }, 200, request, env);
}

async function readZamilDiagnosticMatches(env, orders = []) {
  const byWo = new Map();
  const bySo = new Map();
  const woIds = [...new Set(orders.map((order) => String(order.woId || order.importMeta?.woId || "").trim()).filter(Boolean))];
  const soIds = [...new Set(orders.map((order) => normalizeExternalSoIdForDiagnostics(order.soId || order.importMeta?.soId || order.requestNumber)).filter(Boolean))];

  for (const chunk of chunkDiagnosticValues(woIds, 80)) {
    const placeholders = chunk.map(() => "?").join(",");
    const { results } = await env.DB.prepare(
      `SELECT id, request_number, status, preferred_date, scheduled_date, completed_at, canceled_at,
              provider_id, import_source, external_order_id, external_work_order_id, zamil_status
       FROM service_orders
       WHERE external_work_order_id IN (${placeholders})
       ORDER BY id DESC`
    ).bind(...chunk).all();

    for (const row of results || []) {
      addDiagnosticMatch(byWo, String(row.external_work_order_id || "").trim(), row);
    }
  }

  for (const chunk of chunkDiagnosticValues(soIds, 80)) {
    const placeholders = chunk.map(() => "?").join(",");
    const { results } = await env.DB.prepare(
      `SELECT id, request_number, status, preferred_date, scheduled_date, completed_at, canceled_at,
              provider_id, import_source, external_order_id, external_work_order_id, zamil_status
       FROM service_orders
       WHERE external_order_id IN (${placeholders})
          OR request_number IN (${placeholders})
       ORDER BY id DESC`
    ).bind(...chunk, ...chunk).all();

    for (const row of results || []) {
      addDiagnosticMatch(bySo, normalizeExternalSoIdForDiagnostics(row.external_order_id || ""), row);
      addDiagnosticMatch(bySo, normalizeExternalSoIdForDiagnostics(row.request_number || ""), row);
    }
  }

  return { byWo, bySo };
}

function buildZamilDiagnosticItem(order = {}, matches, targetDate) {
  const woId = String(order.woId || order.importMeta?.woId || "").trim();
  const soId = normalizeExternalSoIdForDiagnostics(order.soId || order.importMeta?.soId || order.requestNumber);
  const rows = [
    ...(woId ? matches.byWo.get(woId) || [] : []),
    ...(soId ? matches.bySo.get(soId) || [] : []),
  ].filter((row, index, list) => list.findIndex((candidate) => Number(candidate.id) === Number(row.id)) === index);

  const base = {
    soId,
    woId,
    customerName: order.customerName || "",
    sourceTaskDate: formatManualOrderDate(order.taskDate || order.preferredDate || order.importMeta?.taskDate || ""),
    zamilStatus: order.importMeta?.zamilStatus || order.externalStatus || order.importStatus || "",
  };

  if (!rows.length) {
    return {
      ...base,
      category: "missingInDatabase",
      reason: "لا يوجد طلب مطابق في قاعدة البيانات حسب WO ID أو SO ID.",
    };
  }

  if (rows.length > 1) {
    return {
      ...base,
      category: "ambiguous",
      reason: "يوجد أكثر من طلب مطابق ويحتاج مراجعة يدوية.",
      matches: rows.map(mapDiagnosticOrderRow),
    };
  }

  const row = rows[0];
  const storedTaskDate = formatManualOrderDate(row.scheduled_date || row.preferred_date || "");
  const status = String(row.status || "").trim();
  if (storedTaskDate !== targetDate) {
    return {
      ...base,
      category: "dateMismatch",
      reason: `الطلب موجود لكن تاريخ المهمة في قاعدة البيانات هو ${storedTaskDate || "غير محدد"}.`,
      match: mapDiagnosticOrderRow(row),
    };
  }

  if (["completed", "canceled"].includes(status)) {
    return {
      ...base,
      category: "hiddenByStatus",
      reason: `الطلب موجود لتاريخ اليوم لكنه بحالة ${status} وقد تخفيه فلاتر التنفيذ.`,
      match: mapDiagnosticOrderRow(row),
    };
  }

  return {
    ...base,
    category: "visibleToday",
    reason: "الطلب موجود ومصنف ضمن تاريخ اليوم.",
    match: mapDiagnosticOrderRow(row),
  };
}

function addDiagnosticMatch(map, key, row) {
  if (!key) return;
  const rows = map.get(key) || [];
  if (!rows.some((existing) => Number(existing.id) === Number(row.id))) {
    rows.push(row);
  }
  map.set(key, rows);
}

function mapDiagnosticOrderRow(row = {}) {
  return {
    id: Number(row.id || 0),
    requestNumber: String(row.request_number || ""),
    status: String(row.status || ""),
    preferredDate: String(row.preferred_date || ""),
    scheduledDate: String(row.scheduled_date || ""),
    externalOrderId: String(row.external_order_id || ""),
    externalWorkOrderId: String(row.external_work_order_id || ""),
    zamilStatus: String(row.zamil_status || ""),
  };
}

function chunkDiagnosticValues(values = [], size = 80) {
  const chunks = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

function normalizeExternalSoIdForDiagnostics(value) {
  return String(value || "").trim().replace(/[^\dA-Za-z-]+/g, "").replace(/\.0$/, "");
}

function getLocalDateString(timeZone = "Asia/Riyadh") {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

async function syncAdminOrderSource(request, sourceId, env, executionContext = null) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!actor) {
    return json({ message: "Admin or operations manager access required" }, 403, request, env);
  }

  const normalizedSourceId = normalizeOrderSourceId(sourceId);
  if (normalizedSourceId !== "zamil") {
    return json({ message: "Unsupported order source" }, 404, request, env);
  }

  const body = await readJson(request);
  const requestedMode = cleanString(body?.mode || "smart", 20).toLowerCase();
  if (!new Set(["smart", "full"]).has(requestedMode)) {
    return json({ message: "Sync mode must be smart or full" }, 400, request, env);
  }
  if (requestedMode === "full" && actor.role !== "admin") {
    return json({ message: "Admin access required for a full sync" }, 403, request, env);
  }

  await ensureOrderSourceConnectionsTable(env);
  const runtimeEnv = createRuntimeDatabaseEnv(env);
  const activeJob = await readLatestActiveZamilImportJob(runtimeEnv);
  if (activeJob) {
    const result = await runZamilOrderSourceSync(runtimeEnv, request, actor, "manual", requestedMode);
    const chunkProgress = result.sync?.importJobId
      ? await readImportJobChunkProgress(runtimeEnv, result.sync.importJobId)
      : null;
    const source = result.source
      ? {
          ...result.source,
          activeImportJob: result.sync?.importJobId
            ? buildImportJobProgress(await readImportJobById(runtimeEnv, result.sync.importJobId), chunkProgress)
            : null,
        }
      : result.source;
    return json({ source, sync: result.sync }, 200, request, env);
  }

  const queued = await enqueueZamilOrderSourceSyncIfSupported(env, {
    trigger: "manual",
    requestedMode,
    actor: {
      name: actor.name || "",
      email: actor.email || "",
      role: actor.role || "",
      sub: actor.sub || actor.id || "",
    },
  });
  if (queued || (executionContext && typeof executionContext.waitUntil === "function")) {
    const startedAt = new Date().toISOString();
    await updateOrderSourceSyncStatus(env, "zamil", {
      status: "syncing",
      lastSyncAt: startedAt,
      lastSyncMessage: queued ? "Manual sync queued." : "Manual sync queued in background.",
    });
    const source = await readOrderSourceConnection(env, "zamil");
    if (!queued) {
      executionContext.waitUntil(
        runZamilOrderSourceSync(env, request, actor, "manual", requestedMode)
          .catch((error) => console.error("Background Zamil source sync failed", { message: error?.message || String(error) }))
      );
    }
    return json({
      source,
      sync: {
        trigger: "manual",
        syncMode: requestedMode,
        processed: 0,
        succeeded: 0,
        failed: 0,
        queuedOnly: true,
        importJobId: "",
        totalRows: 0,
        validOrders: 0,
        backgroundQueued: true,
        message: requestedMode === "full"
          ? "تم بدء المزامنة الكاملة لزامل في الخلفية."
          : "تم بدء تحديث زامل الذكي ومصالحة طلبات اليوم في الخلفية.",
      },
    }, 200, request, env);
  }

  const result = await runZamilOrderSourceSync(env, request, actor, "manual", requestedMode);
  return json({ source: result.source, sync: result.sync }, 200, request, env);
}

async function enqueueZamilOrderSourceSyncIfSupported(env, payload = {}) {
  const queue = env?.IMPORT_JOBS_QUEUE;
  if (!queue || typeof queue.send !== "function") {
    return false;
  }

  await queue.send({
    type: "zamilOrderSourceSync",
    trigger: payload.trigger || "automatic",
    requestedMode: payload.requestedMode || "",
    actor: payload.actor || { name: "System Queue", role: "system" },
    queuedAt: new Date().toISOString(),
  });
  return true;
}

async function processAdminOrderSourceQueue(request, sourceId, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const normalizedSourceId = normalizeOrderSourceId(sourceId);
  if (normalizedSourceId !== "zamil") {
    return json({ message: "Unsupported order source" }, 404, request, env);
  }

  const result = await runZamilTechnicianQueueProcessing(env, request, admin, "manual");
  return json(result, 200, request, env);
}

async function processAutomaticOrderSourceSync(env) {
  const runtimeEnv = createRuntimeDatabaseEnv(env);
  await ensureOrderSourceConnectionsTable(runtimeEnv);
  await expireStaleZamilSyncRunsIfSupported(runtimeEnv);
  return { skipped: true, reason: "vps_runner_managed" };
}

function createRuntimeDatabaseEnv(env = {}) {
  if (env?.DB?.prepare || String(env.DB_PROVIDER || "supabase").toLowerCase() !== "supabase") {
    return env;
  }
  const runtimeEnv = Object.create(env);
  Object.defineProperty(runtimeEnv, "DB", {
    value: createSupabaseSqlCompatBinding(env),
    enumerable: true,
  });
  return runtimeEnv;
}

async function runZamilOrderSourceSync(env, request, actor, trigger, requestedMode = "") {
  const before = await readOrderSourceConnection(env, "zamil");
  await expireStaleZamilSyncRunsIfSupported(env);
  const activeSyncRun = await readActiveZamilSyncRunIfSupported(env, requestedMode);
  if (activeSyncRun) {
    const message = `مزامنة زامل قيد التشغيل منذ ${activeSyncRun.started_at || ""}. انتظر اكتمالها أو انتهاء المهلة.`;
    await updateOrderSourceSyncStatus(env, "zamil", {
      status: "syncing",
      lastSyncAt: activeSyncRun.started_at || new Date().toISOString(),
      lastSyncMessage: message,
    });
    const after = await readOrderSourceConnection(env, "zamil");
    return {
      source: after,
      sync: {
        trigger,
        syncMode: requestedMode,
        processed: 0,
        succeeded: 0,
        failed: 0,
        queuedOnly: false,
        importJobId: "",
        totalRows: 0,
        validOrders: 0,
        backgroundQueued: false,
        message,
      },
    };
  }

  if (shouldUseSupabaseRest(env)) {
    const startedAt = new Date().toISOString();
    const syncRunId = buildSyncRunId("zamil");
    const message = "تم تسجيل طلب مزامنة زامل. سيقوم VPS بجلب المصدر وإنشاء مهمة الاستيراد.";
    await createSyncRunIfSupported(env, {
      id: syncRunId,
      sourceId: "zamil",
      trigger,
      status: "queued",
      startedAt,
      actor,
      requestedMode,
      message,
    });
    await updateOrderSourceSyncStatus(env, "zamil", {
      status: "syncing",
      lastSyncAt: startedAt,
      lastSyncMessage: message,
    });
    const after = await readOrderSourceConnection(env, "zamil");
    const sync = {
      trigger,
      syncMode: requestedMode,
      processed: 0,
      succeeded: 0,
      failed: 0,
      queuedOnly: true,
      importJobId: "",
      totalRows: 0,
      validOrders: 0,
      backgroundQueued: true,
      message,
    };
    await writeAuditLog(env, request, {
      eventType: "order_source_sync",
      actor,
      action: "zamil_order_source_sync_queued_for_vps",
      targetType: "order_source_connection",
      targetId: "zamil",
      targetLabel: "Zamil order source",
      before,
      after,
      metadata: { ...sync, syncRunId },
    });
    return { source: after, sync };
  }

  const startedAt = new Date().toISOString();
  const syncRunId = buildSyncRunId("zamil");
  await createSyncRunIfSupported(env, {
    id: syncRunId,
    sourceId: "zamil",
    trigger,
    status: "running",
    startedAt,
    actor,
    requestedMode,
    message: trigger === "automatic" ? "Automatic sync started." : "Manual sync started.",
  });
  await updateOrderSourceSyncStatus(env, "zamil", {
    status: "syncing",
    lastSyncAt: startedAt,
    lastSyncMessage: trigger === "automatic" ? "Automatic sync started." : "Manual sync started.",
  });

  let sync = {
    trigger,
    syncMode: requestedMode,
    processed: 0,
    succeeded: 0,
    failed: 0,
    queuedOnly: false,
    importJobId: "",
    totalRows: 0,
    validOrders: 0,
    backgroundQueued: false,
    message: "بدأت مزامنة مصدر طلبات زامل.",
  };

  try {
    const activeJob = await readLatestActiveZamilImportJob(env);
    if (activeJob) {
      const latestJob = activeJob;
      sync = {
        ...sync,
        processed: Number(latestJob.processedRows || 0),
        importJobId: latestJob.id || "",
        totalRows: Number(latestJob.totalRows || 0),
        validOrders: Number(latestJob.totalRows || 0),
        backgroundQueued: false,
        message: ["completed", "failed"].includes(String(latestJob.status || ""))
          ? `مهمة مزامنة زامل الحالية أصبحت ${String(latestJob.status || "")} (${Number(latestJob.processedRows || 0)} من ${Number(latestJob.totalRows || 0)}).`
          : `مهمة مزامنة زامل الحالية لا تزال قيد المعالجة (${Number(latestJob.processedRows || 0)} من ${Number(latestJob.totalRows || 0)}). تتم المعالجة عبر zamil-import-runner خارج Worker.`,
      };
      await finishSyncRunIfSupported(env, syncRunId, {
        status: "skipped",
        importJobId: latestJob.id || "",
        fetchedCount: 0,
        validCount: 0,
        skippedCount: 1,
        message: sync.message,
        metadata: sync,
      });
      await updateOrderSourceSyncStatus(env, "zamil", {
        status: "ready",
        lastSyncAt: new Date().toISOString(),
        lastSyncMessage: sync.message,
      });
      const after = await readOrderSourceConnection(env, "zamil");
      await writeAuditLog(env, request, {
        eventType: "order_source_sync",
        actor,
        action: "zamil_order_source_sync_skipped_active_job",
        targetType: "order_source_connection",
        targetId: "zamil",
        targetLabel: "Zamil order source",
        before,
        after,
        metadata: sync,
      });
      return { source: after, sync };
    }

    const fileName = `zamil-source-sync-${new Date().toISOString()}.json`;
    const preview = await fetchZamilOrderSourcePreview(env);
    const totalRows = Number(preview?.summary?.totalRows || preview?.orders?.length || 0);
    assertExcelImportRowLimit(totalRows);
    await recordZamilSyncObservedItems(env, syncRunId, preview);

    const importSource = normalizeExcelImportSourceInput({
      importSource: "zamil",
      sourceChannel: "zamil",
      providerId: "zamil",
    });
    if (importSource.error) {
      throw new Error(importSource.error);
    }
    const ordersToImport = (Array.isArray(preview?.orders) ? preview.orders : [])
      .map((order) => applyExcelImportSource(order, importSource));
    if (!ordersToImport.length) {
      throw new Error("No Zamil orders were found to sync.");
    }

    let jobResult;
    if (shouldUseSupabaseRest(env)) {
      jobResult = await createPersistentImportJob({
        env,
        actor,
        actorRole: resolveImportActorRole(actor),
        fileName,
        ordersToImport,
        requestedChunkSize: normalizeImportChunkSize(50),
        previewToken: "",
        requestedProcessMode: "runner",
        importSource,
        request,
      });
    } else {
      throw new Error("Zamil source sync requires Supabase import jobs.");
    }

    sync = {
      ...sync,
      processed: 0,
      succeeded: 0,
      failed: 0,
      importJobId: jobResult.job?.id || "",
      totalRows,
      validOrders: ordersToImport.length,
      backgroundQueued: Boolean(jobResult.backgroundQueued),
      message: `تم إنشاء مهمة مزامنة زامل بعدد ${ordersToImport.length} طلب بما يشمل المكتمل والملغي. ستتم المعالجة في الخلفية.`,
    };
    await finishSyncRunIfSupported(env, syncRunId, {
      status: "completed",
      importJobId: jobResult.job?.id || "",
      fetchedCount: totalRows,
      validCount: ordersToImport.length,
      invalidCount: Number(preview?.invalidRows?.length || 0),
      message: sync.message,
      metadata: sync,
    });

    await updateOrderSourceSyncStatus(env, "zamil", {
      status: "ready",
      lastSyncAt: new Date().toISOString(),
      lastSyncMessage: sync.message,
    });
  } catch (error) {
    sync = {
      ...sync,
      failed: Math.max(1, Number(sync.failed || 0)),
      message: cleanString(error?.message || error || "Zamil sync failed.", 500),
    };
    await finishSyncRunIfSupported(env, syncRunId, {
      status: "failed",
      failedCount: Number(sync.failed || 1),
      message: sync.message,
      metadata: sync,
    });
    await updateOrderSourceSyncStatus(env, "zamil", {
      status: "error",
      lastSyncAt: new Date().toISOString(),
      lastSyncMessage: sync.message,
    });
  }

  const after = await readOrderSourceConnection(env, "zamil");
  await writeAuditLog(env, request, {
    eventType: "order_source_sync",
    actor,
    action: "zamil_order_source_sync",
    targetType: "order_source_connection",
    targetId: "zamil",
    targetLabel: "Zamil order source",
    before,
    after,
    metadata: sync,
  });

  return { source: after, sync };
}

async function createSyncRunIfSupported(env, run = {}) {
  if (!shouldUseSupabaseRest(env)) {
    return false;
  }

  try {
    await supabaseRestRequest(env, "sync_runs", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: {
        id: String(run.id || buildSyncRunId(run.sourceId || "sync")),
        source_id: String(run.sourceId || ""),
        trigger: String(run.trigger || "automatic"),
        status: String(run.status || "running"),
        started_at: run.startedAt || new Date().toISOString(),
        message: cleanString(run.message || "", 1000),
        metadata_json: {
          actor: {
            name: cleanString(run.actor?.name || "", 120).trim(),
            email: cleanString(run.actor?.email || "", 200).trim(),
            role: cleanString(run.actor?.role || "", 80).trim(),
          },
          requestedMode: cleanString(run.requestedMode || "", 20).toLowerCase(),
        },
      },
    });
    return true;
  } catch (error) {
    console.warn("Sync run create failed", { message: error?.message || String(error) });
    return false;
  }
}

async function readActiveZamilSyncRunIfSupported(env, requestedMode) {
  if (!shouldUseSupabaseRest(env)) {
    return null;
  }

  try {
    const rows = await supabaseRestRows(env, "sync_runs", {
      select: "id,started_at,trigger,status,message",
      source_id: "eq.zamil",
      status: "in.(queued,running)",
      ...(requestedMode === "smart" ? {
        or: "(metadata_json->>phase.is.null,metadata_json->>phase.neq.background_fetch)",
      } : {}),
      started_at: `gte.${new Date(Date.now() - 4 * 60 * 1000).toISOString()}`,
      order: "started_at.desc",
      limit: "1",
    });
    return rows[0] || null;
  } catch (error) {
    console.warn("Active sync run read failed", { message: error?.message || String(error) });
    return null;
  }
}

async function expireStaleZamilSyncRunsIfSupported(env) {
  if (!shouldUseSupabaseRest(env)) {
    return false;
  }

  try {
    await supabaseRestRequest(env, "sync_runs", {
      method: "PATCH",
      params: {
        source_id: "eq.zamil",
        status: "in.(queued,running)",
        started_at: `lt.${new Date(Date.now() - 4 * 60 * 1000).toISOString()}`,
      },
      headers: { Prefer: "return=minimal" },
      body: {
        status: "failed",
        finished_at: new Date().toISOString(),
        failed_count: 1,
        message: "انتهت مهلة مزامنة زامل قبل إنشاء مهمة استيراد. يمكن إعادة المحاولة.",
        updated_at: new Date().toISOString(),
      },
    });
    return true;
  } catch (error) {
    console.warn("Stale sync run expiry failed", { message: error?.message || String(error) });
    return false;
  }
}

async function finishSyncRunIfSupported(env, runId, result = {}) {
  if (!shouldUseSupabaseRest(env) || !runId) {
    return false;
  }

  try {
    await supabaseRestRequest(env, "sync_runs", {
      method: "PATCH",
      params: { id: `eq.${String(runId)}` },
      headers: { Prefer: "return=minimal" },
      body: {
        status: String(result.status || "completed"),
        import_job_id: String(result.importJobId || ""),
        finished_at: new Date().toISOString(),
        fetched_count: Number(result.fetchedCount || 0),
        valid_count: Number(result.validCount || 0),
        invalid_count: Number(result.invalidCount || 0),
        inserted_count: Number(result.insertedCount || 0),
        updated_count: Number(result.updatedCount || 0),
        skipped_count: Number(result.skippedCount || 0),
        failed_count: Number(result.failedCount || 0),
        message: cleanString(result.message || "", 1000),
        metadata_json: result.metadata || {},
        updated_at: new Date().toISOString(),
      },
    });
    return true;
  } catch (error) {
    console.warn("Sync run finish failed", { runId, message: error?.message || String(error) });
    return false;
  }
}

async function recordZamilSyncObservedItems(env, runId, preview = {}) {
  if (!shouldUseSupabaseRest(env) || !runId) {
    return false;
  }

  const orders = Array.isArray(preview.orders) ? preview.orders : [];
  const rawRecords = Array.isArray(preview.rawRecords) ? preview.rawRecords : [];
  if (!orders.length && !rawRecords.length) {
    return false;
  }

  try {
    const orderItems = await Promise.all(orders.map((order) => buildZamilSyncRunItem(runId, order)));
    for (const chunk of chunkDiagnosticValues(orderItems, 100)) {
      await supabaseRestRequest(env, "sync_run_items", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: chunk,
      });
    }

    const rawItems = await Promise.all(
      rawRecords.map((record) => buildZamilRawOrderSnapshot(runId, record))
    );
    for (const chunk of chunkDiagnosticValues(rawItems, 100)) {
      await supabaseRestRequest(env, "source_raw_orders", {
        method: "POST",
        params: { on_conflict: "source_id,payload_hash" },
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: chunk,
      });
    }
    return true;
  } catch (error) {
    console.warn("Zamil sync observed item recording failed", { runId, message: error?.message || String(error) });
    return false;
  }
}

async function buildZamilSyncRunItem(runId, order = {}) {
  const metadata = {
    customerName: order.customerName || "",
    city: order.city || "",
    district: order.district || "",
    rowNumber: order.importMeta?.rowNumber || 0,
    page: order.importMeta?.page || 0,
  };
  return {
    run_id: String(runId),
    source_id: "zamil",
    external_order_id: normalizeExternalSoIdForDiagnostics(order.soId || order.importMeta?.soId || order.requestNumber),
    external_work_order_id: String(order.woId || order.importMeta?.woId || "").trim(),
    source_status: cleanString(order.importMeta?.zamilStatus || order.externalStatus || order.importStatus || "", 120).trim(),
    resolved_task_date: formatManualOrderDate(order.taskDate || order.preferredDate || order.importMeta?.taskDate || "") || null,
    action: "observed",
    result: "pending_import",
    reason: "",
    payload_hash: await sha256Hex(JSON.stringify(order)),
    metadata_json: metadata,
  };
}

async function buildZamilRawOrderSnapshot(runId, record = {}) {
  const payloadText = JSON.stringify(record || {});
  const payloadHash = await sha256Hex(payloadText);
  const workOrderId = cleanString(record?.id || "", 120).replace(/[^\d]+/g, "").trim();
  const salesOrderId = cleanString(record?.salesOrder?.id || record?.salesOrderId || "", 120).replace(/[^\d]+/g, "").trim();
  const resolvedTaskDate = formatManualOrderDate(
    record?.selectedInstallationDate ||
    record?.autoAssignedInstallationDate ||
    record?.installationDate?.format ||
    record?.selectedPickupDate ||
    record?.pickupDate?.format ||
    record?.selectedDeliveryDate ||
    record?.deliveryDate?.format ||
    record?.createdAt?.format ||
    ""
  );
  return {
    source_id: "zamil",
    external_order_id: salesOrderId,
    external_work_order_id: workOrderId,
    source_status: cleanString(record?.statusText || record?.status || "", 120).trim(),
    resolved_task_date: resolvedTaskDate || null,
    payload_hash: payloadHash,
    payload_json: record || {},
    last_seen_at: new Date().toISOString(),
    last_run_id: String(runId),
  };
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value || "")));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function buildSyncRunId(sourceId) {
  const prefix = cleanString(sourceId || "sync", 40).replace(/[^a-z0-9_-]+/gi, "-").toLowerCase() || "sync";
  if (typeof crypto?.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${base64UrlEncode(`${Date.now()}-${Math.random()}-${Math.random()}`)}`;
}

async function runZamilTechnicianQueueProcessing(env, request, actor, trigger) {
  const before = await readTechnicianSyncQueueSummary(env);
  const syncRequest = new Request("https://api.trkeebpro.app/api/technician/sync/process", {
    method: "POST",
    headers: env.TECHNICIAN_APP_API_KEY ? { "x-technician-app-key": env.TECHNICIAN_APP_API_KEY } : {},
  });
  const response = await processTechnicianZamilSyncQueue(syncRequest, env);
  const payload = await response.clone().json().catch(() => ({}));
  const results = Array.isArray(payload.results) ? payload.results : [];
  const queue = {
    trigger,
    before,
    after: await readTechnicianSyncQueueSummary(env),
    processed: Number(payload.processed || results.length || 0),
    succeeded: results.filter((item) => item?.ok).length,
    failed: results.filter((item) => item && item.ok === false).length,
    httpStatus: response.status,
    message: response.ok ? "تمت معالجة طابور تطبيق الفنيين." : payload?.message || "فشلت معالجة طابور تطبيق الفنيين.",
  };

  await writeAuditLog(env, request, {
    eventType: "technician_queue_sync",
    actor,
    action: "zamil_technician_queue_process",
    targetType: "order_source_connection",
    targetId: "zamil",
    targetLabel: "Zamil technician queue",
    before,
    after: queue.after,
    metadata: queue,
  });

  if (!response.ok) {
    throw new Error(queue.message);
  }
  return { queue };
}

async function readTechnicianSyncQueueSummary(env) {
  const empty = {
    total: 0,
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    lastUpdatedAt: null,
    lastError: "",
  };

  try {
    if (shouldUseSupabaseRest(env)) {
      const rows = await supabaseRestRows(env, "technician_app_sync_queue", {
        select: "status,last_error,updated_at",
        limit: "1000",
      });
      return rows.reduce((summary, row) => {
        const status = cleanString(row?.status || "pending", 40) || "pending";
        summary.total += 1;
        if (status === "pending") summary.pending += 1;
        else if (status === "processing") summary.processing += 1;
        else if (status === "completed") summary.completed += 1;
        else if (status === "failed") summary.failed += 1;
        const updatedAt = cleanString(row?.updated_at || "", 80);
        if (updatedAt && (!summary.lastUpdatedAt || Date.parse(updatedAt) > Date.parse(summary.lastUpdatedAt))) {
          summary.lastUpdatedAt = updatedAt;
        }
        if (status === "failed" && row?.last_error) {
          summary.lastError = cleanString(row.last_error, 500);
        }
        return summary;
      }, { ...empty });
    }

    if (!env?.DB?.prepare) {
      return empty;
    }
    const row = await env.DB.prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END) AS processing,
         SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
         MAX(updated_at) AS last_updated_at,
         MAX(CASE WHEN status = 'failed' THEN last_error ELSE '' END) AS last_error
       FROM technician_app_sync_queue`
    ).first();
    return {
      total: Number(row?.total || 0),
      pending: Number(row?.pending || 0),
      processing: Number(row?.processing || 0),
      completed: Number(row?.completed || 0),
      failed: Number(row?.failed || 0),
      lastUpdatedAt: row?.last_updated_at || null,
      lastError: cleanString(row?.last_error || "", 500),
    };
  } catch (error) {
    console.warn("Technician sync queue summary read failed", { message: error?.message || String(error) });
    return empty;
  }
}

async function fetchZamilOrderSourcePreview(env) {
  return createZamilOrderSourceEngine({ requestZamil: requestZamilWithEnv }).fetchPreview(env);
}

async function ensureOrderSourceConnectionsTable(env) {
  if (shouldUseSupabaseRest(env)) {
    const existing = await readOrderSourceConnection(env, "zamil");
    if (!existing) {
      await upsertOrderSourceConnection(env, {
        sourceId: "zamil",
        displayName: "Zamil",
        autoSyncEnabled: true,
        syncIntervalMinutes: 30,
        status: "ready",
        lastSyncAt: null,
        lastSyncMessage: "Automatic sync is enabled by default.",
      });
    }
    return;
  }

  if (!env?.DB?.prepare) {
    throw new Error("Database is not configured.");
  }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS order_source_connections (
       source_id TEXT PRIMARY KEY,
       display_name TEXT NOT NULL,
       auto_sync_enabled INTEGER NOT NULL DEFAULT 1,
       sync_interval_minutes INTEGER NOT NULL DEFAULT 30,
       status TEXT NOT NULL DEFAULT 'ready',
       last_sync_at TEXT,
       last_sync_message TEXT,
       created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
     )`
  ).run();
  const existing = await readOrderSourceConnection(env, "zamil");
  if (!existing) {
    await upsertOrderSourceConnection(env, {
      sourceId: "zamil",
      displayName: "Zamil",
      autoSyncEnabled: true,
      syncIntervalMinutes: 30,
      status: "ready",
      lastSyncAt: null,
      lastSyncMessage: "Automatic sync is enabled by default.",
    });
  }
}

async function readOrderSourceConnections(env) {
  if (shouldUseSupabaseRest(env)) {
    const rows = await supabaseRestRows(env, "order_source_connections", {
      select: "source_id,display_name,auto_sync_enabled,sync_interval_minutes,status,last_sync_at,last_sync_message,updated_at",
      order: "source_id.asc",
    });
    return rows.map(mapOrderSourceConnection);
  }

  const { results } = await env.DB.prepare(
    `SELECT source_id, display_name, auto_sync_enabled, sync_interval_minutes, status, last_sync_at, last_sync_message, updated_at
     FROM order_source_connections
     ORDER BY source_id ASC`
  ).all();
  return (results || []).map(mapOrderSourceConnection);
}

async function readOrderSourceConnection(env, sourceId) {
  if (shouldUseSupabaseRest(env)) {
    const rows = await supabaseRestRows(env, "order_source_connections", {
      select: "source_id,display_name,auto_sync_enabled,sync_interval_minutes,status,last_sync_at,last_sync_message,updated_at",
      source_id: `eq.${normalizeOrderSourceId(sourceId)}`,
      limit: "1",
    });
    return rows[0] ? mapOrderSourceConnection(rows[0]) : null;
  }

  const row = await env.DB.prepare(
    `SELECT source_id, display_name, auto_sync_enabled, sync_interval_minutes, status, last_sync_at, last_sync_message, updated_at
     FROM order_source_connections
     WHERE source_id = ?`
  ).bind(normalizeOrderSourceId(sourceId)).first();
  return row ? mapOrderSourceConnection(row) : null;
}

async function upsertOrderSourceConnection(env, source) {
  if (shouldUseSupabaseRest(env)) {
    const normalizedSourceId = normalizeOrderSourceId(source.sourceId);
    const existing = await readOrderSourceConnection(env, normalizedSourceId);
    const payload = {
      source_id: normalizedSourceId,
      display_name: cleanString(source.displayName || "Zamil", 120),
      auto_sync_enabled: source.autoSyncEnabled === true,
      sync_interval_minutes: Math.max(30, Number(source.syncIntervalMinutes || 30) || 30),
      status: cleanString(source.status || "ready", 40),
      last_sync_at: source.lastSyncAt || null,
      last_sync_message: cleanString(source.lastSyncMessage || "", 500),
      updated_at: new Date().toISOString(),
    };
    if (existing) {
      await supabaseRestRequest(env, "order_source_connections", {
        method: "PATCH",
        params: { source_id: `eq.${normalizedSourceId}` },
        headers: { Prefer: "return=minimal" },
        body: payload,
      });
      return;
    }
    await supabaseRestRequest(env, "order_source_connections", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: { ...payload, created_at: new Date().toISOString() },
    });
    return;
  }

  await env.DB.prepare(
    `INSERT INTO order_source_connections (
       source_id, display_name, auto_sync_enabled, sync_interval_minutes, status, last_sync_at, last_sync_message, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(source_id) DO UPDATE SET
       display_name = excluded.display_name,
       auto_sync_enabled = excluded.auto_sync_enabled,
       sync_interval_minutes = excluded.sync_interval_minutes,
       status = excluded.status,
       last_sync_at = excluded.last_sync_at,
       last_sync_message = excluded.last_sync_message,
       updated_at = CURRENT_TIMESTAMP`
  )
    .bind(
      normalizeOrderSourceId(source.sourceId),
      cleanString(source.displayName || "Zamil", 120),
      source.autoSyncEnabled ? 1 : 0,
      Math.max(30, Number(source.syncIntervalMinutes || 30) || 30),
      cleanString(source.status || "ready", 40),
      source.lastSyncAt || null,
      cleanString(source.lastSyncMessage || "", 500)
    )
    .run();
}

async function updateOrderSourceSyncStatus(env, sourceId, updates = {}) {
  if (shouldUseSupabaseRest(env)) {
    await supabaseRestRequest(env, "order_source_connections", {
      method: "PATCH",
      params: { source_id: `eq.${normalizeOrderSourceId(sourceId)}` },
      headers: { Prefer: "return=minimal" },
      body: {
        status: cleanString(updates.status || "ready", 40),
        last_sync_at: updates.lastSyncAt || new Date().toISOString(),
        last_sync_message: cleanString(updates.lastSyncMessage || "", 500),
        updated_at: new Date().toISOString(),
      },
    });
    return;
  }

  await env.DB.prepare(
    `UPDATE order_source_connections
     SET status = ?, last_sync_at = ?, last_sync_message = ?, updated_at = CURRENT_TIMESTAMP
     WHERE source_id = ?`
  )
    .bind(
      cleanString(updates.status || "ready", 40),
      updates.lastSyncAt || new Date().toISOString(),
      cleanString(updates.lastSyncMessage || "", 500),
      normalizeOrderSourceId(sourceId)
    )
    .run();
}

function mapOrderSourceConnection(row = {}) {
  return {
    sourceId: normalizeOrderSourceId(row.source_id),
    displayName: cleanString(row.display_name || "Zamil", 120),
    autoSyncEnabled: Number(row.auto_sync_enabled || 0) === 1 || row.auto_sync_enabled === true || row.auto_sync_enabled === "true",
    syncIntervalMinutes: Number(row.sync_interval_minutes || 30) || 30,
    status: cleanString(row.status || "ready", 40),
    lastSyncAt: row.last_sync_at || null,
    lastSyncMessage: cleanString(row.last_sync_message || "", 500),
    updatedAt: row.updated_at || null,
  };
}

function normalizeOrderSourceId(value) {
  return cleanString(value, 80).toLowerCase().replace(/[^a-z0-9_-]+/g, "").trim();
}

function cleanString(value, maxLength = 1000) {
  const text = String(value || "").trim();
  const limit = Math.max(1, Number(maxLength || 1000) || 1000);
  return text.length > limit ? text.slice(0, limit) : text;
}

function generatePassword(length = 12) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  const body = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  return `Kc-${body}!`;
}

function managedAuthFailureResponse(result, request, env) {
  if (result?.kind === "password_policy") {
    return json({
      message: "Password does not meet the configured security policy",
      code: "password_policy_violation",
    }, 400, request, env);
  }
  if (result?.kind === "duplicate") {
    return json({
      message: "Email already exists in the authentication provider",
      code: "auth_identity_exists",
    }, 409, request, env);
  }
  if (result?.kind === "not_found") {
    return json({
      message: "The linked authentication identity was not found",
      code: "auth_identity_missing",
    }, 409, request, env);
  }
  return json({
    message: "Authentication account management is temporarily unavailable",
    code: "auth_lifecycle_unavailable",
  }, 503, request, env);
}

async function cleanupManagedAccountCreation(env, { userId = 0, authUserId = "" } = {}) {
  if (Number(userId)) {
    await getDatabase(env).identity.deleteManagedUser(userId).catch(() => null);
  }
  if (authUserId) {
    await supabaseAdminAuth.deleteIdentity(env, authUserId).catch(() => null);
  }
}

async function createAdminUser(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const body = await readJson(request);
  const name = String(body.name || "").trim();
  const email = normalizeLoginEmail(body.email || "");
  const role = normalizeServerRole(body.role || "customer") || "customer";
  const workspaceRoles = normalizeManagedWorkspaceRoles(role, body.workspaceRoles);
  const password = String(body.password || "").trim() || generatePassword();
  const status = String(body.status || "active").trim();

  if (!name || !email || password.length < 8) {
    return json({ message: "Name, email, and an 8+ character password are required" }, 400, request, env);
  }

  if (!isAllowedManagedRole(role) || !workspaceRoles.length || workspaceRoles.some((item) => !isAllowedManagedRole(item))) {
    return json({ message: "Invalid role" }, 400, request, env);
  }

  if (hasConflictingManagedRoles(workspaceRoles)) {
    return json({ message: "Accountant and technician roles cannot be combined" }, 400, request, env);
  }

  if (!["active", "inactive"].includes(status)) {
    return json({ message: "Invalid status" }, 400, request, env);
  }

  return managedAccountAuthorityHandler.runCreate({
    request,
    env,
    actor: admin,
    nextRoles: workspaceRoles,
    onAuthorized: performAuthorizedCreate,
  });

  async function performAuthorizedCreate() {

  const existing = await readApplicationUserByEmail(env, email);
  if (existing) {
    return json({ message: "Email already exists" }, 409, request, env);
  }

  let technicianProfile = null;
  if (workspaceRoles.includes("technician")) {
    const technicianValidation = await validateTechnicianProfileForUser(env, {
      name,
      phone: body.phone,
      coverageKeys: body.coverageKeys || body.regions || body.region || body.cityCoverage,
      excelTechnicianCode: body.excelTechnicianCode || body.technicianCode || body.techId || body.techCode,
      notes: body.notes,
      status: body.technicianStatus || "available",
    });
    if (technicianValidation.error) {
      return json({ message: technicianValidation.error }, technicianValidation.status || 400, request, env);
    }
    technicianProfile = technicianValidation.profile;
  }

  const managedAuthEnabled = isManagedAuthLifecycleEnabled(env);
  let authUserId = "";
  if (managedAuthEnabled) {
    const authResult = await supabaseAdminAuth.createIdentity(env, {
      email,
      password,
      role,
      workspaceRoles,
      status,
    });
    if (!authResult.ok) return managedAuthFailureResponse(authResult, request, env);
    authUserId = String(authResult.user?.id || "").trim();
    if (!authUserId) {
      return managedAuthFailureResponse({ kind: "provider" }, request, env);
    }
  }

  let userId = 0;
  let creationStage = "application_insert";
  try {
    const passwordHash = managedAuthEnabled
      ? SUPABASE_AUTH_MANAGED_PASSWORD_HASH
      : await hashPassword(password, email);
    const created = technicianProfile
      ? await getDatabase(env).identity.createManagedTechnicianAccount({
          name,
          email,
          passwordHash,
          role,
          userStatus: status,
          authUserId,
          workspaceRoles,
          phone: technicianProfile.phone,
          zone: technicianProfile.region,
          coverageKeys: technicianProfile.coverageKeys,
          technicianStatus: technicianProfile.status,
          notes: technicianProfile.notes,
          excelTechnicianCode: technicianProfile.excelTechnicianCode,
          managerTechnicianId: null,
          teamRole: "manager",
        })
      : shouldUseSupabaseRest(env)
        ? await supabaseRestRequest(env, "users", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: {
            name,
            email,
            password_hash: passwordHash,
            role,
            status,
            ...(managedAuthEnabled ? { auth_user_id: authUserId } : {}),
          },
          })
        : await env.DB.prepare(
            "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, ?, ?)"
          )
            .bind(name, email, passwordHash, role, status)
            .run();

    creationStage = "application_user_lookup";
    const insertedUser = technicianProfile
      ? null
      : shouldUseSupabaseRest(env)
        ? (Array.isArray(created) ? created[0] : null)
        : await getDatabase(env).identity.findUserByEmail(email);
    userId = Number(created?.user_id || created?.meta?.last_row_id || insertedUser?.id || 0);
    if (!userId) {
      throw new Error("User was inserted but the new id could not be read");
    }

    if (!technicianProfile) {
      creationStage = "workspace_roles";
      await replaceUserWorkspaceRoles(env, userId, workspaceRoles);
    }

    let technician = null;
    if (technicianProfile) {
      technician = await readTechnicianByUserId(env, userId);
    }

    const user = {
      id: userId,
      name,
      email,
      role,
      status,
      workspaceRoles,
      authManaged: managedAuthEnabled,
      technician: technician ? mapTechnician(technician) : null,
    };

    creationStage = "audit";
    await writeAuditLog(env, request, {
      eventType: AUDIT_EVENT_TYPES.USER_CREATED,
      actor: admin,
      action: AUDIT_ACTIONS.USER_CREATED,
      targetType: "user",
      targetId: String(userId),
      targetLabel: name,
      after: { name, email, role, status, workspaceRoles },
      metadata: { hasTechnicianProfile: Boolean(technician) },
    });

    return json({ user, credentials: { email, password } }, 201, request, env);
  } catch (error) {
    if (managedAuthEnabled) {
      await cleanupManagedAccountCreation(env, { userId, authUserId });
    }
    return json(
      {
        message: error?.publicStatus ? error.message : "Unable to create account",
        ...(error?.publicStatus ? {} : {
          error: "Account creation did not complete",
          code: "account_creation_failed",
          stage: creationStage,
        }),
      },
      error?.publicStatus || 500,
      request,
      env
    );
  }
  }
}

async function updateAdminUser(request, id, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  if (!/^\d+$/.test(String(id))) {
    return json({ message: "Invalid user id" }, 400, request, env);
  }

  const body = await readJson(request);
  const role = normalizeServerRole(body.role || "customer") || "customer";
  const workspaceRoles = normalizeManagedWorkspaceRoles(role, body.workspaceRoles);
  const status = String(body.status || "active").trim();
  const password = String(body.password || "").trim();
  const name = String(body.name || "").trim();

  if (!isAllowedManagedRole(role) || !workspaceRoles.length || workspaceRoles.some((item) => !isAllowedManagedRole(item))) {
    return json({ message: "Invalid role" }, 400, request, env);
  }

  if (hasConflictingManagedRoles(workspaceRoles)) {
    return json({ message: "Accountant and technician roles cannot be combined" }, 400, request, env);
  }

  if (!["active", "inactive"].includes(status)) {
    return json({ message: "Invalid status" }, 400, request, env);
  }

  if (password && password.length < 8) {
    return json({ message: "Password must be at least 8 characters" }, 400, request, env);
  }

  const existing = await readManagedUserForAdminUpdate(env, Number(id));
  if (!existing) {
    return json({ message: "User not found" }, 404, request, env);
  }

  const previousWorkspaceRoles = await readAdminUserWorkspaceRoles(env, Number(id), existing.role);
  return managedAccountAuthorityHandler.runMutation({
    request,
    env,
    actor: admin,
    input: {
      targetId: Number(id),
      operation: "update",
      currentRole: existing.role,
      currentRoles: previousWorkspaceRoles,
      nextRole: role,
      nextRoles: workspaceRoles,
      nextStatus: status,
    },
    onAuthorized: performAuthorizedUpdate,
  });

  async function performAuthorizedUpdate() {

  let technicianProfile = null;
  let previousTechnician = null;
  if (workspaceRoles.includes("technician")) {
    const technicianValidation = await validateTechnicianProfileForUser(env, {
      userId: Number(id),
      name: name || existing.name,
      phone: body.phone,
      coverageKeys: body.coverageKeys || body.regions || body.region || body.cityCoverage,
      excelTechnicianCode: body.excelTechnicianCode || body.technicianCode || body.techId || body.techCode,
      notes: body.notes,
      status: body.technicianStatus || "available",
    });
    if (technicianValidation.error) {
      return json({ message: technicianValidation.error }, technicianValidation.status || 400, request, env);
    }
    technicianProfile = technicianValidation.profile;
    previousTechnician = technicianValidation.existing || null;
  }

  const authUserId = String(existing.auth_user_id || "").trim();
  const managedAuthLinked = isManagedAuthLifecycleEnabled(env) && Boolean(authUserId);
  const passwordHash = password
    ? managedAuthLinked
      ? SUPABASE_AUTH_MANAGED_PASSWORD_HASH
      : await hashPassword(password, existing.email)
    : "";
  if (technicianProfile) {
    await getDatabase(env).identity.updateManagedTechnicianAccount({
      userId: Number(id),
      technicianId: previousTechnician?.id,
      name: name || existing.name,
      email: existing.email,
      passwordHash,
      role,
      userStatus: status,
      workspaceRoles,
      phone: technicianProfile.phone,
      zone: technicianProfile.region,
      coverageKeys: technicianProfile.coverageKeys,
      technicianStatus: technicianProfile.status,
      notes: technicianProfile.notes,
      excelTechnicianCode: technicianProfile.excelTechnicianCode,
      managerTechnicianId: Number(previousTechnician?.manager_technician_id || 0) || null,
      teamRole: previousTechnician?.team_role || "manager",
    });
  } else {
    await updateManagedUserAndRevokeSessions(env, {
      id: Number(id),
      name: name || existing.name,
      passwordHash,
      role,
      status,
      workspaceRoles,
    });
  }

  if (managedAuthLinked) {
    const authResult = await supabaseAdminAuth.updateIdentity(env, authUserId, {
      password,
      role,
      workspaceRoles,
      status,
    });
    if (!authResult.ok) {
      if (technicianProfile) {
        await getDatabase(env).identity.updateManagedTechnicianAccount({
          userId: Number(id),
          technicianId: previousTechnician?.id,
          name: existing.name,
          email: existing.email,
          passwordHash: existing.password_hash,
          role: existing.role,
          userStatus: existing.status,
          workspaceRoles: previousWorkspaceRoles,
          phone: previousTechnician?.phone,
          zone: previousTechnician?.zone,
          coverageKeys: normalizeTechnicianCoverageKeys(
            previousTechnician?.coverage_json || previousTechnician?.zone || ""
          ),
          technicianStatus: previousTechnician?.status,
          notes: previousTechnician?.notes,
          excelTechnicianCode: previousTechnician?.excel_technician_code,
          managerTechnicianId: Number(previousTechnician?.manager_technician_id || 0) || null,
          teamRole: previousTechnician?.team_role || "manager",
          removeTechnician: !previousTechnician,
        });
      } else {
        await updateManagedUserAndRevokeSessions(env, {
          id: Number(id),
          name: existing.name,
          passwordHash: existing.password_hash,
          role: existing.role,
          status: existing.status,
          workspaceRoles: previousWorkspaceRoles,
        });
      }
      return managedAuthFailureResponse(authResult, request, env);
    }
    if (password) {
      await getDatabase(env).identity.requirePasswordChange({ userId: Number(id), authUserId });
    }
  }

  const technician = await readTechnicianByUserId(env, Number(id));

  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.USER_UPDATED,
    actor: admin,
    action: AUDIT_ACTIONS.USER_UPDATED,
    targetType: "user",
    targetId: String(id),
    targetLabel: name || existing.name,
    before: {
      name: existing.name,
      role: existing.role,
      status: existing.status,
    },
    after: {
      name: name || existing.name,
      role,
      status,
      passwordChanged: Boolean(password),
    },
    metadata: { workspaceRoles },
  });

  return json(
    {
      message: "User updated",
      user: {
        id: Number(id),
        name: name || existing.name,
        email: existing.email,
        role,
        status,
        workspaceRoles,
        authManaged: Boolean(authUserId),
        technician: technician ? mapTechnician(technician) : null,
      },
    },
    200,
    request,
    env
  );
  }
}

async function readManagedUserForAdminUpdate(env, userId) {
  return getDatabase(env).identity.getManagedUserById(userId);
}

async function deleteAdminUser(request, id, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }
  if (!/^\d+$/.test(String(id))) {
    return json({ message: "Invalid user id" }, 400, request, env);
  }

  const userId = Number(id);
  const existing = await readManagedUserForAdminUpdate(env, userId);
  if (!existing) {
    return json({ message: "User not found" }, 404, request, env);
  }

  const currentWorkspaceRoles = await readAdminUserWorkspaceRoles(env, userId, existing.role);
  return managedAccountAuthorityHandler.runMutation({
    request,
    env,
    actor: admin,
    input: {
      targetId: userId,
      operation: "delete",
      currentRole: existing.role,
      currentRoles: currentWorkspaceRoles,
    },
    onAuthorized: performAuthorizedDelete,
  });

  async function performAuthorizedDelete() {

  if (!isManagedAuthLifecycleEnabled(env)) {
    return json({
      message: "Managed account deletion is not enabled in this environment",
      code: "auth_lifecycle_disabled",
    }, 503, request, env);
  }

  const technician = await readTechnicianByUserId(env, userId);
  if (technician) {
    const childTechnician = await readTechnicianChild(env, technician.id);
    if (childTechnician) {
      return json({ message: "Cannot delete a technician manager with linked team members" }, 409, request, env);
    }
    const activeOrder = await readActiveTechnicianOrder(env, technician.id);
    if (activeOrder) {
      return json({ message: "Cannot delete a technician with active assigned orders" }, 409, request, env);
    }
  }

  await updateManagedUserAndRevokeSessions(env, {
    id: userId,
    name: existing.name,
    role: existing.role,
    status: "inactive",
  });

  const authUserId = String(existing.auth_user_id || "").trim();
  if (authUserId) {
    const authResult = await supabaseAdminAuth.deleteIdentity(env, authUserId);
    if (!authResult.ok && authResult.kind !== "not_found") {
      return managedAuthFailureResponse(authResult, request, env);
    }
  }

  await getDatabase(env).identity.deleteManagedUser(userId);
  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.USER_DELETED,
    actor: admin,
    action: AUDIT_ACTIONS.USER_DELETED,
    targetType: "user",
    targetId: String(userId),
    targetLabel: existing.name,
    before: {
      name: existing.name,
      email: existing.email,
      role: existing.role,
      status: existing.status,
      authManaged: Boolean(authUserId),
    },
  });

  return json({ message: "User deleted" }, 200, request, env);
  }
}

async function updateManagedUserAndRevokeSessions(
  env,
  { id, name, passwordHash = "", role, status, workspaceRoles } = {},
) {
  return getDatabase(env).identity.updateManagedProfile({
    id,
    name,
    passwordHash,
    role,
    status,
    workspaceRoles,
  });
}

function isAllowedManagedRole(role) {
  return ["admin", "customer_service", "operations_manager", "excel_uploader", "accountant", "technician", "customer"].includes(normalizeServerRole(role));
}

// Separation of duties: technicians submit additional works; accountants approve them.
function hasConflictingManagedRoles(roles = []) {
  const normalizedRoles = normalizeRoleList(roles);
  return normalizedRoles.includes("accountant") && normalizedRoles.includes("technician");
}

function normalizeManagedWorkspaceRoles(primaryRole = "", roles = []) {
  return normalizeRoleList([primaryRole, ...(Array.isArray(roles) ? roles : [roles])]);
}

async function replaceUserWorkspaceRoles(env, userId, roles = []) {
  const normalizedRoles = normalizeRoleList(roles).filter(isAllowedManagedRole);

  if (!Number(userId) || !normalizedRoles.length) {
    return;
  }

  await getDatabase(env).identity.replaceWorkspaceRoles(userId, normalizedRoles);
}

async function readTechnicianByUserId(env, userId) {
  if (!Number(userId)) {
    return null;
  }
  return getDatabase(env).identity.getTechnicianByUserId(userId);
}

async function readTechnicianAccountById(env, technicianId) {
  return getDatabase(env).identity.getTechnicianAccountById(technicianId);
}

async function readApplicationUserByEmail(env, email, excludeUserId = 0) {
  return getDatabase(env).identity.findUserByEmail(normalizeLoginEmail(email), excludeUserId);
}

async function findManagedTechnicianExcelCodeConflict(env, rawCodes = "", excludeTechnicianId = 0) {
  const requestedCodes = normalizeExcelTechnicianCodeField(rawCodes).split(",").filter(Boolean);
  for (const code of requestedCodes) {
    const { results } = await getDatabase(env).identity.findTechnicianCodeCandidates(code, excludeTechnicianId);
    const conflict = (results || []).find((row) =>
      normalizeExcelTechnicianCodeField(row.excel_technician_code).split(",").includes(code)
    );
    if (conflict) {
      return { technicianId: Number(conflict.id), code };
    }
  }
  return null;
}

async function readTechnicianChild(env, managerTechnicianId) {
  return getDatabase(env).identity.getTechnicianChild(managerTechnicianId);
}

async function readActiveTechnicianOrder(env, technicianId) {
  return getDatabase(env).identity.getActiveTechnicianOrder(technicianId);
}

async function validateTechnicianProfileForUser(env, options = {}) {
  const userId = Number(options.userId || 0);
  const existing = userId ? await readTechnicianByUserId(env, userId) : null;
  const phone = normalizeSaudiPhoneNumber(options.phone ?? existing?.phone ?? "");
  const coverageKeys = normalizeTechnicianCoverageKeys(
    options.coverageKeys ?? existing?.coverage_json ?? existing?.zone ?? ""
  );
  const excelTechnicianCode = normalizeExcelTechnicianCodeField(
    options.excelTechnicianCode ?? existing?.excel_technician_code ?? ""
  );
  const region = coverageKeys[0] || "";
  const name = String(options.name || existing?.name || "").trim();
  const notes = String(options.notes ?? existing?.notes ?? "").trim();
  const status = normalizeTechnicianStatus(options.status ?? existing?.status ?? "available");

  if (!name || !phone || !coverageKeys.length || !excelTechnicianCode) {
    return {
      error: "Technician accounts require name, phone, coverage, and Excel technician code",
      status: 400,
    };
  }

  const duplicateCode = await findManagedTechnicianExcelCodeConflict(env, excelTechnicianCode, existing?.id || 0);
  if (duplicateCode) {
    return { error: `Excel technician code ${duplicateCode.code} is already linked to another technician`, status: 409 };
  }

  return {
    existing,
    profile: {
      phone,
      coverageKeys,
      excelTechnicianCode,
      region,
      name,
      notes,
      status,
    },
  };
}

async function createBooking(request, env) {
  const user = await readAuthUser(request, env);
  if (!user) {
    return json({ message: "Unauthorized" }, 401, request, env);
  }

  if ((user.status || "active") !== "active") {
    return json({ message: "This account is inactive" }, 403, request, env);
  }

  const body = await readJson(request);
  const productId = Number(body.productId);
  const quantity = Number(body.quantity || 1);
  const startDate = (body.startDate || "").trim();
  const endDate = (body.endDate || "").trim();

  if (!Number.isInteger(productId) || productId <= 0) {
    return json({ message: "Invalid product id" }, 400, request, env);
  }

  if (!Number.isInteger(quantity) || quantity <= 0) {
    return json({ message: "Quantity must be at least 1" }, 400, request, env);
  }

  if (!startDate || !endDate) {
    return json({ message: "Start date and end date are required" }, 400, request, env);
  }

  const product = await env.DB.prepare(
    "SELECT id, price_per_day, quantity FROM products WHERE id = ?"
  )
    .bind(productId)
    .first();

  if (!product) {
    return json({ message: "Product not found" }, 404, request, env);
  }

  if ((product.quantity ?? 0) < quantity) {
    return json({ message: "Requested quantity is not available" }, 400, request, env);
  }

  const days = Math.max(1, calculateRentalDays(startDate, endDate));
  const totalPrice = Number(product.price_per_day) * quantity * days;

  const created = await env.DB.prepare(
    "INSERT INTO bookings (user_id, product_id, start_date, end_date, quantity, total_price, status) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(Number(user.sub), productId, startDate, endDate, quantity, totalPrice, "pending")
    .run();

  await env.DB.prepare("UPDATE products SET quantity = quantity - ? WHERE id = ?")
    .bind(quantity, productId)
    .run();

  return json(
    {
      id: created.meta.last_row_id,
      message: "Booking created",
    },
    201,
    request,
    env
  );
}

async function listAdminBookings(request, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const { results } = await env.DB.prepare(
    `SELECT b.id, b.start_date, b.end_date, b.quantity, b.total_price, b.status, b.created_at,
            u.id AS user_id, u.name AS user_name, u.email AS user_email,
            p.id AS product_id, p.name AS product_name, p.city AS product_city
     FROM bookings b
     JOIN users u ON u.id = b.user_id
     JOIN products p ON p.id = b.product_id
     ORDER BY b.id DESC`
  ).all();

  return json(
    {
      bookings: (results || []).map((row) => ({
        id: row.id,
        startDate: row.start_date,
        endDate: row.end_date,
        quantity: row.quantity,
        totalPrice: row.total_price,
        status: row.status,
        createdAt: row.created_at,
        user: {
          id: row.user_id,
          name: row.user_name,
          email: row.user_email,
        },
        product: {
          id: row.product_id,
          name: row.product_name,
          city: row.product_city,
        },
      })),
    },
    200,
    request,
    env
  );
}

async function updateBookingStatus(request, id, env) {
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  if (!/^\d+$/.test(String(id))) {
    return json({ message: "Invalid booking id" }, 400, request, env);
  }

  const body = await readJson(request);
  const status = (body.status || "").trim();
  if (!["pending", "confirmed", "cancelled", "completed"].includes(status)) {
    return json({ message: "Invalid booking status" }, 400, request, env);
  }

  const existing = await env.DB.prepare(
    "SELECT id, product_id, quantity, status FROM bookings WHERE id = ?"
  )
    .bind(Number(id))
    .first();
  if (!existing) {
    return json({ message: "Booking not found" }, 404, request, env);
  }

  const stockAdjustment = getStockAdjustment(existing.status, status, existing.quantity);
  if (stockAdjustment < 0) {
    const product = await env.DB.prepare("SELECT quantity FROM products WHERE id = ?")
      .bind(existing.product_id)
      .first();

    if (!product || (product.quantity ?? 0) < Math.abs(stockAdjustment)) {
      return json({ message: "Not enough stock to reactivate this booking" }, 400, request, env);
    }
  }

  await env.DB.prepare("UPDATE bookings SET status = ? WHERE id = ?")
    .bind(status, Number(id))
    .run();

  if (stockAdjustment !== 0) {
    await env.DB.prepare("UPDATE products SET quantity = quantity + ? WHERE id = ?")
      .bind(stockAdjustment, existing.product_id)
      .run();
  }

  return json({ message: "Booking updated" }, 200, request, env);
}

async function listUserOrders(request, env) {
  const user = await readActiveUser(request, env);
  if (!user) {
    return json({ message: "Unauthorized" }, 401, request, env);
  }

  const { results } = await env.DB.prepare(
    `SELECT b.id, b.start_date, b.end_date, b.quantity, b.total_price, b.status, b.created_at,
            p.id AS product_id, p.name AS product_name, p.city AS product_city, p.image_url AS product_image_url
     FROM bookings b
     JOIN products p ON p.id = b.product_id
     WHERE b.user_id = ?
     ORDER BY b.id DESC`
  )
    .bind(Number(user.sub))
    .all();

  return json(
    {
      orders: (results || []).map(mapBookingRow),
    },
    200,
    request,
    env
  );
}

async function getUserOrderById(request, id, env) {
  const user = await readActiveUser(request, env);
  if (!user) {
    return json({ message: "Unauthorized" }, 401, request, env);
  }

  if (!/^\d+$/.test(String(id))) {
    return json({ message: "Invalid order id" }, 400, request, env);
  }

  const order = await env.DB.prepare(
    `SELECT b.id, b.start_date, b.end_date, b.quantity, b.total_price, b.status, b.created_at,
            p.id AS product_id, p.name AS product_name, p.city AS product_city, p.image_url AS product_image_url
     FROM bookings b
     JOIN products p ON p.id = b.product_id
     WHERE b.id = ? AND b.user_id = ?`
  )
    .bind(Number(id), Number(user.sub))
    .first();

  if (!order) {
    return json({ message: "Order not found" }, 404, request, env);
  }

  return json({ order: mapBookingRow(order) }, 200, request, env);
}

async function cancelUserOrder(request, id, env) {
  const user = await readActiveUser(request, env);
  if (!user) {
    return json({ message: "Unauthorized" }, 401, request, env);
  }

  if (!/^\d+$/.test(String(id))) {
    return json({ message: "Invalid booking id" }, 400, request, env);
  }

  const booking = await env.DB.prepare(
    "SELECT id, user_id, product_id, quantity, status FROM bookings WHERE id = ?"
  )
    .bind(Number(id))
    .first();

  if (!booking || Number(booking.user_id) !== Number(user.sub)) {
    return json({ message: "Booking not found" }, 404, request, env);
  }

  if (booking.status === "cancelled") {
    return json({ message: "Booking already cancelled" }, 400, request, env);
  }

  await env.DB.prepare("UPDATE bookings SET status = ? WHERE id = ?")
    .bind("cancelled", Number(id))
    .run();

  await env.DB.prepare("UPDATE products SET quantity = quantity + ? WHERE id = ?")
    .bind(Number(booking.quantity), Number(booking.product_id))
    .run();

  return json({ message: "Booking cancelled" }, 200, request, env);
}

async function checkoutCart(request, env) {
  const user = await readActiveUser(request, env);
  if (!user) {
    return json({ message: "Unauthorized" }, 401, request, env);
  }

  const body = await readJson(request);
  const items = Array.isArray(body.items) ? body.items : [];

  if (!items.length) {
    return json({ message: "Cart is empty" }, 400, request, env);
  }

  const normalizedItems = [];
  const reservedByProduct = new Map();
  let grandTotal = 0;

  for (const item of items) {
    const productId = Number(item.productId);
    const quantity = Number(item.quantity || 1);
    const startDate = (item.startDate || "").trim();
    const endDate = (item.endDate || "").trim();

    if (!Number.isInteger(productId) || productId <= 0) {
      return json({ message: "Invalid product in cart" }, 400, request, env);
    }

    if (!Number.isInteger(quantity) || quantity <= 0) {
      return json({ message: "Cart quantity must be at least 1" }, 400, request, env);
    }

    if (!startDate || !endDate) {
      return json({ message: "Each cart item must include start and end date" }, 400, request, env);
    }

    const product = await env.DB.prepare(
      "SELECT id, name, city, image_url, price_per_day, quantity FROM products WHERE id = ?"
    )
      .bind(productId)
      .first();

    if (!product) {
      return json({ message: "One of the selected products no longer exists" }, 404, request, env);
    }

    const reservedQuantity = reservedByProduct.get(productId) || 0;
    if ((product.quantity ?? 0) < quantity + reservedQuantity) {
      return json({ message: `Not enough stock for ${product.name}` }, 400, request, env);
    }

    const days = Math.max(1, calculateRentalDays(startDate, endDate));
    const totalPrice = Number(product.price_per_day) * quantity * days;
    grandTotal += totalPrice;

    normalizedItems.push({
      productId,
      quantity,
      startDate,
      endDate,
      totalPrice,
      product,
    });

    reservedByProduct.set(productId, reservedQuantity + quantity);
  }

  const createdOrders = [];

  for (const item of normalizedItems) {
    const created = await env.DB.prepare(
      "INSERT INTO bookings (user_id, product_id, start_date, end_date, quantity, total_price, status) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        Number(user.sub),
        item.productId,
        item.startDate,
        item.endDate,
        item.quantity,
        item.totalPrice,
        "pending"
      )
      .run();

    await env.DB.prepare("UPDATE products SET quantity = quantity - ? WHERE id = ?")
      .bind(item.quantity, item.productId)
      .run();

    createdOrders.push({
      id: created.meta.last_row_id,
      productId: item.productId,
      productName: item.product.name,
      quantity: item.quantity,
      totalPrice: item.totalPrice,
      status: "pending",
    });
  }

  return json(
    {
      message: "Checkout completed",
      orders: createdOrders,
      total: grandTotal,
    },
    201,
    request,
    env
  );
}

const OPERATIONS_PRICING = {
  includedCopperMeters: 3,
  copperPricePerMeter: 85,
  basePrice: 180,
};

const FAST_DELIVERY_CITIES = ["الدمام", "جدة", "الرياض", "الخبر", "الظهران", "جازان", "رأس تنورة"];
const TECHNICIAN_COVERAGE_OPTIONS = [
  { key: "riyadh", type: "city", ar: "الرياض", en: "Riyadh", aliases: ["r", "riy", "riyadh", "الرياض"] },
  { key: "al_kharj", type: "city", ar: "الخرج", en: "Al Kharj", aliases: ["kharj", "al kharj", "al_kharj", "الخرج"] },
  { key: "jeddah", type: "city", ar: "جدة", en: "Jeddah", aliases: ["j", "jd", "jed", "jeddah", "جدة", "جده"] },
  { key: "makkah", type: "city", ar: "مكة", en: "Makkah", aliases: ["m", "makkah", "mecca", "مكة"] },
  { key: "madinah", type: "city", ar: "المدينة المنورة", en: "Madinah", aliases: ["md", "madinah", "medina", "المدينة", "المدينة المنورة"] },
  { key: "taif", type: "city", ar: "الطائف", en: "Taif", aliases: ["taif", "الطائف"] },
  { key: "yanbu", type: "city", ar: "ينبع", en: "Yanbu", aliases: ["yan", "yanbu", "ينبع"] },
  { key: "rabigh", type: "city", ar: "رابغ", en: "Rabigh", aliases: ["rabigh", "رابغ"] },
  { key: "al_ula", type: "city", ar: "العلا", en: "Al Ula", aliases: ["ula", "al ula", "al_ula", "العلا"] },
  { key: "dammam", type: "city", ar: "الدمام", en: "Dammam", aliases: ["d", "dammam", "الدمام"] },
  { key: "khobar", type: "city", ar: "الخبر", en: "Khobar", aliases: ["kh", "khf", "khobar", "الخبر"] },
  { key: "dhahran", type: "city", ar: "الظهران", en: "Dhahran", aliases: ["dh", "dhahran", "الظهران"] },
  { key: "hofuf", type: "city", ar: "الأحساء", en: "Al Ahsa", aliases: ["h", "a", "ahsa", "al ahsa", "al-ahsa", "alahsa", "hassa", "al hassa", "al-hassa", "alhassa", "hofuf", "al hofuf", "al-hofuf", "الاحساء", "الأحساء", "الهفوف"] },
  { key: "qatif", type: "city", ar: "القطيف", en: "Qatif", aliases: ["q", "qatif", "القطيف"] },
  { key: "jubail", type: "city", ar: "الجبيل", en: "Jubail", aliases: ["jubail", "الجبيل"] },
  { key: "hafr_al_batin", type: "city", ar: "حفر الباطن", en: "Hafar Al Batin", aliases: ["hafr", "hafr al batin", "hafr_al_batin", "حفر الباطن"] },
  { key: "khafji", type: "city", ar: "الخفجي", en: "Khafji", aliases: ["khafji", "الخفجي"] },
  { key: "bqaiq", type: "city", ar: "بقيق", en: "Bqaiq", aliases: ["b", "bqaiq", "buqayq", "buqyq", "بقيق"] },
  { key: "ras_tanura", type: "city", ar: "رأس تنورة", en: "Ras Tanura", aliases: ["rs", "ras", "ras_tanura", "ras tanura", "ras tanurah", "rastanura", "راس تنورة", "رأس تنورة", "رأس تنوره"] },
  { key: "abha", type: "city", ar: "أبها", en: "Abha", aliases: ["abha", "أبها"] },
  { key: "khamis_mushait", type: "city", ar: "خميس مشيط", en: "Khamis Mushait", aliases: ["km", "khamis", "khamis mushait", "khamis_mushait", "خميس مشيط"] },
  { key: "najran", type: "city", ar: "نجران", en: "Najran", aliases: ["najran", "نجران"] },
  { key: "jazan", type: "city", ar: "جازان", en: "Jazan", aliases: ["g", "jazan", "جازان"] },
  { key: "abu_arish", type: "city", ar: "أبو عريش", en: "Abu Arish", aliases: ["abu_arish", "abu arish", "abuarish", "أبو عريش"] },
  { key: "sabya", type: "city", ar: "صبيا", en: "Sabya", aliases: ["sabya", "صبيا"] },
  { key: "bisha", type: "city", ar: "بيشة", en: "Bisha", aliases: ["bisha", "بيشة"] },
  { key: "al_baha", type: "city", ar: "الباحة", en: "Al Baha", aliases: ["baha", "al baha", "al_baha", "الباحة"] },
  { key: "buraidah", type: "city", ar: "بريدة", en: "Buraidah", aliases: ["bur", "br", "buraidah", "buraida", "buraydah", "بريدة"] },
  { key: "unaizah", type: "city", ar: "عنيزة", en: "Unaizah", aliases: ["unaizah", "unaiza", "عنيزة"] },
  { key: "qassim", type: "city", ar: "القصيم", en: "Qassim", aliases: ["qas", "qassim", "القصيم"] },
  { key: "hail", type: "city", ar: "حائل", en: "Hail", aliases: ["hail", "حائل"] },
  { key: "tabuk", type: "city", ar: "تبوك", en: "Tabuk", aliases: ["tabuk", "تبوك"] },
  { key: "sakaka", type: "city", ar: "سكاكا", en: "Sakaka", aliases: ["sakaka", "سكاكا"] },
  { key: "arar", type: "city", ar: "عرعر", en: "Arar", aliases: ["arar", "عرعر"] },
  { key: "qurayyat", type: "city", ar: "القريات", en: "Qurayyat", aliases: ["qurayyat", "القريات"] },
  { key: "east", type: "region", ar: "المنطقة الشرقية", en: "Eastern region", aliases: ["east", "eastern", "الشرقية", "المنطقة الشرقية"] },
  { key: "west", type: "region", ar: "المنطقة الغربية", en: "Western region", aliases: ["west", "western", "الغربية", "المنطقة الغربية"] },
  { key: "south", type: "region", ar: "المنطقة الجنوبية", en: "Southern region", aliases: ["south", "southern", "الجنوبية", "المنطقة الجنوبية"] },
  { key: "central", type: "region", ar: "المنطقة الوسطى", en: "Central region", aliases: ["central", "الوسطى", "المنطقة الوسطى"] },
];

const TECHNICIAN_COVERAGE_LOOKUP = new Map(
  TECHNICIAN_COVERAGE_OPTIONS.flatMap((item) =>
    [item.key, item.ar, item.en, ...(item.aliases || [])]
      .flatMap((alias) => {
        const rawAlias = String(alias || "").trim().toLowerCase();
        const normalizedAlias = normalizeRegionKey(alias);
        return [rawAlias, normalizedAlias];
      })
      .filter(Boolean)
      .map((alias) => [alias, item.key])
  )
);
const TECHNICIAN_COVERAGE_REGION_MEMBERS = {
  east: ["dammam", "khobar", "dhahran", "hofuf", "qatif", "jubail", "hafr_al_batin", "khafji", "bqaiq", "ras_tanura"],
  west: ["jeddah", "makkah", "madinah", "taif", "yanbu", "rabigh", "al_ula"],
  south: ["abha", "khamis_mushait", "najran", "jazan", "abu_arish", "sabya", "bisha", "al_baha"],
  central: ["riyadh", "al_kharj", "buraidah", "unaizah", "qassim", "hail", "tabuk", "sakaka", "arar", "qurayyat"],
};

function normalizeRegionKey(value) {
  return normalizeTechnicianCoverageAlias(String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " "));
}

function normalizeTechnicianCoverageKey(value) {
  const normalized = normalizeRegionKey(value);
  if (!normalized) {
    return "";
  }
  return TECHNICIAN_COVERAGE_LOOKUP.get(normalized) || TECHNICIAN_COVERAGE_LOOKUP.get(String(value || "").trim().toLowerCase()) || normalized;
}

function getTechnicianCoverageByKey(value) {
  const normalized = normalizeTechnicianCoverageKey(value);
  if (!normalized) {
    return null;
  }
  return TECHNICIAN_COVERAGE_OPTIONS.find((item) => item.key === normalized) || null;
}

function doesTechnicianCoverCity(coverageValues = [], cityValue = "") {
  const cityKey = normalizeTechnicianCoverageKey(cityValue);
  if (!cityKey) {
    return true;
  }

  const coverageKeys = Array.isArray(coverageValues) ? coverageValues : [coverageValues];
  const normalizedCoverage = coverageKeys.map((item) => normalizeTechnicianCoverageKey(item)).filter(Boolean);

  return normalizedCoverage.some((key) => {
    if (key === cityKey) {
      return true;
    }

    const option = getTechnicianCoverageByKey(key);
    if (option?.type !== "region") {
      return false;
    }

    return (TECHNICIAN_COVERAGE_REGION_MEMBERS[key] || []).includes(cityKey);
  });
}

const {
  listServiceOrders,
  getTechnicianOrders,
  getTechnicianOrderById,
  updateTechnicianWarehouseReceipt,
  cancelServiceOrder,
  updateServiceOrderStatus,
  updateServiceOrderStatusBatch,
  syncServiceOrdersFromAndroid,
  providerSyncOrders,
  quickUpdateCompactOrderStatus,
  requestServiceOrderClosure,
  submitServiceOrderClosureOtp,
  completeInternalServiceOrder,
  approveServiceOrderClosure,
  listClosureMonitor,
  reconcileServiceOrderClosure,
  updateServiceOrderExtras,
  uploadServiceOrderPhoto,
  viewServiceOrderPhoto,
  uploadTechnicianInstallationPhotos,
  uploadTechnicianOrderPhoto,
  readServiceOrderById,
  readDashboardServiceOrders,
  mapServiceOrderRow,
} =
  createServiceOrdersService({
    json,
    readActiveUser,
    requireRoles,
    requireAdmin,
    // Category filters of the orders list use the dashboard's own membership (2026-12-01 design).
    resolveOperationsCategory: (env, query) => operationsDashboard.resolveCategory(env, query),
    readJson,
    readInternalAreaClusters,
    readServiceOrderReferenceIds,
    readImportedTechnicianAssignment,
    parseJsonArray,
    deriveOrderAssignmentPresentation,
    extractImportReferenceValue,
    resolveInternalAreaCluster,
    resolveOrderRegionFields,
    extractExcelStatusFromNotes,
    normalizeDeliveryType,
    normalizeServiceItems,
    getTechnicianCoverageByKey,
    technicianCoverageRegionMembers: TECHNICIAN_COVERAGE_REGION_MEMBERS,
    readServiceTimeStandards,
    mapTechnician,
    operationsPricing: OPERATIONS_PRICING,
    calculateExtrasTotal,
    calculateServiceItemsTotal,
    parseStoredServiceItems,
    normalizeAuditLogEntries,
    mapOrderStatusLabel,
    calculateElapsedMinutes,
    createNotification,
    notifyUsersByRoles,
    notifyOperationsManagersAboutNewOrder,
    notifyOperationsManagersAboutStatusChange,
    maybeNotifyOperationsManagersAboutReturnOverdue,
    writeAuditLog,
    getDatabase,
    assignPersistedOrderByPolicy,
    resolveImportedTechnicianTarget,
    buildImportedAssignmentAuditEntry,
    readTechnicianExcelCodeLookup,
    readTechnicianAutoAssignmentContext,
    registerAutoAssignedOrderLoad,
    buildTechnicianTaskNotificationBody,
    isSystemOwner: (env, userId) => systemAuthority.isSystemOwner(env, userId),
  });

const operationsDashboard = createOperationsDashboardService({ getDatabase });

const {
  getOperationsDashboard,
  getOperationsSummary,
  getOperationsAnalytics,
  getOperationsReferenceData,
  getOrderIntakeReferenceData,
  getOperationsOrderById,
} = createOperationsReadService({
  json,
  requireRoles,
  readActiveUser,
  getDatabase,
  readDashboardServiceOrders,
  readDashboardSummary: readOperationsSummary,
  readServiceTimeStandards,
  readTechnicians,
  readInternalAreaClusters,
  readServiceOrderById,
  readOrderControlCapabilities: (env, actor, order) =>
    systemAuthority.listOrderCapabilities(env, actor, order),
  readDashboardView: (env, query) => operationsDashboard.readView(env, query),
});

const { executeOrderControlCommand } = createOrderControlService({
  json,
  readJson,
  requireRoles,
  readActiveUser,
  getDatabase,
  systemAuthority,
  readServiceOrderById,
});

const { getTechnicianTeamSummary } = createTechnicianTeamSummaryService({
  json,
  requireRoles,
  getDatabase,
});

const { getTechnicianWorkspaceSummary } = createTechnicianWorkspaceSummaryService({
  json,
  requireRoles,
  getDatabase,
});

const dayCloseNotifications = createDayCloseNotifications({
  getDatabase,
  readActiveUsersByRoles: (...args) => readActiveUsersByRoles(...args),
  createNotification: (...args) => createNotification(...args),
  readPerformanceReport: async (env, operationalDate) => buildDailyPerformanceReport({
    operationalDate,
    performanceInput: await readDailyPerformanceInput(env, operationalDate),
  }),
});

const { getDailyOperationsReport } = createDailyOperationsReportEndpointService({
  json,
  requireRoles,
  readActiveUser,
  readOrdersForDate: readServiceOrdersForReportDate,
  readPerformanceInput: readDailyPerformanceInput,
  readHistory: readDailyHistory,
  readActionItems: async (env, operationalDate) => (
    await getDatabase(env).operations.listEndOfDayActionItems({ onOrBefore: operationalDate })
  ).map(mapActionItem),
  readDayCloses: async (env, range) => {
    const listDayCloses = getDatabase(env).operations?.listDayClosesInRange;
    if (typeof listDayCloses !== "function") throw new Error("Day-close read is not supported by this database adapter");
    return listDayCloses(range);
  },
});

// Weekly and monthly performance (gap 9): saved snapshots only, one bounded range read.
const { getPerformancePeriods } = createPerformancePeriodsEndpointService({
  json,
  requireRoles,
  readPeriodSnapshots: async (env, range) => {
    const read = getDatabase(env).operations?.listPerformancePeriodSnapshots;
    if (typeof read !== "function") {
      const error = new Error("Performance periods are not supported by this database adapter");
      error.status = 503;
      throw error;
    }
    return read(range);
  },
});

const endOfDayActionItems = createEndOfDayActionItemsService({ requireRoles, readJson, json, getDatabase, writeAuditLog });
const closeEndOfDayActionItem = (request, id, env) => endOfDayActionItems.close(request, id, env);

const { getAdminDeviceCatalog, updateAdminDeviceCatalog } = createDeviceCatalogService({
  json, requireRoles, readActiveUser, readJson, getDatabase,
});

const {
  getTechnicianZamilWorkOrder,
  searchTechnicianZamilWorkOrder,
  markTechnicianZamilInstalled,
  verifyTechnicianZamilInstallationOtp,
  getTechnicianRuntimeStatus,
  processTechnicianZamilSyncQueue,
} = createZamilTechnicianService({
  json,
  readJson,
  requireRoles,
  writeAuditLog,
});

async function listEndOfDaySnapshots(request, url, env) {
  const user = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!user) {
    return json({ message: "Admin or operations manager access required" }, 403, request, env);
  }

  const operationalDate = normalizeReportDate(url.searchParams.get("date"));
  if (!operationalDate) {
    return json({ message: "Valid report date is required" }, 400, request, env);
  }

  try {
    const database = getDatabase(env);
    const { results } = await database.operations.listEndOfDaySnapshotRows({
      operationalDate,
      limit: Number(url.searchParams.get("limit") || 20),
    });
    return json({ snapshots: (results || []).map(mapEndOfDaySnapshotRow) }, 200, request, env);
  } catch (error) {
    if (isMissingOperationsSnapshotStorage(error)) {
      return json({ snapshots: [] }, 200, request, env);
    }
    throw error;
  }
}

function readDailyHistory(env, operationalDate) {
  return buildDailyHistory({
    operationalDate,
    listSnapshots: (range) => getDatabase(env).operations.listPerformanceSnapshotsInRange(range),
    readInput: (date) => readDailyPerformanceInput(env, date),
  });
}

async function createEndOfDaySnapshot(request, env, executionContext = null) {
  const user = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!user) {
    return json({ message: "Admin or operations manager access required" }, 403, request, env);
  }

  const body = await readJson(request);
  const operationalDate = normalizeReportDate(body.operationalDate || body.date);
  if (!operationalDate) {
    return json({ message: "Valid report date is required" }, 400, request, env);
  }

  const idempotencyKey = String(request.headers.get("Idempotency-Key") || "").trim();
  const expectedReportFingerprint = String(body.reportFingerprint || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expectedReportFingerprint)
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    return json({ message: "Report fingerprint and UUID Idempotency-Key are required" }, 400, request, env);
  }

  const managementActions = Array.isArray(body.managementActions) ? body.managementActions.slice(0, 250).map((action) => ({
    managerTechnicianId: Number(action?.managerTechnicianId || 0) || null,
    explanation: String(action?.explanation || "").trim().slice(0, 2000),
    correctiveAction: String(action?.correctiveAction || "").trim().slice(0, 2000),
    responsiblePerson: String(action?.responsiblePerson || "").trim().slice(0, 200),
    followUpDate: normalizeReportDate(action?.followUpDate) || null,
  })) : [];

  const orders = await readServiceOrdersForReportDate(env, operationalDate);
  const legacyReport = buildDailyOperationsReport({
    operationalDate,
    orders,
    mode: "end_of_day",
    limit: 100,
    includeOrders: true,
  });
  const performanceInput = await readDailyPerformanceInput(env, operationalDate);
  const performanceReport = await buildEndOfDaySnapshotPerformance({
    env,
    operationalDate,
    performanceInput,
    readHistory: readDailyHistory,
    limit: 100,
    includeOrders: true,
  });
  const report = { ...legacyReport, ...performanceReport };
  const currentFingerprint = await fingerprintDailyReport(report);
  if (currentFingerprint !== expectedReportFingerprint) {
    return json({
      message: "Daily report changed; refresh before closing the day",
      code: "DAILY_REPORT_STALE",
      reportFingerprint: currentFingerprint,
    }, 409, request, env);
  }
  const snapshot = dailyReportToSnapshotStorage({
    report,
    title: String(body.title || "").trim() || `End of day report - ${operationalDate}`,
    user,
  });
  snapshot.reportFingerprint = currentFingerprint;
  snapshot.idempotencyKey = idempotencyKey;
  snapshot.performance = performanceReport;
  snapshot.managementActions = managementActions;
  snapshot.policy = performanceReport.policy;
  snapshot.requestId = String(request.headers.get("x-request-id") || request.headers.get("cf-ray") || "").slice(0, 160);

  try {
    const createSnapshot = getDatabase(env).operations?.createEndOfDayPerformanceSnapshot;
    if (typeof createSnapshot !== "function") {
      return json({ message: "Versioned end-of-day snapshot storage is not migrated yet" }, 503, request, env);
    }
    const row = await createSnapshot(snapshot);
    // General-manager summary on the first close (gap 8). Background only: a failed send is
    // logged inside and never changes this response.
    if (isDayCloseNotificationsEnabled(env)) {
      const summaryTask = dayCloseNotifications.notifyDayClosed(env, operationalDate, { performanceReport })
        .catch((error) => console.error("day_close_summary_on_close_failed", { error: String(error?.message || error || "") }));
      if (executionContext?.waitUntil) executionContext.waitUntil(summaryTask);
    }
    return json({ snapshot: mapEndOfDaySnapshotRow(row) }, 201, request, env);
  } catch (error) {
    if (/idempotency key reused with changed report/i.test(String(error?.message || error || ""))) {
      return json({ message: "Idempotency-Key was already used for a different report", code: "IDEMPOTENCY_CONFLICT" }, 409, request, env);
    }
    if (isMissingOperationsSnapshotStorage(error)) {
      return json({ message: "End-of-day snapshot storage is not migrated yet" }, 503, request, env);
    }
    throw error;
  }
}

async function readDailyPerformanceInput(env, operationalDate) {
  const database = getDatabase(env);
  if (database.provider !== "d1" && typeof database.operations?.readDailyManagerPerformanceInput === "function") {
    return database.operations.readDailyManagerPerformanceInput({ operationalDate, limit: 5000 });
  }
  const orders = await readServiceOrdersForReportDate(env, operationalDate);
  return {
    operationalDate,
    candidateCount: orders.length,
    ownershipMode: "legacy_selected_date",
    orders,
    history: [],
  };
}

async function readServiceOrdersForReportDate(env, operationalDate) {
  const database = getDatabase(env);
  if (database.provider !== "d1" && typeof database.operations?.listServiceOrderRowsForApi === "function") {
    const areaClusters = await readInternalAreaClusters(env);
    const orders = [];
    const pageSize = 500;
    let hasMore = false;
    for (let offset = 0; offset < 5000; offset += pageSize) {
      const page = await database.operations.listServiceOrderRowsForApi({
        filters: {
          dateFrom: operationalDate,
          dateTo: operationalDate,
        },
        sort: {
          by: "scheduledDate",
          direction: "asc",
        },
        pagination: {
          pageSize,
          offset,
        },
        includeTotal: false,
      });
      const rows = Array.isArray(page?.results) ? page.results : [];
      orders.push(...rows.map((row) => mapServiceOrderRow(row, areaClusters, [])));
      hasMore = Boolean(page?.hasMore && rows.length >= pageSize);
      if (!hasMore) {
        break;
      }
    }
    if (hasMore) {
      const error = new Error("Daily report exceeds the supported 5000-order limit");
      error.status = 503;
      error.code = "DAILY_REPORT_ORDER_LIMIT_EXCEEDED";
      throw error;
    }
    return orders;
  }

  return (await readDashboardServiceOrders(env)).filter((order) => String(order.taskDate || "").slice(0, 10) === operationalDate);
}

function normalizeReportDate(value) {
  const text = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function parseSnapshotJson(value, fallback) {
  if (value && typeof value === "object") return value;
  try {
    const parsed = JSON.parse(String(value || ""));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function mapEndOfDaySnapshotRow(row = {}) {
  return {
    id: row.id,
    operationalDate: row.operational_date,
    title: row.title || "",
    summary: parseSnapshotJson(row.summary_json, {}),
    technicianRows: parseSnapshotJson(row.technician_rows_json, []),
    cityRows: parseSnapshotJson(row.city_rows_json, []),
    statusRows: parseSnapshotJson(row.status_rows_json, []),
    attentionOrders: parseSnapshotJson(row.attention_orders_json, []),
    orders: parseSnapshotJson(row.orders_json, []),
    reportVersion: Number(row.report_version || 1),
    reportFingerprint: row.report_fingerprint || "",
    idempotencyKey: row.idempotency_key || "",
    performance: parseSnapshotJson(row.performance_json, {}),
    managementActions: parseSnapshotJson(row.management_actions_json, []),
    policy: parseSnapshotJson(row.policy_json, {}),
    requestId: row.request_id || "",
    createdByUserId: row.created_by_user_id,
    createdByRole: row.created_by_role || "",
    createdByEmail: row.created_by_email || "",
    createdAt: row.created_at,
  };
}

function isMissingOperationsSnapshotStorage(error) {
  const message = String(error?.message || error || "");
  // A permission error names the table too; it is a misconfiguration, never "not migrated yet".
  if (/permission denied/i.test(message)) return false;
  return /operations_day_snapshots|no such table|relation .* does not exist|could not find the table|schema cache/i.test(message);
}

async function getServiceTimeStandards(request, env) {
  const user = await requireRoles(request, env, ["admin", "customer_service", "operations_manager"]);
  if (!user) {
    return json({ message: "Unauthorized" }, 401, request, env);
  }

  const timeStandards = await readServiceTimeStandards(env);
  return json({ timeStandards }, 200, request, env);
}

async function getInternalAreaClusters(request, env) {
  const user = await requireRoles(request, env, ["admin", "customer_service", "operations_manager"]);
  if (!user) {
    return json({ message: "Unauthorized" }, 401, request, env);
  }

  const areaClusters = await readInternalAreaClusters(env);
  return json({ areaClusters }, 200, request, env);
}

async function updateServiceTimeStandards(request, env) {
  const admin = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const [body, before] = await Promise.all([
    readJson(request),
    readServiceTimeStandards(env),
  ]);
  const standards = normalizeServiceTimeStandards(body.standards);
  if (!standards.length) {
    return json({ message: "At least one time standard is required" }, 400, request, env);
  }

  for (const standard of standards) {
    await env.DB.prepare(
      `INSERT INTO service_time_standards (standard_key, label, ar_label, duration_minutes, sort_order)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(standard_key) DO UPDATE SET
         label = excluded.label,
         ar_label = excluded.ar_label,
         duration_minutes = excluded.duration_minutes,
         sort_order = excluded.sort_order`
    )
      .bind(
        standard.standardKey,
        standard.label,
        standard.arLabel,
        standard.durationMinutes,
        standard.sortOrder
      )
      .run();
  }

  const timeStandards = await readServiceTimeStandards(env);
  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.SETTINGS_UPDATED,
    actor: admin,
    action: "service_time_standards_updated",
    targetType: "operations_settings",
    targetId: "service_time_standards",
    targetLabel: "Service time standards",
    before,
    after: timeStandards,
  });
  return json({ timeStandards }, 200, request, env);
}

async function updateInternalAreaClusters(request, env) {
  const admin = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!admin) {
    return json({ message: "Admin access required" }, 403, request, env);
  }

  const [body, before] = await Promise.all([
    readJson(request),
    readInternalAreaClusters(env),
  ]);
  const clusters = normalizeInternalAreaClusters(body.clusters);
  if (!clusters.length) {
    return json({ message: "At least one internal area mapping is required" }, 400, request, env);
  }

  await env.DB.prepare("DELETE FROM internal_area_clusters").run();

  for (const cluster of clusters) {
    await env.DB.prepare(
      `INSERT INTO internal_area_clusters (city, district, area_key, label, ar_label, sort_order, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
    )
      .bind(cluster.city, cluster.district, cluster.areaKey, cluster.label, cluster.arLabel, cluster.sortOrder)
      .run();
  }

  const areaClusters = await readInternalAreaClusters(env);
  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.SETTINGS_UPDATED,
    actor: admin,
    action: "internal_area_clusters_updated",
    targetType: "operations_settings",
    targetId: "internal_area_clusters",
    targetLabel: "Internal area clusters",
    before,
    after: areaClusters,
  });
  return json({ areaClusters }, 200, request, env);
}

function customerPaidSourceRefused(request, env) {
  return json({ code: "CPO_SOURCE_RESERVED", message: CPO_ERRORS.CPO_SOURCE_RESERVED.message }, 422, request, env);
}

async function createServiceOrder(request, env) {
  const actor = await requireRoles(request, env, ["admin", "customer_service"]);
  if (!actor) {
    return json({ message: "Admin or customer service access required" }, 403, request, env);
  }

  const body = await readJson(request);
  const normalizedActorRole = normalizeServerRole(actor.role);
  if (
    normalizedActorRole === "customer_service" &&
    [body?.technicianId, body?.technician_id].some((value) => value !== undefined && value !== null && String(value).trim() !== "")
  ) {
    return json({ message: "Customer service orders must be assigned by operations" }, 422, request, env);
  }
  if (setsCustomerPaidSource(body)) return customerPaidSourceRefused(request, env);
  const normalized = normalizeManualInstallationServiceOrderInput(body || {});

  if (normalized.error) {
    return json({ message: normalized.error }, 400, request, env);
  }
  if (normalizedActorRole === "customer_service") normalized.technicianId = null;
  normalized.closurePolicy = "internal_direct";

  const database = getDatabase(env);
  if (normalized.deviceTypeCodes?.length && database.referenceCatalogs?.listActive) {
    const catalogs = await database.referenceCatalogs.listActive();
    const activeCodes = new Set((catalogs.deviceTypes || []).map((item) => item.code));
    if (normalized.deviceTypeCodes.some((code) => !activeCodes.has(code))) {
      return json({ message: "One or more selected device types are inactive or unknown" }, 422, request, env);
    }
  }
  if (database.provider !== "d1" && typeof database.operations.createOrder === "function") {
    try {
      const created = await database.operations.createOrder(normalized, {
        id: actor.sub,
        role: normalizeServerRole(actor.role),
      });
      if (created.conflict) {
        return json({ message: "An order with this reference already exists" }, 409, request, env);
      }
      if (!created.order) {
        return json({ message: "Failed to create manual order" }, 500, request, env);
      }
      try {
        await notifyOperationsManagersAboutNewOrder(env, normalized, created.order.id);
      } catch (notificationError) {
        console.warn("Operations notification failed after manual order creation", {
          orderId: Number(created.order.id || 0),
          message: notificationError?.message || String(notificationError),
        });
      }
      const areaClusters = await readInternalAreaClusters(env);
      return json(
        {
          message: "Manual order created successfully",
          order: mapServiceOrderRow(created.order, areaClusters, []),
          assignmentStatus: normalized.technicianId ? "assigned" : "awaiting_operations_assignment",
        },
        201,
        request,
        env
      );
    } catch (error) {
      return json({ message: "Unable to create order", error: error?.message || "Unknown error" }, 500, request, env);
    }
  }

  const registry = await readServiceOrderReferenceRegistry(env, null, {
    includeArchived: true,
    sources: [normalized],
  });
  const conflict = findDuplicateOrderReference(registry, normalized);
  if (conflict) {
    return json({ message: buildDuplicateOrderMessage(conflict) }, 409, request, env);
  }

  const actorRole = normalizedActorRole === "admin" ? "admin" : "customer_service";
  const orderId = await insertServiceOrderRecord(env, normalized, Number(actor.sub), {
    actor: actorRole,
    message:
      actorRole === "admin"
        ? `تم إنشاء الطلب ${normalized.requestNumber} يدويًا بنفس جدول Excel بواسطة الإدارة.`
        : `تم إنشاء الطلب ${normalized.requestNumber} يدويًا بنفس جدول Excel بواسطة خدمة العملاء.`,
  });

  if (!orderId) {
    return json({ message: "Failed to create manual order" }, 500, request, env);
  }

  await notifyOperationsManagersAboutNewOrder(env, normalized, orderId);
  await notifyUsersAboutTechnicianAssignmentReview(env, normalized, orderId);
  const order = await readServiceOrderById(env, orderId);
  return json(
    {
      message: "Manual order created successfully",
      order,
      assignmentStatus: normalized.technicianId ? "assigned" : "awaiting_operations_assignment",
    },
    201,
    request,
    env
  );
}

async function getCustomerServiceCustomerFile(request, url, env) {
  const actor = await requireRoles(request, env, ["admin", "customer_service", "operations_manager"]);
  if (!actor) {
    return json({ message: "Customer service access required" }, 403, request, env);
  }

  const rawQuery = String(url.searchParams.get("q") || url.searchParams.get("query") || url.searchParams.get("phone") || "").trim();
  const phone = normalizeSaudiPhoneNumber(rawQuery);
  if (!rawQuery) {
    return json({ message: "Search value is required" }, 400, request, env);
  }

  if (shouldUseSupabaseRest(env)) {
    const database = getDatabase(env);
    const payload = await buildCustomerFile({
      query: rawQuery,
      findOrdersByQuery: (value) => readCustomerServiceOrdersByQueryFromSupabase(env, value),
      findOrdersByPhone: (value) => readCustomerServiceOrdersByPhoneFromSupabase(env, value),
      findComplaintsByPhone: (value) => database.complaints
        ? createComplaintsService({ store: database.complaints }).list({ phone: value, limit: 25 })
        : readCustomerServiceComplaintsFromSupabase(env, { phone: value, limit: 25 }),
    });
    return json(payload, 200, request, env);
  }

  const orders = await readDashboardServiceOrders(env);
  const linkedOrders = (orders || [])
    .filter((order) => customerServiceOrderMatchesQuery(order, rawQuery))
    .sort((left, right) => String(right.updatedAt || right.createdAt || "").localeCompare(String(left.updatedAt || left.createdAt || "")));
  const seed = linkedOrders[0] || null;
  const resolvedPhone = normalizeSaudiPhoneNumber(seed?.phone || seed?.whatsappPhone || seed?.secondaryPhone || phone);
  const linkedComplaints = linkedOrders
    .map((order) => mapComplaintOrderForCustomerService(order))
    .filter(Boolean);

  return json(
    {
      phone: resolvedPhone || phone,
      query: rawQuery,
      exists: linkedOrders.length > 0,
      profile: seed
        ? {
            customerName: seed.customerName || "",
            city: seed.city || "",
            district: seed.district || "",
            addressText: seed.addressText || seed.address || "",
            email: seed.email || "",
          }
        : null,
      orders: linkedOrders.slice(0, 25),
      complaints: linkedComplaints.slice(0, 25),
      openComplaints: linkedComplaints.filter((complaint) => complaint.complaintStage !== "closed" && complaint.complaintStatus !== "closed").length,
      totalOrders: linkedOrders.length,
      totalComplaints: linkedComplaints.length,
    },
    200,
    request,
    env
  );
}

async function getCustomerServiceComplaints(request, env) {
  const actor = await requireRoles(request, env, ["admin", "customer_service", "operations_manager"]);
  if (!actor) {
    return json({ message: "Customer service access required" }, 403, request, env);
  }

  if (shouldUseSupabaseRest(env)) {
    const database = getDatabase(env);
    const complaints = database.complaints
      ? await createComplaintsService({ store: database.complaints }).list({ limit: 250 })
      : await readCustomerServiceComplaintsFromSupabase(env, { limit: 250 });
    return json({ data: complaints, complaints }, 200, request, env);
  }

  const orders = await readDashboardServiceOrders(env);
  const complaints = (orders || [])
    .map((order) => mapComplaintOrderForCustomerService(order))
    .filter(Boolean)
    .sort((left, right) => String(right.updatedAt || right.createdAt || "").localeCompare(String(left.updatedAt || left.createdAt || "")))
    .slice(0, 250);

  return json({ data: complaints, complaints }, 200, request, env);
}

async function readCustomerServiceOrdersByPhoneFromSupabase(env, phone) {
  const candidates = customerPhoneCandidates(phone);
  if (!candidates.length) return [];
  const rows = await supabaseRestRows(env, "service_orders", {
    select: "*",
    or: `(${["phone", "secondary_phone", "whatsapp_phone"]
      .flatMap((column) => candidates.map((candidate) => `${column}.eq.${candidate}`))
      .join(",")})`,
    order: "updated_at.desc.nullslast,created_at.desc",
    limit: "25",
  });
  return rows.map(mapSupabaseServiceOrderRowForCustomerService);
}

async function readCustomerServiceOrdersByQueryFromSupabase(env, query) {
  const text = String(query || "").trim();
  if (!text) {
    return [];
  }
  const search = buildCustomerOrderSearch(text);
  const rows = await supabaseRestRows(env, "service_orders", {
    select: "*",
    or: search.or,
    order: "updated_at.desc.nullslast,created_at.desc",
    limit: "25",
  });
  return rows.map(mapSupabaseServiceOrderRowForCustomerService);
}

function customerServiceOrderMatchesQuery(order = {}, query = "") {
  const text = String(query || "").trim().toLowerCase();
  if (!text) return false;
  const referenceMatch = [
    order.requestNumber,
    order.soId,
    order.woId,
    order.externalOrderId,
    order.externalWorkOrderId,
    order.customerName,
    order.notes,
  ]
    .map((value) => String(value || "").toLowerCase())
    .some((value) => value.includes(text));
  if (referenceMatch) return true;
  const candidates = new Set(customerPhoneCandidates(query));
  return candidates.size > 0 && [order.phone, order.secondaryPhone, order.whatsappPhone, order.customerPhone]
    .some((value) => customerPhoneCandidates(value).some((candidate) => candidates.has(candidate)));
}

async function readCustomerServiceComplaintsFromSupabase(env, { phone = "", limit = 250 } = {}) {
  const params = {
    select: "*",
    source: "eq.complaint",
    order: "updated_at.desc.nullslast,created_at.desc",
    limit: String(Math.max(1, Math.min(250, Number(limit) || 250))),
  };
  if (phone) {
    const candidates = customerPhoneCandidates(phone);
    if (candidates.length) params.or = `(${candidates.map((candidate) => `phone.eq.${candidate}`).join(",")})`;
  }
  const rows = await supabaseRestRows(env, "service_orders", params);
  return rows
    .map((row) => mapComplaintOrderForCustomerService(mapSupabaseServiceOrderRowForCustomerService(row)))
    .filter(Boolean);
}

function mapSupabaseServiceOrderRowForCustomerService(row = {}) {
  let serviceItems = [];
  try {
    serviceItems = Array.isArray(row.service_items_json)
      ? row.service_items_json
      : JSON.parse(row.service_items_json || "[]");
  } catch {
    serviceItems = [];
  }
  return {
    id: row.id,
    numericId: row.id,
    requestNumber: row.request_number || row.order_number || row.id_ref || "",
    customerName: row.customer_name || "",
    phone: row.phone || "",
    secondaryPhone: row.secondary_phone || "",
    whatsappPhone: row.whatsapp_phone || row.phone || "",
    email: row.email || "",
    city: row.city || "",
    district: row.district || "",
    address: row.address || "",
    addressText: row.address_text || row.address || "",
    sourceChannel: row.source || "",
    source: row.source || "",
    soId: row.external_order_id || row.request_number || "",
    woId: row.external_work_order_id || "",
    externalOrderId: row.external_order_id || "",
    externalWorkOrderId: row.external_work_order_id || "",
    serviceSummary: row.work_type || "",
    workType: row.work_type || "",
    notes: row.notes || "",
    status: row.status || "",
    acType: row.ac_type || "",
    acCount: Math.max(0, Number(row.ac_count) || 0),
    acDetails: serviceItems,
    technicianId: row.technician_id ? String(row.technician_id) : "",
    technicianName: row.technician_name || "",
    preferredDate: row.preferred_date || "",
    scheduledDate: row.scheduled_date || "",
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || "",
    complaintCategory: row.complaint_category || "",
    complaintDetails: row.complaint_details || "",
    complaintStatus: row.complaint_status || "",
    complaintStage: row.complaint_stage || "",
  };
}

function mapComplaintOrderForCustomerService(order = {}) {
  const source = String(order.sourceChannel || order.source || "").toLowerCase();
  const notes = String(order.notes || "").trim();
  const category = cleanString(order.complaintCategory || readLabeledNoteValue(notes, "Complaint category") || readLabeledNoteValue(notes, "Complaint type") || "", 120);
  const summary = String(order.serviceSummary || order.workType || notes || "").toLowerCase();
  const isComplaint = source === "complaint" || category || summary.includes("complaint") || summary.includes("شكوى");
  if (!isComplaint) {
    return null;
  }

  const details = cleanString(
    order.complaintDetails ||
      readLabeledNoteValue(notes, "Complaint details") ||
      readComplaintDetailsFromNotes(notes) ||
      order.details ||
      "",
    4000
  );
  const complaintStatus = normalizeComplaintStatus(order.complaintStatus || readLabeledNoteValue(notes, "Complaint status") || order.status || "open");
  const complaintStage = normalizeComplaintStage(order.complaintStage || readLabeledNoteValue(notes, "Complaint stage") || "customer_service");
  return {
    id: order.id,
    numericId: order.numericId || Number(String(order.id || "").replace(/\D/g, "")) || null,
    requestNumber: order.requestNumber,
    customerName: order.customerName,
    phone: order.phone,
    customerPhone: order.phone,
    city: order.city,
    addressText: order.addressText || order.address || "",
    category: category || "Complaint",
    details,
    status: complaintStatus,
    complaintStatus,
    complaintStage,
    stage: complaintStage,
    linkedOrderId: readLabeledNoteValue(notes, "Linked order id"),
    linkedOrderReference: readLabeledNoteValue(notes, "Linked order reference"),
    assignedTechnicianId: order.technicianId || "",
    assignedTechnicianName: order.technicianName || "",
    technicianName: order.technicianName || "",
    createdAt: order.createdAt || order.preferredDate || "",
    updatedAt: order.updatedAt || "",
    order,
  };
}

async function createCustomerServiceComplaint(request, env) {
  const actor = await requireRoles(request, env, ["admin", "customer_service"]);
  if (!actor) {
    return json({ message: "Customer service access required" }, 403, request, env);
  }

  const body = await readJson(request);
  const normalized = normalizeCustomerServiceComplaintInput(body || {});
  if (normalized.error) {
    return json({ message: normalized.error }, 400, request, env);
  }

  const database = getDatabase(env);
  if (database.complaints) {
    try {
      const service = createComplaintsService({ store: database.complaints });
      const result = await service.create({
        caseData: normalized.complaintCase,
        actor: { id: actor.sub, role: normalizeServerRole(actor.role) },
      });
      if (result?.outcome === "conflict") {
        return json({ message: "A complaint with this reference already exists" }, 409, request, env);
      }
      if (result?.outcome !== "created" || !result.complaint) {
        return json({ message: "Failed to create complaint" }, 500, request, env);
      }
      return json({
        message: "Complaint created successfully",
        complaint: result.complaint,
        order: result.complaint,
      }, 201, request, env);
    } catch (error) {
      const complaintError = String(error?.message || "");
      if (complaintError.toLowerCase().includes("linked service order was not found")) {
        return json({ message: "The linked order no longer exists; refresh the customer file" }, 409, request, env);
      }
      if (complaintError.toLowerCase().includes("linked service order belongs to a different customer")) {
        return json({ message: "The linked order belongs to a different customer" }, 409, request, env);
      }
      return json({ message: "Unable to create complaint", error: error?.message || "Unknown error" }, 500, request, env);
    }
  }
  if (database.provider !== "d1" && typeof database.operations.createOrder === "function") {
    try {
      const created = await database.operations.createOrder(normalized, {
        id: actor.sub,
        role: normalizeServerRole(actor.role),
      });
      if (created.conflict) {
        return json({ message: "A complaint with this reference already exists" }, 409, request, env);
      }
      if (!created.order) {
        return json({ message: "Failed to create complaint" }, 500, request, env);
      }
      const areaClusters = await readInternalAreaClusters(env);
      return json(
        {
          message: "Complaint created successfully",
          complaint: mapServiceOrderRow(created.order, areaClusters, []),
          order: mapServiceOrderRow(created.order, areaClusters, []),
        },
        201,
        request,
        env
      );
    } catch (error) {
      return json({ message: "Unable to create complaint", error: error?.message || "Unknown error" }, 500, request, env);
    }
  }

  const orderId = await insertServiceOrderRecord(env, normalized, Number(actor.sub), {
    actor: normalizeServerRole(actor.role) === "admin" ? "admin" : "customer_service",
    message: `تم إنشاء شكوى للعميل ${normalized.customerName} وربطها بالجوال ${normalized.phone}.`,
  });

  if (!orderId) {
    return json({ message: "Failed to create complaint" }, 500, request, env);
  }

  await notifyOperationsManagersAboutNewOrder(env, normalized, orderId);
  const order = await readServiceOrderById(env, orderId);
  return json(
    {
      message: "Complaint created successfully",
      complaint: order,
      order,
    },
    201,
    request,
    env
  );
}

async function updateCustomerServiceComplaint(request, complaintId, env) {
  const actor = await requireRoles(request, env, ["admin", "customer_service", "operations_manager"]);
  if (!actor) {
    return json({ message: "Customer service access required" }, 403, request, env);
  }
  const legacyRequest = request.clone();
  const body = await readJson(request);
  const allowedKeys = new Set(["complaintStatus", "complaintStage", "version", "note"]);
  if (Object.keys(body || {}).some((key) => !allowedKeys.has(key))) {
    return json({ message: "Only complaint workflow fields can be updated" }, 400, request, env);
  }
  const database = getDatabase(env);
  if (!database.complaints) {
    return updateServiceOrder(legacyRequest, complaintId, env);
  }
  try {
    const result = await createComplaintsService({ store: database.complaints }).transition({
      complaintId,
      expectedVersion: body.version,
      status: normalizeComplaintStatus(body.complaintStatus),
      stage: normalizeComplaintStage(body.complaintStage),
      note: body.note,
      actor: { id: actor.sub, role: normalizeServerRole(actor.role) },
    });
    if (result?.outcome === "not_found") return json({ message: "Complaint not found" }, 404, request, env);
    if (result?.outcome === "conflict") {
      return json({ message: "Complaint changed concurrently; refresh and retry", currentVersion: result.currentVersion }, 409, request, env);
    }
    if (result?.outcome === "invalid_transition") {
      return json({ message: "Complaint workflow transition is not allowed" }, 409, request, env);
    }
    if (result?.outcome !== "updated" || !result.complaint) {
      return json({ message: "Unable to update complaint" }, 500, request, env);
    }
    return json({ complaint: result.complaint, order: result.complaint }, 200, request, env);
  } catch (error) {
    const message = error?.message || "Unable to update complaint";
    return json({ message }, error?.code === "42501" ? 403 : error?.code === "22023" || /required/i.test(message) ? 400 : 500, request, env);
  }
}

async function assignComplaintManager(request, complaintId, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!actor) {
    return json({ message: "Operations manager access required" }, 403, request, env);
  }
  const body = await readJson(request);
  const allowedKeys = new Set(["managerTechnicianId", "version", "note"]);
  if (Object.keys(body || {}).some((key) => !allowedKeys.has(key))) {
    return json({ message: "Only manager assignment fields can be updated" }, 400, request, env);
  }
  const database = getDatabase(env);
  if (!database.complaints?.assignManager) {
    return json({ message: "Complaint manager assignment is unavailable" }, 503, request, env);
  }
  try {
    const result = await createComplaintsService({ store: database.complaints }).assignManager({
      complaintId,
      expectedVersion: body.version,
      managerTechnicianId: body.managerTechnicianId,
      note: body.note,
      actor: { id: actor.sub, role: normalizeServerRole(actor.role) },
    });
    if (result?.outcome === "not_found") return json({ message: "Complaint not found" }, 404, request, env);
    if (result?.outcome === "manager_not_found" || result?.outcome === "invalid_manager") {
      return json({ message: "The selected technician is not an active regional manager" }, 422, request, env);
    }
    if (result?.outcome === "conflict") {
      return json({ message: "Complaint changed concurrently; refresh and retry", currentVersion: result.currentVersion }, 409, request, env);
    }
    if (result?.outcome === "invalid_state") {
      return json({ message: "Complaint cannot be assigned from its current workflow state" }, 409, request, env);
    }
    if (result?.outcome !== "updated" || !result.complaint) {
      return json({ message: "Unable to assign complaint" }, 500, request, env);
    }
    return json({ complaint: result.complaint }, 200, request, env);
  } catch (error) {
    const message = error?.message || "Unable to assign complaint";
    return json({ message }, /required|valid complaint/i.test(message) ? 400 : 500, request, env);
  }
}

async function getTechnicianComplaints(request, env) {
  const actor = await requireRoles(request, env, ["technician"]);
  if (!actor) {
    return json({ message: "Regional technician manager access required" }, 403, request, env);
  }
  const manager = await readTechnicianByUserId(env, Number(actor.sub || 0));
  const isTopLevelManager = Boolean(
    manager
      && String(manager.team_role || "manager") === "manager"
      && !manager.manager_technician_id
  );
  if (!isTopLevelManager) {
    return json({ message: "Regional technician manager access required" }, 403, request, env);
  }
  const complaintStore = getDatabase(env).complaints;
  // The store exposes listCases (with a manager filter); listManagerQueue lives on the service.
  if (typeof complaintStore?.listCases !== "function") {
    return json({ message: "Regional complaint queue is unavailable" }, 503, request, env);
  }
  const complaints = await createComplaintsService({ store: complaintStore }).listManagerQueue({
    managerTechnicianId: Number(manager.id),
    limit: 100,
  });
  return json({ complaints }, 200, request, env);
}
function resolveImportActorRole(actor = {}) {
  const normalizedActorRole = normalizeServerRole(actor.role);
  return normalizedActorRole === "admin"
    ? "admin"
    : normalizedActorRole === "operations_manager"
      ? "operations_manager"
      : normalizedActorRole === "excel_uploader"
        ? "excel_uploader"
      : "customer_service";
}

function buildImportJobId() {
  if (typeof crypto?.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return base64UrlEncode(`${Date.now()}-${Math.random()}-${Math.random()}`);
}

function buildImportPreviewId() {
  if (typeof crypto?.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return base64UrlEncode(`preview-${Date.now()}-${Math.random()}-${Math.random()}`);
}

function normalizeExcelImportSourceInput(input = {}) {
  const rawSource = String(input.sourceChannel || input.importSource || input.source || "").trim();
  const providerId = String(input.providerId || "").trim();
  if (!rawSource) {
    return { error: "Order source is required before importing Excel orders." };
  }
  if (rawSource.toLowerCase().startsWith("other_company:") && !rawSource.split(":").slice(1).join(":").trim()) {
    return { error: "Other company name is required before importing Excel orders." };
  }
  return {
    sourceChannel: rawSource,
    importSource: String(input.importSource || rawSource).trim() || rawSource,
    providerId: providerId || (rawSource.toLowerCase().startsWith("other_company:") ? "other_company" : rawSource),
  };
}

function applyExcelImportSource(order = {}, source = {}) {
  return {
    ...order,
    sourceChannel: source.sourceChannel,
    source: source.sourceChannel,
    importSource: source.importSource,
    providerId: source.providerId,
  };
}

function mapImportJobRow(row = {}) {
  return {
    id: String(row.id || ""),
    fileName: String(row.file_name || "Excel"),
    status: String(row.status || "pending"),
    totalRows: Number(row.total_rows || 0),
    processedRows: Number(row.processed_rows || 0),
    importedCount: Number(row.imported_count || 0),
    createdCount: Number(row.created_count || 0),
    updatedCount: Number(row.updated_count || 0),
    archivedCount: Number(row.archived_count || 0),
    restoredCount: Number(row.restored_count || 0),
    unchangedCount: Number(row.unchanged_count || 0),
    skippedCount: Number(row.skipped_count || 0),
    skippedOrders: parseJsonArray(row.skipped_orders_json),
    lastError: String(row.last_error || "").trim(),
    createdByUserId: row.created_by_user_id ? Number(row.created_by_user_id) : null,
    createdByRole: String(row.created_by_role || ""),
    startedAt: String(row.started_at || ""),
    completedAt: String(row.completed_at || ""),
    createdAt: String(row.created_at || ""),
    updatedAt: String(row.updated_at || ""),
  };
}

async function readImportJobById(env, jobId) {
  const row = await getDatabase(env).imports.getJobById(jobId);
  return row ? mapImportJobRow(row) : null;
}

async function readLatestActiveZamilImportJob(env) {
  const row = await getDatabase(env).imports.getLatestActiveZamilJob();
  return row ? mapImportJobRow(row) : null;
}

async function readImportPreviewById(env, previewId) {
  const row = await getDatabase(env).imports.getPreviewById(previewId);
  if (!row) {
    return null;
  }

  return {
    id: String(row.id || ""),
    fileName: String(row.file_name || "Excel"),
    orders: await parseStoredJsonArray(row.orders_json),
    createdByUserId: row.created_by_user_id ? Number(row.created_by_user_id) : null,
    createdByRole: String(row.created_by_role || ""),
  };
}

async function enqueueImportJobIfSupported(env, jobId) {
  const queue = env?.IMPORT_JOBS_QUEUE;
  if (!queue || typeof queue.send !== "function") {
    return false;
  }

  await queue.send({
    jobId: String(jobId || "").trim(),
    queuedAt: new Date().toISOString(),
  });
  return true;
}

async function processImportJobStep(env, jobId, actor = null) {
  const imports = getDatabase(env).imports;
  const row = await imports.getJobById(jobId);
  if (!row) {
    throw new Error("Import job not found");
  }

  const currentJob = mapImportJobRow(row);
  if (["completed", "failed"].includes(currentJob.status)) {
    return { job: currentJob, progressed: false };
  }

  const claimToken = new Date().toISOString();
  const claim = await imports.claimChunk({
    jobId,
    staleBefore: new Date(Date.now() - IMPORT_CHUNK_CLAIM_TTL_MS).toISOString(),
    claimToken,
  });
  if (claim.outcome === "not_found") throw new Error("Import job not found");
  if (claim.outcome === "terminal" || claim.outcome === "busy") {
    return { job: mapImportJobRow(claim.job || row), progressed: false };
  }
  if (claim.outcome === "completed") {
    const job = mapImportJobRow(claim.job || row);
    await tryLogExcelImportAudit(env, null, {
      actor: actor || { role: row.created_by_role, sub: row.created_by_user_id },
      job,
      action: AUDIT_ACTIONS.EXCEL_IMPORT_COMPLETED,
    });
    return { job, progressed: false };
  }
  if (claim.outcome !== "claimed" || !claim.chunk) {
    throw new Error(`Unexpected import chunk claim outcome: ${String(claim.outcome || "empty")}`);
  }

  const nextChunkRow = claim.chunk;
  const claimedJobRow = claim.job || row;
  const nextChunk = parseJsonArray(nextChunkRow.orders_json);
  const createdByActor = actor || {
    role: String(claimedJobRow.created_by_role || "customer_service"),
    sub: Number(claimedJobRow.created_by_user_id || 0),
  };
  const stepRowLimit = getDatabase(env).provider === "supabase"
    ? resolveSupabaseImportStepRowLimit(env)
    : nextChunk.length;
  const batchOrders = nextChunk.slice(0, stepRowLimit);
  const remainingOrders = nextChunk.slice(batchOrders.length);

  if (!batchOrders.length) {
    const completion = await imports.completeChunk({
      jobId, chunkIndex: nextChunkRow.chunk_index, claimToken, processedCount: 0, remainingOrders: [], report: {},
    });
    return {
      job: completion.job ? mapImportJobRow(completion.job) : await readImportJobById(env, jobId),
      progressed: completion.outcome !== "claim_lost",
    };
  }

  try {
    const report = await processImportedServiceOrders(env, batchOrders, createdByActor, {
      fileName: claimedJobRow.file_name,
      jobId: String(jobId),
      chunkIndex: Number(nextChunkRow.chunk_index),
      notify: false,
    });
    const completion = await imports.completeChunk({
      jobId,
      chunkIndex: nextChunkRow.chunk_index,
      claimToken,
      processedCount: batchOrders.length,
      remainingOrders,
      report,
    });
    if (completion.outcome === "claim_lost") {
      return { job: await readImportJobById(env, jobId), progressed: false };
    }
    const nextJob = mapImportJobRow(completion.job);
    if (nextJob.status === "completed") {
      if (getDatabase(env).provider === "d1") await notifyImportSummary(env, nextJob, createdByActor);
      await tryLogExcelImportAudit(env, null, {
        actor: createdByActor,
        job: nextJob,
        action: AUDIT_ACTIONS.EXCEL_IMPORT_COMPLETED,
      });
    }

    return { job: nextJob, progressed: true };
  } catch (error) {
    const message = String(error?.message || error || "Import job failed").trim() || "Import job failed";
    console.error("Import job chunk failed", {
      jobId: String(jobId),
      chunkIndex: Number(nextChunkRow.chunk_index || 0),
      rowCount: Number(batchOrders.length || 0),
      message,
      stack: error?.stack || null,
    });
    const failure = await imports.failChunk({
      jobId,
      chunkIndex: nextChunkRow.chunk_index,
      claimToken,
      error: message,
      maxAttempts: MAX_IMPORT_CHUNK_ATTEMPTS,
    });
    const attempts = Number(failure.attempts || nextChunkRow.attempt_count || 1);
    const failedJob = failure.job ? mapImportJobRow(failure.job) : await readImportJobById(env, jobId);
    if (failure.outcome === "failed") {
      await tryLogExcelImportAudit(env, null, {
        actor: createdByActor,
        job: failedJob,
        action: AUDIT_ACTIONS.EXCEL_IMPORT_FAILED,
        metadata: { error: message, chunkIndex: Number(nextChunkRow.chunk_index), attempts },
      });
      throw error;
    }
    return { job: failedJob, progressed: false };
  }
}

async function processImportJobInBackground(env, jobId) {
  const step = await processImportJobStep(env, jobId);
  return step.job || (await readImportJobById(env, jobId));
}

async function processImportedServiceOrders(env, rawOrders = [], actor = {}, options = {}) {
  const sourceFileName = String(options.fileName || "Excel").trim() || "Excel";
  const notify = options.notify !== false;
  const existingReferences = await readServiceOrderReferenceRegistry(env, null, {
    includeArchived: true,
    sources: rawOrders,
  });
  const policyMode = env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true";
  const assignmentCityResolver = policyMode ? (await readAssignmentGeographyContext(getDatabase(env))).cityResolver : null;
  const technicianCodeLookup = policyMode ? new Map() : await readTechnicianExcelCodeLookup(env);
  const areaClusters = policyMode ? [] : await readInternalAreaClusters(env);
  const autoAssignmentContext = policyMode ? createEmptyAutoAssignmentContext([]) : await readTechnicianAutoAssignmentContext(env, areaClusters, rawOrders);
  const assignmentSettings = await readAssignmentSettings(env);
  autoAssignmentContext.assignmentSettings = assignmentSettings;
  const assignByTeamCityOnImport =
    assignmentSettings.enabled === true &&
    assignmentSettings.runOnNewOrders === true &&
    assignmentSettings.mode !== "excel_code";
  const importAssignmentOptions = {
    assignmentPolicyMode: policyMode, assignmentCityResolver,
    technicianCodeLookup,
    autoAssignmentContext,
    assignmentSettings,
    allowExcelCodeAssignment: !assignmentSettings.enabled || assignmentSettings.mode !== "coverage_only",
    allowCityFallback: assignByTeamCityOnImport,
  };
  const workingRegistry = {
    requestNumbers: new Map(existingReferences.requestNumbers),
    soIds: new Map(existingReferences.soIds),
    woIds: new Map(existingReferences.woIds),
  };
  const skippedOrders = [];
  const assignmentResults = [];
  const validationErrors = [];
  let createdCount = 0;
  let updatedCount = 0;
  let archivedCount = 0;
  let restoredCount = 0;
  let unchangedCount = 0;
  let assignmentReviewCount = 0;
  const actorRole = resolveImportActorRole(actor);

  for (const [inputIndex, item] of (Array.isArray(rawOrders) ? rawOrders : []).entries()) {
    const normalized = normalizeServiceOrderInput(item);
    const requestNumber = String(item?.requestNumber || normalized.requestNumber || "").trim();

    if (normalized.error) {
      const skipped = {
        requestNumber,
        reason: normalized.error,
      };
      skippedOrders.push(skipped);
      validationErrors.push(skipped);
      continue;
    }

    if (!policyMode && doesImportedOrderNeedAssignmentReview(normalized, technicianCodeLookup)) {
      assignmentReviewCount += 1;
    }

    const duplicateReference = findDuplicateOrderReference(workingRegistry, normalized);
    const persistence = await persistImportRow(async () => {
      if (duplicateReference) {
        const syncResult =
          duplicateReference.scope === "archived" && duplicateReference.archiveId
            ? await syncArchivedServiceOrderFromIncomingData(
                env,
                duplicateReference.archiveId,
                normalized,
                {
                  role: actorRole,
                  sub: actor.sub,
                },
                { notify, ...importAssignmentOptions }
              )
            : await syncExistingServiceOrderFromIncomingData(
                env,
                duplicateReference.orderId,
                normalized,
                {
                  role: actorRole,
                  sub: actor.sub,
                },
                { notify, ...importAssignmentOptions }
              );
        registerOrderReferenceIds(workingRegistry, normalized, {
          orderId: syncResult?.order?.numericId || duplicateReference.orderId,
          archiveId: duplicateReference.archiveId,
          customerName: normalized.customerName,
          scope: "active",
        });
        if (syncResult?.action === "updated_existing") {
          updatedCount += 1;
        } else if (syncResult?.action === "restored_existing") {
          restoredCount += 1;
        } else if (syncResult?.action === "restored_unchanged" || syncResult?.action === "unchanged_existing") {
          unchangedCount += 1;
        }
        return {orderId: syncResult?.order?.numericId || duplicateReference.orderId, created:false};
      }

      let orderId;
      try {
        orderId = await insertServiceOrderRecord(
          env,
          normalized,
          Number(actor.sub || 0) || null,
          {
          actor: actorRole,
          message:
            actorRole === "admin"
              ? `تم استيراد الطلب ${normalized.requestNumber} من تكامل Zamil بواسطة الإدارة.`
              : actorRole === "operations_manager"
                ? `تم استيراد الطلب ${normalized.requestNumber} من تكامل Zamil بواسطة مدير العمليات.`
                : actorRole === "excel_uploader"
                  ? `تم استيراد الطلب ${normalized.requestNumber} من ملف الإكسل بواسطة حساب رافع الإكسل.`
              : `تم استيراد الطلب ${normalized.requestNumber} من تكامل Zamil وإرساله إلى مدير العمليات.`,
          },
          importAssignmentOptions
        );
      } catch (error) {
        const message = String(error?.message || error || "").toLowerCase();
        const isUniqueConflict = message.includes("unique") || message.includes("duplicate key") || message.includes("constraint failed");
        if (!isUniqueConflict) throw error;

        // Another worker inserted the same business reference after our preflight read.
        const concurrentRegistry = await readServiceOrderReferenceRegistry(env, null, { sources: [normalized] });
        const concurrentOrder = findDuplicateOrderReference(concurrentRegistry, normalized);
        if (!concurrentOrder?.orderId) throw error;
        const syncResult = await syncExistingServiceOrderFromIncomingData(
          env,
          concurrentOrder.orderId,
          normalized,
          { role: actorRole, sub: actor.sub },
          { notify, ...importAssignmentOptions }
        );
        registerOrderReferenceIds(workingRegistry, normalized, {
          orderId: concurrentOrder.orderId,
          customerName: normalized.customerName,
        });
        if (syncResult?.action === "updated_existing") updatedCount += 1;
        else unchangedCount += 1;
        return {orderId: concurrentOrder.orderId, created:false};
      }
      return {orderId,created:true};
    }, {
      requestNumber, fileName: sourceFileName, jobId: options.jobId,
      chunkIndex: options.chunkIndex,
      importOrderIndex: item?.importMeta?.importOrderIndex || (options.jobId ? null : inputIndex + 1),
      sheetName: item?.importMeta?.sheetName,
      rowNumber: item?.importMeta?.rowNumber,
    }, { reviewRejections: duplicateReference?.scope !== "archived"||(isZamilSourceInput(normalized)&&getDatabase(env).provider==='supabase') });
    if(persistence.outcome==='source_review'){skippedOrders.push(persistence.review);continue;}
    if (persistence.outcome === "assignment_review") {
      skippedOrders.push(persistence.review);
      if (policyMode || !doesImportedOrderNeedAssignmentReview(normalized, technicianCodeLookup)) assignmentReviewCount += 1;
      continue;
    }
    const orderId = Number(persistence.value?.orderId || 0);
    if (policyMode && orderId) {
      const assignment = await assignPersistedOrderByPolicy(env, {
        orderId,actor,
        source:{kind:"excel",fileName:sourceFileName,jobId:options.jobId,
          importOrderIndex:item?.importMeta?.importOrderIndex || (options.jobId ? null : inputIndex + 1)},
      });
      assignmentResults.push(assignment);
      if (assignment.action === "review") assignmentReviewCount += 1;
    }
    if (orderId && persistence.value.created) {
      registerOrderReferenceIds(workingRegistry, normalized, {
        orderId,
        customerName: normalized.customerName,
      });
      if (notify) {
        await notifyImportedOrderStakeholders(env, normalized, orderId, {
          technicianCodeLookup,
          notifyTechnicians: !policyMode,
        });
        if (!policyMode) await notifyUsersAboutTechnicianAssignmentReview(env, normalized, orderId, { technicianCodeLookup });
      }
      createdCount += 1;
    }
  }

  const report = {
    fileName: sourceFileName,
    importedCount: createdCount + updatedCount + archivedCount + restoredCount + unchangedCount,
    createdCount,
    updatedCount,
    archivedCount,
    restoredCount,
    unchangedCount,
    skippedCount: skippedOrders.length,
    skippedOrders,
    assignmentReviewCount,
    assignmentResults,
  };

  console.info("Excel import persistence summary", {
    fileName: sourceFileName,
    inputRows: Array.isArray(rawOrders) ? rawOrders.length : 0,
    validOrders: Math.max(0, (Array.isArray(rawOrders) ? rawOrders.length : 0) - validationErrors.length),
    savedOrders: createdCount,
    updatedOrders: updatedCount,
    archivedOrders: archivedCount,
    restoredOrders: restoredCount,
    unchangedOrders: unchangedCount,
    skippedOrders: skippedOrders.length,
    validationErrors: validationErrors.slice(0, 10),
    actorRole,
  });

  return report;
}

function doesImportedOrderNeedAssignmentReview(normalized = {}, technicianCodeLookup = new Map()) {
  const { assignment, technician } = resolveLinkedTechnicianFromImportedAssignment(normalized, technicianCodeLookup);
  const issues = getTechnicianAssignmentIssues(assignment);
  const hasAssignmentCode = Boolean(normalizeExcelTechnicianCode(assignment.techId));
  return Boolean((issues.needsReview && !technician) || (hasAssignmentCode && !technician));
}

async function notifyImportSummary(env, report = {}, actor = {}) {
  const importedCount = Number(report.importedCount || 0);
  const createdCount = Number(report.createdCount || 0);
  const updatedCount = Number(report.updatedCount || 0);
  const archivedCount = Number(report.archivedCount || 0);
  const restoredCount = Number(report.restoredCount || 0);
  const unchangedCount = Number(report.unchangedCount || 0);
  const skippedCount = Number(report.skippedCount || 0);
  const assignmentReviewCount = Number(report.assignmentReviewCount || 0);
  const fileName = String(report.fileName || report.file_name || "Excel").trim() || "Excel";
  const actorRole = resolveImportActorRole(actor);
  const actorLabel =
    actorRole === "admin"
      ? "admin"
      : actorRole === "operations_manager"
        ? "operations manager"
        : actorRole === "excel_uploader"
          ? "Excel uploader"
          : "internal user";

  const detailLines = [
    `File: ${fileName}`,
    `Processed: ${importedCount} orders`,
    `New: ${createdCount}, updated: ${updatedCount}, archived: ${archivedCount}, restored: ${restoredCount}`,
    unchangedCount ? `Unchanged: ${unchangedCount}` : "",
    skippedCount ? `Skipped rows: ${skippedCount}` : "",
    assignmentReviewCount ? `Assignment review required: ${assignmentReviewCount}` : "",
    `Executed by: ${actorLabel}`,
  ].filter(Boolean);

  await notifyUsersByRoles(
    env,
    ["admin", "operations_manager", "excel_uploader"],
    "Excel synchronization summary",
    detailLines.join("\n"),
    null,
    assignmentReviewCount || skippedCount ? "assignment_review" : "order_update"
  );
}

async function importServiceOrders(request, env) {
  const actor = await requireRoles(request, env, ORDER_ARCHIVE_MANAGEMENT_ROLES);
  if (!actor || !canManageOrderArchive(actor)) {
    return json({ message: "Internal Excel import access required" }, 403, request, env);
  }

  const body = await readJson(request);
  const actorRole = resolveImportActorRole(actor);
  const rawOrders = Array.isArray(body?.orders) ? body.orders : [];
  const importSource = normalizeExcelImportSourceInput(body || {});
  if (importSource.error) {
    return json({ message: importSource.error }, 400, request, env);
  }
  const ordersToImport = rawOrders
    .filter((order) => isImportedOrderActionable(order?.importStatus || order?.status))
    .map((order) => applyExcelImportSource(order, importSource));
  const sourceFileName = String(body?.fileName || "Excel").trim();
  console.info("Excel direct import request", {
    fileName: sourceFileName,
    parsedRows: rawOrders.length,
    validOrders: ordersToImport.length,
    skippedBeforeImport: Math.max(0, rawOrders.length - ordersToImport.length),
    importSource: importSource.sourceChannel,
    actorRole,
  });
  if (!rawOrders.length) {
    return json({ message: "At least one Excel order is required" }, 400, request, env);
  }
  if (!ordersToImport.length) {
    return json({ message: "No active Excel orders were found to import" }, 400, request, env);
  }

  const report = await processImportedServiceOrders(env, ordersToImport, actor, {
    fileName: sourceFileName,
    notify: false,
  });
  await notifyImportSummary(env, report, actor);

  return json(report, 201, request, env);
}

async function replaceServiceOrdersForDate(request, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager", "excel_uploader"]);
  if (!actor) {
    return json({ message: "Internal Excel import access required" }, 403, request, env);
  }

  const body = await readJson(request);
  const date = String(body?.date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return json({ message: "A valid replacement date is required" }, 400, request, env);
  }

  const retainedRequestNumbers = new Set(
    (Array.isArray(body?.requestNumbers) ? body.requestNumbers : [])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  );
  const result = await getDatabase(env).operations.replaceOrdersForDate({
    date,
    retainedRequestNumbers: [...retainedRequestNumbers],
  });
  return json({
    date,
    retainedCount: Number(result?.retained_count ?? result?.retainedCount ?? retainedRequestNumbers.size),
    removedCount: Number(result?.removed_count ?? result?.removedCount ?? 0),
  }, 200, request, env);
}

async function autoAssignServiceOrders(request, env, runtime = {}) {
  if (env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true") {
    if (runtime.actor || runtime.forceExcelCodeOnly) {
      return json({ code: "ASSIGNMENT_POLICY_SYSTEM_ACTOR_REQUIRED", message: "Policy automation requires an explicitly authorized operational identity." }, 503, request, env);
    }
    return autoAssignAssignmentPolicy(request, env);
  }
  const assignmentStartedAtMs = Date.now();
  const assignmentRequestContext = buildAssignmentRequestContext(request);
  const actor = runtime.actor || await requireRoles(
      request,
      env,
      runtime.forceExcelCodeOnly === true
        ? ["admin", "operations_manager", "excel_uploader"]
        : ["admin", "operations_manager"]
    );
  if (!actor) {
    return json({ message: "Operations manager access required" }, 403, request, env);
  }

  const body = runtime.prefetchedBody || (await readJson(request));
  const previewOnly = body?.previewOnly === true || body?.dryRun === true;
  const assignmentSettings = await readAssignmentSettings(env);
  if (!assignmentSettings.enabled && !previewOnly && runtime.forceExcelCodeOnly !== true) {
    return json({ message: "Automatic assignment is disabled in assignment settings" }, 409, request, env);
  }
  const requestedMode = String(body?.mode || "").trim();
  const allowedAssignmentModes = new Set(["excel_code", "excel_then_coverage", "coverage_only"]);
  const effectiveMode =
    runtime.forceExcelCodeOnly === true || body?.excelCodeOnly === true
      ? "excel_code"
      : allowedAssignmentModes.has(requestedMode)
        ? requestedMode
        : assignmentSettings.mode || "excel_code";
  const allowExcelCodeAssignment = effectiveMode !== "coverage_only";
  const allowCityFallback = effectiveMode === "excel_then_coverage" || effectiveMode === "coverage_only";
  const decisionSettings = previewOnly && !assignmentSettings.enabled
    ? { ...assignmentSettings, enabled: true }
    : assignmentSettings;
  const dateFrom = String(body?.dateFrom || getRiyadhTodayString()).slice(0, 10);
  const dateTo = String(
    body?.dateTo ||
      (String(assignmentSettings.dateRange || "") === "today"
        ? dateFrom
        : shiftRiyadhDateString(dateFrom, 1))
  ).slice(0, 10);
  const database = getDatabase(env);
  const { results = [] } = await database.operations.listAssignmentCandidateRows({
    assignmentState: "unassigned",
    dateFrom,
    dateTo,
    limit: 501,
  });
  const candidateRows = results || [];
  const hasMoreCandidates = candidateRows.length > 500;
  const orders = candidateRows.slice(0, 500);
  const technicianCodeLookup = await readTechnicianExcelCodeLookup(env);
  const areaClusters = await readInternalAreaClusters(env);
  const autoAssignmentContext = await readTechnicianAutoAssignmentContext(env, areaClusters, orders);
  autoAssignmentContext.assignmentSettings = decisionSettings;
  let assignedCount = 0;
  let excelCodeAssignedCount = 0;
  let coverageAssignedCount = 0;
  let reviewCount = 0;
  let uncertainCoverageReviewCount = 0;
  let unmatchedExcelCodeReviewCount = 0;
  let unassignedCount = 0;
  let failedCount = 0;
  const errors = [];
  const previewItems = [];
  const pendingAssignments = [];
  const pendingReviews = [];
  const plannedAssignmentsByOrderId = new Map();

  for (const order of orders) {
    try {
    const assignmentTarget = resolveImportedTechnicianTarget(order, {
      technicianCodeLookup,
      autoAssignmentContext,
      assignmentSettings: decisionSettings,
      allowExcelCodeAssignment,
      allowCityFallback,
    });
    const decision = classifyAutomaticAssignmentDecision(decisionSettings, assignmentTarget);
    const technician = assignmentTarget.technician;
    if (decision.action === "review") {
      reviewCount += 1;
      if (decision.counter === "uncertainCoverageReviewCount") {
        uncertainCoverageReviewCount += 1;
      } else if (decision.counter === "unmatchedExcelCodeReviewCount") {
        unmatchedExcelCodeReviewCount += 1;
      }
      appendAutoAssignmentPreviewItem(previewItems, order, assignmentTarget, decision.outcome);
      if (!previewOnly) {
        const reviewMutation = buildAutoAssignmentReviewMutation(order, assignmentTarget, decision.reviewReason);
        if (reviewMutation) {
          pendingReviews.push(reviewMutation);
        }
      }
      continue;
    }
    if (decision.action === "unassigned") {
      unassignedCount += 1;
      appendAutoAssignmentPreviewItem(previewItems, order, assignmentTarget, decision.outcome);
      continue;
    }

    appendAutoAssignmentPreviewItem(previewItems, order, assignmentTarget, decision.outcome);
    if (previewOnly) {
      registerAutoAssignedOrderLoad(autoAssignmentContext, order, technician.id);
      assignedCount += 1;
      if (assignmentTarget.source === "excel_code") {
        excelCodeAssignedCount += 1;
      } else {
        coverageAssignedCount += 1;
      }
      continue;
    }

    const assignmentAuditEntry = buildImportedAssignmentAuditEntry(
      order,
      technician,
      assignmentTarget.source,
      assignmentTarget.assignmentMatch
    );
    const technicianUserId = Number(technician.userId || technician.user_id || 0);
    const mutation = {
      orderId: Number(order.id),
      requestNumber: String(order.request_number || order.id),
      technicianId: Number(technician.id),
      technicianName: String(technician.name || ""),
      source: assignmentTarget.source,
      eventType: AUDIT_EVENT_TYPES.TECHNICIAN_ASSIGNMENT,
      action: AUDIT_ACTIONS.AUTO_ASSIGNED_TECHNICIAN,
      auditEntry: assignmentAuditEntry,
      metadata: {
        source: assignmentTarget.source,
        executionSource: runtime.executionSource || "manual",
        dateFrom,
        dateTo,
      },
      notification: technicianUserId > 0
        ? {
            userId: technicianUserId,
            title: "Task automatically assigned",
            body: `Task ${order.request_number || order.id} was automatically assigned to you.`,
            kind: "assignment",
            targetRole: "technician",
          }
        : null,
    };
    pendingAssignments.push(mutation);
    plannedAssignmentsByOrderId.set(Number(order.id), mutation);
    registerAutoAssignedOrderLoad(autoAssignmentContext, order, technician.id);
    } catch (error) {
      failedCount += 1;
      if (errors.length < 10) {
        errors.push({
          orderId: Number(order.id || 0) || order.id || null,
          requestNumber: String(order.request_number || "").trim(),
          message: String(error?.message || error || "Assignment failed").slice(0, 300),
        });
      }
      appendAutoAssignmentPreviewItem(previewItems, order, {}, "error");
    }
  }

  let pushQueuedCount = 0;
  let skippedMutationCount = 0;
  if (pendingAssignments.length || pendingReviews.length) {
    const batchResult = await applySkippingPaidOrders(
      (batch) => database.operations.applyAutoAssignmentBatch(batch),
      { assignments: pendingAssignments, reviews: pendingReviews, actor, requestContext: assignmentRequestContext },
    );
    const appliedAssignments = Array.isArray(batchResult?.assignments) ? batchResult.assignments : [];
    skippedMutationCount = Array.isArray(batchResult?.skipped) ? batchResult.skipped.length : 0;
    for (const item of batchResult?.skipped || []) {
      if (item?.reason !== "CPO_REASSIGN_AFTER_SUBMIT" || errors.length >= 10) continue;
      errors.push({
        orderId: Number(item.orderId),
        requestNumber: String(plannedAssignmentsByOrderId.get(Number(item.orderId))?.requestNumber || ""),
        message: CPO_ERRORS.CPO_REASSIGN_AFTER_SUBMIT.message,
      });
    }

    for (const applied of appliedAssignments) {
      const planned = plannedAssignmentsByOrderId.get(Number(applied?.orderId));
      if (!planned) continue;
      assignedCount += 1;
      if (planned.source === "excel_code") {
        excelCodeAssignedCount += 1;
      } else {
        coverageAssignedCount += 1;
      }
    }

    pushQueuedCount = await enqueueAssignmentPushNotifications(env, appliedAssignments, assignmentRequestContext);
  }

  const durationMs = Date.now() - assignmentStartedAtMs;
  const assignmentResult = {
    requestId: assignmentRequestContext.requestId,
    durationMs,
    assignedCount,
    excelCodeAssignedCount,
    coverageAssignedCount,
    reviewCount,
    uncertainCoverageReviewCount,
    unmatchedExcelCodeReviewCount,
    unassignedCount,
    failedCount,
    skippedMutationCount,
    pushQueuedCount,
    errors,
    scannedCount: orders.length,
    hasMoreCandidates,
    previewOnly,
    previewItems,
    mode: effectiveMode,
    assignmentEnabled: assignmentSettings.enabled,
    simulatedEnabled: previewOnly && !assignmentSettings.enabled,
    executionMode: assignmentSettings.executionMode,
    dateFrom,
    dateTo,
  };
  console.log(JSON.stringify({
    event: "auto_assignment_completed",
    requestId: assignmentRequestContext.requestId,
    durationMs,
    executionSource: runtime.executionSource || "manual",
    scannedCount: orders.length,
    assignedCount,
    reviewCount,
    unassignedCount,
    failedCount,
    skippedMutationCount,
    pushQueuedCount,
    hasMoreCandidates,
    previewOnly,
    createdAt: new Date().toISOString(),
  }));

  return json(
    assignmentResult,
    200,
    request,
    env
  );
}

async function runVpsAutomaticAssignment(request, env) {
  if (!hasValidVpsAutomationToken(request, env)) {
    return json({ message: "VPS automation access denied" }, 403, request, env);
  }

  if (env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true") {
    return runAssignmentAutomation(request, env);
  }

  const body = await readJson(request);
  const settings = await readAssignmentSettings(env);
  const intervalState = getVpsAutomaticAssignmentDueState(settings);
  const lastRunAtMs = Date.parse(settings.lastAutomaticRunAt || "");
  const newOrdersTrigger = body?.trigger === "new_orders" && settings.runOnNewOrders === true;
  const triggerCooldownElapsed = !Number.isFinite(lastRunAtMs) || Date.now() >= lastRunAtMs + 60_000;
  const dueState = newOrdersTrigger && triggerCooldownElapsed && intervalState.reason !== "run_in_progress"
    ? { due: true, reason: "new_orders", nextRunAt: new Date().toISOString() }
    : intervalState;
  if (!dueState.due) {
    return json({
      automatic: true,
      skipped: true,
      reason: dueState.reason,
      nextRunAt: dueState.nextRunAt,
      assignmentSettings: settings,
    }, 200, request, env);
  }

  const startedAt = new Date().toISOString();
  await writeAssignmentSettings(env, {
    ...settings,
    lastAutomaticRunAt: startedAt,
    lastAutomaticRunStatus: "running",
    lastAutomaticRunError: "",
  });

  const actor = {
    name: "VPS smart assignment",
    email: "vps-automation@internal",
    role: "system",
  };

  try {
    const assignmentResponse = await autoAssignServiceOrders(request, env, {
      actor,
      executionSource: "vps_automatic",
      prefetchedBody: {},
    });
    const assignmentResult = await assignmentResponse.json();
    const currentSettings = await readAssignmentSettings(env);
    const succeeded = assignmentResponse.ok;
    const partial = succeeded && Number(assignmentResult?.failedCount || 0) > 0;
    const nextSettings = await writeAssignmentSettings(env, {
      ...currentSettings,
      lastAutomaticRunAt: startedAt,
      lastAutomaticRunStatus: partial ? "partial" : succeeded ? "success" : "failed",
      lastAutomaticRunError: partial
        ? String(assignmentResult?.errors?.[0]?.message || "Some orders could not be assigned")
        : succeeded ? "" : String(assignmentResult?.message || "Automatic assignment failed"),
      lastAutomaticRunSummary: succeeded ? assignmentResult : currentSettings.lastAutomaticRunSummary,
    });

    return json({
      ...assignmentResult,
      automatic: true,
      skipped: false,
      assignmentSettings: nextSettings,
    }, assignmentResponse.status, request, env);
  } catch (error) {
    const currentSettings = await readAssignmentSettings(env);
    await writeAssignmentSettings(env, {
      ...currentSettings,
      lastAutomaticRunAt: startedAt,
      lastAutomaticRunStatus: "failed",
      lastAutomaticRunError: String(error?.message || error || "Automatic assignment failed"),
    });
    throw error;
  }
}

function buildAutoAssignmentReviewMutation(order = {}, assignmentTarget = {}, reason = "") {
  const auditEntry = buildAutoAssignmentReviewAuditEntry(order, assignmentTarget, reason);
  const currentAuditLog = parseJsonArray(order.audit_log_json);
  const latestAssignment = extractLatestAssignmentMetadata(currentAuditLog);
  if (latestAssignment.source === auditEntry.source && latestAssignment.reason === auditEntry.message) {
    return null;
  }
  return {
    orderId: Number(order.id),
    requestNumber: String(order.request_number || order.id),
    reviewReason: String(reason || ""),
    eventType: AUDIT_EVENT_TYPES.TECHNICIAN_ASSIGNMENT,
    auditLog: normalizeAuditLogEntries([...currentAuditLog, auditEntry]),
    auditEntry,
    reviewFingerprint: [
      auditEntry.source,
      auditEntry.technicianId || "",
      auditEntry.matchType || "",
      auditEntry.excelTechnicianCode || "",
      auditEntry.orderDistrict || "",
      auditEntry.technicianDistrict || "",
    ].join("|").slice(0, 500),
    metadata: {
      source: auditEntry.source,
      matchType: auditEntry.matchType,
      excelTechnicianCode: auditEntry.excelTechnicianCode,
    },
  };
}

function buildAutoAssignmentReviewAuditEntry(order = {}, assignmentTarget = {}, reason = "") {
  const normalizedReason = String(reason || "").trim();
  const technician = assignmentTarget.technician || null;
  const matchType = String(assignmentTarget.assignmentMatch?.type || "").trim();
  const source =
    normalizedReason === "unmatched_excel_code"
      ? "auto_assignment_review_unmatched_excel_code"
      : "auto_assignment_review_uncertain_coverage";
  const message =
    normalizedReason === "unmatched_excel_code"
      ? `توقف التعيين التلقائي للمراجعة لأن كود الإكسل ${assignmentTarget.excelTechnicianCode || "-"} غير مربوط بفني مؤهل.`
      : `توقف التعيين التلقائي للمراجعة لأن تطابق التغطية ${matchType || "-"} غير مؤكد${technician?.name ? ` للفني ${technician.name}` : ""}.`;

  return {
    type: "assignment",
    actor: "system",
    source,
    autoAssigned: false,
    technicianId: technician?.id ? Number(technician.id) : null,
    technicianName: String(technician?.name || "").trim(),
    createdAt: new Date().toISOString(),
    message,
    matchType: matchType || null,
    excelTechnicianCode: String(assignmentTarget.excelTechnicianCode || "").trim() || null,
    orderDistrict: String(assignmentTarget.assignmentMatch?.orderDistrict || order.district || "").trim() || null,
    technicianDistrict: String(assignmentTarget.assignmentMatch?.technicianDistrict || "").trim() || null,
    clusterLabel: String(assignmentTarget.assignmentMatch?.clusterLabel || "").trim() || null,
  };
}

function appendAutoAssignmentPreviewItem(items = [], order = {}, assignmentTarget = {}, outcome = "") {
  if (items.length >= 25) {
    return;
  }
  const technician = assignmentTarget.technician || null;
  items.push({
    orderId: Number(order.id || 0) || order.id || null,
    requestNumber: String(order.request_number || order.requestNumber || "").trim(),
    city: String(order.city || "").trim(),
    district: String(order.district || "").trim(),
    outcome,
    source: String(assignmentTarget.source || "").trim(),
    matchType: String(assignmentTarget.assignmentMatch?.type || "").trim(),
    excelTechnicianCode: String(assignmentTarget.excelTechnicianCode || "").trim(),
    technician: technician?.id
      ? {
          id: Number(technician.id || 0) || technician.id,
          name: String(technician.name || "").trim(),
        }
      : null,
  });
}

async function rematchExcelTechnicianCodes(request, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager", "excel_uploader"]);
  if (!actor) {
    return json({ message: "Operations access required" }, 403, request, env);
  }

  if (env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true") {
    return json({ code: "ASSIGNMENT_POLICY_EXCEL_OPTION_REQUIRED", message: "Excel matching is controlled by the area policy. Use policy assignment preview and commit." }, 409, request, env);
  }

  const body = await readJson(request);
  const dateFrom = String(body?.dateFrom || getRiyadhTodayString()).slice(0, 10);
  const dateTo = String(body?.dateTo || shiftRiyadhDateString(dateFrom, 7)).slice(0, 10);
  const technicians = await readTechnicians(env);
  const technicianCodeLookup = buildMappedTechnicianExcelCodeLookup(technicians);
  const database = getDatabase(env);
  const { results: candidateRows = [] } = await database.operations.listAssignmentCandidateRows({
    assignmentState: "unassigned",
    dateFrom,
    dateTo,
    limit: 501,
  });
  const hasMoreCandidates = candidateRows.length > 500;
  const results = candidateRows.slice(0, 500);

  let acceptedCount = 0;
  let reviewCount = 0;
  let skippedCount = 0;
  const skippedOrders = [];
  const pendingAssignments = [];
  const assignmentRequestContext = buildAssignmentRequestContext(request);

  for (const order of results || []) {
    const classified = classifyOrderAssignmentReview(order, technicianCodeLookup);
    const target = resolveExcelReviewAcceptTarget(order, technicianCodeLookup, classified);

    if (!target.eligible || !target.technician?.id) {
      if (classified) {
        reviewCount += 1;
      } else {
        skippedCount += 1;
      }
      if (target.blockReason) {
        skippedOrders.push({
          id: Number(order.id),
          requestNumber: order.request_number || String(order.id),
          reason: target.blockReason,
          excelTechnicianCode: target.excelTechnicianCode || "",
        });
      }
      continue;
    }

    const technician = target.technician;
    const importedAssignment = readImportedTechnicianAssignment(order);
    const normalized = {
      ...order,
      requestNumber: order.request_number,
      customerName: order.customer_name,
      techId: target.excelTechnicianCode || importedAssignment.techId,
      areaCode: importedAssignment.areaCode,
      techCode: importedAssignment.techCode,
      excelTechnicianCode: target.excelTechnicianCode,
    };
    const assignmentAuditEntry = buildImportedAssignmentAuditEntry(normalized, technician, "excel_code", null);
    const technicianUserId = Number(technician.userId || technician.user_id || 0);
    pendingAssignments.push({
      orderId: Number(order.id),
      requestNumber: String(order.request_number || order.id),
      technicianId: Number(technician.id),
      technicianName: String(technician.name || ""),
      source: "excel_code",
      eventType: AUDIT_EVENT_TYPES.TECHNICIAN_ASSIGNMENT,
      action: AUDIT_ACTIONS.AUTO_ASSIGNED_TECHNICIAN,
      auditEntry: assignmentAuditEntry,
      metadata: { source: "excel_code_accept", dateFrom, dateTo, excelTechnicianCode: target.excelTechnicianCode },
      notification: technicianUserId > 0
        ? {
            userId: technicianUserId,
            title: "Task assigned after Excel code verification",
            body: `Task ${order.request_number || order.id} was assigned to you after Excel code verification.`,
            kind: "assignment",
            targetRole: "technician",
          }
        : null,
    });
  }

  if (pendingAssignments.length) {
    const batchResult = await applySkippingPaidOrders(
      (batch) => database.operations.applyAutoAssignmentBatch(batch),
      { assignments: pendingAssignments, reviews: [], actor, requestContext: assignmentRequestContext },
    );
    const appliedAssignments = Array.isArray(batchResult?.assignments) ? batchResult.assignments : [];
    acceptedCount = appliedAssignments.length;
    const mutationSkips = Array.isArray(batchResult?.skipped) ? batchResult.skipped : [];
    skippedCount += mutationSkips.length;
    for (const skipped of mutationSkips.slice(0, Math.max(0, 100 - skippedOrders.length))) {
      skippedOrders.push({
        id: Number(skipped.orderId || 0),
        requestNumber: String(skipped.orderId || ""),
        reason: String(skipped.reason || "already_assigned_or_changed"),
        excelTechnicianCode: "",
      });
    }
    await enqueueAssignmentPushNotifications(env, appliedAssignments, assignmentRequestContext);
  }

  return json(
    {
      acceptedCount,
      assignedCount: acceptedCount,
      excelCodeAssignedCount: acceptedCount,
      coverageAssignedCount: 0,
      reviewCount,
      skippedCount,
      skippedOrders,
      scannedCount: (results || []).length,
      hasMoreCandidates,
      excelCodeOnly: true,
      dateFrom,
      dateTo,
    },
    200,
    request,
    env
  );
}

function buildMappedTechnicianExcelCodeLookup(technicians = []) {
  const codeEntries = new Map();
  const ambiguousCodes = new Set();

  for (const technician of technicians || []) {
    const normalizedCodes = normalizeExcelTechnicianCodeField(technician?.excelTechnicianCode)
      .split(",")
      .map((code) => code.trim())
      .filter(Boolean);

    for (const code of normalizedCodes) {
      if (ambiguousCodes.has(code)) {
        continue;
      }
      if (codeEntries.has(code) && String(codeEntries.get(code)?.id) !== String(technician.id)) {
        codeEntries.delete(code);
        ambiguousCodes.add(code);
        continue;
      }
      codeEntries.set(code, technician);
    }
  }

  return codeEntries;
}

function doesMappedTechnicianCoverOrderCity(technician = {}, order = {}) {
  return doesTechnicianCoverCity(technician.coverageKeys || technician.zone || technician.region || "", order.city || "");
}

function resolveExcelReviewAcceptTarget(order = {}, technicianCodeLookup = new Map(), classified = null) {
  const blockedReason = (classified?.reasons || []).find((entry) =>
    ["cancelled_auto_assign", "invalid_code_parts"].includes(String(entry?.code || "").trim())
  );
  if (blockedReason) {
    return {
      eligible: false,
      technician: null,
      excelTechnicianCode: classified?.importedCode || "",
      blockReason: blockedReason.code,
    };
  }

  const { assignment, excelTechnicianCode, technician } = resolveLinkedTechnicianFromImportedAssignment(
    order,
    technicianCodeLookup
  );
  const normalizedCode = normalizeExcelTechnicianCode(assignment.techId || excelTechnicianCode);
  if (!normalizedCode || !technician?.id) {
    return {
      eligible: false,
      technician: null,
      excelTechnicianCode: normalizedCode,
      blockReason: normalizedCode ? "no_matching_technician" : "missing_excel_code",
    };
  }

  if (!doesMappedTechnicianCoverOrderCity(technician, order)) {
    return {
      eligible: false,
      technician: null,
      excelTechnicianCode: normalizedCode,
      blockReason: "outside_coverage",
    };
  }

  return {
    eligible: true,
    technician,
    excelTechnicianCode: normalizedCode,
    blockReason: "",
  };
}

function classifyOrderAssignmentReview(row = {}, technicianCodeLookup = new Map()) {
  if (["completed", "canceled"].includes(String(row?.status || "").trim())) {
    return null;
  }

  const importedTechnician = readImportedTechnicianAssignment({ notes: row.notes });
  const auditLog = parseJsonArray(row.audit_log_json);
  const latestAssignment = extractLatestAssignmentMetadata(auditLog);
  const normalized = {
    notes: row.notes,
    techId: importedTechnician.techId,
    areaCode: importedTechnician.areaCode,
    techCode: importedTechnician.techCode,
    requestNumber: row.request_number,
    customerName: row.customer_name,
  };
  const { assignment, technician } = resolveLinkedTechnicianFromImportedAssignment(normalized, technicianCodeLookup);
  const issues = getTechnicianAssignmentIssues(assignment);
  const hasCode = Boolean(normalizeExcelTechnicianCode(assignment.techId));
  const reasons = [];
  const latestReason = String(latestAssignment.reason || latestAssignment.message || "").trim();
  const cancelledAutoAssign =
    latestAssignment.source === "review_only" ||
    /إلغاء تعيين تلقائي|إلغاء الإسناد التلقائي|review only|cancelled auto/i.test(latestReason);

  if (latestAssignment.source === "auto_assignment_review_uncertain_coverage" && !Number(row.technician_id || 0)) {
    reasons.push({
      code: "uncertain_coverage_match",
      message: latestReason || "تطابق التغطية الذكي غير مؤكد ويحتاج اعتماد مدير العمليات.",
    });
  }

  if (latestAssignment.source === "auto_assignment_review_unmatched_excel_code" && !Number(row.technician_id || 0)) {
    reasons.push({
      code: "unknown_technician_code",
      message: latestReason || `لا يوجد فني مربوط داخل النظام للكود ${assignment.techId || "-"}.`,
    });
  }

  if (cancelledAutoAssign && !Number(row.technician_id || 0)) {
    reasons.push({
      code: "cancelled_auto_assign",
      message: latestReason || "تم إلغاء الإسناد التلقائي ويحتاج تعيين يدوي.",
    });
  }

  if (issues.needsReview && !technician) {
    reasons.push({
      code: "invalid_code_parts",
      message:
        [
          issues.missingAreaCode ? `رمز المنطقة ${issues.areaCode || "-"} غير موجود` : "",
          issues.missingTechCode ? `رمز الفني ${issues.techCode || "-"} غير موجود` : "",
        ]
          .filter(Boolean)
          .join("، ") || "كود التعيين غير مكتمل أو غير صالح.",
    });
  }

  if (
    hasCode &&
    !technician &&
    !Number(row.technician_id || 0) &&
    !reasons.some((item) => item.code === "unknown_technician_code")
  ) {
    reasons.push({
      code: "unknown_technician_code",
      message: `لا يوجد فني مربوط داخل النظام للكود ${assignment.techId || "-"}.`,
    });
  }

  if (!Number(row.technician_id || 0) && hasCode && !reasons.some((item) => item.code === "unknown_technician_code")) {
    reasons.push({
      code: "unassigned_with_code",
      message: "يوجد كود فني في الإكسل لكن الطلب لم يُعيَّن بعد.",
    });
  }

  if (!Number(row.technician_id || 0) && !hasCode && !reasons.length) {
    reasons.push({
      code: "missing_excel_code",
      message: "الطلب غير معيّن ولا يحتوي على كود فني من الإكسل؛ يحتاج تعيينًا يدويًا.",
    });
  }

  const reviewNeedles = ["مراجعة", "review", "not found", "غير موجود", "needs review"];
  const haystack = [latestReason, latestAssignment.source, row.notes].join(" ").toLowerCase();
  if (!Number(row.technician_id || 0) && !reasons.length && reviewNeedles.some((needle) => haystack.includes(needle))) {
    reasons.push({
      code: "needs_manual_review",
      message: latestReason || "يحتاج مراجعة تعيين.",
    });
  }

  if (!reasons.length && doesImportedOrderNeedAssignmentReview(normalized, technicianCodeLookup)) {
    reasons.push({
      code: "needs_manual_review",
      message: latestReason || "يحتاج مراجعة تعيين.",
    });
  }

  if (!reasons.length) {
    return null;
  }

  return {
    reasons,
    importedCode: assignment.techId || importedTechnician.techId || "",
    latestAssignmentSource: latestAssignment.source || "",
    reviewSuggestedTechnician:
      latestAssignment.source === "auto_assignment_review_uncertain_coverage" && latestAssignment.technicianId
        ? {
            id: latestAssignment.technicianId,
            name: latestAssignment.technicianName,
          }
        : null,
  };
}

async function listAssignmentReviewOrders(request, url, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager", "excel_uploader"]);
  if (!actor) {
    return json({ message: "Operations access required" }, 403, request, env);
  }

  const dateFrom = String(url.searchParams.get("dateFrom") || getRiyadhTodayString()).slice(0, 10);
  const dateTo = String(url.searchParams.get("dateTo") || shiftRiyadhDateString(dateFrom, 7)).slice(0, 10);
  const limit = Math.min(120, Math.max(1, Number(url.searchParams.get("limit") || 60)));
  const technicianCodeLookup = await readTechnicianExcelCodeLookup(env);
  const areaClusters = await readInternalAreaClusters(env);
  const { results = [] } = await getDatabase(env).operations.listAssignmentCandidateRows({
    assignmentState: "unassigned",
    dateFrom,
    dateTo,
    limit: 500,
  });

  const items = [];
  for (const row of results || []) {
    const classified = classifyOrderAssignmentReview(row, technicianCodeLookup);
    if (!classified) {
      continue;
    }

    const mapped = mapServiceOrderRow(row, areaClusters, []);
    items.push({
      ...mapped,
      reviewReasons: classified.reasons,
      reviewPrimaryReason: classified.reasons[0]?.code || "",
      reviewSummary: classified.reasons.map((entry) => entry.message).filter(Boolean).join(" "),
      importedExcelCode: classified.importedCode || mapped.techId || "",
      latestAssignmentSource: classified.latestAssignmentSource || mapped.assignmentSource || "",
      reviewSuggestedTechnician: classified.reviewSuggestedTechnician || null,
    });

    if (items.length >= limit) {
      break;
    }
  }

  return json(
    {
      items,
      orders: items,
      total: items.length,
      scannedCount: (results || []).length,
      dateFrom,
      dateTo,
    },
    200,
    request,
    env
  );
}

const normalizeExcelTechnicianCode = normalizeExcelTechnicianCodeSingle;

async function autoUnassignServiceOrders(request, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!actor) {
    return json({ message: "Operations manager access required" }, 403, request, env);
  }

  const body = await readJson(request);
  const dateFrom = String(body?.dateFrom || getRiyadhTodayString()).slice(0, 10);
  const dateTo = String(body?.dateTo || shiftRiyadhDateString(dateFrom, 1)).slice(0, 10);
  const database = getDatabase(env);
  const { results = [] } = await database.operations.listAssignmentCandidateRows({
    assignmentState: "assigned",
    dateFrom,
    dateTo,
    limit: 501,
  });
  const hasMoreCandidates = results.length > 500;
  const orders = results.slice(0, 500);

  const unassignments = [];
  for (const order of orders) {
    const auditLog = normalizeAuditLogEntries(parseJsonArray(order.audit_log_json));
    const latestAssignmentEntry = [...auditLog].reverse().find(
      (entry) => String(entry?.type || "").trim() === "assignment"
    ) || {};
    const latestAssignment = extractLatestAssignmentMetadata(auditLog);
    if (!isImportedAutomaticAssignmentMetadata(latestAssignment)) {
      continue;
    }

    unassignments.push({
      orderId: Number(order.id),
      requestNumber: String(order.request_number || order.id),
      expectedTechnicianId: Number(order.technician_id),
      expectedLatestAssignmentEntry: latestAssignmentEntry,
      eventType: AUDIT_EVENT_TYPES.TECHNICIAN_ASSIGNMENT,
      auditEntry: {
        type: "assignment",
        actor: actor.role === "admin" ? "admin" : "operations_manager",
        source: "manual",
        autoAssigned: false,
        technicianId: null,
        technicianName: "",
        message: "تم إلغاء الإسناد التلقائي يدويًا من مدير العمليات.",
        createdAt: new Date().toISOString(),
      },
      metadata: { source: "auto_unassign", dateFrom, dateTo },
    });
  }

  const mutationResult = unassignments.length
    ? await applySkippingPaidOrders(
        (batch) => database.operations.applyAutoUnassignmentBatch(batch),
        { unassignments, actor, requestContext: buildAssignmentRequestContext(request) },
        "unassignments",
      )
    : { unassignments: [], skipped: [] };
  const removedCount = Array.isArray(mutationResult?.unassignments) ? mutationResult.unassignments.length : 0;
  const skippedMutationCount = Array.isArray(mutationResult?.skipped) ? mutationResult.skipped.length : 0;

  return json({
    removedCount,
    skippedMutationCount,
    scannedCount: orders.length,
    hasMoreCandidates,
    dateFrom,
    dateTo,
  }, 200, request, env);
}

async function createOperationsAnnouncement(request, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager"]);
  if (!actor) {
    return json({ message: "Operations manager access required" }, 403, request, env);
  }

  const body = await readJson(request);
  const title = String(body?.title || "تعميم من مدير العمليات").trim();
  const message = String(body?.message || body?.body || "").trim();
  if (!message) {
    return json({ message: "Announcement message is required" }, 400, request, env);
  }

  await notifyUsersByRoles(env, ["technician"], title || "Operations announcement", message, null, "announcement");
  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.SETTINGS_UPDATED,
    actor,
    action: "created_operations_announcement",
    targetType: "announcement",
    targetId: "technicians",
    targetLabel: title || "Operations announcement",
    metadata: { audience: "technician" },
  });

  return json({ message: "Announcement sent", title, body: message }, 201, request, env);
}

function mapOrderMessageRow(row = {}) {
  return {
    id: String(row.id || ""),
    orderId: Number(row.order_id || row.orderId || 0) || null,
    message: String(row.body || row.message || ""),
    body: String(row.body || row.message || ""),
    kind: String(row.kind || "note"),
    visibility: String(row.visibility || "internal"),
    actorUserId: row.actor_user_id ? Number(row.actor_user_id) : null,
    actorName: String(row.actor_name || row.actorName || ""),
    actorRole: String(row.actor_role || row.actorRole || ""),
    createdAt: row.created_at || row.createdAt || null,
    isTeam: true,
  };
}

function resolveOrderNumericId(order = {}, fallback = "") {
  const candidates = [
    order.numericId,
    order.numeric_id,
    order.id,
    fallback,
  ];
  for (const candidate of candidates) {
    const numericId = Number(String(candidate || "").replace(/^ORD-/i, ""));
    if (Number.isInteger(numericId) && numericId > 0) {
      return numericId;
    }
  }
  return null;
}

async function readOrderMessageRows(env, orderId) {
  const numericOrderId = Number(orderId);
  if (!Number.isInteger(numericOrderId) || numericOrderId <= 0) {
    return [];
  }
  const { results = [] } = await getDatabase(env).serviceOrders.listMessages(numericOrderId);
  return results;
}

async function insertOrderMessageRow(env, orderId, actor, body, clientMessageId = null) {
  const numericOrderId = Number(orderId);
  if (!Number.isInteger(numericOrderId) || numericOrderId <= 0) {
    throw new Error("Valid order id is required.");
  }

  const createdAt = new Date().toISOString();
  return getDatabase(env).serviceOrders.appendInternalMessage({
    orderId: numericOrderId,
    body,
    actorUserId: actor?.sub ? Number(actor.sub) || null : null,
    actorName: String(actor?.name || actor?.email || actor?.role || "System").trim(),
    actorRole: String(actor?.role || "").trim(),
    auditEntry: {
      type: "internal_order_message",
      actor: actor?.role || "user",
      message: `أضاف رسالة داخلية على الطلب: ${body}`,
      createdAt,
    },
    clientMessageId,
  });
}

async function canActorAccessOrderConversation(env, actor, order = {}) {
  if (normalizeServerRole(actor?.role) !== "technician") return true;
  const assignedTechnicianId = Number(order.technicianId || order.technician_id || 0);
  if (!assignedTechnicianId) return false;
  const actingTechnician = await getDatabase(env).identity.getTechnicianByUserId(Number(actor?.sub || 0));
  if (!actingTechnician) return false;
  if (Number(actingTechnician.id) === assignedTechnicianId) return true;
  if (String(actingTechnician.team_role || "manager") !== "manager" || actingTechnician.manager_technician_id) {
    return false;
  }
  const assignedTechnician = await getDatabase(env).serviceOrders.getTechnicianById(assignedTechnicianId);
  return String(assignedTechnician?.team_role || "") === "member"
    && Number(assignedTechnician?.manager_technician_id || 0) === Number(actingTechnician.id);
}

async function getOrderMessages(request, orderId, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager", "customer_service", "technician"]);
  if (!actor) {
    return json({ message: "Authentication required" }, 401, request, env);
  }

  const order = await readServiceOrderById(env, Number(orderId));
  if (!order) {
    return json({ message: "Order not found" }, 404, request, env);
  }
  if (!(await canActorAccessOrderConversation(env, actor, order))) {
    return json({ message: "Order access required" }, 403, request, env);
  }

  const numericOrderId = resolveOrderNumericId(order, orderId);
  if (!numericOrderId) {
    return json({ message: "Valid order id is required." }, 400, request, env);
  }

  const rows = await readOrderMessageRows(env, numericOrderId);
  return json({
    available: true,
    messages: rows.map(mapOrderMessageRow),
    orderId: numericOrderId,
  }, 200, request, env);
}

// Validation, idempotency, error mapping and push dispatch live in orderMessagesService.js.
let orderMessageSender = null;
async function sendOrderMessage(request, orderId, env) {
  orderMessageSender ||= createOrderMessageSender({
    requireRoles,
    readServiceOrderById,
    canActorAccessOrderConversation,
    resolveOrderNumericId,
    readJson,
    insertOrderMessageRow,
    readOrderMessageRows,
    mapOrderMessageRow,
    json,
    dispatchPushOutbox: (runtimeEnv, payload) => dispatchAssignmentPushOutbox(runtimeEnv, payload),
  });
  return orderMessageSender(request, orderId, env);
}

async function getWhatsAppStatus(request, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager", "technician"]);
  if (!actor) {
    return json({ message: "Authentication required" }, 401, request, env);
  }

  const status = await getWhatsAppWebhookStatus(request, env);
  return json(status, 200, request, env);
}

async function getOrderWhatsAppChat(request, orderId, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager", "technician"]);
  if (!actor) {
    return json({ message: "Authentication required" }, 401, request, env);
  }

  const order = await readServiceOrderById(env, Number(orderId));
  if (!order) {
    return json({ message: "Order not found" }, 404, request, env);
  }
  if (!(await canActorAccessOrderConversation(env, actor, order))) {
    return json({ message: "Order access required" }, 403, request, env);
  }

  const payload = await buildOrderWhatsAppChat(env, order);
  return json(payload, 200, request, env);
}

async function sendOrderWhatsAppChatMessage(request, orderId, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager", "technician"]);
  if (!actor) {
    return json({ message: "Authentication required" }, 401, request, env);
  }

  const order = await readServiceOrderById(env, Number(orderId));
  if (!order) {
    return json({ message: "Order not found" }, 404, request, env);
  }
  if (!(await canActorAccessOrderConversation(env, actor, order))) {
    return json({ message: "Order access required" }, 403, request, env);
  }

  const body = await readJson(request);
  try {
    const payload = await sendOrderWhatsAppMessage(env, order, {
      actor,
      idempotencyKey: request.headers.get("Idempotency-Key"),
      message: body?.message,
      mode: body?.mode,
      templateName: body?.templateName,
      templateLanguage: body?.templateLanguage,
      templateParameters: body?.templateParameters,
    });

    return json(payload, payload.httpStatus || 200, request, env);
  } catch (error) {
    const mappedStatus = error?.code === "PT409" ? 409 : error?.code === "42501" ? 403 : null;
    const statusCode = mappedStatus || (Number(error?.statusCode) >= 400 && Number(error?.statusCode) < 600 ? Number(error.statusCode) : 502);
    return json({ message: error.message || "Unable to send WhatsApp message." }, statusCode, request, env);
  }
}

async function sendWhatsAppMessageByReference(request, env) {
  const actor = await requireRoles(request, env, ["admin", "operations_manager", "technician"]);
  if (!actor) {
    return json({ message: "Authentication required" }, 401, request, env);
  }

  const body = await readJson(request);
  const soId = String(body?.soId || body?.requestNumber || "").trim();
  if (!soId) {
    return json({ message: "soId is required." }, 400, request, env);
  }

  const { results: matchingOrders = [] } = await getDatabase(env).serviceOrders.listByFieldValues({
    field: "request_number",
    values: [soId],
  });
  const order = matchingOrders[0] || null;

  if (!order) {
    return json({ message: "Order not found on website database." }, 404, request, env);
  }
  if (!(await canActorAccessOrderConversation(env, actor, order))) {
    return json({ message: "Order access required" }, 403, request, env);
  }

  try {
    const payload = await sendOrderWhatsAppMessage(env, order, {
      actor,
      idempotencyKey: request.headers.get("Idempotency-Key"),
      message: body?.message,
      mode: body?.mode || "reminder",
      templateName: body?.templateName,
      templateLanguage: body?.templateLanguage,
      templateParameters: body?.templateParameters,
    });

    return json({ soId, orderId: Number(order.id), ...payload }, payload.httpStatus || 200, request, env);
  } catch (error) {
    const mappedStatus = error?.code === "PT409" ? 409 : error?.code === "42501" ? 403 : null;
    const statusCode = mappedStatus || (Number(error?.statusCode) >= 400 && Number(error?.statusCode) < 600 ? Number(error.statusCode) : 502);
    return json({ message: error.message || "Unable to send WhatsApp message." }, statusCode, request, env);
  }
}

async function createImportJob(request, env) {
  const actor = await requireRoles(request, env, ORDER_ARCHIVE_MANAGEMENT_ROLES);
  if (!actor || !canManageOrderArchive(actor)) {
    return json({ message: "Internal Excel import access required" }, 403, request, env);
  }

  const body = await readJson(request);
  const previewToken = String(body?.previewToken || "").trim();
  const requestedProcessMode = String(body?.processMode || "").trim().toLowerCase();
  const previewRecord = previewToken ? await readImportPreviewById(env, previewToken) : null;
  const rawOrders = previewRecord ? previewRecord.orders : Array.isArray(body?.orders) ? body.orders : [];
  const fileName = String(body?.fileName || previewRecord?.fileName || "Excel").trim() || "Excel";
  const requestedChunkSize = normalizeImportChunkSize(body?.chunkSize);
  const actorRole = resolveImportActorRole(actor);
  const includeFinalStatuses = body?.includeFinalStatuses === true;
  const importSource = normalizeExcelImportSourceInput(body || {});
  if (importSource.error) {
    return json({ message: importSource.error }, 400, request, env);
  }
  const ordersToImport = (includeFinalStatuses
    ? rawOrders
    : rawOrders.filter((order) => isImportedOrderActionable(order?.importStatus || order?.status)))
    .map((order) => applyExcelImportSource(order, importSource));
  console.info("Excel import job create request", {
    fileName,
    previewTokenPresent: Boolean(previewToken),
    parsedRows: rawOrders.length,
    validOrders: ordersToImport.length,
    skippedBeforeImport: Math.max(0, rawOrders.length - ordersToImport.length),
    requestedChunkSize,
    requestedProcessMode,
    includeFinalStatuses,
    importSource: importSource.sourceChannel,
    actorRole,
  });
  if (!rawOrders.length) {
    return json({ message: "At least one Excel order is required" }, 400, request, env);
  }
  try {
    assertExcelImportRowLimit(rawOrders.length);
  } catch (error) {
    return json({ message: error.message, code: error.code }, error.statusCode || 413, request, env);
  }
  if (!ordersToImport.length) {
    return json({ message: "No active Excel orders were found to import" }, 400, request, env);
  }

  try {
    const result = await createPersistentImportJob({
      env,
      actor,
      actorRole,
      fileName,
      ordersToImport,
      requestedChunkSize,
      previewToken,
      requestedProcessMode,
      importSource,
      request,
    });
    return json({ message: "Import job created", job: result.job, backgroundQueued: result.backgroundQueued }, 201, request, env);
  } catch (error) {
    if (error?.code === "PT409" && String(error?.message || "").includes("IMPORT_PREVIEW_UNAVAILABLE")) {
      return json({ message: "Import preview is no longer available; upload a new preview", code: "IMPORT_PREVIEW_UNAVAILABLE" }, 409, request, env);
    }
    console.error("Import job create failed", {
      fileName,
      totalRows: ordersToImport.length,
      message: error?.message || String(error),
    });
    return json({ message: "Internal error", error: error?.message || "Import job failed" }, 500, request, env);
  }
}

async function getImportJob(request, jobId, env) {
  const actor = await requireRoles(request, env, ORDER_ARCHIVE_MANAGEMENT_ROLES);
  if (!actor || !canManageOrderArchive(actor)) {
    return json({ message: "Admin, customer service, operations manager, or Excel uploader access required" }, 403, request, env);
  }

  const job = await readImportJobById(env, jobId);
  if (!job) {
    return json({ message: "Import job not found" }, 404, request, env);
  }

  return json({ job }, 200, request, env);
}

async function processImportJob(request, jobId, env) {
  const actor = await requireRoles(request, env, ORDER_ARCHIVE_MANAGEMENT_ROLES);
  if (!actor || !canManageOrderArchive(actor)) {
    return json({ message: "Admin, customer service, operations manager, or Excel uploader access required" }, 403, request, env);
  }

  await readJson(request);
  try {
    const step = await processImportJobStep(env, jobId, {
      role: String(actor.role || "customer_service"),
      sub: Number(actor.sub || 0),
    });
    return json({ job: step.job }, 200, request, env);
  } catch (error) {
    const message = String(error?.message || error || "Import job failed").trim() || "Import job failed";
    if (message === "Import job not found") return json({ message, code: "IMPORT_JOB_NOT_FOUND" }, 404, request, env);
    return json({ message, job: await readImportJobById(env, jobId) }, 500, request, env);
  }
}

async function createPersistentImportJob({
  env,
  actor,
  actorRole,
  fileName,
  ordersToImport,
  requestedChunkSize,
  previewToken,
  requestedProcessMode,
  importSource,
  request,
}) {
  const jobId = buildImportJobId();
  const now = new Date().toISOString();
  const jobRow = {
      id: jobId,
      file_name: fileName,
      status: "pending",
      orders_json: [],
      total_rows: ordersToImport.length,
      processed_rows: 0,
      imported_count: 0,
      created_count: 0,
      updated_count: 0,
      archived_count: 0,
      restored_count: 0,
      unchanged_count: 0,
      skipped_count: 0,
      skipped_orders_json: [],
      last_error: "",
      created_by_user_id: Number(actor.sub || 0) || null,
      created_by_role: actorRole,
      created_at: now,
      updated_at: now,
  };

  const effectiveChunkSize = requestedChunkSize;
  const chunks = [];
  for (let index = 0; index < ordersToImport.length; index += effectiveChunkSize) {
    const chunkOrders = ordersToImport.slice(index, index + effectiveChunkSize).map((order, offset) => ({
      ...order,
      importMeta: { ...order.importMeta, importOrderIndex: index + offset + 1 },
    }));
    chunks.push({
      job_id: jobId,
      chunk_index: Math.floor(index / effectiveChunkSize),
      row_count: chunkOrders.length,
      orders_json: chunkOrders,
      created_at: now,
    });
  }
  const createdRow = await getDatabase(env).imports.createJob({ job: jobRow, chunks, previewId: previewToken });
  const job = createdRow ? mapImportJobRow(createdRow) : await readImportJobById(env, jobId);
  const allowBackgroundQueue = String(requestedProcessMode || "").toLowerCase() === "background";
  const backgroundQueued = allowBackgroundQueue ? await enqueueImportJobIfSupported(env, jobId) : false;
  await tryLogExcelImportAudit(env, request, {
    actor,
    job,
    action: AUDIT_ACTIONS.EXCEL_IMPORT_STARTED,
    metadata: { backgroundQueued, totalRows: ordersToImport.length, importSource: importSource.sourceChannel },
  });
  console.info("Excel import job created", {
    jobId,
    fileName,
    totalRows: ordersToImport.length,
    chunkSize: effectiveChunkSize,
    chunks: chunks.length,
    backgroundQueued,
    actorRole,
  });
  return { job, backgroundQueued, requestedProcessMode };
}

async function tryLogExcelImportAudit(env, request, entry) {
  try {
    await logExcelImportAudit(env, request, entry);
  } catch (error) {
    console.warn("Excel import audit log skipped", {
      action: entry?.action || "",
      jobId: entry?.job?.id || "",
      message: error?.message || String(error),
    });
  }
}

async function previewExcelUpload(request, env) {
  const actor = await requireRoles(request, env, ORDER_ARCHIVE_MANAGEMENT_ROLES);
  if (!actor || !canManageOrderArchive(actor)) {
    return json({ message: "Internal Excel upload access required" }, 403, request, env);
  }

  let formData;
  try {
    formData = await request.formData();
  } catch (error) {
    console.error("Failed to parse Excel upload form data", error);
    return json(
      {
        message: "تعذر قراءة ملف الرفع. أعد اختيار ملف Excel من الجهاز وحاول مرة أخرى.",
      },
      400,
      request,
      env
    );
  }

  const file = formData.get("file");
  if (!file || typeof file === "string") {
    return json({ message: "يرجى اختيار ملف Excel أولاً" }, 400, request, env);
  }

  const originalFileName = String(file.name || "data.xlsx").trim() || "data.xlsx";
  if (!/\.(xlsx|xlsm)$/i.test(originalFileName)) {
    return json({ message: "يرجى رفع ملف Excel بصيغة xlsx أو xlsm" }, 400, request, env);
  }

  try {
    assertExcelFileSize(file.size);
  } catch (error) {
    return json({ message: error.message, code: error.code }, error.statusCode || 413, request, env);
  }

  const arrayBuffer = await file.arrayBuffer();
  let preview;
  let installationReport;
  let previewToken;
  let actorRole;
  let r2FileUrl = null;
  try {
    preview = await parseExcelOrdersFromArrayBuffer(arrayBuffer, originalFileName);
    assertExcelImportRowLimit(preview?.summary?.totalRows || preview?.orders?.length || 0);
    installationReport = await parseInstallationWorkOrderReportFromArrayBuffer(arrayBuffer);
    previewToken = buildImportPreviewId();
    actorRole = resolveImportActorRole(actor);
    const encodedOrders = await encodeJsonArrayForStorage(Array.isArray(preview?.orders) ? preview.orders : []);

    // حفظ الملف في R2 بشكل آمن
    try {
      const fileBuffer = new Uint8Array(arrayBuffer);
      const timestamp = new Date().toISOString().split('T')[0];
      const r2FileName = `${previewToken}-${timestamp}-${originalFileName}`;
      const r2Result = await uploadExcelToStorage(env, fileBuffer, r2FileName);
      r2FileUrl = r2Result.url;
      console.info("Excel file uploaded to R2", { fileName: r2FileName, url: r2FileUrl });
    } catch (storageError) {
      console.warn("R2 upload failed, continuing with database storage only", storageError?.message);
      // لا نرجع خطأ هنا - نستمر مع حفظ قاعدة البيانات
    }

    const now = new Date().toISOString();
    await getDatabase(env).imports.createPreview({
      id: previewToken,
      fileName: originalFileName,
      orders: JSON.parse(encodedOrders),
      createdByUserId: Number(actor.sub || 0) || null,
      createdByRole: actorRole,
      now,
    });

    console.info("Excel preview parsed", {
      fileName: originalFileName,
      fileSize: Number(file.size || 0),
      sheets: Number(preview?.summary?.sheetCount || 0),
      parsedRows: Number(preview?.summary?.totalRows || 0),
      validOrders: Number(preview?.summary?.validOrders || 0),
      invalidRows: Number(preview?.summary?.invalidRows || 0),
      deduplicatedRows: Number(preview?.summary?.deduplicatedRows || 0),
      validationErrors: (Array.isArray(preview?.invalidRows) ? preview.invalidRows : []).slice(0, 10),
      r2Uploaded: !!r2FileUrl,
      r2FileUrl,
      actorId: Number(actor?.sub || 0) || null,
      actorRole,
    });
  } catch (error) {
    console.error("Excel preview upload failed", {
      fileName: originalFileName,
      actorId: Number(actor?.sub || 0) || null,
      actorRole: resolveImportActorRole(actor),
      message: error?.message || String(error),
      stack: error?.stack || null,
    });
    const statusCode = Number(error?.statusCode || 500);
    return json(
      {
        message: statusCode === 413 ? error.message : "تعذر تجهيز معاينة ملف Excel حالياً. حاول مرة أخرى بعد قليل.",
        code: error?.code || "EXCEL_PREVIEW_FAILED",
      },
      statusCode,
      request,
      env
    );
  }

  return json(
    {
      message: "تمت قراءة ملف Excel بنجاح",
      originalFileName,
      savedFileName: originalFileName,
      fileName: originalFileName,
      preview: {
        ...preview,
        orders: [],
        previewToken,
        installationSummary: installationReport?.summary || null,
        analytics: installationReport?.analytics || null,
      },
    },
    200,
    request,
    env
  );
}

async function insertServiceOrderRecord(env, normalized, createdByUserId, auditEntry, options = {}) {
  const initialStatus = normalizeImportedOrderStatus(normalized.importStatus);
  const scheduledTime = ["scheduled", "completed"].includes(initialStatus) ? normalized.preferredTime : "";
  const returnPhase = initialStatus === "return_request" ? "open" : "none";
  const returnStartedAt = returnPhase === "open" ? new Date().toISOString() : "";
  const returnSource = returnPhase === "open" ? "excel_import" : "";
  const zamilStatus = String(normalized.externalStatus || normalized.importStatus || "").trim();
  const canceledAt =
    initialStatus === "canceled" && normalized.preferredDate
      ? `${normalized.preferredDate}T${normalized.preferredTime || "09:00"}:00`
      : null;
  const completedAt =
    initialStatus === "completed" && normalized.preferredDate
      ? `${normalized.preferredDate}T${normalized.preferredTime || "09:00"}:00`
      : null;
  const assignmentTarget = resolveImportedTechnicianTarget(normalized, {
    assignmentPolicyMode: options.assignmentPolicyMode,
    technicianCodeLookup: options.technicianCodeLookup,
    autoAssignmentContext: options.autoAssignmentContext,
    assignmentSettings: options.assignmentSettings,
    allowExcelCodeAssignment: options.allowExcelCodeAssignment === true,
    allowCityFallback: options.allowCityFallback === true,
  });
  const explicitTechnicianId = options.assignmentPolicyMode ? 0 : Number(normalized.technicianId || normalized.technician_id || 0);
  const explicitTechnician = Number.isInteger(explicitTechnicianId) && explicitTechnicianId > 0
    ? await env.DB.prepare("SELECT id, name FROM technicians WHERE id = ?").bind(explicitTechnicianId).first()
    : null;
  if (explicitTechnicianId && !explicitTechnician) {
    throw new Error("Technician not found");
  }
  const linkedTechnician = explicitTechnician || assignmentTarget.technician;
  if(getDatabase(env).provider==='supabase'&&isZamilSourceInput(normalized)) {
    const result=await createZamilCaptureService({database:getDatabase(env),env}).ingest({workOrderId:normalized.woId,
      actor:{sub:createdByUserId,role:auditEntry?.actor||'system'},technicianId:linkedTechnician?.id||null,
      importSource:String(normalized.importSource||'excel')});
    return Number(result.order.id);
  }
  const assignmentAuditEntry = buildImportedAssignmentAuditEntry(
    normalized,
    linkedTechnician,
    explicitTechnician ? "manual_customer_service" : assignmentTarget.source,
    assignmentTarget.assignmentMatch
  );

  const cityResolution = options.assignmentPolicyMode ? options.assignmentCityResolver.resolveOrder(normalized) : null;
  const created = await env.DB.prepare(
    `INSERT INTO service_orders (
      customer_name, request_number, phone, secondary_phone, whatsapp_phone, district, city, address, address_text,
      landmark, map_link, ac_type, service_category, standard_duration_minutes, work_type, ac_count, status, priority, delivery_type,
      preferred_date, preferred_time, scheduled_date, scheduled_time, coordination_note, source, closure_policy, notes, customer_action,
      reschedule_reason, cancellation_reason, canceled_at, completed_at, technician_id, copper_meters, base_included,
      extras_total, service_items_json, audit_log_json, created_by_user_id, import_source, external_order_id,
      external_work_order_id, zamil_status, return_phase, return_started_at, return_deadline, return_source${options.assignmentPolicyMode ? ", city_code" : ""}, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${options.assignmentPolicyMode ? "?, " : ""}CURRENT_TIMESTAMP)`
  )
    .bind(
      normalized.customerName,
      normalized.requestNumber,
      normalizeSaudiPhoneNumber(normalized.phone),
      normalizeSaudiPhoneNumber(normalized.secondaryPhone),
      normalizeSaudiPhoneNumber(normalized.whatsappPhone),
      normalized.district,
      normalized.city,
      normalized.mapLink,
      normalized.addressText,
      normalized.landmark,
      normalized.mapLink,
      normalized.primaryAcType,
      "internal_request",
      1,
      normalized.workType || normalized.serviceSummary,
      normalized.totalQuantity,
      initialStatus,
      normalized.priority,
      normalized.deliveryType,
      normalized.preferredDate,
      normalized.preferredTime,
      normalized.preferredDate,
      scheduledTime,
      "",
      normalized.sourceChannel,
      String(normalized.closurePolicy || "provider_otp"),
      normalized.notes,
      "none",
      "",
      "",
      canceledAt,
      completedAt,
      linkedTechnician?.id || null,
      0,
      false,
      0,
      JSON.stringify(normalized.acDetails),
      JSON.stringify(
        [
          {
            id: `audit-${Date.now()}`,
            type: "created",
            actor: String(auditEntry?.actor || "customer_service"),
            message: String(auditEntry?.message || `تم إنشاء الطلب ${normalized.requestNumber}.`),
            createdAt: new Date().toISOString(),
          },
          assignmentAuditEntry,
        ].filter(Boolean)
      ),
      Number(createdByUserId),
      String(normalized.importSource || normalized.sourceChannel || "excel").trim(),
      String(normalized.soId || normalized.requestNumber || "").trim(),
      String(normalized.woId || "").trim(),
      zamilStatus,
      returnPhase,
      returnStartedAt,
      returnDeadlineValue("", returnStartedAt),
      returnSource,
      ...(options.assignmentPolicyMode ? [cityResolution.action === "resolved" ? cityResolution.cityCode : null] : [])
    )
    .run();

  if (linkedTechnician?.id && options.autoAssignmentContext) {
    registerAutoAssignedOrderLoad(options.autoAssignmentContext, normalized, linkedTechnician.id);
  }

  if (normalized.zamilHistory?.version===1) await getDatabase(env).serviceOrders.updateById(created.meta.last_row_id, {zamil_history_json:normalized.zamilHistory});
  return created.meta.last_row_id;
}

async function readArchivedServiceOrderRowById(env, archiveId) {
  const normalizedArchiveId = Number(archiveId);
  if (!Number.isInteger(normalizedArchiveId) || normalizedArchiveId <= 0) return null;
  return getDatabase(env).orderArchives.getById(normalizedArchiveId);
}

async function restoreArchivedServiceOrder(env, archiveId) {
  const normalizedArchiveId = Number(archiveId);
  if (!Number.isInteger(normalizedArchiveId) || normalizedArchiveId <= 0) {
    return null;
  }

  const restored = await getDatabase(env).orderArchives.restoreById(normalizedArchiveId);
  const restoredOrderId = Number(restored?.order_id || restored?.orderId || 0);
  return restored?.outcome === "restored" && restoredOrderId ? { orderId: restoredOrderId } : null;
}

function getRiyadhTodayString() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function shiftRiyadhDateString(dateValue = getRiyadhTodayString(), offsetDays = 0) {
  const normalizedDate = String(dateValue || "").trim() || getRiyadhTodayString();
  const base = new Date(`${normalizedDate}T12:00:00+03:00`);
  if (Number.isNaN(base.getTime())) {
    return getRiyadhTodayString();
  }

  base.setUTCDate(base.getUTCDate() + Number(offsetDays || 0));
  return base.toISOString().slice(0, 10);
}

function buildOperationsNewOrderNotification(normalized) {
  return buildNewOrderNotification(normalized, getRiyadhTodayString());
}

function mergeImportedOrderStatus(currentStatus, incomingStatus) {
  const normalizedCurrent = ["pending", "scheduled", "in_transit", "completed", "canceled"].includes(
    String(currentStatus || "").trim()
  )
    ? String(currentStatus || "").trim()
    : "pending";
  const normalizedIncoming = normalizeImportedOrderStatus(incomingStatus);

  if (normalizedCurrent === "canceled") {
    return normalizedCurrent;
  }

  if (normalizedIncoming === "return_request") {
    return "return_request";
  }

  if (normalizedCurrent === "completed") {
    return normalizedCurrent;
  }

  if (["completed", "canceled"].includes(normalizedIncoming)) {
    return normalizedIncoming;
  }

  const statusRank = {
    pending: 1,
    scheduled: 2,
    in_transit: 3,
  };

  return (statusRank[normalizedIncoming] || 0) > (statusRank[normalizedCurrent] || 0)
    ? normalizedIncoming
    : normalizedCurrent;
}

async function syncExistingServiceOrderFromIncomingData(env, existingOrderId, normalized, actor = {}, options = {}) {
  const orderId = Number(existingOrderId);
  if(getDatabase(env).provider==='supabase'&&isZamilSourceInput(normalized)) {
    const database=getDatabase(env);const current=await database.serviceOrders.getById(orderId);
    if(!current)return null;
    const result=await createZamilCaptureService({database,env}).ingest({workOrderId:current.external_work_order_id||normalized.woId,existing:current,actor});
    return {action:result.action==='updated'?'updated_existing':'unchanged_existing',order:await readServiceOrderById(env,orderId),previousStatus:current.status,nextStatus:result.order.status};
  }
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return null;
  }

  const existingOrder = await readServiceOrderById(env, orderId);
  if (!existingOrder) {
    return null;
  }

  if (normalized.zamilHistory?.version===1) {
    await getDatabase(env).serviceOrders.updateById(orderId, {zamil_history_json:mergeZamilHistory(existingOrder.zamilHistory,normalized.zamilHistory)});
  }
  const actorRole = String(actor.role || actor.actor || "system").trim() || "system";
  const previousStatus = String(existingOrder.status || "pending").trim() || "pending";
  const nextStatus = mergeImportedOrderStatus(previousStatus, normalized.importStatus);
  const nextReturnPhase = nextStatus === "return_request" ? "open" : String(existingOrder.returnPhase || existingOrder.return_phase || "none").trim();
  const nextReturnStartedAt =
    nextStatus === "return_request"
      ? String(existingOrder.returnStartedAt || existingOrder.return_started_at || "").trim() || new Date().toISOString()
      : String(existingOrder.returnStartedAt || existingOrder.return_started_at || "").trim();
  const nextReturnSource =
    nextStatus === "return_request"
      ? String(existingOrder.returnSource || existingOrder.return_source || "").trim() || "excel_import"
      : String(existingOrder.returnSource || existingOrder.return_source || "").trim();
  const nextZamilStatus = String(normalized.externalStatus || normalized.importStatus || existingOrder.zamilStatus || existingOrder.zamil_status || "").trim();
  const nextPreferredDate = normalized.preferredDate || existingOrder.preferredDate || existingOrder.scheduledDate || "";
  const nextPreferredTime = normalized.preferredTime || existingOrder.preferredTime || existingOrder.scheduledTime || "";
  const shouldRefreshSchedule = !existingOrder.technicianId && !String(existingOrder.coordinationNote || "").trim();
  // Zamil is the source of truth for schedule dates: a real Zamil date (not the
  // engine's "today" fallback) always replaces the stored date on open orders.
  const zamilAuthoritativeDate = resolveZamilAuthoritativeScheduleDate(normalized, previousStatus);
  const nextScheduledDate = zamilAuthoritativeDate
    ? zamilAuthoritativeDate
    : shouldRefreshSchedule
      ? normalized.preferredDate || existingOrder.scheduledDate || nextPreferredDate
      : existingOrder.scheduledDate || nextPreferredDate;
  const nextScheduledTime = shouldRefreshSchedule
    ? normalized.preferredTime || existingOrder.scheduledTime || nextPreferredTime
    : existingOrder.scheduledTime || nextPreferredTime;
  const nextReferences = {
    idRef: normalized.idRef || existingOrder.requestNumber || existingOrder.soId,
    soId: normalized.soId || existingOrder.soId || normalized.requestNumber,
    woId: normalized.woId || existingOrder.woId,
  };
  const nextNotes = mergeImportedNotes(existingOrder.notes, normalized.notes, nextReferences);
  const nextDeliveryType = normalizeDeliveryType(normalized.deliveryType || existingOrder.deliveryType || "none");
  const nextSource = normalized.sourceChannel || existingOrder.source || "manual";
  const nextPriority = nextDeliveryType === "none" ? existingOrder.priority || normalized.priority || "normal" : "urgent";
  const nextCompletedAt =
    nextStatus === "completed"
      ? existingOrder.completedAt || `${nextPreferredDate || new Date().toISOString().slice(0, 10)}T${nextPreferredTime || "09:00"}:00`
      : null;
  const nextCanceledAt =
    nextStatus === "canceled"
      ? existingOrder.canceledAt || `${nextPreferredDate || new Date().toISOString().slice(0, 10)}T${nextPreferredTime || "09:00"}:00`
      : null;
  const assignmentTarget = resolveImportedTechnicianTarget(normalized, {
    assignmentPolicyMode: options.assignmentPolicyMode,
    technicianCodeLookup: options.technicianCodeLookup,
    autoAssignmentContext: options.autoAssignmentContext,
    assignmentSettings: options.assignmentSettings,
    allowExcelCodeAssignment: options.allowExcelCodeAssignment === true,
    allowCityFallback: options.allowCityFallback === true,
  });
  const linkedTechnician = Number(existingOrder.technicianId || 0) > 0
    ? await env.DB.prepare("SELECT id, name, user_id FROM technicians WHERE id = ?").bind(Number(existingOrder.technicianId)).first()
    : assignmentTarget.technician;
  const nextTechnicianId = retainImportedAssignment(existingOrder.technicianId, linkedTechnician?.id);
  const nextImportedWorkType = normalized.workType || normalized.serviceSummary || existingOrder.workType;
  const nextServiceCategory = inferServiceCategory(nextImportedWorkType);
  const nextServiceItemsJson = (normalized.acDetails || []).length
    ? JSON.stringify(normalized.acDetails)
    : JSON.stringify(existingOrder.acDetails || []);
  const nextValues = {
    customerName: existingOrder.customerName,
    phone: normalizeSaudiPhoneNumber(normalized.phone || existingOrder.phone),
    secondaryPhone: normalizeSaudiPhoneNumber(normalized.secondaryPhone || existingOrder.secondaryPhone),
    whatsappPhone: normalizeSaudiPhoneNumber(normalized.whatsappPhone || normalized.phone || existingOrder.whatsappPhone || existingOrder.phone),
    district: existingOrder.district,
    city: existingOrder.city,
    addressText: existingOrder.addressText,
    landmark: existingOrder.landmark,
    mapLink: existingOrder.mapLink || existingOrder.address,
    acType: existingOrder.acType || normalized.primaryAcType || "split",
    serviceCategory: nextServiceCategory,
    workType: nextImportedWorkType,
    acCount: Math.max(1, Number(normalized.totalQuantity) || Number(existingOrder.acCount) || 1),
    status: nextStatus,
    priority: nextPriority,
    deliveryType: nextDeliveryType,
    preferredDate: nextPreferredDate,
    preferredTime: nextPreferredTime,
    scheduledDate: nextScheduledDate,
    scheduledTime: nextScheduledTime,
    source: nextSource,
    notes: nextNotes,
    canceledAt: nextCanceledAt,
    completedAt: nextCompletedAt,
    technicianId: nextTechnicianId,
    serviceItemsJson: nextServiceItemsJson,
    externalOrderId: String(normalized.soId || normalized.requestNumber || existingOrder.soId || "").trim(),
    externalWorkOrderId: String(normalized.woId || existingOrder.woId || "").trim(),
    zamilStatus: nextZamilStatus,
    returnPhase: nextReturnPhase,
    returnStartedAt: nextReturnStartedAt,
    returnSource: nextReturnSource,
  };
  const hasDataChanges =
    String(existingOrder.customerName || "") !== String(nextValues.customerName || "") ||
    String(existingOrder.phone || "") !== String(nextValues.phone || "") ||
    String(existingOrder.secondaryPhone || "") !== String(nextValues.secondaryPhone || "") ||
    String(existingOrder.whatsappPhone || "") !== String(nextValues.whatsappPhone || "") ||
    String(existingOrder.district || "") !== String(nextValues.district || "") ||
    String(existingOrder.city || "") !== String(nextValues.city || "") ||
    String(existingOrder.addressText || "") !== String(nextValues.addressText || "") ||
    String(existingOrder.landmark || "") !== String(nextValues.landmark || "") ||
    String(existingOrder.mapLink || existingOrder.address || "") !== String(nextValues.mapLink || "") ||
    String(existingOrder.acType || "") !== String(nextValues.acType || "") ||
    String(existingOrder.serviceCategory || "") !== String(nextValues.serviceCategory || "") ||
    String(existingOrder.workType || "") !== String(nextValues.workType || "") ||
    Number(existingOrder.acCount || 0) !== Number(nextValues.acCount || 0) ||
    String(existingOrder.status || "") !== String(nextValues.status || "") ||
    String(existingOrder.priority || "") !== String(nextValues.priority || "") ||
    String(existingOrder.deliveryType || "") !== String(nextValues.deliveryType || "") ||
    String(existingOrder.preferredDate || "") !== String(nextValues.preferredDate || "") ||
    String(existingOrder.preferredTime || "") !== String(nextValues.preferredTime || "") ||
    String(existingOrder.scheduledDate || "") !== String(nextValues.scheduledDate || "") ||
    String(existingOrder.scheduledTime || "") !== String(nextValues.scheduledTime || "") ||
    String(existingOrder.source || "") !== String(nextValues.source || "") ||
    String(existingOrder.notes || "") !== String(nextValues.notes || "") ||
    String(existingOrder.canceledAt || "") !== String(nextValues.canceledAt || "") ||
    String(existingOrder.completedAt || "") !== String(nextValues.completedAt || "") ||
    String(existingOrder.zamilStatus || existingOrder.zamil_status || "") !== String(nextValues.zamilStatus || "") ||
    String(existingOrder.returnPhase || existingOrder.return_phase || "") !== String(nextValues.returnPhase || "") ||
    String(existingOrder.returnStartedAt || existingOrder.return_started_at || "") !== String(nextValues.returnStartedAt || "") ||
    String(existingOrder.returnSource || existingOrder.return_source || "") !== String(nextValues.returnSource || "") ||
    Number(existingOrder.technicianId || 0) !== Number(nextValues.technicianId || 0) ||
    JSON.stringify(existingOrder.acDetails || []) !== nextValues.serviceItemsJson;
  const assignmentAuditEntry =
    nextTechnicianId && Number(existingOrder.technicianId || 0) !== Number(nextTechnicianId || 0)
      ? buildImportedAssignmentAuditEntry(
          normalized,
          linkedTechnician,
          assignmentTarget.source,
          assignmentTarget.assignmentMatch
        )
      : null;
  const nextAuditLog = hasDataChanges
    ? normalizeAuditLogEntries([
        ...normalizeAuditLogEntries(existingOrder.auditLog),
        {
          type: "sync",
          actor: actorRole,
          message:
            previousStatus === nextStatus
              ? `تم تحديث الطلب ${existingOrder.requestNumber} ببيانات واردة من ${normalized.sourceChannel || actorRole}.`
              : `تم تحديث الطلب ${existingOrder.requestNumber} ببيانات واردة من ${normalized.sourceChannel || actorRole} وتغيرت الحالة من ${mapOrderStatusLabel(previousStatus)} إلى ${mapOrderStatusLabel(nextStatus)}.`,
          createdAt: new Date().toISOString(),
        },
        zamilAuthoritativeDate && String(existingOrder.scheduledDate || "") !== zamilAuthoritativeDate
          ? {
              type: "zamil_date_sync",
              actor: "system",
              source: "zamil",
              message: `تم تحديث تاريخ الطلب من موقع الزامل من ${existingOrder.scheduledDate || "بدون تاريخ"} إلى ${zamilAuthoritativeDate}.`,
              createdAt: new Date().toISOString(),
            }
          : null,
        assignmentAuditEntry,
      ].filter(Boolean))
    : normalizeAuditLogEntries(existingOrder.auditLog);

  if (hasDataChanges) {
    await env.DB.prepare(
      `UPDATE service_orders
       SET customer_name = ?, phone = ?, secondary_phone = ?, whatsapp_phone = ?, district = ?, city = ?, address = ?,
           address_text = ?, landmark = ?, map_link = ?, ac_type = ?, service_category = ?, work_type = ?, ac_count = ?,
           status = ?, priority = ?, delivery_type = ?, preferred_date = ?, preferred_time = ?, scheduled_date = ?,
           scheduled_time = ?, source = ?, notes = ?, canceled_at = ?, completed_at = ?, technician_id = ?, service_items_json = ?,
           audit_log_json = ?, import_source = ?, external_order_id = ?, external_work_order_id = ?, zamil_status = ?,
           return_phase = ?, return_started_at = ?, return_source = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(
        nextValues.customerName,
        nextValues.phone,
        nextValues.secondaryPhone,
        nextValues.whatsappPhone,
        nextValues.district,
        nextValues.city,
        nextValues.mapLink,
        nextValues.addressText,
        nextValues.landmark,
        nextValues.mapLink,
        nextValues.acType,
        nextValues.serviceCategory,
        nextValues.workType,
        nextValues.acCount,
        nextValues.status,
        nextValues.priority,
        nextValues.deliveryType,
        nextValues.preferredDate,
        nextValues.preferredTime,
        nextValues.scheduledDate,
        nextValues.scheduledTime,
        nextValues.source,
        nextValues.notes,
        nextValues.canceledAt,
        nextValues.completedAt,
        nextValues.technicianId,
        nextValues.serviceItemsJson,
        JSON.stringify(nextAuditLog),
        String(normalized.importSource || normalized.sourceChannel || "excel").trim(),
        nextValues.externalOrderId,
        nextValues.externalWorkOrderId,
        nextValues.zamilStatus,
        nextValues.returnPhase,
        nextValues.returnStartedAt,
        nextValues.returnSource,
        orderId
      )
      .run();

    if (!existingOrder.technicianId && nextTechnicianId && options.autoAssignmentContext) {
      registerAutoAssignedOrderLoad(options.autoAssignmentContext, normalized, nextTechnicianId);
    }
  }

  if (options.notify !== false) {
    if (!options.assignmentPolicyMode && hasDataChanges && !["completed", "canceled"].includes(nextStatus)) {
      await notifyUsersAboutTechnicianAssignmentReview(env, normalized, orderId, {
        technicianCodeLookup: options.technicianCodeLookup,
      });
    }

    if (actorRole === "customer_service" && previousStatus !== nextStatus) {
      await notifyOperationsManagersAboutStatusChange(
        env,
        "Order status updated",
        `Task ${normalized.requestNumber || existingOrder.requestNumber} was synchronized. Status: ${String(nextStatus)}.`,
        orderId
      );
    }

    if (actorRole === "operations_manager" && previousStatus !== nextStatus) {
      await notifyUsersByRoles(
        env,
        ["admin", "customer_service"],
        "Order status updated",
        `Task ${normalized.requestNumber || existingOrder.requestNumber} was synchronized. Status: ${String(nextStatus)}.`,
        orderId
      );
    }

    if (actorRole === "excel_uploader" && hasDataChanges) {
      const reference = normalized.requestNumber || existingOrder.requestNumber;
      await notifyUsersByRoles(
        env,
        ["admin", "operations_manager", "customer_service", "excel_uploader"],
        "Order updated from Excel",
        `Task ${reference} was updated from an Excel upload.`,
        orderId,
        "order_update"
      );

      const technicianUserId = Number(linkedTechnician?.userId || linkedTechnician?.user_id || 0);
      if (technicianUserId) {
        await createNotification(
          env,
          technicianUserId,
          "Task updated from Excel",
          await buildTechnicianTaskNotificationBody(
            env,
            linkedTechnician.id,
            `Task ${reference} in your task list was updated from Excel.`
          ),
          "assignment",
          orderId
        );
      }
    }
  }

  const order = await readServiceOrderById(env, orderId);
  return {
    action: hasDataChanges ? "updated_existing" : "unchanged_existing",
    order,
    previousStatus,
    nextStatus,
  };
}

async function syncArchivedServiceOrderFromIncomingData(env, archiveId, normalized, actor = {}, options = {}) {
  const archivedRow = await readArchivedServiceOrderRowById(env, archiveId);
  if (!archivedRow) {
    return null;
  }

  if(getDatabase(env).provider==='supabase'&&(isZamilSourceInput(normalized)||isZamilSourceInput(archivedRow))) {
    const result=await createZamilCaptureService({database:getDatabase(env),env}).restoreArchive(archivedRow,actor);
    return {action:'restored_existing',order:await readServiceOrderById(env,result.order.id),previousStatus:archivedRow.status,nextStatus:result.order.status,restoredFromArchive:true};
  }

  const restored = await restoreArchivedServiceOrder(env, archiveId);
  if (!restored?.orderId) {
    return null;
  }

  await getDatabase(env).serviceOrders.updateById(Number(restored.orderId), {
    status: "pending",
    completed_at: null,
    canceled_at: null,
  });

  const syncResult = await syncExistingServiceOrderFromIncomingData(env, restored.orderId, normalized, actor, options);
  return {
    ...syncResult,
    action: syncResult?.action === "unchanged_existing" ? "restored_unchanged" : "restored_existing",
    restoredFromArchive: true,
  };
}
async function createTechnician(request, env) {
  const manager = await requireRoles(request, env, ["admin", "operations_manager", "technician"]);
  if (!manager) {
    return json({ message: "Technician management access required" }, 403, request, env);
  }

  const actingManager = manager.role === "technician"
    ? await readTechnicianByUserId(env, Number(manager.sub))
    : null;
  if (
    manager.role === "technician" &&
    (!actingManager || String(actingManager.team_role || "manager") !== "manager" || actingManager.manager_technician_id)
  ) {
    return json({ message: "Only a regional technician manager can create team technicians" }, 403, request, env);
  }

  const body = await readJson(request);
  const firstName = String(body.firstName || "").trim();
  const lastName = String(body.lastName || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const phone = normalizeSaudiPhoneNumber(body.phone);
  const password = String(body.password || "").trim();
  const coverageKeys = actingManager
    ? normalizeTechnicianCoverageKeys(actingManager.coverage_json || actingManager.zone || "")
    : normalizeTechnicianCoverageKeys(body.coverageKeys || body.regions || body.region || body.cityCoverage || "");
  const excelTechnicianCode = normalizeExcelTechnicianCodeField(
    body.excelTechnicianCode || body.technicianCode || body.techId || body.techCode || ""
  );
  const region = coverageKeys[0] || "";
  const rawNotes = String(body.notes || "").trim();
  const availabilityByCoverage = normalizeTechnicianCoverageAvailability(body.availabilityByCoverage, coverageKeys);
  const notes = writeTechnicianCoverageAvailability(rawNotes, availabilityByCoverage);
  const status = normalizeTechnicianStatus(body.status);

  if (!firstName || !lastName || !email || !phone || password.length < 8 || !coverageKeys.length || (!actingManager && !excelTechnicianCode)) {
    return json({ message: actingManager ? "All technician fields are required" : "All technician fields and the Excel technician code are required" }, 400, request, env);
  }

  let newTeamRole = actingManager ? "member" : "manager";
  let newManagerTechnicianId = actingManager ? Number(actingManager.id) : null;
  if (!actingManager && String(body.teamRole || "manager") === "member") {
    const requestedManagerId = Number(body.managerTechnicianId || 0);
    if (!requestedManagerId) {
      return json({ message: "Choose a valid regional team manager for this technician" }, 400, request, env);
    }
    const requestedManager = await readTechnicianAccountById(env, requestedManagerId);
    if (!requestedManager || String(requestedManager.team_role || "manager") !== "manager" || requestedManager.manager_technician_id) {
      return json({ message: "The selected technician is not a regional team manager" }, 400, request, env);
    }
    newTeamRole = "member";
    newManagerTechnicianId = requestedManagerId;
  }

  const existing = await readApplicationUserByEmail(env, email);

  if (existing) {
    return json({ message: "This email is already registered" }, 409, request, env);
  }

  const duplicateCode = excelTechnicianCode
    ? await findManagedTechnicianExcelCodeConflict(env, excelTechnicianCode, 0)
    : null;
  if (duplicateCode) {
    return json({ message: `Excel technician code ${duplicateCode.code} is already linked to another technician` }, 409, request, env);
  }

  const userName = `${firstName} ${lastName}`.trim();
  const managedAuthEnabled = isManagedAuthLifecycleEnabled(env);
  let authUserId = "";
  if (managedAuthEnabled) {
    const authResult = await supabaseAdminAuth.createIdentity(env, {
      email,
      password,
      role: "technician",
      workspaceRoles: ["technician"],
      status: "active",
    });
    if (!authResult.ok) return managedAuthFailureResponse(authResult, request, env);
    authUserId = String(authResult.user?.id || "").trim();
    if (!authUserId) return managedAuthFailureResponse({ kind: "provider" }, request, env);
  }

  let userId = 0;
  try {
    const passwordHash = managedAuthEnabled
      ? SUPABASE_AUTH_MANAGED_PASSWORD_HASH
      : await hashPassword(password, email);
    const created = await getDatabase(env).identity.createManagedTechnicianAccount({
      name: userName,
      email,
      passwordHash,
      role: "technician",
      userStatus: "active",
      authUserId,
      workspaceRoles: ["technician"],
      phone,
      zone: region,
      coverageKeys,
      technicianStatus: status,
      notes,
      excelTechnicianCode,
      managerTechnicianId: newManagerTechnicianId,
      teamRole: newTeamRole,
    });
    userId = Number(created?.user_id || 0);
    if (!userId) throw new Error("Technician user id was not returned");

    const technician = await readTechnicianByUserId(env, userId);

    await writeAuditLog(env, request, {
      eventType: AUDIT_EVENT_TYPES.USER_CREATED,
      actor: manager,
      action: AUDIT_ACTIONS.USER_CREATED,
      targetType: "technician",
      targetId: String(technician?.id || userId),
      targetLabel: userName,
      after: {
        userId,
        technicianId: Number(technician?.id || 0) || null,
        teamRole: newTeamRole,
        managerTechnicianId: newManagerTechnicianId,
      },
      metadata: {
        createdByRegionalManager: Boolean(actingManager),
      },
    });

    return json(
      {
        user: {
          id: userId,
          firstName,
          lastName,
          name: userName,
          email,
          phone,
          role: "technician",
          authManaged: managedAuthEnabled,
          technicianId: technician ? String(technician.id) : String(userId),
          region,
          coverageKeys,
          notes,
          excelTechnicianCode,
        },
        technician: mapTechnician(technician || {
          id: userId,
          user_id: userId,
          name: userName,
          phone,
          zone: region,
          status,
        }),
      },
      201,
      request,
      env
    );
  } catch {
    await cleanupManagedAccountCreation(env, { userId, authUserId });
    return json({ message: "Unable to create technician account" }, 500, request, env);
  }
}

async function updateTechnician(request, technicianId, env) {
  const manager = await requireRoles(request, env, ["admin", "operations_manager", "technician"]);
  if (!manager) {
    return json({ message: "Technician management access required" }, 403, request, env);
  }

  const id = Number(technicianId);
  if (!Number.isInteger(id) || id <= 0) {
    return json({ message: "Invalid technician id" }, 400, request, env);
  }

  const existing = await readTechnicianAccountById(env, id);

  if (!existing) {
    return json({ message: "Technician not found" }, 404, request, env);
  }

  const actingManager = manager.role === "technician"
    ? await readTechnicianByUserId(env, Number(manager.sub))
    : null;
  if (manager.role === "technician") {
    const canManageMember =
      actingManager &&
      String(actingManager.team_role || "manager") === "manager" &&
      !actingManager.manager_technician_id &&
      String(existing.team_role || "") === "member" &&
      Number(existing.manager_technician_id || 0) === Number(actingManager.id);
    if (!canManageMember) {
      return json({ message: "You can only update technicians in your regional team" }, 403, request, env);
    }
  }

  const body = await readJson(request);

  let teamRole = existing.team_role || "manager";
  let managerTechnicianId = Number(existing.manager_technician_id || 0) || null;
  if (manager.role !== "technician" && (body.teamRole !== undefined || body.managerTechnicianId !== undefined)) {
    const requestedTeamRole = String(body.teamRole ?? teamRole) === "member" ? "member" : "manager";
    const requestedManagerId = requestedTeamRole === "member" ? Number(body.managerTechnicianId || 0) : 0;

    if (requestedTeamRole === "member") {
      if (!requestedManagerId || requestedManagerId === id) {
        return json({ message: "Choose a valid regional team manager for this technician" }, 400, request, env);
      }
      const newManager = await readTechnicianAccountById(env, requestedManagerId);
      if (!newManager || String(newManager.team_role || "manager") !== "manager" || newManager.manager_technician_id) {
        return json({ message: "The selected technician is not a regional team manager" }, 400, request, env);
      }
    }

    const isDemotingManager =
      requestedTeamRole === "member" &&
      String(existing.team_role || "manager") === "manager" &&
      !existing.manager_technician_id;
    if (isDemotingManager) {
      const remainingMember = await readTechnicianChild(env, id);
      if (remainingMember) {
        return json({ message: "Reassign this manager's team members before changing their role" }, 409, request, env);
      }
    }

    teamRole = requestedTeamRole;
    managerTechnicianId = requestedTeamRole === "member" ? requestedManagerId : null;
  }

  const firstName = String(body.firstName || "").trim();
  const lastName = String(body.lastName || "").trim();
  const email = String(body.email || existing.email || "").trim().toLowerCase();
  const phone = normalizeSaudiPhoneNumber(body.phone ?? existing.phone);
  const coverageKeys = manager.role === "technician"
    ? normalizeTechnicianCoverageKeys(actingManager.coverage_json || actingManager.zone || "")
    : normalizeTechnicianCoverageKeys(
        body.coverageKeys ?? body.regions ?? body.region ?? body.cityCoverage ?? existing.coverage_json ?? existing.zone ?? ""
      );
  const excelTechnicianCode = normalizeExcelTechnicianCodeField(
    body.excelTechnicianCode ?? body.technicianCode ?? body.techId ?? body.techCode ?? existing.excel_technician_code
  );
  const region = coverageKeys[0] || "";
  const rawNotes = String(body.notes ?? existing.notes ?? "").trim();
  const availabilityByCoverage =
    body.availabilityByCoverage !== undefined
      ? normalizeTechnicianCoverageAvailability(body.availabilityByCoverage, coverageKeys)
      : readTechnicianCoverageAvailability(existing.notes);
  const notes = writeTechnicianCoverageAvailability(rawNotes, availabilityByCoverage);
  const status = normalizeTechnicianStatus(body.status ?? existing.status);
  const password = String(body.password || "").trim();
  const name =
    `${firstName || existing.name.split(" ").slice(0, -1).join(" ")} ${lastName || existing.name.split(" ").slice(-1).join(" ")}`.trim() ||
    existing.name;

  if (!name || !email || !phone || !coverageKeys.length || (manager.role !== "technician" && !excelTechnicianCode)) {
    return json({ message: "Name, email, phone, coverage, and the Excel technician code are required" }, 400, request, env);
  }
  if (password && password.length < 8) {
    return json({ message: "Password must be at least 8 characters" }, 400, request, env);
  }

  const technicianWorkspaceRoles = await readAdminUserWorkspaceRoles(
    env,
    Number(existing.user_id),
    existing.role || "technician",
  );

  return managedTechnicianAuthorityGuard.runUpdate({
    request,
    env,
    actor: manager,
    existingAccount: existing,
    currentRoles: technicianWorkspaceRoles,
    nextStatus: existing.user_status || "active",
    onAuthorized: performAuthorizedUpdate,
  });

  async function performAuthorizedUpdate() {
    const duplicate = await readApplicationUserByEmail(env, email, existing.user_id);

    if (duplicate) {
      return json({ message: "This email is already registered" }, 409, request, env);
    }

    const duplicateCode = excelTechnicianCode
      ? await findManagedTechnicianExcelCodeConflict(env, excelTechnicianCode, id)
      : null;
    if (duplicateCode) {
      return json({ message: `Excel technician code ${duplicateCode.code} is already linked to another technician` }, 409, request, env);
    }

    const authUserId = String(existing.auth_user_id || "").trim();
    const managedAuthLinked = isManagedAuthLifecycleEnabled(env) && Boolean(authUserId);
    if (isManagedAuthLifecycleEnabled(env) && !authUserId && email !== existing.email && !password) {
      return json({
        message: "A new password is required when changing email for an unlinked legacy account",
        code: "password_required_for_auth_link",
      }, 409, request, env);
    }

    const passwordHash = password
      ? managedAuthLinked
        ? SUPABASE_AUTH_MANAGED_PASSWORD_HASH
        : await hashPassword(password, email)
      : "";
    await getDatabase(env).identity.updateManagedTechnicianAccount({
      userId: Number(existing.user_id),
      technicianId: id,
      name,
      email,
      passwordHash,
      role: existing.role || "technician",
      userStatus: existing.user_status || "active",
      workspaceRoles: technicianWorkspaceRoles,
      phone,
      zone: region,
      coverageKeys,
      technicianStatus: status,
      notes,
      excelTechnicianCode,
      managerTechnicianId,
      teamRole,
    });

    if (managedAuthLinked) {
      const authResult = await supabaseAdminAuth.updateIdentity(env, authUserId, {
        email: email !== existing.email ? email : "",
        password,
        role: existing.role || "technician",
        workspaceRoles: technicianWorkspaceRoles,
        status: existing.user_status || "active",
      });
      if (!authResult.ok) {
        await getDatabase(env).identity.updateManagedTechnicianAccount({
          userId: Number(existing.user_id),
          technicianId: id,
          name: existing.name,
          email: existing.email,
          passwordHash: existing.password_hash,
          role: existing.role || "technician",
          userStatus: existing.user_status || "active",
          workspaceRoles: technicianWorkspaceRoles,
          phone: existing.phone,
          zone: existing.zone,
          coverageKeys: normalizeTechnicianCoverageKeys(existing.coverage_json || existing.zone || ""),
          technicianStatus: existing.status,
          notes: existing.notes,
          excelTechnicianCode: existing.excel_technician_code,
          managerTechnicianId: Number(existing.manager_technician_id || 0) || null,
          teamRole: existing.team_role || "manager",
        });
        return managedAuthFailureResponse(authResult, request, env);
      }
      if (password) {
        await getDatabase(env).identity.requirePasswordChange({
          userId: Number(existing.user_id),
          authUserId,
        });
      }
    }

    const technician = await readTechnicianAccountById(env, id);

    return json({ technician: mapTechnician(technician) }, 200, request, env);
  }
}

async function deleteTechnician(request, technicianId, env) {
  const manager = await requireRoles(request, env, ["admin", "operations_manager", "technician"]);
  if (!manager) {
    return json({ message: "Technician management access required" }, 403, request, env);
  }

  const id = Number(technicianId);
  if (!Number.isInteger(id) || id <= 0) {
    return json({ message: "Invalid technician id" }, 400, request, env);
  }

  const technician = await readTechnicianAccountById(env, id);

  if (!technician) {
    return json({ message: "Technician not found" }, 404, request, env);
  }

  const actingManager = manager.role === "technician"
    ? await readTechnicianByUserId(env, Number(manager.sub))
    : null;
  if (manager.role === "technician") {
    const canManageMember =
      actingManager &&
      String(actingManager.team_role || "manager") === "manager" &&
      !actingManager.manager_technician_id &&
      String(technician.team_role || "") === "member" &&
      Number(technician.manager_technician_id || 0) === Number(actingManager.id);
    if (!canManageMember) {
      return json({ message: "You can only delete technicians in your regional team" }, 403, request, env);
    }
  }

  const currentWorkspaceRoles = await readAdminUserWorkspaceRoles(
    env,
    Number(technician.user_id),
    technician.role || "technician",
  );

  return managedTechnicianAuthorityGuard.runDelete({
    request,
    env,
    actor: manager,
    existingAccount: technician,
    currentRoles: currentWorkspaceRoles,
    onAuthorized: performAuthorizedDelete,
  });

  async function performAuthorizedDelete() {
    const childTechnician = await readTechnicianChild(env, id);
    if (childTechnician) {
      return json({ message: "Cannot delete a technician manager with linked team members" }, 409, request, env);
    }

    const activeOrder = await readActiveTechnicianOrder(env, id);

    if (activeOrder) {
      return json(
        { message: "Cannot delete a technician with active assigned orders" },
        409,
        request,
        env
      );
    }

    const authUserId = String(technician.auth_user_id || "").trim();
    if (isManagedAuthLifecycleEnabled(env) && authUserId) {
      await getDatabase(env).identity.updateManagedProfile({
        id: Number(technician.user_id),
        name: technician.name,
        role: technician.role || "technician",
        status: "inactive",
      });
      const authResult = await supabaseAdminAuth.deleteIdentity(env, authUserId);
      if (!authResult.ok && authResult.kind !== "not_found") {
        return managedAuthFailureResponse(authResult, request, env);
      }
    }

    await getDatabase(env).identity.deleteManagedUser(technician.user_id);

    return json({ message: "Technician deleted" }, 200, request, env);
  }
}

async function updateServiceOrderAssignment({
  request,
  env,
  database,
  actor,
  orderId,
  requestedTechnicianId,
  assignmentReason = "",
  isAdmin,
  isOperationsManager,
  isTechnician,
}) {
  if (!isOperationsManager && !isTechnician) {
    return json({ message: "Only admin, operations manager, or regional technician manager can assign technicians" }, 403, request, env);
  }

  const technicianId = requestedTechnicianId === "" || requestedTechnicianId === null
    ? null
    : Number(requestedTechnicianId);
  if (technicianId !== null && (!Number.isInteger(technicianId) || technicianId <= 0)) {
    return json({ message: "Technician not found" }, 404, request, env);
  }

  const existing = await database.serviceOrders.getById(orderId);
  if (!existing) {
    return json({ message: "Order not found" }, 404, request, env);
  }
  const previousTechnicianId = Number(existing.technician_id || 0) || null;
  const previousTechnician = previousTechnicianId
    ? await database.serviceOrders.getTechnicianById(previousTechnicianId)
    : null;
  const actingRegionalManager = isTechnician
    ? await readTechnicianByUserId(env, Number(actor.sub))
    : null;

  if (isTechnician) {
    if (!actingRegionalManager) {
      return json({ message: "Regional technician profile not found" }, 404, request, env);
    }
    if (String(actingRegionalManager.team_role || "manager") !== "manager" || actingRegionalManager.manager_technician_id) {
      return json({ message: "Only regional technician managers can delegate orders" }, 403, request, env);
    }
    const isAssignedToManager = Number(previousTechnician?.id || 0) === Number(actingRegionalManager.id);
    const isAssignedToOwnedMember =
      String(previousTechnician?.team_role || "") === "member"
      && Number(previousTechnician?.manager_technician_id || 0) === Number(actingRegionalManager.id);
    if (!isAssignedToManager && !isAssignedToOwnedMember) {
      return json({ message: "This order is outside your regional team scope" }, 403, request, env);
    }
    if (technicianId === null) {
      return json({ message: "Regional technician managers cannot unassign orders completely" }, 403, request, env);
    }
  }

  const technician = technicianId === null
    ? null
    : await database.serviceOrders.getTechnicianById(technicianId);
  if (technicianId !== null && !technician) {
    return json({ message: "Technician not found" }, 404, request, env);
  }

  if (isTechnician && technician) {
    const isSelf = Number(technician.id) === Number(actingRegionalManager.id);
    const isOwnedMember = String(technician.team_role || "") === "member"
      && Number(technician.manager_technician_id || 0) === Number(actingRegionalManager.id);
    if (!isSelf && !isOwnedMember) {
      return json({ message: "You can only delegate within your regional team" }, 403, request, env);
    }
  } else if (
    isOperationsManager
    && technician
    && (String(technician.team_role || "manager") !== "manager" || technician.manager_technician_id)
  ) {
    return json({ message: "Operations can assign orders only to regional technician managers" }, 409, request, env);
  }

  const requestNumber = String(existing.request_number || orderId);
  const auditEntry = {
    type: "assignment",
    actor: isAdmin ? "admin" : isTechnician ? "technician" : "operations_manager",
    source: "manual",
    reason: assignmentReason,
    automaticLimitsOverride: isOperationsManager,
    autoAssigned: false,
    technicianId: technician ? Number(technician.id) : null,
    technicianName: technician ? String(technician.name || "").trim() : "",
    requestNumber,
    message: technician
      ? isTechnician
        ? Number(technician.id) === Number(actingRegionalManager.id)
          ? `أبقى مدير الفنيين ${String(technician.name || "").trim() || "الطلب"} عنده لتنفيذه بنفسه.`
          : `قام مدير الفنيين بإسناد الطلب إلى ${String(technician.name || "").trim() || "الفني"}.`
        : `تم إسناد الطلب إلى مدير الفنيين ${String(technician.name || "").trim() || ""} من مدير العمليات.`
      : "تم إلغاء إسناد الفني يدويًا من مدير العمليات.",
    createdAt: new Date().toISOString(),
  };

  const notifications = [];
  if (technician && previousTechnicianId !== Number(technician.id) && Number(technician.user_id || 0) > 0) {
    notifications.push({
      userId: Number(technician.user_id),
      title: "Task assigned to you",
      body: await buildTechnicianTaskNotificationBody(
        env,
        technician.id,
        `Task ${requestNumber} was assigned to you.`
      ),
      kind: "assignment",
      targetRole: "technician",
    });
  }
  if (
    previousTechnician
    && previousTechnicianId !== Number(technician?.id || 0)
    && Number(previousTechnician.user_id || 0) > 0
  ) {
    notifications.push({
      userId: Number(previousTechnician.user_id),
      title: "Task removed from your list",
      body: await buildTechnicianTaskNotificationBody(
        env,
        previousTechnician.id,
        `Task ${requestNumber} was removed from your task list.`
      ),
      kind: "assignment",
      targetRole: "technician",
    });
  }

  const requestContext = buildAssignmentRequestContext(request);
  let result;
  try {
    result = await database.operations.applyManualOrderAssignment({
      orderId,
      expectedTechnicianId: previousTechnicianId,
      technicianId: technician ? Number(technician.id) : null,
      auditEntry,
      actor: {
        ...actor,
        id: Number(actor.id || actor.sub || 0) || null,
        role: isAdmin ? "admin" : isTechnician ? "technician" : "operations_manager",
      },
      requestContext,
      notifications,
    });
  } catch (error) {
    const conflict = readAssignmentWriteConflict(error);
    if (conflict) return json({
      code: conflict.reasonCode,
      retryable: conflict.retryable,
      message: conflict.retryable
        ? "يجري تحديث الطلبات الآن. أعد محاولة حفظ الإسناد بعد لحظات."
        : "تعذر الإسناد: تحقق من بيانات الطلب وصلاحية المدير وتغطيته للمدينة.",
    }, 409, request, env);
    throw error;
  }

  if (result?.outcome === "not_found") return json({ message: "Order not found" }, 404, request, env);
  if (result?.outcome === "technician_not_found") return json({ message: "Technician not found" }, 404, request, env);
  if (result?.outcome === "inactive") return json({ message: "Completed or canceled orders cannot be reassigned" }, 409, request, env);
  if (result?.outcome !== "updated") {
    return json({ message: "Order assignment changed concurrently; refresh and retry" }, 409, request, env);
  }

  await enqueueAssignmentPushNotifications(env, result.notifications || [], requestContext);
  const areaClusters = await readInternalAreaClusters(env);
  return json({ order: mapServiceOrderRow(result.order, areaClusters, []) }, 200, request, env);
}

async function updateServiceOrder(request, id, env) {
  const actor = await requireRoles(request, env, ["admin", "customer_service", "operations_manager", "technician"]);
  if (!actor) {
    return json({ message: "Internal access required" }, 403, request, env);
  }
  const isAdmin = actor.role === "admin";
  const isOperationsManager = actor.role === "operations_manager" || isAdmin;
  const isCustomerService = actor.role === "customer_service";
  const isTechnician = actor.role === "technician";

  const body = await readJson(request);
  if (setsCustomerPaidSource(body)) return customerPaidSourceRefused(request, env);
  const touchedKeys = Object.keys(body || {}).filter((key) => body[key] !== undefined);
  const database = getDatabase(env);
  if (shouldUseSupabaseRest(env) && isComplaintWorkflowPatch(touchedKeys)) {
    if (!isCustomerService && !isOperationsManager) {
      return json({ message: "Only customer service, admin, or operations manager can update complaints" }, 403, request, env);
    }
    try {
      const updated = await updateSupabaseComplaintWorkflow(env, id, body, actor);
      if (!updated) return json({ message: "Complaint not found" }, 404, request, env);
      const areaClusters = await readInternalAreaClusters(env);
      return json({
        order: mapServiceOrderRow(updated, areaClusters, []),
        complaint: mapComplaintOrderForCustomerService(mapServiceOrderRow(updated, areaClusters, [])),
      }, 200, request, env);
    } catch (error) {
      return json({ message: error?.message || "Unable to update complaint" }, 500, request, env);
    }
  }
  const orderId = Number(id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return json({ message: "Invalid order id" }, 400, request, env);
  }

  const assignmentIntent = readManualAssignmentIntent(body, isOperationsManager);
  if (database.provider === 'supabase' && database.serviceOrders?.getById) {
    const lifecycle = await database.serviceOrders.getById(orderId);
    if (lifecycle?.archived_at) return json({
      message: 'Restore the archived order before editing it', code: 'ORDER_ARCHIVE_READ_ONLY',
    }, 409, request, env);
  }
  if (assignmentIntent.assignment) {
    if (assignmentIntent.error) return json(assignmentIntent.error, 400, request, env);
    return updateServiceOrderAssignment({
      request,
      env,
      database,
      actor,
      orderId,
      requestedTechnicianId: body.technicianId,
      assignmentReason: assignmentIntent.reason,
      isAdmin,
      isOperationsManager,
      isTechnician,
    });
  }

  // End-of-day "add reason": operations managers and admins record a reason through a narrow
  // write that skips the full-row validation (other roles keep the full route below).
  const reasonOnlyResponse = await tryRecordOrderReason({
    isOperationsManager, env, request, actor, orderId, body, json, writeAuditLog, normalizeAuditLogEntries, parseJsonArray,
    readOrder: (e, id) => readServiceOrderById(e, id),
  });
  if (reasonOnlyResponse) return reasonOnlyResponse;

  // Owner decision 2026-11-12: operations (including admin and the system owner) and customer
  // service reschedule orders. Zamil-owned dates are refused below for every role.
  const schedulingUpdate = (isOperationsManager || isCustomerService) && isDedicatedSchedulingUpdate(body);
  const legacyBoundary = validateLegacyOrderUpdateKeys(
    schedulingUpdate ? touchedKeys.filter((key) => key !== "status") : touchedKeys
  );
  if (legacyBoundary.rejectedKeys.length) {
    return json({
      message: "This change must use a dedicated authorized order command",
      code: "ORDER_CONTROL_ROUTE_REQUIRED",
      fields: legacyBoundary.rejectedKeys,
    }, 403, request, env);
  }

  const reasonFieldError = validateOrderReasonFields(body);
  if (reasonFieldError) return json(reasonFieldError, 422, request, env);

  const existing = await env.DB.prepare(
    `SELECT
      id, technician_id, status, customer_name, request_number, phone, secondary_phone, whatsapp_phone, notes, district, city, address,
      address_text, landmark, map_link, ac_type, service_category, standard_duration_minutes, work_started_at, completion_note, delay_reason,
      delay_note, work_type, ac_count, priority, delivery_type, preferred_date, preferred_time, scheduled_date, scheduled_time, coordination_note, source,
      customer_action, reschedule_reason, cancellation_reason, canceled_at, completed_at, approval_status, proof_status, approved_at,
      approved_by, client_signature, zamil_closure_status, zamil_close_requested_at, zamil_otp_code, zamil_otp_submitted_at,
      zamil_closed_at, suspension_reason, suspension_note, suspended_at, exception_status, audit_log_json, copper_meters, base_included, extras_total,
      service_items_json, closure_policy, order_source_code
     FROM service_orders
     WHERE id = ?`
  )
    .bind(orderId)
    .first();

  if (!existing) {
    return json({ message: "Order not found" }, 404, request, env);
  }

  if (schedulingUpdate && ["completed", "canceled"].includes(String(existing.status || "").trim())) {
    return json({ message: "Closed orders cannot be rescheduled" }, 409, request, env);
  }

  // Owner decision 2026-11-12: a Zamil order's appointment is owned by Zamil and reaches RentIT
  // through the sync. No role may change its date locally; time slots and coordination notes
  // remain editable.
  const zamilDateChange = findZamilOrderDateChange(existing, body);
  if (zamilDateChange) {
    return json({
      message: "This is a Zamil order: its appointment date is set in Zamil and synchronized to RentIT",
      code: "ZAMIL_DATE_SOURCE_OWNED",
      field: zamilDateChange,
    }, 409, request, env);
  }

  const previousTechnician =
    existing.technician_id === null
      ? null
      : await env.DB.prepare("SELECT id, user_id, name FROM technicians WHERE id = ?").bind(Number(existing.technician_id)).first();

  const technicianAllowedKeys = ["clientSignature"];
  const technicianTouchedKeys = touchedKeys;

  if (isTechnician) {
    if (technicianTouchedKeys.some((key) => !technicianAllowedKeys.includes(key))) {
      return json({ message: "Technicians can only update the client signature from this endpoint" }, 403, request, env);
    }

    const assignedTechnician =
      existing.technician_id === null
        ? null
        : await env.DB.prepare("SELECT id, user_id FROM technicians WHERE id = ?").bind(Number(existing.technician_id)).first();

    if (!assignedTechnician || Number(assignedTechnician.user_id || 0) !== Number(actor.sub || 0)) {
      return json({ message: "This order is not assigned to the active technician" }, 403, request, env);
    }

    if (body.clientSignature === undefined) {
      return json({ message: "Client signature is required" }, 400, request, env);
    }
  }

  const noteOnlyContactCustomer =
    !isCustomerService &&
    touchedKeys.length === 1 &&
    touchedKeys[0] === "contactCustomerNote" &&
    String(body.contactCustomerNote || "").trim();

  if (noteOnlyContactCustomer) {
    const contactCustomerNote = String(body.contactCustomerNote || "").trim();
    const nextCoordinationNote = [String(existing.coordination_note || "").trim(), `اتصل بالعميل: ${contactCustomerNote}`]
      .filter(Boolean)
      .join("\n");
    const nextAuditLog = normalizeAuditLogEntries([
      ...normalizeAuditLogEntries(parseJsonArray(existing.audit_log_json)),
      {
        type: "coordination",
        actor: "operations_manager",
        message: `سجل مدير العمليات تواصلاً مع العميل. الملاحظة: ${contactCustomerNote}`,
        createdAt: new Date().toISOString(),
      },
    ]);

    await env.DB.prepare(
      `UPDATE service_orders
       SET coordination_note = ?, audit_log_json = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(nextCoordinationNote, JSON.stringify(nextAuditLog), orderId)
      .run();

    await writeAuditLog(env, request, {
      eventType: AUDIT_EVENT_TYPES.COORDINATION,
      actor,
      action: AUDIT_ACTIONS.COORDINATION_NOTE,
      targetType: "service_order",
      targetId: String(orderId),
      targetLabel: existing.request_number || String(orderId),
      metadata: { note: contactCustomerNote },
    });

    const order = await readServiceOrderById(env, orderId);
    return json({ order }, 200, request, env);
  }

  const requestNumber =
    body.requestNumber !== undefined ? String(body.requestNumber || "").trim() : String(existing.request_number || "").trim();
  const customerName =
    body.customerName !== undefined ? String(body.customerName || "").trim() : String(existing.customer_name || "").trim();
  const phone = body.phone !== undefined ? normalizeSaudiPhoneNumber(body.phone) : normalizeSaudiPhoneNumber(existing.phone);
  const secondaryPhone =
    body.secondaryPhone !== undefined
      ? normalizeSaudiPhoneNumber(body.secondaryPhone)
      : normalizeSaudiPhoneNumber(existing.secondary_phone);
  const whatsappPhone =
    body.whatsappPhone !== undefined
      ? normalizeSaudiPhoneNumber(body.whatsappPhone)
      : normalizeSaudiPhoneNumber(existing.whatsapp_phone || existing.phone);
  const status = body.status !== undefined ? String(body.status || "").trim() : String(existing.status || "pending").trim();
  const notes = body.notes !== undefined ? String(body.notes || "").trim() : String(existing.notes || "").trim();
  const existingExplicitSoId = String(
    extractImportReferenceValue(existing, "SO ID") || extractImportReferenceValue(existing, "soId") || ""
  ).trim();
  const existingExplicitWoId = String(
    extractImportReferenceValue(existing, "WO ID") || extractImportReferenceValue(existing, "woId") || ""
  ).trim();
  const soId = body.soId !== undefined ? String(body.soId || "").trim() : existingExplicitSoId || requestNumber;
  const woId = body.woId !== undefined ? String(body.woId || "").trim() : existingExplicitWoId;
  const nextNotes = normalizeServiceOrderNotes(notes, {
    soId: soId || requestNumber,
    woId,
  });
  const district = body.district !== undefined ? String(body.district || "").trim() : String(existing.district || "").trim();
  const city = body.city !== undefined ? String(body.city || "").trim() : String(existing.city || "").trim();
  const addressText =
    body.addressText !== undefined ? String(body.addressText || "").trim() : String(existing.address_text || "").trim();
  const landmark =
    body.landmark !== undefined ? String(body.landmark || "").trim() : String(existing.landmark || "").trim();
  const mapLink =
    body.mapLink !== undefined ? String(body.mapLink || "").trim() : String(existing.map_link || existing.address || "").trim();
  const address = mapLink;
  const acDetails =
    body.acDetails !== undefined
      ? (Array.isArray(body.acDetails) ? body.acDetails : [])
          .map((item, index) => ({
            id: String(item?.id || `ac-${Date.now()}-${index}`),
            type: String(item?.type || "").trim().toLowerCase(),
            quantity: Math.max(1, Number(item?.quantity) || 1),
          }))
          .filter((item) => item.type)
      : parseJsonArray(existing.service_items_json);
  const acType =
    body.acType !== undefined
      ? String(body.acType || "").trim()
      : String(existing.ac_type || acDetails[0]?.type || "").trim();
  const serviceCategory =
    body.serviceCategory !== undefined
      ? String(body.serviceCategory || "split_installation").trim()
      : String(existing.service_category || "split_installation").trim();
  const standardDurationMinutes =
    body.standardDurationMinutes !== undefined
      ? Math.max(1, Number(body.standardDurationMinutes) || 1)
      : Math.max(1, Number(existing.standard_duration_minutes) || 120);
  const workStartedAt =
    body.workStartedAt !== undefined ? String(body.workStartedAt || "").trim() || null : existing.work_started_at || null;
  const completionNote =
    body.completionNote !== undefined
      ? String(body.completionNote || "").trim()
      : String(existing.completion_note || "").trim();
  const delayReason =
    body.delayReason !== undefined ? String(body.delayReason || "").trim() : String(existing.delay_reason || "").trim();
  const delayNote =
    body.delayNote !== undefined ? String(body.delayNote || "").trim() : String(existing.delay_note || "").trim();
  const priority =
    body.priority !== undefined ? String(body.priority || "normal").trim() : String(existing.priority || "normal").trim();
  const deliveryType =
    body.deliveryType !== undefined
      ? normalizeDeliveryType(body.deliveryType)
      : normalizeDeliveryType(existing.delivery_type);
  const preferredDate =
    body.preferredDate !== undefined
      ? String(body.preferredDate || "").trim()
      : String(existing.preferred_date || existing.scheduled_date || "").trim();
  const preferredTime =
    body.preferredTime !== undefined
      ? String(body.preferredTime || "").trim()
      : String(existing.preferred_time || existing.scheduled_time || "").trim();
  const scheduledDate =
    body.scheduledDate !== undefined
      ? String(body.scheduledDate || "").trim()
      : String(existing.scheduled_date || "").trim();
  const scheduledTime =
    body.scheduledTime !== undefined
      ? String(body.scheduledTime || "").trim()
      : String(existing.scheduled_time || "").trim();
  const coordinationNote =
    body.coordinationNote !== undefined
      ? String(body.coordinationNote || "").trim()
      : String(existing.coordination_note || "").trim();
  const contactCustomerNote = String(body.contactCustomerNote || "").trim();
  const nextCoordinationNote = contactCustomerNote
    ? [coordinationNote, `اتصل بالعميل: ${contactCustomerNote}`].filter(Boolean).join("\n")
    : coordinationNote;
  const workType =
    body.workType !== undefined
      ? String(body.workType || "").trim()
      : body.serviceSummary !== undefined
        ? String(body.serviceSummary || "").trim()
        : String(existing.work_type || "").trim();
  const acCount =
    body.acCount !== undefined
      ? Math.max(1, Number(body.acCount) || 1)
      : acDetails.reduce((sum, item) => sum + (Number(item?.quantity) || 0), 0) || Number(existing.ac_count || 1);
  const source =
    body.source !== undefined
      ? String(body.source || "manual").trim()
      : body.sourceChannel !== undefined
        ? String(body.sourceChannel || "manual").trim()
        : String(existing.source || "manual").trim();
  const customerAction =
    body.customerAction !== undefined
      ? String(body.customerAction || "none").trim()
      : String(existing.customer_action || "none").trim();
  const rescheduleReason =
    body.rescheduleReason !== undefined
      ? String(body.rescheduleReason || "").trim()
      : String(existing.reschedule_reason || "").trim();
  const cancellationReason =
    body.cancellationReason !== undefined
      ? String(body.cancellationReason || "").trim()
      : String(existing.cancellation_reason || "").trim();
  const approvalStatus =
    body.approvalStatus !== undefined
      ? String(body.approvalStatus || "pending").trim()
      : String(existing.approval_status || "pending").trim();
  const proofStatus =
    body.proofStatus !== undefined
      ? String(body.proofStatus || "pending_review").trim()
      : String(existing.proof_status || "pending_review").trim();
  const approvedAt =
    body.approvedAt !== undefined ? String(body.approvedAt || "").trim() || null : existing.approved_at || null;
  const approvedBy =
    body.approvedBy !== undefined ? String(body.approvedBy || "").trim() : String(existing.approved_by || "").trim();
  const clientSignature =
    body.clientSignature !== undefined
      ? String(body.clientSignature || "").trim()
      : String(existing.client_signature || "").trim();
  const zamilClosureStatus =
    body.zamilClosureStatus !== undefined
      ? String(body.zamilClosureStatus || "idle").trim()
      : String(existing.zamil_closure_status || "idle").trim();
  const zamilCloseRequestedAt =
    body.zamilCloseRequestedAt !== undefined
      ? String(body.zamilCloseRequestedAt || "").trim() || null
      : existing.zamil_close_requested_at || null;
  const zamilOtpCode =
    body.zamilOtpCode !== undefined
      ? String(body.zamilOtpCode || "").trim()
      : String(existing.zamil_otp_code || "").trim();
  const zamilOtpSubmittedAt =
    body.zamilOtpSubmittedAt !== undefined
      ? String(body.zamilOtpSubmittedAt || "").trim() || null
      : existing.zamil_otp_submitted_at || null;
  const zamilClosedAt =
    body.zamilClosedAt !== undefined
      ? String(body.zamilClosedAt || "").trim() || null
      : existing.zamil_closed_at || null;
  const suspensionReason =
    body.suspensionReason !== undefined
      ? String(body.suspensionReason || "").trim()
      : String(existing.suspension_reason || "").trim();
  const suspensionNote =
    body.suspensionNote !== undefined
      ? String(body.suspensionNote || "").trim()
      : String(existing.suspension_note || "").trim();
  const suspendedAt =
    body.suspendedAt !== undefined ? String(body.suspendedAt || "").trim() || null : existing.suspended_at || null;
  const exceptionStatus =
    body.exceptionStatus !== undefined
      ? String(body.exceptionStatus || "none").trim()
      : String(existing.exception_status || "none").trim();
  const auditLog =
    body.auditLog !== undefined
      ? normalizeAuditLogEntries(body.auditLog)
      : normalizeAuditLogEntries(parseJsonArray(existing.audit_log_json));

  if (!["pending", "scheduled", "in_transit", "completed", "canceled"].includes(status)) {
    return json({ message: "Invalid order status" }, 400, request, env);
  }

  if (!["idle", "requested", "otp_submitted", "closed"].includes(zamilClosureStatus)) {
    return json({ message: "Invalid Zamil closure status" }, 400, request, env);
  }

  if (!scheduledDate && status !== "canceled") {
    return json({ message: "Scheduled date is required" }, 400, request, env);
  }

  if (!requestNumber || !customerName || !phone || !mapLink) {
    return json({ message: "Request number, customer name, phone, and map link are required" }, 400, request, env);
  }

  const referenceRegistry = await readServiceOrderReferenceRegistry(env, orderId, {
    sources: [{ requestNumber, soId: soId || requestNumber, woId, notes: nextNotes }],
  });
  const duplicateReference = findDuplicateOrderReference(referenceRegistry, {
    requestNumber,
    soId: soId || requestNumber,
    woId,
    notes: nextNotes,
  });
  if (duplicateReference) {
    return json({ message: buildDuplicateOrderMessage(duplicateReference) }, 409, request, env);
  }

  if (deliveryType === "express_24h" && !isFastDeliveryCity(city)) {
    return json({ message: "Fast delivery is only available in the listed major cities" }, 400, request, env);
  }

  if (!acType) {
    return json({ message: "AC type is required" }, 400, request, env);
  }

  if (body.autoAssignTechnician === true) {
    return json({ message: "Automatic technician assignment is disabled. Assign the technician manually." }, 400, request, env);
  }

  const technicianId =
    body.technicianId === undefined
      ? existing.technician_id
      : body.technicianId === "" || body.technicianId === null
        ? null
        : Number(body.technicianId);

  if (technicianId !== null && (!Number.isInteger(technicianId) || technicianId <= 0)) {
    return json({ message: "Technician not found" }, 404, request, env);
  }

  const technician =
    technicianId === null
      ? null
      : await env.DB.prepare("SELECT id, user_id, name FROM technicians WHERE id = ?").bind(Number(technicianId)).first();

  if (technicianId !== null && !technician) {
    return json({ message: "Technician not found" }, 404, request, env);
  }

  if (isCustomerService && body.status !== undefined && status !== "canceled") {
    return json({ message: "Customer service can only request rescheduling or cancel the order" }, 403, request, env);
  }

  if ((isCustomerService || isOperationsManager) && body.customerAction === "reschedule_requested" && !rescheduleReason) {
    return json({ message: "اكتب سبب إعادة الجدولة.", code: "ORDER_REASON_REQUIRED" }, 422, request, env);
  }

  // Spec 4.5: every operations user who cancels through the order update gives a reason.
  if (isCancellationReasonMissing({ isCustomerService, isOperationsManager, statusInBody: body.status !== undefined, status, cancellationReason })) {
    return json({ message: "اكتب سبب الإلغاء قبل إلغاء الطلب.", code: "ORDER_REASON_REQUIRED" }, 422, request, env);
  }

  const serviceItemsTotal = calculateServiceItemsTotal(body.serviceItems || []);
  const extrasTotal = body.serviceItems === undefined
    ? Number(existing.extras_total || 0)
    : calculateExtrasTotal(existing.copper_meters, Boolean(existing.base_included)) + serviceItemsTotal;

  const scheduleAudit = schedulingUpdate
    ? buildOrderScheduleAudit(existing, { scheduledDate, scheduledTime, coordinationNote, rescheduleReason: body.rescheduleReason !== undefined ? rescheduleReason : "" })
    : null;
  const nextAuditLog = normalizeAuditLogEntries([
    ...auditLog,
    {
      type: isOperationsManager ? "coordination" : isTechnician ? "signature" : "customer_action",
      actor: isOperationsManager
        ? "operations_manager"
        : isTechnician
          ? "technician"
          : "customer_service",
      message: scheduleAudit
        ? `تم تحديث الموعد من ${scheduleAudit.before.scheduledDate || "-"} ${scheduleAudit.before.scheduledTime || ""} إلى ${scheduleAudit.after.scheduledDate || "-"} ${scheduleAudit.after.scheduledTime || ""}.${scheduleAudit.reason ? ` الملاحظة: ${scheduleAudit.reason}` : ""}${scheduleAudit.rescheduleReason ? ` سبب التغيير: ${scheduleAudit.rescheduleReason}` : ""}`
        : isOperationsManager
        ? contactCustomerNote
          ? `سجل مدير العمليات تواصلاً مع العميل.${contactCustomerNote ? ` الملاحظة: ${contactCustomerNote}` : ""}`
          : "قام مدير العمليات بتحديث الموعد أو حالة الطلب."
        : isTechnician
          ? "قام الفني بتحديث توقيع العميل."
          : status === "canceled"
            ? `تم إلغاء الطلب من خدمة العملاء.${cancellationReason ? ` السبب: ${cancellationReason}` : ""}`
            : customerAction === "reschedule_requested"
              ? `تم طلب إعادة جدولة من خدمة العملاء.${rescheduleReason ? ` السبب: ${rescheduleReason}` : ""}`
              : "تم تحديث بيانات الطلب من خدمة العملاء.",
      createdAt: new Date().toISOString(),
    },
    Number(previousTechnician?.id || 0) !== Number(technician?.id || 0)
      ? {
          type: "assignment",
          actor: isOperationsManager ? "operations_manager" : "admin",
          source: "manual",
          autoAssigned: false,
          technicianId: technician ? Number(technician.id || 0) : null,
          technicianName: technician ? String(technician.name || "").trim() : "",
          message: technician
            ? `تم تعيين ${String(technician.name || "").trim() || "الفني"} يدويًا من مدير العمليات.`
            : "تم إلغاء تعيين الفني يدويًا من مدير العمليات.",
          createdAt: new Date().toISOString(),
        }
      : null,
  ]);

  const effectivePriority = deliveryType === "none" ? priority : "urgent";

  const nextCustomerAction =
    isOperationsManager && (body.scheduledDate !== undefined || body.scheduledTime !== undefined || body.status !== undefined)
      ? String(body.customerAction || "none").trim() || "none"
      : customerAction;
  const nextCompletedAt =
    status === "completed" ? new Date().toISOString() : existing.completed_at || null;
  const nextCanceledAt = status === "canceled" ? new Date().toISOString() : existing.canceled_at || null;

  await env.DB.prepare(
    `UPDATE service_orders
     SET customer_name = ?, request_number = ?, phone = ?, secondary_phone = ?, whatsapp_phone = ?, status = ?, technician_id = ?, notes = ?,
         district = ?, city = ?, address = ?, address_text = ?, landmark = ?, map_link = ?, ac_type = ?, service_category = ?,
         standard_duration_minutes = ?, work_started_at = ?, completion_note = ?, delay_reason = ?, delay_note = ?,
         priority = ?, delivery_type = ?, preferred_date = ?, preferred_time = ?, scheduled_date = ?, scheduled_time = ?, coordination_note = ?,
         work_type = ?, ac_count = ?, source = ?, customer_action = ?, reschedule_reason = ?, cancellation_reason = ?, canceled_at = ?,
         completed_at = ?, approval_status = ?,
         proof_status = ?, approved_at = ?, approved_by = ?, client_signature = ?, zamil_closure_status = ?,
         zamil_close_requested_at = ?, zamil_otp_code = ?, zamil_otp_submitted_at = ?, zamil_closed_at = ?,
         suspension_reason = ?, suspension_note = ?, suspended_at = ?, exception_status = ?, audit_log_json = ?,
         service_items_json = ?, extras_total = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  )
    .bind(
      customerName,
      requestNumber,
      phone,
      secondaryPhone,
      whatsappPhone,
      status,
      technician ? technician.id : null,
      nextNotes,
      district,
      city,
      address,
      addressText,
      landmark,
      mapLink,
      acType,
      serviceCategory,
      standardDurationMinutes,
      workStartedAt,
      completionNote,
      delayReason,
      delayNote,
      effectivePriority,
      deliveryType,
      preferredDate,
      preferredTime,
      scheduledDate,
      scheduledTime,
      nextCoordinationNote,
      workType,
      acCount,
      source,
      nextCustomerAction,
      rescheduleReason,
      cancellationReason,
      nextCanceledAt,
      nextCompletedAt,
      approvalStatus,
      proofStatus,
      approvedAt,
      approvedBy,
      clientSignature,
      zamilClosureStatus,
      zamilCloseRequestedAt,
      zamilOtpCode,
      zamilOtpSubmittedAt,
      zamilClosedAt,
      suspensionReason,
      suspensionNote,
      suspendedAt,
      exceptionStatus,
      JSON.stringify(nextAuditLog),
      JSON.stringify(acDetails),
      extrasTotal,
      orderId
    )
    .run();

  const assignmentChanged = Number(previousTechnician?.id || 0) !== Number(technician?.id || 0);
  const statusChanged = status !== String(existing.status || "").trim();
  if (assignmentChanged) {
    await writeAuditLog(env, request, {
      eventType: AUDIT_EVENT_TYPES.TECHNICIAN_ASSIGNMENT,
      actor,
      action: technician ? AUDIT_ACTIONS.ASSIGNED_TECHNICIAN : AUDIT_ACTIONS.UNASSIGNED_TECHNICIAN,
      targetType: "service_order",
      targetId: String(orderId),
      targetLabel: requestNumber || String(orderId),
      before: {
        technicianId: previousTechnician ? Number(previousTechnician.id || 0) : null,
        technicianName: previousTechnician ? String(previousTechnician.name || "").trim() : "",
      },
      after: {
        technicianId: technician ? Number(technician.id || 0) : null,
        technicianName: technician ? String(technician.name || "").trim() : "",
      },
      metadata: { source: "order_update" },
    });
  }
  if (statusChanged) {
    await writeAuditLog(env, request, {
      eventType: AUDIT_EVENT_TYPES.ORDER_STATUS_CHANGE,
      actor,
      action: AUDIT_ACTIONS.CHANGED_STATUS,
      targetType: "service_order",
      targetId: String(orderId),
      targetLabel: requestNumber || String(orderId),
      before: { status: existing.status },
      after: { status },
      metadata: { source: "order_update" },
    });
  }
  if (!assignmentChanged && !statusChanged) {
    await writeAuditLog(env, request, {
      eventType: AUDIT_EVENT_TYPES.ORDER_UPDATE,
      actor,
      action: AUDIT_ACTIONS.UPDATED_ORDER,
      targetType: "service_order",
      targetId: String(orderId),
      targetLabel: requestNumber || String(orderId),
      before: scheduleAudit?.before || {},
      after: scheduleAudit?.after || {},
      metadata: {
        fields: touchedKeys,
        ...(scheduleAudit ? { reason: scheduleAudit.reason, ...(scheduleAudit.rescheduleReason ? { rescheduleReason: scheduleAudit.rescheduleReason } : {}) } : {}),
      },
    });
  }

  if (technician && Number(existing.technician_id || 0) !== technician.id) {
    await createNotification(
      env,
      technician.user_id,
      "Task assigned to you",
      await buildTechnicianTaskNotificationBody(
        env,
        technician.id,
        `Task ${requestNumber || orderId} was assigned to you.`
      ),
      "assignment",
      orderId,
      "technician"
    );
  }

  if (previousTechnician && Number(previousTechnician.id || 0) !== Number(technician?.id || 0)) {
    await createNotification(
      env,
      previousTechnician.user_id,
      "Task removed from your list",
      await buildTechnicianTaskNotificationBody(
        env,
        previousTechnician.id,
        `Task ${requestNumber || orderId} was removed from your task list.`
      ),
      "assignment",
      orderId,
      "technician"
    );
  }

  if (isCustomerService && status !== String(existing.status || "").trim()) {
    await notifyOperationsManagersAboutStatusChange(
      env,
      "Order status updated",
      `Task ${requestNumber} status: ${status}${status === "canceled" && cancellationReason ? `. Reason: ${cancellationReason}` : ""}.`,
      orderId
    );
  }

  if (isOperationsManager && (body.scheduledDate !== undefined || body.scheduledTime !== undefined)) {
    await notifyUsersByRoles(
      env,
        ["admin", "customer_service"],
        "Task appointment scheduled",
        `Task ${requestNumber} is scheduled for ${scheduledDate || "-"} at ${scheduledTime || "-"}.`,
        orderId
    );

    if (technician && Number(previousTechnician?.id || 0) === Number(technician.id)) {
      await createNotification(
        env,
        technician.user_id,
        "Task appointment updated",
        await buildTechnicianTaskNotificationBody(
          env,
          technician.id,
          `Task ${requestNumber || orderId} is now scheduled for ${scheduledDate || "-"} at ${scheduledTime || "-"}.`
        ),
        "status_update",
        orderId
      );
    }
  }

  if (isOperationsManager && body.status !== undefined && status !== String(existing.status || "").trim()) {
    await notifyUsersByRoles(
      env,
        ["admin", "customer_service"],
        "Order status updated",
        `Task ${requestNumber} status: ${status}.`,
        orderId
    );
  }

  const order = await readServiceOrderById(env, orderId);
  return json({ order }, 200, request, env);
}

function isComplaintWorkflowPatch(keys = []) {
  const allowed = new Set(["complaintStatus", "complaintStage"]);
  return keys.length > 0 && keys.every((key) => allowed.has(key));
}

async function updateSupabaseComplaintWorkflow(env, orderId, body = {}, actor = {}) {
  const numericId = Number(String(orderId || "").replace(/^ORD-/i, ""));
  if (!Number.isInteger(numericId) || numericId <= 0) {
    throw new Error("Invalid complaint id");
  }
  const rows = await supabaseRestRows(env, "service_orders", {
    select: "*",
    id: `eq.${numericId}`,
    limit: "1",
  });
  const current = rows[0] || null;
  if (!current) return null;

  const source = String(current.source || "").toLowerCase();
  const notes = String(current.notes || "");
  const currentComplaint = mapComplaintOrderForCustomerService({
    id: `ORD-${current.id}`,
    numericId: current.id,
    requestNumber: current.request_number,
    customerName: current.customer_name,
    phone: current.phone,
    city: current.city,
    addressText: current.address_text,
    sourceChannel: current.source,
    serviceSummary: current.work_type,
    notes,
    status: current.status,
    technicianId: current.technician_id ? String(current.technician_id) : "",
  });
  if (source !== "complaint" && !currentComplaint) {
    throw new Error("The selected record is not a complaint");
  }

  const nextStatus = normalizeComplaintStatus(body.complaintStatus || currentComplaint?.complaintStatus || "open");
  const nextStage = normalizeComplaintStage(body.complaintStage || currentComplaint?.complaintStage || "customer_service");
  let nextNotes = setLabeledNoteValue(notes, "Complaint status", nextStatus);
  nextNotes = setLabeledNoteValue(nextNotes, "Complaint stage", nextStage);
  const auditLog = [
    ...parseJsonArray(current.audit_log_json),
    {
      type: "complaint_workflow",
      actor: actor.role || "customer_service",
      message: `Complaint moved to ${nextStage}/${nextStatus}.`,
      before: {
        complaintStatus: currentComplaint?.complaintStatus || "",
        complaintStage: currentComplaint?.complaintStage || "",
      },
      after: {
        complaintStatus: nextStatus,
        complaintStage: nextStage,
      },
      createdAt: new Date().toISOString(),
    },
  ];

  await supabaseRestRequest(env, "service_orders", {
    method: "PATCH",
    params: { id: `eq.${numericId}` },
    headers: { Prefer: "return=minimal" },
    body: {
      notes: nextNotes,
      audit_log_json: auditLog,
      updated_at: new Date().toISOString(),
    },
  });

  const updatedRows = await supabaseRestRows(env, "service_orders", {
    select: "*",
    id: `eq.${numericId}`,
    limit: "1",
  });
  return updatedRows[0] || null;
}

async function updateTechnicianAvailability(request, technicianId, env) {
  const user = await requireRoles(request, env, ["admin", "operations_manager", "technician"]);
  if (!user) {
    return json({ message: "Unauthorized" }, 401, request, env);
  }

  const id = Number(technicianId);
  if (!Number.isInteger(id) || id <= 0) {
    return json({ message: "Invalid technician id" }, 400, request, env);
  }

  const technician = await env.DB.prepare(
    `SELECT
       id,
       user_id,
       name,
       phone,
       zone,
       coverage_json,
       status,
       COALESCE(notes, '') AS notes,
       COALESCE(excel_technician_code, '') AS excel_technician_code,
       manager_technician_id,
       team_role
     FROM technicians
     WHERE id = ?`
  )
    .bind(id)
    .first();

  if (!technician) {
    return json({ message: "Technician not found" }, 404, request, env);
  }

  if (user.role === "technician" && String(technician.user_id) !== String(user.sub)) {
    const actingManager = await env.DB.prepare(
      "SELECT id, team_role, manager_technician_id FROM technicians WHERE user_id = ?"
    ).bind(Number(user.sub)).first();
    const canManageMember =
      actingManager &&
      String(actingManager.team_role || "manager") === "manager" &&
      !actingManager.manager_technician_id &&
      String(technician.team_role || "") === "member" &&
      Number(technician.manager_technician_id || 0) === Number(actingManager.id);
    if (!canManageMember) {
      return json({ message: "Forbidden" }, 403, request, env);
    }
  }

  const body = await readJson(request);
  const status = normalizeTechnicianStatus(body.status);
  const existingAvailability = readTechnicianCoverageAvailability(technician.notes);
  const requestedAvailability =
    body.availabilityByCoverage !== undefined
      ? normalizeTechnicianCoverageAvailability(body.availabilityByCoverage, technician.coverage_json || technician.zone || "")
      : existingAvailability;
  const availabilityByCoverage = user.role === "technician"
    ? Object.entries(requestedAvailability).reduce((next, [coverageKey, entry]) => {
        next[coverageKey] = {
          ...entry,
          dailyAcCapacity: Number(existingAvailability?.[coverageKey]?.dailyAcCapacity || 0),
        };
        return next;
      }, {})
    : requestedAvailability;
  const nextNotes = writeTechnicianCoverageAvailability(technician.notes, availabilityByCoverage);

  await env.DB.prepare("UPDATE technicians SET status = ?, notes = ? WHERE id = ?")
    .bind(status, nextNotes, id)
    .run();

  const nextTechnician = await env.DB.prepare(
    `SELECT
       id,
       user_id,
       name,
       phone,
       zone,
       coverage_json,
       status,
       COALESCE(notes, '') AS notes,
       COALESCE(excel_technician_code, '') AS excel_technician_code,
       manager_technician_id,
       team_role
     FROM technicians
     WHERE id = ?`
  )
    .bind(id)
    .first();

  return json({ technician: mapTechnician(nextTechnician) }, 200, request, env);
}

async function readTechnicians(env) {
  const { results } = await getDatabase(env).operations.listTechnicianRows();

  return (results || []).map(mapTechnician);
}

function mapTechnician(row) {
  const coverageKeys = normalizeTechnicianCoverageKeys(row.coverage_json || row.zone || "");
  const primaryCoverageKey = coverageKeys[0] || normalizeTechnicianCoverageKey(row.zone);
  const coverageConfig = getTechnicianCoverageByKey(primaryCoverageKey);
  const coverageAvailability = readTechnicianCoverageAvailability(row.notes);

  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: row.name,
    email: row.email || "",
    phone: row.phone,
    region: coverageConfig ? coverageConfig.ar : row.zone,
    zone: coverageConfig ? coverageConfig.key : row.zone,
    coverageKeys,
    coverageLabelsAr: coverageKeys.map((item) => getTechnicianCoverageByKey(item)?.ar || item),
    coverageLabelsEn: coverageKeys.map((item) => getTechnicianCoverageByKey(item)?.en || item),
    coverageType: coverageConfig?.type || "custom",
    coverageLabelAr: coverageConfig?.ar || row.zone,
    coverageLabelEn: coverageConfig?.en || row.zone,
    status: row.status,
    notes: row.notes || "",
    coverageAvailability,
    excelTechnicianCode: normalizeExcelTechnicianCodeField(row.excel_technician_code),
    managerTechnicianId: row.manager_technician_id ? String(row.manager_technician_id) : null,
    teamRole: String(row.team_role || "manager"),
  };
}

const TECHNICIAN_COVERAGE_AVAILABILITY_MARKER = "Coverage availability JSON:";

function readTechnicianCoverageAvailability(notes = "") {
  const text = String(notes || "");
  const line = text
    .split(/\r?\n/)
    .find((item) => item.trim().startsWith(TECHNICIAN_COVERAGE_AVAILABILITY_MARKER));
  if (!line) {
    return {};
  }

  try {
    const rawJson = line.slice(line.indexOf(TECHNICIAN_COVERAGE_AVAILABILITY_MARKER) + TECHNICIAN_COVERAGE_AVAILABILITY_MARKER.length).trim();
    const parsed = JSON.parse(rawJson || "{}");
    return normalizeTechnicianCoverageAvailability(parsed);
  } catch {
    return {};
  }
}

function writeTechnicianCoverageAvailability(notes = "", availabilityByCoverage = {}) {
  const cleanLines = String(notes || "")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith(TECHNICIAN_COVERAGE_AVAILABILITY_MARKER));
  const normalizedAvailability = normalizeTechnicianCoverageAvailability(availabilityByCoverage);
  const hasAvailability = Object.keys(normalizedAvailability).length > 0;
  return [...cleanLines, hasAvailability ? `${TECHNICIAN_COVERAGE_AVAILABILITY_MARKER} ${JSON.stringify(normalizedAvailability)}` : ""]
    .filter((line) => String(line || "").trim())
    .join("\n");
}

function normalizeTechnicianCoverageAvailability(value = {}, allowedCoverageValues = "") {
  const allowedKeys = normalizeTechnicianCoverageKeys(allowedCoverageValues);
  const allowedSet = new Set(allowedKeys);
  const source = value && typeof value === "object" ? value : {};
  const entries = Array.isArray(source)
    ? source.map((item) => [item?.coverageKey || item?.key || "", item])
    : Object.entries(source);

  return entries.reduce((next, [rawKey, rawItem]) => {
    const coverageKey = normalizeTechnicianCoverageKey(rawKey);
    if (!coverageKey || (allowedSet.size && !allowedSet.has(coverageKey))) {
      return next;
    }

    const item = rawItem && typeof rawItem === "object" ? rawItem : {};
    const dailyAcCapacity = Math.max(0, Math.min(99, Number.parseInt(item.dailyAcCapacity ?? item.capacity ?? item.acCount ?? 0, 10) || 0));
    const isAvailable =
      item.isAvailable !== undefined
        ? Boolean(item.isAvailable)
        : item.available !== undefined
          ? Boolean(item.available)
          : String(item.status || "available").trim() !== "busy";

    next[coverageKey] = {
      isAvailable,
      dailyAcCapacity,
    };
    return next;
  }, {});
}

async function readTechnicianExcelCodeLookup(env) {
  try {
    const { results } = await env.DB.prepare(
      `SELECT
         id,
         user_id,
         name,
         manager_technician_id,
         team_role,
         COALESCE(excel_technician_code, '') AS excel_technician_code
       FROM technicians`
    ).all();

    return buildTechnicianExcelCodeLookup(results || []);
  } catch (error) {
    const message = String(error?.message || error || "").toLowerCase();
    if (message.includes("no such column") && message.includes("excel_technician_code")) {
      return new Map();
    }

    throw error;
  }
}

function resolveLinkedTechnicianFromImportedAssignment(normalized = {}, technicianCodeLookup = new Map()) {
  const assignment = readImportedTechnicianAssignment(normalized);
  const exactExcelTechnicianCode = normalizeExcelTechnicianCodeSingle(
    assignment.techId || normalized.excelTechnicianCode || normalized.techId || extractImportReferenceValue({ notes: normalized.notes }, "Tech ID")
  );
  const fallbackTechnicianCode = normalizeExcelTechnicianCodeSingle(assignment.techCode || normalized.techCode || "");
  const technician =
    resolveTechnicianByExcelCode(technicianCodeLookup, exactExcelTechnicianCode)
    || resolveTechnicianByExcelCode(technicianCodeLookup, fallbackTechnicianCode);

  return {
    assignment,
    excelTechnicianCode: technician && fallbackTechnicianCode && !technicianCodeLookup.get(exactExcelTechnicianCode)
      ? fallbackTechnicianCode
      : exactExcelTechnicianCode,
    technician,
  };
}

function isRegionalLeadTechnician(technician = {}) {
  if (String(technician.teamRole || technician.team_role || "manager") !== "manager"
      || technician.managerTechnicianId || technician.manager_technician_id) {
    return false;
  }
  const coverageKeys = normalizeTechnicianCoverageKeys(
    technician.coverageKeys || technician.coverage_json || technician.zone || ""
  );
  return coverageKeys.some((key) => getTechnicianCoverageByKey(key)?.type === "region");
}

const autoAssignmentDeps = {
  normalizeTechnicianCoverageKey,
  doesTechnicianCoverCity,
  isRegionalLeadTechnician,
};

async function readTechnicianAutoAssignmentContext(env, areaClusters = [], rawOrders = []) {
  const technicians = (await readTechnicians(env))
    .map((technician) => ({
      ...technician,
      numericId: Number(technician.id || 0),
      numericUserId: Number(technician.userId || 0),
    }))
    .filter((technician) => technician.numericId > 0);

  const context = createEmptyAutoAssignmentContext(technicians, areaClusters);
  const scopedCities = Array.from(
    new Set(
      (Array.isArray(rawOrders) ? rawOrders : [])
        .map((order) => String(order?.city || "").trim())
        .filter(Boolean)
    )
  );

  let results = [];
  if (scopedCities.length) {
    const placeholders = scopedCities.map(() => "?").join(", ");
    const response = await env.DB.prepare(
      `SELECT technician_id, city, district, scheduled_date, preferred_date, created_at, ac_count
       FROM service_orders
       WHERE technician_id IS NOT NULL
         AND status NOT IN ('completed', 'canceled')
         AND city IN (${placeholders})`
    )
      .bind(...scopedCities)
      .all();
    results = response.results || [];
  }

  for (const row of results || []) {
    applyTechnicianOrderLoadToContext(
      context,
      {
        technicianId: row.technician_id,
        city: row.city,
        district: row.district,
        scheduledDate: row.scheduled_date,
        preferredDate: row.preferred_date,
        createdAt: row.created_at,
        acCount: row.ac_count,
      },
      areaClusters,
      autoAssignmentDeps
    );
  }

  return context;
}

function registerAutoAssignedOrderLoad(context, normalized = {}, technicianId) {
  registerAutoAssignedOrderLoadOnContext(context, normalized, technicianId, autoAssignmentDeps);
}

function resolveSmartTechnicianForImportedOrder(normalized = {}, context = null) {
  return resolveSmartTechnicianMatch(normalized, context, autoAssignmentDeps);
}

function resolveImportedTechnicianTarget(normalized = {}, options = {}) {
  if (options.assignmentPolicyMode === true) return {technician:null,source:"",assignmentMatch:null};
  const explicitMatch = resolveLinkedTechnicianFromImportedAssignment(normalized, options.technicianCodeLookup);
  const assignmentSettings = options.assignmentSettings || options.autoAssignmentContext?.assignmentSettings || {};
  const allowCityFallback = options.allowCityFallback === true || options.allowCoverageFallback === true;

  if (options.allowExcelCodeAssignment === true && explicitMatch.technician) {
    return {
      ...explicitMatch,
      source: "excel_code",
      assignmentMatch: null,
    };
  }

  if (assignmentSettings.enabled !== true) {
    return {
      ...explicitMatch,
      source: "",
      technician: null,
      assignmentMatch: null,
    };
  }

  if (explicitMatch.excelTechnicianCode && !allowCityFallback) {
    return {
      ...explicitMatch,
      source: "",
      technician: null,
      assignmentMatch: null,
    };
  }

  if (!allowCityFallback) {
    return {
      ...explicitMatch,
      source: "",
      technician: null,
      assignmentMatch: null,
    };
  }

  const smartMatch = resolveSmartTechnicianForImportedOrder(normalized, options.autoAssignmentContext);
  return {
    ...explicitMatch,
    source: smartMatch.source || "",
    technician: smartMatch.technician,
    assignmentMatch: smartMatch.match,
  };
}

function extractLatestAssignmentMetadata(auditLog = []) {
  const entries = normalizeAuditLogEntries(auditLog);
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (String(entry?.type || "").trim() !== "assignment") {
      continue;
    }

    return {
      source: String(entry?.source || "").trim(),
      reason: String(entry?.message || "").trim(),
      autoAssigned: entry?.autoAssigned === true,
      technicianId: Number(entry?.technicianId || 0) || null,
      technicianName: String(entry?.technicianName || "").trim(),
      createdAt: String(entry?.createdAt || "").trim(),
    };
  }

  return {
    source: "",
    reason: "",
    autoAssigned: false,
    technicianId: null,
    technicianName: "",
    createdAt: "",
  };
}

function deriveOrderAssignmentPresentation(row = {}, importedTechnician = {}, auditLog = []) {
  const latestAssignment = extractLatestAssignmentMetadata(auditLog);
  if (latestAssignment.reason || latestAssignment.source) {
    return latestAssignment;
  }

  if (!Number(row?.technician_id || 0)) {
    return latestAssignment;
  }

  const fallbackSource = importedTechnician?.techId
    ? "excel_code"
    : String(row?.source || "").trim() !== "manual"
      ? "coverage_city"
      : "";
  const fallbackReason = buildImportedAssignmentReason(
    {
      city: row?.city,
      district: row?.district,
      techId: importedTechnician?.techId || "",
      excelTechnicianCode: importedTechnician?.techId || "",
    },
    { id: row?.technician_id, name: row?.technician_name },
    fallbackSource
  );

  return {
    ...latestAssignment,
    source: fallbackSource,
    reason: fallbackReason,
    autoAssigned: fallbackSource === "excel_code" || isCoverageAssignmentSource(fallbackSource),
    technicianId: Number(row?.technician_id || 0) || null,
    technicianName: String(row?.technician_name || "").trim(),
  };
}

function normalizeTechnicianCoverageKeys(value) {
  const input = Array.isArray(value)
    ? value
    : typeof value === "string" && value.trim().startsWith("[")
      ? parseJsonArray(value)
      : String(value || "")
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);

  return Array.from(
    new Set(
      (Array.isArray(input) ? input : [])
        .map((item) => normalizeTechnicianCoverageKey(item))
        .filter(Boolean)
    )
  );
}

function normalizeTechnicianStatus(status) {
  return ["available", "busy"].includes(String(status || "").trim()) ? String(status).trim() : "available";
}

function normalizeServerRole(role) {
  return String(role || "").trim();
}

function normalizeRoleList(roles = []) {
  return Array.from(
    new Set(
      (Array.isArray(roles) ? roles : [roles])
        .map((role) => normalizeServerRole(role))
        .filter(Boolean)
    )
  );
}

function resolveRequestedWorkspaceRole(requestedRole, availableRoles = []) {
  const normalizedRoles = normalizeRoleList(availableRoles);
  const normalizedRequestedRole = normalizeServerRole(requestedRole);

  if (normalizedRequestedRole && normalizedRoles.includes(normalizedRequestedRole)) {
    return normalizedRequestedRole;
  }

  if (normalizedRoles.includes("admin")) {
    return "admin";
  }

  if (normalizedRoles.includes("customer_service")) {
    return "customer_service";
  }

  if (normalizedRoles.includes("operations_manager")) {
    return "operations_manager";
  }

  if (normalizedRoles.includes("excel_uploader")) {
    return "excel_uploader";
  }

  if (normalizedRoles.includes("accountant")) {
    return "accountant";
  }

  if (normalizedRoles.includes("technician")) {
    return "technician";
  }

  if (normalizedRoles.includes("customer")) {
    return "customer";
  }

  return normalizedRoles[0] || "";
}

function isMissingUserWorkspaceRolesTableError(error) {
  return String(error?.message || error || "").toLowerCase().includes("user_workspace_roles");
}

async function readUserWorkspaceRoles(env, userId, baseRole = "") {
  const fallbackRoles = normalizeRoleList([baseRole]);

  if (!Number(userId)) {
    return fallbackRoles;
  }

  try {
    const { results } = await env.DB.prepare("SELECT role FROM user_workspace_roles WHERE user_id = ? ORDER BY role ASC")
      .bind(Number(userId))
      .all();

    return normalizeRoleList([baseRole, ...(results || []).map((row) => row.role)]);
  } catch (error) {
    if (isMissingUserWorkspaceRolesTableError(error)) {
      return fallbackRoles;
    }

    throw error;
  }
}

function normalizeSaudiPhoneNumber(value) {
  const digits = String(value || "")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/\D/g, "")
    .replace(/^00/, "");
  if (!digits) {
    return "";
  }

  if (digits.startsWith("966")) {
    return `0${digits.slice(3).replace(/^0/, "")}`;
  }

  if (digits.startsWith("5") && digits.length === 9) {
    return `0${digits}`;
  }

  if (digits.startsWith("0")) {
    return digits;
  }

  return digits.length === 9 ? `0${digits}` : digits;
}

function normalizeDeliveryType(value) {
  const normalized = String(value || "none").trim().toLowerCase();
  return ["none", "standard", "express_24h"].includes(normalized) ? normalized : "none";
}

function normalizeImportedOrderStatus(value) {
  const normalized = String(value || "pending").trim().toLowerCase();
  if (isZamilAwaitingOtpStatus(normalized)) return "in_transit";
  if (normalized.includes("check shipment") || normalized.includes("shipment check") || normalized.includes("warehouse")) {
    return "pending";
  }
  if (["canceled", "cancelled"].includes(normalized) || normalized.includes("cancel") || normalized.includes("ملغي")) {
    return "canceled";
  }
  if (normalized.includes("partial") || normalized.includes("partially") || normalized.includes("جزئ")) {
    return "pending";
  }
  if (isZamilUncompletedStatus(normalized)) return "pending";
  if (
    ["completed", "done", "closed", "installed", "delivered"].includes(normalized) ||
    normalized.includes("completed") ||
    normalized.includes("closed") ||
    normalized.includes("installed") ||
    normalized.includes("delivered") ||
    normalized.includes("مكتمل") ||
    normalized.includes("مغلق") ||
    normalized.includes("منجز")
  ) {
    return "completed";
  }
  if (normalized.includes("return") || normalized.includes("refund") || normalized.includes("إرجاع") || normalized.includes("ارجاع") || normalized.includes("مرتجع") || normalized.includes("استرجاع")) {
    return "return_request";
  }
  if (["in_transit", "in transit", "in_progress", "in progress", "out for delivery", "picked up"].includes(normalized)) {
    return "in_transit";
  }
  if (["scheduled", "assigned", "ready to pickup", "pick up requested", "rescheduled", "shipped"].includes(normalized)) {
    return "scheduled";
  }
  return "pending";
}

function isImportedOrderActionable(value) {
  return !["completed", "canceled"].includes(normalizeImportedOrderStatus(value));
}

function normalizeOrderReferenceKey(value) {
  return String(value || "").trim().toUpperCase();
}

function escapeNoteLabel(label) {
  return String(label || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractImportReferenceValue(source, label) {
  const directValue = String(source?.[label] || source?.[`${label}Id`] || source?.importMeta?.[label] || "").trim();
  if (directValue) {
    return directValue;
  }

  const text = String(source?.notes || "").trim();
  if (!text) {
    return "";
  }

  const match = text.match(new RegExp(`(?:^|\\n)${escapeNoteLabel(label)}\\s*:\\s*(.+?)(?:\\n|$)`, "i"));
  return String(match?.[1] || "").trim();
}

function upsertStructuredNoteLine(text, label, value) {
  const pattern = new RegExp(`^${escapeNoteLabel(label)}\\s*:`, "i");
  const lines = String(text || "")
    .split(/\n+/)
    .map((line) => String(line || "").trim())
    .filter(Boolean)
    .filter((line) => !pattern.test(line));
  const normalizedValue = String(value || "").trim();

  if (normalizedValue) {
    lines.push(`${label}: ${normalizedValue}`);
  }

  return lines.join("\n");
}

function normalizeServiceOrderNotes(notes, references = {}) {
  let nextNotes = String(notes || "").trim();
  nextNotes = upsertStructuredNoteLine(nextNotes, "SO ID", references.soId);
  nextNotes = upsertStructuredNoteLine(nextNotes, "WO ID", references.woId);
  return nextNotes;
}

const IMPORTED_NOTE_LABELS = new Map(
  [
    "SO ID",
    "WO ID",
    "Zamil status",
    "Excel status",
    "Email",
    "Delivery date",
    "Pickup date",
    "Installation date",
    "Shipping city",
    "Shipping address",
    "Devices",
    "Completed within SLA",
    "Completed Exceed SLA",
    "Courier",
    "Courier number",
    "Chat Log",
    "Tech ID",
    "Area Code",
    "Tech Code",
    "Area Name",
    "Tech Short Name",
  ].map((label) => [label.toLowerCase(), label])
);

const MANAGED_IMPORTED_NOTE_LABELS = new Set([
  ...IMPORTED_NOTE_LABELS.keys(),
  "sheet",
  "id",
  "category",
  "ready for pickup",
  "order date",
  "month",
  "effective schedule date",
  "bundled items",
  "device count",
  "source",
  "customer",
  "phone",
  "chat message",
]);

function readStructuredNoteLine(line) {
  const match = String(line || "").match(/^([^:]{1,80})\s*:\s*(.*)$/);
  if (!match) {
    return null;
  }
  return {
    label: match[1].trim(),
    value: match[2].trim(),
  };
}

function normalizeImportedNoteLabel(label) {
  const key = String(label || "").trim().toLowerCase();
  if (key === "chat message") {
    return "Chat Log";
  }
  return IMPORTED_NOTE_LABELS.get(key) || "";
}

function isManagedImportedNoteLine(line) {
  const parsed = readStructuredNoteLine(line);
  return parsed ? MANAGED_IMPORTED_NOTE_LABELS.has(parsed.label.toLowerCase()) : false;
}

function compactImportedNotes(importedNotes) {
  const values = new Map();

  for (const line of String(importedNotes || "").split(/\r?\n/)) {
    const parsed = readStructuredNoteLine(line);
    if (!parsed?.value) {
      continue;
    }

    const canonicalLabel = normalizeImportedNoteLabel(parsed.label);
    if (canonicalLabel) {
      values.set(canonicalLabel, parsed.value);
    }
  }

  return Array.from(IMPORTED_NOTE_LABELS.values())
    .map((label) => [label, values.get(label) || ""])
    .filter(([, value]) => Boolean(value))
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n");
}

function mergeImportedNotes(existingNotes, importedNotes, references = {}) {
  const normalizedExisting = String(existingNotes || "")
    .split(/\r?\n/)
    .map((line) => String(line || "").trim())
    .filter(Boolean)
    .filter((line) => !isManagedImportedNoteLine(line))
    .join("\n");
  const normalizedImported = compactImportedNotes(importedNotes);

  if (!normalizedExisting) {
    return normalizeServiceOrderNotes(normalizedImported, references);
  }

  if (!normalizedImported) {
    return normalizeServiceOrderNotes(normalizedExisting, references);
  }

  const mergedBody = [normalizedExisting, normalizedImported]
    .filter(Boolean)
    .filter((value, index, items) => items.indexOf(value) === index)
    .join("\n");

  return normalizeServiceOrderNotes(mergedBody, references);
}

function readServiceOrderReferenceIds(source = {}) {
  const requestNumber = String(source.requestNumber || source.request_number || "").trim();
  const soId = String(
    source.soId || source.external_order_id ||
      extractImportReferenceValue(source, "soId") ||
      extractImportReferenceValue(source, "SO ID") ||
      requestNumber
  ).trim();
  const woId = String(
    source.woId || source.external_work_order_id || extractImportReferenceValue(source, "woId") || extractImportReferenceValue(source, "WO ID") || ""
  ).trim();

  return {
    requestNumber,
    soId,
    woId,
  };
}

async function readServiceOrderReferenceRegistry(env, excludeOrderId = null, options = {}) {
  const includeArchived = options?.includeArchived === true;
  const scopedReferences = Array.isArray(options?.sources)
    ? [...new Set(options.sources.flatMap((source) => {
        const refs = readServiceOrderReferenceIds(source);
        return [refs.requestNumber, refs.soId, refs.woId]
          .map((value) => String(value || "").trim())
          .filter(Boolean);
      }))]
    : [];
  if (!scopedReferences.length) {
    return { requestNumbers: new Map(), soIds: new Map(), woIds: new Map() };
  }
  const database = getDatabase(env);
  const { results } = await database.serviceOrders.listReferenceRows({
    references: scopedReferences,
    excludeOrderId,
  });
  const registry = {
    requestNumbers: new Map(),
    soIds: new Map(),
    woIds: new Map(),
  };

  for (const row of results || []) {
    registerOrderReferenceIds(registry, row, {
      orderId: Number(row.id),
      customerName: String(row.customer_name || "").trim(),
      scope: "active",
    });
  }

  if (includeArchived) {
    const archivedRows = await database.orderArchives.listReferenceRows({ references: scopedReferences });

    for (const row of archivedRows.results || []) {
      registerOrderReferenceIds(registry, row, {
        orderId: Number(row.original_order_id || 0),
        archiveId: Number(row.id),
        originalOrderId: Number(row.original_order_id || 0),
        customerName: String(row.customer_name || "").trim(),
        scope: "archived",
      });
    }
  }
  return registry;
}

function registerOrderReferenceIds(registry, source = {}, entry = {}) {
  const refs = readServiceOrderReferenceIds(source);
  const payload = {
    orderId: Number(entry.orderId || source.id || 0),
    archiveId: Number(entry.archiveId || 0) || null,
    originalOrderId: Number(entry.originalOrderId || 0) || null,
    scope: String(entry.scope || "active"),
    customerName: String(entry.customerName || source.customer_name || source.customerName || "").trim(),
    requestNumber: refs.requestNumber,
    soId: refs.soId,
    woId: refs.woId,
  };
  const mappings = [
    ["woIds", refs.woId],
    ["soIds", refs.soId],
    ["requestNumbers", refs.requestNumber],
  ];

  for (const [bucket, value] of mappings) {
    const normalizedKey = normalizeOrderReferenceKey(value);
    if (!normalizedKey || registry[bucket].has(normalizedKey)) {
      continue;
    }

    registry[bucket].set(normalizedKey, {
      ...payload,
      value: String(value || "").trim(),
    });
  }
}

function findDuplicateOrderReference(registry, source = {}) {
  const refs = readServiceOrderReferenceIds(source);
  const checks = [
    ["woIds", refs.woId, "woId"],
    ["soIds", refs.soId, "soId"],
    ["requestNumbers", refs.requestNumber, "requestNumber"],
  ];

  for (const [bucket, value, field] of checks) {
    const normalizedKey = normalizeOrderReferenceKey(value);
    if (!normalizedKey) {
      continue;
    }

    const conflict = registry[bucket]?.get(normalizedKey);
    if (conflict) {
      return {
        ...conflict,
        field,
      };
    }
  }

  return null;
}

function buildDuplicateOrderMessage(conflict) {
  if (!conflict) {
    return "Duplicate order reference detected";
  }

  if (conflict.field === "woId") {
    return `WO ID already exists: ${conflict.value}`;
  }

  if (conflict.field === "soId") {
    return `SO ID already exists: ${conflict.value}`;
  }

  return `Request number already exists: ${conflict.value}`;
}

function isFastDeliveryCity(city) {
  return FAST_DELIVERY_CITIES.includes(String(city || "").trim());
}

function normalizeServiceItems(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      const id = String(item?.id || "").trim();
      const description = String(item?.description || "").trim();
      const price = Number(item?.price ?? 0) || 0;
      const unit = String(item?.unit || "").trim();
      const quantity = Math.max(1, Number(item?.quantity) || 1);
      const totalPrice = Number(item?.totalPrice ?? price * quantity) || 0;

      if (!id || !description || price <= 0) {
        return null;
      }

      return {
        id,
        description,
        price,
        unit,
        quantity,
        totalPrice,
      };
    })
    .filter(Boolean);
}

function parseStoredServiceItems(rawValue) {
  try {
    return normalizeServiceItems(JSON.parse(rawValue || "[]"));
  } catch {
    return [];
  }
}

function calculateServiceItemsTotal(items = []) {
  return normalizeServiceItems(items).reduce((sum, item) => sum + (Number(item.totalPrice) || 0), 0);
}

function normalizeAuditLogEntries(entries) {
  return (Array.isArray(entries) ? entries : [])
    .map((entry, index) => {
      const message = String(entry?.message || "").trim();
      if (!message) {
        return null;
      }

      return {
        id:
          String(entry?.id || "").trim() ||
          `audit-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
        type: String(entry?.type || "note").trim() || "note",
        actor: String(entry?.actor || "system").trim() || "system",
        source: String(entry?.source || "").trim(),
        autoAssigned: entry?.autoAssigned === true,
        technicianId: Number(entry?.technicianId || 0) || null,
        technicianName: String(entry?.technicianName || "").trim(),
        message,
        createdAt: String(entry?.createdAt || new Date().toISOString()).trim() || new Date().toISOString(),
      };
    })
    .filter(Boolean);
}

function extractExcelStatusFromNotes(notes) {
  const text = String(notes || "");
  const zamilMatch = text.match(/(?:^|\n)Zamil status:\s*(.+?)(?:\n|$)/i);
  if (zamilMatch?.[1]) {
    return String(zamilMatch[1]).trim();
  }
  const excelMatch = text.match(/(?:^|\n)Excel status:\s*(.+?)(?:\n|$)/i);
  return String(excelMatch?.[1] || "").trim();
}

function formatManualOrderDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }

  const normalized = String(value || "").trim();
  if (!normalized) {
    return "";
  }

  const dayFirstMatch = normalized.match(/^(\d{1,2})-(\d{1,2})-(\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
  if (dayFirstMatch) {
    const [, day, month, year] = dayFirstMatch;
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const yearFirstMatch = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
  if (yearFirstMatch) {
    const [, year, month, day] = yearFirstMatch;
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  return normalized;
}

function buildManualOrderMapsLink(addressText) {
  const query = String(addressText || "").trim();
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : "";
}

function extractManualOrderDistrict(addressText, city) {
  const normalizedCity = String(city || "").trim().toLowerCase();
  const parts = String(addressText || "")
    .replace(/^.*?\s-\s*/, "")
    .split(",")
    .map((part) => String(part || "").trim())
    .filter(Boolean);

  if (!parts.length) {
    return String(city || "").trim();
  }

  const cityIndex = parts.findIndex((part) => String(part || "").trim().toLowerCase() === normalizedCity);
  if (cityIndex > 0) {
    return parts[cityIndex - 1];
  }

  return parts[1] || parts[0] || String(city || "").trim();
}

function inferManualOrderAcType(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!text) {
    return "split";
  }
  if (text.includes("window") || text.includes("شباك")) {
    return "window";
  }
  if (text.includes("cassette") || text.includes("كاسيت")) {
    return "cassette";
  }
  if (text.includes("duct") || text.includes("دكت")) {
    return "duct";
  }
  if (text.includes("concealed") || text.includes("مخفي")) {
    return "concealed";
  }
  return "split";
}

function buildManualOrderAcDetails(devList = [], fallbackCount = 1) {
  const counts = new Map();
  for (const deviceName of Array.isArray(devList) ? devList : []) {
    const type = inferManualOrderAcType(deviceName);
    counts.set(type, (counts.get(type) || 0) + 1);
  }

  if (!counts.size) {
    counts.set("split", Math.max(1, Number(fallbackCount) || 1));
  }

  return Array.from(counts.entries()).map(([type, quantity], index) => ({
    id: `manual-${type}-${index}`,
    type,
    quantity,
  }));
}

function buildManualInstallationOrderNotes(body, parsedOrder) {
  const lines = [
    ["SO ID", parsedOrder.soId],
    ["WO ID", parsedOrder.woId],
    ["Customer", parsedOrder.customer],
    ["Email", body.email],
    ["Phone", parsedOrder.phone],
    ["Secondary phone", body.secondaryPhone],
    ["WhatsApp phone", body.whatsappPhone],
    ["Delivery date", formatManualOrderDate(body.deliveryDate || parsedOrder.deliveryDate)],
    ["Pickup date", formatManualOrderDate(body.pickupDate || parsedOrder.pickDate)],
    ["Installation date", formatManualOrderDate(body.installationDate || body.instDate)],
    ["Preferred time", body.preferredTime || body.scheduledTime],
    ["Excel status", parsedOrder.status],
    ["Bundled items", body.bundledItems],
    ["Device count", parsedOrder.devCount],
    ["Shipping city", parsedOrder.city],
    ["District", body.district],
    ["Shipping address", parsedOrder.address],
    ["Landmark", body.landmark],
    ["Map link", body.mapLink],
    ["Devices", String(body.devices || "").trim().split(/\r?\n/).map((line) => String(line || "").trim()).filter(Boolean).join(" | ")],
    ["Completed within SLA", parsedOrder.withinSLA],
    ["Completed Exceed SLA", parsedOrder.exceedSLA],
    ["Courier", parsedOrder.courier],
    ["Courier number", parsedOrder.courierNum],
    ["Chat Log", String(body.chatLog || body.chat_message || "").trim()],
    ["Tech ID", parsedOrder.techId],
    ["Area Code", parsedOrder.areaCode],
    ["Tech Code", parsedOrder.techCode],
    ["Area Name", parsedOrder.areaName],
    ["Tech Short Name", parsedOrder.techShortName],
  ];

  return normalizeServiceOrderNotes(
    lines
      .map(([label, value]) => [label, String(value || "").trim()])
      .filter(([, value]) => Boolean(value))
      .map(([label, value]) => `${label}: ${value}`)
      .join("\n"),
    {
      idRef: parsedOrder.soId || parsedOrder.woId,
      soId: parsedOrder.soId,
      woId: parsedOrder.woId,
    }
  );
}

function normalizeManualInstallationServiceOrderInput(body) {
  const parsedOrder = normalizeInstallationWorkOrderRow({
    "SO ID": body.soId || body.requestNumber || body["SO ID"] || "",
    "WO ID": body.woId || body["WO ID"] || "",
    Customer: body.customer || body.customerName || body.Customer || "",
    Email: body.email || body.Email || "",
    Phone: body.phone || body.Phone || "",
    "Secondary Phone": body.secondaryPhone || body["Secondary Phone"] || "",
    "WhatsApp Phone": body.whatsappPhone || body["WhatsApp Phone"] || "",
    "Installation date": body.installationDate || body.instDate || body["Installation date"] || "",
    "Delivery date": body.deliveryDate || body["Delivery date"] || "",
    "Pickup date": body.pickupDate || body["Pickup date"] || "",
    Devices: body.devices || body.Devices || "",
    "Bundled Items": body.bundledItems || body["Bundled Items"] || "",
    Status: body.status || body.Status || "Scheduled",
    "Shipping City": body.shippingCity || body.city || body["Shipping City"] || "",
    "Shipping Address": body.shippingAddress || body.addressText || body.address || body["Shipping Address"] || "",
    "Completed within SLA": body.withinSLA || body["Completed within SLA"] || "",
    "Completed Exceed SLA": body.exceedSLA || body["Completed Exceed SLA"] || "",
    Courier: body.courier || body.Courier || "",
    "Courier number": body.courierNum || body["Courier number"] || "",
    "Chat Log": body.chatLog || body["Chat Log"] || body["chat message"] || "",
  });

  const preferredDate = formatManualOrderDate(parsedOrder.deliveryDate || parsedOrder.instDate || parsedOrder.pickDate);
  const structuredDevices = (Array.isArray(body.deviceItems) ? body.deviceItems : [])
    .map((item) => ({ deviceTypeCode: normalizeReferenceCode(item?.code), type: String(item?.acType || "other").trim().toLowerCase(),
      label: String(item?.name || "").trim(), quantity: Math.max(1, Number(item?.quantity) || 1) }))
    .filter((item) => item.deviceTypeCode && item.label);
  const acDetails = structuredDevices.length ? structuredDevices : buildManualOrderAcDetails(parsedOrder.devList, parsedOrder.devCount);
  const explicitDistrict = String(body.district || body.area || "").trim();
  const district = explicitDistrict || extractManualOrderDistrict(parsedOrder.address, parsedOrder.city);
  const preferredTime = String(body.preferredTime || body.scheduledTime || "09:00").trim() || "09:00";
  const secondaryPhone = normalizeSaudiPhoneNumber(body.secondaryPhone || "");
  const whatsappPhone = normalizeSaudiPhoneNumber(body.whatsappPhone || parsedOrder.phone);
  const cityCode = normalizeReferenceCode(body.cityCode);
  const orderSourceCode = normalizeReferenceCode(body.orderSourceCode || "customer_service") || "customer_service";
  const intakeChannelCode = normalizeReferenceCode(body.intakeChannelCode || body.sourceChannel || "phone") || "phone";
  const importMethodCode = normalizeReferenceCode(body.importMethodCode || "manual") || "manual";

  if (!parsedOrder.soId || !parsedOrder.customer || !parsedOrder.phone || !preferredDate || !parsedOrder.city || !parsedOrder.address || !acDetails.length) {
    return {
      error: "SO ID, customer, phone, installation or delivery or pickup date, devices, shipping city, and shipping address are required",
    };
  }

  return {
    requestNumber: parsedOrder.soId,
    idRef: parsedOrder.soId || parsedOrder.woId,
    customerName: parsedOrder.customer,
    phone: parsedOrder.phone,
    secondaryPhone,
    whatsappPhone,
    city: parsedOrder.city,
    cityCode,
    district: district || parsedOrder.city,
    addressText: parsedOrder.address,
    landmark: String(body.landmark || "").trim(),
    mapLink: String(body.mapLink || "").trim() || buildManualOrderMapsLink(parsedOrder.address),
    sourceChannel: orderSourceCode,
    orderSourceCode,
    intakeChannelCode,
    importMethodCode,
    serviceSummary: String(body.devices || "")
      .split(/\r?\n/)
      .map((line) => String(line || "").trim())
      .filter(Boolean)
      .join(" | "),
    importStatus: parsedOrder.status,
    priority: String(body.priority || "normal").trim() || "normal",
    deliveryType: normalizeDeliveryType(body.deliveryType || (parsedOrder.deliveryDate && !parsedOrder.instDate ? "standard" : "none")),
    preferredDate,
    preferredTime,
    notes: buildManualInstallationOrderNotes(body, parsedOrder),
    soId: parsedOrder.soId,
    woId: parsedOrder.woId,
    acDetails,
    deviceTypeCodes: structuredDevices.map((item) => item.deviceTypeCode),
    primaryAcType: acDetails[0]?.type || "split",
    totalQuantity: Math.max(1, Number(parsedOrder.devCount) || acDetails.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)),
    technicianId: Number(body.technicianId || body.technician_id || 0) || null,
  };
}

function normalizeCustomerServiceComplaintInput(body) {
  const phone = normalizeSaudiPhoneNumber(body.phone || body.customerPhone);
  const customerName = String(body.customerName || body.customer || "").trim();
  const city = String(body.city || body.shippingCity || "").trim();
  const district = String(body.district || city || "").trim();
  const addressText = String(body.addressText || body.address || body.shippingAddress || city || "").trim();
  const category = String(body.category || body.complaintCategory || "other").trim();
  const categoryLabels = {
    billing: "Billing",
    damage: "Damage",
    delay: "Delay",
    delivery: "Delivery",
    installation: "Installation",
    missing_item: "Missing item",
    other: "Other",
    service_quality: "Service quality",
    technician_behavior: "Technician behavior",
    warranty: "Warranty",
  };
  const categoryLabel = String(body.categoryLabel || categoryLabels[category] || category).trim();
  const complaintChannel = String(body.complaintChannel || body.sourceChannel || body.source || "phone").trim();
  const urgency = String(body.urgency || body.priority || "normal").trim();
  const contactPreference = String(body.contactPreference || "phone").trim();
  const preferredResolution = String(body.preferredResolution || body.resolutionAction || "call_customer").trim();
  const followUpDate = formatManualOrderDate(body.followUpDate || body.preferredDate || body.date || new Date().toISOString().slice(0, 10));
  const details = String(body.details || body.complaintDetails || body.notes || "").trim();
  const preferredDate = followUpDate;
  const requestNumber = String(body.requestNumber || body.soId || `CMP-${Date.now()}`).trim();
  const linkedOrderId = String(body.linkedOrderId || body.relatedOrderId || "").trim();
  const linkedOrderNumericId = Number(linkedOrderId.replace(/^ORD-/i, ""));
  const linkedOrderReference = String(body.linkedOrderReference || body.relatedOrderReference || "").trim();
  const complaintStatus = normalizeComplaintStatus(body.complaintStatus || "open");
  const complaintStage = normalizeComplaintStage(body.complaintStage || "customer_service");

  if (!phone || !customerName || !city || !addressText || !category || !complaintChannel || !urgency || !contactPreference || !preferredResolution || !preferredDate || !details) {
    return {
      error: "Customer phone, customer name, city, address, complaint source, urgency, contact preference, follow-up date, expected action, and complaint details are required",
    };
  }

  const notes = normalizeServiceOrderNotes(
    [
      `Complaint type: ${categoryLabel}`,
      `Complaint category: ${category}`,
      `Complaint channel: ${complaintChannel}`,
      `Complaint urgency: ${urgency}`,
      `Contact preference: ${contactPreference}`,
      `Preferred resolution: ${preferredResolution}`,
      `Follow-up date: ${preferredDate}`,
      `Complaint status: ${complaintStatus}`,
      `Complaint stage: ${complaintStage}`,
      `Customer phone: ${phone}`,
      `Customer file source: customer_service`,
      linkedOrderId ? `Linked order id: ${linkedOrderId}` : "",
      linkedOrderReference ? `Linked order reference: ${linkedOrderReference}` : "",
      `Complaint details: ${details}`,
      "",
      details,
    ].join("\n"),
    {
      soId: requestNumber,
      woId: "",
    }
  );

  return {
    complaintCase: {
      reference: requestNumber,
      linked_service_order_id: Number.isSafeInteger(linkedOrderNumericId) && linkedOrderNumericId > 0 ? linkedOrderNumericId : null,
      linked_order_reference: linkedOrderReference,
      customer_name: customerName,
      customer_phone: phone,
      city,
      address_text: addressText,
      category,
      channel: complaintChannel,
      urgency,
      contact_preference: contactPreference,
      preferred_resolution: preferredResolution,
      details,
      follow_up_date: preferredDate,
    },
    requestNumber,
    idRef: requestNumber,
    customerName,
    phone,
    secondaryPhone: "",
    whatsappPhone: phone,
    city,
    district,
    addressText,
    landmark: "",
    mapLink: buildManualOrderMapsLink(addressText),
    sourceChannel: "complaint",
    serviceSummary: `Complaint follow-up - ${categoryLabel}`,
    importStatus: "pending",
    priority: ["critical", "urgent"].includes(urgency.toLowerCase()) ? "urgent" : "normal",
    deliveryType: "none",
    preferredDate,
    preferredTime: String(body.preferredTime || "09:00").trim(),
    notes,
    soId: requestNumber,
    woId: "",
    acDetails: [{ id: "complaint-follow-up", type: "split", quantity: 1 }],
    primaryAcType: "split",
    totalQuantity: 1,
    complaintCategory: category,
    complaintDetails: details,
    complaintStatus,
    complaintStage,
  };
}

function normalizeComplaintStatus(value) {
  const normalized = String(value || "open").trim().toLowerCase();
  if (["closed", "closed_by_customer_service", "resolved"].includes(normalized)) return "closed";
  if (["pending_manager_review", "manager_review", "technician_manager"].includes(normalized)) return "pending_manager_review";
  if (["assigned_to_technician", "technician", "in_progress"].includes(normalized)) return "assigned_to_technician";
  if (["new", "open", "pending"].includes(normalized)) return "open";
  return normalized || "open";
}

function normalizeComplaintStage(value) {
  const normalized = String(value || "customer_service").trim().toLowerCase();
  if (["closed", "resolved"].includes(normalized)) return "closed";
  if (["technician_manager", "manager", "manager_review", "pending_manager_review"].includes(normalized)) return "technician_manager";
  if (["technician", "assigned_to_technician", "field"].includes(normalized)) return "technician";
  return "customer_service";
}

function readLabeledNoteValue(notes = "", label = "") {
  const escaped = String(label || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(notes || "").match(new RegExp(`(?:^|\\n)${escaped}\\s*:\\s*(.*?)(?:\\n|$)`, "i"));
  return String(match?.[1] || "").trim();
}

function readComplaintDetailsFromNotes(notes = "") {
  const text = String(notes || "").trim();
  const marker = text.match(/(?:^|\n)Complaint details\s*:\s*(.*?)(?:\n|$)/i);
  if (marker?.[1]) return marker[1].trim();
  const parts = text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
  return parts.length > 1 ? parts.slice(1).join("\n\n") : "";
}

function setLabeledNoteValue(notes = "", label = "", value = "") {
  const cleanLabel = String(label || "").trim();
  const cleanValue = String(value || "").trim();
  const line = `${cleanLabel}: ${cleanValue}`;
  const escaped = cleanLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(^|\\n)${escaped}\\s*:\\s*.*?(?=\\n|$)`, "i");
  const text = String(notes || "").trim();
  if (pattern.test(text)) {
    return text.replace(pattern, (match, prefix) => `${prefix || ""}${line}`);
  }
  return [line, text].filter(Boolean).join("\n");
}

function normalizeServiceOrderInput(body) {
  if (setsCustomerPaidSource(body)) return { error: CPO_ERRORS.CPO_SOURCE_RESERVED.message };
  const requestNumber = String(body.requestNumber || "").trim();
  const customerName = String(body.customerName || "").trim();
  const phone = String(body.phone || "").trim();
  const secondaryPhone = String(body.secondaryPhone || "").trim();
  const whatsappPhone = String(body.whatsappPhone || body.phone || "").trim();
  const city = String(body.city || "").trim();
  const cityCode = normalizeReferenceCode(body.cityCode);
  const district = String(body.district || "").trim();
  const addressText = String(body.addressText || body.address || "").trim();
  const landmark = String(body.landmark || "").trim();
  const mapLink = String(body.mapLink || "").trim();
  const sourceChannel = String(body.sourceChannel || body.source || "الزامل").trim();
  const orderSourceCode = normalizeReferenceCode(body.orderSourceCode);
  const intakeChannelCode = normalizeReferenceCode(body.intakeChannelCode);
  const importMethodCode = normalizeReferenceCode(body.importMethodCode);
  const importSource = String(body.importSource || sourceChannel).trim();
  const providerId = String(body.providerId || "").trim();
  const serviceSummary = String(body.serviceSummary || body.workType || "").trim();
  const deliveryType = normalizeDeliveryType(body.deliveryType);
  const importStatus = normalizeImportedOrderStatus(body.importStatus || body.status);
  const priority = deliveryType === "none" ? String(body.priority || "normal").trim() : "urgent";
  const preferredDate = String(body.preferredDate || body.scheduledDate || "").trim();
  const preferredTime = String(body.preferredTime || body.scheduledTime || "").trim();
  const rawNotes = String(body.notes || "").trim();
  const soId = String(
    body.soId || extractImportReferenceValue(body, "soId") || extractImportReferenceValue(body, "SO ID") || requestNumber
  ).trim();
  const woId = String(
    body.woId || extractImportReferenceValue(body, "woId") || extractImportReferenceValue(body, "WO ID") || ""
  ).trim();
  const notes = normalizeServiceOrderNotes(rawNotes, {
    soId: soId || requestNumber,
    woId,
  });
  const acDetails = (Array.isArray(body.acDetails) ? body.acDetails : [])
    .map((item, index) => ({
      id: `ac-${Date.now()}-${index}`,
      type: String(item?.type || "").trim().toLowerCase(),
      quantity: Math.max(1, Number(item?.quantity) || 1),
    }))
    .filter((item) => item.type);

  if (!requestNumber || !customerName || !phone || !city || !district || !addressText || !mapLink || !serviceSummary || !preferredDate || !preferredTime || !acDetails.length) {
    return {
      error:
        "Request number, customer name, phone, city, district, address, map link, service summary, preferred date/time, and AC details are required",
    };
  }

  if (deliveryType === "express_24h" && !isFastDeliveryCity(city)) {
    return {
      error: "Fast delivery is only available in the listed major cities",
    };
  }

  return {
    requestNumber,
    customerName,
    phone,
    secondaryPhone,
    whatsappPhone,
    city,
    cityCode,
    district,
    addressText,
    landmark,
    mapLink,
    sourceChannel,
    orderSourceCode,
    intakeChannelCode,
    importMethodCode,
    importSource,
    providerId,
    serviceSummary,
    importStatus,
    priority,
    deliveryType,
    preferredDate,
    preferredTime,
    notes,
    soId: soId || requestNumber,
    woId,
    zamilHistory: readZamilHistory(body.zamilHistory),
    sourceDateBasis: String(body.importMeta?.taskDateBasis || body.sourceDateBasis || "").trim().toLowerCase(),
    acDetails,
    primaryAcType: acDetails[0]?.type || "split",
    totalQuantity: acDetails.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0),
  };
}

function normalizeReferenceCode(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_:-]{0,63}$/.test(normalized) ? normalized : "";
}

function calculateExtrasTotal(copperMeters, baseIncluded) {
  const copperTotal = Math.max(0, Number(copperMeters) || 0) * OPERATIONS_PRICING.copperPricePerMeter;
  return copperTotal + (baseIncluded ? OPERATIONS_PRICING.basePrice : 0);
}

function inferServiceCategory(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!text) {
    return "split_installation";
  }
  if (text.includes("cassette") || text.includes("كاسيت")) {
    return "cassette_installation";
  }
  if (text.includes("maintenance") || text.includes("preventive") || text.includes("صيانة") || text.includes("وقائية")) {
    return "preventive_maintenance";
  }
  return "split_installation";
}


function calculateElapsedMinutes(startedAt, endedAt = null) {
  const start = startedAt ? new Date(startedAt) : null;
  if (!start || Number.isNaN(start.getTime())) {
    return 0;
  }

  const end = endedAt ? new Date(endedAt) : new Date();
  if (!end || Number.isNaN(end.getTime())) {
    return 0;
  }

  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
}

function mapOrderStatusLabel(status) {
  return (
    {
      pending: "قيد الانتظار",
      scheduled: "تمت الجدولة",
      in_transit: "في الطريق",
      completed: "مكتمل",
      suspended: "معلقة",
      canceled: "ملغي",
      return_request: "طلب استرجاع",
    }[status] || status
  );
}

function readImportedTechnicianAssignment(normalized = {}) {
  const noteSource = { notes: String(normalized?.notes || "").trim() };
  const directTechId = String(normalized?.techId || extractImportReferenceValue(noteSource, "Tech ID") || "").trim();
  const directAreaCode = String(normalized?.areaCode || extractImportReferenceValue(noteSource, "Area Code") || "").trim();
  const directTechCode = String(normalized?.techCode || extractImportReferenceValue(noteSource, "Tech Code") || "").trim();
  const chatLog =
    extractImportReferenceValue(noteSource, "Chat Log") || extractImportReferenceValue(noteSource, "Chat message") || "";

  if (directTechId && !normalizeExcelTechnicianCodeSingle(directTechId)) {
    const chatAssignment = parseTechnicianAssignment(chatLog);
    if (chatAssignment.techId) {
      return chatAssignment;
    }

    if (directAreaCode || directTechCode) {
      return parseTechnicianAssignment(`* ${[directAreaCode, directTechCode].filter(Boolean).join("-")} - by:`);
    }
  }

  if (directTechId || directAreaCode || directTechCode) {
    return parseTechnicianAssignment(`* ${directTechId || [directAreaCode, directTechCode].filter(Boolean).join("-")} - by:`);
  }

  return parseTechnicianAssignment(chatLog);
}

async function notifyUsersAboutTechnicianAssignmentReview(env, normalized, relatedOrderId = null, options = {}) {
  const { assignment, technician } = resolveLinkedTechnicianFromImportedAssignment(normalized, options.technicianCodeLookup);
  const issues = getTechnicianAssignmentIssues(assignment);
  const hasAssignmentCode = Boolean(normalizeExcelTechnicianCode(assignment.techId));
  if (!issues.needsReview && (!hasAssignmentCode || technician)) {
    return;
  }

  const reference = normalized?.requestNumber || normalized?.soId || normalized?.woId || String(relatedOrderId || "").trim() || "-";
  const customer = String(normalized?.customerName || "").trim() || "customer";
  const issueSummary = [
    issues.missingAreaCode ? `Area code ${issues.areaCode || "-"} is missing` : "",
    issues.missingTechCode ? `Technician code ${issues.techCode || "-"} is missing` : "",
    !issues.needsReview && hasAssignmentCode && !technician ? `No linked technician exists for code ${assignment.techId || "-"}` : "",
  ]
    .filter(Boolean)
    .join(", ");

  await notifyUsersByRoles(
    env,
    ["admin", "operations_manager", "customer_service", "excel_uploader"],
    "Technician assignment review required",
    `Task ${reference}, customer ${customer}, has an assignment code requiring review (${issues.techId || "-"}). ${issueSummary}. Please assign a technician manually.`,
    relatedOrderId,
    "assignment_review"
  );
}

function resolveOrderRegionFields(city = "") {
  const cityKey = normalizeTechnicianCoverageKey(city);
  for (const [regionKey, cities] of Object.entries(TECHNICIAN_COVERAGE_REGION_MEMBERS)) {
    if (cities.includes(cityKey)) {
      const option = getTechnicianCoverageByKey(regionKey);
      return {
        regionKey,
        region: option?.en || regionKey,
        regionAr: option?.ar || regionKey,
        regionEn: option?.en || regionKey,
      };
    }
  }

  return {
    regionKey: "",
    region: "",
    regionAr: "",
    regionEn: "",
  };
}

function normalizeProductInput(body) {
  const name = (body.name || "").trim();
  const description = (body.description || "").trim();
  const category = (body.category || "device").trim();
  const city = (body.city || "Riyadh").trim();
  const pricePerDay = Number(body.pricePerDay);
  const rating = Number.isFinite(Number(body.rating)) ? Number(body.rating) : 0;
  const quantity = Number(body.quantity);
  const imageUrl = (body.imageUrl || "").trim() || null;

  if (!name || !description) {
    return { error: "Name and description are required" };
  }

  if (!Number.isFinite(pricePerDay) || pricePerDay < 0) {
    return { error: "Invalid price per day" };
  }

  if (!Number.isInteger(quantity) || quantity < 0) {
    return { error: "Quantity must be a non-negative integer" };
  }

  if (!Number.isFinite(rating) || rating < 0 || rating > 5) {
    return { error: "Rating must be between 0 and 5" };
  }

  return {
    name,
    description,
    category,
    city,
    pricePerDay,
    rating,
    quantity,
    imageUrl,
  };
}

function normalizeFooterSettingsInput(body) {
  const aboutText = String(body.aboutText || "").trim();
  const copyrightText = String(body.copyrightText || "").trim();
  const usefulLinks = normalizeFooterLinkList(body.usefulLinks, "label");
  const customerServiceLinks = normalizeFooterLinkList(body.customerServiceLinks, "label");
  const socialLinks = normalizeFooterLinkList(body.socialLinks, "platform");

  if (!aboutText) {
    return { error: "About text is required" };
  }

  if (!copyrightText) {
    return { error: "Copyright text is required" };
  }

  if (usefulLinks.error || customerServiceLinks.error || socialLinks.error) {
    return { error: usefulLinks.error || customerServiceLinks.error || socialLinks.error };
  }

  return {
    aboutText,
    copyrightText,
    usefulLinks: usefulLinks.items,
    customerServiceLinks: customerServiceLinks.items,
    socialLinks: socialLinks.items,
  };
}

function normalizeHomeSettingsInput(body) {
  const defaults = getDefaultHomeSettings();
  const heroKicker = String(body.heroKicker || "").trim();
  const heroTitle = String(body.heroTitle || "").trim();
  const heroSubtitle = String(body.heroSubtitle || "").trim();
  const heroNote = String(body.heroNote || "").trim();
  const primaryButtonText = String(body.primaryButtonText || "").trim();
  const primaryButtonUrl = String(body.primaryButtonUrl || "").trim();
  const secondaryButtonText = String(body.secondaryButtonText || "").trim();
  const secondaryButtonUrl = String(body.secondaryButtonUrl || "").trim();
  const stats = normalizeHomeStats(body.stats);
  const heroHighlights = normalizeHomeStringList(body.heroHighlights, "Hero highlights");
  const services = normalizeHomeStringList(body.services, "Services");
  const features = normalizeHomeStringList(body.features, "Features");
  const testimonials = normalizeHomeStringList(body.testimonials, "Testimonials");
  const galleryImages = normalizeHomeGalleryImages(body.galleryImages);
  const aboutTitle = String(body.aboutTitle || "").trim();
  const aboutText = String(body.aboutText || "").trim();
  const servicesTitle = String(body.servicesTitle || "").trim();
  const featuresTitle = String(body.featuresTitle || "").trim();
  const galleryTitle = String(body.galleryTitle || "").trim();
  const testimonialsTitle = String(body.testimonialsTitle || "").trim();
  const contactTitle = String(body.contactTitle || "").trim();
  const phone = String(body.phone || "").trim();
  const whatsappNumber = String(body.whatsappNumber || "").trim();
  const coverageText = String(body.coverageText || "").trim();
  const hoursText = String(body.hoursText || "").trim();

  if (!heroKicker || !heroTitle || !heroSubtitle) {
    return { error: "Hero content is required" };
  }

  if (!primaryButtonText || !primaryButtonUrl || !secondaryButtonText || !secondaryButtonUrl) {
    return { error: "Hero buttons are required" };
  }

  if (stats.error) {
    return { error: stats.error };
  }

  if (heroHighlights.error || services.error || features.error || testimonials.error || galleryImages.error) {
    return {
      error:
        heroHighlights.error ||
        services.error ||
        features.error ||
        testimonials.error ||
        galleryImages.error,
    };
  }

  if (!aboutTitle || !aboutText || !servicesTitle || !featuresTitle || !galleryTitle || !testimonialsTitle || !contactTitle) {
    return { error: "Homepage section titles and copy are required" };
  }

  if (!phone || !coverageText || !hoursText) {
    return { error: "Contact details are required" };
  }

  return {
    contentVersion: 4,
    heroKicker,
    heroTitle,
    heroSubtitle,
    heroNote: heroNote || defaults.heroNote,
    primaryButtonText,
    primaryButtonUrl,
    secondaryButtonText,
    secondaryButtonUrl,
    stats: stats.items,
    heroHighlights: heroHighlights.items,
    aboutTitle,
    aboutText,
    servicesTitle,
    services: services.items,
    featuresTitle,
    features: features.items,
    galleryTitle,
    galleryImages: galleryImages.items,
    testimonialsTitle,
    testimonials: testimonials.items,
    contactTitle,
    phone,
    whatsappNumber: whatsappNumber || phone,
    coverageText,
    hoursText,
  };
}

function normalizeHomeStats(value) {
  if (!Array.isArray(value)) {
    return { error: "Invalid home stats payload" };
  }

  const items = value
    .map((entry) => ({
      value: String(entry?.value || "").trim(),
      label: String(entry?.label || "").trim(),
    }))
    .filter((entry) => entry.value || entry.label);

  for (const entry of items) {
    if (!entry.value || !entry.label) {
      return { error: "Each stat requires value and label" };
    }
  }

  return { items };
}

function normalizeHomeStringList(value, fieldName) {
  if (!Array.isArray(value)) {
    return { error: `${fieldName} must be a list` };
  }

  const items = value.map((entry) => String(entry || "").trim()).filter(Boolean);
  if (!items.length) {
    return { error: `${fieldName} must include at least one item` };
  }

  return { items };
}

function normalizeHomeGalleryImages(value) {
  if (!Array.isArray(value)) {
    return { error: "Gallery images must be a list" };
  }

  const items = value
    .map((entry) => ({
      title: String(entry?.title || "").trim(),
      caption: String(entry?.caption || "").trim(),
      imageUrl: String(entry?.imageUrl || "").trim(),
    }))
    .filter((entry) => entry.imageUrl && !isLegacyHomeGalleryImageUrl(entry.imageUrl));

  for (const entry of items) {
    if (!entry.imageUrl) {
      return { error: "Each gallery image requires an image URL" };
    }
  }

  return { items };
}

function normalizeFooterLinkList(value, titleKey) {
  if (!Array.isArray(value)) {
    return { error: "Invalid footer links payload" };
  }

  const items = value
    .map((entry) => ({
      [titleKey]: String(entry?.[titleKey] || "").trim(),
      url: String(entry?.url || "").trim(),
    }))
    .filter((entry) => entry[titleKey] || entry.url);

  for (const entry of items) {
    if (!entry[titleKey] || !entry.url) {
      return { error: "Each footer link requires text and URL" };
    }
  }

  return { items };
}

function mapProduct(row) {
  const quantity = Number(row.quantity ?? 0);
  const availableQuantity = Number.isFinite(quantity) ? Math.max(0, quantity) : 0;

  return {
    _id: String(row.id),
    ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
    name: row.name,
    description: row.description,
    category: row.category,
    city: row.city,
    pricePerDay: row.price_per_day,
    rating: row.rating,
    quantity: availableQuantity,
    availableQuantity,
    isAvailable: availableQuantity > 0,
    availabilityLabel: availableQuantity > 0 ? "متوفر" : "غير متوفر",
    images: [
      {
        url: row.image_url || DEFAULT_PRODUCT_IMAGE,
      },
    ],
  };
}

function mapBookingRow(row) {
  return {
    id: row.id,
    startDate: row.start_date,
    endDate: row.end_date,
    quantity: row.quantity,
    totalPrice: row.total_price,
    status: row.status,
    createdAt: row.created_at,
    product: {
      id: row.product_id,
      name: row.product_name,
      city: row.product_city,
      imageUrl:
        row.product_image_url ||
        "https://images.unsplash.com/photo-1519389950473-47ba0277781c?auto=format&fit=crop&w=900&q=80",
    },
  };
}

function parseJsonArray(value) {
  if (Array.isArray(value)) {
    return value;
  }

  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const COMPRESSED_JSON_PREFIX = "__gzip_base64__:";

async function encodeJsonArrayForStorage(value) {
  const jsonText = JSON.stringify(Array.isArray(value) ? value : []);
  if (jsonText.length < 250000) {
    return jsonText;
  }

  try {
    const compressedBytes = await compressText(jsonText);
    const encoded = encodeBase64Bytes(compressedBytes);
    return `${COMPRESSED_JSON_PREFIX}${encoded}`;
  } catch (error) {
    console.warn("Failed to compress JSON payload for storage", {
      message: error?.message || String(error),
    });
    return jsonText;
  }
}

async function parseStoredJsonArray(value) {
  if (Array.isArray(value)) {
    return value;
  }

  const text = String(value || "[]");
  if (!text.startsWith(COMPRESSED_JSON_PREFIX)) {
    return parseJsonArray(text);
  }

  try {
    const encoded = text.slice(COMPRESSED_JSON_PREFIX.length);
    const compressedBytes = decodeBase64Bytes(encoded);
    const jsonText = await decompressText(compressedBytes);
    return parseJsonArray(jsonText);
  } catch (error) {
    console.warn("Failed to decompress stored JSON payload", {
      message: error?.message || String(error),
    });
    return [];
  }
}

async function compressText(value) {
  const stream = new CompressionStream("gzip");
  const writer = stream.writable.getWriter();
  await writer.write(new TextEncoder().encode(String(value || "")));
  await writer.close();
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

async function decompressText(value) {
  const stream = new DecompressionStream("gzip");
  const writer = stream.writable.getWriter();
  await writer.write(value instanceof Uint8Array ? value : new Uint8Array(value || []));
  await writer.close();
  return await new Response(stream.readable).text();
}

function encodeBase64Bytes(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || []);
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function decodeBase64Bytes(value) {
  const binary = atob(String(value || ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function getStockAdjustment(previousStatus, nextStatus, quantity) {
  if (previousStatus !== "cancelled" && nextStatus === "cancelled") {
    return Number(quantity);
  }

  if (previousStatus === "cancelled" && nextStatus !== "cancelled") {
    return -Number(quantity);
  }

  return 0;
}

function calculateRentalDays(startDate, endDate) {
  const start = new Date(startDate);
  const end = new Date(endDate);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return 1;
  }

  const diff = end.getTime() - start.getTime();
  return Math.ceil(diff / (1000 * 60 * 60 * 24)) + 1;
}
