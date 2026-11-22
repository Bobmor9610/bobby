import { createR2BindingClient } from "./r2StorageService.js";
import {
  EVIDENCE_CATEGORIES,
  IDEMPOTENCY_KEY as IDEMPOTENCY_KEY_PATTERN,
  ProjectExecutionContractError,
  actionRequiresEvidence,
  databaseEvidenceKind,
  parseProjectExecutionAction,
  toDatabaseQuantities,
  validateProjectExecutionRequestHeaders,
} from "./projectExecutionContract.js";

const MANAGER_ROLES = Object.freeze(["admin", "operations_manager"]);
const OPERATION_ROLES = Object.freeze(["admin", "operations_manager", "technician"]);
const STAGES = Object.freeze(["unassigned", "assigned", "delivered", "installed", "correction_required", "inspected", "closed"]);
const CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_BYTES = 80 * 1024 * 1024;
const MAX_FILES = 20;
const FIELD_ACTIONS = new Set(["confirm_delivery", "record_installation", "resubmit_correction"]);
const MANAGER_ACTIONS = new Set(["require_correction", "approve_inspection"]);

function technicianTaskActions(task, isManager) {
  const stage = String(task?.execution?.stage || "");
  if (isManager) {
    if (stage === "installed") return [...MANAGER_ACTIONS];
    if (stage === "inspected") return ["close_site"];
    return [];
  }
  if (stage === "assigned") return ["confirm_delivery"];
  if (stage === "delivered") return ["record_installation"];
  if (stage === "correction_required") return ["resubmit_correction"];
  return [];
}

