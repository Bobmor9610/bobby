// @ts-check
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import {
  STAGING_PROJECT_CODE,
  STAGING_PROJECT_CODE_PREFIX,
  buildStagingAuthPassword,
  cleanupStagingSchoolImportProjects,
  createStagingServiceClient,
} from '../scripts/seed-staging-e2e.mjs';
import { parseProjectSiteWorkbook } from '../edge-api/src/services/projectSiteImportParser.js';

const requireFromEdgeApi = createRequire(new URL('../edge-api/package.json', import.meta.url));
const writeExcelFile = requireFromEdgeApi('write-excel-file/node');
const readExcelFile = requireFromEdgeApi('read-excel-file/node');

test.use({ trace: 'off', video: 'off' });

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const adminEmail = String(
  process.env.E2E_ADMIN_EMAIL
    || process.env.E2E_STAGING_EMAIL
    || process.env.E2E_EMAIL
    || 'e2e.admin@staging.kumeelalnahab.com',
).trim();
const rawAdminPassword = String(
  process.env.E2E_ADMIN_PASSWORD
    || process.env.E2E_STAGING_PASSWORD
    || process.env.E2E_PASSWORD
    || '',
).trim();
const adminPassword = rawAdminPassword ? buildStagingAuthPassword(rawAdminPassword) : '';
const geographyFixtureEnabled = process.env.E2E_GEOGRAPHY_FIXTURE_ENABLED === 'true';
const easternGeographyProjectCode = String(process.env.E2E_EASTERN_GEOGRAPHY_PROJECT_CODE || 'E2E-GEOGRAPHY-EASTERN-STAGING').trim();

async function buildWorkbook(rows) {
  const sheet = [
    ['school_code', 'school_name', 'area_code', 'city_code', 'window_units', 'split_units', 'address'],
    ...rows.map((row) => [
      row.schoolCode,
      row.schoolName,
      'E2E-RYD',
      'riyadh',
      row.windowUnits,
      row.splitUnits,
      row.address,
    ]),
  ];
  return writeExcelFile(sheet).toBuffer();
}

test('local school-import workbook binds Riyadh area rows to its canonical city', async () => {
  const workbook = await readExcelFile(await buildWorkbook([{
    schoolCode: 'SCH-LOCAL-1',
    schoolName: 'Local school',
    windowUnits: 2,
    splitUnits: 1,
    address: 'Local address',
  }]));
  expect(workbook[0]?.data).toEqual([
    ['school_code', 'school_name', 'area_code', 'city_code', 'window_units', 'split_units', 'address'],
    ['SCH-LOCAL-1', 'Local school', 'E2E-RYD', 'riyadh', 2, 1, 'Local address'],
  ]);
});

test('local school-import workbook parses against the owned Riyadh fixture city', async () => {
  const workbook = await buildWorkbook([{
    schoolCode: 'SCH-LOCAL-1', schoolName: 'Local school', windowUnits: 2, splitUnits: 1, address: 'Local address',
  }]);
  const result = await parseProjectSiteWorkbook({
    arrayBuffer: workbook.buffer.slice(workbook.byteOffset, workbook.byteOffset + workbook.byteLength),
    areas: [{ id: 501, code: 'E2E-RYD', name: 'E2E Riyadh' }],
    projectCities: [{ id: 701, projectAreaId: 501, cityCode: 'riyadh', cityName: 'Riyadh', status: 'active' }],
    existingSites: [],
  });
  expect(result.issues).toEqual([]);
  expect(result.rows).toHaveLength(1);
  expect(result.rows[0]).toMatchObject({ projectAreaId: 501, projectAreaCityId: 701, cityCode: 'riyadh' });
});

async function signInAsAdmin(page) {
  await page.addInitScript(() => window.localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(adminEmail);
  await page.locator('input[name="password"]').fill(adminPassword);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });
  const destination = new URL(page.url());
  expect(destination.hostname).toBe('staging.kumeelalnahab.com');
  expect(destination.pathname.startsWith('/admin')).toBe(true);
}

async function uploadAndCommit(page, fileName, buffer, expectedSummary) {
  const disclosure = page.locator('details.project-import-disclosure');
  if ((await disclosure.getAttribute('open')) === null) {
    await disclosure.locator('summary').click();
  }
  await expect(disclosure).toHaveAttribute('open', '');
  await disclosure.locator('input[type="file"][accept*=".xlsx"]').setInputFiles({
    name: fileName,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer,
  });

  const summary = disclosure.locator('.project-import-summary');
  await expect(summary).toBeVisible();
  for (const [label, value] of Object.entries(expectedSummary)) {
    const metric = summary.locator('article').filter({ hasText: label });
    await expect(metric.locator('strong')).toHaveText(String(value));
  }
  await expect(page.getByRole('table', { name: 'Area quantity reconciliation' })).toContainText('Mismatch');
  await page.getByLabel('Variance approval reason').fill('Approved E2E source baseline variance');

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Commit import', exact: true }).click();
  await expect(page.locator('.project-registry-message')).toContainText('School registry committed. New source revision:');
  await expect(summary).not.toBeVisible();
}

