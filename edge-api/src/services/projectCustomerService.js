import * as XLSX from 'xlsx';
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

  async function getMyActivity(request, projectId, env) {
    const actor = await requireRoles(request, env, ['customer']);
    if (!actor) return json({ message: 'Customer project access required' }, 403, request, env);
    const id = validProjectId(projectId);
    if (!id) return json({ message: 'Valid project id is required' }, 400, request, env);
    const page = customerActivityPage(urlFromRequest(request));
    if (page.error) return json({ message: page.error }, 400, request, env);
    const data = await storeFor(env).getCustomerActivity(actorId(actor), id, page);
    if (!data) return json({ message: 'Project access not found' }, 404, request, env);
    return json(mapCustomerActivity(data), 200, request, env);
  }

  async function getMySchool(request, projectId, siteId, env) {
    const actor = await requireRoles(request, env, ['customer']);
    if (!actor) return json({ message: 'Customer project access required' }, 403, request, env);
    const id = validProjectId(projectId);
    const site = validProjectId(siteId);
    if (!id || !site) return json({ message: 'Valid project and school ids are required' }, 400, request, env);
    const data = await storeFor(env).getCustomerSite(actorId(actor), id, site);
    if (!data?.site) return json({ message: 'School not found' }, 404, request, env);
    return json(mapCustomerSite(data), 200, request, env);
  }

  async function getMyInstallationReport(request, projectId, env) {
    const actor = await requireRoles(request, env, ['customer']);
    if (!actor) return json({ message: 'Customer project access required' }, 403, request, env);
    const id = validProjectId(projectId);
    if (!id) return json({ message: 'Valid project id is required' }, 400, request, env);
    const range = installedDateRange(urlFromRequest(request));
    if (range.error) return json({ message: range.error }, 400, request, env);
    const data = await storeFor(env).getCustomerInstallationReport(actorId(actor), id, range);
    if (!data) return json({ message: 'Project access not found' }, 404, request, env);
    return json(mapInstallationReport(data), 200, request, env);
  }

  async function exportMyInstallationReport(request, projectId, env) {
    const actor = await requireRoles(request, env, ['customer']);
    if (!actor) return json({ message: 'Customer project access required' }, 403, request, env);
    const id = validProjectId(projectId);
    if (!id) return json({ message: 'Valid project id is required' }, 400, request, env);
    const range = installedDateRange(urlFromRequest(request));
    if (range.error) return json({ message: range.error }, 400, request, env);
    const data = await storeFor(env).getCustomerInstallationReport(actorId(actor), id, range);
    if (!data) return json({ message: 'Project access not found' }, 404, request, env);
    const mapped = mapInstallationReport(data);
    const origin = new URL(request.url).origin;
    const workbook = buildInstallationReportWorkbook(mapped, id, origin);
    const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
    const filenameCode = String(mapped.project.project_code || id).replace(/[^A-Za-z0-9_-]+/g, '-') || String(id);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="installation-report-${filenameCode}.xlsx"`,
        'Cache-Control': 'private, no-store',
      },
    });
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

  return { exportMyInstallationReport, getMyActivity, getMyEvidence, getMyInstallationReport, getMyProject, getMySchool, listMyProjects, listProjectAccess, setProjectAccess };
}

function urlFromRequest(request) {
  try {
    return new URL(request.url);
  } catch {
    return new URL('https://example.test/');
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function customerPage(url) {
  const scheduledDate = String(url.searchParams.get("scheduledDate") || "").trim();
  if (scheduledDate && (!ISO_DATE.test(scheduledDate) || !Number.isFinite(Date.parse(scheduledDate)) || new Date(scheduledDate).toISOString().slice(0,10) !== scheduledDate)) return { error: "Invalid scheduled date" };
  const query = String(url.searchParams.get('q') || '').replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) - (digit <= '٩' ? 1632 : 1776))).replace(/[,*()]/g, ' ').trim().slice(0, 120);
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
  const installedFrom = String(url.searchParams.get('installedFrom') || '').trim();
  const installedTo = String(url.searchParams.get('installedTo') || '').trim();
  if (installedFrom && !ISO_DATE.test(installedFrom)) return { error: 'installedFrom must be a YYYY-MM-DD date' };
  if (installedTo && !ISO_DATE.test(installedTo)) return { error: 'installedTo must be a YYYY-MM-DD date' };
  if (installedFrom && installedTo && installedFrom > installedTo) return { error: 'installedFrom must not be after installedTo' };
  return {
    query, stage: requestedStage, limit: requestedLimit, offset: requestedOffset,
    ...(scheduledDate ? { scheduledDate } : {}),
    ...(installedFrom ? { installedFrom } : {}),
    ...(installedTo ? { installedTo } : {}),
  };
}

function installedDateRange(url) {
  const installedFrom = String(url.searchParams.get('installedFrom') || '').trim();
  const installedTo = String(url.searchParams.get('installedTo') || '').trim();
  if (installedFrom && !ISO_DATE.test(installedFrom)) return { error: 'installedFrom must be a YYYY-MM-DD date' };
  if (installedTo && !ISO_DATE.test(installedTo)) return { error: 'installedTo must be a YYYY-MM-DD date' };
  if (installedFrom && installedTo && installedFrom > installedTo) return { error: 'installedFrom must not be after installedTo' };
  return {
    ...(installedFrom ? { installedFrom } : {}),
    ...(installedTo ? { installedTo } : {}),
  };
}

function customerActivityPage(url) {
  const requestedLimit = Number(url.searchParams.get('limit') || CUSTOMER_PAGE_SIZE);
  const requestedOffset = Number(url.searchParams.get('offset') || 0);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > CUSTOMER_MAX_PAGE_SIZE) {
    return { error: 'Customer activity page size must be between 1 and 50' };
  }
  if (!Number.isInteger(requestedOffset) || requestedOffset < 0 || requestedOffset > CUSTOMER_MAX_OFFSET) {
    return { error: 'Customer activity offset is invalid' };
  }
  return { limit: requestedLimit, offset: requestedOffset };
}

function mapCustomerDashboard(data = {}) {
  return {
    project: pick(data.project, ['id', 'project_code', 'name', 'description', 'status', 'installation_start_date', 'target_completion_date']),
    summary: safeSummary(data.summary),
    areas: (data.areas || []).map((area) => pick(area, ['id', 'code', 'name'])),
    sites: (data.sites || []).map((site) => ({
      ...pick(site, ['id', 'school_code', 'school_name', 'project_area_id']),
      city: safeCity(site.city),
      educationOffice: String(site.educationOffice ?? site.education_office ?? '').trim().slice(0, 200),
      execution: site.execution ? pick(site.execution, ['stage', 'scheduled_installation_date', 'assigned_at', 'delivered_at', 'installed_at', 'inspected_at', 'closed_at', 'updated_at']) : null,
      evidenceCount: Math.max(0, Number(site.evidence_count ?? site.evidenceCount ?? 0)),
    })),
    page: {
      limit: Math.max(1, Math.min(CUSTOMER_MAX_PAGE_SIZE, Number(data.page?.limit) || CUSTOMER_PAGE_SIZE)),
      offset: Math.max(0, Math.min(CUSTOMER_MAX_OFFSET, Number(data.page?.offset) || 0)),
      total: Math.max(0, Number(data.page?.total) || 0),
    },
    installedToday: Math.max(0, Number(data.installedToday) || 0),
  };
}

function safeSummary(value = {}) {
  const summary = Object.fromEntries(CUSTOMER_STAGES.map((stage) => [stage, Math.max(0, Number(value?.[stage]) || 0)]));
  summary.total = Math.max(0, Number(value?.total) || 0);
  summary.completionPercentage = Math.max(0, Math.min(100, Number(value?.completionPercentage) || 0));
  return summary;
}

function mapCustomerActivity(data = {}) {
  const items = (data.items || []).map((item) => {
    const projectSite = Array.isArray(item.project_sites) ? item.project_sites[0] || {} : item.project_sites || {};
    return {
      id: item.id,
      projectSiteId: item.project_site_id ?? item.projectSiteId,
      eventType: item.event_type ?? item.eventType,
      fromStage: item.from_stage ?? item.fromStage,
      toStage: item.to_stage ?? item.toStage,
      publicNote: String(item.public_note ?? item.publicNote ?? '').trim().slice(0, 2000),
      occurredAt: item.occurred_at ?? item.occurredAt,
      schoolCode: String(projectSite.site_code ?? item.schoolCode ?? '').trim().slice(0, 120),
      schoolName: String(projectSite.name ?? item.schoolName ?? '').trim().slice(0, 240),
      city: safeCity(projectSite.project_area_cities ?? item.city),
      educationOffice: String(projectSite.education_office ?? item.educationOffice ?? '').trim().slice(0, 200),
      evidence: (item.evidence || []).filter((evidence) => evidence.visibility === 'client').map((evidence) => ({
        id: evidence.id,
        fileName: evidence.file_name ?? evidence.fileName,
        contentType: evidence.content_type ?? evidence.contentType,
        sizeBytes: Number(evidence.size_bytes ?? evidence.sizeBytes ?? 0),
        createdAt: evidence.created_at ?? evidence.createdAt,
        category: evidence.evidence_category ?? evidence.category ?? 'installation',
      })),
    };
  });
  return {
    items,
    page: {
      limit: Math.max(1, Math.min(CUSTOMER_MAX_PAGE_SIZE, Number(data.page?.limit) || CUSTOMER_PAGE_SIZE)),
      offset: Math.max(0, Math.min(CUSTOMER_MAX_OFFSET, Number(data.page?.offset) || 0)),
      total: Math.max(0, Number(data.page?.total) || 0),
    },
  };
}

function mapCustomerSite(data = {}) {
  const site = data.site || {};
  return {
    site: {
      ...pick(site, ['id', 'school_code', 'school_name', 'project_area_id']),
      city: safeCity(site.city),
      educationOffice: String(site.educationOffice ?? site.education_office ?? '').trim().slice(0, 200),
      execution: site.execution ? pick(site.execution, ['stage', 'scheduled_installation_date', 'assigned_at', 'delivered_at', 'installed_at', 'inspected_at', 'closed_at', 'updated_at']) : null,
      project_site_equipment_targets: (site.project_site_equipment_targets || []).map((target) => ({
        equipment_type_id: target.equipment_type_id,
        baseline_unit_count: target.baseline_unit_count,
        project_equipment_types: target.project_equipment_types
          ? pick(target.project_equipment_types, ['code', 'name_ar', 'name_en'])
          : undefined,
      })),
      equipment: (site.equipment || []).map((line) => pick(line, [
        'equipment_type_id', 'baseline_unit_count', 'delivered_unit_count', 'installed_unit_count', 'accepted_unit_count', 'installed_at',
      ])),
    },
    events: (data.events || []).map((event) => pick(event, ['id', 'project_site_id', 'event_type', 'from_stage', 'to_stage', 'public_note', 'occurred_at'])),
    evidence: (data.evidence || []).map((item) => ({
      id: item.id, fileName: item.file_name, contentType: item.content_type, sizeBytes: Number(item.size_bytes || 0), eventId: Number(item.event_id || 0), createdAt: item.created_at,
      category: item.evidence_category || 'installation',
    })),
  };
}

function mapInstallationReport(data = {}) {
  return {
    project: pick(data.project, ['id', 'project_code', 'name']),
    schools: (data.schools || []).map((school) => ({
      id: school.id,
      schoolCode: String(school.schoolCode || '').trim().slice(0, 120),
      schoolName: String(school.schoolName || '').trim().slice(0, 240),
      city: safeCity(school.city),
      educationOffice: String(school.educationOffice || '').trim().slice(0, 200),
      execution: school.execution ? pick(school.execution, ['stage', 'assignedAt', 'deliveredAt', 'installedAt', 'inspectedAt', 'closedAt']) : null,
      equipment: (school.equipment || []).map((line) => pick(line, [
        'code', 'nameAr', 'nameEn', 'baselineUnitCount', 'deliveredUnitCount', 'installedUnitCount', 'acceptedUnitCount', 'installedAt',
      ])),
      serialNumberEvidence: (school.serialNumberEvidence || []).map((item) => pick(item, ['id', 'fileName'])),
      installationEvidence: (school.installationEvidence || []).map((item) => pick(item, ['id', 'fileName'])),
      oldUnitEvidence: (school.oldUnitEvidence || []).map((item) => pick(item, ['id', 'fileName'])),
    })),
  };
}

function evidenceLinkCell(items, origin, projectId, label) {
  if (!items.length) return { t: 's', v: '' };
  const url = `${origin}/api/customer/projects/${projectId}/evidence?evidenceId=${items[0].id}`;
  return { t: 's', v: `${label} (${items.length})`, l: { Target: url } };
}

function buildInstallationReportWorkbook(report, projectId, origin) {
  const workbook = XLSX.utils.book_new();
  const types = new Map();
  for (const school of report.schools) {
    for (const line of school.equipment) {
      if (!types.has(line.code)) types.set(line.code, line);
    }
  }
  if (types.size === 0) types.set('none', { code: 'none', nameAr: 'بدون نوع', nameEn: 'No type' });

  for (const type of types.values()) {
    const rowsForType = report.schools
      .map((school) => ({ school, line: school.equipment.find((item) => item.code === type.code) }))
      .filter((entry) => entry.line);
    const header = ['م', 'الرقم الوزاري', 'اسم المبنى', 'القطاع', 'تم تركيبها', 'تاريخ التركيب', 'صور السريال نمبر', 'صور التركيب', 'صور الوحدات القديمة'];
    const dataRows = rowsForType.map((entry, index) => [
      index + 1,
      entry.school.schoolCode,
      entry.school.schoolName,
      entry.school.educationOffice,
      entry.line.installedUnitCount,
      entry.line.installedAt ? String(entry.line.installedAt).slice(0, 10) : '',
    ]);
    const worksheet = XLSX.utils.aoa_to_sheet([
      [`حالة تركيب مكيفات ${type.nameAr || type.code} — ${report.project.name || ''}`],
      header,
      ['', '', '', '', 0, ''],
      ...dataRows,
    ]);
    worksheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: header.length - 1 } }];
    const lastDataRow = 3 + dataRows.length;
    worksheet['E3'] = { t: 'n', f: `SUM(E4:E${Math.max(lastDataRow, 4)})` };
    rowsForType.forEach((entry, index) => {
      const rowNumber = 4 + index;
      worksheet[`G${rowNumber}`] = evidenceLinkCell(entry.school.serialNumberEvidence, origin, projectId, 'Serial Number Photos');
      worksheet[`H${rowNumber}`] = evidenceLinkCell(entry.school.installationEvidence, origin, projectId, 'Installation Photos');
      worksheet[`I${rowNumber}`] = evidenceLinkCell(entry.school.oldUnitEvidence, origin, projectId, 'Old Unit Photos');
    });
    worksheet['!cols'] = [{ wch: 6 }, { wch: 16 }, { wch: 40 }, { wch: 18 }, { wch: 14 }, { wch: 16 }, { wch: 24 }, { wch: 24 }, { wch: 24 }];
    XLSX.utils.book_append_sheet(workbook, worksheet, (type.nameAr || type.code || 'Sheet').slice(0, 31));
  }
  return workbook;
}

function safeCity(value) {
  const city = Array.isArray(value) ? value[0] || {} : value && typeof value === 'object' ? value : {};
  const catalog = Array.isArray(city.operational_cities) ? city.operational_cities[0] || {} : city.operational_cities || {};
  return {
    code: String(city.code || city.city_code || catalog.code || '').trim().slice(0, 80),
    nameAr: String(city.nameAr || city.name_ar || catalog.nameAr || catalog.name_ar || '').trim().slice(0, 200),
    nameEn: String(city.nameEn || city.name_en || catalog.nameEn || catalog.name_en || '').trim().slice(0, 200),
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

export { buildInstallationReportWorkbook, mapCustomerActivity, mapCustomerDashboard, mapCustomerSite, mapInstallationReport };
