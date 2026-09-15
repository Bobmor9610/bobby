import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import { buildInstallationReportWorkbook, createProjectCustomerService, mapCustomerDashboard, mapCustomerSite, mapInstallationReport } from '../src/services/projectCustomerService.js';

const responseJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const request = (path = '/api/customer/projects') => new Request(`https://example.test${path}`, { headers: { 'x-request-id': 'req-1' } });

function setup({ role = 'customer', store = {} } = {}) {
  const actor = { id: 8, sub: 8, role, email: `${role}@example.test`, name: role };
  return createProjectCustomerService({
    json: responseJson,
    readJson: async (req) => JSON.parse(await req.text()),
    requireRoles: async (_req, _env, roles) => roles.includes(role) ? actor : null,
    getDatabase: () => ({ projectCustomers: store }),
  });
}

describe('project customer service', () => {
  it('includes the per-school evidence count in the customer dashboard DTO', () => {
    const dashboard = mapCustomerDashboard({
      project: { id: 7, name: 'Schools' },
      summary: {},
      areas: [],
      sites: [{ id: 1, school_code: 'A', school_name: 'School A', evidence_count: 3, execution: null }],
      page: { limit: 20, offset: 0, total: 1 },
    });
    assert.equal(dashboard.sites[0].evidenceCount, 3);
  });

  it('surfaces the store\'s installed-today count on the customer dashboard DTO', () => {
    const dashboard = mapCustomerDashboard({
      project: { id: 7, name: 'Schools' },
      summary: {},
      areas: [],
      sites: [],
      page: { limit: 20, offset: 0, total: 0 },
      installedToday: 5,
    });
    assert.equal(dashboard.installedToday, 5);
  });

  it('tags each evidence item with its content category, defaulting to installation', () => {
    const mapped = mapCustomerSite({
      site: { id: 20, school_code: 'A' },
      events: [],
      evidence: [
        { id: 3, file_name: 'serial.jpg', content_type: 'image/jpeg', evidence_category: 'serial_number' },
        { id: 4, file_name: 'legacy.jpg', content_type: 'image/jpeg' },
      ],
    });
    assert.equal(mapped.evidence[0].category, 'serial_number');
    assert.equal(mapped.evidence[1].category, 'installation');
  });

  it('surfaces each equipment line\'s installed date to the customer', () => {
    const mapped = mapCustomerSite({
      site: {
        id: 20,
        school_code: 'A',
        equipment: [{ equipment_type_id: 7, baseline_unit_count: 4, delivered_unit_count: 4, installed_unit_count: 4, accepted_unit_count: 0, installed_at: '2026-09-10T08:00:00Z' }],
      },
      events: [],
      evidence: [],
    });
    assert.equal(mapped.site.equipment[0].installed_at, '2026-09-10T08:00:00Z');
  });

  it('maps the installation report DTO with per-type equipment and split evidence', () => {
    const mapped = mapInstallationReport({
      project: { id: 7, project_code: 'SCH-7', name: 'Schools' },
      schools: [{
        id: 20, schoolCode: 'A', schoolName: 'School A',
        city: { code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam' },
        educationOffice: 'شرق الدمام',
        execution: { stage: 'installed', installedAt: '2026-09-10T08:00:00Z' },
        equipment: [{ code: 'split', nameAr: 'إسبليت', nameEn: 'Split', baselineUnitCount: 4, deliveredUnitCount: 4, installedUnitCount: 4, acceptedUnitCount: 0, installedAt: '2026-09-10T08:00:00Z' }],
        serialNumberEvidence: [{ id: 1, fileName: 'serial.jpg' }],
        installationEvidence: [],
        oldUnitEvidence: [],
      }],
    });
    assert.equal(mapped.project.name, 'Schools');
    assert.equal(mapped.schools[0].equipment[0].installedAt, '2026-09-10T08:00:00Z');
    assert.equal(mapped.schools[0].equipment[0].code, 'split');
    assert.deepEqual(mapped.schools[0].serialNumberEvidence, [{ id: 1, fileName: 'serial.jpg' }]);
  });

  it('returns the customer installation report over the service endpoint', async () => {
    const service = setup({ store: { getCustomerInstallationReport: async () => ({
      project: { id: 7, project_code: 'SCH-7', name: 'Schools' },
      schools: [{ id: 20, schoolCode: 'A', schoolName: 'School A', city: {}, educationOffice: '', execution: null, equipment: [], serialNumberEvidence: [], installationEvidence: [], oldUnitEvidence: [] }],
    }) } });
    const response = await service.getMyInstallationReport(request('/api/customer/projects/7/installation-report'), '7', {});
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.project.projectCode ?? body.project.project_code, 'SCH-7');
    assert.equal(body.schools.length, 1);
  });

  it('reports project access not found when the customer has no active access', async () => {
    const service = setup({ store: { getCustomerInstallationReport: async () => null } });
    const response = await service.getMyInstallationReport(request('/api/customer/projects/7/installation-report'), '7', {});
    assert.equal(response.status, 404);
  });

  it('forwards an installed-date range filter to the installation report store call', async () => {
    const calls = [];
    const service = setup({ store: { getCustomerInstallationReport: async (userId, projectId, range) => {
      calls.push(range);
      return { project: { id: 7, project_code: 'SCH-7', name: 'Schools' }, schools: [] };
    } } });
    const response = await service.getMyInstallationReport(request('/api/customer/projects/7/installation-report?installedFrom=2026-09-01&installedTo=2026-09-30'), '7', {});
    assert.equal(response.status, 200);
    assert.deepEqual(calls[0], { installedFrom: '2026-09-01', installedTo: '2026-09-30' });
  });

  it('rejects an invalid or inverted installed-date range before calling the installation report store', async () => {
    const service = setup({ store: { getCustomerInstallationReport: async () => { throw new Error('should not be called'); } } });
    const response = await service.getMyInstallationReport(request('/api/customer/projects/7/installation-report?installedFrom=2026-09-30&installedTo=2026-09-01'), '7', {});
    assert.equal(response.status, 400);
  });

  it('builds one workbook sheet per equipment type with a live total formula and evidence links', () => {
    const report = mapInstallationReport({
      project: { id: 7, project_code: 'SCH-7', name: 'Schools Project' },
      schools: [
        {
          id: 20, schoolCode: 'A', schoolName: 'School A', city: {}, educationOffice: 'North',
          execution: null,
          equipment: [{ code: 'split', nameAr: 'إسبليت', nameEn: 'Split', baselineUnitCount: 4, deliveredUnitCount: 4, installedUnitCount: 4, acceptedUnitCount: 0, installedAt: '2026-09-10T08:00:00Z' }],
          serialNumberEvidence: [{ id: 1, fileName: 'serial.jpg' }],
          installationEvidence: [{ id: 2, fileName: 'a.jpg' }, { id: 3, fileName: 'b.jpg' }],
          oldUnitEvidence: [],
        },
        {
          id: 21, schoolCode: 'B', schoolName: 'School B', city: {}, educationOffice: 'South',
          execution: null,
          equipment: [{ code: 'window', nameAr: 'شباك', nameEn: 'Window', baselineUnitCount: 2, deliveredUnitCount: 2, installedUnitCount: 2, acceptedUnitCount: 0, installedAt: '2026-09-11T08:00:00Z' }],
          serialNumberEvidence: [],
          installationEvidence: [],
          oldUnitEvidence: [],
        },
      ],
    });
    const workbook = buildInstallationReportWorkbook(report, 7, 'https://api.example.test');
    assert.deepEqual(workbook.SheetNames, ['إسبليت', 'شباك']);

    const splitSheet = workbook.Sheets['إسبليت'];
    assert.equal(splitSheet['B2'].v, 'الرقم الوزاري');
    assert.equal(splitSheet['B4'].v, 'A');
    assert.equal(splitSheet['E3'].f, 'SUM(E4:E4)');
    assert.equal(splitSheet['G4'].l.Target, 'https://api.example.test/api/customer/projects/7/evidence?evidenceId=1');
    assert.equal(splitSheet['H4'].v, 'Installation Photos (2)');
    assert.equal(splitSheet['H4'].l.Target, 'https://api.example.test/api/customer/projects/7/evidence?evidenceId=2');

    const windowSheet = workbook.Sheets['شباك'];
    assert.equal(windowSheet['B4'].v, 'B');
  });

  it('produces a valid single-sheet workbook when the project has no schools yet', () => {
    const report = mapInstallationReport({ project: { id: 7, project_code: 'SCH-7', name: 'Empty Project' }, schools: [] });
    const workbook = buildInstallationReportWorkbook(report, 7, 'https://api.example.test');
    assert.equal(workbook.SheetNames.length, 1);
  });

  it('exports the installation report as a downloadable xlsx over the service endpoint', async () => {
    const service = setup({ store: { getCustomerInstallationReport: async () => ({
      project: { id: 7, project_code: 'SCH-7', name: 'Schools' },
      schools: [{ id: 20, schoolCode: 'A', schoolName: 'School A', city: {}, educationOffice: '', execution: null, equipment: [{ code: 'split', nameAr: 'إسبليت', nameEn: 'Split', baselineUnitCount: 1, deliveredUnitCount: 1, installedUnitCount: 1, acceptedUnitCount: 0, installedAt: null }], serialNumberEvidence: [], installationEvidence: [], oldUnitEvidence: [] }],
    }) } });
    const response = await service.exportMyInstallationReport(request('/api/customer/projects/7/installation-report.xlsx'), '7', {});
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /spreadsheetml/);
    assert.match(response.headers.get('content-disposition'), /attachment; filename="installation-report-SCH-7\.xlsx"/);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.ok(bytes.byteLength > 0);
    const workbook = XLSX.read(bytes, { type: 'array' });
    assert.deepEqual(workbook.SheetNames, ['إسبليت']);
  });

  it('forwards an installed-date range filter to the export store call', async () => {
    const calls = [];
    const service = setup({ store: { getCustomerInstallationReport: async (userId, projectId, range) => {
      calls.push(range);
      return { project: { id: 7, project_code: 'SCH-7', name: 'Schools' }, schools: [] };
    } } });
    const response = await service.exportMyInstallationReport(request('/api/customer/projects/7/installation-report.xlsx?installedFrom=2026-09-01&installedTo=2026-09-30'), '7', {});
    assert.equal(response.status, 200);
    assert.deepEqual(calls[0], { installedFrom: '2026-09-01', installedTo: '2026-09-30' });
  });

  it('returns only explicitly linked projects for a customer account', async () => {
    const calls = [];
    const service = setup({ store: { listCustomerProjects: async (userId) => (calls.push(userId), [{ id: 7, name: 'Schools' }]) } });
    const response = await service.listMyProjects(request(), {});
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [8]);
    assert.deepEqual((await response.json()).projects, [{ id: 7, name: 'Schools' }]);
  });

  it('never returns internal notes, private evidence, or team member identities', async () => {
    const service = setup({ store: { getCustomerActivity: async () => ({
      items: [{ id: 2, project_site_id: 1, public_note: 'Installed', internal_note: 'secret', request_metadata: { ip: 'secret' }, project_sites: { site_code: 'A', name: 'School A' }, evidence: [{ id: 3, visibility: 'internal', object_key: 'secret' }, { id: 4, visibility: 'client', file_name: 'photo.jpg', evidence_category: 'installation' }] }],
      page: { limit: 20, offset: 0, total: 1 },
    }) } });
    const response = await service.getMyActivity(request('/api/customer/projects/7/activity'), '7', {});
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(JSON.stringify(body).includes('secret'), false);
    assert.deepEqual(body.items[0].evidence, [{ id: 4, fileName: 'photo.jpg', sizeBytes: 0, category: 'installation' }]);
  });

  it('returns only canonical bilingual city identity and the education office', async () => {
    const service = setup({ store: { getCustomerDashboard: async () => ({
      project: { id: 7, name: 'Schools' }, access: { can_view_evidence: false }, areas: [], events: [], evidence: [],
      sites: [{ id: 1, school_code: 'S-1', school_name: 'School', city: { code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam', internal: 'secret' }, education_office: 'شرق الدمام', district: 'private' }],
    }) } });
    const response = await service.getMyProject(request('/api/customer/projects/7'), '7', {});
    const body = await response.json();
    assert.deepEqual(body.sites[0].city, { code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam' });
    assert.equal(body.sites[0].educationOffice, 'شرق الدمام');
    assert.equal('district' in body.sites[0], false);
    assert.doesNotMatch(JSON.stringify(body), /internal|private/);
  });

  it('forwards bounded server-side customer pagination and stage/search filters', async () => {
    let received;
    const service = setup({ store: { getCustomerDashboard: async (_userId, _projectId, page) => {
      received = page;
      return {
        project: { id: 7, name: 'Schools' }, access: { can_view_evidence: false }, areas: [], sites: [{ id: 20, school_name: 'Dammam school', city: { code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam' } }],
        summary: { total: 401, unassigned: 1, assigned: 100, delivered: 100, installed: 80, correction_required: 10, inspected: 50, closed: 60, completionPercentage: 15 }, page: { limit: 20, offset: 40, total: 1 }, events: [], evidence: [],
      };
    } } });
    const response = await service.getMyProject(request('/api/customer/projects/7?q=Dammam&stage=assigned&limit=20&offset=40'), '7', {});
    const body = await response.json();
    assert.deepEqual(received, { query: 'Dammam', stage: 'assigned', limit: 20, offset: 40 });
    assert.equal(body.summary.total, 401);
    assert.equal(body.summary.closed, 60);
    assert.deepEqual(body.page, { limit: 20, offset: 40, total: 1 });
    assert.equal(body.sites.length, 1);
  });

  it('forwards an installed-date range filter to the store', async () => {
    let received;
    const service = setup({ store: { getCustomerDashboard: async (_userId, _projectId, page) => {
      received = page;
      return {
        project: { id: 7, name: 'Schools' }, access: { can_view_evidence: false }, areas: [], sites: [],
        summary: { total: 0, unassigned: 0, assigned: 0, delivered: 0, installed: 0, correction_required: 0, inspected: 0, closed: 0, completionPercentage: 0 }, page: { limit: 20, offset: 0, total: 0 }, events: [], evidence: [],
      };
    } } });
    const response = await service.getMyProject(request('/api/customer/projects/7?installedFrom=2026-09-01&installedTo=2026-09-30'), '7', {});
    assert.equal(response.status, 200);
    assert.deepEqual(received, { query: '', stage: '', limit: 20, offset: 0, installedFrom: '2026-09-01', installedTo: '2026-09-30' });
  });

  it('rejects an invalid or inverted installed-date range before calling the store', async () => {
    const service = setup({ store: {} });
    const malformed = await service.getMyProject(request('/api/customer/projects/7?installedFrom=not-a-date'), '7', {});
    assert.equal(malformed.status, 400);
    const inverted = await service.getMyProject(request('/api/customer/projects/7?installedFrom=2026-09-30&installedTo=2026-09-01'), '7', {});
    assert.equal(inverted.status, 400);
  });

  it('forwards an independently bounded customer activity page', async () => {
    let received;
    const service = setup({ store: { getCustomerActivity: async (_userId, _projectId, page) => {
      received = page;
      return { items: [{ id: 9, public_note: 'Closed', evidence: [] }], page: { limit: 20, offset: 40, total: 41 } };
    } } });
    const response = await service.getMyActivity(request('/api/customer/projects/7/activity?limit=20&offset=40'), '7', {});
    assert.equal(response.status, 200);
    assert.deepEqual(received, { limit: 20, offset: 40 });
    assert.deepEqual((await response.json()).page, { limit: 20, offset: 40, total: 41 });
  });

  it('lets only managers link a customer through the atomic adapter call', async () => {
    const calls = [];
    const service = setup({ role: 'admin', store: { setAccess: async (payload) => (calls.push(payload), { id: 1 }) } });
    const req = new Request('https://example.test/api/projects/7/customer-access', { method: 'POST', body: JSON.stringify({ userId: 8, status: 'active', canViewEvidence: true }) });
    const response = await service.setProjectAccess(req, '7', {});
    assert.equal(response.status, 200);
    assert.equal(calls[0].p_project_id, 7);
    assert.equal(calls[0].p_user_id, 8);
    assert.equal(calls[0].p_actor_user_id, 8);
  });
});
