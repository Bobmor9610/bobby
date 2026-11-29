// @ts-check
import { expect, test } from './staging-test.js';
import { createRequire } from 'node:module';
import {
  buildStagingAuthPassword,
  STAGING_EXCEL_UPLOADER_EMAIL,
  STAGING_PROJECT_DOMAIN_CODE,
} from '../scripts/seed-staging-e2e.mjs';

const requireFromEdgeApi = createRequire(new URL('../edge-api/package.json', import.meta.url));
const writeExcelFile = requireFromEdgeApi('write-excel-file/node');

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const sharedPassword = String(process.env.E2E_STAGING_PASSWORD || process.env.E2E_PASSWORD || '').trim();
const accounts = {
  admin: account('E2E_ADMIN_EMAIL', 'E2E_ADMIN_PASSWORD'),
  operations: account('E2E_OPERATIONS_MANAGER_EMAIL', 'E2E_OPERATIONS_MANAGER_PASSWORD'),
  manager: account('E2E_TECHNICIAN_MANAGER_EMAIL', 'E2E_TECHNICIAN_MANAGER_PASSWORD'),
  technician: account('E2E_TECHNICIAN_EMAIL', 'E2E_TECHNICIAN_PASSWORD'),
  customer: account('E2E_CUSTOMER_EMAIL', 'E2E_CUSTOMER_PASSWORD'),
  uploader: {
    email: String(process.env.E2E_EXCEL_UPLOADER_EMAIL || STAGING_EXCEL_UPLOADER_EMAIL).trim(),
    password: buildPassword(process.env.E2E_EXCEL_UPLOADER_PASSWORD || sharedPassword),
  },
};
const targetProjectCode = String(process.env.E2E_PROJECT_DOMAIN_CODE || STAGING_PROJECT_DOMAIN_CODE).trim();
const geographyFixtureEnabled = process.env.E2E_GEOGRAPHY_FIXTURE_ENABLED === 'true';
const nationalGeographyProjectCode = String(process.env.E2E_NATIONAL_GEOGRAPHY_PROJECT_CODE || 'E2E-GEOGRAPHY-NATIONAL-STAGING').trim();
const easternGeographyProjectCode = String(process.env.E2E_EASTERN_GEOGRAPHY_PROJECT_CODE || 'E2E-GEOGRAPHY-EASTERN-STAGING').trim();
const state = { projectId: 0, projectCode: '', siteId: 0, configurationVersionId: 0, historicalBaseline: null };

function account(emailKey, passwordKey) {
  const email = String(process.env[emailKey] || '').trim();
  return { email, password: buildPassword(process.env[passwordKey] || sharedPassword) };
}

function buildPassword(value) {
  const rawPassword = String(value || '').trim();
  return rawPassword ? buildStagingAuthPassword(rawPassword) : '';
}