export function createProjectExecutionService(deps = {}) {
  const {
    getDatabase,
    json,
    readJson,
    requireRoles,
    createStorage = createR2BindingClient,
    randomUUID = crypto.randomUUID.bind(crypto),
  } = deps;

  async function getExecution(request, projectId, url, env) {
    const access = await authorize(request, env, projectId, OPERATION_ROLES);
    if (access.response) return access.response;
    const filters = executionFilters(url);
    if (filters.error) return json({ message: filters.error }, 400, request, env);
    let teamIds = null;
    let eligibleUserIds = null;
    let assignedUserId = null;
    let isTechnicianManager = false;
    if (access.actor.role === "technician") {
      const userId = actorId(access.actor);
      const manager = await access.store.getTechnicianManagerContext(userId);
      if (manager?.isManager) {
        const managedProjects = await access.store.listManagedProjects(userId);
        const managedProject = (managedProjects || []).find((project) => Number(project.id) === access.projectId);
        teamIds = (managedProject?.teamIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0);
        if (!teamIds.length) {
          return json({ message: "Project technician manager access required" }, 403, request, env);
        }
        eligibleUserIds = (manager.memberUserIds || []).map(Number)
          .filter((id) => Number.isInteger(id) && id > 0);
        isTechnicianManager = true;
      } else {
        // A plain field technician is not a team lead: scope the dashboard to
        // only the sites assigned to them so they can view and add photos
        // for their own work, without seeing the full project roster.
        assignedUserId = userId;
      }
    }
    const data = await access.store.getDashboard({
      projectId: access.projectId,
      teamIds,
      eligibleUserIds,
      assignedUserId,
      includeEligibleTechnicians: isTechnicianManager,
      ...filters,
    });
    if (!data?.project) return json({ message: "Project not found" }, 404, request, env);
    return json(mapExecutionDashboard(data, {
      role: access.actor.role,
      isTechnicianManager,
    }), 200, request, env);
  }

  async function listManagedProjects(request, env) {
    const actor = await requireRoles(request, env, ["technician"]);
    if (!actor) return json({ message: "Technician manager access required" }, 403, request, env);
    const store = getDatabase(env)?.projectExecution;
    if (!store) throw new Error("Project execution storage is unavailable for the selected database provider");
    const manager = await store.getTechnicianManagerContext(actorId(actor));
    if (!manager?.isManager) {
      return json({ message: "Technician manager access required" }, 403, request, env);
    }
    const projects = await store.listManagedProjects(actorId(actor));
    return json({ projects: Array.isArray(projects) ? projects : [] }, 200, request, env);
  }

  async function upsertTeam(request, projectId, env) {
    const access = await authorize(request, env, projectId, MANAGER_ROLES);
    if (access.response) return access.response;
    const body = await readJson(request);
    const errors = [];
    const teamCode = requiredText(body.teamCode, "teamCode", 40, errors);
    const name = requiredText(body.name, "name", 160, errors);
    const teamId = optionalPositiveInteger(body.teamId, "teamId", errors);
    const expectedVersion = nonNegativeInteger(body.expectedVersion, "expectedVersion", errors);
    const projectAreaId = optionalPositiveInteger(body.projectAreaId, "projectAreaId", errors);
    const memberUserIds = normalizeIdList(body.memberUserIds, "memberUserIds", 100, errors);
    const leadUserId = optionalPositiveInteger(body.leadUserId, "leadUserId", errors);
    const status = String(body.status || "active").trim();
    if (!["active", "inactive"].includes(status)) errors.push("status must be active or inactive");
    if (errors.length) return json({ message: "Project execution team validation failed", errors }, 400, request, env);
    try {
      const result = await access.store.upsertTeam({
        p_project_id: access.projectId,
        p_team_id: teamId,
        p_expected_version: expectedVersion,
        p_team_code: teamCode,
        p_name: name,
        p_project_area_id: projectAreaId,
        p_status: status,
        p_member_user_ids: memberUserIds,
        p_lead_user_id: leadUserId,
        p_actor_user_id: actorId(access.actor),
        p_actor: auditActor(access.actor, request),
      });
      return json(result, teamId ? 200 : 201, request, env);
    } catch (error) {
      return executionError(error, request, env, json);
    }
  }

  async function assignSites(request, projectId, env) {
    const access = await authorize(request, env, projectId, MANAGER_ROLES);
    if (access.response) return access.response;
    const body = await readJson(request);
    const teamId = Number(body.teamId);
    const assignments = Array.isArray(body.assignments) ? body.assignments : [];
    const normalized = assignments.slice(0, 500).map((item) => ({
      siteId: Number(item?.siteId),
      expectedVersion: Number(item?.expectedVersion ?? 0),
      scheduledInstallationDate: String(item?.scheduledInstallationDate || body.scheduledInstallationDate || "").trim(),
    }));
    const valid = Number.isInteger(teamId) && teamId > 0
      && assignments.length >= 1 && assignments.length <= 500
      && normalized.every((item) => Number.isInteger(item.siteId) && item.siteId > 0
        && Number.isInteger(item.expectedVersion) && item.expectedVersion >= 0
        && validSchoolDate(item.scheduledInstallationDate));
    if (!valid) return json({ message: "Valid teamId and 1-500 versioned assignments are required" }, 400, request, env);
    try {
      const result = await access.store.assignSites({
        p_project_id: access.projectId,
        p_team_id: teamId,
        p_assignments: normalized,
        p_actor_user_id: actorId(access.actor),
        p_actor: auditActor(access.actor, request),
      });
      return json(result, 200, request, env);
    } catch (error) {
      return executionError(error, request, env, json);
    }
  }

  async function assignTechnician(request, projectId, env) {
    const access = await authorize(request, env, projectId, ["technician"]);
    if (access.response) return access.response;
    const manager = await access.store.getTechnicianManagerContext(actorId(access.actor));
    if (!manager?.isManager) {
      return json({ message: "Technician manager access required" }, 403, request, env);
    }
    const body = await readJson(request);
    const siteId = Number(body.siteId);
    const technicianUserId = Number(body.technicianUserId);
    const expectedVersion = Number(body.expectedVersion);
    const scheduledInstallationDate = String(body.scheduledInstallationDate || "").trim();
    const valid = Number.isInteger(siteId) && siteId > 0
      && Number.isInteger(technicianUserId) && technicianUserId > 0
      && Number.isInteger(expectedVersion) && expectedVersion > 0
      && manager.memberUserIds.map(Number).includes(technicianUserId)
      && (!scheduledInstallationDate || validSchoolDate(scheduledInstallationDate));
    if (!valid) {
      return json({ message: "Valid linked technician, siteId, expectedVersion, and (optionally) a YYYY-MM-DD scheduled installation date are required" }, 400, request, env);
    }
    try {
      const result = await access.store.assignSiteTechnician({
        p_project_id: access.projectId,
        p_project_site_id: siteId,
        p_expected_version: expectedVersion,
        p_manager_user_id: actorId(access.actor),
        p_assigned_user_id: technicianUserId,
        p_actor_user_id: actorId(access.actor),
        p_actor: auditActor(access.actor, request),
        p_scheduled_installation_date: scheduledInstallationDate || null,
      });
      return json(result, 200, request, env);
    } catch (error) {
      return executionError(error, request, env, json);
    }
  }

  async function transitionSite(request, projectId, env) {
    const access = await authorize(request, env, projectId, OPERATION_ROLES);
    if (access.response) return access.response;
    const declaredSize = Number(request.headers.get("content-length") || 0);
    if (declaredSize > MAX_REQUEST_BYTES) {
      return json({ message: "Execution evidence request is too large" }, 413, request, env);
    }
    let form;
    try {
      form = await request.formData();
    } catch {
      return json({ message: "multipart/form-data evidence request required" }, 400, request, env);
    }
    const siteId = Number(form.get("siteId"));
    const expectedVersion = Number(form.get("expectedVersion"));
    const nextStage = String(form.get("nextStage") || "").trim();
    const publicNote = String(form.get("publicNote") || "").trim();
    const internalNote = String(form.get("internalNote") || "").trim();
    const visibility = String(form.get("visibility") || "internal").trim();
    const evidenceKind = String(form.get("evidenceKind") || "stage_proof").trim();
    const evidenceCategory = String(form.get("evidenceCategory") || "").trim();
    if (!Number.isInteger(siteId) || siteId <= 0 || !Number.isInteger(expectedVersion) || expectedVersion <= 0
      || !STAGES.slice(2).includes(nextStage)) {
      return json({ message: "Valid siteId, expectedVersion, and nextStage are required" }, 400, request, env);
    }
    if (!["internal", "client"].includes(visibility)) {
      return json({ message: "Evidence visibility must be internal or client" }, 400, request, env);
    }
    if (!['stage_proof', 'inspection_report', 'closure_document'].includes(evidenceKind)) {
      return json({ message: "Invalid evidence kind" }, 400, request, env);
    }
    if (access.actor.role === "technician"
      && !await access.store.isUserAssignedToSite(access.projectId, siteId, actorId(access.actor))) {
      return json({ message: "This school is not assigned to your project team" }, 403, request, env);
    }

    const files = form.getAll("evidence").filter((item) => item && typeof item.arrayBuffer === "function");
    if (!files.length) return json({ message: "Evidence is required", code: "EXECUTION_EVIDENCE_REQUIRED" }, 422, request, env);
    if (!EVIDENCE_CATEGORIES.has(evidenceCategory)) {
      return json({ message: "Evidence category must be serial_number, installation, old_unit, or issues_extra_work" }, 400, request, env);
    }
    if (files.length > MAX_FILES) return json({ message: `At most ${MAX_FILES} evidence files are allowed` }, 413, request, env);
    const totalBytes = files.reduce((sum, file) => sum + Number(file.size || 0), 0);
    if (totalBytes > MAX_REQUEST_BYTES) return json({ message: "Execution evidence request is too large" }, 413, request, env);
    for (const file of files) {
      if (!CONTENT_TYPES.has(String(file.type || "").toLowerCase())) {
        return json({ message: "Evidence must be JPEG, PNG, WebP, or PDF" }, 415, request, env);
      }
      if (!file.size || file.size > MAX_FILE_BYTES) {
        return json({ message: "Each evidence file must be between 1 byte and 10 MiB" }, 413, request, env);
      }
    }

    const storage = createStorage(env);
    const uploaded = [];
    try {
      for (const file of files) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const safeName = safeFileName(file.name);
        const key = `project-execution/${access.projectId}/${siteId}/${randomUUID()}-${safeName}`;
        await storage.uploadFile(bytes, key, file.type);
        uploaded.push({
          objectKey: key,
          fileName: safeName,
          contentType: file.type,
          sizeBytes: bytes.byteLength,
          sha256: await sha256Hex(bytes),
          evidenceKind,
          evidenceCategory,
          visibility,
        });
      }
      const result = await access.store.transitionSite({
        p_project_id: access.projectId,
        p_project_site_id: siteId,
        p_expected_version: expectedVersion,
        p_next_stage: nextStage,
        p_public_note: publicNote.slice(0, 2000),
        p_internal_note: internalNote.slice(0, 4000),
        p_evidence: uploaded,
        p_actor_user_id: actorId(access.actor),
        p_actor: auditActor(access.actor, request),
      });
      return deprecatedResponse(json(result, 200, request, env));
    } catch (error) {
      await Promise.allSettled(uploaded.map((item) => storage.deleteFile(item.objectKey)));
      return executionError(error, request, env, json);
    }
  }

  async function addSiteEvidence(request, projectId, env) {
    const access = await authorize(request, env, projectId, OPERATION_ROLES);
    if (access.response) return access.response;
    const declaredSize = Number(request.headers.get("content-length") || 0);
    if (declaredSize > MAX_REQUEST_BYTES) {
      return json({ message: "Execution evidence request is too large", code: "PROJECT_EXECUTION_REQUEST_TOO_LARGE" }, 413, request, env);
    }
    let form;
    try {
      form = await request.formData();
    } catch {
      return json({ message: "multipart/form-data evidence request required", code: "PROJECT_EXECUTION_MULTIPART_REQUIRED" }, 422, request, env);
    }
    const siteId = Number(form.get("siteId"));
    const publicNote = String(form.get("publicNote") || "").trim();
    const visibility = String(form.get("visibility") || "internal").trim();
    const evidenceCategory = String(form.get("evidenceCategory") || "").trim();
    const idempotencyKey = String(request.headers.get("idempotency-key") || form.get("idempotencyKey") || "").trim();
    if (!Number.isInteger(siteId) || siteId <= 0) {
      return json({ message: "A valid siteId is required", code: "PROJECT_EXECUTION_ACTION_INVALID" }, 422, request, env);
    }
    if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      return json({ message: "A UUID Idempotency-Key is required", code: "PROJECT_IDEMPOTENCY_KEY_REQUIRED" }, 422, request, env);
    }
    if (!["internal", "client"].includes(visibility)) {
      return json({ message: "Evidence visibility must be internal or client", code: "PROJECT_EXECUTION_VISIBILITY_INVALID" }, 422, request, env);
    }
    if (!EVIDENCE_CATEGORIES.has(evidenceCategory)) {
      return json({ message: "Evidence category must be serial_number, installation, old_unit, or issues_extra_work", code: "PROJECT_EXECUTION_EVIDENCE_CATEGORY_INVALID" }, 422, request, env);
    }
    if (access.actor.role === "technician"
      && !await access.store.isUserAssignedToSite(access.projectId, siteId, actorId(access.actor))) {
      return json({ message: "This school is not assigned to your project team", code: "PROJECT_ACTION_ROLE_DENIED" }, 403, request, env);
    }

    const files = form.getAll("evidence").filter((item) => item && typeof item.arrayBuffer === "function");
    if (!files.length) return json({ message: "Evidence is required", code: "PROJECT_EXECUTION_EVIDENCE_REQUIRED" }, 422, request, env);
    if (files.length > MAX_FILES) return json({ message: `At most ${MAX_FILES} evidence files are allowed`, code: "PROJECT_EXECUTION_EVIDENCE_TOO_LARGE" }, 413, request, env);
    const totalBytes = files.reduce((sum, file) => sum + Number(file.size || 0), 0);
    if (totalBytes > MAX_REQUEST_BYTES) return json({ message: "Execution evidence request is too large", code: "PROJECT_EXECUTION_REQUEST_TOO_LARGE" }, 413, request, env);
    for (const file of files) {
      if (!CONTENT_TYPES.has(String(file.type || "").toLowerCase())) {
        return json({ message: "Evidence must be JPEG, PNG, WebP, or PDF", code: "PROJECT_EXECUTION_EVIDENCE_TYPE_UNSUPPORTED" }, 415, request, env);
      }
      if (!file.size || file.size > MAX_FILE_BYTES) {
        return json({ message: "Each evidence file must be between 1 byte and 10 MiB", code: "PROJECT_EXECUTION_EVIDENCE_TOO_LARGE" }, 413, request, env);
      }
    }

    const storage = createStorage(env);
    const uploaded = [];
    const createdObjectKeys = [];
    try {
      for (const [index, file] of files.entries()) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const safeName = safeFileName(file.name);
        const sha256 = await sha256Hex(bytes);
        const key = `project-execution/${access.projectId}/${siteId}/${idempotencyKey}/${index}-${sha256}-${safeName}`;
        const exists = typeof storage.fileExists === "function" && await storage.fileExists(key);
        if (!exists) {
          await storage.uploadFile(bytes, key, file.type);
          createdObjectKeys.push(key);
        }
        uploaded.push({
          objectKey: key,
          fileName: safeName,
          contentType: String(file.type || "").toLowerCase(),
          sizeBytes: bytes.byteLength,
          sha256,
          evidenceCategory,
          visibility,
        });
      }
      const result = await access.store.addSiteEvidence({
        p_project_id: access.projectId,
        p_project_site_id: siteId,
        p_evidence: uploaded,
        p_public_note: publicNote.slice(0, 2000),
        p_idempotency_key: idempotencyKey,
        p_actor_user_id: actorId(access.actor),
        p_actor_role: access.actor.role,
        p_actor: auditActor(access.actor, request),
      });
      return json(result, 200, request, env);
    } catch (error) {
      await Promise.allSettled(createdObjectKeys.map((key) => storage.deleteFile(key)));
      return actionError(error, request, env, json);
    }
  }

  async function executeSiteAction(request, projectId, env) {
    const access = await authorize(request, env, projectId, OPERATION_ROLES);
    if (access.response) return access.response;

    try {
      validateProjectExecutionRequestHeaders(request.headers);
    } catch (error) {
      if (error instanceof ProjectExecutionContractError) {
        return json({ message: error.message, code: error.code }, error.status, request, env);
      }
      throw error;
    }

    let form;
    try {
      form = await request.formData();
    } catch {
      return json({
        message: "multipart/form-data action request required",
        code: "PROJECT_EXECUTION_MULTIPART_REQUIRED",
      }, 422, request, env);
    }

    let command;
    try {
      command = parseProjectExecutionAction(form, request.headers);
    } catch (error) {
      if (error instanceof ProjectExecutionContractError) {
        return json({ message: error.message, code: error.code }, error.status, request, env);
      }
      throw error;
    }

    const userId = actorId(access.actor);
    const scope = await access.store.getSiteActionScope(access.projectId, command.siteId, userId);
    if (!scope) {
      return json({ message: "Project execution entity not found", code: "PROJECT_SITE_EXECUTION_NOT_FOUND" }, 404, request, env);
    }

    const allowed = await actionAllowedForActor({
      action: command.action,
      actor: access.actor,
      projectId: access.projectId,
      scope,
      store: access.store,
      userId,
    });
    if (!allowed) {
      return json({ message: "Project action is not permitted for this role or team", code: "PROJECT_ACTION_ROLE_DENIED" }, 403, request, env);
    }
    if (command.action === "require_correction" && command.reason.length < 10) {
      return json({ message: "A correction reason is required", code: "PROJECT_CORRECTION_REASON_REQUIRED" }, 422, request, env);
    }
    if (actionRequiresEvidence(command.action, command.reason) && !command.files.length) {
      return json({ message: "Evidence is required for this action", code: "PROJECT_EXECUTION_EVIDENCE_REQUIRED" }, 422, request, env);
    }

    const storage = createStorage(env);
    const uploaded = [];
    const createdObjectKeys = [];
    try {
      for (const [index, file] of command.files.entries()) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const safeName = safeFileName(file.name);
        const sha256 = await sha256Hex(bytes);
        const key = `project-execution/${access.projectId}/${command.siteId}/${command.idempotencyKey}/${index}-${sha256}-${safeName}`;
        const exists = typeof storage.fileExists === "function" && await storage.fileExists(key);
        if (!exists) {
          await storage.uploadFile(bytes, key, file.type);
          createdObjectKeys.push(key);
        }
        uploaded.push({
          objectKey: key,
          fileName: safeName,
          contentType: String(file.type || "").toLowerCase(),
          sizeBytes: bytes.byteLength,
          sha256,
          evidenceKind: databaseEvidenceKind(command.action),
          evidenceCategory: command.evidenceCategory,
          visibility: command.visibility,
        });
      }

      const normalizedQuantities = toDatabaseQuantities(command.quantities);
      const quantities = command.action === "admin_override"
        ? {
            targetStage: command.targetStage,
            allowIncompleteClosure: command.allowIncompleteClosure,
            lines: normalizedQuantities,
          }
        : normalizedQuantities;
      const result = await access.store.executeAction({
        p_project_id: access.projectId,
        p_project_site_id: command.siteId,
        p_action: command.action,
        p_expected_version: command.expectedVersion,
        p_quantities: quantities,
        p_evidence: uploaded,
        p_public_note: command.publicNote,
        p_internal_note: command.internalNote,
        p_reason: command.reason,
        p_idempotency_key: command.idempotencyKey,
        p_actor_user_id: userId,
        p_actor_role: access.actor.role,
        p_actor: auditActor(access.actor, request),
      });
      return json(result, 200, request, env);
    } catch (error) {
      await Promise.allSettled(createdObjectKeys.map((key) => storage.deleteFile(key)));
      return actionError(error, request, env, json);
    }
  }

  async function getTechnicianTasks(request, url, env) {
    const actor = await requireRoles(request, env, ["technician"]);
    if (!actor) return json({ message: "Technician access required" }, 403, request, env);
    const store = getDatabase(env)?.projectExecution;
    if (!store) throw new Error("Project execution storage is unavailable for the selected database provider");
    const userId = actorId(actor);
    const manager = await store.getTechnicianManagerContext(userId);
    const filters = executionFilters(url);
    let teamIds = null;
    let assignedUserId = userId;
    if (manager?.isManager) {
      const projects = await store.listManagedProjects(userId);
      teamIds = [...new Set((projects || []).flatMap((project) => project.teamIds || []).map(Number))]
        .filter((id) => Number.isInteger(id) && id > 0);
      assignedUserId = null;
    }
    const data = await store.listTechnicianTasks({
      userId,
      assignedUserId,
      teamIds,
      stage: filters.stage,
      query: filters.query,
      limit: filters.limit,
      offset: filters.offset,
    });
    const tasks = (Array.isArray(data?.results) ? data.results : []).map((task) => ({
      ...task,
      capabilities: { actions: technicianTaskActions(task, Boolean(manager?.isManager)) },
    }));
    return json({
      tasks,
      total: Math.max(0, Number(data?.total) || 0),
      scope: manager?.isManager ? "managed_teams" : "assigned",
    }, 200, request, env);
  }

  async function getEvidence(request, projectId, url, env) {
    const access = await authorize(request, env, projectId, OPERATION_ROLES);
    if (access.response) return access.response;
    const evidenceId = Number(url.searchParams.get("evidenceId"));
    if (!Number.isInteger(evidenceId) || evidenceId <= 0) {
      return json({ message: "Valid evidenceId is required" }, 400, request, env);
    }
    const evidence = await access.store.getEvidenceById(access.projectId, evidenceId);
    if (!evidence) return json({ message: "Evidence not found" }, 404, request, env);
    if (access.actor.role === "technician"
      && !await access.store.isUserAssignedToSite(access.projectId, Number(evidence.project_site_id), actorId(access.actor))) {
      return json({ message: "Evidence access denied" }, 403, request, env);
    }
    try {
      const stored = await createStorage(env).getFileResponse(evidence.object_key);
      const headers = new Headers(stored.headers);
      headers.set("content-type", evidence.content_type || headers.get("content-type") || "application/octet-stream");
      headers.set("content-disposition", `inline; filename="${safeFileName(evidence.file_name)}"`);
      headers.set("cache-control", "private, no-store");
      return new Response(stored.body, { status: stored.status || 200, headers });
    } catch (error) {
      if (/not found/i.test(String(error?.message || ""))) {
        return json({ message: "Evidence object not found" }, 404, request, env);
      }
      throw error;
    }
  }

  async function setEvidenceVisibility(request, projectId, evidenceId, env) {
    const access = await authorize(request, env, projectId, MANAGER_ROLES);
    if (access.response) return access.response;
    const normalizedEvidenceId = Number(evidenceId);
    if (!Number.isInteger(normalizedEvidenceId) || normalizedEvidenceId <= 0) {
      return json({ message: "Valid evidenceId is required" }, 400, request, env);
    }
    let body;
    try {
      body = await readJson(request);
    } catch {
      body = {};
    }
    const visibility = String(body?.visibility || "").trim();
    if (!["internal", "client"].includes(visibility)) {
      return json({ message: "Visibility must be internal or client" }, 400, request, env);
    }
    try {
      const result = await access.store.setEvidenceVisibility({
        p_project_id: access.projectId,
        p_evidence_id: normalizedEvidenceId,
        p_visibility: visibility,
        p_actor_user_id: actorId(access.actor),
        p_actor_role: access.actor.role,
        p_actor: { name: access.actor.name || "", email: access.actor.email || "", role: access.actor.role || "" },
      });
      if (!result) return json({ message: "Evidence not found" }, 404, request, env);
      return json({ id: Number(result.id), visibility: result.visibility }, 200, request, env);
    } catch (error) {
      const message = String(error?.message || "");
      if (/EVIDENCE_NOT_FOUND/.test(message)) return json({ message: "Evidence not found" }, 404, request, env);
      if (/INVALID_EVIDENCE_VISIBILITY_REQUEST/.test(message)) return json({ message: "Evidence visibility request is invalid" }, 400, request, env);
      throw error;
    }
  }

  async function authorize(request, env, projectId, roles) {
    const actor = await requireRoles(request, env, roles);
    if (!actor) return { response: json({ message: "Project execution access required" }, 403, request, env) };
    const normalizedProjectId = Number(projectId);
    if (!Number.isInteger(normalizedProjectId) || normalizedProjectId <= 0) {
      return { response: json({ message: "Valid project id is required" }, 400, request, env) };
    }
    const store = getDatabase(env)?.projectExecution;
    if (!store) throw new Error("Project execution storage is unavailable for the selected database provider");
    return { actor, projectId: normalizedProjectId, store };
  }

  return {
    assignSites,
    assignTechnician,
    getEvidence,
    setEvidenceVisibility,
    getExecution,
    getTechnicianTasks,
    listManagedProjects,
    transitionSite,
    executeSiteAction,
    addSiteEvidence,
    upsertTeam,
  };
}

