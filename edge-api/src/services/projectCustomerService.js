import { createR2BindingClient } from './r2StorageService.js';

const MANAGER_ROLES = ['admin', 'operations_manager'];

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
    const data = await storeFor(env).getCustomerDashboard(actorId(actor), id);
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

function mapCustomerDashboard(data = {}) {
  const canViewEvidence = data.access?.can_view_evidence !== false;
  return {
    project: pick(data.project, ['id', 'project_code', 'name', 'description', 'status', 'installation_start_date', 'target_completion_date']),
    summary: data.summary || {},
    areas: (data.areas || []).map((area) => pick(area, ['id', 'code', 'name'])),
    sites: (data.sites || []).map((site) => ({
      ...pick(site, ['id', 'school_code', 'school_name', 'city', 'district', 'project_area_id']),
      execution: site.execution ? pick(site.execution, ['stage', 'assigned_at', 'delivered_at', 'installed_at', 'inspected_at', 'closed_at', 'updated_at']) : null,
      project_site_equipment_targets: (site.project_site_equipment_targets || []).map((target) => ({
        equipment_type_id: target.equipment_type_id,
        baseline_unit_count: target.baseline_unit_count,
        project_equipment_types: target.project_equipment_types
          ? pick(target.project_equipment_types, ['code', 'name_ar', 'name_en'])
          : undefined,
      })),
      equipment: (site.equipment || []).map((line) => pick(line, [
        'equipment_type_id', 'baseline_unit_count', 'delivered_unit_count', 'installed_unit_count', 'accepted_unit_count',
      ])),
    })),
    events: (data.events || []).map((event) => pick(event, ['id', 'project_site_id', 'event_type', 'from_stage', 'to_stage', 'public_note', 'occurred_at'])),
    evidence: canViewEvidence ? (data.evidence || []).filter((item) => item.visibility === 'client').map((item) => ({
      id: item.id, fileName: item.file_name, contentType: item.content_type, sizeBytes: Number(item.size_bytes || 0), eventId: Number(item.event_id || 0), createdAt: item.created_at,
    })) : [],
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