test.describe('Staging project school registry import', () => {
  test.describe.configure({ retries: 0, mode: 'serial' });
  test.skip(!appEnabled, 'School import is tested only during the bounded APP_ENABLED=true window.');

  test('refreshes source membership while preserving operational school status', async ({ page }) => {
    test.setTimeout(150_000);
    test.skip(!adminEmail || !adminPassword, 'A Staging-only admin account is required.');
    test.skip(
      !process.env.SUPABASE_STAGING_SECRET_KEY && !process.env.SUPABASE_SERVICE_ROLE_KEY,
      'A Staging backend key is required for guarded setup and cleanup.',
    );

    const client = createStagingServiceClient(process.env);
    let workflowFailure;
    let cleanupFailure;
    let cleanupResult = { removedProjectIds: [], removedAuditLogCount: 0 };
    let projectId = 0;
    let projectName = '';

    try {
      const { data: project, error: projectError } = await client
        .from('projects')
        .select('id,project_code,name')
        .eq('project_code', STAGING_PROJECT_CODE)
        .single();
      if (projectError) throw new Error(`Unable to load isolated E2E project: ${projectError.message}`);
      projectId = Number(project?.id);
      projectName = String(project?.name || projectId);
      expect(Number.isInteger(projectId) && projectId > 0).toBe(true);
      expect(project?.project_code).toBe(STAGING_PROJECT_CODE);

      const initialWorkbook = await buildWorkbook([
        {
          schoolCode: 'SCH-E2E-1',
          schoolName: 'E2E School One',
          windowUnits: 1,
          splitUnits: 1,
          address: 'E2E initial address one',
        },
        {
          schoolCode: 'SCH-E2E-2',
          schoolName: 'E2E School Two',
          windowUnits: 1,
          splitUnits: 0,
          address: 'E2E initial address two',
        },
      ]);
      const refreshedWorkbook = await buildWorkbook([
        {
          schoolCode: 'SCH-E2E-1',
          schoolName: 'E2E School One Refreshed',
          windowUnits: 2,
          splitUnits: 1,
          address: 'E2E refreshed address one',
        },
      ]);

      await signInAsAdmin(page);
      await page.goto(`/admin/projects/${projectId}?section=schools`);
      await expect(page.getByRole('heading', { name: 'Project school registry' })).toBeVisible();

      await uploadAndCommit(page, 'e2e-school-import-initial.xlsx', initialWorkbook, {
        'Unique schools': 2,
        'Window units': 2,
        'Split units': 1,
        'Schools added': 2,
        Errors: 0,
      });

      const registry = page.getByRole('table', { name: 'Project school registry' });
      await expect(registry.locator('tbody tr')).toHaveCount(2);
      await expect(registry).toContainText('SCH-E2E-1');
      await expect(registry).toContainText('SCH-E2E-2');
      const registeredMetric = page.locator('.project-metric').filter({ hasText: 'Registered schools' });
      await expect(registeredMetric.locator('strong')).toHaveText('2');

      const { data: inactiveSite, error: inactiveError } = await client
        .from('project_sites')
        .update({ status: 'inactive' })
        .eq('project_id', projectId)
        .eq('site_code', 'SCH-E2E-1')
        .select('id,status')
        .single();
      if (inactiveError) throw new Error(`Unable to set operational status: ${inactiveError.message}`);
      expect(inactiveSite?.status).toBe('inactive');
      await page.getByLabel('Show inactive schools').check();
      await expect(registry.locator('tbody tr').filter({ hasText: 'SCH-E2E-1' })).toContainText('inactive');

      await uploadAndCommit(page, 'e2e-school-import-refresh.xlsx', refreshedWorkbook, {
        'Unique schools': 1,
        'Window units': 2,
        'Split units': 1,
        'Schools updated': 1,
        'Missing from new source': 1,
        Errors: 0,
      });

      const refreshedFirstRow = registry.locator('tbody tr').filter({ hasText: 'SCH-E2E-1' });
      const missingSecondRow = registry.locator('tbody tr').filter({ hasText: 'SCH-E2E-2' });
      await expect(refreshedFirstRow).toContainText('Present');
      await expect(refreshedFirstRow).toContainText('E2E School One Refreshed');
      await expect(missingSecondRow).toContainText('Missing from latest source');
      await expect(registeredMetric.locator('strong')).toHaveText('2');

      const { data: sites, error: sitesError } = await client
        .from('project_sites')
        .select('site_code,status,source_presence_status,source_revision')
        .eq('project_id', projectId)
        .in('site_code', ['SCH-E2E-1', 'SCH-E2E-2'])
        .order('site_code');
      if (sitesError) throw new Error(`Unable to verify imported schools: ${sitesError.message}`);
      expect(sites).toEqual([
        {
          site_code: 'SCH-E2E-1',
          status: 'inactive',
          source_presence_status: 'present',
          source_revision: 2,
        },
        {
          site_code: 'SCH-E2E-2',
          status: 'active',
          source_presence_status: 'missing_from_latest',
          source_revision: 2,
        },
      ]);
    } catch (error) {
      workflowFailure = error;
    } finally {
      try {
        cleanupResult = await cleanupStagingSchoolImportProjects(client);
        const { data: remaining, error: remainingError } = await client
          .from('projects')
          .select('id,project_code')
          .like('project_code', `${STAGING_PROJECT_CODE_PREFIX}%`);
        if (remainingError) throw remainingError;
        if (Array.isArray(remaining) && remaining.length) {
          throw new Error('Isolated school-import E2E projects remain after cleanup.');
        }
        const { data: remainingAuditRows, error: remainingAuditError } = await client
          .from('audit_logs')
          .select('id')
          .eq('event_type', 'project_school_import')
          .eq('target_type', 'project')
          .eq('target_id', String(projectId))
          .eq('target_label', projectName)
          .eq('action', 'project_school_import_committed');
        if (remainingAuditError) throw remainingAuditError;
        if (Array.isArray(remainingAuditRows) && remainingAuditRows.length) {
          throw new Error('Exact school-import E2E audit rows remain after cleanup.');
        }
      } catch (error) {
        cleanupFailure = error;
      }
    }

    if (cleanupFailure) throw cleanupFailure;
    if (workflowFailure) throw workflowFailure;
    expect(cleanupResult.removedProjectIds).toContain(projectId);
    expect(cleanupResult.removedAuditLogCount).toBe(2);
  });

  test('dedicated Eastern registry preview blocks Jazan and unknown cities while exposing city-derived totals', async ({ page }) => {
    expect(geographyFixtureEnabled, 'The guarded release workflow must provision geography fixtures before enabling this journey.').toBe(true);
    test.skip(!adminEmail || !adminPassword, 'A Staging-only admin account is required.');
    await signInAsAdmin(page);
    const projects = await page.request.get('/api/projects');
    const projectBody = await projects.json();
    const project = (projectBody.projects || []).find((item) => String(item.projectCode || item.project_code) === easternGeographyProjectCode);
    expect(project, `Dedicated Eastern fixture ${easternGeographyProjectCode} is required; do not select the first project.`).toBeTruthy();
    const projectId = Number(project.id);
    const geographyResponse = await page.request.get(`/api/projects/${projectId}/geography`);
    expect(geographyResponse.status()).toBe(200);
    const geography = await geographyResponse.json();
    expect(geography.cityBreakdown).toEqual(expect.arrayContaining([
      expect.objectContaining({ cityCode: 'dammam', educationOffice: 'شرق الدمام', uniqueSchoolCount: 1, windowDeviceCount: 2, splitDeviceCount: 1 }),
      expect.objectContaining({ cityCode: 'dammam', educationOffice: 'غرب الدمام', uniqueSchoolCount: 1, windowDeviceCount: 0, splitDeviceCount: 3 }),
    ]));
    expect(geography.registrySummary).toEqual({
      uniqueSchoolCount: 2,
      windowSchoolCount: 1,
      windowDeviceCount: 2,
      splitSchoolCount: 2,
      splitDeviceCount: 4,
    });
    await page.goto(`/admin/projects/${projectId}?section=schools`);
    const workbook = await writeExcelFile([
      ['school_code', 'school_name', 'area_code', 'city_code', 'city_name', 'education_office', 'window_units', 'split_units'],
      ['E2E-EAST-OK', 'E2E Eastern school', 'EST', 'dammam', 'الدمام', 'شرق الدمام', 1, 1],
      ['E2E-EAST-JAZAN', 'E2E Jazan blocker', 'EST', '', '', 'الجنوبية / جازان', 1, 0],
      ['E2E-EAST-UNKNOWN', 'E2E unknown blocker', 'EST', '', '', 'العديد', 1, 0],
    ]).toBuffer();
    const disclosure = page.locator('details.project-import-disclosure');
    await disclosure.locator('summary').click();
    await expect(disclosure).toHaveAttribute('open', '');
    await disclosure.locator('input[type="file"][accept*=".xlsx"]').setInputFiles({
      name: 'e2e-eastern-preview.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: workbook,
    });
    const summary = disclosure.locator('.project-import-summary');
    await expect(summary).toBeVisible();
    await expect(summary.locator('article').filter({ hasText: 'Errors' }).locator('strong')).toHaveText('2');
    await expect(page.getByText(/city_outside_project_scope|unknown_city|خارج نطاق المشروع|مدينة غير معروفة/i)).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Commit import', exact: true })).toBeDisabled();
  });
});
