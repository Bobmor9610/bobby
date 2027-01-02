// @ts-check
// Work projects (PRs #208/#209, WORK_PROJECTS_HTTP_ENABLED="true" in [env.staging.vars]) and the accountant dashboard
// (PR #206) on Staging. Runs only inside the gate's APP_ENABLED=true window, as the seeded [E2E] accountant and
// operations manager. Each run makes its own «[E2E]» project, so runs never collide. work_* tables have no delete grant:
// afterAll cancels this run's project, and any active «[E2E] مشروع ميداني» left by an earlier run, with a reason.
// Plan 2 (readiness, deliveries, teams, settings) runs on the manually added site, which no later test reads; the
// technician-manager readiness write also needs the seeded [E2E] technician manager (helper role `technician`).
// Plan 3 (planning board) reactivates that team and plans the same manual site; the project cancel withdraws the plan.
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { expect, installStagingEdgeWindow, test } from './staging-test.js';
import { api, expectOk, hasCredentials, signInAs } from './aw-v2-e2e-helpers.js';
import { readSingleSheetRows } from '../edge-api/src/services/projectSiteImportParser.js';
import { previewWorkSiteImport } from '../edge-api/src/services/workSiteImport.js';

const requireFromRoot = createRequire(new URL('../package.json', import.meta.url));
const writeExcelFile = requireFromRoot('write-excel-file/node');

test.use({ trace: 'off', video: 'off' });

const STAGING_ORIGIN = 'https://staging.trkeebpro.app';
const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const skipReason = (...roles) => {
  if (!appEnabled) return 'Staging is locked (E2E_APP_ENABLED is not "true"); work projects run only in an open gate window.';
  if (!hasCredentials(...roles)) return `Staging E2E credentials are missing for: ${roles.join(', ')}.`;
  return '';
};