async function actionAllowedForActor({ action, actor, projectId, scope, store, userId }) {
  if (actor.role === "admin") return action === "close_site" || action === "admin_override";
  if (actor.role === "operations_manager") return action === "close_site";
  if (actor.role !== "technician") return false;
  if (FIELD_ACTIONS.has(action)) return Number(scope.assignedUserId) === Number(userId);
  if (!MANAGER_ACTIONS.has(action) && action !== "close_site") return false;
  if (String(scope.membershipRole || "") !== "lead") return false;
  const manager = await store.getTechnicianManagerContext(userId);
  if (!manager?.isManager) return false;
  const projects = await store.listManagedProjects(userId);
  return (projects || []).some((project) => Number(project.id) === Number(projectId)
    && (project.teamIds || []).map(Number).includes(Number(scope.teamId)));
}

function actionError(error, request, env, json) {
  const message = String(error?.message || "Project execution action failed");
  const code = message.match(/[A-Z][A-Z0-9_]{4,}/)?.[0] || String(error?.code || "PROJECT_ACTION_FAILED");
  const databaseCode = String(error?.code || "");
  if (databaseCode === "42501" || /ROLE_DENIED|ASSIGNMENT_REQUIRED|ACCESS_REQUIRED|ACTOR_MISMATCH/.test(code)) {
    return json({ message: "Project action access denied", code }, 403, request, env);
  }
  if (databaseCode === "40001" || databaseCode === "PT409" || /VERSION_CONFLICT|IDEMPOTENCY_KEY_REUSED/.test(code)) {
    return json({ message: "Project execution changed; refresh and retry", code }, 409, request, env);
  }
  if (databaseCode === "P0002" || /NOT_FOUND/.test(code)) {
    return json({ message: "Project execution entity not found", code }, 404, request, env);
  }
  if (["22023", "23514"].includes(databaseCode)
      || /REQUIRED|NOT_COMPLETE|BASELINE_EXCEEDED|STAGE_INVALID|QUANTITIES_INVALID/.test(code)) {
    return json({ message: "Project action prerequisites are not satisfied", code }, 422, request, env);
  }
  throw error;
}

