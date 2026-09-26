// @ts-check
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import {
  STAGING_COMMAND_CENTER_PROJECT_CODE,
  STAGING_COMMAND_CENTER_PROJECT_CODE_PREFIX,
  buildStagingAuthPassword,
  cleanupStagingCommandCenterProjects,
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

async function buildWorkbook({ refreshed = false } = {}) {
  const suffix = refreshed ? ' Refreshed' : '';
  return writeExcelFile([
    ['school_code', 'school_name', 'area_code', 'city_code', 'window_units', 'split_units', 'address'],
    ['CMD-RYD-1', `Command Riyadh One${suffix}`, 'E2E-CMD-RYD', 'riyadh', 7, 4, `Riyadh address one${suffix}`],
    ['CMD-RYD-2', `Command Riyadh Two${suffix}`, 'E2E-CMD-RYD', 'riyadh', 7, 4, `Riyadh address two${suffix}`],
    ['CMD-JED-1', `Command Jeddah One${suffix}`, 'E2E-CMD-JED', 'jeddah', 7, 4, `Jeddah address${suffix}`],
  ]).toBuffer();
}

test('local command-center workbook binds every area row to its canonical city', async () => {
  const workbook = await readExcelFile(await buildWorkbook());
  expect(workbook[0]?.data).toEqual([
    ['school_code', 'school_name', 'area_code', 'city_code', 'window_units', 'split_units', 'address'],
    ['CMD-RYD-1', 'Command Riyadh One', 'E2E-CMD-RYD', 'riyadh', 7, 4, 'Riyadh address one'],
    ['CMD-RYD-2', 'Command Riyadh Two', 'E2E-CMD-RYD', 'riyadh', 7, 4, 'Riyadh address two'],
    ['CMD-JED-1', 'Command Jeddah One', 'E2E-CMD-JED', 'jeddah', 7, 4, 'Jeddah address'],
  ]);
});

test('local command-center workbook parses against the owned fixture cities', async () => {
  const workbook = await buildWorkbook();
  const result = await parseProjectSiteWorkbook({
    arrayBuffer: workbook.buffer.slice(workbook.byteOffset, workbook.byteOffset + workbook.byteLength),
    areas: [
      { id: 601, code: 'E2E-CMD-RYD', name: 'E2E Command Riyadh' },
      { id: 602, code: 'E2E-CMD-JED', name: 'E2E Command Jeddah' },
    ],
    projectCities: [
      { id: 701, projectAreaId: 601, cityCode: 'riyadh', cityName: 'Riyadh', status: 'active' },
      { id: 702, projectAreaId: 602, cityCode: 'jeddah', cityName: 'Jeddah', status: 'active' },
    ],
    existingSites: [],
  });
  expect(result.issues).toEqual([]);
  expect(result.rows.map((row) => [row.projectAreaId, row.projectAreaCityId, row.cityCode])).toEqual([
    [601, 701, 'riyadh'], [601, 701, 'riyadh'], [602, 702, 'jeddah'],
  ]);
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

async function uploadAndCommit(page, fileName, buffer) {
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
  await expect(disclosure.locator('.project-import-summary')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Area quantity reconciliation' })).toContainText('Mismatch');
  await page.getByLabel('Variance approval reason').fill('Approved E2E source baseline variance');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Commit import', exact: true }).click();
  await expect(page.locator('.project-registry-message')).toContainText('School registry committed. New source revision:');
}

test.describe('Staging project planning command center', () => {
  test.describe.configure({ retries: 0, mode: 'serial' });
  test.skip(!appEnabled, 'Project planning is tested only during the bounded APP_ENABLED=true window.');

  test('proposes, approves, supersedes, and detects a stale school source', async ({ page }) => {
    test.setTimeout(180_000);
    test.skip(!adminEmail || !adminPassword, 'A Staging-only admin account is required.');
    test.skip(
      !process.env.SUPABASE_STAGING_SECRET_KEY && !process.env.SUPABASE_SERVICE_ROLE_KEY,
      'A Staging backend key is required for guarded setup and cleanup.',
    );

    const client = createStagingServiceClient(process.env);
    let workflowFailure;
    let cleanupFailure;
    let projectId = 0;

    try {
      const { data: project, error: projectError } = await client
        .from('projects')
        .select('id,project_code,name')
        .eq('project_code', STAGING_COMMAND_CENTER_PROJECT_CODE)
        .single();
      if (projectError) throw new Error(`Unable to load isolated command-center project: ${projectError.message}`);
      projectId = Number(project?.id);
      expect(Number.isInteger(projectId) && projectId > 0).toBe(true);
      expect(project?.project_code).toBe(STAGING_COMMAND_CENTER_PROJECT_CODE);

      await signInAsAdmin(page);
      await page.goto(`/admin/projects/${projectId}?section=schools`);
      await expect(page.getByRole('heading', { name: 'Project school registry' })).toBeVisible();
      await uploadAndCommit(page, 'e2e-command-source-v1.xlsx', await buildWorkbook());

      await page.goto(`/admin/projects/${projectId}?section=planning`);
      await expect(page.getByRole('heading', { name: 'Planning assumptions and versions' })).toBeVisible();
      await expect(page.getByText('7 window units / team / day')).toBeVisible();
      await expect(page.getByText('4 split units / team / day')).toBeVisible();
      await expect(page.getByText('Opportunity: 8 window, 5 split')).toBeVisible();
      await page.getByLabel('Available teams').fill('3');
      await page.getByRole('button', { name: 'Save assumptions' }).click();
      await expect(page.locator('.project-planning-message')).toContainText('Planning assumptions saved.');

      await page.getByRole('button', { name: 'Generate proposal' }).click();
      await expect(page.getByRole('heading', { name: 'Latest proposed plan' })).toBeVisible();
      await page.getByRole('button', { name: 'Approve plan' }).click();
      await expect(page.locator('.project-planning-message')).toContainText('Plan approved.');

      await page.getByRole('button', { name: 'Generate proposal' }).click();
      await expect(page.getByRole('button', { name: 'Approve plan' })).toBeEnabled();
      await page.getByRole('button', { name: 'Approve plan' }).click();
      await expect(page.locator('.project-planning-message')).toContainText('Plan approved.');

      const { data: versions, error: versionsError } = await client
        .from('project_plan_versions')
        .select('version_number,status,source_revision')
        .eq('project_id', projectId)
        .order('version_number');
      if (versionsError) throw new Error(`Unable to verify plan versions: ${versionsError.message}`);
      expect(versions).toHaveLength(2);
      expect(versions.filter((version) => version.status === 'approved')).toHaveLength(1);
      expect(versions.filter((version) => version.status === 'superseded')).toHaveLength(1);

      await page.goto(`/admin/projects/${projectId}?section=schools`);
      await uploadAndCommit(page, 'e2e-command-source-v2.xlsx', await buildWorkbook({ refreshed: true }));

      await page.goto(`/admin/projects/${projectId}?section=command`);
      await expect(page.getByText(/School registry revision 2 is newer than approved plan revision 1/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Generate updated plan' })).toBeVisible();
      await expect(page.getByText('Execution progress appears only after real execution records exist.')).toBeVisible();
      await expect(page.getByText(/% complete/i)).toHaveCount(0);
    } catch (error) {
      workflowFailure = error;
    } finally {
      try {
        const cleanup = await cleanupStagingCommandCenterProjects(client);
        expect(cleanup.removedProjectIds).toContain(projectId);
        const { data: remaining, error: remainingError } = await client
          .from('projects')
          .select('id,project_code')
          .like('project_code', `${STAGING_COMMAND_CENTER_PROJECT_CODE_PREFIX}%`);
        if (remainingError) throw remainingError;
        expect(remaining).toEqual([]);
      } catch (error) {
        cleanupFailure = error;
      }
    }

    if (cleanupFailure) throw cleanupFailure;
    if (workflowFailure) throw workflowFailure;
  });
});
