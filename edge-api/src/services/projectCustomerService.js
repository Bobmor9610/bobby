import { createR2BindingClient } from './r2StorageService.js';

const MANAGER_ROLES = ['admin', 'operations_manager'];
const CUSTOMER_STAGES = Object.freeze(['unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed']);
const CUSTOMER_PAGE_SIZE = 20;
const CUSTOMER_MAX_PAGE_SIZE = 50;
const CUSTOMER_MAX_OFFSET = 100000;

export function createProjectCustomerService(deps = {}) {
  const { getDatabase, json, readJson, requireRoles, createStorage = createR2BindingClient } = deps;

  const storeFor = (env) => {
    const store = getDatabase(env)?.projectCustomers;
    if (!store) throw new Error('Project customer storage is unavailable for the selected database provider');
    return store;
  };
  const validProjectId = (value) => Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
  const actorId = (actor) => Number(actor?.sub || actor?.id || 0) || null;

  async function listProjectAccess(request, projectId, env) {
    const actor = await requireRoles(request, env, MANAGER_ROLES);
    if (!actor) return json({ message: 'Project customer access required' }, 403, request, env);
    const id = validProjectId(projectId);
    if (!id) return json({ message: 'Valid project id is required' }, 400, request, env);
    return json(await storeFor(env).listProjectAccess(id), 200, request, env);
  }

  async function setProjectAccess(request, projectId, env) {
    const actor = await requireRoles(request, env, MANAGER_ROLES);
    if (!actor) return json({ message: 'Project customer access required' }, 403, request, env);
    const id = validProjectId(projectId);
    const body = await readJson(request);
    const userId = Number(body.userId);
    const status = String(body.status || 'active');
    if (!id || !Number.isInteger(userId) || userId <= 0 || !['active', 'revoked'].includes(status)) {
      return json({ message: 'Valid project, customer account, and status are required' }, 400, request, env);
    }
    try {
      const result = await storeFor(env).setAccess({
        p_project_id: id, p_user_id: userId, p_status: status,
        p_can_view_evidence: body.canViewEvidence !== false,
        p_actor_user_id: actorId(actor), p_actor: auditActor(actor, request),
      });
      return json(result, 200, request, env);
    } catch (error) {
      const message = String(error?.message || 'Project customer access failed');
      if (/NOT_FOUND/.test(message)) return json({ message: 'Project or customer account not found' }, 404, request, env);
      if (/REQUIRED|INVALID/.test(message)) return json({ message: 'An active customer-role account is required' }, 400, request, env);
      throw error;
    }
  }

  async function listMyProjects(request, env) {
    const actor = await requireRoles(request, env, ['customer']);
    if (!actor) return json({ message: 'Customer project access required' }, 403, request, env);
    return json({ projects: await storeFor(env).listCustomerProjects(actorId(actor)) }, 200, request, env);
  }

  async function getMyProject(request, projectId, env) {
    const actor = await requireRoles(request, env, ['customer']);
    if (!actor) return json({ message: 'Customer project access required' }, 403, request, env);
    const id = validProjectId(projectId);
    if (!id) return json({ message: 'Valid project id is required' }, 400, request, env);
    const page = customerPage(urlFromRequest(request));
    if (page.error) return json({ message: page.error }, 400, request, env);
    const data = await storeFor(env).getCustomerDashboard(actorId(actor), id, page);
    if (!data?.project) return json({ message: 'Project access not found' }, 404, request, env);
    return json(mapCustomerDashboard(data), 200, request, env);
  }

  async function getMyEvidence(request, projectId, url, env) {
    const actor = await requireRoles(request, env, ['customer']);
    if (!actor) return json({ message: 'Customer project access required' }, 403, request, env);
    const id = validProjectId(projectId);
    const evidenceId = Number(url.searchParams.get('evidenceId'));
    if (!id || !Number.isInteger(evidenceId) || evidenceId <= 0) return json({ message: 'Valid project and evidence ids are required' }, 400, request, env);
    const evidence = await storeFor(env).getCustomerEvidence(actorId(actor), id, evidenceId);
    if (!evidence) return json({ message: 'Evidence not found' }, 404, request, env);
    const stored = await createStorage(env).getFileResponse(evidence.object_key);
    const headers = new Headers(stored.headers);
    headers.set('content-type', evidence.content_type || 'application/octet-stream');
    headers.set('content-disposition', `inline; filename="${safeFileName(evidence.file_name)}"`);
    headers.set('cache-control', 'private, no-store');
    return new Response(stored.body, { status: stored.status || 200, headers });
  }

  return { getMyEvidence, getMyProject, listMyProjects, listProjectAccess, setProjectAccess };
}