function deprecatedResponse(response) {
  if (response?.headers && typeof response.headers.set === "function") {
    response.headers.set("deprecation", "true");
    response.headers.set("sunset", "Tue, 01 Dec 2026 00:00:00 GMT");
    response.headers.set("link", '</api/projects/{id}/execution/actions>; rel="successor-version"');
  } else if (response && typeof response === "object") {
    response.headers = {
      deprecation: "true",
      sunset: "Tue, 01 Dec 2026 00:00:00 GMT",
      link: '</api/projects/{id}/execution/actions>; rel="successor-version"',
    };
  }
  return response;
}

function validSchoolDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}

function executionFilters(url) {
  const scheduledDate = String(url.searchParams.get("scheduledDate") || "").trim();
  if (scheduledDate && !validSchoolDate(scheduledDate)) return { error: "Invalid scheduled date" };
  const positive = (name) => {
    const value = Number(url.searchParams.get(name));
    return Number.isInteger(value) && value > 0 ? value : null;
  };
  const stage = String(url.searchParams.get("stage") || "").trim();
  const requestedCityCode = String(url.searchParams.get("cityCode") || "").trim().toLowerCase();
  return {
    ...(scheduledDate ? { scheduledDate } : {}),
    siteId: positive("siteId"),
    areaId: positive("areaId"),
    teamId: positive("teamId"),
    stage: STAGES.includes(stage) ? stage : "",
    query: String(url.searchParams.get("q") || "").replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) - (digit <= "٩" ? 1632 : 1776))).replace(/[,*()]/g, " ").trim().slice(0, 120),
    // City is a canonical catalog code, never a free-text location fragment.
    ...(/^[a-z0-9][a-z0-9_-]{0,79}$/.test(requestedCityCode) ? { cityCode: requestedCityCode } : {}),
    limit: Math.max(1, Math.min(100, positive("limit") || 50)),
    offset: Math.max(0, Number(url.searchParams.get("offset")) || 0),
  };
}