const RUN = `${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
const NAME_PREFIX = '[E2E] مشروع ميداني';
const PROJECT_NAME = `${NAME_PREFIX} ${RUN}`;
const AREA = `[E2E] منطقة ${RUN}`;
const MANUAL_SITE = `[E2E] موقع يدوي ${RUN}`;
const IMPORTED = [1, 2, 3].map((n) => ({ code: `E2E-10${n}`, name: `[E2E] مدرسة ${n} ${RUN}` }));
const BASE = '/operations-manager/work-projects';
// technicians.name and zone of the seeded manager (scripts/seed-staging-e2e.mjs).
const E2E_MANAGER = Object.freeze({ name: '[E2E] Staging Technician Manager', zone: 'E2E-STAGING' });

// The local-export header set (LOCAL_EXPORT_HEADERS in edge-api/src/services/workSiteImport.js), so the preview
// reports format local_export. No coordinates: distance duplicates cannot appear.
const LOCAL_EXPORT_HEADERS = ['school_code', 'school_name', 'area_name', 'window_units', 'split_units',
  'address', 'latitude', 'longitude', 'contact_name', 'contact_phone', 'notes'];
const IMPORT_QTY = [{ window: 1, split: 2 }, { window: 0, split: 1 }, { window: 2, split: 0 }];

function buildWorkbook(area = AREA) {
  return writeExcelFile([
    LOCAL_EXPORT_HEADERS,
    ...IMPORTED.map((site, index) => [site.code, site.name, area, IMPORT_QTY[index].window, IMPORT_QTY[index].split,
      `[E2E] عنوان ${index + 1}`, '', '', '', '', '[E2E] ملف تجريبي']),
  ]).toBuffer();
}

const riyadhDate = (offsetDays = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(Date.now() + offsetDays * 86_400_000));
const START_DATE = riyadhDate();
const TARGET_DATE = riyadhDate(30);
const rid = (tag) => `e2e-${tag}-${randomUUID()}`;

// Runs in every gate window and locally; no network. Catches header drift between this file and the import.
test('local work-site workbook previews 3 valid local_export rows', async () => {
  const buffer = await buildWorkbook('Local area');
  const sheet = readSingleSheetRows(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
  const preview = previewWorkSiteImport({ ...sheet, areas: [{ id: 7, name: 'Local area' }], equipmentCodes: ['split', 'window'], existingSites: [] });
  expect(preview.format).toBe('local_export');
  expect(preview.totals).toMatchObject({ rows: 3, valid: 3, withErrors: 0, duplicates: 0, units: { split: 3, window: 3 } });
  expect(preview.rows.map((row) => row.site?.siteCode)).toEqual(IMPORTED.map((site) => site.code));
});

test.describe('Accountant dashboard on Staging', () => {
  test.describe.configure({ mode: 'serial', retries: 0 });
  const reason = skipReason('accountant');
  test.skip(Boolean(reason), reason);

  test('the /accountant home page shows the dashboard without an error banner', async ({ page }) => {
    test.setTimeout(90_000);
    await signInAs(page, 'accountant');
    await page.goto('/accountant');
    await expect(page.getByRole('heading', { level: 1, name: 'المحاسبة' })).toBeVisible();
    const dashboard = page.locator('[data-screen="accountant-dashboard"]');
    await expect(dashboard).toBeVisible();
    // The earlier-queue tile is always rendered with tone «info»; the other tiles depend on the Staging switches.
    await expect(dashboard.locator('[data-tile="legacy-aw"]')).toBeVisible();
    await expect(dashboard.getByRole('heading', { name: 'الأعمال الإضافية (الطابور السابق)' })).toBeVisible();
    await expect(dashboard.locator('[data-tile]')).toHaveCount(10);
    await expect(dashboard.locator('[data-tone="loading"]'), 'every tile finishes reading').toHaveCount(0, { timeout: 45_000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
    // A tile whose own read failed says «تعذّرت القراءة». Reported, not failed: a Staging switch or fixture can cause it.
    const unknown = await dashboard.locator('[data-tone="unknown"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-tile')));
    if (unknown.length) {
      test.info().annotations.push({ type: 'dashboard-unread-tiles', description: unknown.join(', ') });
      console.log(`[E2E] accountant dashboard tiles that could not be read: ${unknown.join(', ')}`);
    }
  });
});

test.describe('Work projects on Staging (operations manager)', () => {
  test.describe.configure({ mode: 'serial', retries: 0 });
  const reason = skipReason('operationsManager');
  test.skip(Boolean(reason), reason);

  let disabledReason = '';
  let projectId = 0;
  const skipUnlessReady = () => {
    test.skip(Boolean(disabledReason), disabledReason);
    test.skip(!projectId, 'No [E2E] work project from the earlier test.');
  };

  const sitesOf = async (page) => (await expectOk(await api(page, 'GET', `/work-projects/${projectId}/sites`))).sites || [];

  async function openSites(page) {
    await page.goto(`${BASE}/${projectId}/sites`);
    await expect(page.getByRole('heading', { level: 2, name: 'المواقع', exact: true })).toBeVisible();
    const table = page.getByRole('table');
    await expect(table).toBeVisible();
    return table;
  }

  const manualSiteOf = async (page) => {
    const site = (await sitesOf(page)).find((s) => s.name === MANUAL_SITE);
    expect(site, 'manually added site from the earlier test').toBeTruthy();
    return site;
  };

  test.afterAll(async ({ browser }) => {
    if (disabledReason) return;
    const context = await browser.newContext({ baseURL: STAGING_ORIGIN });
    try {
      await installStagingEdgeWindow(context);
      const page = await context.newPage();
      await signInAs(page, 'operationsManager');
      const list = await api(page, 'GET', '/work-projects');
      if (list.status !== 200) throw new Error(`[E2E] cleanup could not list work projects: ${list.status}`);
      const leftovers = (list.body.projects || []).filter((p) => p.status === 'active'
        && (Number(p.id) === projectId || String(p.name || '').startsWith(NAME_PREFIX)));
      for (const project of leftovers) {
        const cancelled = await api(page, 'POST', `/work-projects/${project.id}/cancel`,
          { reason: `[E2E] تنظيف بعد التشغيل ${RUN}`, clientRequestId: rid('cleanup') });
        if (cancelled.status !== 200) throw new Error(`[E2E] cleanup could not cancel work project ${project.id}: ${cancelled.status} ${JSON.stringify(cancelled.body).slice(0, 200)}`);
        console.log(`[E2E] cancelled work project ${project.id} (${project.name})`);
      }
    } finally {
      await context.close();
    }
  });

  test('nav shows «المشاريع الميدانية» and a project is created through the form', async ({ page }) => {
    test.setTimeout(120_000);
    await signInAs(page, 'operationsManager');
    const status = await api(page, 'GET', '/work-projects/status');
    if (status.status !== 200 || status.body?.enabled !== true) {
      disabledReason = `Work projects are not enabled on the deployed Staging Worker (GET /api/work-projects/status: ${status.status} ${JSON.stringify(status.body).slice(0, 120)}).`;
      console.log(`[E2E] SKIP work projects: ${disabledReason}`);
      test.info().annotations.push({ type: 'skipped-disabled', description: disabledReason });
    }
    test.skip(Boolean(disabledReason), disabledReason);

    const navItem = page.getByRole('link', { name: 'المشاريع الميدانية', exact: true }).first();
    await expect(navItem).toBeVisible({ timeout: 20_000 });
    await navItem.click();
    await expect(page).toHaveURL(new RegExp(`${BASE}/?$`));
    await expect(page.getByRole('heading', { level: 1, name: 'المشاريع الميدانية' })).toBeVisible();

    await page.getByRole('link', { name: 'مشروع جديد', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'مشروع جديد' })).toBeVisible();
    await page.getByLabel('اسم المشروع').fill(PROJECT_NAME);
    await page.getByLabel('تاريخ البداية').fill(START_DATE);
    await page.getByLabel('تاريخ الهدف').fill(TARGET_DATE);
    await page.getByLabel('المناطق (منطقة في كل سطر)').fill(AREA);
    await page.getByRole('button', { name: 'إنشاء المشروع' }).click();

    await page.waitForURL(new RegExp(`${BASE}/(\\d+)$`), { timeout: 20_000 });
    projectId = Number(new URL(page.url()).pathname.split('/').pop());
    expect(projectId).toBeGreaterThan(0);
    await expect(page.getByRole('heading', { level: 1, name: PROJECT_NAME })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);

    const read = await expectOk(await api(page, 'GET', `/work-projects/${projectId}`));
    expect(read.project).toMatchObject({ name: PROJECT_NAME, status: 'active', startDate: START_DATE, targetDate: TARGET_DATE });
    expect(read.areas.map((area) => area.name)).toEqual([AREA]);
    expect(read.equipmentTypes.map((type) => type.code).sort()).toEqual(['split', 'window']);
  });

  test('a site is added through «إضافة موقع» with a split quantity', async ({ page }) => {
    test.setTimeout(120_000);
    skipUnlessReady();
    await signInAs(page, 'operationsManager');
    const table = await openSites(page);
    await page.getByRole('button', { name: 'إضافة موقع', exact: true }).click();
    const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'إضافة موقع' }) });
    await expect(form).toBeVisible();
    await form.getByLabel('المنطقة').selectOption({ label: AREA });
    await form.getByLabel('اسم الموقع').fill(MANUAL_SITE);
    await form.getByLabel('سبليت').fill('3');
    await form.getByRole('button', { name: 'حفظ', exact: true }).click();
    await expect(form).toHaveCount(0, { timeout: 20_000 });

    const row = table.getByRole('row').filter({ hasText: MANUAL_SITE });
    await expect(row).toBeVisible();
    await expect(row).toContainText('جديد');
    const [site] = await sitesOf(page);
    expect(site).toMatchObject({ name: MANUAL_SITE, lifecycle: 'open', siteType: 'school' });
    expect(site.lines).toEqual([expect.objectContaining({ code: 'split', plannedQty: 3 })]);
  });

  test('a 3-row workbook is previewed without errors and committed through «رفع ملف»', async ({ page }) => {
    test.setTimeout(150_000);
    skipUnlessReady();
    await signInAs(page, 'operationsManager');
    const table = await openSites(page);
    await page.getByRole('button', { name: 'رفع ملف', exact: true }).click();
    const panel = page.locator('section.work-import').filter({ has: page.getByRole('heading', { name: 'رفع ملف المواقع' }) });
    await expect(panel).toBeVisible();
    await panel.getByLabel('اختر الملف').setInputFiles({
      name: `e2e-work-sites-${RUN}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await buildWorkbook(),
    });

    await expect(panel.getByText('الصفوف 3 · الصالحة 3 · فيها أخطاء 0 · مكررة محتملة 0', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(panel.locator('tbody tr')).toHaveCount(3);
    await expect(panel.locator('.work-issue-error')).toHaveCount(0);
    for (const site of IMPORTED) await expect(panel.locator('tbody')).toContainText(site.name);
    await expect(panel.getByRole('checkbox', { name: 'تحديد كل الصفوف الصالحة' })).toBeChecked();

    await panel.getByRole('button', { name: 'إضافة المواقع المحددة (3)', exact: true }).click();
    await expect(panel.getByText('أضيف 3 موقعاً', { exact: true })).toBeVisible({ timeout: 30_000 });
    await panel.getByRole('button', { name: 'تم', exact: true }).click();
    await expect(panel).toHaveCount(0);

    await expect(table.locator('tbody tr')).toHaveCount(4, { timeout: 20_000 });
    for (const site of IMPORTED) await expect(table.getByRole('row').filter({ hasText: site.name })).toContainText(site.code);
    const sites = await sitesOf(page);
    expect(sites).toHaveLength(4);
    expect(sites.filter((site) => IMPORTED.some((i) => i.code === site.siteCode))).toHaveLength(3);
  });

  test('a site quantity is changed with a reason through the edit form', async ({ page }) => {
    test.setTimeout(120_000);
    skipUnlessReady();
    await signInAs(page, 'operationsManager');
    const table = await openSites(page);
    await table.getByRole('link', { name: IMPORTED[0].name, exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: new RegExp(IMPORTED[0].name.replace(/[[\]]/g, '\\$&')) })).toBeVisible();

    await page.getByRole('button', { name: 'تعديل', exact: true }).click();
    const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'تعديل موقع' }) });
    await expect(form).toBeVisible();
    await expect(form.getByLabel('سبليت')).toHaveValue(String(IMPORT_QTY[0].split));
    await form.getByLabel('سبليت').fill('5');
    await form.getByRole('button', { name: 'حفظ', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'سبب تغيير الكمية' });
    await expect(dialog).toBeVisible();
    const lineReason = `[E2E] زيادة الكمية ${RUN}`;
    await dialog.getByRole('textbox').fill(lineReason);
    await dialog.getByRole('button', { name: 'تأكيد', exact: true }).click();
    await expect(form).toHaveCount(0, { timeout: 20_000 });

    const splitRow = page.getByRole('row').filter({ hasText: 'سبليت' });
    await expect(splitRow.getByRole('cell').nth(1)).toHaveText('5');
    const event = page.getByRole('listitem').filter({ hasText: 'تغيير الكمية' }).first();
    await expect(event).toContainText(`سبليت: ${IMPORT_QTY[0].split} ← 5`);
    await expect(event).toContainText(lineReason);
  });

  test('readiness «الدخول مؤكد» is set on the site page, and a delivery marked «تم التوريد» fills «المورَّد»', async ({ page }) => {
    test.setTimeout(150_000);
    skipUnlessReady();
    await signInAs(page, 'operationsManager');
    const site = await manualSiteOf(page);
    const qty = site.lines.find((line) => line.code === 'split').plannedQty;
    await page.goto(`${BASE}/${projectId}/sites/${site.id}`);

    const readiness = page.locator('section.work-readiness');
    const access = readiness.getByRole('listitem').filter({ hasText: 'الدخول مؤكد' });
    await expect(access.locator('.work-pill')).toHaveText('لم يُفحص');
    await access.getByRole('group', { name: 'الدخول مؤكد' }).getByRole('button', { name: 'متحقق', exact: true }).click();
    await expect(access.locator('.work-pill')).toHaveText('متحقق', { timeout: 20_000 });
    await expect(access.getByRole('button', { name: 'متحقق', exact: true })).toHaveAttribute('aria-pressed', 'true');

    const splitRow = page.locator('section.work-site-lines').getByRole('row').filter({ hasText: 'سبليت' });
    await expect(splitRow.getByRole('cell').nth(2)).toHaveText('0');
    const deliveries = page.locator('section.work-deliveries');
    await deliveries.getByRole('button', { name: 'إضافة توريد', exact: true }).click();
    const form = deliveries.locator('form');
    await form.getByLabel('النوع').selectOption({ label: 'سبليت' });
    await form.getByLabel('الكمية', { exact: true }).fill(String(qty));
    await form.getByRole('button', { name: 'حفظ', exact: true }).click();
    await expect(form).toHaveCount(0, { timeout: 20_000 });

    const row = deliveries.locator('tbody tr');
    await expect(row).toHaveCount(1);
    await expect(row.locator('.work-pill')).toHaveText('مجدول');
    await row.locator('summary').click();
    await row.getByRole('button', { name: `تم التوريد: سبليت ${qty}`, exact: true }).click();
    await expect(row.locator('.work-pill')).toHaveText('تم التوريد', { timeout: 20_000 });
    await expect(splitRow.getByRole('cell').nth(2)).toHaveText(String(qty));
    // Derived from the delivery, never typed.
    await expect(readiness.getByRole('listitem').filter({ hasText: 'التوريد كامل' }).locator('.work-pill')).toHaveText('متحقق');

    const detail = await expectOk(await api(page, 'GET', `/work-sites/${site.id}`));
    expect(detail.deliveries).toEqual([expect.objectContaining({ code: 'split', qty, receivedQty: qty, status: 'delivered' })]);
    expect(detail.deliveries[0].deliveredAt).toBeTruthy();
    expect(detail.lines.find((line) => line.code === 'split')).toMatchObject({ deliveredQty: qty });
  });

  test('a team gets split capacity «5 (مخصص)»; its technician manager writes readiness only while the team is active', async ({ page }) => {
    test.setTimeout(240_000);
    skipUnlessReady();
    await signInAs(page, 'operationsManager');
    const site = await manualSiteOf(page);
    const { managers = [] } = await expectOk(await api(page, 'GET', `/work-projects/${projectId}/team-candidates`));
    const named = managers.filter((m) => m.name === E2E_MANAGER.name);
    const manager = named.find((m) => m.zone === E2E_MANAGER.zone) || named[0];
    if (!manager) {
      const why = `team-candidates has no manager named «${E2E_MANAGER.name}»; team and technician-manager steps not run.`;
      console.log(`[E2E] SKIP ${why}`);
      test.info().annotations.push({ type: 'skipped-no-manager', description: why });
    }
    test.skip(!manager, 'No [E2E] technician manager among the team candidates.');

    await page.goto(`${BASE}/${projectId}/teams`);
    await expect(page.getByRole('heading', { level: 2, name: 'الفرق', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'إضافة فريق', exact: true }).click();
    const add = page.locator('form').filter({ has: page.locator('select[name="managerTechnicianId"]') });
    await add.locator('select[name="managerTechnicianId"]').selectOption(String(manager.technicianId));
    await add.getByRole('button', { name: 'إضافة', exact: true }).click();
    await expect(add).toHaveCount(0, { timeout: 20_000 });

    const card = page.locator('section.work-team')
      .filter({ has: page.getByRole('heading', { level: 3, name: `فريق ${E2E_MANAGER.name}` }) });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'تعديل السعة', exact: true }).click();
    const capacity = card.locator('form.work-capacity-form');
    await capacity.getByLabel('سبليت').fill('5');
    await capacity.getByRole('button', { name: 'حفظ', exact: true }).click();
    await expect(capacity).toHaveCount(0, { timeout: 20_000 });
    await expect(card.locator('.work-capacities > div').filter({ hasText: 'سبليت' }).locator('dd')).toHaveText('5 (مخصص)');

    const canWrite = hasCredentials('technician');
    if (!canWrite) console.log('[E2E] SKIP technician-manager readiness writes: credentials are missing.');
    const write = (state) => api(page, 'POST', `/work-projects/${projectId}/readiness`,
      { siteIds: [site.id], conditions: { location_understood: state }, note: `[E2E] ${RUN}`, clientRequestId: rid('tm') });
    if (canWrite) {
      await signInAs(page, 'technician');
      const allowed = await expectOk(await write('ok'));
      expect(allowed.sites[0]).toMatchObject({ id: site.id, ready: expect.any(Boolean), blocked: expect.any(Boolean) });
      await signInAs(page, 'operationsManager');
      const { readiness } = await expectOk(await api(page, 'GET', `/work-sites/${site.id}`));
      expect(readiness.conditions.find((c) => c.key === 'location_understood')).toMatchObject({ state: 'ok' });
      await page.goto(`${BASE}/${projectId}/teams`);
    }

    await card.getByRole('button', { name: 'تعطيل', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: `تعطيل فريق ${E2E_MANAGER.name}` });
    await dialog.getByLabel('السبب').fill(`[E2E] تعطيل تجريبي ${RUN}`);
    await dialog.getByRole('button', { name: 'تأكيد', exact: true }).click();
    await expect(card.getByText('غير نشط', { exact: true })).toBeVisible({ timeout: 20_000 });

    if (canWrite) {
      await signInAs(page, 'technician');
      const refused = await write('missing');
      expect(refused.status, JSON.stringify(refused.body)).toBe(403);
      expect(refused.body.code).toBe('WORK_ACTOR_INVALID');
    }
  });

  test('the planning board: a site is planned and approved, the manager is notified, then the item is moved and withdrawn', async ({ page }) => {
    test.setTimeout(240_000);
    skipUnlessReady();
    await signInAs(page, 'operationsManager');
    const readTeam = async () => {
      const { teams = [] } = await expectOk(await api(page, 'GET', `/work-projects/${projectId}/teams`));
      return teams.find((entry) => entry.managerName === E2E_MANAGER.name);
    };
    let team = await readTeam();
    if (!team) {
      const why = `the project has no team of «${E2E_MANAGER.name}»; planning board steps not run.`;
      console.log(`[E2E] SKIP ${why}`);
      test.info().annotations.push({ type: 'skipped-no-team', description: why });
    }
    test.skip(!team, 'No [E2E] team from the earlier test.');
    // The teams test leaves its team inactive, and only an active team can be planned.
    if (!team.active) {
      await expectOk(await api(page, 'POST', `/work-teams/${team.id}/active`,
        { expectedVersion: team.version, active: true, clientRequestId: rid('team-on') }));
    }

    const site = await manualSiteOf(page);
    const qty = site.lines.find((line) => line.code === 'split').plannedQty;
    const readPlan = async () => expectOk(await api(page, 'GET', `/work-projects/${projectId}/plan`));
    const itemsOn = (plan, date) => plan.teams.find((entry) => entry.id === team.id)?.days[date]?.items || [];
    const { today, days: [, tomorrow, dayAfter] } = await readPlan();

    await page.goto(`${BASE}/${projectId}`);
    await page.getByRole('link', { name: 'لوحة التخطيط', exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'لوحة التخطيط', exact: true })).toBeVisible();
    await page.getByRole('button', { name: `تخطيط… ${MANUAL_SITE}`, exact: true }).click();
    const planDialog = page.getByRole('dialog', { name: `تخطيط: ${MANUAL_SITE}` });
    await planDialog.locator('select[name="teamId"]').selectOption(String(team.id));
    await planDialog.locator('select[name="workDate"]').selectOption(tomorrow);
    await planDialog.locator('input[name="qty-split"]').fill(String(qty));
    await planDialog.getByRole('button', { name: 'حفظ', exact: true }).click();
    await expect(planDialog).toHaveCount(0, { timeout: 20_000 });

    const cell = page.locator(`td[data-team="${team.id}"][data-date="${tomorrow}"]`);
    const draft = cell.locator('.work-plan-item--draft');
    await expect(draft).toContainText(MANUAL_SITE);
    await expect(draft).toHaveCSS('border-top-style', 'dashed');

    await page.getByRole('button', { name: 'اعتماد الخطة (1 مسودة)', exact: true }).click();
    await page.getByRole('dialog', { name: 'اعتماد الخطة' }).getByRole('button', { name: 'تأكيد', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'اعتُمدت 1 مهمة' })).toBeVisible({ timeout: 20_000 });
    await expect(cell.locator('.work-plan-item--approved')).toContainText(MANUAL_SITE);

    const table = await openSites(page);
    await expect(table.getByRole('row').filter({ hasText: MANUAL_SITE }).getByText('مخطط', { exact: true })).toBeVisible();
    expect(await manualSiteOf(page)).toMatchObject({ status: 'planned', plan: { approvedFuture: 1, nextDate: tomorrow } });

    if (hasCredentials('technician')) {
      await signInAs(page, 'technician');
      const { notifications } = await expectOk(await api(page, 'GET', '/notifications'));
      expect(notifications).toContainEqual(expect.objectContaining({
        title: 'خطة عمل جديدة', body: expect.stringContaining(PROJECT_NAME),
      }));
      await signInAs(page, 'operationsManager');
    } else {
      console.log('[E2E] SKIP technician-manager plan notification: credentials are missing.');
    }

    const [approved] = itemsOn(await readPlan(), tomorrow);
    expect(approved).toMatchObject({ siteId: site.id, status: 'approved', qty });
    const moved = await expectOk(await api(page, 'POST', `/work-plan-items/${approved.id}/move`, {
      expectedVersion: approved.version, changes: { workDate: dayAfter }, reason: `[E2E] نقل تجريبي ${RUN}`,
      clientRequestId: rid('move'),
    }));
    expect(moved.withdrawn).toMatchObject({ id: approved.id, status: 'withdrawn' });
    expect(moved.item).toMatchObject({ status: 'approved', workDate: dayAfter, replacesItemId: approved.id });
    const afterMove = await readPlan();
    expect(itemsOn(afterMove, tomorrow)).toEqual([]);
    expect(itemsOn(afterMove, dayAfter).map((item) => item.id)).toEqual([moved.item.id]);

    team = await readTeam();
    const refused = await api(page, 'POST', `/work-teams/${team.id}/active`, {
      expectedVersion: team.version, active: false, reason: `[E2E] تعطيل تجريبي ${RUN}`, clientRequestId: rid('team-off'),
    });
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body.code).toBe('WORK_TEAM_HAS_PLAN');

    const withdrawn = await expectOk(await api(page, 'POST', `/work-plan-items/${moved.item.id}/withdraw`,
      { expectedVersion: moved.item.version, reason: `[E2E] سحب تجريبي ${RUN}`, clientRequestId: rid('withdraw') }));
    expect(withdrawn.item).toMatchObject({ id: moved.item.id, status: 'withdrawn' });

    // A replay would return the stored receipt without a forecast, so only `items` is asserted.
    const suggested = await expectOk(await api(page, 'POST', `/work-projects/${projectId}/plan/suggest`,
      { fromDate: today, days: 3, clientRequestId: rid('suggest') }));
    expect(Array.isArray(suggested.items), JSON.stringify(suggested).slice(0, 400)).toBe(true);
  });

  test('API: project settings with a stale expectedVersion are refused with 409 WORK_REQUEST_CONFLICT', async ({ page }) => {
    test.setTimeout(90_000);
    skipUnlessReady();
    await signInAs(page, 'operationsManager');
    const { project } = await expectOk(await api(page, 'GET', `/work-projects/${projectId}`));
    // The same mandatory set: the version goes up and nothing else changes.
    const save = () => api(page, 'PATCH', `/work-projects/${projectId}/settings`,
      { expectedVersion: project.version, readinessMandatory: project.readinessMandatory, clientRequestId: rid('settings') });
    const saved = await expectOk(await save());
    expect(saved.project.version).toBe(project.version + 1);
    const stale = await save();
    expect(stale.status, JSON.stringify(stale.body)).toBe(409);
    expect(stale.body.code).toBe('WORK_REQUEST_CONFLICT');
  });

  test('a site with no installs is cancelled with a reason («ملغى»), then restored', async ({ page }) => {
    test.setTimeout(120_000);
    skipUnlessReady();
    await signInAs(page, 'operationsManager');
    const site = (await sitesOf(page)).find((s) => s.siteCode === IMPORTED[0].code);
    expect(site, 'imported site from the earlier test').toBeTruthy();
    await page.goto(`${BASE}/${projectId}/sites/${site.id}`);
    const heading = page.getByRole('heading', { level: 2, name: new RegExp(IMPORTED[0].name.replace(/[[\]]/g, '\\$&')) });
    await expect(heading).toBeVisible();

    await page.getByRole('button', { name: 'إلغاء الموقع', exact: true }).click();
    const cancel = page.getByRole('dialog', { name: 'إلغاء الموقع' });
    await expect(cancel).toBeVisible();
    // The reason is required: an empty one is refused in the dialog.
    await cancel.getByRole('button', { name: 'تأكيد', exact: true }).click();
    await expect(cancel.getByText('السبب مطلوب.')).toBeVisible();
    await cancel.getByLabel('السبب').fill(`[E2E] إلغاء تجريبي ${RUN}`);
    await cancel.getByRole('button', { name: 'تأكيد', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'أُلغي الموقع.' })).toBeVisible({ timeout: 20_000 });
    await expect(heading).toContainText('ملغى');
    await expect(page.getByRole('button', { name: 'إلغاء الموقع', exact: true })).toHaveCount(0);
    expect((await expectOk(await api(page, 'GET', `/work-sites/${site.id}`))).site.lifecycle).toBe('cancelled');

    await page.getByRole('button', { name: 'استرجاع', exact: true }).click();
    const restore = page.getByRole('dialog', { name: 'استرجاع الموقع' });
    await restore.getByLabel('السبب').fill(`[E2E] استرجاع تجريبي ${RUN}`);
    await restore.getByRole('button', { name: 'تأكيد', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'استُرجع الموقع.' })).toBeVisible({ timeout: 20_000 });
    await expect(heading).not.toContainText('ملغى');
    await expect(heading).toContainText('جديد');
    const restored = await expectOk(await api(page, 'GET', `/work-sites/${site.id}`));
    expect(restored.site.lifecycle).toBe('open');
    expect(restored.lines.find((line) => line.code === 'split')).toMatchObject({ plannedQty: 5, cancelledQty: 0 });
  });

  test('API: a stale expectedVersion is refused with 409 WORK_REQUEST_CONFLICT; a repeated clientRequestId replays', async ({ page }) => {
    test.setTimeout(120_000);
    skipUnlessReady();
    await signInAs(page, 'operationsManager');
    const site = (await sitesOf(page)).find((s) => s.siteCode === IMPORTED[2].code);
    expect(site, 'imported site from the earlier test').toBeTruthy();
    const readSite = async () => expectOk(await api(page, 'GET', `/work-sites/${site.id}`));
    const setLine = (body) => api(page, 'POST', `/work-sites/${site.id}/lines`, body);

    // Two quantity changes from the same version: the first wins, the second was made over a change it did not see.
    const v1 = (await readSite()).site.version;
    const first = await setLine({ expectedVersion: v1, equipmentTypeCode: 'window', plannedQty: 7, reason: '[E2E] تزامن أ', clientRequestId: rid('a') });
    const firstBody = await expectOk(first);
    expect(firstBody.siteVersion).toBe(v1 + 1);
    expect(firstBody.line).toMatchObject({ code: 'window', plannedQty: 7 });
    const second = await setLine({ expectedVersion: v1, equipmentTypeCode: 'window', plannedQty: 8, reason: '[E2E] تزامن ب', clientRequestId: rid('b') });
    expect(second.status, JSON.stringify(second.body)).toBe(409);
    expect(second.body.code).toBe('WORK_REQUEST_CONFLICT');

    // A PATCH with the version before the quantity change is refused too.
    const stalePatch = await api(page, 'PATCH', `/work-sites/${site.id}`,
      { expectedVersion: v1, changes: { notes: '[E2E] تعديل قديم' }, clientRequestId: rid('patch') });
    expect(stalePatch.status, JSON.stringify(stalePatch.body)).toBe(409);
    expect(stalePatch.body.code).toBe('WORK_REQUEST_CONFLICT');

    const afterConflicts = await readSite();
    expect(afterConflicts.site.version, 'the refused commands changed nothing').toBe(v1 + 1);
    expect(afterConflicts.site.notes).not.toBe('[E2E] تعديل قديم');
    expect(afterConflicts.lines.find((line) => line.code === 'window')).toMatchObject({ plannedQty: 7 });

    // Replay: the same clientRequestId with the same body returns the stored result and changes nothing again.
    const v2 = afterConflicts.site.version;
    const qtyEvents = (detail) => detail.events.filter((event) => event.action === 'qty_changed').length;
    const eventsBefore = qtyEvents(afterConflicts);
    const replayBody = { expectedVersion: v2, equipmentTypeCode: 'window', plannedQty: 4, reason: '[E2E] إعادة إرسال', clientRequestId: rid('replay') };
    const once = await expectOk(await setLine(replayBody));
    const twice = await expectOk(await setLine(replayBody));
    expect(twice).toEqual(once);
    expect(once.siteVersion).toBe(v2 + 1);
    const afterReplay = await readSite();
    expect(afterReplay.site.version, 'one change, not two').toBe(v2 + 1);
    expect(qtyEvents(afterReplay)).toBe(eventsBefore + 1);
    expect(afterReplay.lines.find((line) => line.code === 'window')).toMatchObject({ plannedQty: 4 });

    // The same id with a different body is refused, not run.
    const reused = await setLine({ ...replayBody, plannedQty: 9 });
    expect(reused.status, JSON.stringify(reused.body)).toBe(409);
    expect(reused.body.code).toBe('WORK_REQUEST_CONFLICT');
    expect((await readSite()).site.version).toBe(v2 + 1);
  });
});