async function signIn(page, identity, expectedPrefix) {
  expect(identity.email, 'A role-specific Staging email is required').not.toBe('');
  expect(identity.password, 'A role-specific or shared Staging password is required').not.toBe('');
  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(identity.email);
  await page.locator('input[name="password"]').fill(identity.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/(?:signin|login)(?:[/?#]|$)/, { timeout: 20_000 });
  expect(new URL(page.url()).pathname.startsWith(expectedPrefix)).toBe(true);
}

async function api(page, method, path, { data, expected = 200, headers = {}, multipart } = {}) {
  const response = await page.request.fetch(path, { method, data, headers, multipart });
  const type = response.headers()['content-type'] || '';
  const rawBody = await response.text();
  let payload = rawBody;
  if (type.includes('application/json')) {
    try { payload = JSON.parse(rawBody); } catch { payload = {}; }
  }
  const diagnostic = payload && typeof payload === 'object'
    ? { code: payload.code || '', message: payload.message || '' }
    : { message: String(payload || '').slice(0, 200) };
  expect(response.status(), `${method} ${path} ${JSON.stringify(diagnostic)}`).toBe(expected);
  return payload;
}

function equipmentLines(task = {}) {
  const baseline = Array.isArray(task.baseline) ? task.baseline : [];
  const current = Array.isArray(task.equipment) ? task.equipment : [];
  const rows = new Map();
  for (const row of [...baseline, ...current]) {
    const equipmentTypeId = Number(row.equipment_type_id || row.equipmentTypeId);
    if (equipmentTypeId > 0) rows.set(equipmentTypeId, { ...(rows.get(equipmentTypeId) || {}), ...row });
  }
  return [...rows.entries()].map(([equipmentTypeId, row]) => ({
    equipmentTypeId,
    baseline: Number(row.baseline_unit_count ?? row.baselineUnitCount ?? 0),
    delivered: Number(row.delivered_unit_count ?? row.deliveredUnitCount ?? row.baseline_unit_count ?? 0),
  }));
}

async function executeAction(page, task, action, { evidence = false, reason = '' } = {}) {
  const quantities = equipmentLines(task).map((line) => ({
    equipmentTypeId: line.equipmentTypeId,
    deliveredUnits: action === 'confirm_delivery' ? line.baseline : line.delivered,
    ...(['record_installation', 'resubmit_correction'].includes(action) ? { installedUnits: line.baseline } : {}),
  }));
  if (['confirm_delivery', 'record_installation', 'resubmit_correction'].includes(action)) {
    expect(quantities.length, `${action} requires the complete embedded equipment baseline`).toBeGreaterThan(0);
  }
  const multipart = {
    siteId: String(task.siteId || task.id),
    expectedVersion: String(task.execution.version),
    action,
    quantities: JSON.stringify(quantities),
    reason,
    visibility: 'client',
  };
  if (evidence) {
    multipart.evidence = {
      name: `${action}.png`,
      mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    };
    multipart.evidenceCategory = 'installation';
  }
  return api(page, 'POST', `/api/projects/${state.projectId}/execution/actions`, {
    multipart,
    headers: { 'Idempotency-Key': crypto.randomUUID() },
  });
}

async function switchIdentity(page, identity, expectedPrefix) {
  await page.request.post('/api/auth/logout').catch(() => {});
  await page.context().clearCookies();
  await signIn(page, identity, expectedPrefix);
}

async function resolveProject(page) {
  if (state.projectId) return state.projectId;
  const payload = await api(page, 'GET', '/api/projects');
  const projects = Array.isArray(payload.projects) ? payload.projects : [];
  const project = targetProjectCode
    ? projects.find((item) => String(item.projectCode || item.project_code) === targetProjectCode)
    : projects.find((item) => item.status === 'active' || item.status === 'planned') || projects[0];
  expect(project, 'A seeded unified-domain Staging project is required').toBeTruthy();
  state.projectId = Number(project.id);
  state.projectCode = String(project.projectCode || project.project_code || '');
  expect(state.projectId).toBeGreaterThan(0);
  return state.projectId;
}

async function resolveExactProjectByCode(page, projectCode) {
  const payload = await api(page, 'GET', '/api/projects');
  const project = (payload.projects || []).find((item) => String(item.projectCode || item.project_code) === projectCode);
  expect(project, `Dedicated geography fixture ${projectCode} is required; do not select the first project.`).toBeTruthy();
  return Number(project.id);
}

function selectDomainDeliveryTask(tasks = [], expectedProject = {}) {
  const expectedProjectId = Number(expectedProject.projectId);
  const expectedProjectCode = String(expectedProject.projectCode || '').trim();
  return tasks.find((item) => {
    const taskProjectCode = String(
      item.project?.projectCode
        || item.project?.project_code
        || item.projectCode
        || item.project_code
        || '',
    ).trim();
    return Number(item.projectId ?? item.project_id) === expectedProjectId
      && taskProjectCode === expectedProjectCode
      && item.capabilities?.actions?.includes('confirm_delivery');
  });
}

test('local task selection ignores an earlier Eastern task and selects the exact domain fixture', () => {
  const easternTask = {
    projectId: 145,
    project: { project_code: 'E2E-GEOGRAPHY-EASTERN-STAGING' },
    capabilities: { actions: ['confirm_delivery'] },
  };
  const wrongCodeTask = {
    projectId: 144,
    project: { project_code: 'E2E-ANOTHER-PROJECT' },
    capabilities: { actions: ['confirm_delivery'] },
  };
  const domainTask = {
    projectId: 144,
    project: { project_code: STAGING_PROJECT_DOMAIN_CODE },
    capabilities: { actions: ['confirm_delivery'] },
  };

  expect(selectDomainDeliveryTask(
    [easternTask, wrongCodeTask, domainTask],
    { projectId: 144, projectCode: STAGING_PROJECT_DOMAIN_CODE },
  )).toBe(domainTask);
});

async function captureBilingual(page, name) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(() => window.localStorage.setItem('lang', 'en'));
  await page.reload();
  await expect(page.locator('[dir="ltr"]').first()).toBeVisible();
  await page.screenshot({ path: `artifacts/project-domain/${name}-en-1366x768.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.localStorage.setItem('lang', 'ar'));
  await page.reload();
  await expect(page.locator('[dir="rtl"]').first()).toBeVisible();
  await page.screenshot({ path: `artifacts/project-domain/${name}-ar-390x844.png`, fullPage: true });
}

test.describe('Unified project domain on guarded Staging', () => {
  test.skip(!appEnabled, 'Unified project journeys run only inside the bounded APP_ENABLED=true window.');

  test('admin publishes configuration', async ({ page }) => {
    await signIn(page, accounts.admin, '/admin');
    const projectId = await resolveProject(page);
    const configuration = await api(page, 'GET', `/api/projects/${projectId}/configuration`);
    const versions = await api(page, 'GET', `/api/projects/${projectId}/configuration/versions?page=1&pageSize=100`);
    const published = (versions.versions || []).find((item) => item.status === 'published');
    expect(published || configuration.configuration, 'The guarded fixture must include a publishable or published configuration').toBeTruthy();
    if (!published && configuration.configuration?.status === 'proposed') {
      const result = await api(page, 'POST', `/api/projects/${projectId}/configuration/publish`, {
        data: { configurationVersionId: configuration.configuration.id, expectedVersion: configuration.configuration.version },
        headers: { 'Idempotency-Key': crypto.randomUUID() },
      });
      expect(result.status).toBe('published');
      state.configurationVersionId = Number(result.configurationVersionId);
    } else {
      state.configurationVersionId = Number(published?.id || configuration.configuration?.id);
    }
    const uploaderAccess = await api(page, 'GET', `/api/projects/${projectId}/uploader-access`);
    const uploader = (uploaderAccess.uploaders || []).find((item) => item.email === accounts.uploader.email);
    expect(uploader, 'The deterministic Excel uploader account must be seeded').toBeTruthy();
    const uploaderLink = (uploaderAccess.access || []).find((item) => Number(item.user_id) === Number(uploader.id));
    if (uploaderLink?.status !== 'active') {
      await api(page, 'PUT', `/api/projects/${projectId}/uploader-access`, {
        data: { userId: uploader.id, status: 'active', expectedVersion: Number(uploaderLink?.version || 0) },
      });
    }
    const customerAccess = await api(page, 'GET', `/api/projects/${projectId}/customer-access`);
    const customer = (customerAccess.customers || []).find((item) => item.email === accounts.customer.email);
    expect(customer, 'The deterministic customer account must be seeded').toBeTruthy();
    const customerLink = (customerAccess.access || []).find((item) => Number(item.user_id) === Number(customer.id));
    if (customerLink?.status !== 'active') {
      await api(page, 'POST', `/api/projects/${projectId}/customer-access`, {
        data: { userId: customer.id, status: 'active', canViewEvidence: true },
      });
    }
    await page.goto(`/admin/projects/${projectId}?section=configuration`);
    await expect(page.getByRole('heading', { name: 'Configuration and versions' })).toBeVisible();
    await expect(page.getByText('Published').first()).toBeVisible();
    await captureBilingual(page, '01-admin-configuration');
  });

  test('uploader previews but cannot commit', async ({ page }) => {
    await signIn(page, accounts.uploader, '/excel-uploader');
    const projectId = await resolveProject(page);
    await page.goto(`/excel-uploader/projects/${projectId}?section=registry`);
    const disclosure = page.locator('details.project-import-disclosure');
    await disclosure.locator('summary').click();
    await expect(disclosure).toHaveAttribute('open', '');
    const input = disclosure.locator('input[type="file"][accept*=".xlsx"]');
    await expect(input).toBeVisible();
    const workspace = await api(page, 'GET', `/api/projects/${projectId}`);
    const areaCode = workspace.areas?.[0]?.code;
    expect(areaCode, 'The selected project must expose an import area').toBeTruthy();
    const workbook = await writeExcelFile([
      ['school_code', 'school_name', 'area_code', 'window_units', 'split_units'],
      [`DOMAIN-PREVIEW-${Date.now()}`, 'Domain preview school', areaCode, 1, 1],
    ]).toBuffer();
    await input.setInputFiles({
      name: 'project-domain-preview.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: workbook,
    });
    await expect(disclosure.locator('.project-import-summary')).toBeVisible();
    await expect(page.getByRole('button', { name: /Commit import|اعتماد الاستيراد/ })).toHaveCount(0);
    await api(page, 'POST', `/api/projects/${projectId}/site-imports/commit`, {
      data: { importId: crypto.randomUUID(), expectedSourceRevision: 0 }, expected: 403,
    });
    await captureBilingual(page, '02-uploader-preview');
  });

  test('technician records delivery and installation', async ({ page }) => {
    await signIn(page, accounts.technician, '/technician');
    const tasks = await api(page, 'GET', '/api/technician/project-tasks?limit=50');
    const task = selectDomainDeliveryTask(tasks.tasks || [], state);
    expect(task, 'The fixture must assign a project school to the ordinary technician').toBeTruthy();
    state.projectId = Number(task.projectId);
    state.siteId = Number(task.siteId);
    const delivery = await executeAction(page, task, 'confirm_delivery');
    expect(delivery.stage).toBe('delivered');
    const afterDelivery = await api(page, 'GET', '/api/technician/project-tasks?limit=50');
    const deliveredTask = (afterDelivery.tasks || []).find((item) => Number(item.siteId) === state.siteId);
    expect(deliveredTask?.capabilities?.actions || []).toContain('record_installation');
    const installation = await executeAction(page, deliveredTask, 'record_installation', { evidence: true });
    expect(installation.stage).toBe('installed');
    await page.goto('/technician/project-tasks');
    await expect(page.getByRole('heading', { name: 'Project tasks', exact: true })).toBeVisible();
    await expect(page.getByText(task.siteCode, { exact: false }).first()).toBeVisible();
    await captureBilingual(page, '03-technician-execution');
  });

  test('manager returns and approves inspection', async ({ page }) => {
    await signIn(page, accounts.manager, '/technician');
    expect(state.projectId).toBeGreaterThan(0);
    const execution = await api(page, 'GET', `/api/projects/${state.projectId}/execution?siteId=${state.siteId}`);
    const site = (execution.sites || []).find((item) => Number(item.id) === state.siteId);
    expect(site?.capabilities?.actions || []).toEqual(expect.arrayContaining(['require_correction', 'approve_inspection']));
    const correction = await executeAction(page, { ...site, siteId: site.id }, 'require_correction', {
      reason: 'Correct the installation evidence before inspection approval.',
    });
    expect(correction.stage).toBe('correction_required');
    await switchIdentity(page, accounts.technician, '/technician');
    const correctionTasks = await api(page, 'GET', '/api/technician/project-tasks?stage=correction_required&limit=50');
    const correctionTask = (correctionTasks.tasks || []).find((item) => Number(item.siteId) === state.siteId);
    expect(correctionTask?.capabilities?.actions || []).toContain('resubmit_correction');
    const resubmission = await executeAction(page, correctionTask, 'resubmit_correction', { evidence: true });
    expect(resubmission.stage).toBe('installed');
    await switchIdentity(page, accounts.manager, '/technician');
    const refreshed = await api(page, 'GET', `/api/projects/${state.projectId}/execution?siteId=${state.siteId}`);
    const resubmittedSite = (refreshed.sites || []).find((item) => Number(item.id) === state.siteId);
    const inspection = await executeAction(page, { ...resubmittedSite, siteId: resubmittedSite.id }, 'approve_inspection', { evidence: true });
    expect(inspection.stage).toBe('inspected');
    await page.goto('/technician/projects');
    await expect(page.getByText(/طلبات المشاريع|Project orders/i).first()).toBeVisible();
    await expect(page.getByText(/مهامي|My tasks|جميع الطلبات|All tasks/i).first()).toBeVisible();
    await captureBilingual(page, '04-manager-inspection');
  });

  test('operations closes inspected school', async ({ page }) => {
    await signIn(page, accounts.operations, '/operations-manager');
    expect(state.projectId).toBeGreaterThan(0);
    const execution = await api(page, 'GET', `/api/projects/${state.projectId}/execution?siteId=${state.siteId}`);
    const site = (execution.sites || []).find((item) => Number(item.id) === state.siteId);
    expect(site?.capabilities?.actions || []).toContain('close_site');
    const closure = await executeAction(page, { ...site, siteId: site.id }, 'close_site', {
      reason: 'Inspection accepted and school handover is complete.', evidence: true,
    });
    expect(closure.stage).toBe('closed');
    await page.goto(`/operations-manager/projects/${state.projectId}?section=inspection`);
    await expect(page.getByRole('heading', { name: 'Inspection and closure queue' })).toBeVisible();
    await captureBilingual(page, '05-operations-closure');
  });

  test('customer sees safe dual progress', async ({ page }) => {
    await signIn(page, accounts.customer, '/customer');
    const projects = await api(page, 'GET', '/api/customer/projects');
    const linked = (projects.projects || []).find((item) => Number(item.id) === state.projectId);
    expect(linked, 'The customer fixture must be linked only through project customer access').toBeTruthy();
    const report = await api(page, 'GET', `/api/projects/${state.projectId}/reports/progress`);
    expect(report.schools).toHaveProperty('percentage');
    expect(report.equipment).toHaveProperty('percentage');
    expect(JSON.stringify(report)).not.toMatch(/internalNote|actorEmail|objectKey/i);
    await page.goto('/customer');
    await page.getByRole('button', { name: /Open tracking|فتح المتابعة/ }).filter({ hasText: state.projectCode }).click();
    await captureBilingual(page, '06-customer-progress');
  });

  test('approved change preserves historical baseline', async ({ page }) => {
    await signIn(page, accounts.admin, '/admin');
    const versions = await api(page, 'GET', `/api/projects/${state.projectId}/configuration/versions?page=1&pageSize=100`);
    const published = (versions.versions || []).filter((item) => item.status === 'published' || item.status === 'superseded');
    expect(published.length).toBeGreaterThanOrEqual(2);
    const comparison = await api(page, 'GET', `/api/projects/${state.projectId}/configuration/compare?baseVersionId=${published.at(-1).id}&targetVersionId=${published[0].id}`);
    state.historicalBaseline = comparison.before?.siteTargets;
    expect(state.historicalBaseline).toBeTruthy();
    expect(comparison.after?.siteTargets).toBeTruthy();
    await page.goto(`/admin/projects/${state.projectId}?section=changes`);
    await expect(page.getByRole('heading', { name: 'Change requests', exact: true })).toBeVisible();
  });

  test('project roles survive session reload', async ({ page }) => {
    await signIn(page, accounts.admin, '/admin');
    await page.goto(`/admin/projects/${state.projectId}?section=customers-audit`);
    await expect(page.getByRole('heading', { name: 'Project audit trail' })).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`/admin/projects/${state.projectId}\\?section=customers-audit`));
    await expect(page.getByRole('heading', { name: 'Project audit trail' })).toBeVisible();
    await captureBilingual(page, '08-session-role-restore');
  });

  test('dedicated geography fixtures prove national and Eastern city boundaries', async ({ page }) => {
    expect(geographyFixtureEnabled, 'The guarded release workflow must provision geography fixtures before enabling this journey.').toBe(true);
    await signIn(page, accounts.admin, '/admin');
    const [nationalProjectId, easternProjectId] = await Promise.all([
      resolveExactProjectByCode(page, nationalGeographyProjectCode),
      resolveExactProjectByCode(page, easternGeographyProjectCode),
    ]);
    const [reference, national, eastern] = await Promise.all([
      api(page, 'GET', '/api/projects/geography/reference-data'),
      api(page, 'GET', `/api/projects/${nationalProjectId}/geography`),
      api(page, 'GET', `/api/projects/${easternProjectId}/geography`),
    ]);
    const canonicalRegions = (reference.regions || []).map((region) => region.code).sort();
    expect(national.project.scopeType).toBe('national');
    expect((national.areas || []).map((area) => area.regionCode).sort()).toEqual(canonicalRegions);
    expect(eastern.project).toMatchObject({ scopeType: 'regional', scopeRegionCode: 'eastern', countryCode: 'SA' });
    expect((eastern.areas || []).map((area) => area.regionCode)).toEqual(['eastern']);
    expect((eastern.areas?.[0]?.cities || []).filter((city) => city.status === 'active').map((city) => city.cityCode).sort()).toEqual([
      'abqaiq', 'ahsa', 'dammam', 'jubail', 'khafji', 'khobar', 'qatif', 'ras_tanura',
    ]);
    expect((eastern.cityBreakdown || [])).toEqual(expect.arrayContaining([
      expect.objectContaining({ cityCode: 'dammam', educationOffice: 'شرق الدمام', uniqueSchoolCount: 1, windowDeviceCount: 2, splitDeviceCount: 1 }),
      expect.objectContaining({ cityCode: 'dammam', educationOffice: 'غرب الدمام', uniqueSchoolCount: 1, windowDeviceCount: 0, splitDeviceCount: 3 }),
    ]));
    expect(eastern.registrySummary).toEqual({
      uniqueSchoolCount: 2, windowSchoolCount: 1, windowDeviceCount: 2, splitSchoolCount: 2, splitDeviceCount: 4,
    });

    const configuration = await api(page, 'GET', `/api/projects/${easternProjectId}/configuration`);
    expect(configuration.areas.map((area) => area.code)).toEqual(['EST']);
    expect(configuration.targets.map((target) => ({ units: target.targetUnits, schools: target.targetSchools })).sort((left, right) => left.units - right.units)).toEqual([
      { units: 2, schools: 1 }, { units: 4, schools: 2 },
    ]);
    const canceledWesternCodes = ['JED', 'TIF', 'MED', 'YNB', 'MAH', 'ULA', 'MKK', 'QNF', 'LTH'];
    const commandCenter = await api(page, 'GET', `/api/projects/${easternProjectId}/command-center`);
    expect(Array.isArray(commandCenter.areaRows)).toBe(true);
    const visibleAreaCodes = [
      ...eastern.areas.map((area) => area.code),
      ...configuration.areas.map((area) => area.code),
      ...(commandCenter.areaRows || []).map((area) => area.areaCode || area.code),
    ];
    for (const code of canceledWesternCodes) expect(visibleAreaCodes).not.toContain(code);
  });

  test('Eastern execution, customer portal, and report preserve canonical city and education office', async ({ page }) => {
    expect(geographyFixtureEnabled, 'The guarded release workflow must provision geography fixtures before enabling this journey.').toBe(true);
    await signIn(page, accounts.admin, '/admin');
    const projectId = await resolveExactProjectByCode(page, easternGeographyProjectCode);
    const execution = await api(page, 'GET', `/api/projects/${projectId}/execution?cityCode=dammam`);
    const executionSite = (execution.sites || []).find((site) => site.site_code === 'E2E-EAST-DMM-1' || site.siteCode === 'E2E-EAST-DMM-1');
    expect(executionSite).toMatchObject({ city: expect.objectContaining({ code: 'dammam' }), educationOffice: 'شرق الدمام' });

    await switchIdentity(page, accounts.customer, '/customer');
    const customer = await api(page, 'GET', `/api/customer/projects/${projectId}`);
    const customerSite = (customer.sites || []).find((site) => site.school_code === 'E2E-EAST-DMM-1' || site.schoolCode === 'E2E-EAST-DMM-1');
    expect(customerSite).toMatchObject({ city: expect.objectContaining({ code: 'dammam' }), educationOffice: 'شرق الدمام' });
    const report = await api(page, 'GET', `/api/projects/${projectId}/reports/progress?limit=100`);
    const reportRows = report.rows || [];
    expect(reportRows).toEqual(expect.arrayContaining([
      expect.objectContaining({ schoolCode: 'E2E-EAST-DMM-1', cityCode: 'dammam', educationOffice: 'شرق الدمام' }),
      expect.objectContaining({ schoolCode: 'E2E-EAST-DMM-2', cityCode: 'dammam', educationOffice: 'غرب الدمام' }),
    ]));
    const reportSite = reportRows.find((row) => row.schoolCode === 'E2E-EAST-DMM-1');
    const canonicalLocation = { cityCode: 'dammam', educationOffice: 'شرق الدمام' };
    expect({ cityCode: executionSite.city?.code, educationOffice: executionSite.educationOffice }).toEqual(canonicalLocation);
    expect({ cityCode: customerSite.city?.code, educationOffice: customerSite.educationOffice }).toEqual(canonicalLocation);
    expect({ cityCode: reportSite?.cityCode, educationOffice: reportSite?.educationOffice }).toEqual(canonicalLocation);
  });
});