function mapExecutionDashboard(data = {}, actor = {}) {
  const counts = Object.fromEntries(STAGES.map((stage) => [stage, 0]));
  if (data.stageCounts) {
    for (const stage of STAGES) counts[stage] = Math.max(0, Number(data.stageCounts[stage]) || 0);
  } else {
    for (const site of data.sites || []) counts[site.execution?.stage || "unassigned"] += 1;
    counts.unassigned += Math.max(0, Number(data.totalSites || 0) - (data.sites || []).length);
  }
  const total = Math.max(0, Number(data.totalSites ?? Object.values(counts).reduce((sum, value) => sum + value, 0)) || 0);
  return {
    project: data.project,
    isTechnicianManager: Boolean(actor.isTechnicianManager),
    areas: data.areas || [],
    teams: data.teams || [],
    eligibleTechnicians: data.eligibleTechnicians || [],
    sites: (data.sites || []).map((site) => {
      const relation = Array.isArray(site.project_area_cities)
        ? site.project_area_cities[0]
        : site.project_area_cities || {};
      const catalog = Array.isArray(relation.operational_cities)
        ? relation.operational_cities[0]
        : relation.operational_cities || {};
      const city = {
        code: String(relation.city_code || catalog.code || "").trim(),
        nameAr: String(catalog.name_ar || "").trim(),
        nameEn: String(catalog.name_en || "").trim(),
      };
      const safeSite = { ...site };
      const office = safeSite.education_office;
      delete safeSite.project_area_cities;
      delete safeSite.education_office;
      return {
      ...safeSite,
      city,
      educationOffice: String(office || "").trim(),
      capabilities: {
        actions: executionActionsForSite(safeSite, actor),
      },
    }; }),
    events: data.events || [],
    total: Number(data.filteredTotal ?? data.totalSites ?? total) || 0,
    installedToday: Math.max(0, Number(data.installedToday) || 0),
    summary: {
      total,
      ...counts,
      completionPercentage: total ? Math.round((counts.closed / total) * 100) : 0,
    },
  };
}