function urlFromRequest(request) {
  try {
    return new URL(request.url);
  } catch {
    return new URL('https://example.test/');
  }
}

function customerPage(url) {
  const query = String(url.searchParams.get('q') || '').replace(/[,*()]/g, ' ').trim().slice(0, 120);
  const requestedStage = String(url.searchParams.get('stage') || '').trim();
  if (requestedStage && !CUSTOMER_STAGES.includes(requestedStage)) return { error: 'Invalid customer project stage' };
  const requestedLimit = Number(url.searchParams.get('limit') || CUSTOMER_PAGE_SIZE);
  const requestedOffset = Number(url.searchParams.get('offset') || 0);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > CUSTOMER_MAX_PAGE_SIZE) {
    return { error: 'Customer project page size must be between 1 and 50' };
  }
  if (!Number.isInteger(requestedOffset) || requestedOffset < 0 || requestedOffset > CUSTOMER_MAX_OFFSET) {
    return { error: 'Customer project offset is invalid' };
  }
  return { query, stage: requestedStage, limit: requestedLimit, offset: requestedOffset };
}

function mapCustomerDashboard(data = {}) {
  const canViewEvidence = data.access?.can_view_evidence !== false;
  return {
    project: pick(data.project, ['id', 'project_code', 'name', 'description', 'status', 'installation_start_date', 'target_completion_date']),
    summary: safeSummary(data.summary),
    areas: (data.areas || []).map((area) => pick(area, ['id', 'code', 'name'])),
    sites: (data.sites || []).map((site) => ({
      ...pick(site, ['id', 'school_code', 'school_name']),
      city: safeCity(site.city),
      educationOffice: String(site.educationOffice ?? site.education_office ?? '').trim().slice(0, 200),
      execution: site.execution ? pick(site.execution, ['stage', 'assigned_at', 'delivered_at', 'installed_at', 'inspected_at', 'closed_at', 'updated_at']) : null,
    })),
    events: (data.events || []).map((event) => pick(event, ['id', 'project_site_id', 'event_type', 'from_stage', 'to_stage', 'public_note', 'occurred_at'])),
    evidence: canViewEvidence ? (data.evidence || []).filter((item) => item.visibility === 'client').map((item) => ({
      id: item.id, fileName: item.file_name, contentType: item.content_type, sizeBytes: Number(item.size_bytes || 0), eventId: Number(item.event_id || 0), createdAt: item.created_at,
    })) : [],
    page: {
      limit: Math.max(1, Math.min(CUSTOMER_MAX_PAGE_SIZE, Number(data.page?.limit) || CUSTOMER_PAGE_SIZE)),
      offset: Math.max(0, Math.min(CUSTOMER_MAX_OFFSET, Number(data.page?.offset) || 0)),
      total: Math.max(0, Number(data.page?.total) || 0),
    },
  };
}

function safeSummary(value = {}) {
  const summary = Object.fromEntries(CUSTOMER_STAGES.map((stage) => [stage, Math.max(0, Number(value?.[stage]) || 0)]));
  summary.total = Math.max(0, Number(value?.total) || 0);
  summary.completionPercentage = Math.max(0, Math.min(100, Number(value?.completionPercentage) || 0));
  return summary;
}

function safeCity(value) {
  const city = value && typeof value === 'object' ? value : {};
  return {
    code: String(city.code || '').trim().slice(0, 80),
    nameAr: String(city.nameAr || city.name_ar || '').trim().slice(0, 200),
    nameEn: String(city.nameEn || city.name_en || '').trim().slice(0, 200),
  };
}

function pick(source = {}, fields = []) {
  return Object.fromEntries(fields.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]));
}

function auditActor(actor = {}, request) {
  return { name: actor.name || '', email: actor.email || '', role: actor.role || '', ipAddress: request.headers.get('cf-connecting-ip') || '', userAgent: (request.headers.get('user-agent') || '').slice(0, 500), requestMetadata: { requestId: request.headers.get('x-request-id') || '' } };
}

function safeFileName(value) {
  return (String(value || 'evidence').replace(/[\\/\0\r\n"]/g, '-') || 'evidence').slice(-180);
}

export { mapCustomerDashboard };