function executionActionsForSite(site = {}, actor = {}) {
  const stage = String(site.execution?.stage || "unassigned");
  if (!site.execution) return [];
  if (actor.role === "admin") {
    return [...(stage === "inspected" ? ["close_site"] : []), "admin_override"];
  }
  if (actor.role === "operations_manager") {
    return stage === "inspected" ? ["close_site"] : [];
  }
  if (actor.role === "technician" && actor.isTechnicianManager) {
    if (stage === "installed") return ["require_correction", "approve_inspection"];
    if (stage === "inspected") return ["close_site"];
  }
  return [];
}

function executionError(error, request, env, json) {
  const message = String(error?.message || "Project execution operation failed");
  const code = message.match(/[A-Z][A-Z0-9_]{4,}/)?.[0] || String(error?.code || "EXECUTION_OPERATION_FAILED");
  if (String(error?.code || "") === "42501" || /ACCESS_REQUIRED|OUTSIDE_MANAGER_TEAM/.test(message)) {
    return json({ message: "Project team access denied", code }, 403, request, env);
  }
  if (["40001", "PT409"].includes(String(error?.code || "")) || /VERSION_CONFLICT|state changed/i.test(message)) {
    return json({ message: "Project execution changed; refresh and retry", code }, 409, request, env);
  }
  if (/NOT_FOUND/.test(message) || String(error?.code || "") === "P0002") {
    return json({ message: "Project execution entity not found", code }, 404, request, env);
  }
  if (/INVALID_EXECUTION_TRANSITION|EXECUTION_ALREADY_STARTED/.test(message) || String(error?.code || "") === "23514") {
    return json({ message: "Project execution transition is not allowed", code }, 409, request, env);
  }
  if (/required|invalid/i.test(message) || String(error?.code || "") === "22023") {
    return json({ message: "Project execution validation failed", code }, 400, request, env);
  }
  throw error;
}

function auditActor(actor = {}, request) {
  return {
    name: String(actor.name || ""),
    email: String(actor.email || ""),
    role: String(actor.role || ""),
    ipAddress: String(request.headers.get("cf-connecting-ip") || ""),
    userAgent: String(request.headers.get("user-agent") || "").slice(0, 500),
    requestMetadata: { requestId: String(request.headers.get("x-request-id") || "") },
  };
}

function actorId(actor = {}) {
  const value = Number(actor.sub || actor.id || 0);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function requiredText(value, field, max, errors) {
  const text = String(value || "").trim();
  if (!text) errors.push(`${field} is required`);
  if (text.length > max) errors.push(`${field} must not exceed ${max} characters`);
  return text.slice(0, max);
}

function optionalPositiveInteger(value, field, errors) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) errors.push(`${field} must be a positive integer`);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function nonNegativeInteger(value, field, errors) {
  const number = Number(value ?? 0);
  if (!Number.isInteger(number) || number < 0) errors.push(`${field} must be a non-negative integer`);
  return Number.isInteger(number) && number >= 0 ? number : 0;
}

function normalizeIdList(value, field, max, errors) {
  if (!Array.isArray(value) || value.length > max) {
    errors.push(`${field} must be an array with at most ${max} entries`);
    return [];
  }
  const values = [...new Set(value.map(Number))];
  if (values.some((item) => !Number.isInteger(item) || item <= 0)) errors.push(`${field} must contain positive integers`);
  return values.filter((item) => Number.isInteger(item) && item > 0);
}

function safeFileName(value) {
  const cleaned = String(value || "evidence").replace(/[\\/\0\r\n"]/g, "-").replace(/[^\p{L}\p{N}._ -]/gu, "-").trim();
  return (cleaned || "evidence").slice(-180);
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export { mapExecutionDashboard };
